"""Add unified operations alerts for dashboard and alert handling.

Revision ID: 0011
Revises: 0010
Create Date: 2026-12-25
"""

from alembic import op
import sqlalchemy as sa

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "ops_alerts",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("project_id", sa.String(32), sa.ForeignKey("projects.id"), nullable=True),
        sa.Column("source", sa.String(30), nullable=False, server_default="switch"),
        sa.Column("external_id", sa.String(200), nullable=True),
        sa.Column("dedup_hash", sa.String(64), nullable=False),
        sa.Column("severity", sa.String(20), nullable=False, server_default="warning"),
        sa.Column("status", sa.String(20), nullable=False, server_default="open"),
        sa.Column("title", sa.String(300), nullable=False, server_default=""),
        sa.Column("message", sa.Text(), nullable=False, server_default=""),
        sa.Column("device_ip", sa.String(100), nullable=False, server_default=""),
        sa.Column("device_id", sa.String(200), nullable=False, server_default=""),
        sa.Column("rack_code", sa.String(100), nullable=False, server_default=""),
        sa.Column("asset_no", sa.String(200), nullable=False, server_default=""),
        sa.Column("link_id", sa.String(200), nullable=False, server_default=""),
        sa.Column("assignee", sa.String(200), nullable=False, server_default=""),
        sa.Column("notes", sa.Text(), nullable=False, server_default=""),
        sa.Column("raw_json", sa.JSON(), nullable=False),
        sa.Column("first_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("acknowledged_by_id", sa.String(32), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("acknowledged_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("closed_by_id", sa.String(32), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("dedup_hash", name="uq_ops_alerts_dedup_hash"),
    )
    for col in ("project_id", "source", "severity", "status", "device_ip", "first_seen_at", "last_seen_at"):
        op.create_index(f"ix_ops_alerts_{col}", "ops_alerts", [col])
    op.create_index("ix_ops_alerts_dedup_hash", "ops_alerts", ["dedup_hash"], unique=True)


def downgrade() -> None:
    op.drop_table("ops_alerts")
