from __future__ import annotations

from dataclasses import dataclass, field
from typing import Callable, List

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import Depends, HTTPException, Request, status
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer
from sqlalchemy import and_, or_
from sqlalchemy.orm import Session

from app.config import settings
from app.constants import ROLE_PERMISSIONS
from app.database import get_db
from app.constants import (
    DEFAULT_AUTHENTICATED_PERMISSIONS, PERMISSION_NAMES, ROLE_PERMISSIONS,
)
from app.models import PermissionGrant, User

SESSION_COOKIE = "nf_session"
CSRF_HEADER = "X-CSRF-Token"
UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
_password_hasher = PasswordHasher()


def hash_password(password: str) -> str:
    return _password_hasher.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    try:
        return _password_hasher.verify(password_hash, password)
    except VerificationError:
        return False


def session_serializer() -> URLSafeTimedSerializer:
    return URLSafeTimedSerializer(settings.APP_SECRET_KEY, salt="networkfamily.session.v1")


def create_session_token(user_id: str, csrf_token: str, session_version: int = 0) -> str:
    return session_serializer().dumps({"uid": user_id, "csrf": csrf_token, "sv": int(session_version)})


@dataclass
class CurrentSession:
    user: User
    csrf_token: str
    granted_permissions: List[str] = field(default_factory=list)

    @property
    def permissions(self) -> List[str]:
        return effective_permissions(self.user, self.granted_permissions)

    def has_permission(self, permission: str) -> bool:
        return has_permission(self.user, self.granted_permissions, permission)


def effective_permissions(user: User, granted_permissions: List[str] | None = None) -> List[str]:
    if "admin" in (user.roles or []):
        return sorted(PERMISSION_NAMES)
    permissions = set(DEFAULT_AUTHENTICATED_PERMISSIONS)
    for role in user.roles or []:
        permissions.update(ROLE_PERMISSIONS.get(role, set()))
    permissions.update(granted_permissions or [])
    return sorted(item for item in permissions if item in PERMISSION_NAMES)


def has_permission(user: User, granted_permissions: List[str] | None, permission: str) -> bool:
    return "admin" in (user.roles or []) or permission in effective_permissions(user, granted_permissions)


def load_granted_permissions(db: Session, user: User) -> List[str]:
    roles = [str(role) for role in (user.roles or [])]
    filters = [and_(PermissionGrant.subject_type == "user", PermissionGrant.subject_id == user.id)]
    if roles:
        filters.append(and_(PermissionGrant.subject_type == "role", PermissionGrant.subject_id.in_(roles)))
    granted = [row[0] for row in db.query(PermissionGrant.permission).filter(or_(*filters)).all()]
    return [item for item in granted if item in PERMISSION_NAMES]


def get_current_session(
    request: Request, db: Session = Depends(get_db)
) -> CurrentSession:
    token = request.cookies.get(SESSION_COOKIE, "")
    credentials_error = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated"
    )
    if not token:
        raise credentials_error
    try:
        payload = session_serializer().loads(token, max_age=settings.SESSION_MAX_AGE)
    except SignatureExpired:
        raise HTTPException(status_code=401, detail="Session expired")
    except BadSignature:
        raise credentials_error
    if not isinstance(payload, dict):
        raise credentials_error
    user_id = payload.get("uid")
    csrf_token = payload.get("csrf")
    if not isinstance(user_id, str) or not isinstance(csrf_token, str):
        raise credentials_error
    user = db.get(User, user_id)
    if user is None or user.status != "active":
        raise credentials_error
    if payload.get("sv") != user.session_version:
        raise credentials_error
    if request.method.upper() in UNSAFE_METHODS:
        supplied_csrf = request.headers.get(CSRF_HEADER, "")
        if not supplied_csrf or supplied_csrf != csrf_token:
            raise HTTPException(status_code=403, detail="Invalid or missing CSRF token")
    return CurrentSession(
        user=user, csrf_token=csrf_token,
        granted_permissions=load_granted_permissions(db, user),
    )


def require_roles(*roles: str) -> Callable:
    allowed = set(roles)

    def dependency(current: CurrentSession = Depends(get_current_session)) -> CurrentSession:
        if not allowed.intersection(current.user.roles):
            raise HTTPException(status_code=403, detail="Insufficient permissions")
        return current

    return dependency


def require_permission(permission: str) -> Callable:
    def dependency(current: CurrentSession = Depends(get_current_session)) -> CurrentSession:
        if not current.has_permission(permission):
            raise HTTPException(status_code=403, detail=f"Insufficient permission: {permission}")
        return current

    return dependency


def require_any_permission(*permissions: str) -> Callable:
    def dependency(current: CurrentSession = Depends(get_current_session)) -> CurrentSession:
        if not any(current.has_permission(permission) for permission in permissions):
            raise HTTPException(status_code=403, detail="Insufficient permissions")
        return current

    return dependency
