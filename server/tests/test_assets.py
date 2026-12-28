from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timezone
from io import BytesIO

from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook

from app.database import SessionLocal
from app.main import app
from app.models import (
    Asset,
    AssetChangeLog,
    AuditLog,
    DataHall,
    PlacementPlan,
    PlacementVersion,
)
from tests.conftest import create_project, csrf_headers


def sample_layout():
    return {
        "data_hall": {"hall_code": "H01", "name": "Hall one"},
        "racks": [
            {
                "rack_code": "A01",
                "rack_type": "network",
                "row_id": "R1",
                "su": "SU1",
                "components": [
                    {"role": "Leaf", "model": "SN5610", "qty": 2},
                    {"role": "Border", "model": "SN4700", "qty": 1},
                ],
            },
            {
                "rack_code": "B01",
                "rack_type": "compute",
                "row_id": "R2",
                "su": "SU2",
                "components": [{"role": "GPU", "model": "GB300 NVL72", "qty": 1}],
            },
        ],
    }


def make_version(project_id, actor_id, layout=None, status="confirmed", plan_id=None):
    layout = deepcopy(layout or sample_layout())
    db = SessionLocal()
    try:
        hall = DataHall(
            project_id=project_id,
            name="Hall one",
            hall_code="H01",
            data_json={},
            created_by_id=actor_id,
        )
        if plan_id is None:
            plan = PlacementPlan(
                project_id=project_id,
                name="Asset test plan",
                created_by_id=actor_id,
            )
            db.add(plan)
            db.flush()
            plan_id = plan.id
            version_no = 1
        else:
            version_no = db.query(PlacementVersion).filter(PlacementVersion.plan_id == plan_id).count() + 1
        version = PlacementVersion(
            plan_id=plan_id,
            version_no=version_no,
            status=status,
            layout_json=layout,
            created_by_id=actor_id,
            confirmed_by_id=actor_id if status == "confirmed" else None,
            confirmed_at=datetime.now(timezone.utc) if status == "confirmed" else None,
        )
        if plan_id and not db.query(PlacementVersion).filter(PlacementVersion.plan_id == plan_id).count():
            db.add(hall)
            version.data_hall_id = hall.id
        db.add(version)
        db.commit()
        return {"id": version.id, "plan_id": plan_id, "layout": layout}
    finally:
        db.close()


def sync(client, login, version_id):
    return client.post(
        f"/api/v1/placement-versions/{version_id}/assets:sync",
        headers=csrf_headers(login),
    )


def setup_assets(client, login):
    project = create_project(client, login)
    version = make_version(project["id"], login["user"]["id"])
    response = sync(client, login, version["id"])
    assert response.status_code == 200, response.text
    assert response.json()["created"] == 4
    assert response.json()["total"] == 4
    return project, version


def exported_workbook(client, project_id):
    response = client.get("/api/v1/assets/export.xlsx", params={"project_id": project_id})
    assert response.status_code == 200, response.text
    assert response.content.startswith(b"PK")
    assert "assets-" + project_id + ".xlsx" in response.headers["content-disposition"]
    return load_workbook(BytesIO(response.content))


def workbook_bytes(workbook):
    output = BytesIO()
    workbook.save(output)
    workbook.close()
    return output.getvalue()


def import_workbook(client, login, project_id, content, filename="assets.xlsx"):
    return client.post(
        "/api/v1/assets/import",
        data={"project_id": project_id},
        files={
            "file": (
                filename,
                content,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
        headers=csrf_headers(login),
    )


def test_sync_creates_stable_model_numbers_and_u_heights(client, admin_login):
    project, version = setup_assets(client, admin_login)

    response = client.get(f"/api/v1/projects/{project['id']}/assets")

    assert response.status_code == 200
    body = response.json()
    assert body["total"] == 4
    assets = {item["asset_no"]: item for item in body["items"]}
    assert set(assets) == {"SN5610-0001", "SN5610-0002", "SN4700-0001", "GB300NVL72-0001"}
    assert [assets[asset_no]["u_height"] for asset_no in ("SN5610-0001", "SN4700-0001", "GB300NVL72-0001")] == [2, 1, 48]
    assert all(item["status"] == "pending" for item in assets.values())
    assert assets["SN5610-0001"]["rack_code"] == "A01"
    assert assets["SN5610-0001"]["hall_id"] == "H01"
    assert assets["GB300NVL72-0001"]["model_key"] == "GB300NVL72"
    assert assets["SN5610-0001"]["source_placement_version_id"] == version["id"]


def test_sync_is_idempotent_for_same_version(client, admin_login):
    project, version = setup_assets(client, admin_login)

    response = sync(client, admin_login, version["id"])

    assert response.status_code == 200
    assert response.json() == {
        "created": 0,
        "updated": 0,
        "removed": 0,
        "total": 4,
        "version_id": version["id"],
    }
    assert client.get(f"/api/v1/projects/{project['id']}/assets").json()["total"] == 4


def test_sync_preserves_identity_and_logs_location_changes(client, admin_login):
    project, original = setup_assets(client, admin_login)
    before = client.get(f"/api/v1/projects/{project['id']}/assets").json()["items"]
    original_asset = next(item for item in before if item["asset_no"] == "SN5610-0001")
    moved_layout = deepcopy(original["layout"])
    moved_layout["data_hall"]["hall_code"] = "H02"
    moved_layout["racks"][0]["row_id"] = "R9"
    moved = make_version(project["id"], admin_login["user"]["id"], moved_layout, plan_id=original["plan_id"])

    response = sync(client, admin_login, moved["id"])

    assert response.status_code == 200
    assert response.json()["created"] == 0
    assert response.json()["removed"] == 0
    detail = client.get(f"/api/v1/assets/{original_asset['id']}").json()
    assert detail["asset_no"] == "SN5610-0001"
    assert detail["hall_id"] == "H02"
    assert detail["row_id"] == "R9"
    assert detail["source_placement_version_id"] == moved["id"]
    assert any(entry["field"] == "row_id" and entry["reason"] == "placement sync" for entry in detail["history"])


def test_sync_marks_assets_missing_from_new_snapshot_removed(client, admin_login):
    project, original = setup_assets(client, admin_login)
    layout = deepcopy(original["layout"])
    removed_asset_no = "GB300NVL72-0001"
    layout["racks"] = layout["racks"][:1]
    version = make_version(project["id"], admin_login["user"]["id"], layout, plan_id=original["plan_id"])

    response = sync(client, admin_login, version["id"])

    assert response.status_code == 200
    assert response.json()["removed"] == 1
    assets = client.get(f"/api/v1/projects/{project['id']}/assets").json()["items"]
    removed = next(item for item in assets if item["asset_no"] == removed_asset_no)
    assert removed["status"] == "removed"


def test_sync_rejects_draft_version_and_supports_rack_assets(client, admin_login):
    project = create_project(client, admin_login)
    draft = make_version(project["id"], admin_login["user"]["id"], status="draft")

    draft_response = sync(client, admin_login, draft["id"])

    assert draft_response.status_code == 409
    assert draft_response.json()["detail"] == "请先确认落位版本"
    rack_layout = {
        "data_hall": {"name": "Named hall"},
        "racks": [{"rack_code": "Z01", "rack_type": "Network Rack", "model": "SN5600", "ru": 48, "components": []}],
    }
    confirmed = make_version(project["id"], admin_login["user"]["id"], rack_layout)
    response = sync(client, admin_login, confirmed["id"])
    assert response.status_code == 200
    asset = client.get(f"/api/v1/projects/{project['id']}/assets").json()["items"][0]
    assert asset["asset_no"] == "SN5600-0001"
    assert asset["role"] == "Network Rack"
    assert asset["u_height"] == 48
    assert asset["hall_id"] == "Named hall"


def test_list_filters_manual_edit_history_and_validation(client, admin_login):
    project, _ = setup_assets(client, admin_login)

    filtered = client.get(
        f"/api/v1/projects/{project['id']}/assets",
        params={"model": "SN5610", "role": "Leaf", "rack_code": "A01", "hall_id": "H01", "status": "pending", "q": "5610", "limit": 1, "offset": 1},
    )

    assert filtered.status_code == 200
    assert filtered.json()["total"] == 2
    assert len(filtered.json()["items"]) == 1
    asset_id = filtered.json()["items"][0]["id"]
    headers = csrf_headers(admin_login)
    invalid = client.patch(f"/api/v1/assets/{asset_id}", json={"status": "broken"}, headers=headers)
    assert invalid.status_code == 400
    updated = client.patch(
        f"/api/v1/assets/{asset_id}",
        json={"serial_no": "SERIAL-1", "owner": "Operations", "status": "in_stock", "u_start": 4, "u_end": 5},
        headers=headers,
    )
    assert updated.status_code == 200
    assert updated.json()["serial_no"] == "SERIAL-1"
    detail = client.get(f"/api/v1/assets/{asset_id}").json()
    assert {entry["field"] for entry in detail["history"]} == {"serial_no", "owner", "status", "u_start", "u_end"}
    history = client.get(f"/api/v1/assets/{asset_id}/history").json()
    assert history["total"] == 5
    assert all(entry["reason"] == "manual edit" for entry in history["items"])
    db = SessionLocal()
    try:
        assert db.query(AuditLog).filter(AuditLog.action == "asset.update", AuditLog.entity_id == asset_id).count() == 1
    finally:
        db.close()


def test_patch_accepts_null_text_fields_and_clears_them(client, admin_login):
    project, _ = setup_assets(client, admin_login)
    asset_id = client.get(f"/api/v1/projects/{project['id']}/assets").json()["items"][0]["id"]
    headers = csrf_headers(admin_login)
    filled = client.patch(
        f"/api/v1/assets/{asset_id}",
        json={
            "serial_no": "SN-1",
            "asset_tag": "TAG-1",
            "owner": "Ops",
            "mgmt_ip": "10.0.0.1",
            "biz_ip": "10.0.0.2",
            "purchase_date": "2026-01-01",
            "warranty_until": "2029-01-01",
            "notes": "note",
            "u_start": 1,
            "u_end": 2,
        },
        headers=headers,
    )
    assert filled.status_code == 200, filled.text
    cleared = client.patch(
        f"/api/v1/assets/{asset_id}",
        json={
            "serial_no": None,
            "asset_tag": None,
            "owner": None,
            "mgmt_ip": None,
            "biz_ip": None,
            "purchase_date": None,
            "warranty_until": None,
            "notes": None,
            "u_start": None,
            "u_end": None,
        },
        headers=headers,
    )
    assert cleared.status_code == 200, cleared.text
    body = cleared.json()
    for field in ("serial_no", "asset_tag", "owner", "mgmt_ip", "biz_ip", "purchase_date", "warranty_until", "notes"):
        assert body[field] == ""
    assert body["u_start"] is None
    assert body["u_end"] is None


def test_viewer_cannot_edit_assets(client, admin_login):
    project, _ = setup_assets(client, admin_login)
    asset_id = client.get(f"/api/v1/projects/{project['id']}/assets").json()["items"][0]["id"]
    created = client.post(
        "/api/v1/users",
        json={"username": "asset-viewer", "password": "viewer-password", "roles": ["viewer"]},
        headers=csrf_headers(admin_login),
    )
    assert created.status_code == 201

    with TestClient(app) as viewer:
        login = viewer.post("/api/v1/auth/login", json={"username": "asset-viewer", "password": "viewer-password"}).json()
        response = viewer.patch(
            f"/api/v1/assets/{asset_id}",
            json={"owner": "Forbidden"},
            headers=csrf_headers(login),
        )

    assert response.status_code == 403


def test_excel_export_import_round_trip_and_protected_fields(client, admin_login):
    project, _ = setup_assets(client, admin_login)
    workbook = exported_workbook(client, project["id"])
    assert workbook.sheetnames == ["资产台账", "机柜位置", "填写说明"]
    sheet = workbook["资产台账"]
    headers = {cell.value: cell.column for cell in sheet[1]}
    assert {"资产编号", "设备U高", "保修到期", "备注"}.issubset(headers)
    target_row = next(row for row in range(2, sheet.max_row + 1) if sheet.cell(row, headers["资产编号"]).value == "SN5610-0001")
    sheet.cell(target_row, headers["序列号"]).value = "SERIAL-XLSX"
    sheet.cell(target_row, headers["责任人"]).value = "Excel Owner"
    protected_row = [sheet.cell(target_row, column).value for column in range(1, sheet.max_column + 1)]
    protected_row[headers["设备型号"] - 1] = "Tampered model"
    sheet.append(protected_row)

    response = import_workbook(client, admin_login, project["id"], workbook_bytes(workbook))

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["updated"] == 1
    assert body["error_count"] == 1
    assert body["errors"][0]["message"] == "受保护字段不可修改"
    db = SessionLocal()
    try:
        asset = db.query(Asset).filter(Asset.project_id == project["id"], Asset.asset_no == "SN5610-0001").one()
        assert asset.serial_no == "SERIAL-XLSX"
        assert asset.owner == "Excel Owner"
        assert asset.model == "SN5610"
        logs = db.query(AssetChangeLog).filter(AssetChangeLog.asset_id == asset.id, AssetChangeLog.batch_id == body["batch_id"]).all()
        assert {entry.field for entry in logs} == {"serial_no", "owner"}
        assert db.query(AuditLog).filter(AuditLog.action == "assets.import").count() == 1
    finally:
        db.close()


def test_import_counts_unknown_assets_and_rejects_invalid_files(client, admin_login):
    project = create_project(client, admin_login)
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "资产台账"
    sheet.append(["资产编号", "序列号"])
    sheet.append(["MISSING-0001", "SERIAL"])

    unknown = import_workbook(client, admin_login, project["id"], workbook_bytes(workbook))
    invalid = import_workbook(client, admin_login, project["id"], b"not an xlsx")

    assert unknown.status_code == 200
    assert unknown.json()["matched"] == 0
    assert unknown.json()["updated"] == 0
    assert unknown.json()["error_count"] == 1
    assert unknown.json()["errors"][0]["asset_no"] == "MISSING-0001"
    assert invalid.status_code == 400


def test_sync_is_scoped_per_plan_and_preserves_identity_across_rack_rename(client, admin_login):
    project = create_project(client, admin_login)
    actor = admin_login["user"]["id"]
    first = make_version(project["id"], actor)
    assert sync(client, admin_login, first["id"]).status_code == 200
    listing = client.get(f"/api/v1/projects/{project['id']}/assets").json()
    assert listing["total"] == 4
    tracked = next(item for item in listing["items"] if item["model"] == "SN5610")
    headers = csrf_headers(admin_login)
    patched = client.patch(
        f"/api/v1/assets/{tracked['id']}",
        json={"serial_no": "KEEP-ME"},
        headers=headers,
    )
    assert patched.status_code == 200, patched.text

    moved_layout = sample_layout()
    moved_layout["racks"][0]["rack_code"] = "A77"
    moved = make_version(project["id"], actor, moved_layout, plan_id=first["plan_id"])
    moved_result = sync(client, admin_login, moved["id"])
    assert moved_result.status_code == 200, moved_result.text
    assert moved_result.json()["created"] == 0
    assert moved_result.json()["removed"] == 0
    after_move = client.get(f"/api/v1/projects/{project['id']}/assets").json()
    assert after_move["total"] == 4
    kept = next(item for item in after_move["items"] if item["id"] == tracked["id"])
    assert kept["serial_no"] == "KEEP-ME"
    assert kept["rack_code"] == "A77"

    other_layout = {
        "data_hall": {"hall_code": "H02"},
        "racks": [{
            "rack_code": "A77",
            "rack_type": "network",
            "row_id": "R9",
            "components": [{"role": "Leaf", "model": "SN5610", "qty": 1}],
        }],
    }
    other = make_version(project["id"], actor, other_layout)
    other_result = sync(client, admin_login, other["id"])
    assert other_result.status_code == 200, other_result.text
    assert other_result.json()["created"] == 1
    assert other_result.json()["removed"] == 0
    final_listing = client.get(f"/api/v1/projects/{project['id']}/assets").json()
    assert final_listing["total"] == 5
    assert all(item["status"] != "removed" for item in final_listing["items"])


def test_exported_workbook_neutralizes_formula_like_text(client, admin_login):
    project, _ = setup_assets(client, admin_login)
    asset = client.get(f"/api/v1/projects/{project['id']}/assets").json()["items"][0]
    formula = '=HYPERLINK("http://example.invalid","click")'
    patched = client.patch(
        f"/api/v1/assets/{asset['id']}",
        json={"serial_no": formula},
        headers=csrf_headers(admin_login),
    )
    assert patched.status_code == 200, patched.text
    response = client.get("/api/v1/assets/export.xlsx", params={"project_id": project["id"]})
    assert response.status_code == 200
    workbook = load_workbook(BytesIO(response.content), read_only=True)
    sheet = workbook["资产台账"]
    rows = list(sheet.iter_rows(values_only=True))
    workbook.close()
    serial_col = list(rows[0]).index("序列号")
    serial_values = [row[serial_col] for row in rows[1:]]
    assert ("'" + formula) in serial_values


def test_sync_uses_stable_rack_uid_identity_across_rack_reorder(client, admin_login):
    project = create_project(client, admin_login)
    layout = {
        "data_halls": [{"hall_code": "H01"}],
        "racks": [
            {"rack_uid": "rack-u1", "hall_code": "H01", "rack_code": "A01", "rack_type": "network", "row_id": "R1", "components": [{"role": "Leaf", "model": "SN5610", "qty": 1}]},
            {"rack_uid": "rack-u2", "hall_code": "H01", "rack_code": "A02", "rack_type": "network", "row_id": "R1", "components": [{"role": "Leaf", "model": "SN5610", "qty": 1}]},
        ],
    }
    first = make_version(project["id"], admin_login["user"]["id"], layout)
    assert sync(client, admin_login, first["id"]).status_code == 200
    before = client.get(f"/api/v1/projects/{project['id']}/assets").json()["items"]
    identity_by_uid_asset = {item["rack_code"]: item["asset_no"] for item in before}
    reordered = deepcopy(layout)
    reordered["racks"][0]["rack_code"] = "A02"
    reordered["racks"][1]["rack_code"] = "A01"
    reordered["racks"].reverse()
    second = make_version(project["id"], admin_login["user"]["id"], reordered, plan_id=first["plan_id"])
    result = sync(client, admin_login, second["id"])
    assert result.status_code == 200, result.text
    body = result.json()
    assert body["created"] == 0 and body["removed"] == 0 and body["updated"] == 2
    after = client.get(f"/api/v1/projects/{project['id']}/assets").json()["items"]
    by_no = {item["asset_no"]: item for item in after}
    u1_no = identity_by_uid_asset["A01"]
    u2_no = identity_by_uid_asset["A02"]
    assert by_no[u1_no]["rack_code"] == "A02"
    assert by_no[u2_no]["rack_code"] == "A01"
    assert "|rack-u1|" in by_no[u1_no]["source_key"]
    assert "|rack-u2|" in by_no[u2_no]["source_key"]


def test_sync_preserves_identity_for_excel_layout_without_rack_uid_on_rename_and_reorder(client, admin_login):
    project = create_project(client, admin_login)
    layout = {
        "data_halls": [{"hall_code": "H01"}],
        "racks": [
            {"hall_code": "H01", "rack_code": "A01", "rack_type": "network", "row_id": "R1", "position": 1, "components": [{"role": "Leaf", "model": "SN5610", "qty": 1}]},
            {"hall_code": "H01", "rack_code": "A02", "rack_type": "network", "row_id": "R1", "position": 2, "components": [{"role": "Leaf", "model": "SN5610", "qty": 1}]},
        ],
    }
    first = make_version(project["id"], admin_login["user"]["id"], layout)
    assert sync(client, admin_login, first["id"]).status_code == 200
    before = client.get(f"/api/v1/projects/{project['id']}/assets").json()["items"]
    identity = {item["rack_code"]: item["asset_no"] for item in before}
    renamed = deepcopy(layout)
    for item in renamed["racks"]:
        item["rack_code"] = "B" + item["rack_code"][1:]
    # Keep slot positions stable but shuffle the submitted rack order.
    renamed["racks"].reverse()
    second = make_version(project["id"], admin_login["user"]["id"], renamed, plan_id=first["plan_id"])
    result = sync(client, admin_login, second["id"])
    assert result.status_code == 200, result.text
    body = result.json()
    assert body["created"] == 0 and body["removed"] == 0 and body["updated"] == 2
    after = {item["asset_no"]: item for item in client.get(f"/api/v1/projects/{project['id']}/assets").json()["items"]}
    assert after[identity["A01"]]["rack_code"] == "B01"
    assert after[identity["A02"]]["rack_code"] == "B02"
