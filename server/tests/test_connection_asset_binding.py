from __future__ import annotations

import os
import runpy
import subprocess
import sys
from pathlib import Path

import pytest
from sqlalchemy import create_engine, inspect

from app.config import settings
from app.connection_models import ConnectionRevision
from app.database import SessionLocal
from app.models import AssetImportBatch
from app.services.connection_contract import DocumentValidationError
from app.services.connection_workflow import validate_revision_references
from tests.conftest import create_project, csrf_headers

API = "/api/v1"
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def connection_document():
    return {
        "devices": [
            {"id": "switch-a", "kind": "switch", "name": "Leaf A"},
            {"id": "switch-b", "kind": "switch", "name": "Spine B"},
        ],
        "ports": [
            {"id": "a-1", "device_id": "switch-a", "name": "Ethernet1/1", "role": "switch_port"},
            {"id": "b-1", "device_id": "switch-b", "name": "Ethernet1/1", "role": "switch_port"},
        ],
        "links": [
            {
                "id": "fabric-1",
                "name": "Fabric uplink",
                "kind": "switch_interconnect",
                "a": {"device_id": "switch-a", "port_id": "a-1"},
                "b": {"device_id": "switch-b", "port_id": "b-1"},
            },
        ],
    }


def upload_asset_file(client, login, project_id, *, kind="asset-ledger", filename="assets.xlsx"):
    response = client.post(
        f"{API}/projects/{project_id}/files",
        files={"file": (filename, b"asset-ledger workbook", XLSX_MIME)},
        data={"kind": kind},
        headers=csrf_headers(login),
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def new_plan(client, login, project_id):
    response = client.post(
        f"{API}/projects/{project_id}/connection-plans",
        json={"name": "Fabric"},
        headers=csrf_headers(login),
    )
    assert response.status_code == 201, response.text
    return response.json()


def new_revision(client, login, plan_id, body):
    return client.post(
        f"{API}/connection-plans/{plan_id}/revisions",
        json=body,
        headers=csrf_headers(login),
    )


def register_import_batch(project_id, file_id, actor_id):
    with SessionLocal() as db:
        batch = AssetImportBatch(project_id=project_id, file_id=file_id, imported_by_id=actor_id)
        db.add(batch)
        db.commit()
        return batch.id


def asset_binding_error(response):
    assert response.status_code == 422, response.text
    errors = response.json()["detail"]["errors"]
    assert any(item["code"] == "reference" and item["path"] == "reference_asset_file_id" for item in errors)
    assert str(settings.UPLOAD_DIR) not in response.text
    assert "storage_path" not in response.text


def test_0007_migration_adds_nullable_asset_fk_index_reversibly(tmp_path):
    server_dir = Path(__file__).resolve().parents[1]
    migration = runpy.run_path(str(server_dir / "alembic/versions/0007_connection_asset_file.py"))
    assert migration["revision"] == "0007"
    assert migration["down_revision"] == "0006"
    column = ConnectionRevision.__table__.c.reference_asset_file_id
    assert column.nullable is True
    assert column.type.length == 32
    assert {fk.target_fullname for fk in column.foreign_keys} == {"files.id"}
    assert any(index.name == "ix_connection_revisions_reference_asset_file_id" for index in ConnectionRevision.__table__.indexes)

    environment = os.environ.copy()
    environment["DATABASE_URL"] = "sqlite:///" + str(tmp_path / "asset-binding.db")
    environment["UPLOAD_DIR"] = str(tmp_path / "uploads")

    def alembic(*args):
        result = subprocess.run(
            [sys.executable, "-m", "alembic", *args],
            cwd=str(server_dir), env=environment, capture_output=True, text=True,
        )
        assert result.returncode == 0, result.stdout + result.stderr

    alembic("upgrade", "head")
    engine = create_engine(environment["DATABASE_URL"])
    columns = {item["name"]: item for item in inspect(engine).get_columns("connection_revisions")}
    assert columns["reference_asset_file_id"]["nullable"] is True
    foreign = [
        item for item in inspect(engine).get_foreign_keys("connection_revisions")
        if item["constrained_columns"] == ["reference_asset_file_id"]
    ]
    assert len(foreign) == 1 and foreign[0]["referred_table"] == "files"
    indexes = {item["name"]: item for item in inspect(engine).get_indexes("connection_revisions")}
    assert indexes["ix_connection_revisions_reference_asset_file_id"]["column_names"] == ["reference_asset_file_id"]
    engine.dispose()

    alembic("downgrade", "0006")
    engine = create_engine(environment["DATABASE_URL"])
    columns = {item["name"] for item in inspect(engine).get_columns("connection_revisions")}
    indexes = {item["name"] for item in inspect(engine).get_indexes("connection_revisions")}
    assert "reference_asset_file_id" not in columns
    assert "ix_connection_revisions_reference_asset_file_id" not in indexes
    assert {"reference_bom_id", "reference_placement_id"} <= columns
    engine.dispose()


def test_old_create_payload_works_and_summary_exposes_asset_reference(client, admin_login):
    project = create_project(client, admin_login)
    plan = new_plan(client, admin_login, project["id"])
    created = new_revision(client, admin_login, plan["id"], {"document": connection_document()})
    assert created.status_code == 201, created.text
    assert created.json()["reference_asset_file_id"] is None
    assert created.json()["reference_bom_id"] is None
    assert created.json()["reference_placement_id"] is None
    detail = client.get(f"{API}/connection-plans/{plan['id']}")
    assert detail.status_code == 200
    assert detail.json()["latest_revision"]["reference_asset_file_id"] is None


def test_create_binds_same_project_asset_ledger_without_import_batch(client, admin_login):
    project = create_project(client, admin_login)
    asset_id = upload_asset_file(client, admin_login, project["id"])
    plan = new_plan(client, admin_login, project["id"])
    created = new_revision(
        client, admin_login, plan["id"],
        {"document": connection_document(), "reference_asset_file_id": asset_id},
    )
    assert created.status_code == 201, created.text
    revision = created.json()
    assert revision["reference_asset_file_id"] == asset_id
    fetched = client.get(f"{API}/connection-revisions/{revision['id']}")
    assert fetched.status_code == 200
    assert fetched.json()["reference_asset_file_id"] == asset_id


def test_create_rejects_cross_project_missing_and_wrong_kind_asset_file(client, admin_login):
    project = create_project(client, admin_login)
    other = create_project(client, admin_login, name="Other campus", code="NET-002")
    plan = new_plan(client, admin_login, project["id"])
    other_asset = upload_asset_file(client, admin_login, other["id"], filename="other.xlsx")
    attachment = upload_asset_file(client, admin_login, project["id"], kind="attachment", filename="attached.xlsx")
    register_import_batch(project["id"], attachment, admin_login["user"]["id"])
    for asset_id in (other_asset, "missing-asset-file", attachment):
        response = new_revision(
            client, admin_login, plan["id"],
            {"document": connection_document(), "reference_asset_file_id": asset_id},
        )
        asset_binding_error(response)
    with SessionLocal() as db:
        assert db.query(ConnectionRevision).count() == 0

    ledger = upload_asset_file(client, admin_login, project["id"], filename="ledger.xlsx")
    register_import_batch(project["id"], ledger, admin_login["user"]["id"])
    accepted = new_revision(
        client, admin_login, plan["id"],
        {"document": connection_document(), "reference_asset_file_id": ledger},
    )
    assert accepted.status_code == 201, accepted.text
    assert accepted.json()["reference_asset_file_id"] == ledger


def test_clone_inherits_asset_binding_unless_explicitly_overridden(client, admin_login):
    project = create_project(client, admin_login)
    plan = new_plan(client, admin_login, project["id"])
    first_asset = upload_asset_file(client, admin_login, project["id"], filename="first.xlsx")
    second_asset = upload_asset_file(client, admin_login, project["id"], filename="second.xlsx")
    source = new_revision(
        client, admin_login, plan["id"],
        {"document": connection_document(), "reference_asset_file_id": first_asset},
    ).json()
    inherited = new_revision(client, admin_login, plan["id"], {"parent_revision_id": source["id"]})
    assert inherited.status_code == 201, inherited.text
    assert inherited.json()["reference_asset_file_id"] == first_asset
    cleared = new_revision(
        client, admin_login, plan["id"],
        {"parent_revision_id": source["id"], "reference_asset_file_id": None},
    )
    assert cleared.status_code == 201 and cleared.json()["reference_asset_file_id"] is None
    replaced = new_revision(
        client, admin_login, plan["id"],
        {"parent_revision_id": source["id"], "reference_asset_file_id": second_asset},
    )
    assert replaced.status_code == 201 and replaced.json()["reference_asset_file_id"] == second_asset
    fresh = new_revision(client, admin_login, plan["id"], {"document": connection_document()})
    assert fresh.status_code == 201 and fresh.json()["reference_asset_file_id"] is None


def test_draft_patch_sets_keeps_and_clears_asset_binding(client, admin_login):
    project = create_project(client, admin_login)
    asset_id = upload_asset_file(client, admin_login, project["id"])
    wrong_kind = upload_asset_file(client, admin_login, project["id"], kind="attachment", filename="wrong.xlsx")
    plan = new_plan(client, admin_login, project["id"])
    revision = new_revision(client, admin_login, plan["id"], {"document": connection_document()}).json()
    url = f"{API}/connection-revisions/{revision['id']}"
    headers = csrf_headers(admin_login)
    untouched = client.patch(url, json={"expected_lock_version": 0, "notes": "omitted"}, headers=headers)
    assert untouched.status_code == 200 and untouched.json()["reference_asset_file_id"] is None
    rejected = client.patch(url, json={"expected_lock_version": 1, "reference_asset_file_id": wrong_kind}, headers=headers)
    asset_binding_error(rejected)
    bound = client.patch(url, json={"expected_lock_version": 1, "reference_asset_file_id": asset_id}, headers=headers)
    assert bound.status_code == 200, bound.text
    assert bound.json()["reference_asset_file_id"] == asset_id and bound.json()["lock_version"] == 2
    kept = client.patch(url, json={"expected_lock_version": 2, "notes": "document only"}, headers=headers)
    assert kept.status_code == 200 and kept.json()["reference_asset_file_id"] == asset_id
    cleared = client.patch(url, json={"expected_lock_version": 3, "reference_asset_file_id": None}, headers=headers)
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["reference_asset_file_id"] is None and cleared.json()["lock_version"] == 4
    missing = client.patch(url, json={"expected_lock_version": 4, "reference_asset_file_id": "missing"}, headers=headers)
    asset_binding_error(missing)
    current = client.get(url).json()
    assert current["reference_asset_file_id"] is None and current["lock_version"] == 4


def test_published_patch_rejects_asset_binding_change_without_side_effect(client, admin_login):
    project = create_project(client, admin_login)
    asset_id = upload_asset_file(client, admin_login, project["id"])
    other_asset = upload_asset_file(client, admin_login, project["id"], filename="other.xlsx")
    plan = new_plan(client, admin_login, project["id"])
    revision = new_revision(
        client, admin_login, plan["id"],
        {"document": connection_document(), "reference_asset_file_id": asset_id},
    ).json()
    published = client.post(
        f"{API}/connection-revisions/{revision['id']}/publish",
        json={"expected_lock_version": 0}, headers=csrf_headers(admin_login),
    )
    assert published.status_code == 200, published.text
    url = f"{API}/connection-revisions/{revision['id']}"
    for change in ({"reference_asset_file_id": None}, {"reference_asset_file_id": other_asset}):
        rejected = client.patch(url, json={"expected_lock_version": 1, **change}, headers=csrf_headers(admin_login))
        assert rejected.status_code == 409, rejected.text
        after = client.get(url).json()
        assert after["status"] == "published"
        assert after["reference_asset_file_id"] == asset_id
        assert after["lock_version"] == 1


def test_validate_revision_references_asset_argument_is_additive(client, admin_login):
    project = create_project(client, admin_login)
    asset_id = upload_asset_file(client, admin_login, project["id"])
    with SessionLocal() as db:
        validate_revision_references(db, project["id"], None, None)
        validate_revision_references(db, project["id"], None, None, asset_file_id=asset_id)
        with pytest.raises(DocumentValidationError) as caught:
            validate_revision_references(db, project["id"], None, None, "missing")
    assert [(issue.code, issue.path) for issue in caught.value.issues] == [("reference", "reference_asset_file_id")]
