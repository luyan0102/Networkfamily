from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Optional

_LOG_PREFIX = re.compile(
    r"^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{4})\s+(.*)$"
)
_CRITICAL_KEYWORDS = (
    "bash",
    "sudo",
    "docker",
    "rollback",
    "configure replace",
    "configure revert",
    "write erase",
    "reload",
    "netadmin",
    "aaa",
    "local-user",
    "password",
    "user-interface",
    "delete ",
    "format ",
)
_FAILURE_WORDS = ("failed", "denied", "failure", "rejected", "unsuccessful", "not successful")


def parse_timestamp(text: str) -> datetime:
    value = text.strip()
    try:
        parsed = datetime.strptime(value, "%Y-%m-%d %H:%M:%S %z")
    except ValueError:
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError as exc:
            raise ValueError(f"Invalid TACACS timestamp: {text!r}") from exc
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def classify_risk(command: str, result: Optional[str] = None) -> str:
    lowered = command.lower()
    if any(keyword in lowered for keyword in _CRITICAL_KEYWORDS):
        return "critical"
    if result is not None and result.lower() == "deny":
        return "warning"
    return "info"


def parse_log_line(category: str, line: str, source_file: str = "") -> Optional[dict]:
    if category not in {"authentication", "authorization", "accounting"}:
        return None
    raw_line = line.rstrip("\r\n")
    match = _LOG_PREFIX.match(raw_line)
    if match is None or "\t" not in match.group(2):
        return None
    try:
        event_time = parse_timestamp(match.group(1)).astimezone(timezone.utc)
    except ValueError:
        return None
    remainder = match.group(2)
    event = {
        "event_time": event_time,
        "category": category,
        "profile": "",
        "raw_line": raw_line,
        "source_file": source_file,
        "is_simulation": False,
    }
    if category == "authentication":
        parts = remainder.split("\t", 4)
        if len(parts) != 5:
            return None
        message = parts[4]
        lowered = message.lower()
        succeeded = "succeeded" in lowered or "success" in lowered
        failed = any(word in lowered for word in _FAILURE_WORDS)
        result = "failure" if failed else ("success" if succeeded else "unknown")
        event.update(result=result, service="shell", command=message,
                     risk_level="info" if result == "success" else "warning")
        fields = parts[:4]
    elif category == "authorization":
        parts = remainder.split("\t", 7)
        if len(parts) != 8:
            return None
        decision = parts[5].lower()
        command = parts[7]
        event.update(profile=parts[4], result=decision, service=parts[6], command=command,
                     risk_level=classify_risk(command, decision))
        fields = parts[:4]
    else:
        parts = remainder.split("\t", 6)
        if len(parts) != 7:
            return None
        action = parts[4].lower()
        command = parts[6]
        event.update(result=action, service=parts[5], command=command,
                     risk_level=classify_risk(command, "permit"))
        fields = parts[:4]
    event.update(device_ip=fields[0], username=fields[1], port=fields[2], client_ip=fields[3])
    return event


def parse_tacacs_config(text: str) -> dict:
    accounts = []
    devices = []
    kind = ""
    name = ""
    profiles = []
    addresses = []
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
            profiles = []
            addresses = []
            depth = 1
        if kind == "user":
            for value in re.findall(r"\bprofile\s*=\s*([^\s;]+)", line):
                profile = value.strip("\"'")
                if profile not in profiles:
                    profiles.append(profile)
        elif kind == "device":
            for value in re.findall(r"\baddress\s*=\s*([^\s;]+)", line):
                address = value.strip("\"'")
                if address not in addresses:
                    addresses.append(address)
        depth += line.count("{") - line.count("}")
        if depth > 0:
            continue
        if kind == "user":
            accounts.append({"username": name.strip("\"'"), "profiles": profiles, "status": "active"})
        elif kind == "device":
            visible = [address for address in addresses if address != "127.0.0.1"]
            address = ", ".join(visible or addresses[:1])
            devices.append({"name": name.strip("\"'"), "address": address, "profiles": []})
        kind = ""
    return {"accounts": accounts, "devices": devices}
