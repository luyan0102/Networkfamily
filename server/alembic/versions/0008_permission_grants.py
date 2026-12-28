"""Add role/user permission grants for independent delivery and ops configuration access.

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-25
"""

from alembic import op
import sqlalchemy as sa

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "permission_grants",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("subject_type", sa.String(20), nullable=False),
        sa.Column("subject_id", sa.String(100), nullable=False),
        sa.Column("permission", sa.String(100), nullable=False),
        sa.Column("created_by_id", sa.String(32), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("subject_type", "subject_id", "permission", name="uq_permission_grant"),
    )
    op.create_index("ix_permission_grants_subject_type", "permission_grants", ["subject_type"])
    op.create_index("ix_permission_grants_subject_id", "permission_grants", ["subject_id"])
    op.create_index("ix_permission_grants_permission", "permission_grants", ["permission"])
    op.create_index("ix_permission_grants_created_by_id", "permission_grants", ["created_by_id"])


def downgrade() -> None:
    op.drop_table("permission_grants")
