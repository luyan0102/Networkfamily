from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Project, StoredFile
from app.schemas import FileOut
from app.security import CurrentSession, require_any_permission, require_permission
from app.services.file_store import ProjectUpload, store_project_upload

project_files_router = APIRouter(prefix="/projects", tags=["files"])
files_router = APIRouter(prefix="/files", tags=["files"])


def get_project_or_404(db: Session, project_id: str) -> Project:
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


@project_files_router.post("/{project_id}/files", status_code=201)
async def upload_file(
    project_id: str,
    request: Request,
    file: UploadFile = File(...),
    kind: str = Form(default="attachment"),
    current: CurrentSession = Depends(require_permission("design:access")),
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    stored_file = await store_project_upload(ProjectUpload(
        db=db, project_id=project_id, actor_id=current.user.id, request=request,
        file=file, kind=kind,
    ))
    return FileOut.model_validate(stored_file)


@project_files_router.get("/{project_id}/files")
def list_files(
    project_id: str,
    current: CurrentSession = Depends(require_any_permission("design:access", "delivery:access")),
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    files = (
        db.query(StoredFile)
        .filter(StoredFile.project_id == project_id)
        .order_by(StoredFile.created_at.desc(), StoredFile.id)
        .all()
    )
    return {"items": [FileOut.model_validate(item) for item in files]}


@files_router.get("/{file_id}/download")
def download_file(
    file_id: str,
    current: CurrentSession = Depends(require_any_permission("design:access", "delivery:access")),
    db: Session = Depends(get_db),
):
    stored_file = db.get(StoredFile, file_id)
    if stored_file is None:
        raise HTTPException(status_code=404, detail="File not found")
    path = Path(stored_file.storage_path)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Stored file is missing")
    return FileResponse(path, media_type=stored_file.mime, filename=stored_file.filename)
