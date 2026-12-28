from __future__ import annotations

import hashlib
import json
import math
import os
import re
import uuid
from datetime import datetime
from io import BytesIO
from pathlib import Path
from typing import Dict, List, Optional

from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response
from openpyxl import Workbook
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.config import settings
from app.database import get_db
from app.models import (
    BomParseJob,
    BomParseQuestion,
    BomRow,
    BomVersion,
    Project,
    StoredFile,
    utc_now,
)
from app.security import CurrentSession, require_permission
from app.services.bom_parser import BomWorkbookError, derive_platform_format, parse_bom_workbook
from app.services.excel_safety import safe_excel_text

router = APIRouter(tags=["boms"])
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
_ROW_DEFAULTS = {
    "section": "",
    "subsection": "",
    "role": "",
    "model": "",
    "opn": "",
    "mlnx_opn": "",
    "description": "",
    "qty": 0,
    "unit": "EA",
    "type": "",
    "u_height": None,
    "power_w": None,
    "comment": "",
    "source_row": None,
    "confidence": None,
    "extra_json": {},
}


class BomVersionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    project_id: str
    version_no: int
    parent_id: Optional[str]
    source_type: str
    status: str
    name: str
    file_id: Optional[str]
    engine_profile: Optional[str]
    summary_json: dict
    meta_json: dict
    created_by_id: str
    created_at: datetime
    confirmed_by_id: Optional[str]
    confirmed_at: Optional[datetime]


class BomRowOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    bom_version_id: str
    row_no: int
    section: str
    subsection: str
    role: str
    model: str
    opn: str
    mlnx_opn: str
    description: str
    qty: float
    unit: str
    type: str
    u_height: Optional[int]
    power_w: Optional[float]
    comment: str
    source_row: Optional[int]
    confidence: Optional[float]
    extra_json: dict


class BomParseJobOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    project_id: str
    file_id: Optional[str]
    bom_version_id: Optional[str]
    status: str
    engine: str
    llm_used: bool
    llm_model: Optional[str]
    summary_json: dict
    issues_json: list
    raw_output_json: dict
    created_by_id: str
    created_at: datetime
    finished_at: Optional[datetime]


class QuestionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    job_id: str
    bom_version_id: Optional[str]
    field_key: str
    question: str
    options_json: list
    answer: Optional[str]
    status: str
    created_at: datetime
    answered_at: Optional[datetime]
    answered_by_id: Optional[str]


class BomRowInput(BaseModel):
    section: str = ""
    subsection: str = ""
    role: str = ""
    model: Optional[str] = None
    opn: str = ""
    mlnx_opn: str = ""
    description: str = ""
    qty: Optional[float] = None
    unit: str = "EA"
    type: str = ""
    u_height: Optional[int] = None
    power_w: Optional[float] = None
    comment: str = ""
    source_row: Optional[int] = None
    confidence: Optional[float] = None

    @model_validator(mode="after")
    def validate_numeric_limits(self):
        def finite(value):
            return value is None or (
                isinstance(value, (int, float))
                and not isinstance(value, bool)
                and math.isfinite(float(value))
            )

        if not finite(self.qty):
            raise ValueError("qty must be a finite number")
        if self.qty is not None and (self.qty < 0 or self.qty > 1_000_000_000):
            raise ValueError("qty must be between 0 and 1,000,000,000")
        if not finite(self.power_w):
            raise ValueError("power_w must be a finite number")
        if self.power_w is not None and (self.power_w < 0 or self.power_w > 1_000_000_000):
            raise ValueError("power_w must be between 0 and 1,000,000,000")
        if not finite(self.confidence):
            raise ValueError("confidence must be a finite number")
        if self.confidence is not None and (self.confidence < 0 or self.confidence > 1):
            raise ValueError("confidence must be between 0 and 1")
        if self.u_height is not None and (self.u_height < 0 or self.u_height > 10000):
            raise ValueError("u_height must be between 0 and 10000")
        if self.source_row is not None and (self.source_row < 0 or self.source_row > 10_000_000):
            raise ValueError("source_row is out of range")
        limits = {
            "section": 500,
            "subsection": 500,
            "role": 500,
            "model": 500,
            "opn": 500,
            "mlnx_opn": 500,
            "description": 10000,
            "unit": 100,
            "type": 200,
            "comment": 10000,
        }
        for field_name, limit in limits.items():
            value = getattr(self, field_name)
            if value is not None and len(str(value)) > limit:
                raise ValueError(f"{field_name} exceeds maximum length {limit}")
        return self


class BomCreateInput(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    engine_profile: Optional[str] = Field(default=None, max_length=200)
    input_json: Optional[dict] = None
    summary: Optional[dict] = None
    rows: List[BomRowInput] = Field(default_factory=list, max_length=5000)


def _find_invalid_json(value, path="value"):
    stack = [(value, path, 0)]
    while stack:
        item, current, depth = stack.pop()
        if depth > 64:
            return f"{current} is nested too deeply"
        if item is None or isinstance(item, bool):
            continue
        if isinstance(item, str):
            if len(item) > 100_000:
                return f"{current} is too long"
            continue
        if isinstance(item, (int, float)):
            try:
                number = float(item)
            except OverflowError:
                return f"{current} exceeds allowed range"
            if not math.isfinite(number):
                return f"{current} must be finite"
            if abs(number) > 1e12:
                return f"{current} exceeds allowed range"
            continue
        if isinstance(item, dict):
            if len(item) > 10000:
                return f"{current} contains too many keys"
            for key, child in item.items():
                if len(str(key)) > 500:
                    return f"{current} contains an overlong key"
                stack.append((child, f"{current}.{key}", depth + 1))
            continue
        if isinstance(item, (list, tuple)):
            if len(item) > 100_000:
                return f"{current} contains too many items"
            for index, child in enumerate(item):
                stack.append((child, f"{current}[{index}]", depth + 1))
            continue
        return f"{current} is not JSON compatible"
    return None


class ConfirmInput(BaseModel):
    force: bool = False


class AnswerInput(BaseModel):
    answer: str


def _project_or_404(db: Session, project_id: str) -> Project:
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


def _bom_or_404(db: Session, bom_id: str) -> BomVersion:
    bom = db.get(BomVersion, bom_id)
    if bom is None:
        raise HTTPException(status_code=404, detail="BOM version not found")
    return bom


def _bom_for_update_or_404(db: Session, bom_id: str) -> BomVersion:
    bom = db.query(BomVersion).filter(BomVersion.id == bom_id).with_for_update().first()
    if bom is None:
        raise HTTPException(status_code=404, detail="BOM version not found")
    return bom


def _rows(db: Session, bom_id: str) -> List[BomRow]:
    return (
        db.query(BomRow)
        .filter(BomRow.bom_version_id == bom_id)
        .order_by(BomRow.row_no, BomRow.id)
        .all()
    )


def _questions(db: Session, bom_id: str) -> List[BomParseQuestion]:
    return (
        db.query(BomParseQuestion)
        .filter(BomParseQuestion.bom_version_id == bom_id)
        .order_by(BomParseQuestion.created_at, BomParseQuestion.id)
        .all()
    )


def _next_version(db: Session, project_id: str) -> int:
    db.query(Project).filter(Project.id == project_id).with_for_update().one()
    current = db.query(func.max(BomVersion.version_no)).filter(BomVersion.project_id == project_id).scalar()
    return int(current or 0) + 1


def _make_rows(bom_id: str, entries: List[dict]) -> List[BomRow]:
    result = []
    for row_no, entry in enumerate(entries, 1):
        values = {field: entry.get(field, default) for field, default in _ROW_DEFAULTS.items()}
        for field, value in values.items():
            if isinstance(value, str):
                values[field] = value.strip()
        values["unit"] = values["unit"] or "EA"
        values["extra_json"] = values["extra_json"] or {}
        for field in ("section", "subsection", "role", "model", "opn", "mlnx_opn", "description", "type", "comment"):
            values[field] = values[field] or ""
        result.append(BomRow(bom_version_id=bom_id, row_no=row_no, **values))
    return result


def _version_out(bom: BomVersion) -> BomVersionOut:
    return BomVersionOut.model_validate(bom)


@router.get("/projects/{project_id}/boms")
def list_boms(
    project_id: str,
    current: CurrentSession = Depends(require_permission("bom:access")),
    db: Session = Depends(get_db),
):
    _project_or_404(db, project_id)
    query = db.query(BomVersion).filter(BomVersion.project_id == project_id)
    items = query.order_by(BomVersion.version_no.desc(), BomVersion.id).all()
    return {"items": [_version_out(item) for item in items], "total": query.count()}


@router.post("/projects/{project_id}/boms/upload", status_code=201)
async def upload_bom(
    project_id: str,
    request: Request,
    file: UploadFile = File(...),
    name: Optional[str] = Form(default=None),
    use_llm: bool = Form(default=False),
    sheet_name: Optional[str] = Form(default=None),
    current: CurrentSession = Depends(require_permission("bom:access")),
    db: Session = Depends(get_db),
):
    _project_or_404(db, project_id)
    filename = Path(file.filename or "").name[:255]
    if Path(filename).suffix.lower() not in {".xlsx", ".xlsm"}:
        raise HTTPException(status_code=400, detail="BOM upload must be an .xlsx or .xlsm file")
    project_dir = Path(settings.UPLOAD_DIR).resolve() / project_id
    project_dir.mkdir(parents=True, exist_ok=True)
    temporary_path = project_dir / (".upload-" + uuid.uuid4().hex + Path(filename).suffix.lower())
    checksum = hashlib.sha256()
    size = 0
    maximum_size = settings.MAX_UPLOAD_MB * 1024 * 1024
    try:
        with temporary_path.open("wb") as output:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                size += len(chunk)
                if size > maximum_size:
                    raise HTTPException(status_code=413, detail="File exceeds maximum upload size")
                checksum.update(chunk)
                output.write(chunk)
        if size == 0:
            raise HTTPException(status_code=400, detail="Empty files are not allowed")
        try:
            parsed = parse_bom_workbook(str(temporary_path), filename, use_llm=use_llm, preferred_sheet=(sheet_name or None))
        except BomWorkbookError as exc:
            raise HTTPException(status_code=400, detail="Unable to read BOM workbook") from exc
        digest = checksum.hexdigest()
        final_path = project_dir / digest[:2] / (digest + Path(filename).suffix.lower())
        final_path.parent.mkdir(parents=True, exist_ok=True)
        os.replace(str(temporary_path), str(final_path))
        stored_file = StoredFile(
            project_id=project_id,
            sha256=digest,
            filename=filename,
            size=size,
            mime=file.content_type or XLSX_MIME,
            kind="bom_source",
            storage_path=str(final_path),
            uploaded_by_id=current.user.id,
        )
        db.add(stored_file)
        db.flush()
        questions_data = parsed["questions"]
        issues = parsed["issues"]
        meta = dict(parsed["meta"])
        meta.update(
            {
                "source_filename": filename,
                "questions_open": len(questions_data),
                "issues_count": len(issues),
                "llm_used": parsed["llm_used"],
                "format": parsed["format"],
            }
        )
        bom = BomVersion(
            project_id=project_id,
            version_no=_next_version(db, project_id),
            source_type="upload",
            status="draft",
            name=(name or "").strip() or Path(filename).stem,
            file_id=stored_file.id,
            summary_json=parsed["summary"],
            meta_json=meta,
            created_by_id=current.user.id,
        )
        try:
            db.add(bom)
            db.flush()
        except IntegrityError as exc:
            db.rollback()
            raise HTTPException(status_code=409, detail="BOM 版本号并发冲突，请重试") from exc
        rows = _make_rows(bom.id, parsed["rows"])
        db.add_all(rows)
        job = BomParseJob(
            project_id=project_id,
            file_id=stored_file.id,
            bom_version_id=bom.id,
            status="needs_answers" if questions_data else "done",
            engine="rule+llm" if parsed["llm_used"] else "rule",
            llm_used=parsed["llm_used"],
            llm_model=parsed["llm_model"],
            summary_json=parsed["summary"],
            issues_json=issues,
            raw_output_json=parsed["raw_output"],
            created_by_id=current.user.id,
            finished_at=utc_now(),
        )
        db.add(job)
        db.flush()
        questions = [
            BomParseQuestion(
                job_id=job.id,
                bom_version_id=bom.id,
                field_key=item["field_key"],
                question=item["question"],
                options_json=item.get("options") or [],
                status="open",
            )
            for item in questions_data
        ]
        db.add_all(questions)
        write_audit(
            db,
            action="bom.upload",
            entity_type="bom_version",
            entity_id=bom.id,
            actor_id=current.user.id,
            detail={"project_id": project_id, "file_id": stored_file.id, "job_id": job.id, "row_count": len(rows)},
            request=request,
        )
        try:
            db.commit()
        except IntegrityError as exc:
            db.rollback()
            raise HTTPException(status_code=409, detail="BOM 版本号并发冲突，请重试") from exc
        return {
            "bom": _version_out(bom),
            "job": BomParseJobOut.model_validate(job),
            "rows": [BomRowOut.model_validate(row) for row in rows],
            "questions": [QuestionOut.model_validate(question) for question in questions],
            "issues": issues,
            "format": parsed["format"],
        }
    finally:
        await file.close()
        if temporary_path.exists():
            temporary_path.unlink()


@router.post("/boms/format/preview")
async def preview_bom_format(
    request: Request,
    file: UploadFile = File(...),
    sheet_name: Optional[str] = Form(default=None),
    use_llm: bool = Form(default=False),
    current: CurrentSession = Depends(require_permission("bom:access")),
):
    """Parse an arbitrary BOMList and return normalized rows + editable BOM Studio inputs + missing prompts without saving."""
    filename = Path(file.filename or "").name[:255]
    if Path(filename).suffix.lower() not in {".xlsx", ".xlsm"}:
        raise HTTPException(status_code=400, detail="BOM upload must be an .xlsx or .xlsm file")
    preview_dir = Path(settings.UPLOAD_DIR).resolve() / "_format_preview"
    preview_dir.mkdir(parents=True, exist_ok=True)
    temporary_path = preview_dir / (uuid.uuid4().hex + Path(filename).suffix.lower())
    size = 0
    maximum_size = settings.MAX_UPLOAD_MB * 1024 * 1024
    try:
        with temporary_path.open("wb") as output:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                size += len(chunk)
                if size > maximum_size:
                    raise HTTPException(status_code=413, detail="File exceeds maximum upload size")
                output.write(chunk)
        if size == 0:
            raise HTTPException(status_code=400, detail="Empty files are not allowed")
        try:
            parsed = parse_bom_workbook(
                str(temporary_path), filename, use_llm=use_llm, preferred_sheet=(sheet_name or None)
            )
        except BomWorkbookError as exc:
            raise HTTPException(status_code=400, detail="Unable to read BOM workbook") from exc
        return {
            "filename": filename,
            "rows": parsed["rows"],
            "questions": parsed["questions"],
            "issues": parsed["issues"],
            "summary": parsed["summary"],
            "format": parsed["format"],
            "meta": parsed["meta"],
            "llm_used": parsed["llm_used"],
        }
    finally:
        await file.close()
        if temporary_path.exists():
            temporary_path.unlink()


@router.post("/projects/{project_id}/boms", status_code=201)
def create_bom(
    project_id: str,
    payload: BomCreateInput,
    request: Request,
    current: CurrentSession = Depends(require_permission("bom:access")),
    db: Session = Depends(get_db),
):
    _project_or_404(db, project_id)
    if not payload.name.strip():
        raise HTTPException(status_code=400, detail="BOM name is required")
    if not payload.rows:
        raise HTTPException(status_code=400, detail="BOM rows must not be empty")
    for row in payload.rows:
        if not (row.model or "").strip() or row.qty is None:
            raise HTTPException(status_code=400, detail="Every BOM row requires model and qty")
        if not math.isfinite(float(row.qty)) or row.qty < 0 or row.qty > 1_000_000_000:
            raise HTTPException(status_code=400, detail="BOM row qty must be a finite number in range")
    for field_name, value in (("input_json", payload.input_json), ("summary", payload.summary)):
        if value is not None:
            problem = _find_invalid_json(value, field_name)
            if problem:
                raise HTTPException(status_code=400, detail=f"Invalid numeric or oversized data: {problem}")
    entries = [row.model_dump() for row in payload.rows]
    summary = payload.summary
    if summary is None:
        total_qty = sum(float(row.qty or 0) for row in payload.rows)
        if not math.isfinite(total_qty) or total_qty > 1_000_000_000:
            raise HTTPException(status_code=400, detail="BOM total qty exceeds allowed range")
        summary = {"row_count": len(entries), "total_qty": round(total_qty, 4)}
    bom = BomVersion(
        project_id=project_id,
        version_no=_next_version(db, project_id),
        source_type="engine" if payload.engine_profile else "manual",
        status="draft",
        name=payload.name.strip(),
        engine_profile=payload.engine_profile,
        input_json=payload.input_json or {},
        summary_json=summary,
        meta_json={},
        created_by_id=current.user.id,
    )
    try:
        db.add(bom)
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="BOM 版本号并发冲突，请重试") from exc
    rows = _make_rows(bom.id, entries)
    db.add_all(rows)
    write_audit(
        db,
        action="bom.create",
        entity_type="bom_version",
        entity_id=bom.id,
        actor_id=current.user.id,
        detail={"project_id": project_id, "version_no": bom.version_no, "row_count": len(rows)},
        request=request,
    )
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="BOM 版本号并发冲突，请重试") from exc
    return {"bom": _version_out(bom), "rows": [BomRowOut.model_validate(row) for row in rows]}


@router.get("/boms/{bom_id}")
def get_bom(
    bom_id: str,
    current: CurrentSession = Depends(require_permission("bom:access")),
    db: Session = Depends(get_db),
):
    bom = _bom_or_404(db, bom_id)
    result = _version_out(bom).model_dump()
    result["rows"] = [BomRowOut.model_validate(row) for row in _rows(db, bom_id)]
    result["questions"] = [QuestionOut.model_validate(question) for question in _questions(db, bom_id)]
    job = (
        db.query(BomParseJob)
        .filter(BomParseJob.bom_version_id == bom_id)
        .order_by(BomParseJob.created_at.desc(), BomParseJob.id.desc())
        .first()
    )
    result["issues"] = list(job.issues_json or []) if job else list((bom.meta_json or {}).get("issues") or [])
    result["format"] = (bom.meta_json or {}).get("format")
    return result


@router.get("/boms/{bom_id}/rows")
def list_bom_rows(
    bom_id: str,
    current: CurrentSession = Depends(require_permission("bom:access")),
    db: Session = Depends(get_db),
):
    _bom_or_404(db, bom_id)
    rows = _rows(db, bom_id)
    return {"items": [BomRowOut.model_validate(row) for row in rows], "total": len(rows)}


@router.post("/boms/{bom_id}/confirm")
def confirm_bom(
    bom_id: str,
    request: Request,
    payload: Optional[ConfirmInput] = Body(default=None),
    current: CurrentSession = Depends(require_permission("bom:access")),
    db: Session = Depends(get_db),
):
    bom = _bom_for_update_or_404(db, bom_id)
    if bom.status == "confirmed":
        raise HTTPException(status_code=409, detail="BOM version is already confirmed")
    if db.query(BomRow).filter(BomRow.bom_version_id == bom_id).count() == 0:
        raise HTTPException(status_code=400, detail="BOM version has no rows")
    open_questions = (
        db.query(BomParseQuestion)
        .filter(BomParseQuestion.bom_version_id == bom_id, BomParseQuestion.status == "open")
        .count()
    )
    force = payload.force if payload is not None else False
    if open_questions and not force:
        raise HTTPException(status_code=409, detail="存在未回答的解析问题")
    updated = (
        db.query(BomVersion)
        .filter(BomVersion.id == bom_id, BomVersion.status != "confirmed")
        .update(
            {
                BomVersion.status: "confirmed",
                BomVersion.confirmed_by_id: current.user.id,
                BomVersion.confirmed_at: utc_now(),
            },
            synchronize_session=False,
        )
    )
    if updated != 1:
        db.rollback()
        raise HTTPException(status_code=409, detail="BOM version is already confirmed")
    write_audit(
        db,
        action="bom.confirm",
        entity_type="bom_version",
        entity_id=bom.id,
        actor_id=current.user.id,
        detail={"force": force, "open_questions": open_questions},
        request=request,
    )
    db.commit()
    db.refresh(bom)
    return _version_out(bom)


@router.get("/boms/{bom_id}/questions")
def list_bom_questions(
    bom_id: str,
    current: CurrentSession = Depends(require_permission("bom:access")),
    db: Session = Depends(get_db),
):
    _bom_or_404(db, bom_id)
    questions = _questions(db, bom_id)
    return {"items": [QuestionOut.model_validate(question) for question in questions], "total": len(questions)}


def _refresh_bom_summary(db: Session, bom: BomVersion) -> int:
    rows = _rows(db, bom.id)
    questions = _questions(db, bom.id)
    summary = dict(bom.summary_json or {})
    type_counts: Dict[str, int] = {}
    section_counts: Dict[str, int] = {}
    for row in rows:
        if row.type:
            type_counts[row.type] = type_counts.get(row.type, 0) + 1
        if row.section:
            section_counts[row.section] = section_counts.get(row.section, 0) + 1
    open_count = sum(1 for question in questions if question.status == "open")
    summary["row_count"] = len(rows)
    summary["total_qty"] = round(sum(float(row.qty or 0) for row in rows), 4)
    summary["type_counts"] = type_counts
    summary["section_counts"] = section_counts
    summary["questions_open"] = open_count
    bom.summary_json = summary
    return open_count


def _apply_question_answer(db: Session, bom: BomVersion, question: BomParseQuestion, answer: str) -> int:
    match = re.match(r"^row:(?:([^:]+):)?(\d+):(qty|model)$", str(question.field_key or ""))
    if match is None:
        return 0
    sheet_name = match.group(1)
    source_row = int(match.group(2))
    field = match.group(3)
    candidates = (
        db.query(BomRow)
        .filter(BomRow.bom_version_id == bom.id, BomRow.source_row == source_row)
        .all()
    )
    if sheet_name is not None:
        rows = [
            row for row in candidates
            if str((row.extra_json or {}).get("sheet") or "") == sheet_name
        ]
    else:
        rows = candidates
    if not rows:
        raise HTTPException(status_code=400, detail="未找到与该解析问题对应的 BOM 行")
    if field == "qty":
        cleaned = str(answer or "").replace(",", "").replace(" ", "").strip()
        if len(cleaned) > 100:
            raise HTTPException(status_code=400, detail="数量答案长度超出允许范围")
        try:
            qty = float(cleaned)
        except (TypeError, ValueError, OverflowError):
            raise HTTPException(status_code=400, detail="数量答案必须为允许范围内的正数")
        if not math.isfinite(qty) or qty <= 0 or qty > 1_000_000_000:
            raise HTTPException(status_code=400, detail="数量答案必须为 0–1,000,000,000 范围内的有限正数")
        targets = [row for row in rows if float(row.qty or 0) <= 0]
        if not targets:
            if len(rows) == 1:
                targets = rows
            else:
                raise HTTPException(status_code=400, detail="该行数量已填写，请直接核对 BOM 行")
        for row in targets:
            row.qty = qty
            row.confidence = max(float(row.confidence or 0), 0.95 if row.type else 0.7)
        return len(targets)
    model = str(answer or "").strip()
    if not model:
        raise HTTPException(status_code=400, detail="型号答案不能为空")
    if len(model) > 300:
        raise HTTPException(status_code=400, detail="型号答案长度不能超过 300")
    targets = [row for row in rows if not str(row.model or "").strip()]
    if not targets:
        if len(rows) == 1:
            targets = rows
        else:
            raise HTTPException(status_code=400, detail="该行型号已填写，请直接核对 BOM 行")
    for row in targets:
        row.model = model
        row.confidence = max(float(row.confidence or 0), 0.95 if row.type else 0.7)
    return len(targets)


def _bom_row_dicts(db: Session, bom_id: str) -> List[dict]:
    return [
        {
            "section": row.section, "subsection": row.subsection, "role": row.role,
            "model": row.model, "opn": row.opn, "mlnx_opn": row.mlnx_opn,
            "description": row.description, "qty": row.qty, "unit": row.unit,
            "type": row.type, "comment": row.comment,
            "extra_json": row.extra_json or {},
        }
        for row in _rows(db, bom_id)
    ]


def _refresh_format_meta(db: Session, bom: BomVersion) -> dict:
    meta = dict(bom.meta_json or {})
    hints = set(meta.get("network_hints") or [])
    format_summary = derive_platform_format(_bom_row_dicts(db, bom.id), hints, meta)
    meta["format"] = format_summary
    bom.meta_json = meta
    return format_summary


def _reparse_bom_for_sheet(db: Session, bom: BomVersion, chosen_sheet: str) -> tuple[dict, Optional[StoredFile]]:
    meta = dict(bom.meta_json or {})
    candidates = list(meta.get("sheet_candidates") or meta.get("scenario_sheets") or [])
    chosen = str(chosen_sheet or "").strip()
    if not chosen:
        raise HTTPException(status_code=400, detail="请选择要解析的场景工作表")
    if candidates and chosen not in candidates:
        raise HTTPException(status_code=400, detail="工作表不在候选列表中：" + "、".join(str(item) for item in candidates))
    source = db.get(StoredFile, bom.file_id) if bom.file_id else None
    if source is None or not source.storage_path or not Path(source.storage_path).exists():
        raise HTTPException(status_code=400, detail="原始 BOM 文件已不存在，无法按所选工作表重新解析，请重新上传")
    try:
        parsed = parse_bom_workbook(str(source.storage_path), source.filename, use_llm=False, preferred_sheet=chosen)
    except BomWorkbookError as exc:
        raise HTTPException(status_code=400, detail="Unable to read BOM workbook") from exc
    return parsed, source


@router.post("/boms/{bom_id}/questions/{question_id}/answer")
def answer_question(
    bom_id: str,
    question_id: str,
    payload: AnswerInput,
    request: Request,
    current: CurrentSession = Depends(require_permission("bom:access")),
    db: Session = Depends(get_db),
):
    bom = _bom_for_update_or_404(db, bom_id)
    if bom.status == "confirmed":
        raise HTTPException(status_code=409, detail="BOM version is confirmed and cannot be modified")
    question = (
        db.query(BomParseQuestion)
        .filter(BomParseQuestion.id == question_id, BomParseQuestion.bom_version_id == bom_id)
        .with_for_update()
        .first()
    )
    if question is None:
        raise HTTPException(status_code=404, detail="Question not found for this BOM version")
    if question.status != "open":
        raise HTTPException(status_code=409, detail="Question is already answered")
    job = db.get(BomParseJob, question.job_id)
    applied = 0
    if str(question.field_key or "") == "file:sheet":
        parsed, source = _reparse_bom_for_sheet(db, bom, payload.answer)
        for old_question in (
            db.query(BomParseQuestion)
            .filter(BomParseQuestion.bom_version_id == bom.id, BomParseQuestion.id != question.id)
            .all()
        ):
            db.delete(old_question)
        db.flush()
        db.query(BomRow).filter(BomRow.bom_version_id == bom.id).delete(synchronize_session=False)
        new_rows = _make_rows(bom.id, parsed["rows"])
        db.add_all(new_rows)
        db.flush()
        new_questions = [
            BomParseQuestion(
                job_id=question.job_id,
                bom_version_id=bom.id,
                field_key=item["field_key"],
                question=item["question"],
                options_json=item.get("options") or [],
                status="open",
            )
            for item in parsed["questions"]
        ]
        db.add_all(new_questions)
        meta = dict(parsed["meta"])
        meta.update({
            "source_filename": source.filename if source else meta.get("source_filename", ""),
            "questions_open": len(new_questions),
            "issues_count": len(parsed["issues"]),
            "llm_used": False,
            "format": parsed["format"],
        })
        bom.meta_json = meta
        bom.summary_json = parsed["summary"]
        if job is not None:
            job.summary_json = parsed["summary"]
            job.issues_json = parsed["issues"]
            job.engine = "rule"
            job.status = "needs_answers" if new_questions else "done"
            job.finished_at = utc_now()
        applied = len(new_rows)
    else:
        applied = _apply_question_answer(db, bom, question, payload.answer)
    question.answer = payload.answer
    question.status = "answered"
    question.answered_at = utc_now()
    question.answered_by_id = current.user.id
    db.flush()
    remaining = _refresh_bom_summary(db, bom)
    if str(question.field_key or "") != "file:sheet":
        format_summary = _refresh_format_meta(db, bom)
        summary = dict(bom.summary_json or {})
        summary["format"] = format_summary
        bom.summary_json = summary
    meta = dict(bom.meta_json or {})
    meta["questions_open"] = remaining
    bom.meta_json = meta
    if job is not None and remaining == 0 and job.status == "needs_answers":
        job.status = "done"
    write_audit(
        db,
        action="bom.question.answer",
        entity_type="bom_parse_question",
        entity_id=question.id,
        actor_id=current.user.id,
        detail={"bom_version_id": bom_id, "field_key": question.field_key, "rows_applied": applied},
        request=request,
    )
    db.commit()
    return {"question": QuestionOut.model_validate(question), "bom": _version_out(bom)}


def _normalized_xlsx(db: Session, bom: BomVersion) -> bytes:
    project = _project_or_404(db, bom.project_id)
    source = db.get(StoredFile, bom.file_id) if bom.file_id else None
    rows = _rows(db, bom.id)
    questions = _questions(db, bom.id)
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "标准化BOM"
    sheet.append(["序号", "分区", "子类", "角色", "型号", "OPN", "MLNX OPN", "描述", "数量", "单位", "类型", "U高", "功率W", "备注", "源行", "置信度"])
    for index, row in enumerate(rows, 1):
        sheet.append([
            index,
            safe_excel_text(row.section),
            safe_excel_text(row.subsection),
            safe_excel_text(row.role),
            safe_excel_text(row.model),
            safe_excel_text(row.opn),
            safe_excel_text(row.mlnx_opn),
            safe_excel_text(row.description),
            row.qty,
            safe_excel_text(row.unit),
            safe_excel_text(row.type),
            row.u_height,
            row.power_w,
            safe_excel_text(row.comment),
            row.source_row,
            row.confidence,
        ])
    meta_json = dict(bom.meta_json or {})
    format_summary = meta_json.get("format") or derive_platform_format(_bom_row_dicts(db, bom.id), set(meta_json.get("network_hints") or []), meta_json)
    report = workbook.create_sheet("解析报告")
    report.append(["项目", safe_excel_text(project.name)])
    report.append(["版本", bom.version_no])
    report.append(["源文件", safe_excel_text(source.filename if source else "")])
    report.append(["物料行数", len(rows)])
    report.append(["未回答问题数", sum(question.status == "open" for question in questions)])
    report.append(["采用工作表", safe_excel_text(meta_json.get("selected_sheet") or "")])
    report.append(["候选场景工作表", safe_excel_text("、".join(str(item) for item in (meta_json.get("scenario_sheets") or [])))])
    report.append(["未纳入工作表", safe_excel_text("、".join(str(item) for item in (meta_json.get("ignored_sheets") or [])))])
    report.append([])
    report.append(["问题字段", "问题", "状态", "答案"])
    for question in questions:
        report.append([
            safe_excel_text(question.field_key),
            safe_excel_text(question.question),
            safe_excel_text(question.status),
            safe_excel_text(question.answer or ""),
        ])
    pending = workbook.create_sheet("待补充项")
    pending.append(["字段", "待补充/确认问题", "可选答案", "状态", "已填答案"])
    if questions:
        for question in questions:
            options = question.options_json or []
            pending.append([
                safe_excel_text(question.field_key),
                safe_excel_text(question.question),
                safe_excel_text(" / ".join(str(item.get("label") or item) if isinstance(item, dict) else str(item) for item in options)),
                safe_excel_text(question.status),
                safe_excel_text(question.answer or ""),
            ])
    else:
        pending.append(["—", "无待补充项", "", "", ""])
    studio = workbook.create_sheet("BOM Studio 输入")
    studio.append(["字段", "值", "说明"])
    studio_rows = [
        ("计算平台", format_summary.get("platform") or "", "GB300 NVL72 可生成推荐落位；GB200 暂仅规范化存档"),
        ("网络技术", format_summary.get("network_type") or "", "ib / roce；缺失时需补充"),
        ("GPU 机柜数量", format_summary.get("racks") if format_summary.get("racks") is not None else "", "GB300NVL72/GB200NVL72 整柜数量（不含 Spare）"),
        ("HPS 服务器数量", format_summary.get("hps_servers") if format_summary.get("hps_servers") is not None else "", "HPS / Weka / Storage Appliance 行合计；缺失需补充（可为0）"),
        ("HPS 端口形态", format_summary.get("hps_port_form") or "400Gx2", "400Gx2 / 400Gx4 / 200Gx4"),
        ("普通服务器数量", format_summary.get("app_servers") if format_summary.get("app_servers") is not None else "", "Control/管理/对象存储等普通服务器合计；缺失需补充（可为0）"),
        ("普通服务器端口形态", format_summary.get("app_port_form") or "200Gx2", "100Gx2 / 200Gx2 / 100Gx4 / 200Gx4 等"),
        ("交换机型号", format_summary.get("switch_model") or "SN5610", "RoCE 计算网型号；IB 由引擎自动选型"),
    ]
    for label, value, note in studio_rows:
        studio.append([safe_excel_text(label), value, safe_excel_text(note)])
    studio.append([])
    studio.append(["待补充项", ""])
    missing = format_summary.get("missing") or []
    for item in missing:
        studio.append([safe_excel_text(item.get("label") or item.get("field")), safe_excel_text(item.get("message") or "")])
    if not missing:
        studio.append(["无", "已识别到转换为 BOM Studio 输入所需的基础信息"])
    studio.append([])
    studio.append(["可应用输入 JSON", safe_excel_text(json.dumps(format_summary.get("inputs") or {}, ensure_ascii=False))])
    output = BytesIO()
    workbook.save(output)
    workbook.close()
    return output.getvalue()


@router.get("/boms/{bom_id}/normalized.xlsx")
def download_normalized_bom(
    bom_id: str,
    current: CurrentSession = Depends(require_permission("bom:access")),
    db: Session = Depends(get_db),
):
    bom = _bom_or_404(db, bom_id)
    filename = f"BOM-v{bom.version_no}-normalized.xlsx"
    return Response(
        content=_normalized_xlsx(db, bom),
        media_type=XLSX_MIME,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _aggregate_rows(rows: List[BomRow]) -> Dict[tuple, dict]:
    grouped: Dict[tuple, dict] = {}
    for row in rows:
        key = (row.section, row.model, row.opn, row.type)
        if key not in grouped:
            grouped[key] = {"row": row, "qty": 0.0}
        grouped[key]["qty"] += row.qty
    for entry in grouped.values():
        entry["qty"] = round(entry["qty"], 4)
    return grouped


def _aggregated_row(entry: dict) -> dict:
    result = BomRowOut.model_validate(entry["row"]).model_dump(mode="json")
    result["qty"] = entry["qty"]
    return result


@router.get("/boms/{bom_id}/diff")
def diff_boms(
    bom_id: str,
    against: str,
    current: CurrentSession = Depends(require_permission("bom:access")),
    db: Session = Depends(get_db),
):
    bom = _bom_or_404(db, bom_id)
    other = _bom_or_404(db, against)
    if bom.project_id != other.project_id:
        raise HTTPException(status_code=400, detail="只能对比同一项目下的 BOM 版本")
    old = _aggregate_rows(_rows(db, against))
    new = _aggregate_rows(_rows(db, bom_id))
    added = [_aggregated_row(new[key]) for key in sorted(set(new) - set(old))]
    removed = [_aggregated_row(old[key]) for key in sorted(set(old) - set(new))]
    changed = []
    for key in sorted(set(old) & set(new)):
        if old[key]["qty"] != new[key]["qty"]:
            changed.append({
                "key": list(key),
                "old_qty": old[key]["qty"],
                "new_qty": new[key]["qty"],
                "old": _aggregated_row(old[key]),
                "new": _aggregated_row(new[key]),
            })
    return {
        "against": against,
        "added": added,
        "removed": removed,
        "changed": changed,
        "summary": {
            "added": len(added),
            "removed": len(removed),
            "changed": len(changed),
            "old_total": round(sum(entry["qty"] for entry in old.values()), 4),
            "new_total": round(sum(entry["qty"] for entry in new.values()), 4),
        },
    }
