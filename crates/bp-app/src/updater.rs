//! 자동 업데이트 — GitHub Releases 의 `latest.json` 을 확인하고, 서명(minisign)이 맞는
//! 패키지만 설치합니다.
//!
//! 흐름: 확인(`check`) → 사용자가 [설치] → 다운로드(진행률 이벤트) → 업데이트 전 백업 →
//! 잠금 → 설치 → 재시작. 자동 확인은 기동 30초 뒤와 24시간마다(설정에서 끄기).
//! 확인할 때만 github.com 에 접속하며 Vault 내용은 보내지 않습니다.

use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::state::AppState;

const FIRST_CHECK_DELAY: Duration = Duration::from_secs(30);
const CHECK_INTERVAL: Duration = Duration::from_secs(24 * 60 * 60);

/// 확인해 둔 업데이트(설치 버튼을 누를 때 다시 받지 않도록).
#[derive(Default)]
pub struct PendingUpdate(pub Mutex<Option<Update>>);

#[derive(Debug, Clone, Serialize)]
pub struct UpdateInfo {
    pub available: bool,
    pub current_version: String,
    pub version: Option<String>,
    pub notes: Option<String>,
    pub date: Option<String>,
    /// 사용자가 「이 버전 건너뛰기」로 고른 버전이라 자동 알림에서 뺐는지.
    pub skipped: bool,
}

#[derive(Debug, Clone, Serialize)]
struct Progress {
    downloaded: u64,
    total: Option<u64>,
}

fn info_from(update: Option<&Update>, skipped: bool) -> UpdateInfo {
    UpdateInfo {
        available: update.is_some(),
        current_version: env!("CARGO_PKG_VERSION").to_string(),
        version: update.map(|u| u.version.clone()),
        notes: update.and_then(|u| u.body.clone()),
        date: update.and_then(|u| {
            u.date.and_then(|d| {
                d.format(&time::format_description::well_known::Rfc3339)
                    .ok()
            })
        }),
        skipped,
    }
}

fn skip_version(app: &AppHandle) -> Option<String> {
    let state = app.state::<Mutex<AppState>>();
    let guard = state.lock().expect("AppState mutex poisoned");
    guard
        .vault
        .get_settings()
        .ok()
        .and_then(|s| s.update_skip_version)
}

fn auto_check_enabled(app: &AppHandle) -> bool {
    let state = app.state::<Mutex<AppState>>();
    let guard = state.lock().expect("AppState mutex poisoned");
    guard
        .vault
        .get_settings()
        .map(|s| s.update_auto_check)
        .unwrap_or(true)
}

/// 업데이트 확인. `manual` 이 아니면 건너뛰기로 고른 버전은 알리지 않습니다.
pub async fn check(app: &AppHandle, manual: bool) -> Result<UpdateInfo, String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    let found = updater.check().await.map_err(|e| {
        tracing::warn!(error = %e, "update check failed");
        format!("업데이트 확인 실패: {e}")
    })?;

    let skipped = match (&found, skip_version(app)) {
        (Some(u), Some(skip)) => u.version == skip,
        _ => false,
    };
    let info = info_from(found.as_ref(), skipped && !manual);

    let pending = app.state::<PendingUpdate>();
    *pending.0.lock().expect("pending mutex") = found;
    crate::refresh_tray(app);

    if info.available && !info.skipped {
        let _ = app.emit("bp:update-available", info.clone());
    }
    Ok(info)
}

/// 확인해 둔 업데이트가 있는지(트레이 메뉴용).
pub fn pending_version(app: &AppHandle) -> Option<String> {
    let pending = app.state::<PendingUpdate>();
    let guard = pending.0.lock().expect("pending mutex");
    guard.as_ref().map(|u| u.version.clone())
}

/// 다운로드 → 업데이트 전 백업 → 잠금 → 설치 → 재시작.
///
/// Vault 를 정상적으로 연 상태라면 잠금 해제되어 있어야 합니다(업데이트 전 백업을 VaultKey 로
/// 봉인해 만들기 때문). Vault 를 열지 못한 상태(더 새 스키마 등)에서는 파일을 건드리지 않았으므로
/// 백업 없이 설치합니다.
pub async fn install(app: &AppHandle) -> Result<(), String> {
    if app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|u| u.get("pubkey"))
        .and_then(|k| k.as_str())
        .is_none_or(|k| k.starts_with("REPLACE_WITH"))
    {
        return Err("이 빌드에는 업데이트 서명 공개키가 들어 있지 않아 자동 설치할 수 없습니다 — Releases 에서 직접 받아 설치하세요".into());
    }
    let update = {
        let pending = app.state::<PendingUpdate>();
        let guard = pending.0.lock().expect("pending mutex");
        guard.as_ref().map(|u| {
            // Update 는 Clone 이라 들고 나와서 락을 오래 잡지 않는다.
            u.clone()
        })
    }
    .ok_or_else(|| "설치할 업데이트가 없습니다 — 먼저 업데이트를 확인하세요".to_string())?;

    let (open_error, unlocked) = {
        let state = app.state::<Mutex<AppState>>();
        let guard = state.lock().expect("AppState mutex poisoned");
        (guard.open_error.is_some(), guard.ui_unlocked())
    };
    if !open_error && !unlocked {
        return Err("업데이트 전에 백업을 만들기 위해 먼저 잠금 해제하세요".into());
    }

    // 1) 다운로드(+ 서명 검증)
    let mut downloaded: u64 = 0;
    let app_for_progress = app.clone();
    let bytes = update
        .download(
            move |chunk, total| {
                downloaded += chunk as u64;
                let _ = app_for_progress.emit("bp:update-progress", Progress { downloaded, total });
            },
            || {},
        )
        .await
        .map_err(|e| format!("업데이트 다운로드 실패: {e}"))?;

    // 2) 업데이트 전 백업(새 버전이 스키마를 올리기 전에 되돌아갈 수 있도록)
    if !open_error {
        let label = format!("pre-{}", update.version);
        let path = crate::maintenance::run_auto_backup(app, Some(&label), true)
            .map_err(|e| format!("업데이트 전 백업 실패 — 설치를 중단했습니다: {e}"))?;
        tracing::info!(?path, "pre-update backup written");
    }

    // 3) 잠금(키를 메모리에서 지운 뒤 설치 · 재시작)
    {
        let state = app.state::<Mutex<AppState>>();
        let mut guard = state.lock().expect("AppState mutex poisoned");
        guard.ui_locked = true;
        guard.vault.lock();
    }

    // 4) 설치. Windows 는 설치 프로그램을 띄우고 앱을 종료한다.
    update
        .install(&bytes)
        .map_err(|e| format!("업데이트 설치 실패: {e}"))?;
    tracing::info!(version = %update.version, "update installed; restarting");
    app.restart();
}

/// 자동 확인 스레드.
pub fn spawn_auto_check(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio_sleep(FIRST_CHECK_DELAY).await;
        loop {
            if auto_check_enabled(&app) {
                let _ = check(&app, false).await;
            }
            tokio_sleep(CHECK_INTERVAL).await;
        }
    });
}

async fn tokio_sleep(d: Duration) {
    // tauri::async_runtime 은 tokio 기반이지만 tokio 를 직접 의존하지 않도록 블로킹 sleep 을
    // 별도 스레드에서 돌린다.
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(d)).await;
}
