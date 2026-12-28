"""Record the exact reviewed input and implementation versions (read-only inputs)."""
from pathlib import Path
from datetime import datetime, timezone
import hashlib
import json

ROOT = Path(__file__).resolve().parents[1]
FILES = [
    "Source/NCP 144 + 16 x GB300 NVL72 with XDR Design v0.5.pdf",
    "Source/NCP_98_GB300_Aolani_MY v0.3 - Spectrum-X.xlsx",
    "Source/NCP_182_GB300_Aolani_MY v0.9 - Spectrum-X.xlsx",
    "Source/YCO_Aolani -144Rack-BomList-v0.4.xlsx",
    "research/roce-rd.txt", "research/ib-rd.txt",
    "js/engine.js", "js/engine-ib.js", "js/architecture.js", "js/architecture-editor.js",
    "js/topology-catalog.js", "js/topology-engine.js", "js/topology-editor.js",
    "js/bom-document.js", "js/xlsx-writer.js", "js/app.js", "js/custom-fabric.js",
    "js/custom-designer.js", "js/layout-model.js", "js/layout-renderer.js",
    "js/layout-studio.js", "js/data-hall.js", "js/data-hall-excel.js",
    "js/project-store.js", "js/workspace-navigation.js", "js/x6-fabric.js",
    "js/page-experience.js", "index.html", "styles.css",
    "tests/engine.test.js", "tests/topology-engine.test.js", "tests/custom-fabric.test.js",
    "tests/layout.test.js", "exchange/latest-bom-package-ib.json",
]
records = []
for name in FILES:
    path = ROOT / name
    stat = path.stat()
    records.append({
        "path": name,
        "bytes": stat.st_size,
        "modifiedUtc": datetime.fromtimestamp(stat.st_mtime, timezone.utc).isoformat(),
        "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
    })
output = {"recordedUtc": datetime.now(timezone.utc).isoformat(), "files": records}
destination = ROOT / "artifacts" / "rd-review" / "audited-source-fingerprints.json"
destination.write_text(json.dumps(output, ensure_ascii=False, indent=2), encoding="utf-8")
print(destination)
for record in records:
    if record["path"] in {"js/engine.js", "js/topology-catalog.js", "tests/custom-fabric.test.js"}:
        print(record["path"], record["sha256"])
