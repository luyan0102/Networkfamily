from __future__ import annotations

from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models import Asset, PlacementPlan, PlacementVersion, StoredFile
from app.routers.files import get_project_or_404
from app.schemas import FileOut
from app.security import CurrentSession, require_permission
from app.services.asset_service import AssetImportFormatError
from app.services.connection_asset_source import (
    AssetDocumentIntegrityError,
    build_document_prefill,
    build_registry_prefill,
    read_asset_ledger,
)
from app.services.connection_prefill import ConnectionPrefill
from app.services.file_store import ProjectUpload, store_project_upload

router = APIRouter(tags=["connection-assets"])
_READERS = ("admin", "asset", "auditor")
_FILE_NOT_FOUND = "Asset ledger file not found"


def _check_placement_filter(db: Session, project_id: str, version_id: str) -> None:
    version = db.get(PlacementVersion, version_id)
    plan = db.get(PlacementPlan, version.plan_id) if version is not None else None
    if version is None or plan is None or plan.project_id != project_id:
        raise HTTPException(status_code=404, detail="Placement version not found in this project")


def _load_stored_document(db: Session, project_id: str, file_id: str) -> StoredFile:
    stored_file = db.get(StoredFile, file_id)
    if stored_file is None or stored_file.project_id != project_id or stored_file.kind != "asset-ledger":
        raise HTTPException(status_code=404, detail=_FILE_NOT_FOUND)
    return stored_file


def _read_document_bytes(stored_file: StoredFile) -> bytes:
    try:
        path = Path(stored_file.storage_path).resolve()
        path.relative_to(Path(settings.UPLOAD_DIR).resolve())
        return path.read_bytes()
    except (OSError, ValueError) as error:
        raise HTTPException(status_code=404, detail="Asset ledger file is unavailable") from error


def _document_prefill(project_id: str, stored_file: StoredFile) -> ConnectionPrefill:
    try:
        return build_document_prefill(project_id, stored_file, _read_document_bytes(stored_file))
    except AssetDocumentIntegrityError as error:
        raise HTTPException(status_code=409, detail="Stored asset document checksum mismatch") from error
    except AssetImportFormatError as error:
        raise HTTPException(status_code=400, detail="Invalid asset ledger workbook") from error


@router.get("/projects/{project_id}/connection-assets/prefill")
def get_registry_prefill(
    project_id: str,
    source_placement_version_id: Optional[str] = Query(default=None),  # noqa: PY39_UNION
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    filter_id = (source_placement_version_id or "").strip() or None
    if filter_id is not None:
        _check_placement_filter(db, project_id, filter_id)
    query = db.query(Asset).filter(Asset.project_id == project_id)
    if filter_id is not None:
        query = query.filter(Asset.source_placement_version_id == filter_id)
    assets = query.order_by(Asset.asset_no, Asset.id).all()
    prefill = build_registry_prefill(project_id, assets, filter_id)
    return prefill.model_dump(mode="json")


@router.get("/projects/{project_id}/connection-assets/prefill/file")
def get_document_prefill(
    project_id: str,
    asset_file_id: str = Query(...),
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    stored_file = _load_stored_document(db, project_id, asset_file_id)
    return _document_prefill(project_id, stored_file).model_dump(mode="json")


@router.post("/projects/{project_id}/connection-assets/prefill/upload", status_code=201)
async def upload_document_prefill(
    project_id: str,
    request: Request,
    file: UploadFile = File(...),
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)

    def validate_ledger(path: Path) -> None:
        try:
            read_asset_ledger(path.read_bytes())
        except AssetImportFormatError as error:
            raise HTTPException(status_code=400, detail="Invalid asset ledger workbook") from error

    stored_file = await store_project_upload(ProjectUpload(
        db=db, project_id=project_id, actor_id=current.user.id, request=request,
        file=file, kind="asset-ledger", validator=validate_ledger,
    ))
    prefill = _document_prefill(project_id, stored_file)
    return {
        "file": FileOut.model_validate(stored_file).model_dump(mode="json"),
        "prefill": prefill.model_dump(mode="json"),
    }
