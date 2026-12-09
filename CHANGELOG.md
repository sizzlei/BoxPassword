# Changelog

## [0.3.0]

### 화면
- 화면 전체를 Argus CSS Framework(2.0.6, red 테마)로 다시 그림 — 사이드바 · 목록 · 상세 3단 구성, 좁은 창에서는 사이드바가 아이콘 레일로 접힘.
- 상세: 머리(제목 · 도메인 · 수정 시각 · 버전) + 「로그인 정보」 「2단계 인증」 「메모」 「비밀번호 이력」 카드. 변경 기한이 지나면 상단 경고와 「지금 변경」.
- 목록: 그룹 색 이니셜 · 2단계 인증 · 변경 기한 · 즐겨찾기 표시, 사이드바에 「변경 필요」 필터 추가.
- 건강 검진은 요약 4장 + 항목별 카드, 휴지통은 표로. 설정은 탭(보안 · 백업 · 일반 · 정보) 모달.
- 시작 · 잠금 · 오류 화면을 브랜드 패널이 있는 2단 화면으로, Quick Search 를 명령 팔레트 형태로(⇧↵ 사용자명 복사 추가).
- 빨간색은 주 버튼 · 선택 표시에만 쓰고, 상태색(경고 · 위험)은 상태에만.
- 단축키: ↑↓ 목록 이동, ⌘C 선택 항목 비밀번호 복사, ⌘, 설정.
- 글꼴(Manrope · JetBrains Mono) · 아이콘(Phosphor)을 앱에 내장 — 외부 요청 없음.

### 보완
- 0.2.0 에서 웹뷰 CSP 와 인라인 style 이 충돌해 일부 화면이 깨지던 문제 — 인라인 style 을 모두 없애고 CSP 를 `style-src 'self'` 로 좁힘.
- 기본 창 크기 1280×800, 최소 980×640.

## [0.2.0]

v0.1.x 에서는 이 버전을 한 번 직접 설치해야 합니다. 이후로는 앱이 새 버전을 확인해 설치합니다.
Windows 는 `-setup.exe`(NSIS) 만 배포합니다 — `.msi` 로 설치했다면 제거 후 설치(Vault 파일은 남음).

### 새 기능
- 자동 업데이트: 시작 30초 뒤 · 하루 한 번 확인(설정에서 끄기), 서명 확인 → 설치 전 백업 → 잠금 → 설치 → 재시작, 이 버전 건너뛰기, 트레이 항목.
- 휴지통: 지운 항목 복원 · 영구 삭제 · 비우기, 보관 기간(기본 30일) 지나면 자동 정리.
- 항목 정보 수정: 제목 · 사용자명 · URL.
- 자동 백업: 기본 켬, 7일마다 · 8개 보관 · Vault 옆 `backups/`(폴더 변경 가능). 파일 전체 봉인, 백업 시점의 마스터 비밀번호로 복구.

### 보완
- 비활동 · 슬립 자동 잠금을 백엔드에서 판단(창을 숨겨도 동작). macOS 슬립 감지를 벽시계 기준으로 고침.
- 클립보드 복사에 기록 · 클라우드 동기화 · 클립보드 관리자 제외 표식.
- 웹뷰 CSP 적용, 인라인 스크립트 분리, 항목 URL 은 http(s) 만 기본 브라우저로 열기.
- 데이터 폴더 0700 · Vault · 백업 파일 0600(macOS), 백업 쓰기를 원자적으로.
- 스키마 버전 기록 — 더 새 버전이 만든 Vault · 백업은 열지 않고 안내 화면 표시.
- CSV 가져오기를 한 트랜잭션으로, 같은 제목 · 사용자명 · URL 은 중복으로 건너뜀.
- 복구한 Vault 와 맞지 않는 키체인 키 정리.
- 의존성 갱신(번들 SQLite 취약점 RUSTSEC-2026-0459 등), CI 에 cargo audit · Dependabot.

### 알려진 제약
- 키체인 자동 잠금 해제를 켜면 잠금은 화면만 가림(트레이 · Quick Search 계속 동작).
- `vault.db` 의 제목 · 사용자명 · URL 은 평문(백업은 전체 봉인).
- 정식 코드 서명 없음 — macOS 는 업데이트 뒤 키체인 접근을 다시 물을 수 있음.

## [unreleased] — v0.1.0-rc

### Core security
- Argon2id KDF + AES-256-GCM AEAD 봉인 포맷 `[ver:u8|alg:u8|nonce:12|ct|tag:16]`, AAD 에 항목 id+필드명 포함.
- `MasterKey`/`VaultKey` Zeroize ZeroizeOnDrop, `Debug` 는 `<redacted>` 만 노출.
- 마스터 비밀번호 변경 — vault_key 재봉인으로 옛 비번 무효화.

### Storage
- 단일 SQLite 파일(WAL) — `vault_meta / entries / entry_versions / groups` (초기 설계 문서의 `password_policies / otp_links / audit_log` 는 만들지 않았다).
- 멱등 ALTER + `pragma_table_info` 마이그레이션 (`favorite`, `group_id`, `notes_cipher`, `totp_seed_cipher`,
  `totp_algorithm`, `totp_period`, `totp_digits`, `rotation_days`).
- `.bpvault` 백업 포맷: `MAGIC("BPV1") | header_len | header_json | aead_body`, AAD 에 헤더 통째.
- 변경 이력 append-only, 임의 시점 롤백은 새 버전으로 기록.

### Password tooling
- `bp-passgen`: 정책 기반 무작위 + Diceware 스타일 패스프레이즈(256 단어 임베드).
- zxcvbn 3.x 강도 평가 래퍼 (`StrengthSummary`).
- 클립보드 복사 시 SHA-256 해시 기반 자동 클리어, 사용자가 다른 것 복사했으면 건드리지 않음.

### TOTP
- RFC 6238 HMAC-SHA1/SHA-256/SHA-512, 주기 1~3600초, 자릿수 6~10.
- `otpauth://` URL과 raw base32 시크릿 모두 파싱(범위 밖 파라미터는 기본값으로 fallback).
- 항목별 시드 봉인(`AAD = box-password/entry/totp/v1:<id>`), config 는 plain 컬럼.
- UI 는 1초마다 코드/도넛 갱신, 클릭 복사.

### Import / Export
- `.bpvault` 내보내기/복구 — 다이얼로그 통합, 기존 파일은 `vault.db.bak` 보존.
- **CSV 가져오기** — 1Password / Bitwarden / Chrome 등에서 export 한 CSV 직접 붙여넣기.
  헤더에서 name/title, username, password, url, notes, folder, totp 자동 인식.
  folder 열의 값은 그룹으로 자동 생성.

### Desktop integration
- Tauri 2.x 메인 윈도우 + Quick Search 보조 윈도우.
- 메뉴바 트레이 — 잠금/해제 상태 배지, 즐겨찾기/최근 서브메뉴(클릭 즉시 복사), 즉시 비밀번호 생성, 잠그기/클립보드 비우기/종료.
- 글로벌 단축키 ⌘⇧K → Quick Search 팝오버 — Enter 로 클립보드 복사, ↑↓ 이동, Esc 닫기.
- `arboard` 클립보드 — 30초 SHA-256 해시 비교 자동 클리어.
- **자동 입력(키스트로크) 기능 v0.1 에서 제거** — 모든 패스워드 전달은 클립보드 경유.
- 메인 창 close 버튼 → 종료 대신 hide.

### Auto-lock / Notifications / Rotation
- 자동 잠금: 활동 타이머(1/5/15/30/60분), 창 blur 시 즉시 잠금 옵션, **시스템 슬립 감지 후 자동 잠금**.
- `tauri-plugin-notification` 시스템 알림 — 자동 잠금, 슬립 잠금, 클립보드 클리어, 변경 주기 도래.
- **비밀번호 변경 주기**: 항목별 `rotation_days` (30~365, 사용 안 함).
  - 잠금 해제 직후 1회 자동 검사 → overdue / upcoming 카운트 토스트 + 알림.
  - 상세 헤더에 ⏰/⚠/🗓 pill, 클릭 시 즉시 수정.

### Health / Discovery
- 사이드바 그룹 — 8색 팔레트, 인라인 이름 편집/색상 순환/삭제.
- 건강 검진 대시보드 — 평균 강도, 약한/중복/노후 비밀번호 카운트 + 항목별 점프.
- 항목 필터: 전체 / 즐겨찾기 / 최근 / 그룹별. 정렬: 제목순 / 최근 수정 / 즐겨찾기 우선.

### UX / Branding
- 빨강 톤 팔레트 (다크/라이트) + 황금 액센트(TOTP/카운트다운/클립보드 도넛).
- 강철 vault 문 + 황금 콤비네이션 다이얼 + 코너 볼트 아이콘 (32/128/256/512/1024 + 트레이 변형).
- UI 내부 공통 SVG 심볼(`#boxpassword-mark`) — 상단바·셋업·잠금 화면 일관.
- 모달 fade+scale 진입, 토스트 slide-up, 빈 상태 자물쇠 일러스트 + 단축키 힌트.

### Tests / Docs
- `bp-crypto`: KDF/AEAD/TOTP RFC 6238 벡터(SHA-1/256/512) 포함.
- `bp-storage`: 초기화 → CRUD → 즐겨찾기 → 메모 → TOTP → 마스터 변경 → 그룹 → 백업/복구 라운드트립.
- `docs/FEATURES.md`, `docs/SETUP_MAC.md`, `docs/TEST_CHECKLIST.md`.

---

다음 후보(v0.2~):
- 코드사인 + 공증 + 자동 업데이트(`tauri-plugin-updater`)
- 멀티 vault / 빠른 전환
- macOS NSWorkspace 정식 슬립 감지
- 첨부 파일(라이선스 키 PDF, 복구 코드 이미지)
- 브라우저 확장 연동
- BoxOTP 외부 연동 구체 구현
- 항목 카운터 기반 HOTP 지원
