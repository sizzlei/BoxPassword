# BoxPassword

내 컴퓨터 안에만 두는 패스워드 금고. 서버도 계정도 없이, 마스터 비밀번호로 봉인한 파일 하나에 모든 항목을 저장하는 데스크톱 패스워드 매니저입니다.

Rust + Tauri 2 · macOS (Apple Silicon) / Windows (x64)

**[소개 페이지](https://sizzlei.github.io/BoxPassword/)** · **[사용자 가이드](https://sizzlei.github.io/BoxPassword/guide.html)** · **[내려받기](https://github.com/sizzlei/BoxPassword/releases/latest)**

![BoxPassword 메인 화면](docs/screenshots/03-main.png)

## 주요 기능

- **로컬 봉인 저장** — Argon2id로 키를 도출하고 패스워드·메모·TOTP 시드를 필드별로 AES-256-GCM 봉인해 SQLite 파일 하나에 저장
- **변경 이력 · 휴지통** — 비밀번호를 바꿀 때마다 이전 값이 버전으로 남고 원하는 시점으로 복원. 지운 항목은 휴지통에서 복원
- **TOTP 2단계 인증** — `otpauth://` URL 또는 base32 시크릿, SHA-1/256/512
- **패스워드 생성기** — 정책 기반 무작위 + 패스프레이즈, zxcvbn 강도 표시
- **Quick Search와 트레이** — 전역 단축키로 검색 팝오버, 메뉴바에서 즐겨찾기·최근 항목 즉시 복사
- **건강 검진** — 약한·중복·오래된 비밀번호 감지, 항목별 변경 주기 알림
- **백업과 가져오기** — 봉인된 `.bpvault` 백업/복구, 주기 자동 백업, 1Password·Bitwarden·Chrome·Safari CSV 가져오기
- **자동 업데이트** — GitHub Releases 를 확인해 서명이 맞는 새 버전만 설치(설치 전 백업)
- **자동 잠금** — 비활동 시간, 시스템 슬립, 창 포커스 이탈. 클립보드는 기본 30초 뒤 자동 삭제
- **OS 보안 저장소 연동(선택)** — macOS 키체인 / Windows 자격 증명 관리자로 자동 잠금 해제

화면별 사용법은 [사용자 가이드](https://sizzlei.github.io/BoxPassword/guide.html)([원문](docs/USER_GUIDE.md))에 있습니다.

## 설치

[Releases](https://github.com/sizzlei/BoxPassword/releases/latest)에서 설치 파일을 내려받습니다. 정식 코드 서명을 받지 않은 빌드라 첫 실행 때 OS 경고를 한 번 넘겨야 합니다. v0.2.0 부터는 앱이 새 버전을 확인해 직접 설치하므로, v0.1.x 에서는 v0.2.0 을 한 번만 손으로 설치하면 됩니다.

| OS | 파일 | 첫 실행 |
|---|---|---|
| macOS 11+ (Apple Silicon) | `.dmg` | 앱 우클릭 → 열기, 또는 `xattr -dr com.apple.quarantine /Applications/BoxPassword.app` |
| Windows 10 (1809+) / 11 (x64) | `-setup.exe` (NSIS) | SmartScreen → 추가 정보 → 실행 |

v0.1.x 를 `.msi` 로 설치했다면 제어판에서 제거한 뒤 `-setup.exe` 로 설치하세요. Vault 파일은 그대로 남습니다.

Intel Mac용 빌드는 제공하지 않습니다.

## 보안 구조

```
마스터 비밀번호
   │  Argon2id (m=64MiB, t=3, p=1, salt 16B)
   ▼
MasterKey (32B) ──AES-256-GCM──▶ 봉인된 VaultKey   (vault_meta)
                                     │
VaultKey (32B, 무작위) ──AES-256-GCM──▶ 패스워드 / 메모 / TOTP 시드   (필드별 봉인)
```

- 봉인 포맷: `[ver:1 | alg:1 | nonce:12 | ciphertext | tag:16]`
- AAD에 항목 id와 필드 종류를 포함(`box-password/entry/secret/v1:<id>` 등)해, 봉인값을 다른 항목·필드로 옮기면 복호화 실패
- 마스터 비밀번호 변경은 VaultKey 재봉인만 수행. 항목 데이터는 그대로, 옛 비밀번호는 즉시 무효
- `MasterKey` / `VaultKey`는 `ZeroizeOnDrop`, 입력 비밀번호는 사용 직후 zeroize
- 클립보드 자동 삭제는 SHA-256 해시 비교로, 사용자가 그 사이 다른 것을 복사했으면 건드리지 않음
- 모든 패스워드 전달은 클립보드 경유. 자동 입력(키스트로크)은 사용하지 않음. 복사할 때 클립보드 기록 · 클라우드 클립보드 · 클립보드 관리자 제외 표식(macOS `ConcealedType`, Windows 기록 · 클라우드 · 모니터링 제외)
- 화면(웹뷰) CSP: 스크립트는 앱 번들의 파일만(`script-src 'self'`), 외부 연결 없음. 항목 URL 은 `http(s)` 만 기본 브라우저로 연다
- 파일 권한(macOS): 데이터 폴더 0700, `vault.db` · 백업 0600. 스키마 버전을 파일에 기록하고, 더 새 버전이 만든 파일은 열지 않음
- 자동 백업 · 업데이트 전 백업(`.bpvault` 포맷 2)은 VaultKey 로 파일 전체를 봉인하고, 마스터 비밀번호로 봉인된 VaultKey 를 헤더에 담아 백업 시점의 마스터 비밀번호로 연다
- 업데이트는 minisign 서명과 서명에 기록된 버전이 모두 맞을 때만 설치한다

### 보안 점검 (v0.2.0)

| 항목 | 상태 | 조치 |
|---|---|---|
| 잠금 상태의 비밀값 노출 | 알려진 제약 | 키체인 자동 해제를 켜면 잠금은 화면만 가림(아래 알아둘 점) |
| 슬립 · 비활동 잠금 | 적용 | 백엔드 판단, 벽시계 기준 슬립 감지 |
| 웹뷰 스크립트 주입 | 적용 | CSP, 출력 이스케이프, 인라인 스크립트 없음 |
| 클립보드 유출 | 적용 | 자동 삭제 + 기록 · 동기화 제외 표식 |
| 파일 권한 | 적용 | 0700 / 0600 (macOS) |
| 백업 · 복구 | 적용 | 원자적 쓰기, 스키마 버전 확인, 키체인 키 불일치 정리 |
| 업데이트 무결성 | 적용 | 서명 + 서명 버전 확인, 설치 전 백업 |
| 의존성 취약점 | 적용 | CI `cargo audit`, Dependabot |
| 메타데이터 평문 | 알려진 제약 | `vault.db` 의 제목 · 사용자명 · URL 은 평문(백업 파일은 전체 봉인) |

### 알아둘 점

- 마스터 비밀번호를 잊으면 복구 경로가 없습니다.
- `vault.db` 에서 봉인되는 것은 비밀번호 · 메모 · TOTP 시드입니다. 항목 제목 · 사용자명 · URL · 그룹 이름 · 변경 사유는 평문이라 파일을 손에 넣으면 어떤 서비스에 계정이 있는지 알 수 있습니다(백업 `.bpvault` 는 파일 전체가 봉인됨).
- OS 자격 증명 저장소 자동 잠금 해제를 켜면 잠금(수동 · 자동 · 슬립)은 화면만 가리고 VaultKey 는 메모리에 남아 트레이 · Quick Search 가 계속 동작합니다. 자리를 비울 때 비밀번호가 꺼내지지 않아야 한다면 이 기능을 끄세요.
- 마스터 비밀번호를 바꿔도 VaultKey 는 그대로입니다. 바꾸기 전에 복사된 `vault.db` · 백업은 옛 비밀번호로 계속 열립니다.
- 정식 코드 서명이 없어 macOS 에서는 업데이트 뒤 키체인 접근을 다시 물을 수 있습니다.
- 업데이트 확인(기본 켬)은 github.com 에 접속합니다. BoxPassword 가 외부와 통신하는 유일한 경우이며 설정에서 끌 수 있습니다.
- 기기 간 동기화 기능이 없습니다. `BOX_PASSWORD_VAULT_PATH` 환경 변수로 Vault 파일 위치를 동기화 폴더로 옮길 수는 있지만 충돌 병합은 지원하지 않습니다.
- 개인 프로젝트이며 외부 보안 감사를 받지 않았습니다.

## 단축키

| 동작 | macOS | Windows |
|---|---|---|
| Quick Search (전역) | ⌘⇧K | Win+Shift+K |
| 새 항목 | ⌘N | Ctrl+N |
| 검색 | ⌘F | Ctrl+F |
| Vault 잠그기 | ⌘L | Ctrl+L |
| 모달·팝오버 닫기 | Esc | Esc |

## 개발

Rust(stable), Node.js 20+, Tauri CLI v2가 필요합니다.

```bash
# macOS
./scripts/setup-mac.sh                 # Xcode CLT, Homebrew, rustup, Node, Tauri CLI 설치
cd crates/bp-app && cargo tauri dev    # 개발 모드
./scripts/build-release.sh             # 릴리스 빌드 → target/release/bundle/{macos,dmg}/
```

```powershell
# Windows — 환경 준비는 docs/SETUP_WIN.md 참고
cd crates\bp-app; cargo tauri dev
.\scripts\build-release.ps1            # → target\release\bundle\nsis\
```

자세한 환경 구성: [macOS](docs/SETUP_MAC.md) · [Windows](docs/SETUP_WIN.md) · 수동 테스트 항목: [TEST_CHECKLIST](docs/TEST_CHECKLIST.md)

### 테스트

```bash
cargo test -p bp-core -p bp-crypto -p bp-passgen -p bp-storage -p bp-otp
```

`bp-app`은 Tauri 그래픽 의존성 때문에 자동 테스트 대상에서 제외합니다.

### 디렉터리 구조

```
BoxPassword/
├─ crates/
│  ├─ bp-core/       도메인 타입 (Entry, PasswordPolicy, EntryVersion)
│  ├─ bp-crypto/     Argon2id, AES-GCM, TOTP, Zeroize 래퍼
│  ├─ bp-passgen/    무작위/패스프레이즈 생성, zxcvbn 강도 평가
│  ├─ bp-storage/    SQLite Vault — 스키마, 봉인 CRUD, 백업, 마스터 변경
│  ├─ bp-otp/        OtpProvider 트레잇 (외부 OTP 연동 자리)
│  └─ bp-app/        Tauri 호스트, 트레이, Quick Search, 키체인
├─ ui/               index.html (메인 창), quick.html (Quick Search 팝오버)
├─ docs/             가이드 문서와 GitHub Pages 사이트
├─ scripts/          환경 설치 / 릴리스 빌드 스크립트
└─ .github/workflows/build.yml
```

### 릴리스

main 푸시와 PR 에서는 fmt · clippy · test · `cargo audit` 만 돌고, `v*` 태그를 푸시하면 검사 → 버전 주입 → macOS(arm64)·Windows(x64) 번들 → 업데이트 매니페스트(`latest.json`) → GitHub Release 게시까지 수행합니다. 태그에 `-` 가 있으면(`v0.3.0-beta.1`) pre-release 로 올라가 자동 업데이트 대상에서 빠집니다.

```bash
git tag v0.2.0
git push origin v0.2.0
```

#### 업데이트 서명 키 (최초 1회)

자동 업데이트는 minisign 키로 서명한 패키지만 설치합니다. 태그 빌드 전에 한 번 준비합니다.

```bash
cargo tauri signer generate -w ~/.tauri/boxpassword-updater.key   # 비밀번호 입력
cat ~/.tauri/boxpassword-updater.key.pub                          # 공개키
```

1. 공개키 내용을 `crates/bp-app/tauri.conf.json` 의 `plugins.updater.pubkey` 자리(`REPLACE_WITH_TAURI_UPDATER_PUBLIC_KEY`)에 넣고 커밋
2. 저장소 Settings → Secrets → Actions 에 `TAURI_SIGNING_PRIVATE_KEY`(개인키 파일 내용) · `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` 등록
3. 개인키 · 비밀번호는 저장소 밖(오프라인)에도 백업 — 잃으면 이미 설치된 앱이 더 이상 업데이트를 받을 수 없습니다

공개키가 자리표시자이거나 시크릿이 없으면 태그 빌드의 번들 단계가 실패합니다. 로컬 빌드(`build-release.sh/.ps1`)는 업데이트 패키지 없이 설치 파일만 만들고, 공개키가 자리표시자인 빌드는 자동 설치를 거부합니다.

태그의 SemVer가 빌드 직전에 `Cargo.toml`과 `crates/bp-app/tauri.conf.json`의 버전을 덮어쓰므로 저장소의 버전 값은 손으로 올리지 않아도 됩니다.

### 문서 사이트

`docs/` 폴더가 GitHub Pages로 배포됩니다. `docs/guide.html`은 같은 폴더의 마크다운(`USER_GUIDE.md`, `SETUP_MAC.md`, `SETUP_WIN.md`)을 읽어 그대로 보여주므로, 가이드 내용은 마크다운만 고치면 됩니다.

## 라이선스

Apache License 2.0 — [LICENSE](LICENSE) 참고.
