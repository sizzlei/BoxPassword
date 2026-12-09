//! 비밀값 클립보드 복사와 자동 삭제.
//!
//! - 복사할 때 OS 클립보드 기록 · 클라우드 동기화 · 클립보드 관리자에 남지 않도록 표식을 붙입니다.
//!   macOS: `org.nspasteboard.ConcealedType`, Windows: `ExcludeClipboardContentFromMonitorProcessing`
//!   · `CanIncludeInClipboardHistory=0` · `CanUploadToCloudClipboard=0`.
//! - 일정 시간이 지나면, 그 사이 사용자가 다른 것을 복사하지 않았을 때만 비웁니다
//!   (평문 대신 SHA-256 해시만 들고 비교).

use std::time::Duration;

use sha2::{Digest, Sha256};
use zeroize::Zeroize;

pub const CLEAR_AFTER_MS_DEFAULT: u64 = 30_000;

fn hash_text(s: &str) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(s.as_bytes());
    let r = h.finalize();
    let mut o = [0u8; 32];
    o.copy_from_slice(&r);
    o
}

/// 클립보드 기록 · 동기화 제외 표식을 붙여 텍스트를 넣습니다.
fn set_concealed(cb: &mut arboard::Clipboard, text: &str) -> Result<(), arboard::Error> {
    let set = cb.set();
    #[cfg(target_os = "macos")]
    let set = {
        use arboard::SetExtApple;
        set.exclude_from_history()
    };
    #[cfg(target_os = "windows")]
    let set = {
        use arboard::SetExtWindows;
        set.exclude_from_monitoring()
            .exclude_from_cloud()
            .exclude_from_history()
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let set = {
        use arboard::SetExtLinux;
        set.exclude_from_history()
    };
    set.text(text.to_owned())
}

/// 비밀값을 복사하고 `delay_ms` 뒤에 자동으로 비웁니다. `text` 는 이 함수 안에서 zeroize 됩니다.
pub fn copy_secret(mut text: String, delay_ms: u64) -> Result<u64, String> {
    let result = arboard::Clipboard::new()
        .map_err(|e| e.to_string())
        .and_then(|mut cb| set_concealed(&mut cb, &text).map_err(|e| e.to_string()));
    let expected = hash_text(&text);
    text.zeroize();
    result?;

    let delay = delay_ms.max(1000);
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(delay));
        if let Ok(mut cb) = arboard::Clipboard::new() {
            if let Ok(mut cur) = cb.get_text() {
                if hash_text(&cur) == expected {
                    let _ = cb.clear();
                }
                cur.zeroize();
            }
        }
    });
    Ok(delay / 1000)
}

/// 클립보드를 즉시 비웁니다(현재 내용이 무엇이든).
pub fn clear() -> Result<(), String> {
    let mut cb = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    cb.clear().map_err(|e| e.to_string())
}

/// 건강 검진 등에서 비밀값 동일 여부를 해시로만 비교할 때 씁니다.
pub fn digest(s: &str) -> [u8; 32] {
    hash_text(s)
}
