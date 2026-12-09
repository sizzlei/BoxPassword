//! 잠금 해제 상태에서 도는 정리 작업 — 휴지통 보관 기간 정리, 자동 백업.
//!
//! 잠금 해제 직후 한 번, 그 뒤로는 10분마다 확인합니다. 둘 다 VaultKey 가 메모리에 있어야
//! 하므로 잠긴 동안에는 건너뜁니다.

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

use crate::state::AppState;

const INTERVAL: Duration = Duration::from_secs(10 * 60);

#[derive(Clone, serde::Serialize)]
struct BackupDone {
    path: String,
    automatic: bool,
}

/// 자동 백업 한 번. `force` 면 주기 · 켜짐 여부와 상관없이 만든다(설정의 [지금 백업] · 업데이트 전).
/// `label` 은 파일 이름 꼬리표(업데이트 전 백업이면 `pre-<버전>`).
pub fn run_auto_backup(
    app: &AppHandle,
    label: Option<&str>,
    force: bool,
) -> Result<PathBuf, String> {
    let state = app.state::<Mutex<AppState>>();
    let guard = state.lock().expect("AppState mutex poisoned");
    guard.ensure_openable()?;
    if !guard.vault.is_unlocked() {
        return Err("vault 가 잠겨 있어 백업할 수 없습니다 — 먼저 잠금 해제하세요".into());
    }
    let mut settings = guard.vault.get_settings().map_err(|e| e.to_string())?;
    if !force && !backup_due(&settings) {
        return Err("not due".into());
    }
    let dir = settings
        .backup_dir
        .as_ref()
        .map(PathBuf::from)
        .unwrap_or_else(|| guard.default_backup_dir());
    let path = guard
        .vault
        .write_auto_backup(&dir, label, settings.backup_keep as usize)
        .map_err(|e| e.to_string())?;
    settings.backup_last_at = OffsetDateTime::now_utc().format(&Rfc3339).ok();
    let _ = guard.vault.put_settings(&settings);
    drop(guard);

    tracing::info!(?path, "auto backup written");
    let _ = app.emit(
        "bp:backup-done",
        BackupDone {
            path: path.to_string_lossy().into_owned(),
            automatic: !force,
        },
    );
    Ok(path)
}

fn backup_due(s: &bp_storage::AppSettings) -> bool {
    if !s.backup_auto {
        return false;
    }
    let Some(last) = s
        .backup_last_at
        .as_deref()
        .and_then(|v| OffsetDateTime::parse(v, &Rfc3339).ok())
    else {
        return true;
    };
    OffsetDateTime::now_utc() - last >= time::Duration::days(s.backup_interval_days as i64)
}

/// 정리 작업 한 번(잠겨 있으면 아무것도 하지 않음).
pub fn run_once(app: &AppHandle) {
    {
        let state = app.state::<Mutex<AppState>>();
        let guard = state.lock().expect("AppState mutex poisoned");
        if guard.open_error.is_some() || !guard.vault.is_unlocked() {
            return;
        }
        if let Ok(s) = guard.vault.get_settings() {
            match guard.vault.purge_trash_older_than(s.trash_retention_days) {
                Ok(n) if n > 0 => tracing::info!(n, "purged old trash entries"),
                Ok(_) => {}
                Err(e) => tracing::warn!(error = %e, "trash purge failed"),
            }
        }
    }
    match run_auto_backup(app, None, false) {
        Ok(_) => {}
        Err(e) if e == "not due" => {}
        Err(e) => tracing::warn!(error = %e, "auto backup failed"),
    }
}

/// 잠금 해제 직후 등 지금 한 번 돌리고 싶을 때(별도 스레드, 호출자를 막지 않음).
pub fn kick(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || run_once(&app));
}

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(INTERVAL);
        run_once(&app);
    });
}
