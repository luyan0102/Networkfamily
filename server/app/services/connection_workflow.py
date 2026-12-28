from __future__ import annotations

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.connection_models import ConnectionPlan, ConnectionRevision
from app.models import BomVersion, PlacementPlan, PlacementVersion, StoredFile, utc_now
from app.services.connection_contract import (
    ConnectionDocument,
    DocumentValidationError,
    ImplementationDocument,
    JsonMap,
    ValidationIssue,
)
from app.services.connection_rules import validate_implementation


def validation_error(error: DocumentValidationError) -> HTTPException:
    errors = [{**item.model_dump(), "field": item.path} for item in error.issues]
    return HTTPException(
        status_code=422,
        detail={"message": "Connection document validation failed", "errors": errors},
    )


def validation_issue(code: str, path: str, message: str) -> HTTPException:
    return validation_error(DocumentValidationError([ValidationIssue(code=code, path=path, message=message)]))


def stale_error() -> HTTPException:
    message = "Stale expected_lock_version or immutable revision"
    issue = ValidationIssue(code="stale_lock", path="expected_lock_version", message=message)
    payload = {**issue.model_dump(), "field": issue.path}
    return HTTPException(status_code=409, detail={"message": message, "errors": [payload]})


def document_of(revision: ConnectionRevision) -> ConnectionDocument:
    return ConnectionDocument.model_validate(revision.document_json)


def implementation_of(revision: ConnectionRevision) -> ImplementationDocument:
    return ImplementationDocument.model_validate(revision.implementation_json)


def require_plan(db: Session, plan_id: str) -> ConnectionPlan:
    plan = db.get(ConnectionPlan, plan_id)
    if plan is None:
        raise HTTPException(status_code=404, detail="Connection plan not found")
    return plan


def require_revision(db: Session, revision_id: str, *, for_update: bool = False) -> ConnectionRevision:
    query = db.query(ConnectionRevision).filter(ConnectionRevision.id == revision_id)
    if for_update:
        query = query.with_for_update()
    revision = query.one_or_none()
    if revision is None:
        raise HTTPException(status_code=404, detail="Connection revision not found")
    return revision


def revision_summary(revision: ConnectionRevision) -> JsonMap:
    return {
        "id": revision.id,
        "revision_no": revision.revision_no,
        "status": revision.status,
        "lock_version": revision.lock_version,
        "reference_bom_id": revision.reference_bom_id,
        "reference_placement_id": revision.reference_placement_id,
        "reference_asset_file_id": revision.reference_asset_file_id,
        "created_at": revision.created_at,
        "published_at": revision.published_at,
        "endtable_confirmed_at": revision.endtable_confirmed_at,
        "endtable_confirmed_by_id": revision.endtable_confirmed_by_id,
    }


def revision_out(revision: ConnectionRevision) -> JsonMap:
    return {
        **revision_summary(revision),
        "plan_id": revision.plan_id,
        "parent_id": revision.parent_id,
        "document": document_of(revision).model_dump(mode="json"),
        "notes": revision.notes,
        "implementation": implementation_of(revision).model_dump(mode="json"),
        "implementation_lock_version": revision.implementation_lock_version,
        "created_by_id": revision.created_by_id,
        "published_by_id": revision.published_by_id,
        "endtable_confirmation": revision.endtable_confirmed_document_json,
        "operations_entered_at": revision.operations_entered_at,
        "operations_entered_by_id": revision.operations_entered_by_id,
    }


# One canonical deployment-task state is the gate; legacy install_status is kept
# in sync for old implementation forms / workbooks.
IMPLEMENTATION_TO_TASK_STATUS = {
    "pending": "pending", "in_progress": "wired", "installed": "installed",
    "verified": "verified", "blocked": "issue",
}
TASK_TO_IMPLEMENTATION_STATUS = {
    "pending": "pending", "arrived": "pending", "installed": "installed", "wired": "in_progress",
    "powered": "in_progress", "verified": "verified", "issue": "blocked", "failed": "blocked",
}


def sync_implementation_to_tasks(db: Session, revision: ConnectionRevision) -> None:
    from app.connection_models import DeploymentTask
    implementation = implementation_of(revision)
    tasks = db.query(DeploymentTask).filter(
        DeploymentTask.revision_id == revision.id, DeploymentTask.task_type == "link"
    ).all()
    for task in tasks:
        record = implementation.links.get(task.task_key)
        if record is None or not record.install_status:
            continue
        mapped = IMPLEMENTATION_TO_TASK_STATUS.get(record.install_status)
        if mapped and task.status != mapped:
            task.status = mapped
            task.updated_at = utc_now()


def implementation_out(revision: ConnectionRevision) -> JsonMap:
    return {
        "revision_id": revision.id,
        "document": implementation_of(revision).model_dump(mode="json"),
        "lock_version": revision.implementation_lock_version,
        "implementation_lock_version": revision.implementation_lock_version,
        "revision": revision_summary(revision),
    }


def plan_out(db: Session, plan: ConnectionPlan, *, details: bool = False) -> JsonMap:
    query = db.query(ConnectionRevision).filter(ConnectionRevision.plan_id == plan.id)
    revisions = query.order_by(ConnectionRevision.revision_no.desc()).all()
    result = {
        "id": plan.id,
        "project_id": plan.project_id,
        "name": plan.name,
        "description": plan.description,
        "lock_version": plan.lock_version,
        "created_by_id": plan.created_by_id,
        "created_at": plan.created_at,
        "updated_at": plan.updated_at,
        "revision_count": len(revisions),
        "latest_revision": revision_summary(revisions[0]) if revisions else None,
    }
    if details:
        result["revisions"] = [revision_out(revision) for revision in revisions]
    return result


def scoped_revision(db: Session, plan_id: str, revision_id: str) -> ConnectionRevision:
    revision = require_revision(db, revision_id)
    if revision.plan_id != plan_id:
        raise HTTPException(status_code=404, detail="Connection revision not found")
    return revision


def validate_revision_references(
    db: Session,
    project_id: str,
    bom_id: str | None,
    placement_id: str | None,
    asset_file_id: str | None = None,
) -> None:
    issues: list[ValidationIssue] = []
    if bom_id is not None:
        bom = db.get(BomVersion, bom_id)
        if bom is None or bom.project_id != project_id:
            issues.append(ValidationIssue(
                code="reference", path="reference_bom_id",
                message="reference BOM version does not exist in this project",
            ))
    if placement_id is not None:
        version = db.get(PlacementVersion, placement_id)
        plan = db.get(PlacementPlan, version.plan_id) if version is not None else None
        if version is None or plan is None or plan.project_id != project_id:
            issues.append(ValidationIssue(
                code="reference", path="reference_placement_id",
                message="reference placement version does not exist in this project",
            ))
    if asset_file_id is not None:
        stored = db.get(StoredFile, asset_file_id)
        if stored is None or stored.project_id != project_id or stored.kind != "asset-ledger":
            issues.append(ValidationIssue(
                code="reference", path="reference_asset_file_id",
                message="reference asset file does not exist in this project",
            ))
    if issues:
        raise DocumentValidationError(issues)


def apply_implementation(
    db: Session, revision: ConnectionRevision, implementation: ImplementationDocument
) -> bool:
    validate_implementation(document_of(revision), implementation)
    values = {
        ConnectionRevision.implementation_json: implementation.model_dump(mode="json"),
        ConnectionRevision.implementation_lock_version: revision.implementation_lock_version + 1,
    }
    return db.query(ConnectionRevision).filter(
        ConnectionRevision.id == revision.id,
        ConnectionRevision.status == "published",
        ConnectionRevision.implementation_lock_version == revision.implementation_lock_version,
    ).update(values, synchronize_session=False) == 1
