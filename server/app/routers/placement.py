# noqa: SIZE_OK - the user contract requires all placement API routes in this owned module.
from __future__ import annotations

import hashlib
import math
import os
import re
import uuid
from copy import deepcopy
from datetime import date
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from openpyxl.utils.exceptions import InvalidFileException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import and_, func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.config import settings
from app.database import get_db
from app.models import BomRow, BomVersion, DataHall, PlacementPlan, PlacementVersion, Project, StoredFile, utc_now
from app.security import CurrentSession, require_any_permission, require_permission
from app.services.placement_io import build_template_workbook, parse_placement_workbook, validate_layout

router = APIRouter(tags=["placement"])
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


class DataHallCreate(BaseModel):
    model_config = ConfigDict(frozen=True)
    name: str = Field(min_length=1, max_length=200)
    hall_code: str = Field(default="", max_length=100)
    data: Dict[str, Any] = Field(default_factory=dict)


class DataHallPatch(BaseModel):
    model_config = ConfigDict(frozen=True)
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    hall_code: Optional[str] = Field(default=None, max_length=100)
    data: Optional[Dict[str, Any]] = None
    status: Optional[str] = None


class PlanCreate(BaseModel):
    model_config = ConfigDict(frozen=True)
    name: str = Field(min_length=1, max_length=200)
    kind: Literal["recommended", "custom"] = "custom"
    description: str = ""
    bom_version_id: Optional[str] = None


class PlanCopy(BaseModel):
    model_config = ConfigDict(frozen=True)
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)


class VersionCreate(BaseModel):
    model_config = ConfigDict(frozen=True)
    layout_json: Dict[str, Any]
    data_hall_id: Optional[str] = None
    bom_version_id: Optional[str] = None
    notes: str = ""


class VersionPatch(BaseModel):
    model_config = ConfigDict(frozen=True)
    layout_json: Optional[Dict[str, Any]] = None
    data_hall_id: Optional[str] = None
    bom_version_id: Optional[str] = None
    notes: Optional[str] = None


def _required(db: Session, model: Any, item_id: str, label: str) -> Any:
    item = db.get(model, item_id)
    if item is None:
        raise HTTPException(status_code=404, detail=label + " not found")
    return item


def _data_hall_out(hall: DataHall) -> Dict[str, Any]:
    return {
        "id": hall.id, "project_id": hall.project_id, "name": hall.name,
        "hall_code": hall.hall_code, "status": hall.status, "data": hall.data_json,
        "created_at": hall.created_at, "updated_at": hall.updated_at,
    }


def _version_summary(version: PlacementVersion) -> Dict[str, Any]:
    return {
        "id": version.id, "version_no": version.version_no, "status": version.status,
        "created_at": version.created_at, "confirmed_at": version.confirmed_at,
    }


def _version_out(version: PlacementVersion) -> Dict[str, Any]:
    return {
        "id": version.id, "plan_id": version.plan_id, "version_no": version.version_no,
        "parent_id": version.parent_id, "status": version.status,
        "bom_version_id": version.bom_version_id, "data_hall_id": version.data_hall_id,
        "layout_json": version.layout_json, "validation_json": version.validation_json,
        "lock_version": version.lock_version,
        "notes": version.notes, "created_by_id": version.created_by_id,
        "created_at": version.created_at, "confirmed_by_id": version.confirmed_by_id,
        "confirmed_at": version.confirmed_at,
    }


def _walk_hall_json(value: Any, path: str, errors: List[str]) -> None:
    stack = [(value, path, 0)]
    while stack:
        item, current, depth = stack.pop()
        if depth > 64:
            errors.append(f"{current} 嵌套层级过深")
            continue
        if item is None or isinstance(item, bool):
            continue
        if isinstance(item, (int, float)):
            try:
                number = float(item)
            except OverflowError:
                errors.append(f"{current} 超出允许范围")
                continue
            if not math.isfinite(number):
                errors.append(f"{current} 必须是有限数值")
            elif abs(number) > 1e12:
                errors.append(f"{current} 超出允许范围")
            continue
        if isinstance(item, str):
            if len(item) > 10000:
                errors.append(f"{current} 字符串过长")
            continue
        if isinstance(item, dict):
            if len(item) > 10000:
                errors.append(f"{current} 键数量过多")
                continue
            for key, child in item.items():
                if len(str(key)) > 500:
                    errors.append(f"{current} 存在过长键名")
                    continue
                stack.append((child, f"{current}.{key}", depth + 1))
            continue
        if isinstance(item, (list, tuple)):
            if len(item) > 10000:
                errors.append(f"{current} 元素数量过多")
                continue
            for index, child in enumerate(item):
                stack.append((child, f"{current}[{index}]", depth + 1))
            continue
        errors.append(f"{current} 必须是 JSON 兼容类型")


def _validate_json_tree(value: Any, label: str) -> None:
    errors: List[str] = []
    _walk_hall_json(value, label, errors)
    if errors:
        raise HTTPException(status_code=422, detail={"message": "JSON 数据校验未通过", "errors": errors[:10]})


def _valid_iso_date(value: Any) -> bool:
    text = str(value or "").strip()
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        return False
    try:
        date.fromisoformat(text)
        return True
    except ValueError:
        return False


def _hall_number(value: Any, label: str, low: float, high: float, errors: List[str], *, integer: bool = False) -> None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        errors.append(f"{label} 必须是有限数值")
        return
    try:
        number = float(value)
    except (OverflowError, TypeError, ValueError):
        errors.append(f"{label} 必须在 {low}–{high} 范围内")
        return
    if not math.isfinite(number) or number < low or number > high:
        errors.append(f"{label} 必须在 {low}–{high} 范围内")
    elif integer and abs(number - round(number)) > 1e-9:
        errors.append(f"{label} 必须为整数")


def _validate_hall_data(data: Any) -> None:
    if not isinstance(data, dict):
        raise HTTPException(status_code=422, detail={"message": "Data Hall 数据校验未通过", "errors": ["data 必须是对象"]})
    errors: List[str] = []
    _walk_hall_json(data, "data", errors)
    structured = "schema" in data or any(
        key in data for key in ("identity", "space", "rack", "rows", "utilities", "evidence", "metadata")
    )
    if structured:
        if data.get("schema") != "aolani.data-hall/v1":
            errors.append("data.schema 必须为 aolani.data-hall/v1")
        identity = data.get("identity") if isinstance(data.get("identity"), dict) else {}
        for key, label in (("name", "identity.name"), ("site", "identity.site"), ("hallId", "identity.hallId")):
            if not str(identity.get(key) or "").strip():
                errors.append(f"缺少 {label}")
        space = data.get("space") if isinstance(data.get("space"), dict) else {}
        _hall_number(space.get("widthMm"), "space.widthMm", 2000, 200000, errors)
        _hall_number(space.get("depthMm"), "space.depthMm", 2000, 250000, errors)
        _hall_number(space.get("aisleMm"), "space.aisleMm", 600, 6000, errors)
        _hall_number(space.get("maxRacksPerRow"), "space.maxRacksPerRow", 1, 64, errors, integer=True)
        rack = data.get("rack") if isinstance(data.get("rack"), dict) else {}
        _hall_number(rack.get("ru"), "rack.ru", 1, 64, errors, integer=True)
        _hall_number(rack.get("widthMm"), "rack.widthMm", 350, 1500, errors)
        _hall_number(rack.get("depthMm"), "rack.depthMm", 600, 2200, errors)
        utilities = data.get("utilities") if isinstance(data.get("utilities"), dict) else {}
        _hall_number(utilities.get("itPowerMw"), "utilities.itPowerMw", 0.001, 1000, errors)
        _hall_number(utilities.get("coolingMw"), "utilities.coolingMw", 0.001, 1500, errors)
        rows = data.get("rows")
        if not isinstance(rows, list) or not rows:
            errors.append("rows 必须至少声明一条 Row 台账")
        else:
            seen_rows = set()
            for index, row in enumerate(rows):
                if not isinstance(row, dict):
                    errors.append(f"rows[{index}] 必须是对象")
                    continue
                row_id = str(row.get("id") or "").strip()
                if not row_id:
                    errors.append(f"rows[{index}].id 不能为空")
                elif row_id in seen_rows:
                    errors.append(f"rows[{index}].id 重复：{row_id}")
                seen_rows.add(row_id)
                _hall_number(row.get("maxRacks"), f"rows[{index}].maxRacks", 1, 64, errors, integer=True)
        metadata = data.get("metadata") if isinstance(data.get("metadata"), dict) else {}
        if not str(metadata.get("surveyBy") or "").strip():
            errors.append("缺少 metadata.surveyBy")
        if not _valid_iso_date(metadata.get("surveyDate")):
            errors.append("metadata.surveyDate 必须是有效的 YYYY-MM-DD 日期")
        evidence = data.get("evidence") if isinstance(data.get("evidence"), dict) else {}
        if not str(evidence.get("confirmedBy") or "").strip():
            errors.append("缺少 evidence.confirmedBy")
        if str(evidence.get("source") or "").strip().lower() == "template":
            errors.append("evidence.source 不能为 template")
    else:
        flat_limits = {
            "width_mm": (2000, 200000), "depth_mm": (2000, 250000),
            "aisle_mm": (600, 6000), "max_racks_per_row": (1, 64),
            "it_power_mw": (0.001, 1000), "cooling_mw": (0.001, 1500),
            "rack_u": (1, 64), "rack_width_mm": (350, 1500), "rack_depth_mm": (600, 2200),
        }
        integer_keys = {"max_racks_per_row", "rack_u"}
        for key, (low, high) in flat_limits.items():
            if key in data and data[key] is not None:
                _hall_number(data[key], key, low, high, errors, integer=key in integer_keys)
    if errors:
        raise HTTPException(status_code=422, detail={"message": "Data Hall 数据校验未通过", "errors": errors})


def _versions(db: Session, plan_id: str) -> List[PlacementVersion]:
    return db.query(PlacementVersion).filter(PlacementVersion.plan_id == plan_id).order_by(PlacementVersion.version_no.desc()).all()


def _plan_payload(plan: PlacementPlan, version_count: int, latest: Optional[PlacementVersion]) -> Dict[str, Any]:
    return {
        "id": plan.id, "project_id": plan.project_id, "name": plan.name, "kind": plan.kind,
        "description": plan.description, "bom_version_id": plan.bom_version_id,
        "created_at": plan.created_at, "updated_at": plan.updated_at,
        "version_count": version_count,
        "latest_version": _version_summary(latest) if latest is not None else None,
    }


def _plan_version_metrics(
    db: Session, plan_ids: List[str]
) -> tuple[Dict[str, int], Dict[str, PlacementVersion]]:
    if not plan_ids:
        return {}, {}
    counts = dict(
        db.query(PlacementVersion.plan_id, func.count(PlacementVersion.id))
        .filter(PlacementVersion.plan_id.in_(plan_ids))
        .group_by(PlacementVersion.plan_id)
        .all()
    )
    latest_by_plan: Dict[str, PlacementVersion] = {}
    subq = (
        db.query(
            PlacementVersion.plan_id.label("plan_id"),
            func.max(PlacementVersion.version_no).label("max_no"),
        )
        .filter(PlacementVersion.plan_id.in_(plan_ids))
        .group_by(PlacementVersion.plan_id)
        .subquery()
    )
    latest_rows = (
        db.query(PlacementVersion)
        .join(
            subq,
            and_(
                PlacementVersion.plan_id == subq.c.plan_id,
                PlacementVersion.version_no == subq.c.max_no,
            ),
        )
        .all()
    )
    for row in latest_rows:
        latest_by_plan[row.plan_id] = row
    return {str(key): int(value or 0) for key, value in counts.items()}, latest_by_plan


def _plan_out(db: Session, plan: PlacementPlan, include_versions: bool = False) -> Dict[str, Any]:
    if include_versions:
        versions = _versions(db, plan.id)
        result = _plan_payload(plan, len(versions), versions[0] if versions else None)
        result["versions"] = [_version_out(version) for version in versions]
        return result
    counts, latest = _plan_version_metrics(db, [plan.id])
    return _plan_payload(plan, counts.get(str(plan.id), 0), latest.get(plan.id))


def _check_hall(db: Session, plan: PlacementPlan, hall_id: str) -> DataHall:
    hall = _required(db, DataHall, hall_id, "Data hall")
    if hall.project_id != plan.project_id:
        raise HTTPException(status_code=404, detail="Data hall not found")
    return hall


def _check_bom(db: Session, project_id: str, bom_version_id: str) -> BomVersion:
    bom = _required(db, BomVersion, bom_version_id, "BOM version")
    if bom.project_id != project_id:
        raise HTTPException(status_code=404, detail="BOM version not found")
    return bom


def _next_version(db: Session, plan: PlacementPlan, payload: VersionCreate) -> PlacementVersion:
    _validate_json_tree(payload.layout_json, "layout_json")
    plan = db.query(PlacementPlan).filter(PlacementPlan.id == plan.id).with_for_update().one()
    previous = (
        db.query(PlacementVersion)
        .filter(PlacementVersion.plan_id == plan.id)
        .order_by(PlacementVersion.version_no.desc())
        .first()
    )
    fields = payload.model_fields_set
    if "data_hall_id" in fields:
        data_hall_id = payload.data_hall_id
    else:
        data_hall_id = previous.data_hall_id if previous is not None else None
    if "bom_version_id" in fields:
        bom_version_id = payload.bom_version_id
    else:
        bom_version_id = (
            previous.bom_version_id
            if previous is not None and previous.bom_version_id
            else plan.bom_version_id
        )
    if data_hall_id is not None:
        _check_hall(db, plan, data_hall_id)
    if bom_version_id is not None:
        _check_bom(db, plan.project_id, bom_version_id)
    return PlacementVersion(
        plan_id=plan.id, version_no=previous.version_no + 1 if previous else 1,
        parent_id=previous.id if previous else None, status="draft",
        bom_version_id=bom_version_id, data_hall_id=data_hall_id,
        layout_json=payload.layout_json, validation_json=validate_layout(payload.layout_json), notes=payload.notes,
    )


async def _store_upload(file: UploadFile, project_id: str, user_id: str) -> tuple[StoredFile, Path]:
    filename = Path(file.filename or "placement.xlsx").name[:255]
    suffix = Path(filename).suffix.lower()
    if suffix not in {".xlsx", ".xlsm"}:
        raise HTTPException(status_code=400, detail="Only .xlsx or .xlsm files are supported")
    project_dir = Path(settings.UPLOAD_DIR).resolve() / project_id
    project_dir.mkdir(parents=True, exist_ok=True)
    temporary_path = project_dir / (".upload-" + uuid.uuid4().hex)
    checksum = hashlib.sha256()
    size = 0
    try:
        with temporary_path.open("wb") as output:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                size += len(chunk)
                if size > settings.MAX_UPLOAD_MB * 1024 * 1024:
                    raise HTTPException(status_code=413, detail="File exceeds maximum upload size")
                checksum.update(chunk)
                output.write(chunk)
        if size == 0:
            raise HTTPException(status_code=400, detail="Empty files are not allowed")
        digest = checksum.hexdigest()
        final_path = project_dir / digest[:2] / (digest + suffix)
        final_path.parent.mkdir(parents=True, exist_ok=True)
        os.replace(str(temporary_path), str(final_path))
        stored = StoredFile(
            project_id=project_id, sha256=digest, filename=filename, size=size,
            mime=file.content_type or XLSX_MIME, kind="placement_source",
            storage_path=str(final_path), uploaded_by_id=user_id,
        )
        return stored, final_path
    finally:
        await file.close()
        if temporary_path.exists():
            temporary_path.unlink()


@router.get("/projects/{project_id}/data-halls")
def list_data_halls(project_id: str, current: CurrentSession = Depends(require_permission("design:access")), db: Session = Depends(get_db)):
    _required(db, Project, project_id, "Project")
    halls = db.query(DataHall).filter(DataHall.project_id == project_id).order_by(DataHall.created_at, DataHall.id).all()
    return {"items": [_data_hall_out(hall) for hall in halls], "total": len(halls)}


@router.post("/projects/{project_id}/data-halls", status_code=201)
def create_data_hall(project_id: str, payload: DataHallCreate, request: Request, current: CurrentSession = Depends(require_permission("design:access")), db: Session = Depends(get_db)):
    _required(db, Project, project_id, "Project")
    _validate_hall_data(payload.data)
    hall = DataHall(project_id=project_id, name=payload.name, hall_code=payload.hall_code, data_json=payload.data, created_by_id=current.user.id)
    db.add(hall)
    db.flush()
    write_audit(db, actor_id=current.user.id, action="data_hall.create", entity_type="data_hall", entity_id=hall.id, detail={"project_id": project_id, "name": hall.name}, request=request)
    db.commit()
    db.refresh(hall)
    return _data_hall_out(hall)


@router.get("/data-halls/{hall_id}")
def get_data_hall(hall_id: str, current: CurrentSession = Depends(require_permission("design:access")), db: Session = Depends(get_db)):
    return _data_hall_out(_required(db, DataHall, hall_id, "Data hall"))


@router.patch("/data-halls/{hall_id}")
def update_data_hall(hall_id: str, payload: DataHallPatch, request: Request, current: CurrentSession = Depends(require_permission("design:access")), db: Session = Depends(get_db)):
    hall = _required(db, DataHall, hall_id, "Data hall")
    values = payload.model_dump(exclude_unset=True)
    for field in ("name", "hall_code", "data", "status"):
        if field in values and values[field] is None:
            raise HTTPException(status_code=422, detail=field + " cannot be null")
    if "data" in values:
        _validate_hall_data(values["data"])
    for field, value in values.items():
        setattr(hall, "data_json" if field == "data" else field, value)
    write_audit(db, actor_id=current.user.id, action="data_hall.update", entity_type="data_hall", entity_id=hall.id, detail={"fields": sorted(values)}, request=request)
    db.commit()
    db.refresh(hall)
    return _data_hall_out(hall)


@router.get("/projects/{project_id}/placement-plans")
def list_plans(
    project_id: str,
    limit: Optional[int] = Query(default=None, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    current: CurrentSession = Depends(require_any_permission("design:access", "delivery:access")),
    db: Session = Depends(get_db),
):
    _required(db, Project, project_id, "Project")
    query = db.query(PlacementPlan).filter(PlacementPlan.project_id == project_id).order_by(PlacementPlan.created_at, PlacementPlan.id)
    total = query.count()
    if offset:
        query = query.offset(offset)
    if limit is not None:
        query = query.limit(limit)
    plans = query.all()
    counts, latest = _plan_version_metrics(db, [plan.id for plan in plans])
    items = [
        _plan_payload(plan, counts.get(str(plan.id), 0), latest.get(plan.id))
        for plan in plans
    ]
    return {"items": items, "total": total}


@router.post("/projects/{project_id}/placement-plans", status_code=201)
def create_plan(project_id: str, payload: PlanCreate, request: Request, current: CurrentSession = Depends(require_permission("design:access")), db: Session = Depends(get_db)):
    _required(db, Project, project_id, "Project")
    if payload.bom_version_id is not None:
        _check_bom(db, project_id, payload.bom_version_id)
    plan = PlacementPlan(
        project_id=project_id, name=payload.name, kind=payload.kind,
        description=payload.description, bom_version_id=payload.bom_version_id,
        created_by_id=current.user.id,
    )
    db.add(plan)
    db.flush()
    write_audit(db, actor_id=current.user.id, action="placement.plan.create", entity_type="placement_plan", entity_id=plan.id, detail={"project_id": project_id, "name": plan.name}, request=request)
    db.commit()
    db.refresh(plan)
    return _plan_out(db, plan)


@router.get("/placement-plans/{plan_id}")
def get_plan(plan_id: str, current: CurrentSession = Depends(require_any_permission("design:access", "delivery:access")), db: Session = Depends(get_db)):
    plan = _required(db, PlacementPlan, plan_id, "Placement plan")
    return _plan_out(db, plan, include_versions=True)


@router.post("/placement-plans/{plan_id}/copy", status_code=201)
def copy_plan(plan_id: str, payload: PlanCopy, request: Request, current: CurrentSession = Depends(require_permission("design:access")), db: Session = Depends(get_db)):
    source = _required(db, PlacementPlan, plan_id, "Placement plan")
    copied = PlacementPlan(
        project_id=source.project_id, name=payload.name or source.name + " 副本", kind=source.kind,
        description=source.description, bom_version_id=source.bom_version_id, created_by_id=current.user.id,
    )
    db.add(copied)
    db.flush()
    source_versions = _versions(db, source.id)
    if source_versions:
        latest = source_versions[0]
        note = f"复制自 {source.name} v{latest.version_no}"
        db.add(PlacementVersion(
            plan_id=copied.id, version_no=1, parent_id=latest.id, status="draft",
            bom_version_id=latest.bom_version_id, data_hall_id=latest.data_hall_id,
            layout_json=deepcopy(latest.layout_json), validation_json=validate_layout(latest.layout_json),
            notes="\n".join(filter(None, [latest.notes, note])), created_by_id=current.user.id,
        ))
    write_audit(db, actor_id=current.user.id, action="placement.plan.copy", entity_type="placement_plan", entity_id=copied.id, detail={"source_plan_id": source.id}, request=request)
    db.commit()
    db.refresh(copied)
    return _plan_out(db, copied)


@router.get("/placement-plans/{plan_id}/versions")
def list_versions(
    plan_id: str,
    limit: Optional[int] = Query(default=None, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    current: CurrentSession = Depends(require_any_permission("design:access", "delivery:access")),
    db: Session = Depends(get_db),
):
    _required(db, PlacementPlan, plan_id, "Placement plan")
    query = db.query(PlacementVersion).filter(PlacementVersion.plan_id == plan_id).order_by(PlacementVersion.version_no.desc())
    total = query.count()
    if offset:
        query = query.offset(offset)
    if limit is not None:
        query = query.limit(limit)
    versions = query.all()
    return {"items": [_version_out(version) for version in versions], "total": total}


@router.post("/placement-plans/{plan_id}/versions", status_code=201)
def create_version(plan_id: str, payload: VersionCreate, request: Request, current: CurrentSession = Depends(require_permission("design:access")), db: Session = Depends(get_db)):
    plan = _required(db, PlacementPlan, plan_id, "Placement plan")
    version = _next_version(db, plan, payload)
    version.created_by_id = current.user.id
    try:
        db.add(version)
        db.flush()
        write_audit(db, actor_id=current.user.id, action="placement.version.create", entity_type="placement_version", entity_id=version.id, detail={"plan_id": plan.id, "version_no": version.version_no}, request=request)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="落位版本号并发冲突，请重试") from exc
    db.refresh(version)
    return _version_out(version)


@router.post("/placement-plans/{plan_id}/versions/upload", status_code=201)
async def upload_version(
    plan_id: str, request: Request, file: UploadFile = File(...),
    data_hall_id: Optional[str] = Form(default=None), bom_version_id: Optional[str] = Form(default=None),
    notes: Optional[str] = Form(default=None),
    current: CurrentSession = Depends(require_permission("design:access")), db: Session = Depends(get_db),
):
    plan = _required(db, PlacementPlan, plan_id, "Placement plan")
    stored, path = await _store_upload(file, plan.project_id, current.user.id)
    try:
        try:
            parsed = parse_placement_workbook(path)
        except (ValueError, InvalidFileException, BadZipFile, OSError, EOFError, KeyError, ParseError) as exc:
            raise HTTPException(status_code=400, detail=str(exc) or "Invalid placement workbook")
        payload_fields = {"layout_json": parsed["layout_json"], "notes": notes or ""}
        if data_hall_id:
            payload_fields["data_hall_id"] = data_hall_id
        if bom_version_id:
            payload_fields["bom_version_id"] = bom_version_id
        payload = VersionCreate(**payload_fields)
        version = _next_version(db, plan, payload)
        version.created_by_id = current.user.id
        version.validation_json["warnings"] = list(dict.fromkeys(parsed["warnings"] + version.validation_json["warnings"]))
        db.add(stored)
        db.add(version)
        db.flush()
        write_audit(db, actor_id=current.user.id, action="placement.version.upload", entity_type="placement_version", entity_id=version.id, detail={"plan_id": plan.id, "file_id": stored.id, "version_no": version.version_no}, request=request)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        referenced = db.query(StoredFile).filter(StoredFile.storage_path == str(path)).first()
        if referenced is None and path.exists():
            try:
                path.unlink()
            except OSError:
                pass
        raise HTTPException(status_code=409, detail="落位版本号并发冲突，请重试") from exc
    except Exception:
        db.rollback()
        referenced = db.query(StoredFile).filter(StoredFile.storage_path == str(path)).first()
        if referenced is None and path.exists():
            try:
                path.unlink()
            except OSError:
                pass
        raise
    db.refresh(version)
    return {"version": _version_out(version), "warnings": version.validation_json["warnings"]}


@router.get("/placement/template.xlsx")
def download_template(current: CurrentSession = Depends(require_permission("design:access"))):
    return Response(
        content=build_template_workbook(), media_type=XLSX_MIME,
        headers={"Content-Disposition": 'attachment; filename="placement-template.xlsx"'},
    )


@router.get("/placement-versions/{version_id}")
def get_version(version_id: str, current: CurrentSession = Depends(require_any_permission("design:access", "delivery:access")), db: Session = Depends(get_db)):
    return _version_out(_required(db, PlacementVersion, version_id, "Placement version"))


def _normalize_model_key(value: Any) -> str:
    text = str(value or "").strip().lower()
    text = text.removeprefix("nvidia ")
    return "".join(text.split())


def _layout_hall_codes(layout: Dict[str, Any]) -> tuple[set[str], set[str]]:
    declared = {
        str(hall.get("hall_code") or "").strip()
        for hall in (layout.get("data_halls") or [])
        if isinstance(hall, dict) and str(hall.get("hall_code") or "").strip()
    }
    rack_codes = {
        str(rack.get("hall_code") or "").strip()
        for rack in (layout.get("racks") or [])
        if isinstance(rack, dict)
    }
    return declared, rack_codes


def _bom_platform_info(bom: BomVersion) -> tuple[Optional[str], Optional[bool]]:
    meta = bom.meta_json if isinstance(bom.meta_json, dict) else {}
    fmt = meta.get("format") if isinstance(meta.get("format"), dict) else {}
    summary = bom.summary_json if isinstance(bom.summary_json, dict) else {}
    inp = bom.input_json if isinstance(bom.input_json, dict) else {}
    nested = inp.get("input") if isinstance(inp.get("input"), dict) else {}
    raw_platform = (
        fmt.get("platform")
        or meta.get("platform")
        or summary.get("platform")
        or inp.get("platform")
        or nested.get("platform")
        or ""
    )
    platform = str(raw_platform).strip().lower()
    if not platform and bom.engine_profile:
        profile = str(bom.engine_profile).strip().lower()
        if "gb300" in profile:
            platform = "gb300"
        elif "gb200" in profile:
            platform = "gb200"
        elif "b300" in profile:
            platform = "b300"
    supported = fmt.get("platform_supported")
    if supported is None:
        supported = meta.get("platform_supported")
    if supported is None:
        supported = summary.get("platform_supported")
    if supported is None:
        supported = inp.get("platform_supported")
    return (platform or None), supported if isinstance(supported, bool) else None


def _hall_evidence_errors(hall: DataHall) -> List[str]:
    data = hall.data_json if isinstance(hall.data_json, dict) else {}
    errors: List[str] = []
    if data.get("schema") != "aolani.data-hall/v1":
        errors.append("关联 Data Hall 缺少有效 schema（需 aolani.data-hall/v1）")
    metadata = data.get("metadata") if isinstance(data.get("metadata"), dict) else {}
    evidence = data.get("evidence") if isinstance(data.get("evidence"), dict) else {}
    survey_by = str(metadata.get("surveyBy") or "").strip()
    survey_date = str(metadata.get("surveyDate") or "").strip()
    confirmed_by = str(evidence.get("confirmedBy") or "").strip()
    source = str(evidence.get("source") or "").strip().lower()
    if not survey_by:
        errors.append("关联 Data Hall 缺少勘测人 metadata.surveyBy")
    if not _valid_iso_date(survey_date):
        errors.append("关联 Data Hall 缺少有效勘测日期 metadata.surveyDate（有效的 YYYY-MM-DD 日期）")
    if not confirmed_by:
        errors.append("关联 Data Hall 缺少确认人 evidence.confirmedBy")
    if not source or source == "template":
        errors.append("关联 Data Hall 缺少有效证据来源 evidence.source（不能为 template）")
    return errors


def _confirmation_link_errors(db: Session, plan: PlacementPlan, version: PlacementVersion) -> List[str]:
    errors: List[str] = []
    if not version.data_hall_id:
        errors.append("确认前必须关联 Data Hall")
        hall = None
    else:
        hall = _check_hall(db, plan, version.data_hall_id)
    if not version.bom_version_id:
        errors.append("确认前必须关联 BOM 版本")
        bom = None
    else:
        bom = _check_bom(db, plan.project_id, version.bom_version_id)
    if hall is not None and bom is not None:
        if plan.bom_version_id and version.bom_version_id != plan.bom_version_id:
            errors.append("落位版本的 BOM 版本与方案声明的 BOM 版本不一致")
        if bom.status != "confirmed":
            errors.append("关联的 BOM 版本尚未确认")
        platform, platform_supported = _bom_platform_info(bom)
        if platform_supported is False:
            errors.append("关联的 BOM 平台不受支持（当前落位仅支持 GB300 NVL72）")
        normalized_platform = re.sub(r"[\s_-]+", "", platform or "")
        if not platform:
            errors.append("关联的 BOM 版本缺少平台信息，无法确认当前仅支持 GB300 NVL72")
        elif normalized_platform not in {"gb300", "gb300nvl72"}:
            errors.append(f"当前落位仅支持 GB300 NVL72，不能确认平台：{platform}")
        errors.extend(_hall_evidence_errors(hall))
        hall_code = str(hall.hall_code or "").strip()
        if not hall_code:
            errors.append("关联的 Data Hall 缺少 hall_code")
        layout = version.layout_json if isinstance(version.layout_json, dict) else {}
        declared, rack_codes = _layout_hall_codes(layout)
        if any(not code for code in rack_codes):
            errors.append("布局机柜存在空 hall_code，无法与 Data Hall 核对")
        if hall_code and declared and hall_code not in declared:
            errors.append(f"布局声明的 hall_code 未包含关联 Data Hall：{hall_code}")
        if hall_code and declared and any(code not in declared for code in rack_codes if code):
            errors.append("布局机柜 hall_code 与 Data Hall 声明不一致")
        if hall_code and not declared and rack_codes != {hall_code}:
            errors.append(f"布局机柜 hall_code 必须全部等于关联 Data Hall：{hall_code}")
        if not rack_codes or not any(rack_codes):
            errors.append("布局没有可核对的机柜 hall_code")
        if hall_code and declared and hall_code in declared and hall_code not in rack_codes:
            errors.append(f"关联 Data Hall 与布局实际机柜未绑定：没有机柜 hall_code={hall_code}")
        rows = db.query(BomRow).filter(BomRow.bom_version_id == bom.id).all()
        if not rows:
            errors.append("关联的 BOM 版本没有物料行，无法核对数量守恒")
        else:
            bom_totals: Dict[str, float] = {}
            for row in rows:
                key = _normalize_model_key(row.model)
                if not key:
                    continue
                raw_qty = row.qty
                if isinstance(raw_qty, bool) or raw_qty is None:
                    errors.append(f"关联 BOM 行数量非法：{row.model}={raw_qty}")
                    continue
                try:
                    qty_value = float(raw_qty)
                except (TypeError, ValueError):
                    errors.append(f"关联 BOM 行数量非法：{row.model}={raw_qty}")
                    continue
                if not math.isfinite(qty_value) or qty_value < 0 or qty_value > 1_000_000_000:
                    errors.append(f"关联 BOM 行数量必须是有限非负数且在允许范围内：{row.model}={raw_qty}")
                    continue
                bom_totals[key] = bom_totals.get(key, 0.0) + qty_value
                if not math.isfinite(bom_totals[key]) or bom_totals[key] > 1_000_000_000:
                    errors.append(f"关联 BOM 型号 {key} 数量合计超出允许范围")
            layout_totals: Dict[str, float] = {}
            for rack in layout.get("racks") or []:
                if not isinstance(rack, dict):
                    continue
                components = rack.get("components")
                if not isinstance(components, list):
                    continue
                for component in components:
                    if not isinstance(component, dict):
                        continue
                    qty = component.get("qty")
                    if isinstance(qty, (int, float)) and not isinstance(qty, bool):
                        qty_value = float(qty)
                        if not math.isfinite(qty_value) or qty_value <= 0 or qty_value > 1_000_000_000:
                            errors.append(f"机柜 {rack.get('rack_code') or '?'} 组件数量非法：{qty}")
                            continue
                        role = str(component.get("role") or "").strip()
                        model = str(component.get("model") or "").strip()
                        if not role or not model:
                            errors.append(f"机柜 {rack.get('rack_code') or '?'} 存在缺少 role/model 的组件")
                            continue
                        key = _normalize_model_key(model)
                        layout_totals[key] = layout_totals.get(key, 0.0) + qty_value
            if not layout_totals:
                errors.append("布局没有可守恒核对的组件数量")
            for key in sorted(set(bom_totals) | set(layout_totals)):
                got = layout_totals.get(key, 0.0)
                expected = bom_totals.get(key)
                if expected is None:
                    errors.append(f"布局组件型号 {key} 不在关联 BOM 中")
                elif abs(expected - got) > 1e-6:
                    errors.append(f"数量不守恒：{key} 布局 {got:g} / BOM {expected:g}")
    return errors


@router.patch("/placement-versions/{version_id}")
def update_version(version_id: str, payload: VersionPatch, request: Request, current: CurrentSession = Depends(require_permission("design:access")), db: Session = Depends(get_db)):
    version = db.query(PlacementVersion).filter(PlacementVersion.id == version_id).with_for_update().one_or_none()
    if version is None:
        raise HTTPException(status_code=404, detail="Placement version not found")
    if version.status == "confirmed":
        raise HTTPException(status_code=409, detail="已确认版本不可修改，请创建新版本")
    plan = _required(db, PlacementPlan, version.plan_id, "Placement plan")
    values = payload.model_dump(exclude_unset=True)
    for field in ("layout_json", "notes"):
        if field in values and values[field] is None:
            raise HTTPException(status_code=422, detail=field + " cannot be null")
    if "layout_json" in values:
        _validate_json_tree(values["layout_json"], "layout_json")
    if "data_hall_id" in values and values["data_hall_id"] is not None:
        _check_hall(db, plan, values["data_hall_id"])
    if "bom_version_id" in values and values["bom_version_id"] is not None:
        _check_bom(db, plan.project_id, values["bom_version_id"])
    new_layout = values.get("layout_json", version.layout_json)
    expected_lock = int(version.lock_version or 0)
    update_values = {
        PlacementVersion.validation_json: validate_layout(new_layout),
        PlacementVersion.lock_version: expected_lock + 1,
    }
    for field in ("layout_json", "notes", "data_hall_id", "bom_version_id"):
        if field in values:
            update_values[getattr(PlacementVersion, field)] = values[field]
    updated = (
        db.query(PlacementVersion)
        .filter(
            PlacementVersion.id == version_id,
            PlacementVersion.status != "confirmed",
            PlacementVersion.lock_version == expected_lock,
        )
        .update(update_values, synchronize_session=False)
    )
    if updated != 1:
        db.rollback()
        raise HTTPException(status_code=409, detail="版本已被并发修改或已确认，请刷新后重试")
    write_audit(db, actor_id=current.user.id, action="placement.version.update", entity_type="placement_version", entity_id=version.id, detail={"fields": sorted(values)}, request=request)
    db.commit()
    db.refresh(version)
    return _version_out(version)


@router.post("/placement-versions/{version_id}/confirm")
def confirm_version(version_id: str, request: Request, current: CurrentSession = Depends(require_permission("design:access")), db: Session = Depends(get_db)):
    version = db.query(PlacementVersion).filter(PlacementVersion.id == version_id).with_for_update().one_or_none()
    if version is None:
        raise HTTPException(status_code=404, detail="Placement version not found")
    if version.status == "confirmed":
        raise HTTPException(status_code=409, detail="版本已确认")
    plan = _required(db, PlacementPlan, version.plan_id, "Placement plan")
    validation = validate_layout(version.layout_json)
    if validation["errors"]:
        raise HTTPException(status_code=400, detail={"message": "布局校验未通过", "errors": validation["errors"]})
    link_errors = _confirmation_link_errors(db, plan, version)
    if link_errors:
        raise HTTPException(status_code=400, detail={"message": "确认前关联校验未通过", "errors": link_errors})
    confirmed_at = utc_now()
    expected_lock = int(version.lock_version or 0)
    updated = (
        db.query(PlacementVersion)
        .filter(
            PlacementVersion.id == version_id,
            PlacementVersion.status != "confirmed",
            PlacementVersion.lock_version == expected_lock,
        )
        .update(
            {
                PlacementVersion.status: "confirmed",
                PlacementVersion.validation_json: validation,
                PlacementVersion.confirmed_by_id: current.user.id,
                PlacementVersion.confirmed_at: confirmed_at,
                PlacementVersion.lock_version: expected_lock + 1,
            },
            synchronize_session=False,
        )
    )
    if updated != 1:
        db.rollback()
        raise HTTPException(status_code=409, detail="版本已被并发修改或已确认，请刷新后重试")
    write_audit(db, actor_id=current.user.id, action="placement.version.confirm", entity_type="placement_version", entity_id=version.id, detail={"plan_id": version.plan_id, "version_no": version.version_no}, request=request)
    db.commit()
    db.refresh(version)
    return _version_out(version)


def _rack_map(version: PlacementVersion) -> Dict[str, Dict[str, Any]]:
    racks = version.layout_json.get("racks", []) if isinstance(version.layout_json, dict) else []
    return {rack["rack_code"]: rack for rack in racks if isinstance(rack, dict) and isinstance(rack.get("rack_code"), str)} if isinstance(racks, list) else {}


def _component_signature(rack: Dict[str, Any]) -> List[str]:
    components = rack.get("components", [])
    if not isinstance(components, list):
        return []
    result = []
    for component in components:
        if not isinstance(component, dict):
            continue
        qty = component.get("qty")
        quantity = format(float(qty), "g") if isinstance(qty, (int, float)) and not isinstance(qty, bool) else str(qty)
        result.append(f"{component.get('role', '')}|{component.get('model', '')}|{quantity}")
    return sorted(result)


@router.get("/placement-versions/{version_id}/diff")
def diff_versions(version_id: str, against: str, current: CurrentSession = Depends(require_any_permission("design:access", "delivery:access")), db: Session = Depends(get_db)):
    version = _required(db, PlacementVersion, version_id, "Placement version")
    old = _required(db, PlacementVersion, against, "Placement version")
    if version.plan_id != old.plan_id:
        raise HTTPException(status_code=400, detail="只能对比同一落位方案下的版本")
    old_racks, new_racks = _rack_map(old), _rack_map(version)
    added = sorted(set(new_racks) - set(old_racks))
    removed = sorted(set(old_racks) - set(new_racks))
    changed = []
    for code in sorted(set(old_racks) & set(new_racks)):
        before, after = old_racks[code], new_racks[code]
        changes = {}
        for field in ("rack_type", "row_id", "position", "power_kw", "pdu_kw"):
            if before.get(field) != after.get(field):
                changes[field] = {"old": before.get(field), "new": after.get(field)}
        old_components, new_components = _component_signature(before), _component_signature(after)
        if old_components != new_components:
            changes["components"] = {"old": old_components, "new": new_components}
        if changes:
            changed.append({"rack_code": code, "changes": changes})
    return {
        "against": against, "added": added, "removed": removed, "changed": changed,
        "summary": {"added": len(added), "removed": len(removed), "changed": len(changed), "old_racks": len(old_racks), "new_racks": len(new_racks)},
    }

