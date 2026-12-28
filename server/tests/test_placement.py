# noqa: SIZE_OK - placement contract coverage is intentionally centralized in this owned test module.
from __future__ import annotations

from io import BytesIO

from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook

from app.main import app
from app.services.placement_io import validate_layout
from tests.conftest import create_project, csrf_headers

API = "/api/v1"
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def rack(rack_code, position=1, power_kw=10, model="GB300 NVL72", qty=1, hall_code="DH-01", row_id="R1"):
    return {
        "hall_code": hall_code,
        "rack_code": rack_code,
        "rack_type": "compute",
        "row_id": row_id,
        "position": position,
        "power_kw": power_kw,
        "pdu_kw": power_kw + 1,
        "components": [{"role": "GPU", "model": model, "qty": qty}],
    }


def layout(*racks, hall_code="DH-01"):
    return {
        "schema": "nf.placement/v1",
        "data_halls": [{"hall_code": hall_code, "name": "Test Hall"}],
        "racks": list(racks),
        "rack_rows": [{"row_id": "R1"}],
    }


def create_hall(client, login, project_id, hall_code="DH-01", name="Test Hall"):
    data = {
        "schema": "aolani.data-hall/v1",
        "metadata": {"version": 1, "surveyBy": "现场工程组", "surveyDate": "2026-12-21"},
        "identity": {"name": name, "site": "Test Campus", "hallId": hall_code},
        "space": {"widthMm": 24000, "depthMm": 40000, "aisleMm": 1500, "maxRacksPerRow": 16},
        "rack": {"ru": 48, "widthMm": 600, "depthMm": 1200},
        "rows": [{"id": "R1", "label": "Row 1", "maxRacks": 16}],
        "utilities": {"itPowerMw": 100, "coolingMw": 25, "redundancy": "N+1", "notes": ""},
        "evidence": {"source": "site-survey", "confirmedBy": "项目确认人", "note": "现场实测"},
    }
    response = client.post(
        f"{API}/projects/{project_id}/data-halls",
        json={"name": name, "hall_code": hall_code, "data": data},
        headers=csrf_headers(login),
    )
    assert response.status_code == 201, response.text
    return response.json()


def create_confirmed_bom(client, login, project_id, layout_json, name="Confirmed BOM", platform="gb300"):
    totals = {}
    for item in layout_json.get("racks", []):
        for component in item.get("components", []):
            key = (component.get("role", ""), component.get("model", ""))
            totals[key] = totals.get(key, 0) + float(component.get("qty", 0))
    rows = [
        {"role": role, "model": model, "qty": qty, "unit": "台"}
        for (role, model), qty in totals.items()
    ]
    created = client.post(
        f"{API}/projects/{project_id}/boms",
        json={"name": name, "rows": rows, "input_json": {"platform": platform}},
        headers=csrf_headers(login),
    )
    assert created.status_code == 201, created.text
    bom_id = created.json()["bom"]["id"]
    confirmed = client.post(
        f"{API}/boms/{bom_id}/confirm",
        headers=csrf_headers(login),
    )
    assert confirmed.status_code == 200, confirmed.text
    return bom_id


def create_plan(client, login, project_id, name="Main layout"):
    response = client.post(
        f"{API}/projects/{project_id}/placement-plans",
        json={"name": name},
        headers=csrf_headers(login),
    )
    assert response.status_code == 201, response.text
    return response.json()


def create_version(client, login, plan_id, layout_json):
    response = client.post(
        f"{API}/placement-plans/{plan_id}/versions",
        json={"layout_json": layout_json},
        headers=csrf_headers(login),
    )
    assert response.status_code == 201, response.text
    return response.json()


def workbook_bytes(placement_rows):
    workbook = Workbook()
    hall = workbook.active
    hall.title = "DataHall"
    hall.append(["字段", "值"])
    hall.append(["name", "Imported Hall"])
    hall.append(["hall_code", "DH-IMPORT"])
    hall.append(["width_mm", "30000"])
    hall.append(["it_power_mw", "16.5"])
    rows_sheet = workbook.create_sheet("RackRows")
    rows_sheet.append(["ROW_ID", "label", "max_racks", "zone"])
    rows_sheet.append(["R1", "Row 1", 20, "A"])
    placement = workbook.create_sheet("Placement")
    placement.append([None])
    placement.append([None])
    placement.append(
        [
            "rack_code",
            "rack_type",
            "row_id",
            "column_no",
            "position",
            "ru",
            "power_kw",
            "pdu_kw",
            "su",
            "role",
            "model",
            "qty",
            "notes",
        ]
    )
    for row in placement_rows:
        placement.append(row)
    output = BytesIO()
    workbook.save(output)
    workbook.close()
    return output.getvalue()


def test_data_hall_create_list_get_and_update(client, admin_login):
    project = create_project(client, admin_login)
    created = client.post(
        f"{API}/projects/{project['id']}/data-halls",
        json={"name": "Hall A", "hall_code": "DH-A", "data": {"width_mm": 30000}},
        headers=csrf_headers(admin_login),
    )
    assert created.status_code == 201, created.text
    hall = created.json()
    assert hall["project_id"] == project["id"]
    assert hall["data"] == {"width_mm": 30000}

    listed = client.get(f"{API}/projects/{project['id']}/data-halls")
    assert listed.status_code == 200
    assert listed.json()["total"] == 1
    assert listed.json()["items"][0]["id"] == hall["id"]

    fetched = client.get(f"{API}/data-halls/{hall['id']}")
    assert fetched.status_code == 200
    assert fetched.json()["name"] == "Hall A"
    updated = client.patch(
        f"{API}/data-halls/{hall['id']}",
        json={"name": "Hall A2", "status": "archived", "data": {"width_mm": 32000}},
        headers=csrf_headers(admin_login),
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["name"] == "Hall A2"
    assert updated.json()["status"] == "archived"
    assert updated.json()["data"] == {"width_mm": 32000}
    assert client.get(f"{API}/projects/missing/data-halls").status_code == 404


def test_template_download_and_workbook_upload(client, admin_login):
    project = create_project(client, admin_login)
    plan = create_plan(client, admin_login, project["id"])
    template = client.get(f"{API}/placement/template.xlsx")
    assert template.status_code == 200
    assert template.content.startswith(b"PK")
    assert template.headers["content-type"].startswith(XLSX_MIME)
    assert "placement-template.xlsx" in template.headers["content-disposition"]

    data = workbook_bytes(
        [
            ["A01", "compute", "R1", 1, 1, 42, 120, 130, "SU1", "GPU", "GB300 NVL72", 1, "rack note"],
            ["A01", None, None, None, None, None, None, None, None, "GPU", "GB300 NVL72", 2, None],
            ["A01", None, None, None, None, None, None, None, None, "Leaf", "SN5610", 2, None],
            ["A02", "network", "R1", 2, 2, 42, 20, 22, "SU1", "Leaf", "SN5610", 1, None],
        ]
    )
    uploaded = client.post(
        f"{API}/placement-plans/{plan['id']}/versions/upload",
        files={"file": ("placement.xlsx", data, XLSX_MIME)},
        data={"notes": "Imported"},
        headers=csrf_headers(admin_login),
    )
    assert uploaded.status_code == 201, uploaded.text
    body = uploaded.json()
    version = body["version"]
    assert version["version_no"] == 1
    assert version["status"] == "draft"
    assert isinstance(body["warnings"], list)
    imported_layout = version["layout_json"]
    assert imported_layout["data_hall"]["name"] == "Imported Hall"
    assert imported_layout["data_hall"]["width_mm"] == 30000
    assert imported_layout["data_hall"]["it_power_mw"] == 16.5
    assert [item["rack_code"] for item in imported_layout["racks"]] == ["A01", "A02"]
    first = imported_layout["racks"][0]
    assert first["notes"] == "rack note"
    assert first["column"] == 1
    components = {(item["role"], item["model"]): item["qty"] for item in first["components"]}
    assert components == {("GPU", "GB300 NVL72"): 3, ("Leaf", "SN5610"): 2}
    files = client.get(f"{API}/projects/{project['id']}/files")
    assert files.status_code == 200
    assert [item["kind"] for item in files.json()["items"]] == ["placement_source"]


def test_plan_version_confirmation_diff_and_copy(client, admin_login):
    project = create_project(client, admin_login)
    plan = create_plan(client, admin_login, project["id"])
    assert plan["kind"] == "custom"
    assert plan["version_count"] == 0
    assert plan["latest_version"] is None
    listed = client.get(f"{API}/projects/{project['id']}/placement-plans")
    assert listed.status_code == 200
    assert listed.json()["total"] == 1

    hall = create_hall(client, admin_login, project["id"])
    first_layout = layout(rack("A01"), rack("B01", position=2))
    bom_id = create_confirmed_bom(client, admin_login, project["id"], first_layout)
    first_response = client.post(
        f"{API}/placement-plans/{plan['id']}/versions",
        json={"layout_json": first_layout, "data_hall_id": hall["id"], "bom_version_id": bom_id},
        headers=csrf_headers(admin_login),
    )
    assert first_response.status_code == 201, first_response.text
    first = first_response.json()
    patched = client.patch(
        f"{API}/placement-versions/{first['id']}",
        json={"layout_json": layout(rack("A01", power_kw=11), rack("B01", position=2)), "notes": "v1"},
        headers=csrf_headers(admin_login),
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["layout_json"]["racks"][0]["power_kw"] == 11
    confirmed = client.post(
        f"{API}/placement-versions/{first['id']}/confirm",
        headers=csrf_headers(admin_login),
    )
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["status"] == "confirmed"
    assert confirmed.json()["confirmed_by_id"] is not None
    assert confirmed.json()["confirmed_at"] is not None
    immutable = client.patch(
        f"{API}/placement-versions/{first['id']}",
        json={"notes": "forbidden"},
        headers=csrf_headers(admin_login),
    )
    assert immutable.status_code == 409
    assert immutable.json()["detail"] == "已确认版本不可修改，请创建新版本"
    repeated = client.post(
        f"{API}/placement-versions/{first['id']}/confirm",
        headers=csrf_headers(admin_login),
    )
    assert repeated.status_code == 409

    second = create_version(
        client,
        admin_login,
        plan["id"],
        layout(rack("A01", power_kw=22), rack("A02", position=2)),
    )
    assert second["version_no"] == 2
    assert second["parent_id"] == first["id"]
    versions = client.get(f"{API}/placement-plans/{plan['id']}/versions")
    assert versions.status_code == 200
    assert versions.json()["total"] == 2
    assert [item["version_no"] for item in versions.json()["items"]] == [2, 1]
    detail = client.get(f"{API}/placement-plans/{plan['id']}")
    assert detail.status_code == 200
    assert detail.json()["version_count"] == 2
    assert detail.json()["latest_version"]["version_no"] == 2
    assert len(detail.json()["versions"]) == 2
    full = client.get(f"{API}/placement-versions/{second['id']}")
    assert full.status_code == 200
    assert full.json()["layout_json"] == second["layout_json"]

    difference = client.get(f"{API}/placement-versions/{second['id']}/diff?against={first['id']}")
    assert difference.status_code == 200, difference.text
    diff = difference.json()
    assert diff["against"] == first["id"]
    assert diff["added"] == ["A02"]
    assert diff["removed"] == ["B01"]
    assert diff["changed"] == [
        {"rack_code": "A01", "changes": {"power_kw": {"old": 11, "new": 22}, "pdu_kw": {"old": 12, "new": 23}}}
    ]
    assert diff["summary"] == {"added": 1, "removed": 1, "changed": 1, "old_racks": 2, "new_racks": 2}

    copied = client.post(
        f"{API}/placement-plans/{plan['id']}/copy",
        json={},
        headers=csrf_headers(admin_login),
    )
    assert copied.status_code == 201, copied.text
    copy = copied.json()
    assert copy["name"] == "Main layout 副本"
    assert copy["version_count"] == 1
    assert copy["latest_version"]["status"] == "draft"
    copied_version = client.get(f"{API}/placement-plans/{copy['id']}/versions").json()["items"][0]
    assert copied_version["layout_json"] == second["layout_json"]
    assert copied_version["parent_id"] == second["id"]
    assert "复制自 Main layout v2" in copied_version["notes"]


def test_confirm_rejects_validation_errors(client, admin_login):
    project = create_project(client, admin_login)
    plan = create_plan(client, admin_login, project["id"])
    invalid = layout(rack("DUP"), rack("DUP", position=2))
    version = create_version(client, admin_login, plan["id"], invalid)
    assert version["validation_json"]["errors"]
    confirmed = client.post(
        f"{API}/placement-versions/{version['id']}/confirm",
        headers=csrf_headers(admin_login),
    )
    assert confirmed.status_code == 400
    assert confirmed.json()["detail"]["message"] == "布局校验未通过"
    assert confirmed.json()["detail"]["errors"]


def test_upload_without_placement_data_is_rejected(client, admin_login):
    project = create_project(client, admin_login)
    plan = create_plan(client, admin_login, project["id"])
    uploaded = client.post(
        f"{API}/placement-plans/{plan['id']}/versions/upload",
        files={"file": ("placement.xlsx", workbook_bytes([]), XLSX_MIME)},
        headers=csrf_headers(admin_login),
    )
    assert uploaded.status_code == 400
    assert uploaded.json()["detail"] == "Placement 表为空"


def test_delivery_grant_can_read_placement_but_cannot_mutate(client, admin_login):
    project = create_project(client, admin_login)
    created = client.post(
        f"{API}/users",
        json={"username": "viewer", "password": "viewer-password", "roles": ["viewer"]},
        headers=csrf_headers(admin_login),
    )
    assert created.status_code == 201, created.text
    user_id = created.json()["id"]
    with TestClient(app) as viewer_client:
        login = viewer_client.post(
            f"{API}/auth/login",
            json={"username": "viewer", "password": "viewer-password"},
        )
        assert login.status_code == 200
        denied_read = viewer_client.get(f"{API}/projects/{project['id']}/placement-plans")
        assert denied_read.status_code == 403
        grant = client.post(
            "/api/v1/permissions/grants",
            json={"subject_type": "user", "subject_id": user_id, "permission": "delivery:access"},
            headers=csrf_headers(admin_login),
        )
        assert grant.status_code == 201, grant.text
        allowed = viewer_client.get(f"{API}/projects/{project['id']}/placement-plans")
        assert allowed.status_code == 200
        denied = viewer_client.post(
            f"{API}/projects/{project['id']}/placement-plans",
            json={"name": "Forbidden"},
            headers=csrf_headers(login.json()),
        )
        assert denied.status_code == 403


def test_validation_allows_missing_optional_numeric_values():
    result = validate_layout(
        {
            "schema": "nf.placement/v1",
            "racks": [
                {
                    "rack_code": "A01",
                    "position": None,
                    "power_kw": None,
                    "pdu_kw": None,
                    "ru": None,
                    "components": [],
                }
            ]
        }
    )
    assert any("row_id" in error for error in result["errors"])
    assert any("position" in warning for warning in result["warnings"])
    ok = validate_layout(
        {
            "schema": "nf.placement/v1",
            "racks": [
                {
                    "rack_code": "A01",
                    "row_id": "R1",
                    "position": None,
                    "power_kw": None,
                    "pdu_kw": None,
                    "ru": None,
                    "components": [],
                }
            ]
        }
    )
    assert ok["errors"] == []
    assert any("position" in warning for warning in ok["warnings"])


def test_new_version_inherits_references_when_omitted(client, admin_login):
    project = create_project(client, admin_login)
    hall = client.post(
        f"{API}/projects/{project['id']}/data-halls",
        json={"name": "Hall inherit", "hall_code": "DH-INH", "data": {}},
        headers=csrf_headers(admin_login),
    ).json()
    plan = client.post(
        f"{API}/projects/{project['id']}/placement-plans",
        json={"name": "Inherit plan"},
        headers=csrf_headers(admin_login),
    ).json()
    layout = {"racks": [{"rack_code": "A01", "rack_type": "network", "row_id": "R1", "position": 1, "components": [{"role": "Leaf", "model": "SN5610", "qty": 1}]}]}
    first = client.post(
        f"{API}/placement-plans/{plan['id']}/versions",
        json={"layout_json": layout, "data_hall_id": hall["id"]},
        headers=csrf_headers(admin_login),
    )
    assert first.status_code == 201, first.text
    assert first.json()["data_hall_id"] == hall["id"]
    second = client.post(
        f"{API}/placement-plans/{plan['id']}/versions",
        json={"layout_json": layout},
        headers=csrf_headers(admin_login),
    )
    assert second.status_code == 201, second.text
    assert second.json()["data_hall_id"] == hall["id"]
    assert second.json()["parent_id"] == first.json()["id"]


def test_template_contains_multi_data_hall_guide_and_columns(client, admin_login):
    template = client.get(f"{API}/placement/template.xlsx")
    assert template.status_code == 200
    workbook = load_workbook(BytesIO(template.content), read_only=True)
    assert workbook.sheetnames[0] == "说明"
    hall_rows = list(workbook["DataHall"].iter_rows(values_only=True))
    assert "hall_code" in hall_rows[0]
    assert len(hall_rows) == 3
    placement_header = next(workbook["Placement"].iter_rows(values_only=True))
    assert placement_header[0] == "hall_code"
    workbook.close()


def test_multi_data_hall_workbook_upload_and_asset_halls(client, admin_login):
    project = create_project(client, admin_login)
    plan = client.post(
        f"{API}/projects/{project['id']}/placement-plans",
        json={"name": "Multi hall plan"},
        headers=csrf_headers(admin_login),
    ).json()
    workbook = Workbook()
    guide = workbook.active
    guide.title = "说明"
    guide.append(["说明"])
    halls = workbook.create_sheet("DataHall")
    halls.append(["hall_code", "name", "width_mm", "depth_mm", "rack_u"])
    halls.append(["DH-01", "Hall one", 30000, 20000, 42])
    halls.append(["DH-02", "Hall two", 24000, 18000, 42])
    rows_sheet = workbook.create_sheet("RackRows")
    rows_sheet.append(["hall_code", "row_id", "label", "max_racks", "zone"])
    rows_sheet.append(["DH-01", "R1", "Row 1", 10, "A"])
    rows_sheet.append(["DH-02", "R1", "Row 1", 10, "A"])
    placement = workbook.create_sheet("Placement")
    placement.append(["hall_code", "rack_code", "rack_type", "row_id", "column_no", "position", "ru", "power_kw", "pdu_kw", "su", "role", "model", "qty", "notes"])
    placement.append(["DH-01", "A01", "compute", "R1", 1, 1, 42, 135, 135, "SU1", "GPU", "GB300 NVL72", 1, None])
    placement.append(["DH-02", "A02", "network", "R1", 1, 1, 42, 20, 22, "SU1", "Leaf", "SN5610", 1, None])
    output = BytesIO()
    workbook.save(output)
    project_hall = create_hall(client, admin_login, project["id"], hall_code="DH-01", name="Hall one")
    project_bom_id = create_confirmed_bom(
        client,
        admin_login,
        project["id"],
        layout(rack("A01", model="GB300 NVL72", qty=1, hall_code="DH-01"), rack("A02", position=1, model="SN5610", qty=1, hall_code="DH-02"), hall_code="DH-01"),
    )
    uploaded = client.post(
        f"{API}/placement-plans/{plan['id']}/versions/upload",
        files={"file": ("multi-hall.xlsx", output.getvalue(), XLSX_MIME)},
        data={"data_hall_id": project_hall["id"], "bom_version_id": project_bom_id},
        headers=csrf_headers(admin_login),
    )
    assert uploaded.status_code == 201, uploaded.text
    version = uploaded.json()["version"]
    uploaded_layout = version["layout_json"]
    assert [hall["hall_code"] for hall in uploaded_layout["data_halls"]] == ["DH-01", "DH-02"]
    assert [rack["hall_code"] for rack in uploaded_layout["racks"]] == ["DH-01", "DH-02"]
    assert version["validation_json"]["errors"] == []
    confirmed = client.post(
        f"{API}/placement-versions/{version['id']}/confirm",
        headers=csrf_headers(admin_login),
    )
    assert confirmed.status_code == 200, confirmed.text
    synced = client.post(
        f"{API}/placement-versions/{version['id']}/assets:sync",
        headers=csrf_headers(admin_login),
    )
    assert synced.status_code == 200, synced.text
    assets = client.get(f"{API}/projects/{project['id']}/assets").json()["items"]
    assert {asset["hall_id"] for asset in assets} == {"DH-01", "DH-02"}


def test_validation_rejects_nonfinite_fractional_and_oversized_values():
    bad = {
        "data_halls": [{"hall_code": "DH-01"}],
        "racks": [
            {
                "hall_code": "DH-01",
                "rack_code": "A01",
                "row_id": "R1",
                "position": 1,
                "power_kw": -1,
                "pdu_kw": float("inf"),
                "ru": 1e308,
                "components": [{"role": "Leaf", "model": "SN5610", "qty": 0.5}],
            },
            {
                "hall_code": "DH-01",
                "rack_code": "A02",
                "position": 1,
                "power_kw": 10,
                "components": [{"role": "Leaf", "model": "SN5610", "qty": 100001}],
            },
        ],
    }
    errors = validate_layout(bad)["errors"]
    assert any("缺少 row_id" in error for error in errors)
    assert any("power_kw" in error and "大于等于 0" in error for error in errors)
    assert any("pdu_kw" in error and "有限" in error for error in errors)
    assert any("ru" in error and "上限" in error for error in errors)
    assert any("组件数量必须为整数" in error for error in errors)
    assert any("超过上限" in error for error in errors)
    duplicate = {
        "racks": [
            {"hall_code": "H1", "rack_code": "A01", "row_id": "", "position": 1, "components": []},
            {"hall_code": "H1", "rack_code": "A02", "row_id": "", "position": 1, "components": []},
        ]
    }
    dup_errors = validate_layout(duplicate)["errors"]
    assert dup_errors.count("机柜 A01 缺少 row_id") == 1
    assert any("机柜位置重复" in error for error in dup_errors)


def test_confirmation_requires_confirmed_bom_hall_match_and_quantity_conservation(client, admin_login):
    project = create_project(client, admin_login)
    plan = create_plan(client, admin_login, project["id"])
    hall = create_hall(client, admin_login, project["id"], hall_code="DH-01")
    layout_json = layout(rack("A01", qty=1))
    # Missing references are rejected.
    version = create_version(client, admin_login, plan["id"], layout_json)
    missing = client.post(f"{API}/placement-versions/{version['id']}/confirm", headers=csrf_headers(admin_login))
    assert missing.status_code == 400
    assert any("Data Hall" in item for item in missing.json()["detail"]["errors"])
    # Unconfirmed BOM is rejected.
    draft_bom = client.post(
        f"{API}/projects/{project['id']}/boms",
        json={"name": "Draft BOM", "rows": [{"role": "GPU", "model": "GB300 NVL72", "qty": 1}]},
        headers=csrf_headers(admin_login),
    ).json()["bom"]
    linked = client.post(
        f"{API}/placement-plans/{plan['id']}/versions",
        json={"layout_json": layout_json, "data_hall_id": hall["id"], "bom_version_id": draft_bom["id"]},
        headers=csrf_headers(admin_login),
    ).json()
    draft_confirm = client.post(f"{API}/placement-versions/{linked['id']}/confirm", headers=csrf_headers(admin_login))
    assert draft_confirm.status_code == 400
    assert any("BOM 版本尚未确认" in item for item in draft_confirm.json()["detail"]["errors"])
    # Confirmed BOM but layout quantity differs from BOM is rejected.
    confirmed_bom_id = create_confirmed_bom(client, admin_login, project["id"], layout(rack("A01", qty=2)))
    mismatched = client.post(
        f"{API}/placement-plans/{plan['id']}/versions",
        json={"layout_json": layout_json, "data_hall_id": hall["id"], "bom_version_id": confirmed_bom_id},
        headers=csrf_headers(admin_login),
    ).json()
    mismatch_confirm = client.post(f"{API}/placement-versions/{mismatched['id']}/confirm", headers=csrf_headers(admin_login))
    assert mismatch_confirm.status_code == 400
    assert any("数量不守恒" in item for item in mismatch_confirm.json()["detail"]["errors"])
    # Layout hall_code must match the associated Data Hall record.
    other_layout = layout(rack("A01", hall_code="DH-OTHER"), hall_code="DH-OTHER")
    other_bom_id = create_confirmed_bom(client, admin_login, project["id"], other_layout)
    other_version = client.post(
        f"{API}/placement-plans/{plan['id']}/versions",
        json={"layout_json": other_layout, "data_hall_id": hall["id"], "bom_version_id": other_bom_id},
        headers=csrf_headers(admin_login),
    ).json()
    hall_confirm = client.post(f"{API}/placement-versions/{other_version['id']}/confirm", headers=csrf_headers(admin_login))
    assert hall_confirm.status_code == 400
    assert any("hall_code" in item for item in hall_confirm.json()["detail"]["errors"])


def test_confirmation_rejects_empty_component_model_and_missing_schema(client, admin_login):
    project = create_project(client, admin_login)
    plan = create_plan(client, admin_login, project["id"])
    hall = create_hall(client, admin_login, project["id"])
    bad_layout = layout(rack("A01"))
    bad_layout["racks"][0]["components"].append({"role": "", "model": "", "qty": 99})
    bom_id = create_confirmed_bom(client, admin_login, project["id"], layout(rack("A01")))
    version = client.post(
        f"{API}/placement-plans/{plan['id']}/versions",
        json={"layout_json": bad_layout, "data_hall_id": hall["id"], "bom_version_id": bom_id},
        headers=csrf_headers(admin_login),
    ).json()
    confirm = client.post(f"{API}/placement-versions/{version['id']}/confirm", headers=csrf_headers(admin_login))
    assert confirm.status_code == 400
    errors = confirm.json()["detail"]["errors"]
    assert any("role" in item for item in errors)
    assert any("model" in item for item in errors)
    no_schema = layout(rack("A01"))
    no_schema.pop("schema")
    validation = validate_layout(no_schema)
    assert any("schema" in item for item in validation["errors"])


def test_confirmation_rejects_unsupported_platform_bom(client, admin_login):
    project = create_project(client, admin_login)
    plan = create_plan(client, admin_login, project["id"])
    hall = create_hall(client, admin_login, project["id"])
    layout_json = layout(rack("A01"))
    for platform in ("gb200", "b300"):
        bom_id = create_confirmed_bom(client, admin_login, project["id"], layout_json, name=f"{platform} BOM", platform=platform)
        version = client.post(
            f"{API}/placement-plans/{plan['id']}/versions",
            json={"layout_json": layout_json, "data_hall_id": hall["id"], "bom_version_id": bom_id},
            headers=csrf_headers(admin_login),
        ).json()
        confirm = client.post(f"{API}/placement-versions/{version['id']}/confirm", headers=csrf_headers(admin_login))
        assert confirm.status_code == 400
        assert any("GB300" in item or "平台" in item for item in confirm.json()["detail"]["errors"])


def test_confirmation_requires_actual_rack_binding_to_linked_hall(client, admin_login):
    project = create_project(client, admin_login)
    plan = create_plan(client, admin_login, project["id"])
    hall = create_hall(client, admin_login, project["id"], hall_code="DH-01")
    disjoint = {
        "schema": "nf.placement/v1",
        "data_halls": [{"hall_code": "DH-01", "name": "Hall one"}, {"hall_code": "DH-02", "name": "Hall two"}],
        "racks": [rack("A02", hall_code="DH-02")],
        "rack_rows": [{"row_id": "R1"}],
    }
    bom_id = create_confirmed_bom(client, admin_login, project["id"], disjoint)
    version = client.post(
        f"{API}/placement-plans/{plan['id']}/versions",
        json={"layout_json": disjoint, "data_hall_id": hall["id"], "bom_version_id": bom_id},
        headers=csrf_headers(admin_login),
    ).json()
    confirm = client.post(f"{API}/placement-versions/{version['id']}/confirm", headers=csrf_headers(admin_login))
    assert confirm.status_code == 400
    assert any("未绑定" in item for item in confirm.json()["detail"]["errors"])


def test_confirmation_requires_hall_schema_and_evidence(client, admin_login):
    project = create_project(client, admin_login)
    plan = create_plan(client, admin_login, project["id"])
    bare_hall = client.post(
        f"{API}/projects/{project['id']}/data-halls",
        json={"name": "Bare hall", "hall_code": "DH-01", "data": {}},
        headers=csrf_headers(admin_login),
    ).json()
    layout_json = layout(rack("A01"))
    bom_id = create_confirmed_bom(client, admin_login, project["id"], layout_json)
    version = client.post(
        f"{API}/placement-plans/{plan['id']}/versions",
        json={"layout_json": layout_json, "data_hall_id": bare_hall["id"], "bom_version_id": bom_id},
        headers=csrf_headers(admin_login),
    ).json()
    confirm = client.post(f"{API}/placement-versions/{version['id']}/confirm", headers=csrf_headers(admin_login))
    assert confirm.status_code == 400
    errors = confirm.json()["detail"]["errors"]
    assert any("schema" in item for item in errors)
    assert any("surveyBy" in item for item in errors)
    assert any("confirmedBy" in item for item in errors)


def test_plan_list_pagination_and_aggregate_metrics(client, admin_login):
    project = create_project(client, admin_login)
    plan_ids = [create_plan(client, admin_login, project["id"], name=f"Plan {index}")["id"] for index in range(3)]
    created = create_version(client, admin_login, plan_ids[0], layout(rack("A01")))
    full = client.get(f"{API}/projects/{project['id']}/placement-plans").json()
    assert full["total"] == 3 and len(full["items"]) == 3
    first = next(item for item in full["items"] if item["id"] == plan_ids[0])
    assert first["version_count"] == 1 and first["latest_version"]["id"] == created["id"]
    paged = client.get(f"{API}/projects/{project['id']}/placement-plans", params={"limit": 1, "offset": 1}).json()
    assert paged["total"] == 3 and len(paged["items"]) == 1
    versions = client.get(f"{API}/placement-plans/{plan_ids[0]}/versions", params={"limit": 1}).json()
    assert versions["total"] == 1 and versions["items"][0]["id"] == created["id"]


def test_sqlite_version_conflict_maps_to_409(client, admin_login, monkeypatch):
    project = create_project(client, admin_login)
    plan = create_plan(client, admin_login, project["id"])
    first = create_version(client, admin_login, plan["id"], layout(rack("A01")))
    from app.models import PlacementVersion
    from app.routers import placement

    def duplicate(db, current_plan, payload):
        return PlacementVersion(
            plan_id=current_plan.id,
            version_no=first["version_no"],
            status="draft",
            layout_json=payload.layout_json,
            validation_json=validate_layout(payload.layout_json),
            notes=payload.notes,
        )

    monkeypatch.setattr(placement, "_next_version", duplicate)
    conflict = client.post(
        f"{API}/placement-plans/{plan['id']}/versions",
        json={"layout_json": layout(rack("A02"))},
        headers=csrf_headers(admin_login),
    )
    assert conflict.status_code == 409
    assert "并发冲突" in conflict.json()["detail"]
