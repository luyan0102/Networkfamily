"""Compare generated workbook engine caches against actual recalculated formula results."""
from pathlib import Path
import json
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "artifacts" / "rd-review"
manifest = json.loads((BASE / "export-scenarios.json").read_text(encoding="utf-8"))
expected = {
    "su": ("Inputs", "B6"), "designRacks": ("Inputs", "B7"), "gpus": ("Inputs", "B8"),
    "leaves": ("Inputs", "B22"), "trayLeafLinks": ("Inputs", "B23"), "leafSpineLinks": ("Inputs", "B24"),
}
results = []
for case in manifest:
    filename = f"{case['name']}.xlsx"
    generated = BASE / "export-before-recalc" / filename
    recalculated = BASE / "export-after-recalc" / filename
    formula_wb = load_workbook(recalculated, data_only=False)
    value_wb = load_workbook(recalculated, data_only=True)
    raw_wb = load_workbook(generated, data_only=True)
    entry = {"name": case["name"], "fields": {}}
    for field, (sheet, coordinate) in expected.items():
        entry["fields"][field] = {
            "engine": case[field],
            "generatedCached": raw_wb[sheet][coordinate].value,
            "recalculated": value_wb[sheet][coordinate].value,
            "formula": formula_wb[sheet][coordinate].value,
        }
    entry["calcAfter"] = {cell: value_wb["Calc"][cell].value for cell in ["B6", "B7", "B8", "B9", "B10", "B11", "B12"]}
    results.append(entry)
output = BASE / "export-recalculation-comparison.json"
output.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps(results, ensure_ascii=False, indent=2))
for case in results:
    for field, values in case["fields"].items():
        assert values["engine"] == values["generatedCached"], (case["name"], field, "initial cache no longer stores current engine output")
        assert values["formula"] is not None, (case["name"], field, "expected formula missing")
