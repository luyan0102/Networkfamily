"""Validate local Markdown links in the independent RD/BOM review report."""
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / "docs" / "audit" / "rd-bom-web-review-2026-11-23.md"
text = REPORT.read_text(encoding="utf-8")
missing = []
links = re.findall(r"(?<!!)\[[^\]]*\]\((<[^>]+>|[^\s)]+)\)", text)
for raw in links:
    target = raw[1:-1] if raw.startswith("<") else raw.split()[0]
    if re.match(r"^[a-z]+://", target, re.I) or target.startswith("#"):
        continue
    path = target.split("#", 1)[0]
    if not path:
        continue
    resolved = Path(path) if path.startswith("/") else (REPORT.parent / path).resolve()
    if not resolved.exists():
        missing.append((raw, str(resolved)))
if missing:
    for raw, path in missing:
        print("MISSING", raw, "=>", path)
    raise SystemExit(1)
assert "（独立" not in text, "Unresolved placeholder"
print(f"PASS — {len(links)} local report links checked, {len(text.splitlines())} report lines")
