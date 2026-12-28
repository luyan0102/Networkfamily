from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.database import get_db
from app.models import Project, ProjectVersion
from app.schemas import ProjectVersionCreate, ProjectVersionOut
from app.security import CurrentSession, require_any_permission, require_permission
from app.services.project_version_excel import build_asset_rack_workbook, validate_asset_rack_snapshot

router = APIRouter(tags=["project-versions"])
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _project(db: Session, project_id: str) -> Project:
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


def _version(db: Session, project_id: str, version_id: str) -> ProjectVersion:
    version = db.get(ProjectVersion, version_id)
    if version is None or version.project_id != project_id:
        raise HTTPException(status_code=404, detail="Project version not found")
    return version


def _summary(version: ProjectVersion, full: bool = False) -> dict:
    payload = {
        "id": version.id, "project_id": version.project_id, "version_no": version.version_no,
        "name": version.name, "notes": version.notes, "stage": version.stage,
        "source_bom_id": version.source_bom_id, "data_hall_id": version.data_hall_id,
        "created_by_id": version.created_by_id, "created_at": version.created_at,
        "summary_json": version.summary_json or {},
        "asset_counts": (version.asset_rack_json or {}).get("counts", {}),
    }
    if full:
        payload.update({
            "layout_json": version.layout_json or {},
            "asset_rack_json": version.asset_rack_json or {},
            "source_bom_json": version.source_bom_json or {},
        })
    return payload


@router.get("/projects/{project_id}/project-versions")
def list_project_versions(
    project_id: str,
    current: CurrentSession = Depends(require_any_permission("design:access", "delivery:access")),
    db: Session = Depends(get_db),
):
    _project(db, project_id)
    rows = db.query(ProjectVersion).filter(ProjectVersion.project_id == project_id).order_by(ProjectVersion.version_no.desc()).all()
    return {"items": [_summary(row) for row in rows], "total": len(rows)}


@router.post("/projects/{project_id}/project-versions", status_code=201)
def create_project_version(
    project_id: str,
    payload: ProjectVersionCreate,
    request: Request,
    current: CurrentSession = Depends(require_permission("design:access")),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).with_for_update().one_or_none()
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    if not isinstance(payload.layout_json, dict) or not isinstance(payload.layout_json.get("racks"), list):
        raise HTTPException(status_code=422, detail="layout_json.racks must be a list")
    try:
        asset_rack = validate_asset_rack_snapshot(payload.asset_rack_json)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    latest = db.query(ProjectVersion).filter(ProjectVersion.project_id == project_id).order_by(ProjectVersion.version_no.desc()).first()
    version_no = (latest.version_no + 1) if latest else 1
    summary = dict(payload.summary_json or {})
    summary.setdefault("rack_count", len(payload.layout_json.get("racks", [])))
    summary["asset_rack_counts"] = asset_rack.get("counts", {}) if asset_rack else {}
    version = ProjectVersion(
        project_id=project_id, version_no=version_no,
        name=payload.name or project.name, notes=payload.notes,
        stage=("planning" if project.stage == "operations" else (project.stage or "planning")),
        source_bom_id=payload.source_bom_id, data_hall_id=payload.data_hall_id,
        layout_json=payload.layout_json, asset_rack_json=asset_rack,
        source_bom_json=dict(payload.source_bom_json or {}),
        summary_json=summary, created_by_id=current.user.id,
    )
    db.add(version)
    if project.stage != "operations":
        project.stage = "planning"
    try:
        db.flush()
        write_audit(
            db, actor_id=current.user.id, action="project.version.create",
            entity_type="project_version", entity_id=version.id,
            detail={"project_id": project_id, "version_no": version_no, "rack_count": summary.get("rack_count", 0)},
            request=request,
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Concurrent project version conflict") from None
    db.refresh(version)
    return _summary(version, full=True)


@router.get("/projects/{project_id}/project-versions/{version_id}")
def get_project_version(
    project_id: str,
    version_id: str,
    current: CurrentSession = Depends(require_any_permission("design:access", "delivery:access")),
    db: Session = Depends(get_db),
):
    _project(db, project_id)
    return _summary(_version(db, project_id, version_id), full=True)


@router.get("/projects/{project_id}/project-versions/{version_id}/assets.xlsx")
def download_project_version_assets(
    project_id: str,
    version_id: str,
    current: CurrentSession = Depends(require_any_permission("design:access", "delivery:access")),
    db: Session = Depends(get_db),
):
    _project(db, project_id)
    version = _version(db, project_id, version_id)
    snapshot = validate_asset_rack_snapshot(version.asset_rack_json or {})
    if not snapshot:
        raise HTTPException(status_code=422, detail="This project version has no preliminary asset rack snapshot")
    content = build_asset_rack_workbook(snapshot)
    return Response(
        content=content, media_type=XLSX_MIME,
        headers={"Content-Disposition": f'attachment; filename="project-{project_id}-v{version.version_no}-assets.xlsx"'},
    )
