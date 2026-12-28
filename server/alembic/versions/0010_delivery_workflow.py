"""Add end-table confirmation, deployment tasks, device login metadata and operations gate.

Revision ID: 0010
Revises: 0009
Create Date: 2026-12-25
"""

from alembic import op
import sqlalchemy as sa

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("connection_revisions") as batch:
        batch.add_column(sa.Column("endtable_confirmed_by_id", sa.String(32), nullable=True))
        batch.add_column(sa.Column("endtable_confirmed_at", sa.DateTime(timezone=True), nullable=True))
        batch.add_column(sa.Column("endtable_confirmed_document_json", sa.JSON(), nullable=True))
        batch.add_column(sa.Column("operations_entered_by_id", sa.String(32), nullable=True))
        batch.add_column(sa.Column("operations_entered_at", sa.DateTime(timezone=True), nullable=True))
    op.create_table(
        "deployment_tasks",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("project_id", sa.String(32), sa.ForeignKey("projects.id"), nullable=False),
        sa.Column("revision_id", sa.String(32), sa.ForeignKey("connection_revisions.id"), nullable=False),
        sa.Column("project_version_id", sa.String(100), nullable=True),
        sa.Column("task_type", sa.String(20), nullable=False),
        sa.Column("task_key", sa.String(200), nullable=False),
        sa.Column("task_name", sa.String(300), nullable=False),
        sa.Column("rack_code", sa.String(100), nullable=False),
        sa.Column("status", sa.String(20), nullable=False, server_default="pending"),
        sa.Column("assignee", sa.String(200), nullable=False, server_default=""),
        sa.Column("notes", sa.Text(), nullable=False, server_default=""),
        sa.Column("photos_json", sa.JSON(), nullable=False),
        sa.Column("payload_json", sa.JSON(), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("revision_id", "task_type", "task_key", name="uq_deployment_task_revision_key"),
    )
    op.create_index("ix_deployment_tasks_project_id", "deployment_tasks", ["project_id"])
    op.create_index("ix_deployment_tasks_revision_id", "deployment_tasks", ["revision_id"])
    op.create_index("ix_deployment_tasks_project_version_id", "deployment_tasks", ["project_version_id"])
    op.create_index("ix_deployment_tasks_status", "deployment_tasks", ["status"])
    op.create_table(
        "device_login_records",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("project_id", sa.String(32), sa.ForeignKey("projects.id"), nullable=False),
        sa.Column("revision_id", sa.String(32), sa.ForeignKey("connection_revisions.id"), nullable=False),
        sa.Column("project_version_id", sa.String(100), nullable=True),
        sa.Column("device_id", sa.String(200), nullable=False),
        sa.Column("device_name", sa.String(300), nullable=False, server_default=""),
        sa.Column("device_kind", sa.String(20), nullable=False, server_default=""),
        sa.Column("rack_code", sa.String(100), nullable=False, server_default=""),
        sa.Column("unit_no", sa.String(50), nullable=False, server_default=""),
        sa.Column("sn", sa.String(200), nullable=False, server_default=""),
        sa.Column("mgmt_ip", sa.String(100), nullable=False, server_default=""),
        sa.Column("oob_ip", sa.String(100), nullable=False, server_default=""),
        sa.Column("login_protocol", sa.String(50), nullable=False, server_default=""),
        sa.Column("port", sa.String(20), nullable=False, server_default=""),
        sa.Column("username", sa.String(200), nullable=False, server_default=""),
        sa.Column("auth_method", sa.String(50), nullable=False, server_default=""),
        sa.Column("credential_ref", sa.String(300), nullable=False, server_default=""),
        sa.Column("connectivity_status", sa.String(20), nullable=False, server_default="pending"),
        sa.Column("auth_status", sa.String(20), nullable=False, server_default="pending"),
        sa.Column("collect_status", sa.String(20), nullable=False, server_default="pending"),
        sa.Column("last_checked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("project_id", "revision_id", "device_id", name="uq_device_login_record"),
    )
    op.create_index("ix_device_login_records_project_id", "device_login_records", ["project_id"])
    op.create_index("ix_device_login_records_revision_id", "device_login_records", ["revision_id"])
    op.create_index("ix_device_login_records_project_version_id", "device_login_records", ["project_version_id"])


def downgrade() -> None:
    op.drop_table("device_login_records")
    op.drop_table("deployment_tasks")
    with op.batch_alter_table("connection_revisions") as batch:
        batch.drop_column("operations_entered_at")
        batch.drop_column("operations_entered_by_id")
        batch.drop_column("endtable_confirmed_document_json")
        batch.drop_column("endtable_confirmed_at")
        batch.drop_column("endtable_confirmed_by_id")
