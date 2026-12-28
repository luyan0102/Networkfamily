from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import AuditLog
from app.schemas import AuditLogOut
from app.security import CurrentSession, require_permission

router = APIRouter(prefix="/audit-logs", tags=["audit-logs"])


@router.get("")
def list_audit_logs(
    entity_type: Optional[str] = None,
    action: Optional[str] = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    current: CurrentSession = Depends(require_permission("audit:read")),
    db: Session = Depends(get_db),
):
    query = db.query(AuditLog)
    if entity_type:
        query = query.filter(AuditLog.entity_type == entity_type)
    if action:
        query = query.filter(AuditLog.action == action)
    total = query.count()
    entries = query.order_by(AuditLog.created_at.desc(), AuditLog.id).offset(offset).limit(limit).all()
    return {
        "items": [AuditLogOut.model_validate(entry) for entry in entries],
        "total": total,
        "limit": limit,
        "offset": offset,
    }
