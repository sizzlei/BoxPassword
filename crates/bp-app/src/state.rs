//! 앱 상태 — 열려 있는 Vault 핸들 1개와 부수 정보.

use std::path::{Path, PathBuf};
use std::time::SystemTime;

use bp_storage::Vault;

pub struct AppState {
    pub vault: Vault,
    /// UI 잠금 플래그.
    ///
    /// keychain 자동 잠금 해제가 켜진 상태에서 사용자가 명시적으로 잠그면
    /// vault 자체는 메모리에 unlock 상태로 두되 (트레이 / Quick Search 가
    /// 계속 동작하도록) 이 플래그만 true 로 올려서 UI 가 잠금 화면을
    /// 그리게 합니다. keychain 이 꺼져 있을 때는 lock_vault 가 진짜로
    /// `vault.lock()` 까지 호출하므로 이 플래그와 `vault.is_unlocked()` 가
    /// 동시에 변합니다.
    pub ui_locked: bool,
    /// 자동 잠금 정책. UI 설정에서 `set_lock_policy` 로 넘겨받고, 판단은 백엔드 감시 스레드가 합니다
    /// (창이 숨겨져 웹뷰 타이머가 멈춰도 잠금이 걸리도록).
    pub lock_policy: LockPolicy,
    /// 마지막 사용자 활동 시각(벽시계). 슬립 시간도 비활동으로 계산되도록 `SystemTime` 을 씁니다.
    pub last_activity: SystemTime,
    /// Vault 파일 경로(열기에 실패해도 알 수 있도록 따로 둠).
    pub vault_path: PathBuf,
    /// Vault 를 열지 못한 이유(더 새 스키마 · 파일 손상 등). 있으면 UI 는 오류 화면만 보여 주고,
    /// 새 Vault 초기화 · 복구 등 파일을 바꾸는 동작을 막습니다.
    pub open_error: Option<String>,
}

#[derive(Debug, Clone, Copy, serde::Deserialize)]
pub struct LockPolicy {
    /// 0 이면 비활동 잠금 끔.
    pub auto_lock_ms: u64,
    pub lock_on_sleep: bool,
}

impl Default for LockPolicy {
    fn default() -> Self {
        Self {
            auto_lock_ms: 5 * 60 * 1000,
            lock_on_sleep: true,
        }
    }
}

impl AppState {
    /// UI 가 잠금 해제된 화면을 보여 주는 중인지(= 자동 잠금 대상인지).
    pub fn ui_unlocked(&self) -> bool {
        self.vault.is_unlocked() && !self.ui_locked
    }

    /// Vault 파일을 엽니다. 실패해도 앱은 떠서 오류를 보여 줄 수 있도록, 인메모리 Vault 로
    /// 대신하고 `open_error` 에 이유를 남깁니다.
    pub fn open<P: AsRef<Path>>(path: P) -> Self {
        let vault_path = path.as_ref().to_path_buf();
        let (vault, open_error) = match Vault::open(&vault_path) {
            Ok(v) => (v, None),
            Err(e) => {
                tracing::error!(error = %e, ?vault_path, "vault open failed");
                (
                    Vault::open_in_memory().expect("in-memory vault"),
                    Some(e.to_string()),
                )
            }
        };
        Self {
            vault,
            ui_locked: false,
            lock_policy: LockPolicy::default(),
            last_activity: SystemTime::now(),
            vault_path,
            open_error,
        }
    }

    /// 파일을 바꾸는 동작 전에 확인합니다.
    pub fn ensure_openable(&self) -> Result<(), String> {
        match &self.open_error {
            Some(e) => Err(format!("Vault 를 열 수 없는 상태입니다: {e}")),
            None => Ok(()),
        }
    }

    /// 자동 백업 기본 폴더: Vault 파일 옆 `backups/`.
    pub fn default_backup_dir(&self) -> PathBuf {
        self.vault_path
            .parent()
            .map(|p| p.join("backups"))
            .unwrap_or_else(|| PathBuf::from("backups"))
    }
}

/// 기본 Vault 파일 경로.
///
/// 환경 변수 `BOX_PASSWORD_VAULT_PATH`가 있으면 그 값을 사용합니다(개발용 오버라이드).
/// 그렇지 않으면 OS별 표준 데이터 디렉터리 아래 `BoxPassword/vault.db`.
pub fn default_vault_path() -> PathBuf {
    if let Ok(p) = std::env::var("BOX_PASSWORD_VAULT_PATH") {
        return PathBuf::from(p);
    }
    let base = dirs::data_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join("BoxPassword").join("vault.db")
}
