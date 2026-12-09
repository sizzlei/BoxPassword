//! 앱 상태 — 열려 있는 Vault 핸들 1개와 부수 정보.

use std::path::{Path, PathBuf};
use std::time::SystemTime;

use bp_storage::{StorageResult, Vault};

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

    pub fn open<P: AsRef<Path>>(path: P) -> StorageResult<Self> {
        Ok(Self {
            vault: Vault::open(path)?,
            ui_locked: false,
            lock_policy: LockPolicy::default(),
            last_activity: SystemTime::now(),
        })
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
