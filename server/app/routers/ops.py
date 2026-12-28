from __future__ import annotations

import hashlib
import secrets
from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.config import settings
from app.database import get_db
from app.models import TacacsAccount, TacacsAuditEvent, TacacsDevice
from app.security import CurrentSession, require_permission
from app.services.tacacs_parser import parse_timestamp
from app.services.ops_alerts import upsert_alert

router = APIRouter(prefix="/ops", tags=["ops"])
_CATEGORIES = {"authentication", "authorization", "accounting"}
_RISK_LEVELS = ("critical", "high", "warning", "info")


class TacacsAccountIn(BaseModel):
    username: str = Field(min_length=1, max_length=200)
    profiles: List[str] = Field(default_factory=list)
    status: str = "active"


class TacacsDeviceIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    address: str = ""
    profiles: List[str] = Field(default_factory=list)


class TacacsEventIn(BaseModel):
    event_time: str
    device_ip: str
    username: str
    port: str = ""
    client_ip: str = ""
    profile: str = ""
    category: str
    result: str = ""
    service: str = ""
    command: str = ""
    risk_level: str = "info"
    raw_line: str = ""
    is_simulation: bool = False
    source_file: str = ""
    dedup_hash: Optional[str] = None


class TacacsIngestIn(BaseModel):
    accounts: List[TacacsAccountIn] = Field(default_factory=list)
    devices: List[TacacsDeviceIn] = Field(default_factory=list)
    events: List[TacacsEventIn] = Field(default_factory=list)


def require_ingest_token(x_ingest_token: Optional[str] = Header(default=None)) -> None:
    expected = settings.TACACS_INGEST_TOKEN
    if not expected:
        raise HTTPException(status_code=503, detail="TACACS ingest token 未配置")
    if not x_ingest_token or not secrets.compare_digest(x_ingest_token, expected):
        raise HTTPException(status_code=403, detail="Invalid or missing TACACS ingest token")


def event_hash(event: TacacsEventIn, category: str, event_time: datetime) -> str:
    material = "|".join([
        category, event_time.astimezone(timezone.utc).isoformat(), event.device_ip,
        event.username, event.port, event.command, event.raw_line,
    ])
    return hashlib.sha256(material.encode("utf-8")).hexdigest()


def update_last_auth(db: Session, event: TacacsEventIn, event_time: datetime) -> None:
    if event.category.strip().lower() != "authentication" or event.result not in {"success", "failure"}:
        return
    account = db.query(TacacsAccount).filter(TacacsAccount.username == event.username).first()
    if account is None:
        return
    previous = account.last_auth_at
    if previous is not None and previous.tzinfo is None:
        previous = previous.replace(tzinfo=timezone.utc)
    if previous is None or event_time > previous:
        account.last_auth_result = event.result
        account.last_auth_at = event_time


@router.post("/tacacs/ingest")
def ingest_tacacs(
    payload: TacacsIngestIn,
    request: Request,
    _: None = Depends(require_ingest_token),
    db: Session = Depends(get_db),
):
    accounts_upserted = 0
    for item in payload.accounts:
        account = db.query(TacacsAccount).filter(TacacsAccount.username == item.username).first()
        if account is None:
            account = TacacsAccount(username=item.username)
            db.add(account)
        account.profiles_json = item.profiles
        account.status = item.status or "active"
        accounts_upserted += 1
    devices_upserted = 0
    for item in payload.devices:
        device = db.query(TacacsDevice).filter(TacacsDevice.name == item.name).first()
        if device is None:
            device = TacacsDevice(name=item.name)
            db.add(device)
        device.address = item.address
        device.profiles_json = item.profiles
        devices_upserted += 1
    db.flush()
    inserted = duplicate = skipped = 0
    errors = []
    seen_hashes = set()
    for index, item in enumerate(payload.events):
        category = item.category.strip().lower()
        try:
            event_time = parse_timestamp(item.event_time).astimezone(timezone.utc)
            if category not in _CATEGORIES:
                raise ValueError(f"unsupported category {item.category!r}")
        except ValueError as exc:
            skipped += 1
            if len(errors) < 20:
                errors.append(f"events[{index}]: {exc}")
            continue
        dedup_hash = item.dedup_hash or event_hash(item, category, event_time)
        exists = dedup_hash in seen_hashes or db.query(TacacsAuditEvent).filter(
            TacacsAuditEvent.dedup_hash == dedup_hash
        ).first() is not None
        if exists:
            duplicate += 1
            continue
        seen_hashes.add(dedup_hash)
        db.add(TacacsAuditEvent(
            event_time=event_time, device_ip=item.device_ip, username=item.username,
            port=item.port, client_ip=item.client_ip, profile=item.profile, category=category,
            result=item.result, service=item.service, command=item.command,
            risk_level=item.risk_level or "info", raw_line=item.raw_line,
            is_simulation=item.is_simulation, source_file=item.source_file, dedup_hash=dedup_hash,
        ))
        if (item.risk_level or "info").lower() in {"critical", "high"}:
            upsert_alert(
                db, source="tacacs", title=f"TACACS {category} {item.result or ''}".strip(),
                severity=item.risk_level, message=item.command or item.raw_line or item.result,
                device_ip=item.device_ip, external_id=dedup_hash, occurred_at=event_time,
                raw={"username": item.username, "profile": item.profile, "category": category},
            )
        update_last_auth(db, item, event_time)
        inserted += 1
    result = {
        "accounts_upserted": accounts_upserted, "devices_upserted": devices_upserted,
        "events_inserted": inserted, "events_duplicate": duplicate,
        "events_skipped": skipped, "errors": errors,
    }
    write_audit(db, actor_id=None, action="tacacs.ingest", entity_type="tacacs", detail=result, request=request)
    db.commit()
    return result


@router.get("/tacacs/accounts")
def list_tacacs_accounts(
    current: CurrentSession = Depends(require_permission("ops:access")), db: Session = Depends(get_db)
):
    accounts = db.query(TacacsAccount).order_by(TacacsAccount.username).all()
    return {
        "items": [{
            "id": item.id, "username": item.username, "profiles": item.profiles_json or [],
            "status": item.status, "last_auth_result": item.last_auth_result,
            "last_auth_at": item.last_auth_at, "updated_at": item.updated_at,
        } for item in accounts],
        "total": len(accounts),
    }


@router.get("/tacacs/events")
def list_tacacs_events(
    category: Optional[str] = None, username: Optional[str] = None,
    device_ip: Optional[str] = None, result: Optional[str] = None,
    risk_level: Optional[str] = None, q: Optional[str] = None,
    start: Optional[datetime] = None, end: Optional[datetime] = None,
    limit: int = Query(default=100, ge=1, le=500), offset: int = Query(default=0, ge=0),
    current: CurrentSession = Depends(require_permission("ops:access")), db: Session = Depends(get_db),
):
    query = db.query(TacacsAuditEvent)
    filters = {
        TacacsAuditEvent.category: category.lower() if category else None,
        TacacsAuditEvent.username: username,
        TacacsAuditEvent.device_ip: device_ip,
        TacacsAuditEvent.result: result,
        TacacsAuditEvent.risk_level: risk_level,
    }
    for column, value in filters.items():
        if value is not None:
            query = query.filter(column == value)
    if q:
        pattern = f"%{q}%"
        query = query.filter(or_(
            TacacsAuditEvent.command.ilike(pattern), TacacsAuditEvent.raw_line.ilike(pattern),
            TacacsAuditEvent.username.ilike(pattern), TacacsAuditEvent.device_ip.ilike(pattern),
        ))
    for column, value, inclusive in (
        (TacacsAuditEvent.event_time, start, True), (TacacsAuditEvent.event_time, end, False)
    ):
        if value is not None:
            aware = value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value
            query = query.filter(column >= aware if inclusive else column <= aware)
    total = query.count()
    events = query.order_by(TacacsAuditEvent.event_time.desc(), TacacsAuditEvent.id).offset(offset).limit(limit).all()
    keys = (
        "id", "event_time", "device_ip", "username", "port", "client_ip", "profile",
        "category", "result", "service", "command", "risk_level", "is_simulation",
        "source_file", "raw_line",
    )
    return {
        "items": [{key: getattr(event, key) for key in keys} for event in events],
        "total": total, "limit": limit, "offset": offset,
    }


@router.get("/tacacs/summary")
def tacacs_summary(
    current: CurrentSession = Depends(require_permission("ops:access")), db: Session = Depends(get_db)
):
    risks = dict(db.query(TacacsAuditEvent.risk_level, func.count(TacacsAuditEvent.id)).group_by(
        TacacsAuditEvent.risk_level
    ).all())
    categories = dict(db.query(TacacsAuditEvent.category, func.count(TacacsAuditEvent.id)).group_by(
        TacacsAuditEvent.category
    ).all())
    return {
        "accounts": db.query(TacacsAccount).count(),
        "events": db.query(TacacsAuditEvent).count(),
        "by_risk": {level: risks.get(level, 0) for level in _RISK_LEVELS},
        "by_category": {category: categories.get(category, 0) for category in sorted(_CATEGORIES)},
        "last_event_at": db.query(func.max(TacacsAuditEvent.event_time)).scalar(),
    }


@router.get("/monitor")
def monitor(current: CurrentSession = Depends(require_permission("ops:access"))):
    base = settings.NIGHTINGALE_BASE_URL
    return {
        "provider": "nightingale", "configured": bool(base), "base_url": base,
        "api_configured": bool(base and settings.NIGHTINGALE_API_TOKEN),
        "api_path": settings.NIGHTINGALE_ALERT_PATH,
        "dashboards_url": f"{base}/dashboards?ids=1&isLeaf=true" if base else None,
        "status": "api_ready" if base and settings.NIGHTINGALE_API_TOKEN else "deferred",
        "message": "Nightingale API 已配置，可由授权运维执行定时/手动拉取；普通用户仅查看大屏与操作告警。" if base and settings.NIGHTINGALE_API_TOKEN else "Nightingale 地址或 API Token 未配置；配置后可由 admin/授权运维拉取指标/告警入库。",
    }
