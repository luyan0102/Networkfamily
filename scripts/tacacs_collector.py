#!/usr/bin/env python3
# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

LOG_PREFIX = re.compile(r"^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{4})\s+(.*)$")
CRITICAL = (
    "bash", "sudo", "docker", "rollback", "configure replace", "configure revert",
    "write erase", "reload", "netadmin", "aaa", "local-user", "password",
    "user-interface", "delete ", "format ",
)
LOG_PARSERS = {}


def parse_timestamp(text):
    value = text.strip()
    try:
        parsed = datetime.strptime(value, "%Y-%m-%d %H:%M:%S %z")
    except ValueError:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def classify_risk(command, result=None):
    lowered = command.lower()
    if any(keyword in lowered for keyword in CRITICAL):
        return "critical"
    if result is not None and result.lower() == "deny":
        return "warning"
    return "info"


def parse_log_line(category, line, source_file=""):
    raw_line = line.rstrip("\r\n")
    match = LOG_PREFIX.match(raw_line)
    if match is None or "\t" not in match.group(2):
        return None
    try:
        event_time = parse_timestamp(match.group(1)).astimezone(timezone.utc)
    except ValueError:
        return None
    remainder = match.group(2)
    event = {
        "event_time": event_time, "category": category, "profile": "",
        "raw_line": raw_line, "source_file": source_file, "is_simulation": False,
    }
    if category == "authentication":
        parts = remainder.split("\t", 4)
        if len(parts) != 5:
            return None
        message = parts[4]
        lowered = message.lower()
        failed = any(word in lowered for word in ("failed", "denied", "failure", "rejected", "unsuccessful", "not successful"))
        succeeded = "succeeded" in lowered or "success" in lowered
        result = "failure" if failed else ("success" if succeeded else "unknown")
        event.update(
            result=result,
            service="shell", command=message, risk_level="info" if result == "success" else "warning",
        )
    elif category == "authorization":
        parts = remainder.split("\t", 7)
        if len(parts) != 8:
            return None
        decision = parts[5].lower()
        command = parts[7]
        event.update(
            profile=parts[4], result=decision, service=parts[6], command=command,
            risk_level=classify_risk(command, decision),
        )
    elif category == "accounting":
        parts = remainder.split("\t", 6)
        if len(parts) != 7:
            return None
        action = parts[4].lower()
        command = parts[6]
        event.update(
            result=action, service=parts[5], command=command,
            risk_level=classify_risk(command, "permit"),
        )
    else:
        return None
    event.update(device_ip=parts[0], username=parts[1], port=parts[2], client_ip=parts[3])
    return event


def parse_auth_line(line, source_file=""):
    return parse_log_line("authentication", line, source_file)


def parse_authz_line(line, source_file=""):
    return parse_log_line("authorization", line, source_file)


def parse_acct_line(line, source_file=""):
    return parse_log_line("accounting", line, source_file)


LOG_PARSERS.update({
    "authentication.log": parse_auth_line,
    "authorization.log": parse_authz_line,
    "accounting.log": parse_acct_line,
})
MAX_EVENTS_PER_BATCH = 1000
MAX_BYTES_PER_BATCH = 512 * 1024


def parse_config(text):
    accounts, devices = [], []
    kind = name = ""
    profiles, addresses = [], []
    depth = 0
    for source_line in text.splitlines():
        line = source_line.split("#", 1)[0].strip()
        if not line:
            continue
        if depth == 0:
            header = re.match(r"^(user|device)\s+([^\s{]+)\s*\{(.*)$", line)
            if header is None:
                continue
            kind, name, line = header.groups()
            profiles, addresses = [], []
            depth = 1
        values = re.findall(r"\b(profile|address)\s*=\s*([^\s;]+)", line)
        if kind == "user":
            for _, value in values:
                profile = value.strip("\"'")
                if profile not in profiles:
                    profiles.append(profile)
        elif kind == "device":
            for key, value in values:
                address = value.strip("\"'")
                if key == "address" and address not in addresses:
                    addresses.append(address)
        depth += line.count("{") - line.count("}")
        if depth > 0:
            continue
        if kind == "user":
            accounts.append({"username": name.strip("\"'"), "profiles": profiles, "status": "active"})
        elif kind == "device":
            visible = [address for address in addresses if address != "127.0.0.1"]
            devices.append({
                "name": name.strip("\"'"), "address": ", ".join(visible or addresses[:1]),
                "profiles": [],
            })
        kind = ""
    return {"accounts": accounts, "devices": devices}


def load_state(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {"files": {}}


def read_config(path):
    try:
        return parse_config(path.read_text(encoding="utf-8", errors="replace"))
    except OSError:
        return {"accounts": [], "devices": []}


def read_new_events(log_dir, previous_state, max_events=MAX_EVENTS_PER_BATCH, max_bytes=MAX_BYTES_PER_BATCH):
    events = []
    files = dict(previous_state.get("files", {}))
    remaining_bytes = max_bytes
    for filename, parser in LOG_PARSERS.items():
        if len(events) >= max_events or remaining_bytes <= 0:
            break
        path = log_dir / filename
        try:
            stat = path.stat()
        except FileNotFoundError:
            continue
        previous = files.get(filename, {})
        offset = previous.get("offset", 0) if previous.get("inode") == stat.st_ino else 0
        if stat.st_size < offset:
            offset = 0
        if offset >= stat.st_size:
            files[filename] = {"inode": stat.st_ino, "offset": offset}
            continue
        read_length = min(remaining_bytes, stat.st_size - offset)
        with path.open("rb") as stream:
            stream.seek(offset)
            chunk = stream.read(read_length)
        position = 0
        consumed = 0
        while position < len(chunk):
            newline = chunk.find(b"\n", position)
            if newline < 0 or len(events) >= max_events:
                break
            raw = chunk[position:newline]
            if raw.endswith(b"\r"):
                raw = raw[:-1]
            event = parser(raw.decode("utf-8", errors="replace"), filename)
            if event is not None:
                events.append(event)
            consumed = newline + 1
            position = newline + 1
        files[filename] = {"inode": stat.st_ino, "offset": offset + consumed}
        remaining_bytes -= consumed
    return events, {"files": files}


def collect_once(log_dir, config_path, state):
    payload = read_config(config_path)
    events, next_state = read_new_events(log_dir, state)
    payload["events"] = events
    return payload, next_state


def encode_json_value(value):
    if isinstance(value, datetime):
        return value.isoformat()
    raise TypeError(f"Unsupported JSON value: {type(value).__name__}")


def post_payload(api_url, token, payload):
    request = urllib.request.Request(
        api_url.rstrip("/") + "/api/v1/ops/tacacs/ingest",
        data=json.dumps(payload, default=encode_json_value).encode("utf-8"),
        headers={"X-Ingest-Token": token, "Content-Type": "application/json"}, method="POST",
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.status == 200


def write_state(path, state):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    path.parent.chmod(0o700)
    descriptor, temporary = tempfile.mkstemp(prefix=path.name + ".", dir=path.parent)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
            json.dump(state, stream, sort_keys=True)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def build_parser():
    parser = argparse.ArgumentParser(description="Upload new TACACS+ configuration and audit events")
    parser.add_argument("--api-url", default=os.environ.get("NF_API_URL", "http://127.0.0.1:18080"))
    parser.add_argument("--token", default=os.environ.get("TACACS_INGEST_TOKEN"))
    parser.add_argument("--log-dir", default="/var/log/tac_plus-ng")
    parser.add_argument("--config", default="/usr/local/etc/tac_plus-ng.cfg")
    parser.add_argument("--state", default="/home/aolani/.local/state/nf-tacacs-collector.json")
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--verbose", action="store_true")
    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    if not args.token and not args.dry_run:
        print("TACACS_INGEST_TOKEN is required", file=sys.stderr)
        return 2
    state_path = Path(args.state)
    try:
        state = load_state(state_path)
    except (OSError, ValueError, TypeError) as exc:
        print(f"Collector read failed: {exc}", file=sys.stderr)
        return 1
    batches = 0
    while True:
        try:
            payload, next_state = collect_once(Path(args.log_dir), Path(args.config), state)
        except (OSError, ValueError, TypeError) as exc:
            print(f"Collector read failed: {exc}", file=sys.stderr)
            return 1
        print(
            f"accounts={len(payload['accounts'])} devices={len(payload['devices'])} "
            f"events={len(payload['events'])} dry_run={str(args.dry_run).lower()}"
        )
        if args.verbose:
            print("state=" + str(state_path))
        if args.dry_run:
            return 0
        try:
            accepted = post_payload(args.api_url, args.token, payload)
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            print(f"Collector upload failed: {exc}", file=sys.stderr)
            return 1
        if not accepted:
            print("Collector upload failed: API returned a non-200 status", file=sys.stderr)
            return 1
        try:
            write_state(state_path, next_state)
        except OSError as exc:
            print(f"Collector state write failed: {exc}", file=sys.stderr)
            return 1
        batches += 1
        if len(payload["events"]) < MAX_EVENTS_PER_BATCH or batches >= 5:
            return 0
        state = next_state


if __name__ == "__main__":
    sys.exit(main())
