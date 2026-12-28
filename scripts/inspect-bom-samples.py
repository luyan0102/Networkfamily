"""Read supplied BOM workbooks without modifying them; dump auditable source values."""
from pathlib import Path
import json
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "artifacts" / "rd-review"
OUT.mkdir(parents=True, exist_ok=True)
FILES = [
    ROOT / "Source" / "NCP_98_GB300_Aolani_MY v0.3 - Spectrum-X.xlsx",
    ROOT / "Source" / "NCP_182_GB300_Aolani_MY v0.9 - Spectrum-X.xlsx",
    ROOT / "Source" / "YCO_Aolani -144Rack-BomList-v0.4.xlsx",
]

def clean(value):
    if isinstance(value, str):
        return value.strip()
    return value

result = {}
for path in FILES:
    wb_formula = load_workbook(path, data_only=False, read_only=False)
    wb_values = load_workbook(path, data_only=True, read_only=False)
    book = {"path": str(path.relative_to(ROOT)), "sheets": {}}
    for ws in wb_formula.worksheets:
        wsv = wb_values[ws.title]
        rows = []
        for row in ws.iter_rows():
            cells = []
            for cell in row:
                if cell.value is None:
                    continue
                cached = wsv[cell.coordinate].value
                cells.append({
                    "cell": cell.coordinate,
                    "value": clean(cell.value),
                    "cached": clean(cached) if cached != cell.value else None,
                    "type": cell.data_type,
                })
            if cells:
                rows.append(cells)
        book["sheets"][ws.title] = {
            "state": ws.sheet_state,
            "dimensions": ws.dimensions,
            "merged": [str(rng) for rng in ws.merged_cells.ranges],
            "rows": rows,
        }
    result[path.name] = book
(OUT / "source-workbooks.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
for filename, book in result.items():
    print(f"\n===== {filename} =====")
    for sheet, data in book["sheets"].items():
        print(f"--- {sheet} ({data['state']}) {data['dimensions']} ---")
        for cells in data["rows"]:
            print(" | ".join(f"{c['cell']}={c['value']}" for c in cells))
