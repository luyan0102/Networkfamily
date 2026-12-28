from __future__ import annotations

import secrets
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from app.audit import _client_ip, write_audit
from app.config import settings
from app.database import get_db
from app.models import AuditLog, User
from app.schemas import ChangePasswordRequest, LoginRequest, UserOut
from app.security import (
    SESSION_COOKIE,
    CurrentSession,
    create_session_token,
    effective_permissions,
    get_current_session,
    hash_password,
    load_granted_permissions,
    verify_password,
)

router = APIRouter(prefix="/auth", tags=["auth"])

LOGIN_MAX_FAILURES = 5
LOGIN_WINDOW_SECONDS = 300


def _as_utc(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=timezone.utc)


def _recent_failures(db: Session, host: str | None, username: str, now: datetime) -> list[datetime]:
    rows = (
        db.query(AuditLog)
        .filter(
            AuditLog.action.in_(("auth.login", "auth.login_failed")),
            AuditLog.ip == host,
        )
        .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .limit(200)
        .all()
    )
    wanted = username.lower()
    failures: list[datetime] = []
    cutoff = now - timedelta(seconds=LOGIN_WINDOW_SECONDS)
    for row in rows:
        if str((row.detail or {}).get("username", "")).lower() != wanted:
            continue
        if row.action == "auth.login":
            break
        stamp = _as_utc(row.created_at)
        if stamp < cutoff:
            break
        failures.append(stamp)
    return failures


@router.post("/login")
def login(payload: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    now = datetime.now(timezone.utc)
    host = _client_ip(request)
    failures = _recent_failures(db, host, payload.username, now)
    if len(failures) >= LOGIN_MAX_FAILURES:
        retry_after = max(1, int((failures[0] + timedelta(seconds=LOGIN_WINDOW_SECONDS) - now).total_seconds()))
        raise HTTPException(
            status_code=429,
            detail="Too many failed login attempts; try again later",
            headers={"Retry-After": str(retry_after)},
        )
    user = db.query(User).filter(User.username == payload.username).first()
    if user is None or user.status != "active" or not verify_password(user.password_hash, payload.password):
        write_audit(
            db,
            action="auth.login_failed",
            entity_type="auth",
            detail={"username": payload.username},
            request=request,
        )
        db.commit()
        raise HTTPException(status_code=401, detail="Invalid username or password")
    from app.models import utc_now

    csrf_token = secrets.token_urlsafe(32)
    user.last_login_at = utc_now()
    write_audit(
        db,
        actor_id=user.id,
        action="auth.login",
        entity_type="user",
        entity_id=user.id,
        detail={"username": user.username},
        request=request,
    )
    db.commit()
    db.refresh(user)
    response.set_cookie(
        key=SESSION_COOKIE,
        value=create_session_token(user.id, csrf_token, user.session_version),
        max_age=settings.SESSION_MAX_AGE,
        httponly=True,
        secure=settings.SESSION_COOKIE_SECURE,
        samesite="lax",
        path="/",
    )
    return {
        "user": UserOut.model_validate(user),
        "csrf_token": csrf_token,
        "permissions": effective_permissions(user, load_granted_permissions(db, user)),
    }


@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    current: CurrentSession = Depends(get_current_session),
    db: Session = Depends(get_db),
):
    write_audit(
        db,
        actor_id=current.user.id,
        action="auth.logout",
        entity_type="user",
        entity_id=current.user.id,
        request=request,
    )
    current.user.session_version = int(current.user.session_version or 0) + 1
    db.commit()
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"status": "ok"}


@router.get("/me")
def me(current: CurrentSession = Depends(get_current_session)):
    return {
        "user": UserOut.model_validate(current.user),
        "csrf_token": current.csrf_token,
        "permissions": current.permissions,
    }


@router.post("/change-password")
def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    current: CurrentSession = Depends(get_current_session),
    db: Session = Depends(get_db),
):
    if not verify_password(current.user.password_hash, payload.current_password):
        raise HTTPException(status_code=401, detail="Current password is incorrect")
    current.user.password_hash = hash_password(payload.new_password)
    current.user.session_version = int(current.user.session_version or 0) + 1
    write_audit(
        db,
        actor_id=current.user.id,
        action="auth.password_change",
        entity_type="user",
        entity_id=current.user.id,
        request=request,
    )
    db.commit()
    return {"status": "ok"}
