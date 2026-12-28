from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.database import get_db
from app.models import User
from app.schemas import UserCreate, UserOut, UserPatch
from app.security import CurrentSession, hash_password, require_roles

router = APIRouter(
    prefix="/users",
    tags=["users"],
    dependencies=[Depends(require_roles("admin"))],
)


@router.get("")
def list_users(
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    query = db.query(User)
    total = query.count()
    users = query.order_by(User.created_at, User.id).offset(offset).limit(limit).all()
    return {
        "items": [UserOut.model_validate(user) for user in users],
        "total": total,
        "limit": limit,
        "offset": offset,
    }


@router.post("", status_code=201)
def create_user(
    payload: UserCreate,
    request: Request,
    current: CurrentSession = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    user = User(
        username=payload.username,
        password_hash=hash_password(payload.password),
        display_name=payload.display_name,
        roles=payload.roles,
        status="active",
    )
    db.add(user)
    try:
        db.flush()
        write_audit(
            db,
            actor_id=current.user.id,
            action="user.create",
            entity_type="user",
            entity_id=user.id,
            detail={"username": user.username, "roles": user.roles},
            request=request,
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Username already exists")
    db.refresh(user)
    return UserOut.model_validate(user)


@router.patch("/{user_id}")
def update_user(
    user_id: str,
    payload: UserPatch,
    request: Request,
    current: CurrentSession = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    values = payload.model_dump(exclude_unset=True)
    for field in ("display_name", "roles", "status"):
        if field in values and values[field] is None:
            raise HTTPException(status_code=422, detail=field + " cannot be null")
    for field, value in values.items():
        setattr(user, field, value)
    write_audit(
        db,
        actor_id=current.user.id,
        action="user.update",
        entity_type="user",
        entity_id=user.id,
        detail={"fields": sorted(values)},
        request=request,
    )
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user)
