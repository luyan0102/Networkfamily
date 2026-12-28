from __future__ import annotations

from io import BytesIO

from fastapi.testclient import TestClient
from openpyxl import load_workbook

from app.main import app
from tests.conftest import csrf_headers, create_project

API = "/api/v1"


def sample_asset_rack():
    return {
        "idc": {"name": "AL03", "label": "AL03_IDC", "category": "Cloud", "roomAddress": "DC1"},
        "buildings": [{"idcLabel": "AL03_IDC", "label": "AL03_IDC_DC1", "name": "DC1"}],
        "rooms": [{"idcLabel": "AL03_IDC", "buildingLabel": "AL03_IDC_DC1", "roomLabel": "AL03_IDC_DC1_103", "roomName": "103"}],
        "rows": [{"idcLabel": "AL03_IDC", "buildingLabel": "AL03_IDC_DC1", "roomLabel": "AL03_IDC_DC1_103", "rowLabel": "AL03_IDC_DC1_103_A", "rowName": "A"}],
        "racks": [{"idcLabel": "AL03_IDC", "buildingLabel": "AL03_IDC_DC1", "roomLabel": "AL03_IDC_DC1_103", "rowLabel": "AL03_IDC_DC1_103_A", "rackLabel": "AL03_IDC_DC1_103_A_A01", "rackName": "A01", "height": 48, "electricity": "8.8"}],
        "rackSpaces": [{"idcLabel": "AL03_IDC", "buildingLabel": "AL03_IDC_DC1", "roomLabel": "AL03_IDC_DC1_103", "rowLabel": "AL03_IDC_DC1_103_A", "rackLabel": "AL03_IDC_DC1_103_A_A01", "spaceLabel": "AL03_IDC_DC1_103_A_A01_U1", "unit": 1, "deviceType": "SN5610", "category": "M2", "roleCode": "S0"}],
        "counts": {"idc": 1, "buildings": 1, "rooms": 1, "rows": 1, "racks": 1, "rackSpaces": 1},
    }


def sample_layout():
    return {"schema": "aolani.rack-layout/v1", "racks": [{"id": "rack-1", "rackCode": "A01", "power": 8.8}]}


def test_admin_creates_cloud_project_version_snapshot_and_exports_six_tables(client, admin_login):
    project = create_project(client, admin_login, code="AL03")
    created = client.post(
        f"{API}/projects/{project['id']}/project-versions",
        json={
            "name": "AL03 设计快照", "notes": "保存项目时固化机架位快照",
            "source_bom_id": "bom-local-1", "data_hall_id": "DC1-103",
            "layout_json": sample_layout(), "asset_rack_json": sample_asset_rack(),
            "source_bom_json": {"name": "AL03 BOM", "tokens": [{"model": "SN5610", "qty": 10}]},
        },
        headers=csrf_headers(admin_login),
    )
    assert created.status_code == 201, created.text
    version = created.json()
    assert version["version_no"] == 1
    assert version["name"] == "AL03 设计快照"
    assert version["asset_counts"] == {"idc": 1, "buildings": 1, "rooms": 1, "rows": 1, "racks": 1, "rackSpaces": 1}
    assert version["summary_json"]["rack_count"] == 1

    second = client.post(
        f"{API}/projects/{project['id']}/project-versions",
        json={"name": "AL03 v2", "layout_json": sample_layout(), "asset_rack_json": sample_asset_rack()},
        headers=csrf_headers(admin_login),
    )
    assert second.status_code == 201 and second.json()["version_no"] == 2

    listing = client.get(f"{API}/projects/{project['id']}/project-versions").json()
    assert listing["total"] == 2 and [item["version_no"] for item in listing["items"]] == [2, 1]
    detail = client.get(f"{API}/projects/{project['id']}/project-versions/{version['id']}").json()
    assert detail["layout_json"]["racks"][0]["id"] == "rack-1"
    assert detail["source_bom_json"]["tokens"][0]["model"] == "SN5610"

    downloaded = client.get(f"{API}/projects/{project['id']}/project-versions/{version['id']}/assets.xlsx")
    assert downloaded.status_code == 200, downloaded.text
    workbook = load_workbook(BytesIO(downloaded.content))
    assert workbook.sheetnames == ["IDC", "Building", "Room", "Row", "Rack", "RackSpace"]
    assert workbook["RackSpace"]["G2"].value == 1
    assert workbook["RackSpace"]["N2"].value == "S0"
    assert workbook["Rack"]["J2"].value == 48
    logs = client.get(f"{API}/audit-logs", params={"entity_type": "project_version"}).json()["items"]
    assert len(logs) == 2 and all(entry["action"] == "project.version.create" for entry in logs)


def test_project_version_permissions_are_admin_create_delivery_read(client, admin_login):
    project = create_project(client, admin_login, code="AL03-PERM")
    created = client.post(
        f"{API}/projects/{project['id']}/project-versions",
        json={"name": "base", "layout_json": sample_layout(), "asset_rack_json": sample_asset_rack()},
        headers=csrf_headers(admin_login),
    )
    assert created.status_code == 201
    version_id = created.json()["id"]
    user = client.post(
        f"{API}/users",
        json={"username": "viewer-pv", "password": "viewer-password", "roles": ["viewer"]},
        headers=csrf_headers(admin_login),
    ).json()
    with TestClient(app) as viewer:
        login = viewer.post(f"{API}/auth/login", json={"username": "viewer-pv", "password": "viewer-password"}).json()
        assert viewer.get(f"{API}/projects/{project['id']}/project-versions").status_code == 403
        deny_create = viewer.post(
            f"{API}/projects/{project['id']}/project-versions",
            json={"layout_json": sample_layout(), "asset_rack_json": sample_asset_rack()},
            headers=csrf_headers(login),
        )
        assert deny_create.status_code == 403
        grant = client.post(
            f"{API}/permissions/grants",
            json={"subject_type": "user", "subject_id": user["id"], "permission": "delivery:access"},
            headers=csrf_headers(admin_login),
        )
        assert grant.status_code == 201
        assert viewer.get(f"{API}/projects/{project['id']}/project-versions").status_code == 200
        assert viewer.get(f"{API}/projects/{project['id']}/project-versions/{version_id}").status_code == 200
        assert viewer.get(f"{API}/projects/{project['id']}/project-versions/{version_id}/assets.xlsx").status_code == 200
        still_denied = viewer.post(
            f"{API}/projects/{project['id']}/project-versions",
            json={"layout_json": sample_layout(), "asset_rack_json": sample_asset_rack()},
            headers=csrf_headers(login),
        )
        assert still_denied.status_code == 403


def test_project_version_validates_snapshot_shape(client, admin_login):
    project = create_project(client, admin_login, code="AL03-BAD")
    missing_racks = client.post(
        f"{API}/projects/{project['id']}/project-versions",
        json={"layout_json": {"schema": "x"}, "asset_rack_json": sample_asset_rack()},
        headers=csrf_headers(admin_login),
    )
    assert missing_racks.status_code == 422
    bad_snapshot = client.post(
        f"{API}/projects/{project['id']}/project-versions",
        json={"layout_json": sample_layout(), "asset_rack_json": {"idc": {}, "racks": "bad"}},
        headers=csrf_headers(admin_login),
    )
    assert bad_snapshot.status_code == 422


def test_b300_six_table_snapshot_metadata_is_preserved(client, admin_login):
    project = create_project(client, admin_login, code="B300-SIX")
    snapshot = sample_asset_rack()
    snapshot.update({
        "snapshot_version": "b300-six-table/v1", "preliminary": True, "source_platform": "b300",
        "warnings": ["CDU/PDU pending engineering"],
        "planning": {"density": 4, "node_ru": 4, "node_power_kw": 12},
    })
    resp = client.post(
        f"{API}/projects/{project['id']}/project-versions",
        json={"name": "B300 初步六表", "layout_json": sample_layout(), "asset_rack_json": snapshot},
        headers=csrf_headers(admin_login),
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    saved = body["asset_rack_json"]
    assert saved["snapshot_version"] == "b300-six-table/v1"
    assert saved["preliminary"] is True and saved["source_platform"] == "b300"
    assert saved["warnings"] == ["CDU/PDU pending engineering"]
    assert saved["planning"]["node_ru"] == 4
    downloaded = client.get(f"{API}/projects/{project['id']}/project-versions/{body['id']}/assets.xlsx")
    assert downloaded.status_code == 200, downloaded.text
    assert load_workbook(BytesIO(downloaded.content)).sheetnames == ["IDC", "Building", "Room", "Row", "Rack", "RackSpace"]
