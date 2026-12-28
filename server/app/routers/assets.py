from __future__ import annotations

import json
from dataclasses import asdict
from datetime import datetime
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.config import settings
from app.database import get_db
from app.models import Asset, AssetChangeLog, AssetImportBatch, PlacementPlan, PlacementVersion, Project
from app.security import CurrentSession, require_permission
from app.services.asset_service import (
    ASSET_STATUSES,
    AssetFilters,
    AssetImportFormatError,
    ChangeContext,
    apply_changes,
    build_asset_workbook,
    filtered_assets,
    import_assets,
    sync_assets,
)

router = APIRouter(tags=["assets"])


class ChangeLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    asset_id: str
    batch_id: Optional[str]
    field: str
    old_value: Optional[str]
    new_value: Optional[str]
    changed_by_id: Optional[str]
    changed_at: datetime
    reason: str


class AssetOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    project_id: str
    asset_no: str
    model: str
    model_key: str
    asset_seq: int
    role: str
    role_code: str = ""
    u_height: Optional[int]
    serial_no: str
    asset_tag: str
    owner: str
    status: str
    hall_id: str
    row_id: str
    rack_code: str
    su: str
    u_start: Optional[int]
    u_end: Optional[int]
    mgmt_ip: str
    biz_ip: str
    ports_json: dict
    purchase_date: str
    warranty_until: str
    source_key: str
    source_placement_version_id: Optional[str]
    notes: str
    created_at: datetime
    updated_at: datetime


class AssetDetailOut(AssetOut):
    history: list[ChangeLogOut]


TEXT_PATCH_FIELDS = {
    "serial_no",
    "asset_tag",
    "owner",
    "mgmt_ip",
    "biz_ip",
    "purchase_date",
    "warranty_until",
    "notes",
}


class AssetPatch(BaseModel):
    serial_no: Optional[str] = Field(default=None, max_length=200)
    asset_tag: Optional[str] = Field(default=None, max_length=200)
    owner: Optional[str] = Field(default=None, max_length=200)
    status: Optional[str] = Field(default=None, max_length=30)
    mgmt_ip: Optional[str] = Field(default=None, max_length=100)
    biz_ip: Optional[str] = Field(default=None, max_length=200)
    u_start: Optional[int] = Field(default=None, ge=1, le=256)
    u_end: Optional[int] = Field(default=None, ge=1, le=256)
    purchase_date: Optional[str] = Field(default=None, max_length=30)
    warranty_until: Optional[str] = Field(default=None, max_length=30)
    notes: Optional[str] = Field(default=None, max_length=5000)
    ports_json: Optional[dict] = None

    @model_validator(mode="after")
    def validate_u_range(self):
        if self.u_start is not None and self.u_end is not None and self.u_end < self.u_start:
            raise ValueError("u_end must be greater than or equal to u_start")
        if self.ports_json is not None:
            try:
                encoded = json.dumps(self.ports_json, ensure_ascii=False, allow_nan=False)
            except (TypeError, ValueError, RecursionError) as exc:
                raise ValueError("ports_json must contain finite JSON values") from exc
            if len(encoded) > 20000:
                raise ValueError("ports_json is too large")
        return self


def get_project_or_404(db: Session, project_id: str) -> Project:
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


def get_asset_or_404(db: Session, asset_id: str) -> Asset:
    asset = db.get(Asset, asset_id)
    if asset is None:
        raise HTTPException(status_code=404, detail="Asset not found")
    return asset


@router.post("/placement-versions/{version_id}/assets:sync")
def sync_placement_assets(
    version_id: str,
    request: Request,
    current: CurrentSession = Depends(require_permission("assets:access")),
    db: Session = Depends(get_db),
):
    version = db.query(PlacementVersion).filter(PlacementVersion.id == version_id).with_for_update().one_or_none()
    if version is None:
        raise HTTPException(status_code=404, detail="Placement version not found")
    if version.status != "confirmed":
        raise HTTPException(status_code=409, detail="请先确认落位版本")
    plan = db.query(PlacementPlan).filter(PlacementPlan.id == version.plan_id).with_for_update().one_or_none()
    if plan is None:
        raise HTTPException(status_code=404, detail="Placement plan not found")
    try:
        result = sync_assets(db, plan.project_id, version, current.user.id)
    except ValueError as error:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(error))
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="资产同步并发冲突，请重试") from error
    write_audit(
        db,
        actor_id=current.user.id,
        action="assets.sync",
        entity_type="placement_version",
        entity_id=version.id,
        detail={
            "project_id": plan.project_id,
            "created": result.created,
            "updated": result.updated,
            "removed": result.removed,
            "total": result.total,
        },
        request=request,
    )
    db.commit()
    return asdict(result)


@router.get("/projects/{project_id}/assets")
def list_project_assets(
    project_id: str,
    hall_id: str = "",
    rack_code: str = "",
    model: str = "",
    role: str = "",
    status: str = "",
    q: str = "",
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    current: CurrentSession = Depends(require_permission("assets:access")),
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    filters = AssetFilters(hall_id, rack_code, model, role, status, q)
    query = filtered_assets(db, project_id, filters)
    total = query.count()
    assets = query.offset(offset).limit(limit).all()
    return {
        "items": [AssetOut.model_validate(asset) for asset in assets],
        "total": total,
        "limit": limit,
        "offset": offset,
    }


@router.get("/assets/export.xlsx")
def export_assets(
    request: Request,
    project_id: str = Query(...),
    hall_id: str = "",
    rack_code: str = "",
    model: str = "",
    role: str = "",
    status: str = "",
    q: str = "",
    current: CurrentSession = Depends(require_permission("assets:access")),
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    filters = AssetFilters(hall_id, rack_code, model, role, status, q)
    assets = filtered_assets(db, project_id, filters).all()
    content = build_asset_workbook(assets)
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="assets-{project_id}.xlsx"'},
    )


@router.post("/assets/import")
async def import_asset_workbook(
    request: Request,
    project_id: str = Form(...),
    file: UploadFile = File(...),
    current: CurrentSession = Depends(require_permission("assets:access")),
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    if Path(file.filename or "").suffix.lower() != ".xlsx":
        raise HTTPException(status_code=400, detail="仅支持 .xlsx 文件")
    maximum_size = settings.MAX_UPLOAD_MB * 1024 * 1024
    buffer = bytearray()
    try:
        while True:
            chunk = await file.read(1024 * 1024)
            if not chunk:
                break
            buffer.extend(chunk)
            if len(buffer) > maximum_size:
                raise HTTPException(status_code=413, detail="File exceeds maximum upload size")
    finally:
        await file.close()
    content = bytes(buffer)
    if not content:
        raise HTTPException(status_code=400, detail="Empty files are not allowed")
    try:
        result = import_assets(db, project_id, content, current.user.id)
    except AssetImportFormatError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    write_audit(
        db,
        actor_id=current.user.id,
        action="assets.import",
        entity_type="asset_import_batch",
        entity_id=result.batch_id,
        detail={
            "project_id": project_id,
            "filename": Path(file.filename or "assets.xlsx").name,
            "matched": result.matched,
            "updated": result.updated,
            "error_count": result.error_count,
        },
        request=request,
    )
    db.commit()
    return asdict(result)


@router.get("/assets/import-batches")
def list_import_batches(
    project_id: Optional[str] = None,
    current: CurrentSession = Depends(require_permission("assets:access")),
    db: Session = Depends(get_db),
):
    query = db.query(AssetImportBatch)
    if project_id:
        get_project_or_404(db, project_id)
        query = query.filter(AssetImportBatch.project_id == project_id)
    batches = query.order_by(AssetImportBatch.created_at.desc(), AssetImportBatch.id).limit(500).all()
    return {"items": [{
        "id": batch.id,
        "project_id": batch.project_id,
        "status": batch.status,
        "matched_count": batch.matched_count,
        "updated_count": batch.updated_count,
        "error_count": batch.error_count,
        "errors_json": batch.errors_json,
        "imported_by_id": batch.imported_by_id,
        "created_at": batch.created_at,
    } for batch in batches]}


@router.get("/assets/{asset_id}")
def get_asset_detail(
    asset_id: str,
    current: CurrentSession = Depends(require_permission("assets:access")),
    db: Session = Depends(get_db),
):
    asset = get_asset_or_404(db, asset_id)
    history = db.query(AssetChangeLog).filter(AssetChangeLog.asset_id == asset.id).order_by(
        AssetChangeLog.changed_at.desc(), AssetChangeLog.id.desc()
    ).limit(50).all()
    result = AssetOut.model_validate(asset).model_dump()
    result["history"] = [ChangeLogOut.model_validate(entry) for entry in history]
    return AssetDetailOut.model_validate(result)


@router.patch("/assets/{asset_id}")
def update_asset(
    asset_id: str,
    payload: AssetPatch,
    request: Request,
    current: CurrentSession = Depends(require_permission("assets:access")),
    db: Session = Depends(get_db),
):
    asset = get_asset_or_404(db, asset_id)
    values = payload.model_dump(exclude_unset=True)
    for key in TEXT_PATCH_FIELDS:
        if key in values and values[key] is None:
            values[key] = ""
    if "ports_json" in values and values["ports_json"] is None:
        values.pop("ports_json")
    if "status" in values and values["status"] not in ASSET_STATUSES:
        raise HTTPException(status_code=400, detail="Invalid asset status")
    if "u_start" in values or "u_end" in values:
        effective_start = values.get("u_start", asset.u_start)
        effective_end = values.get("u_end", asset.u_end)
        if effective_start is not None and effective_end is not None and effective_end < effective_start:
            raise HTTPException(status_code=422, detail="u_end must be greater than or equal to u_start")
    changed = apply_changes(
        ChangeContext(db=db, actor_id=current.user.id, reason="manual edit"),
        asset,
        values,
    )
    write_audit(
        db,
        actor_id=current.user.id,
        action="asset.update",
        entity_type="asset",
        entity_id=asset.id,
        detail={"fields": sorted(changed)},
        request=request,
    )
    db.commit()
    db.refresh(asset)
    return AssetOut.model_validate(asset)


@router.get("/assets/{asset_id}/history")
def get_asset_history(
    asset_id: str,
    current: CurrentSession = Depends(require_permission("assets:access")),
    db: Session = Depends(get_db),
):
    asset = get_asset_or_404(db, asset_id)
    query = db.query(AssetChangeLog).filter(AssetChangeLog.asset_id == asset.id)
    total = query.count()
    history = query.order_by(AssetChangeLog.changed_at.desc(), AssetChangeLog.id.desc()).all()
    return {"items": [ChangeLogOut.model_validate(entry) for entry in history], "total": total}
