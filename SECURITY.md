# 보안 정책

## 지원 버전

가장 최근 릴리스만 보안 수정을 받습니다. 앱의 자동 업데이트(v0.2.0 부터)를 켜 두거나
[Releases](https://github.com/sizzlei/BoxPassword/releases/latest) 에서 최신 버전을 받으세요.

| 버전 | 지원 |
|---|---|
| 최신 릴리스 | ✅ |
| 그 이전 | ❌ |

## 취약점 제보

공개 이슈에 올리지 말고 아래 중 하나로 알려 주세요.

- GitHub [Security Advisories](https://github.com/sizzlei/BoxPassword/security/advisories/new) 비공개 제보
- 메일: sizzlei@icloud.com (제목에 `[BoxPassword security]`)

재현 절차 · 영향 범위 · 사용한 버전(설정 → 정보)과 OS 를 함께 적어 주세요.
접수 후 7일 안에 답하고, 확인된 문제는 수정 릴리스와 함께 공개합니다.

## 범위

- Vault 파일 · `.bpvault` 백업의 암호화(Argon2id · AES-256-GCM) 우회
- 잠금 상태에서 비밀값 노출, 클립보드 · 로그 · 임시 파일로의 유출
- 업데이트 서명 검증 우회
- 화면(웹뷰)의 스크립트 주입

알려진 제약(README 「알아둘 점」)에 적힌 동작은 범위 밖입니다.
