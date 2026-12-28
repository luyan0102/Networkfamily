from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.connection_models import ConnectionPlan, ConnectionRevision
from app.database import get_db
from app.models import Project, utc_now
from app.security import CurrentSession, require_permission
from app.services.connection_contract import (
    ConnectionPlanCreate,
    ConnectionPlanPatch,
    DocumentValidationError,
    RevisionCreate,
    RevisionPatch,
    ReviewRequest,
    VersionLock,
    json_model,
)
from app.services.connection_rules import compare_documents, validate_document
from app.services.connection_workflow import (
    document_of,
    plan_out,
    require_plan,
    require_revision,
    revision_out,
    scoped_revision,
    stale_error,
    validate_revision_references,
    validation_error,
    validation_issue,
)

router = APIRouter(tags=["connections"])


@router.get("/projects/{project_id}/connection-plans")
def list_connection_plans(
    project_id: str,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    if db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Project not found")
    query = db.query(ConnectionPlan).filter(ConnectionPlan.project_id == project_id)
    plans = query.order_by(ConnectionPlan.created_at, ConnectionPlan.id).offset(offset).limit(limit).all()
    return {"items": [plan_out(db, plan) for plan in plans], "total": query.count(), "limit": limit, "offset": offset}


@router.post("/projects/{project_id}/connection-plans", status_code=201)
def create_connection_plan(
    project_id: str,
    payload: ConnectionPlanCreate,
    request: Request,
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    if db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Project not found")
    plan = ConnectionPlan(project_id=project_id, name=payload.name, description=payload.description, created_by_id=current.user.id)
    db.add(plan)
    db.flush()
    write_audit(db, actor_id=current.user.id, action="connection.plan.create", entity_type="connection_plan", entity_id=plan.id, detail={"project_id": project_id}, request=request)
    db.commit()
    db.refresh(plan)
    return plan_out(db, plan)


@router.get("/connection-plans/{plan_id}")
def get_connection_plan(plan_id: str, current: CurrentSession = Depends(require_permission("delivery:access")), db: Session = Depends(get_db)):
    return plan_out(db, require_plan(db, plan_id), details=True)


@router.patch("/connection-plans/{plan_id}")
def patch_connection_plan(
    plan_id: str,
    payload: ConnectionPlanPatch,
    request: Request,
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    plan = db.query(ConnectionPlan).filter(ConnectionPlan.id == plan_id).with_for_update().one_or_none()
    if plan is None:
        raise HTTPException(status_code=404, detail="Connection plan not found")
    lock_version = payload.resolved_lock_version
    values = payload.model_dump(exclude_unset=True, exclude_none=True)
    values.pop("expected_lock_version", None)
    values.pop("lock_version", None)
    if "name" in payload.model_fields_set and payload.name is None:
        raise validation_issue("required", "name", "name cannot be null")
    if "description" in payload.model_fields_set and payload.description is None:
        raise validation_issue("required", "description", "description cannot be null")
    updated = db.query(ConnectionPlan).filter(
        ConnectionPlan.id == plan.id, ConnectionPlan.lock_version == lock_version,
    ).update({**values, ConnectionPlan.lock_version: lock_version + 1, ConnectionPlan.updated_at: utc_now()}, synchronize_session=False)
    if updated != 1:
        db.rollback()
        raise stale_error()
    write_audit(db, actor_id=current.user.id, action="connection.plan.update", entity_type="connection_plan", entity_id=plan.id, detail={"fields": sorted(values)}, request=request)
    db.commit()
    db.refresh(plan)
    return plan_out(db, plan, details=True)


@router.post("/connection-plans/{plan_id}/revisions", status_code=201)
def create_revision(
    plan_id: str,
    payload: RevisionCreate,
    request: Request,
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    plan = db.query(ConnectionPlan).filter(ConnectionPlan.id == plan_id).with_for_update().one_or_none()
    if plan is None:
        raise HTTPException(status_code=404, detail="Connection plan not found")
    source_id = payload.resolved_source_revision_id
    source = scoped_revision(db, plan_id, source_id) if source_id else None
    latest = db.query(ConnectionRevision).filter(ConnectionRevision.plan_id == plan_id).order_by(ConnectionRevision.revision_no.desc()).first()
    document = payload.resolved_document
    if document is None and source is not None:
        document = document_of(source)
    if document is None:
        raise validation_issue("required", "document", "document, document_json, parent_revision_id, or source_revision_id is required")
    try:
        validate_document(document)
    except DocumentValidationError as error:
        raise validation_error(error) from error
    fields = payload.model_fields_set
    reference_bom_id = payload.reference_bom_id if "reference_bom_id" in fields else (source.reference_bom_id if source else None)
    reference_placement_id = payload.reference_placement_id if "reference_placement_id" in fields else (source.reference_placement_id if source else None)
    reference_asset_file_id = payload.reference_asset_file_id if "reference_asset_file_id" in fields else (source.reference_asset_file_id if source else None)
    try:
        validate_revision_references(
            db, plan.project_id, reference_bom_id, reference_placement_id, asset_file_id=reference_asset_file_id
        )
    except DocumentValidationError as error:
        raise validation_error(error) from error
    revision = ConnectionRevision(
        plan_id=plan.id,
        revision_no=(latest.revision_no + 1) if latest else 1,
        parent_id=source.id if source else latest.id if latest else None,
        document_json=json_model(document),
        notes=payload.notes,
        reference_bom_id=reference_bom_id,
        reference_placement_id=reference_placement_id,
        reference_asset_file_id=reference_asset_file_id,
        created_by_id=current.user.id,
    )
    try:
        db.add(revision)
        db.flush()
        write_audit(db, actor_id=current.user.id, action="connection.revision.clone" if source else "connection.revision.create", entity_type="connection_revision", entity_id=revision.id, detail={"plan_id": plan.id, "parent_id": revision.parent_id}, request=request)
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="Concurrent revision conflict") from error
    db.refresh(revision)
    return revision_out(revision)


@router.get("/connection-revisions/{revision_id}")
def get_revision(revision_id: str, current: CurrentSession = Depends(require_permission("delivery:access")), db: Session = Depends(get_db)):
    return revision_out(require_revision(db, revision_id))


@router.patch("/connection-revisions/{revision_id}")
def patch_revision(
    revision_id: str,
    payload: RevisionPatch,
    request: Request,
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    revision = require_revision(db, revision_id, for_update=True)
    if "document" in payload.model_fields_set and payload.document is None:
        raise validation_issue("required", "document", "document cannot be null")
    if payload.document is not None:
        try:
            validate_document(payload.document)
        except DocumentValidationError as error:
            raise validation_error(error) from error
    if "notes" in payload.model_fields_set and payload.notes is None:
        raise validation_issue("required", "notes", "notes cannot be null")
    fields = payload.model_fields_set
    if "reference_asset_file_id" in fields and payload.reference_asset_file_id is not None:
        plan = require_plan(db, revision.plan_id)
        try:
            validate_revision_references(
                db, plan.project_id, None, None, asset_file_id=payload.reference_asset_file_id
            )
        except DocumentValidationError as error:
            raise validation_error(error) from error
    lock_version = payload.resolved_lock_version
    values = {ConnectionRevision.lock_version: lock_version + 1}
    if payload.document is not None:
        values[ConnectionRevision.document_json] = json_model(payload.document)
    if payload.notes is not None:
        values[ConnectionRevision.notes] = payload.notes
    if "reference_asset_file_id" in fields:
        values[ConnectionRevision.reference_asset_file_id] = payload.reference_asset_file_id
    updated = db.query(ConnectionRevision).filter(
        ConnectionRevision.id == revision.id,
        ConnectionRevision.status == "draft",
        ConnectionRevision.lock_version == lock_version,
    ).update(values, synchronize_session=False)
    if updated != 1:
        db.rollback()
        raise stale_error()
    changed_fields = sorted(payload.model_fields_set - {"expected_lock_version", "lock_version"})
    write_audit(db, actor_id=current.user.id, action="connection.revision.update", entity_type="connection_revision", entity_id=revision.id, detail={"fields": changed_fields}, request=request)
    db.commit()
    db.refresh(revision)
    return revision_out(revision)


@router.post("/connection-revisions/{revision_id}/publish")
def publish_revision(
    revision_id: str,
    payload: VersionLock,
    request: Request,
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    revision = require_revision(db, revision_id, for_update=True)
    document = document_of(revision)
    if not document.links:
        raise HTTPException(status_code=422, detail={
            "message": "Cannot publish an empty connection document",
            "errors": [{"code": "empty_document", "path": "links", "message": "At least one valid connection is required", "sheet": "Connections", "row": None}],
        })
    try:
        validate_document(document)
    except DocumentValidationError as error:
        raise validation_error(error) from error
    lock_version = payload.resolved_lock_version
    values = {
        ConnectionRevision.status: "published",
        ConnectionRevision.lock_version: lock_version + 1,
        ConnectionRevision.published_at: utc_now(),
        ConnectionRevision.published_by_id: current.user.id,
    }
    updated = db.query(ConnectionRevision).filter(
        ConnectionRevision.id == revision.id,
        ConnectionRevision.status == "draft",
        ConnectionRevision.lock_version == lock_version,
    ).update(values, synchronize_session=False)
    if updated != 1:
        db.rollback()
        raise stale_error()
    write_audit(db, actor_id=current.user.id, action="connection.revision.publish", entity_type="connection_revision", entity_id=revision.id, detail={"plan_id": revision.plan_id}, request=request)
    db.commit()
    db.refresh(revision)
    return revision_out(revision)


@router.post("/connection-revisions/{revision_id}/review")
def review_revision(
    revision_id: str,
    payload: ReviewRequest,
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    revision = require_revision(db, revision_id)
    plan = require_plan(db, revision.plan_id)
    reference = payload.resolved_reference_document
    if payload.reference_revision_id is not None:
        reference = document_of(scoped_revision(db, revision.plan_id, payload.reference_revision_id))
    if reference is None:
        raise validation_issue("required", "reference_json", "reference is required")
    try:
        validate_document(reference)
        validate_revision_references(db, plan.project_id, payload.reference_bom_id, payload.reference_placement_id)
    except DocumentValidationError as error:
        raise validation_error(error) from error
    result = {
        "reference_revision_id": payload.reference_revision_id,
        "reference_bom_id": payload.reference_bom_id,
        "reference_placement_id": payload.reference_placement_id,
        "reference_json": reference.model_dump(mode="json"),
    }
    result.update(compare_documents(reference, document_of(revision)))
    return result
