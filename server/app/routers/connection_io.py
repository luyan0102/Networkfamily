from __future__ import annotations

from pathlib import Path
from typing import Optional
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from openpyxl.utils.exceptions import InvalidFileException
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.config import settings
from app.database import get_db
from app.connection_models import ConnectionRevision
from app.security import CurrentSession, require_permission
from app.services.connection_contract import (
    DocumentValidationError,
    ImplementationUpdate,
    JsonMap,
    ValidationIssue,
    json_model,
)
from app.services.connection_excel import ParsedConnectionWorkbook, XLSX_MIME, build_template_workbook, build_workbook, parse_workbook
from app.services.connection_rules import compare_documents
from app.services.connection_typed_excel import ConnectionKind, WorkbookFormat
from app.services.connection_workflow import (
    apply_implementation,
    document_of,
    implementation_of,
    implementation_out,
    sync_implementation_to_tasks,
    require_revision,
    revision_out,
    scoped_revision,
    stale_error,
    validation_error,
)

router = APIRouter(tags=["connections"])


def issue_error(status_code: int, code: str, path: str, message: str) -> HTTPException:
    issue = ValidationIssue(code=code, path=path, message=message)
    payload = {**issue.model_dump(), "field": issue.path}
    return HTTPException(status_code=status_code, detail={"message": message, "errors": [payload]})


def resolve_import_lock(
    request: Request, expected: Optional[int], legacy: Optional[int]
) -> Optional[int]:
    def query_value(name: str) -> Optional[int]:
        raw = request.query_params.get(name)
        if raw is None or raw == "":
            return None
        try:
            value = int(raw)
        except ValueError as error:
            raise issue_error(422, "lock_format", name, f"{name} must be an integer") from error
        if value < 0 or value > 1000000000:
            raise issue_error(422, "lock_format", name, f"{name} is out of range")
        return value

    values = [
        value for value in (
            expected, query_value("expected_lock_version"), legacy, query_value("lock_version"),
        ) if value is not None
    ]
    if len(set(values)) > 1:
        raise issue_error(422, "lock_conflict", "expected_lock_version", "expected_lock_version and lock_version conflict")
    return values[0] if values else None


async def workbook_content(file: UploadFile) -> bytes:
    if Path(file.filename or "").suffix.lower() != ".xlsx":
        raise issue_error(400, "file_type", "file", "Only .xlsx files are supported")
    content = bytearray()
    try:
        while chunk := await file.read(1024 * 1024):
            content.extend(chunk)
            if len(content) > settings.MAX_UPLOAD_MB * 1024 * 1024:
                raise issue_error(413, "file_size", "file", "File exceeds maximum upload size")
    finally:
        await file.close()
    if not content:
        raise issue_error(400, "file_empty", "file", "Empty files are not allowed")
    return bytes(content)


def parsed_workbook(content: bytes) -> ParsedConnectionWorkbook:
    try:
        return parse_workbook(content)
    except DocumentValidationError as error:
        raise validation_error(error) from error
    except (ValueError, InvalidFileException, BadZipFile, OSError, EOFError, KeyError, ParseError) as error:
        raise issue_error(400, "invalid_workbook", "file", "Invalid connection workbook") from error


def workbook_response(content: bytes, revision_id: str) -> Response:
    return Response(
        content=content,
        media_type=XLSX_MIME,
        headers={"Content-Disposition": f'attachment; filename="connections-{revision_id}.xlsx"'},
    )


def import_preview(revision: ConnectionRevision, parsed: ParsedConnectionWorkbook) -> JsonMap:
    result: JsonMap = {
        "applied": False,
        "document": parsed.document.model_dump(mode="json"),
        "dry_run": True,
        "lock_version": revision.lock_version,
        "implementation_lock_version": revision.implementation_lock_version,
        "revision": revision_out(revision),
        "errors": [],
    }
    if parsed.reference is not None:
        result["review"] = compare_documents(parsed.reference, parsed.document)
    return result


@router.get("/connection-plans/template.xlsx")
def download_connection_template(format: WorkbookFormat = "legacy", current: CurrentSession = Depends(require_permission("delivery:access"))):
    content = build_template_workbook(format=format)
    return Response(content=content, media_type=XLSX_MIME, headers={"Content-Disposition": 'attachment; filename="connection-template.xlsx"'})


@router.get("/connection-revisions/{revision_id}/export.xlsx")
def export_connections(
    revision_id: str,
    reference_revision_id: Optional[str] = None,
    include_reference: bool = False,
    include_implementation: bool = False,
    format: WorkbookFormat = "legacy",
    active_kind: Optional[ConnectionKind] = None,
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    if format != "typed" and active_kind is not None:
        raise issue_error(422, "invalid_active_kind", "active_kind", "active_kind requires format=typed")
    revision = require_revision(db, revision_id)
    reference = None
    if reference_revision_id is not None:
        reference = document_of(scoped_revision(db, revision.plan_id, reference_revision_id))
    elif include_reference:
        reference = document_of(revision)
    implementation = implementation_of(revision) if include_implementation else None
    return workbook_response(build_workbook(document_of(revision), reference, implementation, format=format, active_kind=active_kind), revision_id)


@router.post("/connection-revisions/{revision_id}/import.xlsx")
async def import_connections(
    revision_id: str,
    request: Request,
    file: UploadFile = File(...),
    dry_run: bool = False,
    expected_lock_version: Optional[int] = Form(default=None, ge=0, le=1000000000),
    lock_version: Optional[int] = Form(default=None, ge=0, le=1000000000),
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    revision = require_revision(db, revision_id, for_update=not dry_run)
    resolved_lock = resolve_import_lock(request, expected_lock_version, lock_version)
    if resolved_lock is not None and resolved_lock != revision.lock_version:
        raise stale_error()
    parsed = parsed_workbook(await workbook_content(file))
    if dry_run:
        return import_preview(revision, parsed)
    updated = db.query(ConnectionRevision).filter(
        ConnectionRevision.id == revision.id,
        ConnectionRevision.status == "draft",
        ConnectionRevision.lock_version == revision.lock_version,
    ).update({
        ConnectionRevision.document_json: json_model(parsed.document),
        ConnectionRevision.lock_version: revision.lock_version + 1,
    }, synchronize_session=False)
    if updated != 1:
        db.rollback()
        raise stale_error()
    write_audit(db, actor_id=current.user.id, action="connection.revision.import", entity_type="connection_revision", entity_id=revision.id, detail={"plan_id": revision.plan_id}, request=request)
    db.commit()
    db.refresh(revision)
    return {
        "applied": True, "dry_run": False, "revision": revision_out(revision),
        "document": document_of(revision).model_dump(mode="json"), "errors": [],
    }


@router.get("/connection-revisions/{revision_id}/implementation")
def get_implementation(
    revision_id: str,
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    return implementation_out(require_revision(db, revision_id))


@router.put("/connection-revisions/{revision_id}/implementation")
def put_implementation(
    revision_id: str,
    payload: ImplementationUpdate,
    request: Request,
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    revision = require_revision(db, revision_id, for_update=True)
    if revision.status != "published":
        raise issue_error(409, "state", "status", "Implementation requires a published revision")
    if payload.resolved_lock_version != revision.implementation_lock_version:
        raise stale_error()
    try:
        updated = apply_implementation(db, revision, payload.document)
    except DocumentValidationError as error:
        raise validation_error(error) from error
    if not updated:
        db.rollback()
        raise stale_error()
    db.refresh(revision)
    sync_implementation_to_tasks(db, revision)
    write_audit(db, actor_id=current.user.id, action="connection.implementation.update", entity_type="connection_revision", entity_id=revision.id, detail={"plan_id": revision.plan_id}, request=request)
    db.commit()
    db.refresh(revision)
    return implementation_out(revision)


@router.get("/connection-revisions/{revision_id}/implementation/export.xlsx")
def export_implementation(
    revision_id: str,
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    revision = require_revision(db, revision_id)
    content = build_workbook(document_of(revision), implementation=implementation_of(revision))
    return workbook_response(content, revision_id)


@router.post("/connection-revisions/{revision_id}/implementation/import.xlsx")
async def import_implementation(
    revision_id: str,
    request: Request,
    file: UploadFile = File(...),
    dry_run: bool = False,
    expected_lock_version: Optional[int] = Form(default=None, ge=0, le=1000000000),
    lock_version: Optional[int] = Form(default=None, ge=0, le=1000000000),
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    revision = require_revision(db, revision_id, for_update=not dry_run)
    if revision.status != "published":
        raise issue_error(409, "state", "status", "Implementation requires a published revision")
    resolved_lock = resolve_import_lock(request, expected_lock_version, lock_version)
    if resolved_lock is not None and resolved_lock != revision.implementation_lock_version:
        raise stale_error()
    parsed = parsed_workbook(await workbook_content(file))
    if parsed.implementation is None:
        raise validation_error(DocumentValidationError([ValidationIssue(
            code="missing_sheet", path="Implementation", message="Implementation sheet is required", sheet="Implementation",
        )]))
    if dry_run:
        return {
            "applied": False, **implementation_out(revision), "dry_run": True,
            "document": parsed.implementation.model_dump(mode="json"), "errors": [],
        }
    if not apply_implementation(db, revision, parsed.implementation):
        db.rollback()
        raise stale_error()
    db.refresh(revision)
    sync_implementation_to_tasks(db, revision)
    write_audit(db, actor_id=current.user.id, action="connection.implementation.import", entity_type="connection_revision", entity_id=revision.id, detail={"plan_id": revision.plan_id}, request=request)
    db.commit()
    db.refresh(revision)
    return {"applied": True, "dry_run": False, **implementation_out(revision), "errors": []}
