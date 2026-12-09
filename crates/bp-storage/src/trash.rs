//! 휴지통 · 항목 정보 수정 · 일괄 가져오기.

use std::collections::HashMap;

use bp_core::{EntryId, NewEntry};
use rusqlite::params;
use serde::Serialize;
use time::{format_description::well_known::Rfc3339, Duration, OffsetDateTime};
use zeroize::{Zeroize, ZeroizeOnDrop};

use crate::{StorageError, StorageResult, Vault};

#[derive(Debug, Clone, Serialize)]
pub struct TrashedEntry {
    pub id: String,
    pub title: String,
    pub username: Option<String>,
    pub url: Option<String>,
    #[serde(with = "time::serde::rfc3339")]
    pub deleted_at: OffsetDateTime,
}

/// 가져오기 한 행. 비밀값은 drop 될 때 지워집니다.
#[derive(Debug, Default, Zeroize, ZeroizeOnDrop)]
pub struct ImportRow {
    pub title: String,
    pub username: Option<String>,
    pub url: Option<String>,
    pub password: String,
    pub notes: Option<String>,
    pub group: Option<String>,
    pub totp_seed: Option<Vec<u8>>,
    pub totp_algorithm: Option<String>,
    pub totp_period: Option<u32>,
    pub totp_digits: Option<u32>,
}

impl ImportRow {
    pub fn new(title: impl Into<String>, password: impl Into<String>) -> Self {
        let mut r = Self::default();
        r.title = title.into();
        r.password = password.into();
        r
    }
}

#[derive(Debug, Default, Clone, Serialize)]
pub struct ImportReport {
    pub imported: u32,
    /// 제목 · 사용자명 · URL 이 모두 같은 항목이 이미 있어 건너뛴 행.
    pub duplicates: u32,
    pub created_groups: u32,
}

fn now_rfc3339() -> String {
    OffsetDateTime::now_utc()
        .format(&Rfc3339)
        .unwrap_or_default()
}

fn norm(s: &Option<String>) -> String {
    s.as_deref().map(str::trim).unwrap_or("").to_string()
}

impl Vault {
    /// 항목을 휴지통으로 옮깁니다(복원 가능). 영구 삭제는 [`Vault::purge_entry`].
    pub fn delete_entry(&self, id: &EntryId) -> StorageResult<()> {
        let _ = self.require_unlocked()?;
        let n = self.conn.execute(
            "UPDATE entries SET deleted_at = ?1 WHERE id = ?2 AND deleted_at IS NULL",
            params![now_rfc3339(), id.to_string()],
        )?;
        if n == 0 {
            return Err(StorageError::NotFound);
        }
        Ok(())
    }

    pub fn list_trash(&self) -> StorageResult<Vec<TrashedEntry>> {
        let _ = self.require_unlocked()?;
        let mut stmt = self.conn.prepare(
            "SELECT id, title, username, url, deleted_at FROM entries
             WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC",
        )?;
        let rows = stmt
            .query_map([], |r| {
                let d: String = r.get(4)?;
                Ok(TrashedEntry {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    username: r.get(2)?,
                    url: r.get(3)?,
                    deleted_at: OffsetDateTime::parse(&d, &Rfc3339)
                        .unwrap_or(OffsetDateTime::UNIX_EPOCH),
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn restore_entry(&self, id: &EntryId) -> StorageResult<()> {
        let _ = self.require_unlocked()?;
        let n = self.conn.execute(
            "UPDATE entries SET deleted_at = NULL WHERE id = ?1 AND deleted_at IS NOT NULL",
            params![id.to_string()],
        )?;
        if n == 0 {
            return Err(StorageError::NotFound);
        }
        Ok(())
    }

    /// 휴지통에 있는 항목과 모든 버전 이력을 영구 삭제합니다(entry_versions 는 FK CASCADE).
    pub fn purge_entry(&self, id: &EntryId) -> StorageResult<()> {
        let _ = self.require_unlocked()?;
        let n = self.conn.execute(
            "DELETE FROM entries WHERE id = ?1 AND deleted_at IS NOT NULL",
            params![id.to_string()],
        )?;
        if n == 0 {
            return Err(StorageError::NotFound);
        }
        Ok(())
    }

    /// 휴지통 비우기. 지운 개수를 돌려줍니다.
    pub fn empty_trash(&self) -> StorageResult<u32> {
        let _ = self.require_unlocked()?;
        Ok(self
            .conn
            .execute("DELETE FROM entries WHERE deleted_at IS NOT NULL", [])? as u32)
    }

    /// 휴지통에 `days` 일 넘게 있던 항목을 영구 삭제합니다.
    pub fn purge_trash_older_than(&self, days: u32) -> StorageResult<u32> {
        let _ = self.require_unlocked()?;
        let cutoff = (OffsetDateTime::now_utc() - Duration::days(days as i64))
            .format(&Rfc3339)
            .unwrap_or_default();
        // RFC3339 UTC 문자열은 사전순 = 시간순.
        Ok(self.conn.execute(
            "DELETE FROM entries WHERE deleted_at IS NOT NULL AND deleted_at < ?1",
            params![cutoff],
        )? as u32)
    }

    /// 제목 · 사용자명 · URL 수정. 비밀번호 변경은 버전이 남는 [`Vault::update_secret`] 으로 합니다.
    pub fn update_entry_meta(
        &self,
        id: &EntryId,
        title: &str,
        username: Option<&str>,
        url: Option<&str>,
    ) -> StorageResult<()> {
        let _ = self.require_unlocked()?;
        let title = title.trim();
        if title.is_empty() {
            return Err(StorageError::Schema("title is required".into()));
        }
        let clean = |v: Option<&str>| {
            v.map(str::trim)
                .filter(|v| !v.is_empty())
                .map(str::to_owned)
        };
        let n = self.conn.execute(
            "UPDATE entries SET title = ?1, username = ?2, url = ?3, updated_at = ?4
             WHERE id = ?5 AND deleted_at IS NULL",
            params![
                title,
                clean(username),
                clean(url),
                now_rfc3339(),
                id.to_string()
            ],
        )?;
        if n == 0 {
            return Err(StorageError::NotFound);
        }
        Ok(())
    }

    /// 여러 항목을 한 트랜잭션으로 가져옵니다. 중간에 하나라도 실패하면 아무것도 들어가지 않습니다.
    /// 제목 · 사용자명 · URL 이 모두 같은 항목(휴지통 제외)이 이미 있으면 그 행은 건너뜁니다.
    pub fn import_rows(&self, rows: &[ImportRow]) -> StorageResult<ImportReport> {
        let _ = self.require_unlocked()?;
        self.transaction(|v| {
            let mut report = ImportReport::default();

            let mut groups: HashMap<String, i64> = v
                .list_groups()?
                .into_iter()
                .map(|g| (g.name, g.id))
                .collect();
            let mut existing: std::collections::HashSet<(String, String, String)> = v
                .list_entries()?
                .into_iter()
                .map(|e| (e.title.trim().to_string(), norm(&e.username), norm(&e.url)))
                .collect();

            for row in rows {
                let key = (
                    row.title.trim().to_string(),
                    norm(&row.username),
                    norm(&row.url),
                );
                if existing.contains(&key) {
                    report.duplicates += 1;
                    continue;
                }
                let mut new = NewEntry {
                    title: row.title.trim().to_string(),
                    username: row.username.clone(),
                    url: row.url.clone(),
                    secret: row.password.clone(),
                };
                let created = v.create_entry(&new);
                new.secret.zeroize();
                let id = created?;
                if let Some(n) = row.notes.as_deref().filter(|n| !n.is_empty()) {
                    v.set_notes(&id, n)?;
                }
                if let Some(g) = row
                    .group
                    .as_deref()
                    .map(str::trim)
                    .filter(|g| !g.is_empty())
                {
                    let gid = match groups.get(g) {
                        Some(gid) => *gid,
                        None => {
                            let gid = v.create_group(g, None)?;
                            groups.insert(g.to_string(), gid);
                            report.created_groups += 1;
                            gid
                        }
                    };
                    v.assign_entry_group(&id, Some(gid))?;
                }
                if let Some(seed) = row.totp_seed.as_deref().filter(|s| !s.is_empty()) {
                    v.set_totp_full(
                        &id,
                        seed,
                        row.totp_algorithm.as_deref(),
                        row.totp_period,
                        row.totp_digits,
                    )?;
                }
                existing.insert(key);
                report.imported += 1;
            }
            Ok(report)
        })
    }
}
