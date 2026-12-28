"""Add user-editable connection plans and independent implementation locks.

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-23
"""

from alembic import op
import sqlalchemy as sa

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "connection_plans",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("project_id", sa.String(32), sa.ForeignKey("projects.id"), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("lock_version", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_by_id", sa.String(32), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_connection_plans_project_id", "connection_plans", ["project_id"])
    op.create_index("ix_connection_plans_created_by_id", "connection_plans", ["created_by_id"])
    op.create_table(
        "connection_revisions",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("plan_id", sa.String(32), sa.ForeignKey("connection_plans.id"), nullable=False),
        sa.Column("revision_no", sa.Integer(), nullable=False),
        sa.Column("parent_id", sa.String(32), sa.ForeignKey("connection_revisions.id"), nullable=True),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("document_json", sa.JSON(), nullable=False),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("reference_bom_id", sa.String(32), sa.ForeignKey("bom_versions.id"), nullable=True),
        sa.Column("reference_placement_id", sa.String(32), sa.ForeignKey("placement_versions.id"), nullable=True),
        sa.Column("lock_version", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("implementation_json", sa.JSON(), nullable=False),
        sa.Column("implementation_lock_version", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_by_id", sa.String(32), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("published_by_id", sa.String(32), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("plan_id", "revision_no", name="uq_connection_revisions_plan_revision"),
    )
    for columns in (
        ("plan_id",), ("status",), ("created_by_id",),
        ("reference_bom_id",), ("reference_placement_id",),
    ):
        op.create_index("ix_connection_revisions_" + columns[0], "connection_revisions", columns)


def downgrade() -> None:
    op.drop_table("connection_revisions")
    op.drop_table("connection_plans")
