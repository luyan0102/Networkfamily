from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

from sqlalchemy import create_engine, inspect


def test_initial_migration_upgrade_and_downgrade(tmp_path):
    server_dir = Path(__file__).resolve().parents[1]
    database_path = tmp_path / "migration.db"
    environment = os.environ.copy()
    environment["DATABASE_URL"] = "sqlite:///" + str(database_path)
    environment["UPLOAD_DIR"] = str(tmp_path / "uploads")
    upgrade = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=str(server_dir),
        env=environment,
        capture_output=True,
        text=True,
    )
    assert upgrade.returncode == 0, upgrade.stdout + upgrade.stderr
    migration_engine = create_engine(environment["DATABASE_URL"])
    tables = set(inspect(migration_engine).get_table_names())
    assert {"users", "projects", "project_members", "files", "audit_logs"} <= tables
    assert {"connection_plans", "connection_revisions", "permission_grants", "project_versions", "deployment_tasks", "device_login_records", "ops_alerts"} <= tables
    columns = {item["name"]: item for item in inspect(migration_engine).get_columns("connection_revisions")}
    assert {"reference_bom_id", "reference_placement_id", "reference_asset_file_id"} <= set(columns)
    assert columns["reference_bom_id"]["nullable"] is True
    assert columns["reference_placement_id"]["nullable"] is True
    assert columns["reference_asset_file_id"]["nullable"] is True
    revision = __import__("runpy").run_path(str(server_dir / "alembic/versions/0006_connection_plans.py"))
    assert revision["revision"] == "0006"
    assert revision["down_revision"] == "0005"
    asset_revision = __import__("runpy").run_path(str(server_dir / "alembic/versions/0007_connection_asset_file.py"))
    assert asset_revision["revision"] == "0007"
    assert asset_revision["down_revision"] == "0006"
    permission_revision = __import__("runpy").run_path(str(server_dir / "alembic/versions/0008_permission_grants.py"))
    assert permission_revision["revision"] == "0008"
    assert permission_revision["down_revision"] == "0007"
    project_version_revision = __import__("runpy").run_path(str(server_dir / "alembic/versions/0009_project_versions.py"))
    assert project_version_revision["revision"] == "0009"
    assert project_version_revision["down_revision"] == "0008"
    assert "stage" in {item["name"] for item in inspect(migration_engine).get_columns("projects")}
    delivery_revision = __import__("runpy").run_path(str(server_dir / "alembic/versions/0010_delivery_workflow.py"))
    assert delivery_revision["revision"] == "0010"
    assert delivery_revision["down_revision"] == "0009"
    revision_columns = {item["name"] for item in inspect(migration_engine).get_columns("connection_revisions")}
    assert {"endtable_confirmed_at", "endtable_confirmed_by_id", "endtable_confirmed_document_json"} <= revision_columns
    alert_revision = __import__("runpy").run_path(str(server_dir / "alembic/versions/0011_ops_alerts.py"))
    assert alert_revision["revision"] == "0011"
    assert alert_revision["down_revision"] == "0010"
    assert {"id", "source", "severity", "status", "dedup_hash", "last_seen_at"} <= {item["name"] for item in inspect(migration_engine).get_columns("ops_alerts")}
    grant_columns = {item["name"] for item in inspect(migration_engine).get_columns("permission_grants")}
    assert {"subject_type", "subject_id", "permission"} <= grant_columns
    indexes = {item["name"]: item for item in inspect(migration_engine).get_indexes("connection_revisions")}
    assert indexes["ix_connection_revisions_reference_asset_file_id"]["column_names"] == ["reference_asset_file_id"]
    migration_engine.dispose()

    downgrade = subprocess.run(
        [sys.executable, "-m", "alembic", "downgrade", "base"],
        cwd=str(server_dir),
        env=environment,
        capture_output=True,
        text=True,
    )
    assert downgrade.returncode == 0, downgrade.stdout + downgrade.stderr
