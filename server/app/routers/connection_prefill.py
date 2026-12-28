from __future__ import annotations

from typing import Iterable, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import PlacementPlan, PlacementVersion
from app.security import CurrentSession, require_permission
from app.services.connection_excel import XLSX_MIME, build_workbook
from app.services.connection_prefill import (
    ConnectionPrefill,
    PrefillSchemaError,
    PrefillSourceMeta,
    PrefillWarning,
    build_connection_prefill,
)
from app.services.connection_typed_excel import ConnectionKind

router = APIRouter(tags=["connections"])
PLACEMENT_NOT_FOUND = "Placement version not found in this project"


def _prefill_http_error(message: str, issues: Iterable[PrefillWarning]) -> HTTPException:
    return HTTPException(
        status_code=422,
        detail={
            "message": message,
            "errors": [
                {"code": issue.code, "path": issue.path, "message": issue.message}
                for issue in issues
            ],
        },
    )


def _load_placement_source(
    db: Session, project_id: str, placement_version_id: str
) -> tuple[PlacementVersion, PlacementPlan]:
    version = db.get(PlacementVersion, placement_version_id)
    plan = db.get(PlacementPlan, version.plan_id) if version is not None else None
    if version is None or plan is None or plan.project_id != project_id:
        raise HTTPException(status_code=404, detail=PLACEMENT_NOT_FOUND)
    return version, plan


def _load_connection_prefill(
    db: Session, project_id: str, reference_placement_id: Optional[str]
) -> ConnectionPrefill:
    placement_id = (reference_placement_id or "").strip()
    if not placement_id:
        raise _prefill_http_error(
            "reference_placement_id is required",
            [PrefillWarning(code="required", path="reference_placement_id", message="reference_placement_id is required")],
        )
    version, plan = _load_placement_source(db, project_id, placement_id)
    meta = PrefillSourceMeta(
        project_id=project_id,
        placement_plan_id=plan.id,
        placement_plan_name=plan.name,
        placement_version_id=version.id,
        version_no=version.version_no,
        status=version.status,
        lock_version=version.lock_version,
    )
    try:
        return build_connection_prefill(version.layout_json, meta)
    except PrefillSchemaError as error:
        raise _prefill_http_error("Invalid placement layout", error.issues) from error


@router.get("/projects/{project_id}/connection-prefill")
def get_connection_prefill(
    project_id: str,
    reference_placement_id: Optional[str] = Query(default=None),
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
):
    return _load_connection_prefill(db, project_id, reference_placement_id).model_dump(mode="json")


@router.get("/projects/{project_id}/connection-prefill.xlsx")
def get_connection_prefill_xlsx(
    project_id: str,
    reference_placement_id: Optional[str] = Query(default=None),
    active_kind: Optional[ConnectionKind] = Query(default=None),
    current: CurrentSession = Depends(require_permission("delivery:access")),
    db: Session = Depends(get_db),
) -> Response:
    prefill = _load_connection_prefill(db, project_id, reference_placement_id)
    source = prefill.source
    content = build_workbook(
        prefill.document,
        format="typed",
        active_kind=active_kind,
        metadata_lines=[
            f"placement_plan_id={source.placement_plan_id}",
            f"placement_plan_name={source.placement_plan_name}",
            f"placement_version_id={source.placement_version_id}",
            f"version_no={source.version_no}",
            f"status={source.status}",
            f"lock_version={source.lock_version}",
            f"layout_schema={source.layout_schema}",
        ],
    )
    return Response(
        content=content,
        media_type=XLSX_MIME,
        headers={"Content-Disposition": 'attachment; filename="connection-prefill.xlsx"'},
    )
