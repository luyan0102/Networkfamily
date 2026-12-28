from __future__ import annotations

from typing import Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import User
from app.security import hash_password


def bootstrap_admin(db: Session, username: str, password: str) -> User:
    if db.query(User).count() != 0:
        raise ValueError("Cannot bootstrap while users already exist")
    admin = User(
        username=username,
        password_hash=hash_password(password),
        display_name=username,
        roles=["admin"],
        status="active",
    )
    db.add(admin)
    db.commit()
    db.refresh(admin)
    return admin


def ensure_bootstrap_admin(db: Session, username: str, password: str) -> Optional[User]:
    """Create the first administrator, tolerating concurrent worker startups.

    With ``uvicorn --workers N`` every worker runs the FastAPI lifespan at the
    same time. If two workers both see an empty users table, one insert wins
    and the others hit the unique username constraint. Treat that as success
    instead of crashing the worker.
    """
    if db.query(User).count() != 0:
        return None
    admin = User(
        username=username,
        password_hash=hash_password(password),
        display_name=username,
        roles=["admin"],
        status="active",
    )
    db.add(admin)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        return None
    db.refresh(admin)
    return admin
