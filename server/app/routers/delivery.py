from __future__ import annotations

import re
from datetime import datetime, timezone
from io import BytesIO
from typing import Any, List, Literal, Optional

from openpyxl import Workbook, load_workbook

from fastapi import APIRouter, Body, Depends, File, Header, HTTPException, Query, Request, Response, UploadFile
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.config import settings
from app.connection_models import ConnectionPlan, ConnectionRevision, DeploymentTask, DeviceLoginRecord
from app.database import get_db
from app.models import Project, ProjectVersion, utc_now
from app.security import CurrentSession, require_permission, require_roles
from app.services.connection_contract import VersionLock
from app.services.connection_workflow import document_of, require_plan, require_revision, stale_error

router = APIRouter(tags=["delivery"])

TASK_STATUSES = ["pending", "arrived", "installed", "wired", "powered", "verified", "issue", "failed"]
TASK_STATUS = Literal["pending", "arrived", "installed", "wired", "powered", "verified", "issue", "failed"]
CHECK_STATUS = Literal["pending", "pass", "fail"]
REQUIRED_DEVICE_FIELDS = ("sn", "mgmt_ip", "login_protocol", "username", "auth_method", "credential_ref")


class DeploymentGenerate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    project_version_id: Optional[str] = Field(default=None, max_length=100)


class DeploymentTaskPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Optional[TASK_STATUS] = None
    assignee: Optional[str] = Field(default=None, max_length=200)
    notes: Optional[str] = Field(default=None, max_length=4000)
    photos: Optional[List[str]] = Field(default=None, max_length=100)


class DeviceAccessEntry(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    device_id: str = Field(min_length=1, max_length=200)
    sn: Optional[str] = Field(default=None, max_length=200)
    rack_code: Optional[str] = Field(default=None, max_length=100)
    unit_no: Optional[str] = Field(default=None, max_length=50)
    mgmt_ip: Optional[str] = Field(default=None, max_length=100)
    oob_ip: Optional[str] = Field(default=None, max_length=100)
    login_protocol: Optional[str] = Field(default=None, max_length=50)
    port: Optional[str] = Field(default=None, max_length=20)
    username: Optional[str] = Field(default=None, max_length=200)
    auth_method: Optional[str] = Field(default=None, max_length=50)
    credential_ref: Optional[str] = Field(default=None, max_length=300)


class DeviceAccessBulk(BaseModel):
    model_config = ConfigDict(extra="forbid")
    entries: List[DeviceAccessEntry] = Field(max_length=10000)


class LoginCheckResult(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision_id: Optional[str] = None
    device_id: Optional[str] = None
    record_id: Optional[str] = None
    connectivity_ok: bool
    auth_ok: bool
    collect_ok: bool
    checked_at: Optional[datetime] = None
    error: str = Field(default="", max_length=2000)


class LoginCheckIngest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    results: List[LoginCheckResult] = Field(min_length=1, max_length=10000)


def _revision_and_project(db: Session, revision_id: str) -> tuple[ConnectionRevision, ConnectionPlan, Project]:
    revision = require_revision(db, revision_id)
    plan = require_plan(db, revision.plan_id)
    project = db.get(Project, plan.project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    return revision, plan, project


def _task_summary(tasks: List[DeploymentTask]) -> dict:
    counts = {status: 0 for status in TASK_STATUSES}
    for task in tasks:
        counts[task.status] = counts.get(task.status, 0) + 1
    blocking = [task.task_key for task in tasks if task.status != "verified"]
    return {
        "total": len(tasks), "counts": counts,
        "all_complete": bool(tasks) and not blocking,
        "blocking_count": len(blocking),
        "blocking_keys": blocking[:50],
    }


def _task_out(task: DeploymentTask) -> dict:
    return {
        "id": task.id, "project_id": task.project_id, "revision_id": task.revision_id,
        "project_version_id": task.project_version_id, "task_type": task.task_type,
        "task_key": task.task_key, "task_name": task.task_name, "rack_code": task.rack_code,
        "status": task.status, "assignee": task.assignee, "notes": task.notes,
        "photos": task.photos_json or [], "payload": task.payload_json or {},
        "sort_order": task.sort_order, "created_at": task.created_at, "updated_at": task.updated_at,
    }


def _device_out(record: DeviceLoginRecord) -> dict:
    return {
        "id": record.id, "project_id": record.project_id, "revision_id": record.revision_id,
        "project_version_id": record.project_version_id, "device_id": record.device_id,
        "device_name": record.device_name, "device_kind": record.device_kind,
        "rack_code": record.rack_code, "unit_no": record.unit_no, "sn": record.sn,
        "mgmt_ip": record.mgmt_ip, "oob_ip": record.oob_ip, "login_protocol": record.login_protocol,
        "port": record.port, "username": record.username, "auth_method": record.auth_method,
        "credential_ref": record.credential_ref,
        "connectivity_status": record.connectivity_status, "auth_status": record.auth_status,
        "collect_status": record.collect_status, "last_checked_at": record.last_checked_at,
        "last_error": record.last_error, "created_at": record.created_at, "updated_at": record.updated_at,
    }


def _login_summary(records: List[DeviceLoginRecord]) -> dict:
    failed = []
    for record in records:
        if (record.connectivity_status != "pass" or record.auth_status != "pass"
                or record.collect_status != "pass" or not record.sn or any(not getattr(record, f) for f in REQUIRED_DEVICE_FIELDS)):
            failed.append(record.device_id)
    return {
        "total": len(records), "all_passed": bool(records) and not failed,
        "failed_count": len(failed), "failed_devices": failed[:50],
        "counts": {
            "pending": sum(1 for r in records if r.connectivity_status == "pending" or r.auth_status == "pending" or r.collect_status == "pending"),
            "pass": sum(1 for r in records if r.connectivity_status == "pass" and r.auth_status == "pass" and r.collect_status == "pass"),
            "fail": sum(1 for r in records if "fail" in (r.connectivity_status, r.auth_status, r.collect_status)),
        },
    }


def _latest_project_version(db: Session, project_id: str) -> Optional[ProjectVersion]:
    return (
        db.query(ProjectVersion)
        .filter(ProjectVersion.project_id == project_id)
        .order_by(ProjectVersion.version_no.desc())
        .first()
    )


def _resolve_project_version(db: Session, project_id: str, project_version_id: Optional[str]) -> Optional[ProjectVersion]:
    if project_version_id:
        version = db.get(ProjectVersion, project_version_id)
        if version is None or version.project_id != project_id:
            raise HTTPException(status_code=404, detail="Project version not found in this project")
        return version
    return _latest_project_version(db, project_id)


def _rack_token(value: Any) -> str:
    return str(value or "").strip().upper().replace(" ", "")


def _rack_matches(rack_label: Any, rack_name: Any, device_rack: Any) -> bool:
    token = _rack_token(device_rack)
    if not token:
        return False
    label = _rack_token(rack_label)
    name = _rack_token(rack_name)
    if token in {label, name}:
        return True
    if not label:
        return False
    if token in label.split("_") or token in label.split("-"):
        return True
    return label.endswith(token) and (label.endswith("_" + token) or label.endswith("-" + token) or label.endswith(token))


def _space_score(device: Any, space: dict) -> int:
    haystack = " ".join(str(space.get(key) or "") for key in ("roleCode", "roleLabel", "deviceType", "category", "spaceLabel")).upper()
    name = f"{device.name or ''} {device.id or ''}".upper()
    model = str(device.model or "").upper()
    kind = str(device.kind or "").lower()
    score = 0
    role = str(space.get("roleCode") or "").upper()
    if role and role in name:
        score += 4
    for token in re.split(r"[\s/,()（），-]+", model):
        if len(token) >= 3 and token in haystack:
            score += 3
    if kind in {"switch", "tor", "leaf", "spine"} and any(word in haystack for word in ("LEAF", "SPINE", "CORE", "SWITCH", "OOB", "防火墙", "BORDER", "SN5610", "SN4700", "SN2201")):
        score += 2
    if kind in {"server", "compute", "gpu", "storage"} and any(word in haystack for word in ("HPS", "SERVER", "服务器", "GPU", "HGX", "COMPUTE", "CONTROL")):
        score += 2
    if device.rack_code and _rack_matches(space.get("rackLabel"), "", device.rack_code):
        score += 1
    return score


def _asset_rack_index(version: Optional[ProjectVersion]) -> dict[str, dict]:
    if version is None:
        return {}
    snapshot = version.asset_rack_json or {}
    racks = snapshot.get("racks") or []
    spaces = snapshot.get("rackSpaces") or []
    if not spaces:
        return {}
    by_rack: dict[str, list[dict]] = {}
    for space in spaces:
        if not isinstance(space, dict):
            continue
        by_rack.setdefault(str(space.get("rackLabel") or ""), []).append(space)
    indexed: dict[str, dict] = {}
    def match_device(device: Any) -> dict:
        candidates: list[dict] = []
        for rack in racks:
            label = rack.get("rackLabel") if isinstance(rack, dict) else ""
            name = rack.get("rackName") if isinstance(rack, dict) else ""
            if _rack_matches(label, name, device.rack_code):
                candidates.extend(by_rack.get(str(label), []))
        if not candidates and device.rack_code:
            for label, items in by_rack.items():
                if _rack_matches(label, "", device.rack_code):
                    candidates.extend(items)
        if not candidates:
            # Devices without rack_code can still match an asset space by role/model/name.
            all_spaces = [space for items in by_rack.values() for space in items if isinstance(space, dict)]
            fallback = sorted(
                ((_space_score(device, space), index, space) for index, space in enumerate(all_spaces)),
                key=lambda item: (-item[0], item[1]),
            )
            if not fallback or fallback[0][0] < 2:
                return {}
            candidates = [fallback[0][2]]
        else:
            scored = sorted(
                ((_space_score(device, space), index, space) for index, space in enumerate(candidates)),
                key=lambda item: (-item[0], item[1]),
            )
            candidates = [scored[0][2]]
        chosen = candidates[0]
        return {
            "rack_code": chosen.get("rackLabel") or device.rack_code or "",
            "rack_short": chosen.get("rackLabel") or "",
            "room": chosen.get("roomName") or chosen.get("roomLabel") or "",
            "row": chosen.get("rowName") or chosen.get("rowLabel") or "",
            "unit_no": str(chosen.get("unit") or ""),
            "sn": str(chosen.get("sn") or ""),
            "space_label": str(chosen.get("spaceLabel") or ""),
            "role_code": str(chosen.get("roleCode") or ""),
            "device_type": str(chosen.get("deviceType") or ""),
        }
    return {"match": match_device, "snapshot": snapshot, "version": version}


def _asset_for_device(index: dict, device: Any) -> dict:
    matcher = index.get("match") if isinstance(index, dict) else None
    return matcher(device) if callable(matcher) else {}


def _ensure_device_records(
    db: Session, revision: ConnectionRevision, project_id: str,
    project_version_id: Optional[str] = None,
    project_version: Optional[ProjectVersion] = None,
) -> List[DeviceLoginRecord]:
    if project_version is None:
        project_version = _resolve_project_version(db, project_id, project_version_id)
    version_id = project_version.id if project_version else project_version_id
    asset_index = _asset_rack_index(project_version)
    document = document_of(revision)
    existing = {record.device_id: record for record in db.query(DeviceLoginRecord).filter(DeviceLoginRecord.revision_id == revision.id).all()}
    for device in document.devices:
        match = _asset_for_device(asset_index, device)
        record = existing.get(device.id)
        if record is None:
            record = DeviceLoginRecord(
                project_id=project_id, revision_id=revision.id,
                project_version_id=version_id,
                device_id=device.id, device_name=device.name or device.id,
                device_kind=device.kind, rack_code=match.get("rack_code") or device.rack_code or "",
                unit_no=match.get("unit_no") or "", sn=match.get("sn") or "",
            )
            db.add(record)
            existing[device.id] = record
        else:
            if version_id and not record.project_version_id:
                record.project_version_id = version_id
            if not record.rack_code:
                record.rack_code = match.get("rack_code") or device.rack_code or ""
            if not record.unit_no and match.get("unit_no"):
                record.unit_no = match["unit_no"]
            if not record.sn and match.get("sn"):
                record.sn = match["sn"]
    return sorted(existing.values(), key=lambda r: (r.rack_code or "", r.device_id))


def _require_ingest_token(x_ingest_token: Optional[str] = Header(default=None)) -> None:
    expected = settings.TACACS_INGEST_TOKEN
    if not expected:
        raise HTTPException(status_code=503, detail="设备登录检查 ingest token 未配置")
    if not x_ingest_token or x_ingest_token != expected:
        raise HTTPException(status_code=403, detail="Invalid ingest token")


@router.post("/connection-revisions/{revision_id}/confirm-endtable")
def confirm_endtable(
    revision_id: str,
    payload: VersionLock,
    request: Request,
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    revision, plan, project = _revision_and_project(db, revision_id)
    if revision.status != "published":
        raise HTTPException(status_code=409, detail="Only published revisions can be confirmed as end connection table")
    if revision.endtable_confirmed_at is not None:
        raise HTTPException(status_code=409, detail="End connection table already confirmed")
    if payload.resolved_lock_version != revision.lock_version:
        raise stale_error()
    document = document_of(revision)
    if not document.links:
        raise HTTPException(status_code=422, detail="Cannot confirm an empty connection table")
    revision.endtable_confirmed_document_json = document.model_dump(mode="json")
    revision.endtable_confirmed_by_id = current.user.id
    revision.endtable_confirmed_at = utc_now()
    revision.lock_version = revision.lock_version + 1
    write_audit(db, actor_id=current.user.id, action="connection.endtable.confirm", entity_type="connection_revision", entity_id=revision.id, detail={"plan_id": revision.plan_id, "project_id": project.id}, request=request)
    db.commit()
    db.refresh(revision)
    from app.services.connection_workflow import revision_out
    return revision_out(revision)


@router.post("/connection-revisions/{revision_id}/deployment-tasks/generate")
def generate_deployment_tasks(
    revision_id: str,
    payload: DeploymentGenerate,
    request: Request,
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    revision, plan, project = _revision_and_project(db, revision_id)
    if revision.status != "published" or revision.endtable_confirmed_at is None:
        raise HTTPException(status_code=409, detail="Confirm the end connection table before generating deployment tasks")
    project_version = _resolve_project_version(db, project.id, payload.project_version_id)
    version_id = project_version.id if project_version else payload.project_version_id
    asset_index = _asset_rack_index(project_version)
    document = document_of(revision)
    device_matches = {device.id: _asset_for_device(asset_index, device) for device in document.devices}
    existing = {(t.task_type, t.task_key): t for t in db.query(DeploymentTask).filter(DeploymentTask.revision_id == revision.id).all()}
    from app.services.connection_workflow import implementation_of, IMPLEMENTATION_TO_TASK_STATUS
    implementation = implementation_of(revision)
    created = 0
    matched_devices = 0
    order = 0
    for device in document.devices:
        order += 1
        key = ("device", device.id)
        match = device_matches.get(device.id, {})
        if match:
            matched_devices += 1
        rack_code = match.get("rack_code") or device.rack_code or ""
        payload_data = {
            "device_id": device.id, "kind": device.kind, "name": device.name, "model": device.model,
            "rack_code": rack_code, "unit_no": match.get("unit_no") or "",
            "sn": match.get("sn") or "", "asset_space_label": match.get("space_label") or "",
            "asset_rack_matched": bool(match), "project_version_id": version_id or None,
            "source_ref": device.source_ref,
        }
        if key not in existing:
            task = DeploymentTask(
                project_id=project.id, revision_id=revision.id, project_version_id=version_id,
                task_type="device", task_key=device.id, task_name=device.name or device.id,
                rack_code=rack_code, payload_json=payload_data, sort_order=order,
            )
            db.add(task); existing[key] = task; created += 1
        else:
            existing[key].rack_code = rack_code or existing[key].rack_code
            existing[key].payload_json = payload_data
            if version_id: existing[key].project_version_id = version_id
    for link in document.links:
        order += 1
        key = ("link", link.id)
        payload_data = {"link_id": link.id, "kind": link.kind, "name": link.name, "a": link.a.model_dump(mode="json"), "b": link.b.model_dump(mode="json"), "media": link.media, "project_version_id": version_id or None}
        rack_codes = []
        for endpoint in (link.a, link.b):
            device = next((d for d in document.devices if d.id == endpoint.device_id), None)
            if device:
                match = device_matches.get(device.id, {})
                rack = match.get("rack_code") or device.rack_code
                if rack: rack_codes.append(rack)
        impl_record = implementation.links.get(link.id)
        initial_status = IMPLEMENTATION_TO_TASK_STATUS.get(getattr(impl_record, 'install_status', None), 'pending') if impl_record else 'pending'
        if key not in existing:
            task = DeploymentTask(
                project_id=project.id, revision_id=revision.id, project_version_id=version_id,
                task_type="link", task_key=link.id, task_name=link.name or link.id,
                rack_code=" / ".join(dict.fromkeys(rack_codes)), status=initial_status, payload_json=payload_data, sort_order=order,
            )
            db.add(task); existing[key] = task; created += 1
        else:
            existing[key].payload_json = payload_data
            existing[key].rack_code = " / ".join(dict.fromkeys(rack_codes)) or existing[key].rack_code
            if version_id: existing[key].project_version_id = version_id
    records = _ensure_device_records(db, revision, project.id, version_id, project_version)
    write_audit(db, actor_id=current.user.id, action="deployment.tasks.generate", entity_type="connection_revision", entity_id=revision.id, detail={"project_id": project.id, "created": created, "devices": len(records), "project_version_id": version_id, "asset_rack_matched": matched_devices}, request=request)
    db.commit()
    tasks = db.query(DeploymentTask).filter(DeploymentTask.revision_id == revision.id).order_by(DeploymentTask.sort_order, DeploymentTask.id).all()
    return {"tasks": [_task_out(t) for t in tasks], "summary": _task_summary(tasks), "created": created, "project_version_id": version_id, "asset_rack_matched": matched_devices, "devices": len(records)}


@router.get("/connection-revisions/{revision_id}/deployment-tasks")
def list_deployment_tasks(
    revision_id: str,
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    _revision_and_project(db, revision_id)
    tasks = db.query(DeploymentTask).filter(DeploymentTask.revision_id == revision_id).order_by(DeploymentTask.sort_order, DeploymentTask.id).all()
    return {"tasks": [_task_out(t) for t in tasks], "summary": _task_summary(tasks)}


@router.patch("/deployment-tasks/{task_id}")
def patch_deployment_task(
    task_id: str,
    payload: DeploymentTaskPatch,
    request: Request,
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    task = db.get(DeploymentTask, task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="Deployment task not found")
    _revision_and_project(db, task.revision_id)
    values = payload.model_dump(exclude_unset=True)
    if "status" in values and values["status"] is None:
        raise HTTPException(status_code=422, detail="status cannot be null")
    for key in ("assignee", "notes", "status"):
        if key in values and values[key] is not None:
            setattr(task, key, values[key])
    if "photos" in values and values["photos"] is not None:
        task.photos_json = values["photos"]
    if task.task_type == "link" and "status" in values and values["status"]:
        from app.services.connection_workflow import TASK_TO_IMPLEMENTATION_STATUS, apply_implementation, implementation_of
        from app.services.connection_contract import ImplementationDocument, ImplementationLink
        revision = db.get(ConnectionRevision, task.revision_id)
        if revision is not None and revision.status == "published":
            implementation = implementation_of(revision)
            mapped = TASK_TO_IMPLEMENTATION_STATUS.get(values["status"])
            existing_fields = implementation.links.get(task.task_key)
            field_data = existing_fields.model_dump(mode="json") if existing_fields else {}
            field_data["install_status"] = mapped
            links = dict(implementation.links)
            links[task.task_key] = ImplementationLink.model_validate(field_data)
            merged = ImplementationDocument(links=links)
            if not apply_implementation(db, revision, merged):
                db.rollback()
                raise stale_error()
            db.refresh(revision)
    task.updated_at = utc_now()
    write_audit(db, actor_id=current.user.id, action="deployment.task.update", entity_type="deployment_task", entity_id=task.id, detail={"fields": sorted(values)}, request=request)
    db.commit()
    db.refresh(task)
    return _task_out(task)


@router.get("/connection-revisions/{revision_id}/device-access")
def list_device_access(
    revision_id: str,
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    revision, plan, project = _revision_and_project(db, revision_id)
    records = _ensure_device_records(db, revision, project.id)
    db.commit()
    return {"records": [_device_out(r) for r in records], "summary": _login_summary(records)}


@router.put("/connection-revisions/{revision_id}/device-access")
def update_device_access(
    revision_id: str,
    payload: DeviceAccessBulk,
    request: Request,
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    revision, plan, project = _revision_and_project(db, revision_id)
    document = document_of(revision)
    device_ids = {device.id for device in document.devices}
    records = {r.device_id: r for r in _ensure_device_records(db, revision, project.id)}
    for entry in payload.entries:
        if entry.device_id not in device_ids:
            raise HTTPException(status_code=422, detail=f"Unknown device_id in revision: {entry.device_id}")
        record = records[entry.device_id]
        for field in ("sn", "rack_code", "unit_no", "mgmt_ip", "oob_ip", "login_protocol", "port", "username", "auth_method", "credential_ref"):
            value = getattr(entry, field)
            if value is not None:
                setattr(record, field, value)
        record.updated_at = utc_now()
    write_audit(db, actor_id=current.user.id, action="device.access.update", entity_type="connection_revision", entity_id=revision.id, detail={"project_id": project.id, "count": len(payload.entries)}, request=request)
    db.commit()
    updated = db.query(DeviceLoginRecord).filter(DeviceLoginRecord.revision_id == revision.id).order_by(DeviceLoginRecord.rack_code, DeviceLoginRecord.device_id).all()
    return {"records": [_device_out(r) for r in updated], "summary": _login_summary(updated)}


@router.get("/connection-revisions/{revision_id}/login-checks")
def get_login_checks(
    revision_id: str,
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    revision, plan, project = _revision_and_project(db, revision_id)
    records = db.query(DeviceLoginRecord).filter(DeviceLoginRecord.revision_id == revision_id).order_by(DeviceLoginRecord.rack_code, DeviceLoginRecord.device_id).all()
    return {"records": [_device_out(r) for r in records], "summary": _login_summary(records)}


@router.get("/ops/device-login-checks/targets")
def device_login_targets(
    revision_id: str = Query(...),
    _token: None = Depends(_require_ingest_token),
    db: Session = Depends(get_db),
):
    revision, plan, project = _revision_and_project(db, revision_id)
    records = _ensure_device_records(db, revision, project.id)
    db.commit()
    return {"revision_id": revision.id, "project_id": project.id, "targets": [_device_out(r) for r in records]}


@router.post("/ops/device-login-checks/ingest")
def ingest_login_checks(
    payload: LoginCheckIngest,
    request: Request,
    _token: None = Depends(_require_ingest_token),
    db: Session = Depends(get_db),
):
    now = utc_now()
    updated = []
    for result in payload.results:
        record = None
        if result.record_id:
            record = db.get(DeviceLoginRecord, result.record_id)
        elif result.revision_id and result.device_id:
            record = db.query(DeviceLoginRecord).filter(
                DeviceLoginRecord.revision_id == result.revision_id,
                DeviceLoginRecord.device_id == result.device_id,
            ).one_or_none()
        if record is None:
            raise HTTPException(status_code=404, detail="Device login record not found")
        record.connectivity_status = "pass" if result.connectivity_ok else "fail"
        record.auth_status = "pass" if result.auth_ok else "fail"
        record.collect_status = "pass" if result.collect_ok else "fail"
        record.last_checked_at = result.checked_at or now
        record.last_error = result.error or ""
        record.updated_at = now
        updated.append(record)
    write_audit(db, action="device.login_check.ingest", entity_type="device_login_record", detail={"updated": len(updated)}, request=request)
    db.commit()
    return {"updated": len(updated), "records": [_device_out(r) for r in updated]}


@router.post("/connection-revisions/{revision_id}/enter-operations")
def enter_operations(
    revision_id: str,
    request: Request,
    payload: Optional[VersionLock] = Body(default=None),
    current: CurrentSession = Depends(require_roles("admin")),
    db: Session = Depends(get_db),
):
    revision, plan, project = _revision_and_project(db, revision_id)
    errors: list[str] = []
    if revision.status != "published":
        errors.append("修订尚未发布")
    if revision.endtable_confirmed_at is None:
        errors.append("端接表尚未独立确认")
    if payload is not None and payload.resolved_lock_version != revision.lock_version:
        raise stale_error()
    tasks = db.query(DeploymentTask).filter(DeploymentTask.revision_id == revision.id).all()
    if not tasks:
        errors.append("尚未生成部署实施任务清单")
    else:
        incomplete = [t.task_key for t in tasks if t.status != "verified"]
        if incomplete:
            errors.append(f"部署实施未全部完成（{len(incomplete)} 项未验证）")
    document = document_of(revision)
    records = db.query(DeviceLoginRecord).filter(DeviceLoginRecord.revision_id == revision.id).all()
    by_device = {r.device_id: r for r in records}
    missing_devices = [d.id for d in document.devices if d.id not in by_device]
    if missing_devices:
        errors.append(f"缺少设备登录记录（{len(missing_devices)} 台）")
    bad_login = []
    for device in document.devices:
        record = by_device.get(device.id)
        if record is None: continue
        missing_fields = [field for field in REQUIRED_DEVICE_FIELDS if not getattr(record, field)]
        if missing_fields:
            bad_login.append(f"{device.id}: 缺少 {', '.join(missing_fields)}")
        elif record.connectivity_status != "pass" or record.auth_status != "pass" or record.collect_status != "pass":
            bad_login.append(f"{device.id}: 登录检查未通过")
    if bad_login:
        errors.append(f"设备登录/SN 未就绪（{len(bad_login)} 台）：" + "；".join(bad_login[:5]))
    if errors:
        raise HTTPException(status_code=422, detail={"message": "项目尚未满足进入运维条件", "errors": errors})
    project.stage = "operations"
    revision.operations_entered_by_id = current.user.id
    revision.operations_entered_at = utc_now()
    version_ids = {task.project_version_id for task in tasks if task.project_version_id}
    versions = db.query(ProjectVersion).filter(ProjectVersion.id.in_(version_ids)).all() if version_ids else []
    for version in versions:
        version.stage = "operations"
    write_audit(db, actor_id=current.user.id, action="project.enter_operations", entity_type="project", entity_id=project.id, detail={"revision_id": revision.id, "version_ids": sorted(version_ids)}, request=request)
    db.commit()
    return {"entered": True, "project_id": project.id, "project_stage": project.stage, "revision_id": revision.id, "operations_entered_at": revision.operations_entered_at}


DEPLOYMENT_XLSX_HEADERS = ["task_id", "task_type", "task_key", "task_name", "rack_code", "status", "assignee", "notes", "photos"]
DEPLOYMENT_XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@router.get("/connection-revisions/{revision_id}/deployment-tasks/export.xlsx")
def export_deployment_tasks(
    revision_id: str,
    request: Request,
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    revision, plan, project = _revision_and_project(db, revision_id)
    tasks = db.query(DeploymentTask).filter(DeploymentTask.revision_id == revision.id).order_by(DeploymentTask.sort_order, DeploymentTask.id).all()
    workbook = Workbook(); sheet = workbook.active; sheet.title = "DeploymentTasks"
    sheet.append(DEPLOYMENT_XLSX_HEADERS)
    status_labels = {"pending": "待部署", "arrived": "到场", "installed": "安装", "wired": "接线", "powered": "加电", "verified": "验证完成", "issue": "问题", "failed": "失败"}
    for task in tasks:
        sheet.append([task.id, task.task_type, task.task_key, task.task_name, task.rack_code, status_labels.get(task.status, task.status), task.assignee, task.notes, ";".join(task.photos_json or [])])
    output = BytesIO(); workbook.save(output)
    write_audit(db, actor_id=current.user.id, action="deployment.tasks.export", entity_type="connection_revision", entity_id=revision.id, detail={"count": len(tasks)}, request=request)
    db.commit()
    return Response(content=output.getvalue(), media_type=DEPLOYMENT_XLSX_MIME, headers={"Content-Disposition": f'attachment; filename="deployment-tasks-{revision.id}.xlsx"'})


@router.post("/connection-revisions/{revision_id}/deployment-tasks/import.xlsx")
async def import_deployment_tasks(
    revision_id: str,
    request: Request,
    file: UploadFile = File(...),
    dry_run: bool = Query(default=True),
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    revision, plan, project = _revision_and_project(db, revision_id)
    content = await file.read()
    try:
        workbook = load_workbook(BytesIO(content), data_only=True)
    except Exception as error:
        raise HTTPException(status_code=422, detail={"message": "无法读取部署实施 Excel", "errors": [str(error)]}) from error
    sheet = workbook.active
    rows = list(sheet.iter_rows(values_only=True))
    if not rows:
        raise HTTPException(status_code=422, detail={"message": "部署实施 Excel 为空", "errors": ["missing headers"]})
    headers = [str(cell or "").strip() for cell in rows[0]]
    if not {"task_id", "status"}.issubset(set(headers)):
        raise HTTPException(status_code=422, detail={"message": "部署实施 Excel 缺少必要列 task_id / status", "errors": ["missing headers"]})
    index = {name: i for i, name in enumerate(headers)}
    label_to_status = {"待部署": "pending", "到场": "arrived", "安装": "installed", "接线": "wired", "加电": "powered", "验证完成": "verified", "验证": "verified", "问题": "issue", "失败": "failed"}
    tasks = {t.id: t for t in db.query(DeploymentTask).filter(DeploymentTask.revision_id == revision.id).all()}
    errors: list[str] = []
    updates: list[tuple[DeploymentTask, dict]] = []
    for row_number, row in enumerate(rows[1:], start=2):
        if not any(cell not in (None, "") for cell in row):
            continue
        def cell(name: str):
            i = index.get(name)
            return row[i] if i is not None and i < len(row) else None
        task_id = str(cell("task_id") or "").strip()
        task = tasks.get(task_id)
        if task is None:
            errors.append(f"第 {row_number} 行 task_id 不存在：{task_id or '空'}")
            continue
        raw_status = str(cell("status") or "").strip()
        status = raw_status if raw_status in TASK_STATUSES else label_to_status.get(raw_status)
        if status is None:
            errors.append(f"第 {row_number} 行状态无效：{raw_status or '空'}")
            continue
        values = {"status": status}
        if "assignee" in index: values["assignee"] = str(cell("assignee") or "").strip()
        if "notes" in index: values["notes"] = str(cell("notes") or "").strip()
        if "photos" in index: values["photos"] = [item.strip() for item in str(cell("photos") or "").split(";") if item.strip()]
        updates.append((task, values))
    if errors:
        raise HTTPException(status_code=422, detail={"message": "部署实施 Excel 校验失败", "errors": errors[:50]})
    if not dry_run:
        for task, values in updates:
            task.status = values["status"]
            if "assignee" in values: task.assignee = values["assignee"]
            if "notes" in values: task.notes = values["notes"]
            if "photos" in values: task.photos_json = values["photos"]
            task.updated_at = utc_now()
        write_audit(db, actor_id=current.user.id, action="deployment.tasks.import", entity_type="connection_revision", entity_id=revision.id, detail={"updated": len(updates)}, request=request)
        db.commit()
    return {"applied": not dry_run, "dry_run": dry_run, "updated": len(updates), "errors": []}
