from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.database import get_db
from app.models import Project
from app.schemas import ProjectCreate, ProjectOut, ProjectPatch
from app.security import CurrentSession, require_any_permission, require_permission

router = APIRouter(prefix="/projects", tags=["projects"])


@router.get("")
def list_projects(
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    current: CurrentSession = Depends(require_any_permission("design:access", "delivery:access")),
    db: Session = Depends(get_db),
):
    query = db.query(Project)
    total = query.count()
    projects = query.order_by(Project.created_at.desc(), Project.id).offset(offset).limit(limit).all()
    return {
        "items": [ProjectOut.model_validate(project) for project in projects],
        "total": total,
        "limit": limit,
        "offset": offset,
    }


@router.post("", status_code=201)
def create_project(
    payload: ProjectCreate,
    request: Request,
    current: CurrentSession = Depends(require_any_permission("design:access", "delivery:access")),
    db: Session = Depends(get_db),
):
    project = Project(**payload.model_dump(), created_by_id=current.user.id)
    db.add(project)
    try:
        db.flush()
        write_audit(
            db,
            actor_id=current.user.id,
            action="project.create",
            entity_type="project",
            entity_id=project.id,
            detail={"name": project.name, "code": project.code},
            request=request,
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Project code already exists")
    db.refresh(project)
    return ProjectOut.model_validate(project)


@router.get("/{project_id}")
def get_project(
    project_id: str,
    current: CurrentSession = Depends(require_any_permission("design:access", "delivery:access")),
    db: Session = Depends(get_db),
):
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    return ProjectOut.model_validate(project)


@router.patch("/{project_id}")
def update_project(
    project_id: str,
    payload: ProjectPatch,
    request: Request,
    current: CurrentSession = Depends(require_any_permission("design:access", "delivery:access")),
    db: Session = Depends(get_db),
):
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    values = payload.model_dump(exclude_unset=True)
    if "status" in values and "admin" not in current.user.roles:
        raise HTTPException(status_code=403, detail="Only admin can change project status")
    for field in ("name", "customer", "site", "description", "status"):
        if field in values and values[field] is None:
            raise HTTPException(status_code=422, detail=field + " cannot be null")
    for field, value in values.items():
        setattr(project, field, value)
    try:
        write_audit(
            db,
            actor_id=current.user.id,
            action="project.update",
            entity_type="project",
            entity_id=project.id,
            detail={"fields": sorted(values)},
            request=request,
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Project code already exists")
    db.refresh(project)
    return ProjectOut.model_validate(project)


@router.delete("/{project_id}")
def archive_project(
    project_id: str,
    request: Request,
    current: CurrentSession = Depends(require_permission("design:access")),
    db: Session = Depends(get_db),
):
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    project.status = "archived"
    write_audit(
        db,
        actor_id=current.user.id,
        action="project.archive",
        entity_type="project",
        entity_id=project.id,
        detail={"name": project.name},
        request=request,
    )
    db.commit()
    db.refresh(project)
    return ProjectOut.model_validate(project)
