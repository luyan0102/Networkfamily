from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import List, Optional

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, JSON, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def new_id() -> str:
    return uuid.uuid4().hex


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    username: Mapped[str] = mapped_column(String(100), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(512))
    display_name: Mapped[str] = mapped_column(String(200), default="")
    roles: Mapped[List[str]] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(20), default="active", index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )
    last_login_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    session_version: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class Project(Base):
    __tablename__ = "projects"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(200))
    code: Mapped[Optional[str]] = mapped_column(String(100), unique=True, nullable=True)
    customer: Mapped[str] = mapped_column(String(200), default="")
    site: Mapped[str] = mapped_column(String(200), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(20), default="active", index=True)
    stage: Mapped[str] = mapped_column(String(20), default="planning", index=True)
    created_by_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class ProjectVersion(Base):
    """Immutable cloud project snapshot: layout + preliminary asset rack positions."""

    __tablename__ = "project_versions"
    __table_args__ = (
        UniqueConstraint("project_id", "version_no", name="uq_project_versions_project_version"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    version_no: Mapped[int] = mapped_column(Integer)
    name: Mapped[str] = mapped_column(String(200), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    stage: Mapped[str] = mapped_column(String(20), default="planning", index=True)
    source_bom_id: Mapped[Optional[str]] = mapped_column(String(100), nullable=True, index=True)
    data_hall_id: Mapped[Optional[str]] = mapped_column(String(100), nullable=True, index=True)
    layout_json: Mapped[dict] = mapped_column(JSON, default=dict)
    asset_rack_json: Mapped[dict] = mapped_column(JSON, default=dict)
    source_bom_json: Mapped[dict] = mapped_column(JSON, default=dict)
    summary_json: Mapped[dict] = mapped_column(JSON, default=dict)
    created_by_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class ProjectMember(Base):
    __tablename__ = "project_members"
    __table_args__ = (UniqueConstraint("project_id", "user_id", name="uq_project_member"),)

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class StoredFile(Base):
    __tablename__ = "files"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    project_id: Mapped[Optional[str]] = mapped_column(ForeignKey("projects.id"), nullable=True, index=True)
    sha256: Mapped[str] = mapped_column(String(64), index=True)
    filename: Mapped[str] = mapped_column(String(255))
    size: Mapped[int] = mapped_column()
    mime: Mapped[str] = mapped_column(String(255), default="application/octet-stream")
    kind: Mapped[str] = mapped_column(String(100), default="attachment")
    storage_path: Mapped[str] = mapped_column(Text)
    uploaded_by_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    actor_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    action: Mapped[str] = mapped_column(String(100), index=True)
    entity_type: Mapped[str] = mapped_column(String(100), index=True)
    entity_id: Mapped[Optional[str]] = mapped_column(String(32), nullable=True, index=True)
    detail: Mapped[dict] = mapped_column(JSON, default=dict)
    ip: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)


class BomVersion(Base):
    __tablename__ = "bom_versions"
    __table_args__ = (
        UniqueConstraint("project_id", "version_no", name="uq_bom_versions_project_version"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    version_no: Mapped[int] = mapped_column(Integer)
    parent_id: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    source_type: Mapped[str] = mapped_column(String(30), default="upload")
    status: Mapped[str] = mapped_column(String(20), default="draft", index=True)
    name: Mapped[str] = mapped_column(String(200), default="")
    file_id: Mapped[Optional[str]] = mapped_column(ForeignKey("files.id"), nullable=True)
    engine_profile: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    input_json: Mapped[dict] = mapped_column(JSON, default=dict)
    summary_json: Mapped[dict] = mapped_column(JSON, default=dict)
    meta_json: Mapped[dict] = mapped_column(JSON, default=dict)
    created_by_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    confirmed_by_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    confirmed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


class BomRow(Base):
    __tablename__ = "bom_rows"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    bom_version_id: Mapped[str] = mapped_column(ForeignKey("bom_versions.id"), index=True)
    row_no: Mapped[int] = mapped_column(Integer, default=0)
    section: Mapped[str] = mapped_column(String(200), default="")
    subsection: Mapped[str] = mapped_column(String(200), default="")
    role: Mapped[str] = mapped_column(String(100), default="")
    model: Mapped[str] = mapped_column(String(300), default="")
    opn: Mapped[str] = mapped_column(String(200), default="")
    mlnx_opn: Mapped[str] = mapped_column(String(200), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    qty: Mapped[float] = mapped_column(Float, default=0)
    unit: Mapped[str] = mapped_column(String(50), default="EA")
    type: Mapped[str] = mapped_column(String(100), default="")
    u_height: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    power_w: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    comment: Mapped[str] = mapped_column(Text, default="")
    source_row: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    confidence: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    extra_json: Mapped[dict] = mapped_column(JSON, default=dict)


class BomParseJob(Base):
    __tablename__ = "bom_parse_jobs"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    file_id: Mapped[Optional[str]] = mapped_column(ForeignKey("files.id"), nullable=True)
    bom_version_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("bom_versions.id"), nullable=True, index=True
    )
    status: Mapped[str] = mapped_column(String(20), default="done", index=True)
    engine: Mapped[str] = mapped_column(String(80), default="rule")
    llm_used: Mapped[bool] = mapped_column(Boolean, default=False)
    llm_model: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    summary_json: Mapped[dict] = mapped_column(JSON, default=dict)
    issues_json: Mapped[list] = mapped_column(JSON, default=list)
    raw_output_json: Mapped[dict] = mapped_column(JSON, default=dict)
    created_by_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    finished_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


class BomParseQuestion(Base):
    __tablename__ = "bom_parse_questions"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    job_id: Mapped[str] = mapped_column(ForeignKey("bom_parse_jobs.id"), index=True)
    bom_version_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("bom_versions.id"), nullable=True, index=True
    )
    field_key: Mapped[str] = mapped_column(String(300), default="")
    question: Mapped[str] = mapped_column(Text, default="")
    options_json: Mapped[list] = mapped_column(JSON, default=list)
    answer: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="open", index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    answered_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    answered_by_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)


class DataHall(Base):
    __tablename__ = "data_halls"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    hall_code: Mapped[str] = mapped_column(String(100), default="")
    status: Mapped[str] = mapped_column(String(20), default="active", index=True)
    data_json: Mapped[dict] = mapped_column(JSON, default=dict)
    created_by_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class PlacementPlan(Base):
    __tablename__ = "placement_plans"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(30), default="custom")
    description: Mapped[str] = mapped_column(Text, default="")
    bom_version_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("bom_versions.id"), nullable=True
    )
    created_by_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class PlacementVersion(Base):
    __tablename__ = "placement_versions"
    __table_args__ = (
        UniqueConstraint("plan_id", "version_no", name="uq_placement_versions_plan_version"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    plan_id: Mapped[str] = mapped_column(ForeignKey("placement_plans.id"), index=True)
    version_no: Mapped[int] = mapped_column(Integer)
    parent_id: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="draft", index=True)
    bom_version_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("bom_versions.id"), nullable=True
    )
    data_hall_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("data_halls.id"), nullable=True
    )
    layout_json: Mapped[dict] = mapped_column(JSON, default=dict)
    validation_json: Mapped[dict] = mapped_column(JSON, default=dict)
    lock_version: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="")
    created_by_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    confirmed_by_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    confirmed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


class Asset(Base):
    __tablename__ = "assets"
    __table_args__ = (
        UniqueConstraint("model_key", "asset_seq", name="uq_assets_model_seq"),
        UniqueConstraint("project_id", "source_key", name="uq_assets_project_source_key"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    asset_no: Mapped[str] = mapped_column(String(100), unique=True, index=True)
    model: Mapped[str] = mapped_column(String(300))
    model_key: Mapped[str] = mapped_column(String(100), index=True)
    asset_seq: Mapped[int] = mapped_column(Integer)
    role: Mapped[str] = mapped_column(String(100), default="")
    u_height: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    serial_no: Mapped[str] = mapped_column(String(200), default="", index=True)
    asset_tag: Mapped[str] = mapped_column(String(200), default="")
    owner: Mapped[str] = mapped_column(String(200), default="")
    status: Mapped[str] = mapped_column(String(30), default="pending", index=True)
    hall_id: Mapped[str] = mapped_column(String(100), default="")
    row_id: Mapped[str] = mapped_column(String(100), default="")
    rack_code: Mapped[str] = mapped_column(String(100), default="", index=True)
    su: Mapped[str] = mapped_column(String(50), default="")
    u_start: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    u_end: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    mgmt_ip: Mapped[str] = mapped_column(String(100), default="")
    biz_ip: Mapped[str] = mapped_column(String(200), default="")
    ports_json: Mapped[dict] = mapped_column(JSON, default=dict)
    purchase_date: Mapped[str] = mapped_column(String(30), default="")
    warranty_until: Mapped[str] = mapped_column(String(30), default="")
    source_key: Mapped[str] = mapped_column(String(300), default="", index=True)
    source_placement_version_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("placement_versions.id"), nullable=True, index=True
    )
    notes: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    @property
    def role_code(self) -> str:
        try:
            from app.services.asset_service import network_role_code

            return network_role_code(self.role or "")
        except Exception:
            return ""


class AssetCounter(Base):
    __tablename__ = "asset_counters"

    model_key: Mapped[str] = mapped_column(String(100), primary_key=True)
    next_seq: Mapped[int] = mapped_column(Integer, default=1)


class AssetImportBatch(Base):
    __tablename__ = "asset_import_batches"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    file_id: Mapped[Optional[str]] = mapped_column(ForeignKey("files.id"), nullable=True)
    status: Mapped[str] = mapped_column(String(30), default="done")
    matched_count: Mapped[int] = mapped_column(Integer, default=0)
    updated_count: Mapped[int] = mapped_column(Integer, default=0)
    error_count: Mapped[int] = mapped_column(Integer, default=0)
    errors_json: Mapped[list] = mapped_column(JSON, default=list)
    imported_by_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class AssetChangeLog(Base):
    __tablename__ = "asset_change_logs"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    asset_id: Mapped[str] = mapped_column(ForeignKey("assets.id"), index=True)
    batch_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("asset_import_batches.id"), nullable=True
    )
    field: Mapped[str] = mapped_column(String(100))
    old_value: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    new_value: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    changed_by_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    reason: Mapped[str] = mapped_column(String(300), default="")


class TacacsDevice(Base):
    __tablename__ = "tacacs_devices"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(200), unique=True, index=True)
    address: Mapped[str] = mapped_column(String(100), default="")
    profiles_json: Mapped[list] = mapped_column(JSON, default=list)
    source: Mapped[str] = mapped_column(String(200), default="config")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class TacacsAccount(Base):
    __tablename__ = "tacacs_accounts"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    username: Mapped[str] = mapped_column(String(200), unique=True, index=True)
    profiles_json: Mapped[list] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(30), default="active")
    last_auth_result: Mapped[str] = mapped_column(String(50), default="")
    last_auth_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class TacacsAuditEvent(Base):
    __tablename__ = "tacacs_audit_events"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    event_time: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    device_ip: Mapped[str] = mapped_column(String(100), default="", index=True)
    username: Mapped[str] = mapped_column(String(200), default="", index=True)
    port: Mapped[str] = mapped_column(String(100), default="")
    client_ip: Mapped[str] = mapped_column(String(100), default="")
    profile: Mapped[str] = mapped_column(String(200), default="")
    category: Mapped[str] = mapped_column(String(20), default="", index=True)
    result: Mapped[str] = mapped_column(String(50), default="")
    service: Mapped[str] = mapped_column(String(80), default="")
    command: Mapped[str] = mapped_column(Text, default="")
    risk_level: Mapped[str] = mapped_column(String(20), default="info", index=True)
    raw_line: Mapped[str] = mapped_column(Text, default="")
    is_simulation: Mapped[bool] = mapped_column(Boolean, default=False)
    source_file: Mapped[str] = mapped_column(String(255), default="")
    dedup_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)



class PermissionGrant(Base):
    """Role-level or user-level grant for independently assignable permissions."""

    __tablename__ = "permission_grants"
    __table_args__ = (
        UniqueConstraint("subject_type", "subject_id", "permission", name="uq_permission_grant"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    subject_type: Mapped[str] = mapped_column(String(20), index=True)
    subject_id: Mapped[str] = mapped_column(String(100), index=True)
    permission: Mapped[str] = mapped_column(String(100), index=True)
    created_by_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)




class OpsAlert(Base):
    """Unified operations alert/event from TACACS, switch, syslog or Nightingale."""

    __tablename__ = "ops_alerts"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    project_id: Mapped[Optional[str]] = mapped_column(ForeignKey("projects.id"), nullable=True, index=True)
    source: Mapped[str] = mapped_column(String(30), default="switch", index=True)
    external_id: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    dedup_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    severity: Mapped[str] = mapped_column(String(20), default="warning", index=True)
    status: Mapped[str] = mapped_column(String(20), default="open", index=True)
    title: Mapped[str] = mapped_column(String(300), default="")
    message: Mapped[str] = mapped_column(Text, default="")
    device_ip: Mapped[str] = mapped_column(String(100), default="", index=True)
    device_id: Mapped[str] = mapped_column(String(200), default="")
    rack_code: Mapped[str] = mapped_column(String(100), default="")
    asset_no: Mapped[str] = mapped_column(String(200), default="")
    link_id: Mapped[str] = mapped_column(String(200), default="")
    assignee: Mapped[str] = mapped_column(String(200), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    raw_json: Mapped[dict] = mapped_column(JSON, default=dict)
    first_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)
    acknowledged_by_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    acknowledged_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    closed_by_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    closed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)


from app.connection_models import ConnectionPlan, ConnectionRevision, DeploymentTask, DeviceLoginRecord  # noqa: E402,F401
