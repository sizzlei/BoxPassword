//! BoxPassword Tauri 호스트 진입점.
//!
//! 평문 비밀은 마스터 비밀번호로 잠금 해제된 동안에만 코어 메모리에 머무릅니다.
//! 트레이 아이콘에서 즐겨찾기·최근·즉시 생성 / 검색 팝오버까지 제공합니다.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![forbid(unsafe_code)]

mod clipboard;
mod commands;
mod keychain;
mod maintenance;
mod state;
mod updater;

use std::sync::Mutex;
use std::time::Duration;

use tauri::{
    image::Image,
    menu::{Menu, MenuBuilder, MenuItem, SubmenuBuilder},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager, WindowEvent,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use crate::state::AppState;

// ---------- 트레이 아이콘 PNG 임베디드 ----------
const TRAY_UNLOCKED_PNG: &[u8] = include_bytes!("../icons/tray-unlocked.png");
const TRAY_LOCKED_PNG: &[u8] = include_bytes!("../icons/tray-locked.png");

fn decode_icon(bytes: &[u8]) -> Image<'static> {
    let img = image::load_from_memory_with_format(bytes, image::ImageFormat::Png)
        .expect("decode tray PNG")
        .to_rgba8();
    let (w, h) = img.dimensions();
    Image::new_owned(img.into_raw(), w, h)
}

// ---------- 윈도우 ----------
fn show_main_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn toggle_quick_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("quick") {
        if w.is_visible().unwrap_or(false) {
            let _ = w.hide();
        } else {
            let _ = w.center();
            let _ = w.show();
            let _ = w.set_focus();
        }
    }
}

// ---------- 트레이 액션 ----------
/// 트레이/Quick Search 액션 호출 시 vault 가 잠겨 있으면 Keychain 에서 silently 복원.
/// 복원 성공 또는 이미 unlocked 면 true.
pub fn ensure_unlocked_via_keychain(app: &AppHandle) -> bool {
    {
        let state = app.state::<Mutex<AppState>>();
        let guard = state.lock().expect("AppState mutex poisoned");
        if guard.vault.is_unlocked() {
            return true;
        }
    }
    let key = match keychain::load() {
        Ok(k) => k,
        Err(_) => return false,
    };
    let restored = {
        let state = app.state::<Mutex<AppState>>();
        let mut guard = state.lock().expect("AppState mutex poisoned");
        guard.vault.unlock_with_key(key).is_ok()
    };
    if restored {
        refresh_tray(app);
        let _ = app.emit("bp:status-changed", ());
    }
    restored
}

fn tray_copy_entry(app: &AppHandle, entry_id_str: &str) {
    let Some(id) = bp_core::EntryId::parse(entry_id_str) else {
        return;
    };
    if !ensure_unlocked_via_keychain(app) {
        let _ = app.emit("bp:tray-needs-unlock", entry_id_str.to_string());
        return;
    }
    let secret_opt: Option<String> = {
        let state = app.state::<Mutex<AppState>>();
        let guard = state.lock().expect("AppState mutex poisoned");
        guard.vault.reveal_secret(&id).ok()
    };
    if let Some(secret) = secret_opt {
        if crate::clipboard::copy_secret(secret, clipboard::CLEAR_AFTER_MS_DEFAULT).is_ok() {
            let _ = app.emit("bp:clipboard-set", 30_u64);
        }
    }
}

fn tray_generate(app: &AppHandle, kind: &str) {
    use bp_core::{GeneratorMode, PasswordPolicy};
    let policy = match kind {
        "random-20" => PasswordPolicy {
            length: 20,
            ..PasswordPolicy::default()
        },
        "random-32" => PasswordPolicy {
            length: 32,
            ..PasswordPolicy::default()
        },
        "passphrase-5" => PasswordPolicy {
            mode: GeneratorMode::Passphrase {
                words: 5,
                separator: "-".into(),
                capitalize: true,
            },
            ..PasswordPolicy::default()
        },
        "passphrase-7" => PasswordPolicy {
            mode: GeneratorMode::Passphrase {
                words: 7,
                separator: "-".into(),
                capitalize: true,
            },
            ..PasswordPolicy::default()
        },
        _ => return,
    };
    match bp_passgen::generate(&policy, 1) {
        Ok(mut pwds) => {
            if let Some(pw) = pwds.pop() {
                if clipboard::copy_secret(pw, clipboard::CLEAR_AFTER_MS_DEFAULT).is_ok() {
                    let _ = app.emit("bp:generated", 30_u64);
                }
            }
        }
        Err(e) => tracing::warn!(error = %e, "tray generate failed"),
    }
}

// ---------- 트레이 메뉴 빌드 ----------
/// keychain 항목이 있고 vault 가 잠겨 있다면 silently 복원.
/// 이벤트 emit 도 refresh_tray 재귀 호출도 하지 않는 경량 helper —
/// 메뉴 빌드 같은 핫패스에서 사용. 결과적으로 사용자가 명시적으로
/// 잠갔어도 keychain 이 켜져 있으면 트레이는 계속 동작합니다.
fn restore_from_keychain_silent(app: &AppHandle) {
    let need = {
        let state = app.state::<Mutex<AppState>>();
        let guard = state.lock().expect("AppState mutex poisoned");
        !guard.vault.is_unlocked()
    };
    if !need || !keychain::has_entry() {
        return;
    }
    if let Ok(key) = keychain::load() {
        let state = app.state::<Mutex<AppState>>();
        let mut guard = state.lock().expect("AppState mutex poisoned");
        let _ = guard.vault.unlock_with_key(key);
    }
}

fn build_tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    // 트레이 메뉴는 keychain 이 켜진 상태라면 명시적 잠금 후에도
    // silently 복원해서 목록·복사가 계속 동작하도록 함.
    restore_from_keychain_silent(app);

    let (unlocked, entries) = {
        let state = app.state::<Mutex<AppState>>();
        let guard = state.lock().expect("AppState mutex poisoned");
        let u = guard.vault.is_unlocked();
        let e = if u {
            guard.vault.list_entries().unwrap_or_default()
        } else {
            Vec::new()
        };
        (u, e)
    };

    // 즐겨찾기 서브메뉴 — 클릭 즉시 패스워드 복사.
    let favorites: Vec<&bp_core::EntrySummary> =
        entries.iter().filter(|e| e.favorite).take(8).collect();
    let mut fav_sub = SubmenuBuilder::new(app, "★ 즐겨찾기");
    if !unlocked {
        fav_sub = fav_sub.text("nop-fav-locked", "잠금 해제 필요");
    } else if favorites.is_empty() {
        fav_sub = fav_sub.text("nop-fav-empty", "즐겨찾기 항목이 없습니다");
    } else {
        for e in &favorites {
            fav_sub = fav_sub.text(format!("entry-copy:{}", e.id), format!("📋 {}", e.title));
        }
    }
    let fav_submenu = fav_sub.build()?;

    // 최근 서브메뉴 — 클릭 즉시 패스워드 복사.
    let mut sorted = entries.clone();
    sorted.sort_by_key(|e| std::cmp::Reverse(e.updated_at));
    let recent: Vec<&bp_core::EntrySummary> = sorted.iter().take(8).collect();
    let mut recent_sub = SubmenuBuilder::new(app, "🕒 최근");
    if !unlocked {
        recent_sub = recent_sub.text("nop-recent-locked", "잠금 해제 필요");
    } else if recent.is_empty() {
        recent_sub = recent_sub.text("nop-recent-empty", "항목이 없습니다");
    } else {
        for e in &recent {
            recent_sub = recent_sub.text(format!("entry-copy:{}", e.id), format!("📋 {}", e.title));
        }
    }
    let recent_submenu = recent_sub.build()?;

    // 즉시 생성 서브메뉴
    let gen_submenu = SubmenuBuilder::new(app, "🎲 비밀번호 즉시 생성")
        .text("tray-gen:random-20", "랜덤 20자 → 클립보드")
        .text("tray-gen:random-32", "랜덤 32자 → 클립보드")
        .text("tray-gen:passphrase-5", "패스프레이즈 5단어 → 클립보드")
        .text("tray-gen:passphrase-7", "패스프레이즈 7단어 → 클립보드")
        .build()?;

    let lock_item = MenuItem::with_id(app, "tray-lock", "Vault 잠그기", unlocked, None::<&str>)?;

    let mut menu = MenuBuilder::new(app);
    if let Some(v) = updater::pending_version(app) {
        menu = menu
            .text("tray-update", format!("⬆ 업데이트 {v} 설치…"))
            .separator();
    }
    menu.text("tray-quick", "🔍 빠른 검색…   ⌘⇧K")
        .text("tray-show", "BoxPassword 창 열기")
        .separator()
        .item(&fav_submenu)
        .item(&recent_submenu)
        .item(&gen_submenu)
        .separator()
        .item(&lock_item)
        .text("tray-clear", "클립보드 비우기")
        .separator()
        .text("tray-quit", "BoxPassword 종료")
        .build()
}

// ---------- 잠금 ----------
#[derive(Debug, Clone, Copy, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LockReason {
    Manual,
    Idle,
    Sleep,
}

#[derive(Debug, Clone, serde::Serialize)]
struct AutoLocked {
    reason: LockReason,
    /// 슬립이면 감지한 슬립 시간(초).
    seconds: u64,
}

/// 잠금 공통 처리 — 수동 잠금(UI · 트레이)과 자동 잠금(비활동 · 슬립)이 모두 이 함수를 거칩니다.
///
/// keychain 자동 해제가 켜져 있으면 UI 만 잠그고 vault 는 메모리에 둡니다(트레이 · Quick Search
/// 계속 동작 — 알려진 제약). 꺼져 있으면 vault 키까지 메모리에서 지웁니다.
pub fn perform_lock(app: &AppHandle, reason: LockReason) {
    let keychain_on = keychain::has_entry();
    {
        let state = app.state::<Mutex<AppState>>();
        let mut guard = state.lock().expect("AppState mutex poisoned");
        guard.ui_locked = true;
        if !keychain_on {
            guard.vault.lock();
        }
    }
    tracing::info!(?reason, keychain_on, "vault locked");
    refresh_tray(app);
    let _ = app.emit("bp:status-changed", ());
}

/// 비활동 · 슬립 감시 스레드.
///
/// 판단은 벽시계(`SystemTime`)로 합니다. macOS 의 `Instant` 는 슬립 동안 멈추기 때문에
/// `Instant` 간격만으로는 슬립을 알아챌 수 없습니다. 벽시계가 틱 간격보다 크게 건너뛰면 슬립
/// (또는 장시간 정지)으로 봅니다. 사용자가 시계를 앞으로 크게 돌린 경우도 같이 잡히지만
/// 결과가 "잠금" 이라 안전한 쪽입니다.
fn spawn_lock_watcher(app: AppHandle) {
    std::thread::spawn(move || {
        const TICK: Duration = Duration::from_secs(5);
        const SLEEP_GAP: Duration = Duration::from_secs(30);
        let mut last_tick = std::time::SystemTime::now();
        loop {
            std::thread::sleep(TICK);
            let now = std::time::SystemTime::now();
            let gap = now.duration_since(last_tick).unwrap_or_default();
            last_tick = now;

            let (ui_unlocked, policy, idle) = {
                let state = app.state::<Mutex<AppState>>();
                let guard = state.lock().expect("AppState mutex poisoned");
                let idle = now.duration_since(guard.last_activity).unwrap_or_default();
                (guard.ui_unlocked(), guard.lock_policy, idle)
            };

            if gap >= TICK + SLEEP_GAP {
                tracing::info!(?gap, "system resumed (wall-clock gap)");
                if ui_unlocked && policy.lock_on_sleep {
                    perform_lock(&app, LockReason::Sleep);
                    let _ = app.emit(
                        "bp:auto-locked",
                        AutoLocked {
                            reason: LockReason::Sleep,
                            seconds: gap.as_secs(),
                        },
                    );
                    continue;
                }
            }

            if ui_unlocked
                && policy.auto_lock_ms > 0
                && idle >= Duration::from_millis(policy.auto_lock_ms)
            {
                perform_lock(&app, LockReason::Idle);
                let _ = app.emit(
                    "bp:auto-locked",
                    AutoLocked {
                        reason: LockReason::Idle,
                        seconds: idle.as_secs(),
                    },
                );
            }
        }
    });
}

pub fn refresh_tray(app: &AppHandle) {
    let Some(tray) = app.tray_by_id("bp-tray") else {
        return;
    };
    if let Ok(menu) = build_tray_menu(app) {
        let _ = tray.set_menu(Some(menu));
    }
    let unlocked = {
        let state = app.state::<Mutex<AppState>>();
        let guard = state.lock().expect("AppState mutex poisoned");
        guard.vault.is_unlocked()
    };
    let icon = if unlocked {
        decode_icon(TRAY_UNLOCKED_PNG)
    } else {
        decode_icon(TRAY_LOCKED_PNG)
    };
    let _ = tray.set_icon(Some(icon));
}

fn handle_tray_menu(app: &AppHandle, id: &str) {
    match id {
        "tray-show" => show_main_window(app),
        "tray-update" => {
            show_main_window(app);
            let _ = app.emit("bp:show-update", ());
        }
        "tray-quick" => toggle_quick_window(app),
        "tray-lock" => {
            perform_lock(app, LockReason::Manual);
            show_main_window(app);
        }
        "tray-clear" => {
            let _ = clipboard::clear();
            let _ = app.emit("bp:clipboard-cleared", ());
        }
        "tray-quit" => app.exit(0),
        id if id.starts_with("entry-copy:") => tray_copy_entry(app, &id["entry-copy:".len()..]),
        id if id.starts_with("tray-gen:") => tray_generate(app, &id["tray-gen:".len()..]),
        _ => {}
    }
}

// 빠른 검색 윈도우에서 호출할 헬퍼 커맨드.
#[tauri::command]
fn hide_quick_window(app: AppHandle) {
    if let Some(w) = app.get_webview_window("quick") {
        let _ = w.hide();
    }
}

fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    let vault_path = state::default_vault_path();
    tracing::info!(?vault_path, "starting BoxPassword");

    let state = AppState::open(vault_path);

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updater::PendingUpdate::default())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    let quick =
                        Shortcut::new(Some(Modifiers::SUPER | Modifiers::SHIFT), Code::KeyK);
                    if shortcut == &quick {
                        toggle_quick_window(app);
                    }
                })
                .build(),
        )
        .manage(Mutex::new(state))
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let label = window.label();
                if label == "main" || label == "quick" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(|app| {
            let initial_menu = build_tray_menu(app.handle())?;
            let initial_icon = decode_icon(TRAY_LOCKED_PNG);
            let _tray = TrayIconBuilder::with_id("bp-tray")
                .icon(initial_icon)
                .tooltip("BoxPassword — 클릭하여 메뉴 열기")
                .menu(&initial_menu)
                // 좌클릭과 우클릭 모두 메뉴를 띄움 (macOS 메뉴바 표준 패턴).
                .show_menu_on_left_click(true)
                .on_menu_event(|app, event| handle_tray_menu(app, event.id.as_ref()))
                .build(app)?;

            // 글로벌 단축키 등록
            let shortcut = Shortcut::new(Some(Modifiers::SUPER | Modifiers::SHIFT), Code::KeyK);
            if let Err(e) = app.global_shortcut().register(shortcut) {
                tracing::warn!(error = %e, "global shortcut register failed");
            }

            // 시작 시 Keychain 에 vault_key 가 보관돼 있으면 자동 잠금 해제.
            // 사용자가 명시적으로 enable 한 경우에만 항목이 존재함.
            if keychain::has_entry() {
                if let Ok(key) = keychain::load() {
                    let state = app.state::<Mutex<AppState>>();
                    let mut guard = state.lock().expect("AppState mutex poisoned");
                    match guard.vault.unlock_with_key(key) {
                        Ok(_) => tracing::info!("auto-unlocked from keychain"),
                        Err(e) => {
                            tracing::warn!(error = %e, "keychain key did not verify; clearing");
                            let _ = keychain::clear();
                        }
                    }
                }
            }
            refresh_tray(app.handle());

            spawn_lock_watcher(app.handle().clone());
            maintenance::spawn(app.handle().clone());
            maintenance::kick(app.handle());
            updater::spawn_auto_check(app.handle().clone());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::vault_status,
            commands::initialize_vault,
            commands::unlock_vault,
            commands::lock_vault,
            commands::list_entries,
            commands::create_entry,
            commands::reveal_secret,
            commands::reveal_version_secret,
            commands::list_versions,
            commands::update_secret,
            commands::restore_version,
            commands::delete_entry,
            commands::set_favorite,
            commands::list_groups,
            commands::create_group,
            commands::rename_group,
            commands::set_group_color,
            commands::delete_group,
            commands::assign_entry_group,
            commands::copy_to_clipboard,
            commands::clear_clipboard,
            commands::generate_passwords,
            commands::estimate_strength,
            commands::analyze_health,
            commands::export_vault,
            commands::import_vault,
            commands::import_csv,
            commands::change_master_password,
            commands::keychain_has,
            commands::keychain_status,
            commands::keychain_save_current,
            commands::keychain_clear,
            commands::keychain_try_unlock,
            commands::get_entry_notes,
            commands::set_entry_notes,
            commands::set_entry_totp,
            commands::clear_entry_totp,
            commands::entry_totp_code,
            commands::set_rotation_days,
            commands::app_version,
            commands::set_lock_policy,
            commands::note_activity,
            commands::open_url,
            commands::update_entry_meta,
            commands::list_trash,
            commands::restore_entry,
            commands::purge_entry,
            commands::empty_trash,
            commands::get_settings,
            commands::set_settings,
            commands::pick_backup_dir,
            commands::backup_now,
            commands::open_backup_dir,
            commands::update_check,
            commands::update_install,
            commands::update_skip,
            hide_quick_window,
        ])
        .run(tauri::generate_context!())
        .expect("error while running BoxPassword");
}
