//! Vault · 백업 파일 권한.
//!
//! Unix(macOS) 에서는 새로 만드는 데이터 디렉터리를 0700, Vault · 백업 파일을 0600 으로 둡니다.
//! Windows 는 사용자 프로필 아래(%APPDATA%) ACL 을 그대로 따릅니다.

use std::io;
use std::path::Path;

/// 디렉터리가 없으면 만들고, 이번에 새로 만든 경우에만 0700 으로 좁힙니다.
/// (사용자가 Vault 위치를 기존 동기화 폴더 등으로 지정한 경우 그 폴더 권한은 건드리지 않음)
pub fn ensure_private_dir(dir: &Path) -> io::Result<()> {
    if dir.as_os_str().is_empty() || dir.exists() {
        return Ok(());
    }
    std::fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

/// 파일을 소유자만 읽고 쓸 수 있게(0600) 합니다. 파일이 없으면 아무것도 하지 않습니다.
pub fn restrict_file(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if path.exists() {
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
        }
    }
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

/// 내용을 0600 파일로 씁니다(기존 파일은 덮어씀). 임시 파일에 쓴 뒤 rename 해
/// 중간에 실패해도 기존 파일이 반쯤 덮이지 않게 합니다.
pub fn write_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        ensure_private_dir(parent)?;
    }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = std::path::PathBuf::from(tmp);
    {
        use std::io::Write;
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts.open(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    restrict_file(&tmp)?;
    std::fs::rename(&tmp, path)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn private_dir_and_file_modes() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("a/b");
        ensure_private_dir(&dir).unwrap();
        assert_eq!(
            std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777,
            0o700
        );

        let f = dir.join("x.bin");
        write_private(&f, b"hello").unwrap();
        assert_eq!(std::fs::read(&f).unwrap(), b"hello");
        assert_eq!(
            std::fs::metadata(&f).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
}
