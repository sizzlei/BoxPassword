//! 앱 설정(비밀 아님). 잠금 해제 없이 읽고 쓸 수 있어 잠긴 상태의 백그라운드 작업
//! (업데이트 확인 등)도 참조합니다. `app_settings` 테이블의 `app.v1` 키에 JSON 하나로 둡니다.

use serde::{Deserialize, Serialize};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

use crate::{StorageError, StorageResult, Vault};

const KEY: &str = "app.v1";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct AppSettings {
    /// 업데이트 자동 확인(기동 30초 뒤 · 24시간마다).
    pub update_auto_check: bool,
    /// 「이 버전 건너뛰기」로 고른 버전.
    pub update_skip_version: Option<String>,
    /// 자동 백업 켜기.
    pub backup_auto: bool,
    /// 자동 백업 폴더. None 이면 Vault 파일 옆 `backups/`.
    pub backup_dir: Option<String>,
    /// 자동 백업 주기(일, 1~90).
    pub backup_interval_days: u32,
    /// 자동 백업 보관 개수(1~100).
    pub backup_keep: u32,
    /// 마지막 자동 백업 시각(RFC3339, UTC).
    pub backup_last_at: Option<String>,
    /// 휴지통 보관 기간(일, 1~365). 지나면 잠금 해제 때 영구 삭제.
    pub trash_retention_days: u32,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            update_auto_check: true,
            update_skip_version: None,
            backup_auto: true,
            backup_dir: None,
            backup_interval_days: 7,
            backup_keep: 8,
            backup_last_at: None,
            trash_retention_days: 30,
        }
    }
}

impl AppSettings {
    /// 범위를 벗어난 값을 허용 범위로 맞춥니다.
    pub fn normalized(mut self) -> Self {
        self.backup_interval_days = self.backup_interval_days.clamp(1, 90);
        self.backup_keep = self.backup_keep.clamp(1, 100);
        self.trash_retention_days = self.trash_retention_days.clamp(1, 365);
        self.backup_dir = self
            .backup_dir
            .map(|d| d.trim().to_string())
            .filter(|d| !d.is_empty());
        self
    }
}

impl Vault {
    pub fn get_settings(&self) -> StorageResult<AppSettings> {
        let raw: Option<String> = rusqlite::OptionalExtension::optional(self.conn.query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            [KEY],
            |r| r.get(0),
        ))?;
        Ok(match raw {
            // 알 수 없는 필드 · 깨진 값이면 기본값으로(설정 때문에 앱이 못 뜨지 않게).
            Some(v) => serde_json::from_str::<AppSettings>(&v)
                .unwrap_or_default()
                .normalized(),
            None => AppSettings::default(),
        })
    }

    pub fn put_settings(&self, s: &AppSettings) -> StorageResult<AppSettings> {
        let s = s.clone().normalized();
        let json = serde_json::to_string(&s).map_err(|e| StorageError::Schema(e.to_string()))?;
        let now = OffsetDateTime::now_utc()
            .format(&Rfc3339)
            .unwrap_or_default();
        self.conn.execute(
            "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            rusqlite::params![KEY, json, now],
        )?;
        Ok(s)
    }
}
