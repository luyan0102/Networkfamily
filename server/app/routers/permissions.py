from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.constants import GRANTABLE_PERMISSIONS, PERMISSION_NAMES, ROLE_NAMES, ROLE_PERMISSIONS
from app.database import get_db
from app.models import PermissionGrant, User
from app.security import CurrentSession, require_roles

router = APIRouter(prefix="/permissions", tags=["permissions"], dependencies=[Depends(require_roles("admin"))])


class GrantCreate(BaseModel):
    subject_type: Literal["role", "user"]
    subject_id: str
    permission: str


def _grant_out(grant: PermissionGrant) -> dict:
    return {
        "id": grant.id,
        "subject_type": grant.subject_type,
        "subject_id": grant.subject_id,
        "permission": grant.permission,
        "created_by_id": grant.created_by_id,
        "created_at": grant.created_at,
    }


@router.get("")
def list_permissions(db: Session = Depends(get_db)):
    grants = db.query(PermissionGrant).order_by(PermissionGrant.created_at, PermissionGrant.id).all()
    return {
        "roles": sorted(ROLE_NAMES),
        "permissions": sorted(PERMISSION_NAMES),
        "grantable": sorted(GRANTABLE_PERMISSIONS),
        "rolePermissions": {role: sorted(values) for role, values in ROLE_PERMISSIONS.items()},
        "grants": [_grant_out(grant) for grant in grants],
    }


@router.post("/grants", status_code=201)
def create_grant(payload: GrantCreate, request: Request, current: CurrentSession = Depends(require_roles("admin")), db: Session = Depends(get_db)):
    subject_id = payload.subject_id.strip()
    if not subject_id:
        raise HTTPException(status_code=422, detail="subject_id is required")
    if payload.permission not in GRANTABLE_PERMISSIONS:
        raise HTTPException(status_code=422, detail="Permission is not grantable: " + payload.permission)
    if payload.subject_type == "role" and subject_id not in ROLE_NAMES:
        raise HTTPException(status_code=404, detail="Role not found")
    if payload.subject_type == "user" and db.get(User, subject_id) is None:
        raise HTTPException(status_code=404, detail="User not found")
    grant = PermissionGrant(
        subject_type=payload.subject_type, subject_id=subject_id,
        permission=payload.permission, created_by_id=current.user.id,
    )
    db.add(grant)
    try:
        db.flush()
        write_audit(
            db, actor_id=current.user.id, action="permission.grant.create",
            entity_type="permission_grant", entity_id=grant.id,
            detail={"subject_type": grant.subject_type, "subject_id": grant.subject_id, "permission": grant.permission},
            request=request,
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Permission grant already exists")
    db.refresh(grant)
    return _grant_out(grant)


@router.delete("/grants/{grant_id}")
def delete_grant(grant_id: str, request: Request, current: CurrentSession = Depends(require_roles("admin")), db: Session = Depends(get_db)):
    grant = db.get(PermissionGrant, grant_id)
    if grant is None:
        raise HTTPException(status_code=404, detail="Permission grant not found")
    detail = {"subject_type": grant.subject_type, "subject_id": grant.subject_id, "permission": grant.permission}
    db.delete(grant)
    write_audit(
        db, actor_id=current.user.id, action="permission.grant.delete",
        entity_type="permission_grant", entity_id=grant_id, detail=detail, request=request,
    )
    db.commit()
    return {"status": "ok"}
