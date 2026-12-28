#!/usr/bin/env python3
"""Extract reusable connection/BOM allocation templates from the supplied sample BOMs.

The RD sample workbooks encode *how* each fabric segment is sized: the quantity
column is a formula over rack count (e.g. ``=E12*18*4`` for compute node optics).
Those formulas are the allocation rules this tool must reuse instead of
re-inventing per segment. This script reads them verbatim, records the raw
formula plus the evaluated quantity, and derives a per-rack coefficient so a
later BOM with the same server/network shape can be matched and reused.

Outputs:
  js/connection-templates.js                (browser + node UMD data module)
  artifacts/rd-review/connection-templates.json  (evidence)
"""
from __future__ import annotations

import json
import re
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parents[1]
SOURCES = [
    ("gb300-spx-98", "Source/NCP_98_GB300_Aolani_MY v0.3 - Spectrum-X.xlsx", "spectrum-x", "Budgetary/Draft v0.3"),
    ("gb300-spx-182", "Source/NCP_182_GB300_Aolani_MY v0.9 - Spectrum-X.xlsx", "spectrum-x", "Budgetary/Draft v0.9"),
    ("gb300-ib-144", "Source/YCO_Aolani -144Rack-BomList-v0.4.xlsx", "infiniBand", "Budgetary/Draft v0.4"),
]

CATEGORY = {
    "Compute": "compute-node",
    "Compute Fabric": "compute-fabric",
    "Converged Eth Network": "converged-ci",
    "Converged Eth Network ": "converged-ci",
    "HPS": "converged-hps",
    "Control Plane & Obj Strg": "converged-control",
    "Core Pod Wide": "core-pod",
    "Spare ": "spare",
}


def classify(cat1: str, cat2: str) -> str:
    base = CATEGORY.get(cat1 or "", (cat1 or "other").strip().lower().replace(" ", "-"))
    role = (cat2 or "").strip().lower().replace(" ", "-")
    return f"{base}.{role}" if role else base


def load(path: Path):
    wb = openpyxl.load_workbook(path, data_only=False)
    values = openpyxl.load_workbook(path, data_only=True)
    ws = wb[wb.sheetnames[0]]
    wsv = values[values.sheetnames[0]]
    racks = None
    for row in ws.iter_rows(min_row=10, max_row=16):
        for cell in row:
            if isinstance(cell.value, (int, float)) and cell.value and cell.column_letter == "E":
                racks = int(cell.value)
                break
        if racks:
            break
    rows = []
    for r in range(12, ws.max_row + 1):
        cat1 = ws[f"A{r}"].value
        if not cat1:
            continue
        formula = ws[f"E{r}"].value
        qty = wsv[f"E{r}"].value
        rows.append({
            "row": r,
            "cat1": str(cat1).strip(),
            "cat2": (ws[f"B{r}"].value or ""),
            "opn": ws[f"C{r}"].value,
            "model": ws[f"D{r}"].value,
            "formula": formula if isinstance(formula, str) and formula.startswith("=") else None,
            "qty": qty if isinstance(qty, (int, float)) else None,
            "description": (ws[f"F{r}"].value or ""),
            "type": (ws[f"G{r}"].value or ""),
        })
    return racks, rows


def coefficient(row: dict, racks: int):
    """Return (perRack, perRackExact) when the rule scales with rack count."""
    qty = row.get("qty")
    if not qty or not racks:
        return None, None
    exact = qty / racks
    return round(exact, 6), abs(exact - round(exact)) < 1e-9


def main() -> int:
    templates = []
    for ident, rel, fabric, version in SOURCES:
        path = ROOT / rel
        if not path.exists():
            print(f"skip missing {rel}")
            continue
        racks, rows = load(path)
        segments = []
        for row in rows:
            key = classify(row["cat1"], row["cat2"])
            per_rack, integral = coefficient(row, racks or 0)
            segments.append({
                "key": key,
                "row": row["row"],
                "opn": row["opn"],
                "model": row["model"],
                "unitType": row["type"],
                "formula": row["formula"],
                "qty": row["qty"],
                "perRack": per_rack,
                "perRackIntegral": integral,
                "description": (row["description"] or "")[:110],
            })
        keyed = {}
        for seg in segments:
            keyed.setdefault(seg["key"], []).append(seg)
        templates.append({
            "id": ident,
            "source": rel,
            "version": version,
            "platform": "GB300 NVL72",
            "fabric": fabric,
            "racks": racks,
            "segments": segments,
            "bySegment": keyed,
            "match": {"platform": "GB300 NVL72", "fabric": fabric, "gpusPerRack": 72},
        })
        print(f"{ident}: racks={racks} rows={len(segments)} segments={len(keyed)}")

    payload = {
        "schema": "aolani.connection-templates/v1",
        "note": "Allocation rules copied verbatim from the supplied Budgetary/Draft sample BOMs. "
                "perRack is the derived coefficient; formula is the original cell expression. "
                "These are customer drafts, not NVIDIA-certified AVL quantities.",
        "templates": templates,
    }

    evidence = ROOT / "artifacts" / "rd-review" / "connection-templates.json"
    evidence.parent.mkdir(parents=True, exist_ok=True)
    evidence.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    js = ROOT / "js" / "connection-templates.js"
    body = json.dumps(payload, ensure_ascii=False)
    js.write_text(
        "/* Generated by scripts/extract-bom-templates.py — do not hand edit.\n"
        " * Reusable per-segment connection/BOM allocation rules copied from the supplied\n"
        " * sample BOMs (98 / 182 Spectrum-X, 144 InfiniBand). A later BOM whose shape\n"
        " * matches `match` can reuse the same allocation instead of re-deriving it.\n"
        " */\n"
        "(function (global) {\n"
        "  'use strict';\n"
        f"  const DATA = {body};\n"
        "  function find(profile) {\n"
        "    if (!profile) return null;\n"
        "    const candidates = DATA.templates.filter((t) => t.platform === (profile.platform || 'GB300 NVL72')\n"
        "      && t.fabric === profile.fabric\n"
        "      && (!profile.gpusPerRack || t.match.gpusPerRack === profile.gpusPerRack));\n"
        "    if (!candidates.length) return null;\n"
        "    if (!profile.racks) return candidates[0];\n"
        "    // Reuse the sample whose rack count is closest; records the source explicitly.\n"
        "    return candidates.slice().sort((a, b) => Math.abs(a.racks - profile.racks) - Math.abs(b.racks - profile.racks))[0];\n"
        "  }\n"
        "  function scale(template, racks) {\n"
        "    if (!template || !template.racks) return null;\n"
        "    const ratio = Number(racks) / template.racks;\n"
        "    return template.segments.map((s) => ({ key: s.key, opn: s.opn, model: s.model,\n"
        "      qty: s.qty == null ? null : Math.round(s.qty * ratio), from: s.qty, perRack: s.perRack,\n"
        "      formula: s.formula, scaled: true }));\n"
        "  }\n"
        "  global.ConnectionTemplates = { schema: DATA.schema, note: DATA.note, templates: DATA.templates, find, scale };\n"
        "})(typeof window !== 'undefined' ? window : globalThis);\n",
        encoding="utf-8",
    )
    print(f"wrote {evidence.relative_to(ROOT)} and {js.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
