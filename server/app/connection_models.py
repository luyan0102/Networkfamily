from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlalchemy import JSON, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models import new_id, utc_now


class ConnectionPlan(Base):
    """A project-scoped collection of user-defined connection revisions."""

    __tablename__ = "connection_plans"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    lock_version: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_by_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)


class ConnectionRevision(Base):
    """An immutable-when-published complete document and separate field return."""

    __tablename__ = "connection_revisions"
    __table_args__ = (
        UniqueConstraint("plan_id", "revision_no", name="uq_connection_revisions_plan_revision"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    plan_id: Mapped[str] = mapped_column(ForeignKey("connection_plans.id"), index=True)
    revision_no: Mapped[int] = mapped_column(Integer)
    parent_id: Mapped[Optional[str]] = mapped_column(ForeignKey("connection_revisions.id"), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="draft", index=True)
    document_json: Mapped[dict] = mapped_column(JSON, default=dict)
    notes: Mapped[str] = mapped_column(Text, default="")
    reference_bom_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("bom_versions.id"), nullable=True, index=True
    )
    reference_placement_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("placement_versions.id"), nullable=True, index=True
    )
    reference_asset_file_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("files.id"), nullable=True, index=True
    )
    lock_version: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    implementation_json: Mapped[dict] = mapped_column(JSON, default=lambda: {"links": {}})
    implementation_lock_version: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_by_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    published_by_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    published_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    endtable_confirmed_by_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    endtable_confirmed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    endtable_confirmed_document_json: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    operations_entered_by_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    operations_entered_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


class DeploymentTask(Base):
    """Part 3 deployment task per device/link; independent of implementation locks."""

    __tablename__ = "deployment_tasks"
    __table_args__ = (
        UniqueConstraint("revision_id", "task_type", "task_key", name="uq_deployment_task_revision_key"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    revision_id: Mapped[str] = mapped_column(ForeignKey("connection_revisions.id"), index=True)
    project_version_id: Mapped[Optional[str]] = mapped_column(String(100), nullable=True, index=True)
    task_type: Mapped[str] = mapped_column(String(20), default="device")
    task_key: Mapped[str] = mapped_column(String(200))
    task_name: Mapped[str] = mapped_column(String(300), default="")
    rack_code: Mapped[str] = mapped_column(String(100), default="")
    status: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    assignee: Mapped[str] = mapped_column(String(200), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    photos_json: Mapped[list] = mapped_column(JSON, default=list)
    payload_json: Mapped[dict] = mapped_column(JSON, default=dict)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)


class DeviceLoginRecord(Base):
    """Per-device SN + device login metadata; secrets live outside in vault via credential_ref."""

    __tablename__ = "device_login_records"
    __table_args__ = (
        UniqueConstraint("project_id", "revision_id", "device_id", name="uq_device_login_record"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    revision_id: Mapped[str] = mapped_column(ForeignKey("connection_revisions.id"), index=True)
    project_version_id: Mapped[Optional[str]] = mapped_column(String(100), nullable=True, index=True)
    device_id: Mapped[str] = mapped_column(String(200))
    device_name: Mapped[str] = mapped_column(String(300), default="")
    device_kind: Mapped[str] = mapped_column(String(20), default="")
    rack_code: Mapped[str] = mapped_column(String(100), default="")
    unit_no: Mapped[str] = mapped_column(String(50), default="")
    sn: Mapped[str] = mapped_column(String(200), default="")
    mgmt_ip: Mapped[str] = mapped_column(String(100), default="")
    oob_ip: Mapped[str] = mapped_column(String(100), default="")
    login_protocol: Mapped[str] = mapped_column(String(50), default="")
    port: Mapped[str] = mapped_column(String(20), default="")
    username: Mapped[str] = mapped_column(String(200), default="")
    auth_method: Mapped[str] = mapped_column(String(50), default="")
    credential_ref: Mapped[str] = mapped_column(String(300), default="")
    connectivity_status: Mapped[str] = mapped_column(String(20), default="pending")
    auth_status: Mapped[str] = mapped_column(String(20), default="pending")
    collect_status: Mapped[str] = mapped_column(String(20), default="pending")
    last_checked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_error: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)
