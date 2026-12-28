"""add optimistic lock version to placement versions

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-21
"""

from alembic import op
import sqlalchemy as sa

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "placement_versions",
        sa.Column("lock_version", sa.Integer(), nullable=False, server_default="0"),
    )


def downgrade() -> None:
    op.drop_column("placement_versions", "lock_version")
