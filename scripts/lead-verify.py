#!/usr/bin/env python3
"""Lead verification runner: every acceptance gate in one pass.

Runs the node suites, the lead acceptance harness, the doc/handoff gates and the
browser suites, then prints a single PASS/FAIL table and writes JSON evidence to
artifacts/repair/integration/lead-verify.json.

Usage:
    python3 -B scripts/lead-verify.py                # assumes :8765 is serving
    python3 -B scripts/lead-verify.py --start-server # starts python -m http.server 8765

Exit code 0 only when every gate passes.
"""
from __future__ import annotations

import json
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "artifacts" / "repair" / "integration" / "lead-verify.json"

NODE_GATES = [
    ("engine", ["node", "tests/engine.test.js"]),
    ("topology-engine", ["node", "tests/topology-engine.test.js"]),
    ("b300-engine", ["node", "tests/engine-b300.test.js"]),
    ("b300-export", ["node", "tests/b300-export.test.js"]),
    ("b300-topology", ["node", "tests/b300-topology.test.js"]),
    ("custom-fabric", ["node", "tests/custom-fabric.test.js"]),
    ("materials", ["node", "tests/materials.test.js"]),
    ("layout", ["node", "tests/layout.test.js"]),
    ("source-optics", ["node", "tests/source-optics.test.js"]),
    ("chassis", ["node", "tests/chassis.test.js"]),
    ("connection-templates", ["node", "tests/connection-templates.test.js"]),
    ("topology-firewall", ["node", "tests/topology-firewall.test.js"]),
    ("lead-acceptance", ["node", "artifacts/repair/integration/acceptance.js"]),
    ("doc-consistency", ["node", "scripts/check-doc-consistency.mjs"]),
    ("handoff-numeric", ["node", "scripts/check-handoff.mjs"]),
    ("reference-audit", ["node", "scripts/refresh-reference-audit.mjs", "--check"]),
    ("ra-conformance", ["node", "scripts/check-ra-conformance.mjs"]),
    ("full-matrix", ["node", "scripts/check-matrix.mjs"]),
]

BROWSER_GATES = [
    ("browser", ["python3", "-B", "tests/browser.test.py"]),
    ("topology-browser", ["python3", "-B", "tests/topology-browser.test.py"]),
    ("rail-plane-browser", ["python3", "-B", "tests/rail-plane-browser.test.py"]),
    ("north-south-browser", ["python3", "-B", "tests/north-south-browser.test.py"]),
    ("custom-designer", ["python3", "-B", "tests/custom-designer.test.py"]),
    ("supervision-browser", ["python3", "-B", "tests/supervision-browser.test.py"]),
    ("sidebar-custom-entry", ["python3", "-B", "tests/sidebar-custom-entry.test.py"]),
    ("rack-ux", ["python3", "-B", "tests/rack-ux-browser.py"]),
    ("layout-browser", ["python3", "-B", "tests/layout-browser.py"]),
    ("page-experience", ["python3", "-B", "tests/page-experience.test.py"]),
    ("accessibility", ["python3", "-B", "tests/accessibility.test.py"]),
    ("security", ["python3", "-B", "tests/lead-acceptance-security.test.py"]),
    ("rd-alignment", ["python3", "-B", "tests/rd-alignment.test.py"]),
    ("shared-contract", ["python3", "-B", "tests/shared-app-contract.test.py"]),
    ("documents", ["python3", "-B", "tests/documents.test.py"]),
    ("b300-browser", ["python3", "-B", "tests/b300-browser.test.py"]),
]


def server_up() -> bool:
    try:
        with urllib.request.urlopen("http://127.0.0.1:8765/", timeout=3) as response:
            return response.status == 200
    except Exception:
        return False


def wait_port(timeout: float = 15.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        with socket.socket() as sock:
            sock.settimeout(0.5)
            if sock.connect_ex(("127.0.0.1", 8765)) == 0:
                return True
        time.sleep(0.3)
    return False


def run(name: str, command: list[str], timeout: int = 600) -> dict:
    started = time.time()
    try:
        proc = subprocess.run(command, cwd=str(ROOT), capture_output=True, text=True, timeout=timeout)
        code, out, err = proc.returncode, proc.stdout, proc.stderr
    except subprocess.TimeoutExpired:
        code, out, err = 124, "", "timeout"
    tail = [line for line in (out + "\n" + err).strip().splitlines() if line.strip()][-3:]
    return {"name": name, "command": " ".join(command), "exit": code, "seconds": round(time.time() - started, 1), "tail": tail}


def main() -> int:
    start_server = "--start-server" in sys.argv
    server = None
    if start_server and not server_up():
        server = subprocess.Popen([sys.executable, "-m", "http.server", "8765"], cwd=str(ROOT),
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        wait_port()
        print("started static server on :8765")

    results = []
    try:
        for name, command in NODE_GATES:
            results.append(run(name, command))
        if server_up():
            for name, command in BROWSER_GATES:
                results.append(run(name, command))
        else:
            results.append({"name": "browser-gates", "command": "(skipped)", "exit": 2,
                            "seconds": 0, "tail": ["no static server on 127.0.0.1:8765; rerun with --start-server"]})
    finally:
        if server is not None:
            server.terminate()

    failed = [r for r in results if r["exit"] != 0]
    width = max(len(r["name"]) for r in results) + 2
    print()
    for r in results:
        status = "PASS" if r["exit"] == 0 else ("SKIP" if r["exit"] == 2 else "FAIL")
        print(f"{status:5} {r['name']:<{width}} exit={r['exit']:<3} {r['seconds']:>6}s  {r['tail'][-1][:90] if r['tail'] else ''}")
    print(f"\n{len(results) - len(failed)}/{len(results)} gates passed")

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"generatedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "results": results}, ensure_ascii=False, indent=2), encoding="utf-8")
    return 0 if not failed else 1


if __name__ == "__main__":
    raise SystemExit(main())
