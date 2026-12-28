"""Add cloud project version snapshots and project planning stage.

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-25
"""

from alembic import op
import sqlalchemy as sa

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("projects") as batch:
        batch.add_column(sa.Column("stage", sa.String(20), nullable=False, server_default="planning"))
    op.create_index("ix_projects_stage", "projects", ["stage"])
    op.create_table(
        "project_versions",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("project_id", sa.String(32), sa.ForeignKey("projects.id"), nullable=False),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("stage", sa.String(20), nullable=False, server_default="planning"),
        sa.Column("source_bom_id", sa.String(100), nullable=True),
        sa.Column("data_hall_id", sa.String(100), nullable=True),
        sa.Column("layout_json", sa.JSON(), nullable=False),
        sa.Column("asset_rack_json", sa.JSON(), nullable=False),
        sa.Column("source_bom_json", sa.JSON(), nullable=False),
        sa.Column("summary_json", sa.JSON(), nullable=False),
        sa.Column("created_by_id", sa.String(32), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("project_id", "version_no", name="uq_project_versions_project_version"),
    )
    op.create_index("ix_project_versions_project_id", "project_versions", ["project_id"])
    op.create_index("ix_project_versions_stage", "project_versions", ["stage"])
    op.create_index("ix_project_versions_source_bom_id", "project_versions", ["source_bom_id"])
    op.create_index("ix_project_versions_data_hall_id", "project_versions", ["data_hall_id"])
    op.create_index("ix_project_versions_created_by_id", "project_versions", ["created_by_id"])


def downgrade() -> None:
    op.drop_table("project_versions")
    with op.batch_alter_table("projects") as batch:
        batch.drop_index("ix_projects_stage")
        batch.drop_column("stage")
