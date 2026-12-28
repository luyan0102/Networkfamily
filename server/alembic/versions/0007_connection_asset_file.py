"""Bind connection revisions to project asset-ledger documents.

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-23
"""

from alembic import op
import sqlalchemy as sa

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None

ASSET_INDEX = "ix_connection_revisions_reference_asset_file_id"
ASSET_FK = "fk_connection_revisions_reference_asset_file_id_files"


def upgrade() -> None:
    with op.batch_alter_table("connection_revisions") as batch_op:
        batch_op.add_column(sa.Column("reference_asset_file_id", sa.String(32), nullable=True))
        batch_op.create_foreign_key(ASSET_FK, "files", ["reference_asset_file_id"], ["id"])
        batch_op.create_index(ASSET_INDEX, ["reference_asset_file_id"])


def downgrade() -> None:
    with op.batch_alter_table("connection_revisions") as batch_op:
        batch_op.drop_index(ASSET_INDEX)
        batch_op.drop_constraint(ASSET_FK, type_="foreignkey")
        batch_op.drop_column("reference_asset_file_id")
