from alembic import op
import sqlalchemy as sa

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "bom_versions",
        sa.Column("id", sa.String(length=32), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id"), nullable=False),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("parent_id", sa.String(length=32), nullable=True),
        sa.Column("source_type", sa.String(length=30), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("file_id", sa.String(length=32), sa.ForeignKey("files.id"), nullable=True),
        sa.Column("engine_profile", sa.String(length=100), nullable=True),
        sa.Column("input_json", sa.JSON(), nullable=False),
        sa.Column("summary_json", sa.JSON(), nullable=False),
        sa.Column("meta_json", sa.JSON(), nullable=False),
        sa.Column("created_by_id", sa.String(length=32), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("confirmed_by_id", sa.String(length=32), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("project_id", "version_no", name="uq_bom_versions_project_version"),
    )
    op.create_index("ix_bom_versions_project_id", "bom_versions", ["project_id"])
    op.create_index("ix_bom_versions_status", "bom_versions", ["status"])
    op.create_index("ix_bom_versions_created_by_id", "bom_versions", ["created_by_id"])

    op.create_table(
        "bom_rows",
        sa.Column("id", sa.String(length=32), primary_key=True),
        sa.Column(
            "bom_version_id",
            sa.String(length=32),
            sa.ForeignKey("bom_versions.id"),
            nullable=False,
        ),
        sa.Column("row_no", sa.Integer(), nullable=False),
        sa.Column("section", sa.String(length=200), nullable=False),
        sa.Column("subsection", sa.String(length=200), nullable=False),
        sa.Column("role", sa.String(length=100), nullable=False),
        sa.Column("model", sa.String(length=300), nullable=False),
        sa.Column("opn", sa.String(length=200), nullable=False),
        sa.Column("mlnx_opn", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("qty", sa.Float(), nullable=False),
        sa.Column("unit", sa.String(length=50), nullable=False),
        sa.Column("type", sa.String(length=100), nullable=False),
        sa.Column("u_height", sa.Integer(), nullable=True),
        sa.Column("power_w", sa.Float(), nullable=True),
        sa.Column("comment", sa.Text(), nullable=False),
        sa.Column("source_row", sa.Integer(), nullable=True),
        sa.Column("confidence", sa.Float(), nullable=True),
        sa.Column("extra_json", sa.JSON(), nullable=False),
    )
    op.create_index("ix_bom_rows_bom_version_id", "bom_rows", ["bom_version_id"])

    op.create_table(
        "bom_parse_jobs",
        sa.Column("id", sa.String(length=32), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id"), nullable=False),
        sa.Column("file_id", sa.String(length=32), sa.ForeignKey("files.id"), nullable=True),
        sa.Column(
            "bom_version_id",
            sa.String(length=32),
            sa.ForeignKey("bom_versions.id"),
            nullable=True,
        ),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("engine", sa.String(length=80), nullable=False),
        sa.Column("llm_used", sa.Boolean(), nullable=False),
        sa.Column("llm_model", sa.String(length=120), nullable=True),
        sa.Column("summary_json", sa.JSON(), nullable=False),
        sa.Column("issues_json", sa.JSON(), nullable=False),
        sa.Column("raw_output_json", sa.JSON(), nullable=False),
        sa.Column("created_by_id", sa.String(length=32), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_bom_parse_jobs_project_id", "bom_parse_jobs", ["project_id"])
    op.create_index("ix_bom_parse_jobs_bom_version_id", "bom_parse_jobs", ["bom_version_id"])
    op.create_index("ix_bom_parse_jobs_status", "bom_parse_jobs", ["status"])
    op.create_index("ix_bom_parse_jobs_created_by_id", "bom_parse_jobs", ["created_by_id"])

    op.create_table(
        "bom_parse_questions",
        sa.Column("id", sa.String(length=32), primary_key=True),
        sa.Column("job_id", sa.String(length=32), sa.ForeignKey("bom_parse_jobs.id"), nullable=False),
        sa.Column(
            "bom_version_id",
            sa.String(length=32),
            sa.ForeignKey("bom_versions.id"),
            nullable=True,
        ),
        sa.Column("field_key", sa.String(length=300), nullable=False),
        sa.Column("question", sa.Text(), nullable=False),
        sa.Column("options_json", sa.JSON(), nullable=False),
        sa.Column("answer", sa.Text(), nullable=True),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("answered_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("answered_by_id", sa.String(length=32), sa.ForeignKey("users.id"), nullable=True),
    )
    op.create_index("ix_bom_parse_questions_job_id", "bom_parse_questions", ["job_id"])
    op.create_index("ix_bom_parse_questions_bom_version_id", "bom_parse_questions", ["bom_version_id"])
    op.create_index("ix_bom_parse_questions_status", "bom_parse_questions", ["status"])

    op.create_table(
        "data_halls",
        sa.Column("id", sa.String(length=32), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id"), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("hall_code", sa.String(length=100), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("data_json", sa.JSON(), nullable=False),
        sa.Column("created_by_id", sa.String(length=32), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_data_halls_project_id", "data_halls", ["project_id"])
    op.create_index("ix_data_halls_status", "data_halls", ["status"])
    op.create_index("ix_data_halls_created_by_id", "data_halls", ["created_by_id"])

    op.create_table(
        "placement_plans",
        sa.Column("id", sa.String(length=32), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id"), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("kind", sa.String(length=30), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column(
            "bom_version_id",
            sa.String(length=32),
            sa.ForeignKey("bom_versions.id"),
            nullable=True,
        ),
        sa.Column("created_by_id", sa.String(length=32), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_placement_plans_project_id", "placement_plans", ["project_id"])
    op.create_index("ix_placement_plans_created_by_id", "placement_plans", ["created_by_id"])

    op.create_table(
        "placement_versions",
        sa.Column("id", sa.String(length=32), primary_key=True),
        sa.Column(
            "plan_id", sa.String(length=32), sa.ForeignKey("placement_plans.id"), nullable=False
        ),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("parent_id", sa.String(length=32), nullable=True),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column(
            "bom_version_id",
            sa.String(length=32),
            sa.ForeignKey("bom_versions.id"),
            nullable=True,
        ),
        sa.Column(
            "data_hall_id",
            sa.String(length=32),
            sa.ForeignKey("data_halls.id"),
            nullable=True,
        ),
        sa.Column("layout_json", sa.JSON(), nullable=False),
        sa.Column("validation_json", sa.JSON(), nullable=False),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("created_by_id", sa.String(length=32), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("confirmed_by_id", sa.String(length=32), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("plan_id", "version_no", name="uq_placement_versions_plan_version"),
    )
    op.create_index("ix_placement_versions_plan_id", "placement_versions", ["plan_id"])
    op.create_index("ix_placement_versions_status", "placement_versions", ["status"])
    op.create_index("ix_placement_versions_created_by_id", "placement_versions", ["created_by_id"])

    op.create_table(
        "assets",
        sa.Column("id", sa.String(length=32), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id"), nullable=False),
        sa.Column("asset_no", sa.String(length=100), nullable=False),
        sa.Column("model", sa.String(length=300), nullable=False),
        sa.Column("model_key", sa.String(length=100), nullable=False),
        sa.Column("asset_seq", sa.Integer(), nullable=False),
        sa.Column("role", sa.String(length=100), nullable=False),
        sa.Column("u_height", sa.Integer(), nullable=True),
        sa.Column("serial_no", sa.String(length=200), nullable=False),
        sa.Column("asset_tag", sa.String(length=200), nullable=False),
        sa.Column("owner", sa.String(length=200), nullable=False),
        sa.Column("status", sa.String(length=30), nullable=False),
        sa.Column("hall_id", sa.String(length=100), nullable=False),
        sa.Column("row_id", sa.String(length=100), nullable=False),
        sa.Column("rack_code", sa.String(length=100), nullable=False),
        sa.Column("su", sa.String(length=50), nullable=False),
        sa.Column("u_start", sa.Integer(), nullable=True),
        sa.Column("u_end", sa.Integer(), nullable=True),
        sa.Column("mgmt_ip", sa.String(length=100), nullable=False),
        sa.Column("biz_ip", sa.String(length=200), nullable=False),
        sa.Column("ports_json", sa.JSON(), nullable=False),
        sa.Column("purchase_date", sa.String(length=30), nullable=False),
        sa.Column("warranty_until", sa.String(length=30), nullable=False),
        sa.Column("source_key", sa.String(length=300), nullable=False),
        sa.Column(
            "source_placement_version_id",
            sa.String(length=32),
            sa.ForeignKey("placement_versions.id"),
            nullable=True,
        ),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("model_key", "asset_seq", name="uq_assets_model_seq"),
        sa.UniqueConstraint("asset_no", name="uq_assets_asset_no"),
    )
    op.create_index("ix_assets_project_id", "assets", ["project_id"])
    op.create_index("ix_assets_asset_no", "assets", ["asset_no"])
    op.create_index("ix_assets_model_key", "assets", ["model_key"])
    op.create_index("ix_assets_serial_no", "assets", ["serial_no"])
    op.create_index("ix_assets_status", "assets", ["status"])
    op.create_index("ix_assets_rack_code", "assets", ["rack_code"])
    op.create_index("ix_assets_source_key", "assets", ["source_key"])
    op.create_index("ix_assets_source_placement_version_id", "assets", ["source_placement_version_id"])

    op.create_table(
        "asset_counters",
        sa.Column("model_key", sa.String(length=100), primary_key=True),
        sa.Column("next_seq", sa.Integer(), nullable=False),
    )

    op.create_table(
        "asset_import_batches",
        sa.Column("id", sa.String(length=32), primary_key=True),
        sa.Column("project_id", sa.String(length=32), sa.ForeignKey("projects.id"), nullable=False),
        sa.Column("file_id", sa.String(length=32), sa.ForeignKey("files.id"), nullable=True),
        sa.Column("status", sa.String(length=30), nullable=False),
        sa.Column("matched_count", sa.Integer(), nullable=False),
        sa.Column("updated_count", sa.Integer(), nullable=False),
        sa.Column("error_count", sa.Integer(), nullable=False),
        sa.Column("errors_json", sa.JSON(), nullable=False),
        sa.Column("imported_by_id", sa.String(length=32), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_asset_import_batches_project_id", "asset_import_batches", ["project_id"])
    op.create_index("ix_asset_import_batches_imported_by_id", "asset_import_batches", ["imported_by_id"])

    op.create_table(
        "asset_change_logs",
        sa.Column("id", sa.String(length=32), primary_key=True),
        sa.Column("asset_id", sa.String(length=32), sa.ForeignKey("assets.id"), nullable=False),
        sa.Column(
            "batch_id",
            sa.String(length=32),
            sa.ForeignKey("asset_import_batches.id"),
            nullable=True,
        ),
        sa.Column("field", sa.String(length=100), nullable=False),
        sa.Column("old_value", sa.Text(), nullable=True),
        sa.Column("new_value", sa.Text(), nullable=True),
        sa.Column("changed_by_id", sa.String(length=32), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("changed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("reason", sa.String(length=300), nullable=False),
    )
    op.create_index("ix_asset_change_logs_asset_id", "asset_change_logs", ["asset_id"])
    op.create_index("ix_asset_change_logs_batch_id", "asset_change_logs", ["batch_id"])

    op.create_table(
        "tacacs_devices",
        sa.Column("id", sa.String(length=32), primary_key=True),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("address", sa.String(length=100), nullable=False),
        sa.Column("profiles_json", sa.JSON(), nullable=False),
        sa.Column("source", sa.String(length=200), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("name", name="uq_tacacs_devices_name"),
    )
    op.create_index("ix_tacacs_devices_name", "tacacs_devices", ["name"])

    op.create_table(
        "tacacs_accounts",
        sa.Column("id", sa.String(length=32), primary_key=True),
        sa.Column("username", sa.String(length=200), nullable=False),
        sa.Column("profiles_json", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(length=30), nullable=False),
        sa.Column("last_auth_result", sa.String(length=50), nullable=False),
        sa.Column("last_auth_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("username", name="uq_tacacs_accounts_username"),
    )
    op.create_index("ix_tacacs_accounts_username", "tacacs_accounts", ["username"])

    op.create_table(
        "tacacs_audit_events",
        sa.Column("id", sa.String(length=32), primary_key=True),
        sa.Column("event_time", sa.DateTime(timezone=True), nullable=False),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("device_ip", sa.String(length=100), nullable=False),
        sa.Column("username", sa.String(length=200), nullable=False),
        sa.Column("port", sa.String(length=100), nullable=False),
        sa.Column("client_ip", sa.String(length=100), nullable=False),
        sa.Column("profile", sa.String(length=200), nullable=False),
        sa.Column("category", sa.String(length=20), nullable=False),
        sa.Column("result", sa.String(length=50), nullable=False),
        sa.Column("service", sa.String(length=80), nullable=False),
        sa.Column("command", sa.Text(), nullable=False),
        sa.Column("risk_level", sa.String(length=20), nullable=False),
        sa.Column("raw_line", sa.Text(), nullable=False),
        sa.Column("is_simulation", sa.Boolean(), nullable=False),
        sa.Column("source_file", sa.String(length=255), nullable=False),
        sa.Column("dedup_hash", sa.String(length=64), nullable=False),
        sa.UniqueConstraint("dedup_hash", name="uq_tacacs_audit_events_dedup_hash"),
    )
    op.create_index("ix_tacacs_audit_events_event_time", "tacacs_audit_events", ["event_time"])
    op.create_index("ix_tacacs_audit_events_device_ip", "tacacs_audit_events", ["device_ip"])
    op.create_index("ix_tacacs_audit_events_username", "tacacs_audit_events", ["username"])
    op.create_index("ix_tacacs_audit_events_category", "tacacs_audit_events", ["category"])
    op.create_index("ix_tacacs_audit_events_risk_level", "tacacs_audit_events", ["risk_level"])
    op.create_index("ix_tacacs_audit_events_dedup_hash", "tacacs_audit_events", ["dedup_hash"])


def downgrade() -> None:
    for table in (
        "tacacs_audit_events",
        "tacacs_accounts",
        "tacacs_devices",
        "asset_change_logs",
        "asset_import_batches",
        "asset_counters",
        "assets",
        "placement_versions",
        "placement_plans",
        "data_halls",
        "bom_parse_questions",
        "bom_parse_jobs",
        "bom_rows",
        "bom_versions",
    ):
        op.drop_table(table)
