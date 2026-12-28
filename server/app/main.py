from __future__ import annotations

import math
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.bootstrap import ensure_bootstrap_admin
from app.config import settings
from app.database import SessionLocal
from app.models import User
from app.routers import assets, audit_logs, auth, boms, connection_assets, connection_io, connection_plans, connection_prefill, delivery, files, ops, ops_alerts, permissions, placement, project_versions, projects, users


def _json_safe(value, depth=0):
    if depth > 64:
        return "<max-depth>"
    if value is None or isinstance(value, (bool, int, str)):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else str(value)
    if isinstance(value, dict):
        return {str(key): _json_safe(item, depth + 1) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(item, depth + 1) for item in value]
    if isinstance(value, BaseException):
        return str(value)
    return str(value)


@asynccontextmanager
async def lifespan(app: FastAPI):
    Path(settings.UPLOAD_DIR).mkdir(parents=True, exist_ok=True)
    if settings.BOOTSTRAP_ADMIN_USERNAME and settings.BOOTSTRAP_ADMIN_PASSWORD:
        db = SessionLocal()
        try:
            if db.query(User).count() == 0:
                if len(settings.BOOTSTRAP_ADMIN_PASSWORD) < 8:
                    raise RuntimeError("BOOTSTRAP_ADMIN_PASSWORD must contain at least 8 characters")
                ensure_bootstrap_admin(
                    db,
                    settings.BOOTSTRAP_ADMIN_USERNAME,
                    settings.BOOTSTRAP_ADMIN_PASSWORD,
                )
        finally:
            db.close()
    yield


app = FastAPI(title=settings.APP_NAME, version=settings.APP_VERSION, lifespan=lifespan)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_request: Request, exc: RequestValidationError):
    return JSONResponse(status_code=422, content={"detail": _json_safe(exc.errors())})


API_PREFIX = "/api/v1"
app.include_router(auth.router, prefix=API_PREFIX)
app.include_router(projects.router, prefix=API_PREFIX)
app.include_router(files.project_files_router, prefix=API_PREFIX)
app.include_router(files.files_router, prefix=API_PREFIX)
app.include_router(users.router, prefix=API_PREFIX)
app.include_router(audit_logs.router, prefix=API_PREFIX)
app.include_router(boms.router, prefix=API_PREFIX)
app.include_router(placement.router, prefix=API_PREFIX)
app.include_router(connection_io.router, prefix=API_PREFIX)
app.include_router(connection_plans.router, prefix=API_PREFIX)
app.include_router(permissions.router, prefix=API_PREFIX)
app.include_router(project_versions.router, prefix=API_PREFIX)
app.include_router(connection_prefill.router, prefix=API_PREFIX)
app.include_router(connection_assets.router, prefix=API_PREFIX)
app.include_router(delivery.router, prefix=API_PREFIX)
app.include_router(assets.router, prefix=API_PREFIX)
app.include_router(ops.router, prefix=API_PREFIX)
app.include_router(ops_alerts.router, prefix=API_PREFIX)


@app.get("/healthz")
def healthz():
    return {"status": "ok"}


@app.get("/readyz")
def readyz():
    db = SessionLocal()
    try:
        db.execute(text("SELECT 1"))
        return {"status": "ready"}
    except Exception:
        raise HTTPException(status_code=503, detail="Database is not ready")
    finally:
        db.close()


@app.get("/api/version")
def version():
    return {
        "name": settings.APP_NAME,
        "version": settings.APP_VERSION,
        "commit": settings.APP_COMMIT,
        "buildTime": settings.APP_BUILD_TIME,
        "env": settings.APP_ENV,
    }
