#!/usr/bin/env python3
"""GitHub Release 에 올릴 업데이트 매니페스트(latest.json)와 SHA256SUMS 를 만든다.

사용: make_latest_json.py <dist 디렉터리> <버전(v 없이)> <저장소 owner/name>

dist 아래에서 다음 파일을 찾는다(번들 job 이 이름을 맞춰 둔다).
  BoxPassword_<ver>_aarch64.app.tar.gz(.sig)   → darwin-aarch64
  BoxPassword_<ver>_x64-setup.exe(.sig)        → windows-x86_64 (NSIS)
"""
import hashlib
import json
import pathlib
import re
import sys
from datetime import datetime, timezone


def changelog_notes(version: str) -> str:
    path = pathlib.Path("CHANGELOG.md")
    if not path.exists():
        return ""
    text = path.read_text(encoding="utf-8")
    m = re.search(
        rf"^## \[?v?{re.escape(version)}\]?[^\n]*\n(.*?)(?=^## |\Z)", text, re.S | re.M
    )
    return m.group(1).strip() if m else ""


def main() -> int:
    dist, version, repo = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3]
    base = f"https://github.com/{repo}/releases/download/v{version}"
    files = {p.name: p for p in dist.rglob("*") if p.is_file()}

    targets = {
        "darwin-aarch64": f"BoxPassword_{version}_aarch64.app.tar.gz",
        "windows-x86_64": f"BoxPassword_{version}_x64-setup.exe",
    }
    platforms = {}
    for key, name in targets.items():
        art, sig = files.get(name), files.get(name + ".sig")
        if not art or not sig:
            print(f"::error::{key}: {name} 또는 .sig 가 없습니다", file=sys.stderr)
            return 1
        platforms[key] = {"signature": sig.read_text().strip(), "url": f"{base}/{name}"}

    notes = changelog_notes(version) or f"BoxPassword v{version}"
    notes += f"\n\n전체 변경 내역: https://github.com/{repo}/releases/tag/v{version}"
    manifest = {
        "version": version,
        "notes": notes,
        "pub_date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "platforms": platforms,
    }
    (dist / "latest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")

    sums = []
    for name in sorted(files):
        if name.endswith((".dmg", ".exe", ".tar.gz")):
            sums.append(f"{hashlib.sha256(files[name].read_bytes()).hexdigest()}  {name}")
    (dist / "SHA256SUMS").write_text("\n".join(sums) + "\n")
    print(json.dumps(manifest, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
