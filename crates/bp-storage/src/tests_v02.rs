//! v0.2 기능 테스트: 스키마 버전, 휴지통, 항목 수정, 일괄 가져오기, 설정, 비밀번호 없는 백업.

use super::*;

const PW: &str = "hunter2hunter";

fn disk_vault(dir: &tempfile::TempDir) -> Vault {
    let mut v = Vault::open(dir.path().join("vault.db")).unwrap();
    v.initialize(PW).unwrap();
    v
}

fn add(v: &Vault, title: &str) -> EntryId {
    v.create_entry(&NewEntry {
        title: title.into(),
        username: Some("andy".into()),
        url: Some("https://example.com".into()),
        secret: "s3cret!".into(),
    })
    .unwrap()
}

#[test]
fn new_file_gets_current_schema_version() {
    let dir = tempfile::tempdir().unwrap();
    let v = disk_vault(&dir);
    assert_eq!(v.schema_version().unwrap(), SCHEMA_VERSION);
    let meta: i32 = v
        .conn
        .query_row(
            "SELECT schema_version FROM vault_meta WHERE id = 1",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(meta, SCHEMA_VERSION);
}

#[test]
fn v01_file_is_migrated() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("vault.db");
    {
        // v0.1.x 파일 흉내: user_version 0, app_settings 없음.
        let v = disk_vault(&dir);
        let id = add(&v, "legacy");
        v.conn
            .execute_batch(
                "DROP TABLE app_settings; DROP INDEX idx_entries_deleted; PRAGMA user_version = 0;",
            )
            .unwrap();
        v.conn
            .execute("UPDATE vault_meta SET schema_version = 1", [])
            .unwrap();
        let _ = id;
    }
    let mut v = Vault::open(&path).unwrap();
    assert_eq!(v.schema_version().unwrap(), SCHEMA_VERSION);
    v.unlock(PW).unwrap();
    assert_eq!(v.list_entries().unwrap().len(), 1);
    assert!(v.get_settings().unwrap().backup_auto);
}

#[test]
fn newer_schema_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("vault.db");
    {
        let v = disk_vault(&dir);
        v.conn
            .pragma_update(None, "user_version", SCHEMA_VERSION + 1)
            .unwrap();
    }
    match Vault::open(&path) {
        Err(StorageError::NewerSchema { found, supported }) => {
            assert_eq!(found, SCHEMA_VERSION + 1);
            assert_eq!(supported, SCHEMA_VERSION);
        }
        other => panic!("expected NewerSchema, got {:?}", other.err()),
    }
}

#[test]
fn trash_restore_purge() {
    let dir = tempfile::tempdir().unwrap();
    let v = disk_vault(&dir);
    let a = add(&v, "a");
    let b = add(&v, "b");

    v.delete_entry(&a).unwrap();
    assert_eq!(v.list_entries().unwrap().len(), 1);
    assert_eq!(v.list_trash().unwrap().len(), 1);
    assert!(v.reveal_secret(&a).is_err());
    // 이미 휴지통인 항목을 다시 지우면 NotFound
    assert!(matches!(v.delete_entry(&a), Err(StorageError::NotFound)));

    v.restore_entry(&a).unwrap();
    assert_eq!(v.list_entries().unwrap().len(), 2);
    assert_eq!(v.reveal_secret(&a).unwrap(), "s3cret!");

    // 휴지통에 없는 항목은 영구 삭제 불가
    assert!(matches!(v.purge_entry(&b), Err(StorageError::NotFound)));
    v.delete_entry(&b).unwrap();
    v.purge_entry(&b).unwrap();
    assert!(v.list_trash().unwrap().is_empty());
    let versions: i64 = v
        .conn
        .query_row(
            "SELECT COUNT(*) FROM entry_versions WHERE entry_id = ?1",
            [b.to_string()],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(versions, 0, "버전 이력도 함께 지워져야 한다");

    // 보관 기간 정리: 40일 전에 지운 것처럼 만든 뒤 30일 기준 정리
    v.delete_entry(&a).unwrap();
    v.conn
        .execute(
            "UPDATE entries SET deleted_at = '2000-01-01T00:00:00Z' WHERE id = ?1",
            [a.to_string()],
        )
        .unwrap();
    assert_eq!(v.purge_trash_older_than(30).unwrap(), 1);
    assert_eq!(v.empty_trash().unwrap(), 0);
}

#[test]
fn update_meta() {
    let dir = tempfile::tempdir().unwrap();
    let v = disk_vault(&dir);
    let a = add(&v, "a");
    v.update_entry_meta(&a, "  GitHub ", Some(" "), Some("https://github.com"))
        .unwrap();
    let e = &v.list_entries().unwrap()[0];
    assert_eq!(e.title, "GitHub");
    assert_eq!(e.username, None, "공백만 있으면 비운다");
    assert_eq!(e.url.as_deref(), Some("https://github.com"));
    assert_eq!(
        e.current_version, 1,
        "메타 수정은 비밀번호 버전을 올리지 않는다"
    );
    assert!(v.update_entry_meta(&a, "  ", None, None).is_err());
}

#[test]
fn import_rows_transaction_and_duplicates() {
    let dir = tempfile::tempdir().unwrap();
    let v = disk_vault(&dir);
    add(&v, "existing");

    let mut dup = ImportRow::new("existing", "x");
    dup.username = Some("andy".into());
    dup.url = Some("https://example.com".into());
    let mut n1 = ImportRow::new("new1", "p1");
    n1.notes = Some("memo".into());
    n1.group = Some("Work".into());
    let mut n2 = ImportRow::new("new2", "p2");
    n2.group = Some("Work".into());
    let rows = vec![dup, n1, n2];
    let r = v.import_rows(&rows).unwrap();
    assert_eq!((r.imported, r.duplicates, r.created_groups), (2, 1, 1));
    assert_eq!(v.list_entries().unwrap().len(), 3);

    // 실패하면 전부 되돌린다: 빈 TOTP 가 아닌 잘못된 알고리즘 등으로 실패를 만들기 어렵기 때문에
    // 존재하지 않는 그룹 id 대신, 트랜잭션 API 자체로 확인한다.
    let before = v.list_entries().unwrap().len();
    let res: StorageResult<()> = v.transaction(|v| {
        add(v, "temp");
        Err(StorageError::Schema("boom".into()))
    });
    assert!(res.is_err());
    assert_eq!(v.list_entries().unwrap().len(), before);
}

#[test]
fn settings_roundtrip_and_clamp() {
    let dir = tempfile::tempdir().unwrap();
    let v = disk_vault(&dir);
    assert_eq!(v.get_settings().unwrap(), AppSettings::default());
    let s = AppSettings {
        backup_keep: 0,
        backup_interval_days: 1000,
        update_auto_check: false,
        backup_dir: Some("  ".into()),
        ..Default::default()
    };
    let saved = v.put_settings(&s).unwrap();
    assert_eq!(saved.backup_keep, 1);
    assert_eq!(saved.backup_interval_days, 90);
    assert_eq!(saved.backup_dir, None);
    assert_eq!(v.get_settings().unwrap(), saved);
}

#[test]
fn vault_keyed_backup_roundtrip_and_prune() {
    let dir = tempfile::tempdir().unwrap();
    let v = disk_vault(&dir);
    let a = add(&v, "a");
    let bdir = dir.path().join("backups");

    let p1 = v.write_auto_backup(&bdir, None, 2).unwrap();
    assert!(p1
        .file_name()
        .unwrap()
        .to_str()
        .unwrap()
        .starts_with(AUTO_BACKUP_PREFIX));
    // 다른 파일은 정리 대상이 아니다
    std::fs::write(bdir.join("manual.bpvault"), b"x").unwrap();
    for i in 0..3 {
        // 이름이 겹치지 않게 라벨을 붙인다
        v.write_auto_backup(&bdir, Some(&format!("t{i}")), 2)
            .unwrap();
    }
    let autos = std::fs::read_dir(&bdir)
        .unwrap()
        .filter(|e| {
            e.as_ref()
                .unwrap()
                .file_name()
                .to_str()
                .unwrap()
                .starts_with(AUTO_BACKUP_PREFIX)
        })
        .count();
    assert_eq!(autos, 2);
    assert!(bdir.join("manual.bpvault").exists());

    // 복구: 마스터 비밀번호로 열린다, 틀리면 InvalidMaster
    let bytes = v.export_backup_with_vault_key().unwrap();
    assert!(matches!(
        Vault::decode_backup(&bytes, "wrong-password"),
        Err(StorageError::InvalidMaster)
    ));
    let sqlite = Vault::decode_backup(&bytes, PW).unwrap();
    let restored = dir.path().join("restored.db");
    std::fs::write(&restored, sqlite).unwrap();
    let mut v2 = Vault::open(&restored).unwrap();
    assert_eq!(v2.schema_version().unwrap(), SCHEMA_VERSION);
    v2.unlock(PW).unwrap();
    assert_eq!(v2.reveal_secret(&a).unwrap(), "s3cret!");

    // 마스터 비밀번호를 바꾼 뒤에도 옛 백업은 옛 비밀번호로 열린다
    let mut v = v;
    v.change_master_password(PW, "new-password-123").unwrap();
    assert!(Vault::decode_backup(&bytes, PW).is_ok());
}

#[test]
fn backup_from_newer_schema_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let v = disk_vault(&dir);
    let bytes = v.export_backup(PW).unwrap();
    // 헤더의 schema_version 을 올려 다시 봉인할 수는 없으므로(AAD), 헤더만 바꾼 파일은
    // 스키마 검사에서 먼저 거부되어야 한다.
    let hlen = u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize;
    let mut header: serde_json::Value = serde_json::from_slice(&bytes[8..8 + hlen]).unwrap();
    header["schema_version"] = serde_json::json!(SCHEMA_VERSION + 1);
    let hjson = serde_json::to_vec(&header).unwrap();
    let mut forged = Vec::new();
    forged.extend_from_slice(&bytes[..4]);
    forged.extend_from_slice(&(hjson.len() as u32).to_le_bytes());
    forged.extend_from_slice(&hjson);
    forged.extend_from_slice(&bytes[8 + hlen..]);
    assert!(matches!(
        Vault::decode_backup(&forged, PW),
        Err(StorageError::NewerSchema { .. })
    ));
}
