from __future__ import annotations

import ipaddress
from typing import Optional

from fastapi import Request
from sqlalchemy.orm import Session

from app.config import settings
from app.models import AuditLog


def _valid_ip(value: str) -> Optional[str]:
    text = str(value or "").strip()
    if not text:
        return None
    try:
        return str(ipaddress.ip_address(text))
    except ValueError:
        return None


def _is_trusted_proxy(peer: str) -> bool:
    peer_ip = _valid_ip(peer)
    if not peer_ip:
        return False
    for raw in str(settings.TRUSTED_PROXIES or "").split(","):
        entry = raw.strip()
        if not entry:
            continue
        try:
            if "/" in entry:
                if ipaddress.ip_address(peer_ip) in ipaddress.ip_network(entry, strict=False):
                    return True
            elif ipaddress.ip_address(peer_ip) == ipaddress.ip_address(entry):
                return True
        except ValueError:
            continue
    return False


def _client_ip(request: Optional[Request]) -> Optional[str]:
    if request is None:
        return None
    peer = request.client.host if request.client is not None else None
    candidate: Optional[str] = None
    if peer and _is_trusted_proxy(peer):
        real_ip = str(request.headers.get("x-real-ip", "")).strip()
        if real_ip:
            candidate = _valid_ip(real_ip)
        if not candidate:
            forwarded = str(request.headers.get("x-forwarded-for", ""))
            first = forwarded.split(",")[0].strip() if forwarded else ""
            candidate = _valid_ip(first) if first else None
    if not candidate:
        candidate = peer
    return str(candidate)[:100] if candidate else None


def write_audit(
    db: Session,
    *,
    action: str,
    entity_type: str,
    entity_id: Optional[str] = None,
    actor_id: Optional[str] = None,
    detail: Optional[dict] = None,
    request: Optional[Request] = None,
) -> AuditLog:
    ip = _client_ip(request)
    entry = AuditLog(
        actor_id=actor_id,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        detail=detail or {},
        ip=ip,
    )
    db.add(entry)
    return entry
