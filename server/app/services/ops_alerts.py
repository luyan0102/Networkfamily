from __future__ import annotations

import hashlib
import re
from datetime import datetime, timezone
from typing import Any, Optional

from sqlalchemy.orm import Session

from app.models import OpsAlert, utc_now

SEVERITIES = ("critical", "high", "warning", "info")
SOURCES = ("tacacs", "switch", "syslog", "nightingale")
STATUSES = ("open", "acknowledged", "in_progress", "closed")


def normalize_severity(value: Any) -> str:
    text = str(value or "").strip().lower()
    return text if text in SEVERITIES else "warning"


def normalize_source(value: Any) -> str:
    text = str(value or "").strip().lower()
    if text in {"tacacs+", "tacacs_ng", "tac_plus"}:
        text = "tacacs"
    if text in {"sw", "switch_alarm", "switch_alert"}:
        text = "switch"
    if text in {"syslog-ng", "log"}:
        text = "syslog"
    if text in {"n9e", "nightingale_alert"}:
        text = "nightingale"
    return text if text in SOURCES else "switch"


def parse_time(value: Any) -> datetime:
    if isinstance(value, datetime):
        return value if value.tzinfo is not None else value.replace(tzinfo=timezone.utc)
    if isinstance(value, (int, float)) and value > 0:
        stamp = float(value)
        if stamp > 10_000_000_000:
            stamp = stamp / 1000.0
        return datetime.fromtimestamp(stamp, tz=timezone.utc)
    text = str(value or "").strip()
    if re.fullmatch(r"\d{10}(?:\.\d+)?|\d{13}", text):
        stamp = float(text)
        if stamp > 10_000_000_000:
            stamp = stamp / 1000.0
        return datetime.fromtimestamp(stamp, tz=timezone.utc)
    if text:
        try:
            normalized = text.replace("Z", "+00:00")
            parsed = datetime.fromisoformat(normalized)
            return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=timezone.utc)
        except ValueError:
            pass
    return utc_now()


def alert_hash(source: str, external_id: str, device_ip: str, title: str, occurred_at: datetime) -> str:
    material = "|".join([source, external_id or "", device_ip or "", title or "", occurred_at.astimezone(timezone.utc).isoformat()])
    return hashlib.sha256(material.encode("utf-8")).hexdigest()


def upsert_alert(
    db: Session,
    *,
    source: Any,
    title: str,
    severity: Any = "warning",
    message: str = "",
    device_ip: str = "",
    device_id: str = "",
    rack_code: str = "",
    asset_no: str = "",
    link_id: str = "",
    project_id: Optional[str] = None,
    external_id: Optional[str] = None,
    occurred_at: Any = None,
    raw: Optional[dict[str, Any]] = None,
) -> tuple[OpsAlert, bool]:
    src = normalize_source(source)
    seen = parse_time(occurred_at)
    ext = str(external_id or "").strip()
    digest = alert_hash(src, ext, device_ip, title, seen)
    existing = db.query(OpsAlert).filter(OpsAlert.dedup_hash == digest).first()
    if existing is not None:
        existing.last_seen_at = max(existing.last_seen_at.replace(tzinfo=timezone.utc) if existing.last_seen_at and existing.last_seen_at.tzinfo is None else (existing.last_seen_at or seen), seen)
        if message and not existing.message:
            existing.message = str(message)
        existing.updated_at = utc_now()
        return existing, False
    alert = OpsAlert(
        project_id=project_id, source=src, external_id=ext or None, dedup_hash=digest,
        severity=normalize_severity(severity), status="open",
        title=str(title or "未命名告警")[:300], message=str(message or ""),
        device_ip=str(device_ip or "")[:100], device_id=str(device_id or "")[:200],
        rack_code=str(rack_code or "")[:100], asset_no=str(asset_no or "")[:200],
        link_id=str(link_id or "")[:200], raw_json=raw or {},
        first_seen_at=seen, last_seen_at=seen,
    )
    db.add(alert)
    return alert, True


def alert_out(alert: OpsAlert) -> dict:
    return {
        "id": alert.id, "project_id": alert.project_id, "source": alert.source,
        "external_id": alert.external_id, "severity": alert.severity, "status": alert.status,
        "title": alert.title, "message": alert.message, "device_ip": alert.device_ip,
        "device_id": alert.device_id, "rack_code": alert.rack_code, "asset_no": alert.asset_no,
        "link_id": alert.link_id, "assignee": alert.assignee, "notes": alert.notes,
        "first_seen_at": alert.first_seen_at, "last_seen_at": alert.last_seen_at,
        "acknowledged_by_id": alert.acknowledged_by_id, "acknowledged_at": alert.acknowledged_at,
        "closed_by_id": alert.closed_by_id, "closed_at": alert.closed_at,
        "created_at": alert.created_at, "updated_at": alert.updated_at,
    }
