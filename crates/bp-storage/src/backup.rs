//! 비밀번호 입력 없이 만드는 백업(자동 백업 · 업데이트 전 백업).
//!
//! 수동 백업(`export_backup`)은 사용자가 입력한 비밀번호로 새 키를 도출해 봉인합니다(포맷 1).
//! 자동 백업은 비밀번호를 받을 수 없으므로 **VaultKey 로 직접 봉인**하고, 복구할 때 VaultKey 를
//! 꺼낼 수 있도록 vault_meta 의 봉인된 VaultKey(마스터 비밀번호로 봉인) · KDF 파라미터 · salt 를
//! 헤더에 함께 담습니다(포맷 2).
//!
//! ```text
//! MAGIC("BPV1") | header_len:u32le | header_json | AES-256-GCM(VaultKey, sqlite_snapshot, AAD=header_json)
//! header_json.format_version = 2, key_source = "vault", vault_key_sealed_b64 = …
//! ```
//!
//! 복구: 마스터 비밀번호 → (헤더의 salt · kdf) → MasterKey → VaultKey → 본문.
//! 따라서 **백업을 만든 시점의 마스터 비밀번호**가 필요합니다. 메타데이터를 포함한 파일 전체가
//! 봉인되므로 vault.db 를 그대로 복사하는 것보다 안전합니다.

use std::path::{Path, PathBuf};

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use bp_crypto::{aead, KEY_LEN};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};
use zeroize::Zeroize;

use crate::{
    fsperm, BackupHeader, StorageError, StorageResult, Vault, BACKUP_MAGIC, SCHEMA_VERSION,
    VAULT_KEY_AAD,
};

pub(crate) const FORMAT_VAULT_KEYED: u8 = 2;
pub(crate) const KEY_SOURCE_VAULT: &str = "vault";

/// 자동 백업 파일 이름 접두사. 보관 개수 정리는 이 접두사로 시작하는 파일만 대상으로 합니다.
pub const AUTO_BACKUP_PREFIX: &str = "boxpassword-auto-";
pub const BACKUP_EXT: &str = "bpvault";

impl Vault {
    /// 일관된 SQLite 스냅숏 바이트열(`VACUUM INTO` 임시 파일 → 읽기 → 삭제).
    pub(crate) fn snapshot_bytes(&self) -> StorageResult<Vec<u8>> {
        if self.path == Path::new(":memory:") {
            return Err(StorageError::Schema(
                "in-memory vault cannot be exported".into(),
            ));
        }
        let mut tmp = self.path.as_os_str().to_owned();
        tmp.push(format!(".snapshot-{}.tmp", std::process::id()));
        let tmp = PathBuf::from(tmp);
        let _ = std::fs::remove_file(&tmp);
        self.conn.execute(
            "VACUUM INTO ?1",
            rusqlite::params![tmp.to_string_lossy().as_ref()],
        )?;
        let _ = fsperm::restrict_file(&tmp);
        let bytes = std::fs::read(&tmp);
        let _ = std::fs::remove_file(&tmp);
        Ok(bytes?)
    }

    /// 비밀번호 없이 VaultKey 로 봉인한 백업 바이트열을 만듭니다. 잠금 해제 상태에서만 가능합니다.
    pub fn export_backup_with_vault_key(&self) -> StorageResult<Vec<u8>> {
        let session = self.require_unlocked()?;
        let (kdf_params, salt, sealed_vk) = self.load_meta()?;
        let sqlite_bytes = self.snapshot_bytes()?;

        let header = BackupHeader {
            format_version: FORMAT_VAULT_KEYED,
            schema_version: SCHEMA_VERSION,
            app_version: env!("CARGO_PKG_VERSION").to_string(),
            created_at: OffsetDateTime::now_utc()
                .format(&Rfc3339)
                .unwrap_or_default(),
            kdf_params,
            salt_b64: B64.encode(salt),
            key_source: Some(KEY_SOURCE_VAULT.to_string()),
            vault_key_sealed_b64: Some(B64.encode(&sealed_vk)),
        };
        let header_json =
            serde_json::to_vec(&header).map_err(|e| StorageError::Schema(e.to_string()))?;
        let cipher = aead::seal(session.vault_key.as_bytes(), &sqlite_bytes, &header_json)?;

        let mut out = Vec::with_capacity(8 + header_json.len() + cipher.len());
        out.extend_from_slice(BACKUP_MAGIC);
        out.extend_from_slice(&(header_json.len() as u32).to_le_bytes());
        out.extend_from_slice(&header_json);
        out.extend_from_slice(&cipher);
        Ok(out)
    }

    /// `dir` 에 자동 백업 파일을 쓰고(0600), 같은 접두사의 오래된 파일을 `keep` 개만 남기고 지웁니다.
    /// `label` 은 파일 이름 끝에 붙는 구분자(예: 업데이트 전 백업이면 `pre-0.2.1`).
    pub fn write_auto_backup(
        &self,
        dir: &Path,
        label: Option<&str>,
        keep: usize,
    ) -> StorageResult<PathBuf> {
        let bytes = self.export_backup_with_vault_key()?;
        fsperm::ensure_private_dir(dir)?;
        let stamp = OffsetDateTime::now_utc();
        let mut name = format!(
            "{AUTO_BACKUP_PREFIX}{:04}{:02}{:02}-{:02}{:02}{:02}",
            stamp.year(),
            u8::from(stamp.month()),
            stamp.day(),
            stamp.hour(),
            stamp.minute(),
            stamp.second()
        );
        if let Some(l) = label {
            let safe: String = l
                .chars()
                .map(|c| {
                    if c.is_ascii_alphanumeric() || c == '.' || c == '-' {
                        c
                    } else {
                        '_'
                    }
                })
                .collect();
            name.push('-');
            name.push_str(&safe);
        }
        let path = dir.join(format!("{name}.{BACKUP_EXT}"));
        fsperm::write_private(&path, &bytes)?;
        prune_auto_backups(dir, keep)?;
        Ok(path)
    }
}

/// 자동 백업 파일(접두사 · 확장자 일치)을 최신 순으로 `keep` 개만 남깁니다. `keep == 0` 이면 정리하지 않습니다.
pub fn prune_auto_backups(dir: &Path, keep: usize) -> StorageResult<usize> {
    if keep == 0 {
        return Ok(0);
    }
    let mut files: Vec<PathBuf> = std::fs::read_dir(dir)?
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| {
            p.is_file()
                && p.extension().and_then(|x| x.to_str()) == Some(BACKUP_EXT)
                && p.file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| n.starts_with(AUTO_BACKUP_PREFIX))
                    .unwrap_or(false)
        })
        .collect();
    // 파일 이름에 UTC 시각이 들어가므로 이름 역순 = 최신 순.
    files.sort();
    files.reverse();
    let mut removed = 0;
    for old in files.into_iter().skip(keep) {
        if std::fs::remove_file(&old).is_ok() {
            removed += 1;
        }
    }
    Ok(removed)
}

/// 포맷 2(VaultKey 봉인) 백업 본문을 마스터 비밀번호로 엽니다.
pub(crate) fn decode_vault_keyed(
    header: &BackupHeader,
    header_bytes: &[u8],
    body: &[u8],
    password: &str,
) -> StorageResult<Vec<u8>> {
    if header.key_source.as_deref() != Some(KEY_SOURCE_VAULT) {
        return Err(StorageError::Corrupt("unknown backup key source".into()));
    }
    let salt = B64
        .decode(&header.salt_b64)
        .map_err(|e| StorageError::Corrupt(format!("salt base64: {e}")))?;
    let sealed_vk = B64
        .decode(header.vault_key_sealed_b64.as_deref().unwrap_or_default())
        .map_err(|e| StorageError::Corrupt(format!("vault key base64: {e}")))?;

    let mut master = bp_crypto::derive_master_key(password.as_bytes(), &salt, &header.kdf_params)?;
    let vk =
        aead::open(&master, &sealed_vk, VAULT_KEY_AAD).map_err(|_| StorageError::InvalidMaster);
    master.zeroize();
    let mut vk = vk?;
    if vk.len() != KEY_LEN {
        vk.zeroize();
        return Err(StorageError::Corrupt("vault key length".into()));
    }
    let mut key = [0u8; KEY_LEN];
    key.copy_from_slice(&vk);
    vk.zeroize();
    let plain = aead::open(&key, body, header_bytes)
        .map_err(|_| StorageError::Corrupt("backup body authentication failed".into()));
    key.zeroize();
    plain
}
