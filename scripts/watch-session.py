#!/usr/bin/env python3
"""Watch another DSH session (same workspace) so new work is only handed over
when that session is actually free.

DSH gives the root agent no cross-session messaging tool, so coordination happens
through shared files plus this watcher. It reports:

  * how recently the target session wrote an event (its log file mtime),
  * how recently the workspace files it touches were written,
  * whether it has published completion artifacts,
  * a single verdict: busy | quiet | idle | done.

Exit codes (so a caller or a scheduled check can branch on them):
  0  idle  — no session activity for --idle-minutes: safe to hand over the next task
  1  done  — completion artifacts exist: review the work, then hand over
  2  busy  — session is actively producing: do NOT hand over
  3  quiet — session log is stale but its files changed recently: still working,
            wait for both to settle

Usage:
  python3 scripts/watch-session.py --session session-eb5c69ee-1afc-4ba6-8691-ace69169d9c5
  python3 scripts/watch-session.py --session ... --idle-minutes 8 --json
  python3 scripts/watch-session.py --session ... --shell   # `export ...` lines
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SESSIONS = Path.home() / ".dsh" / "sessions"

# Files whose write activity means "the other agent is still working".
WATCHED = [
    "js/engine.js", "js/engine-ib.js", "js/architecture.js", "js/bom-document.js",
    "js/topology-engine.js", "js/topology-editor.js", "js/x6-fabric.js",
    "js/layout-model.js", "js/layout-studio.js", "js/data-hall-excel.js",
    "tests/engine.test.js", "tests/source-optics.test.js", "tests/custom-fabric.test.js",
    "tests/topology-engine.test.js",
]

COMPLETION_ARTIFACTS = [
    "artifacts/repair/original/bom/completion.md",
    "artifacts/repair/original/bom/receipt.json",
]


def session_log(workspace: Path, session_id: str) -> Path | None:
    """Sessions live under ~/.dsh/sessions/<slugged-workspace>/<session-id>/."""
    # Session dirs are named "<slugged workspace>/<session id>"; the exact slug
    # format is an implementation detail, so match by the session id itself.
    candidates = sorted(SESSIONS.glob(f"*/{session_id}"))
    if not candidates:
        candidates = sorted(SESSIONS.glob(f"*{session_id}*"))
    for base in candidates:
        if base.is_dir():
            logs = sorted(base.glob("session*.jsonl*"))
            if logs:
                return max(logs, key=lambda p: p.stat().st_mtime)
    return None


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--session", required=True, help="target session id")
    parser.add_argument("--workspace", default=str(ROOT))
    parser.add_argument("--idle-minutes", type=float, default=10.0)
    parser.add_argument("--busy-seconds", type=float, default=120.0)
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--shell", action="store_true")
    args = parser.parse_args()

    workspace = Path(args.workspace).resolve()
    now = time.time()
    log = session_log(workspace, args.session)
    report = {"session": args.session, "workspace": str(workspace), "checkedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z")}

    if log:
        log_mtime = log.stat().st_mtime
        report["sessionLog"] = str(log)
        report["sessionLogBytes"] = log.stat().st_size
        report["sessionIdleSeconds"] = round(now - log_mtime)
    else:
        report["sessionLog"] = None
        report["sessionIdleSeconds"] = None

    files = []
    for rel in WATCHED:
        path = workspace / rel
        if not path.exists():
            continue
        files.append({"path": rel, "idleSeconds": round(now - path.stat().st_mtime), "bytes": path.stat().st_size})
    files.sort(key=lambda item: item["idleSeconds"])
    report["files"] = files
    newest = files[0] if files else None
    report["newestChangedFile"] = newest
    report["fileIdleSeconds"] = newest["idleSeconds"] if newest else None

    done = [rel for rel in COMPLETION_ARTIFACTS if (workspace / rel).exists()]
    report["completionArtifacts"] = done

    session_idle = report["sessionIdleSeconds"]
    file_idle = report["fileIdleSeconds"]
    idle_limit = args.idle_minutes * 60

    if done:
        verdict, code = "done", 1
    elif session_idle is not None and session_idle <= args.busy_seconds:
        verdict, code = "busy", 2
    elif file_idle is not None and file_idle <= idle_limit:
        verdict, code = "quiet", 3
    elif session_idle is None or session_idle > idle_limit:
        verdict, code = "idle", 0
    else:
        verdict, code = "busy", 2
    report["verdict"] = verdict
    report["safeToHandOver"] = verdict in ("idle", "done")
    report["idleMinutes"] = args.idle_minutes

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    elif args.shell:
        print(f"export SESSION_STATE={verdict}")
        print(f"export SESSION_SAFE_TO_HANDOVER={'1' if report['safeToHandOver'] else '0'}")
        print(f"export SESSION_IDLE_SECONDS={session_idle if session_idle is not None else -1}")
        print(f"export SESSION_NEWEST_FILE={newest['path'] if newest else ''}")
    else:
        print(f"target      : {args.session}")
        print(f"verdict     : {verdict.upper()}  (safeToHandOver={report['safeToHandOver']})")
        print(f"session log : idle {session_idle}s" if session_idle is not None else "session log : not found")
        if newest:
            print(f"newest file : {newest['path']}  idle {newest['idleSeconds']}s")
        print(f"completion  : {', '.join(done) if done else 'none yet'}")
        print(f"thresholds  : busy<= {args.busy_seconds:.0f}s, idle> {args.idle_minutes:g}min")
    return code


if __name__ == "__main__":
    raise SystemExit(main())
