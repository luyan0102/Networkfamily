"""Extract evaluated reference rows from recalculated source workbooks."""
from pathlib import Path
import json
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "artifacts" / "rd-review" / "recalculated"
CONFIG = {
    "spectrum-98-v0.3.xlsx": ("GB300 BOM - SPX", list(range(12, 25)) + list(range(36, 43))),
    "spectrum-182-v0.9.xlsx": ("GB300 BOM - SPX", list(range(12, 25)) + list(range(36, 43))),
    "ib-144-v0.4.xlsx": ("Sheet2", [12, 13, 14, 35, 38, 40, 44, 46, 47, 49, 51, 52, 53, 54, 56, 58, 59, 63, 64, 69, 76, 84, 88, 96, 99, 108, 111, 112, 114, 115, 116, 117, 119, 120, 121, 122, 123, 124]),
}
result = {}
for filename, (sheet, rows) in CONFIG.items():
    wb = load_workbook(BASE / filename, data_only=True)
    ws = wb[sheet]
    result[filename] = []
    for row in rows:
        result[filename].append({
            "row": row,
            "category": ws.cell(row, 1).value,
            "role": ws.cell(row, 2).value,
            "opn": ws.cell(row, 3).value,
            "model": ws.cell(row, 4).value,
            "quantity": ws.cell(row, 5).value,
            "description": ws.cell(row, 6).value,
            "type": ws.cell(row, 7).value,
        })
out = ROOT / "artifacts" / "rd-review" / "evaluated-source-rows.json"
out.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps(result, ensure_ascii=False, indent=2))
