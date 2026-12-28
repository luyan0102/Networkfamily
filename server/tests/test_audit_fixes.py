from __future__ import annotations

from copy import deepcopy
from io import BytesIO

from openpyxl import Workbook, load_workbook

from fastapi.testclient import TestClient

from app.database import SessionLocal
from app.main import app
from app.models import Asset
from app.services.tacacs_parser import parse_log_line
from tests.conftest import create_project, csrf_headers
from tests.test_assets import (
    exported_workbook,
    import_workbook,
    make_version,
    sample_layout,
    setup_assets,
    sync,
    workbook_bytes,
)
from tests.test_ops import AUTH_LINE
from tests.test_boms import _upload


def test_confirmed_bom_rejects_question_answer(client, admin_login):
    project = create_project(client, admin_login)
    response = _upload(client, admin_login, project["id"])
    assert response.status_code == 201, response.text
    payload = response.json()
    bom_id = payload["bom"]["id"]
    question_id = payload["questions"][0]["id"]
    answered = client.post(
        f"/api/v1/boms/{bom_id}/questions/{question_id}/answer",
        json={"answer": "2"},
        headers=csrf_headers(admin_login),
    )
    assert answered.status_code == 200, answered.text
    confirmed = client.post(f"/api/v1/boms/{bom_id}/confirm", headers=csrf_headers(admin_login))
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["status"] == "confirmed"
    blocked = client.post(
        f"/api/v1/boms/{bom_id}/questions/{question_id}/answer",
        json={"answer": "99"},
        headers=csrf_headers(admin_login),
    )
    assert blocked.status_code == 409
    detail = client.get(f"/api/v1/boms/{bom_id}").json()
    answered_row = next(row for row in detail["rows"] if row["source_row"] == 5)
    assert answered_row["qty"] == 2
    assert detail["status"] == "confirmed"


def test_assets_removed_and_reappearing_restore_previous_status(client, admin_login):
    project = create_project(client, admin_login)
    version1 = make_version(project["id"], admin_login["user"]["id"])
    created = sync(client, admin_login, version1["id"])
    assert created.status_code == 200, created.text
    assets = client.get(f"/api/v1/projects/{project['id']}/assets").json()["items"]
    gpu = next(item for item in assets if item["model"] == "GB300 NVL72")
    patched = client.patch(
        f"/api/v1/assets/{gpu['id']}",
        json={"status": "in_stock", "serial_no": "GPU-SERIAL-1"},
        headers=csrf_headers(admin_login),
    )
    assert patched.status_code == 200, patched.text

    removed_layout = deepcopy(sample_layout())
    removed_layout["racks"] = [removed_layout["racks"][0]]
    version2 = make_version(project["id"], admin_login["user"]["id"], layout=removed_layout, plan_id=version1["plan_id"])
    removed = sync(client, admin_login, version2["id"])
    assert removed.status_code == 200, removed.text
    assert removed.json()["removed"] == 1
    assert client.get(f"/api/v1/assets/{gpu['id']}").json()["status"] == "removed"

    version3 = make_version(project["id"], admin_login["user"]["id"], layout=sample_layout(), plan_id=version1["plan_id"])
    restored = sync(client, admin_login, version3["id"])
    assert restored.status_code == 200, restored.text
    detail = client.get(f"/api/v1/assets/{gpu['id']}").json()
    assert detail["status"] == "in_stock"
    assert detail["serial_no"] == "GPU-SERIAL-1"


def test_asset_u_range_validation_for_patch_and_excel_import(client, admin_login):
    project, _ = setup_assets(client, admin_login)
    asset_id = client.get(f"/api/v1/projects/{project['id']}/assets").json()["items"][0]["id"]
    headers = csrf_headers(admin_login)
    bad_both = client.patch(
        f"/api/v1/assets/{asset_id}",
        json={"u_start": 10, "u_end": 5},
        headers=headers,
    )
    assert bad_both.status_code == 422
    seeded = client.patch(
        f"/api/v1/assets/{asset_id}",
        json={"u_start": 2, "u_end": 8},
        headers=headers,
    )
    assert seeded.status_code == 200, seeded.text
    bad_one = client.patch(f"/api/v1/assets/{asset_id}", json={"u_start": 9}, headers=headers)
    assert bad_one.status_code == 422
    bad_end = client.patch(f"/api/v1/assets/{asset_id}", json={"u_end": 1}, headers=headers)
    assert bad_end.status_code == 422
    detail = client.get(f"/api/v1/assets/{asset_id}").json()
    assert (detail["u_start"], detail["u_end"]) == (2, 8)

    workbook = exported_workbook(client, project["id"])
    sheet = workbook["资产台账"]
    columns = {cell.value: cell.column for cell in sheet[1]}
    target_row = next(
        row
        for row in range(2, sheet.max_row + 1)
        if sheet.cell(row, columns["资产编号"]).value == detail["asset_no"]
    )
    sheet.cell(target_row, columns["U起始"]).value = 12
    sheet.cell(target_row, columns["U结束"]).value = 4
    response = import_workbook(client, admin_login, project["id"], workbook_bytes(workbook))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["error_count"] == 1
    assert body["errors"][0]["message"] == "U位结束不能小于起始U位"
    after = client.get(f"/api/v1/assets/{asset_id}").json()
    assert (after["u_start"], after["u_end"]) == (2, 8)


def test_tacacs_unsuccessful_is_failure_not_success():
    line = AUTH_LINE.replace("shell login succeeded", "shell login unsuccessful")
    event = parse_log_line("authentication", line)
    assert event is not None
    assert event["result"] == "failure"
    assert event["risk_level"] == "warning"


def test_project_status_change_requires_admin(client, admin_login):
    project = create_project(client, admin_login, code="NET-STATUS")
    created = client.post(
        "/api/v1/users",
        json={"username": "planner-status", "password": "planner-password", "roles": ["planner"]},
        headers=csrf_headers(admin_login),
    )
    assert created.status_code == 201, created.text
    with TestClient(app) as planner:
        login = planner.post(
            "/api/v1/auth/login",
            json={"username": "planner-status", "password": "planner-password"},
        )
        assert login.status_code == 200, login.text
        headers = csrf_headers(login.json())
        denied = planner.patch(
            f"/api/v1/projects/{project['id']}",
            json={"status": "archived"},
            headers=headers,
        )
        assert denied.status_code == 403
        renamed = planner.patch(
            f"/api/v1/projects/{project['id']}",
            json={"name": "Renamed by planner"},
            headers=headers,
        )
        assert renamed.status_code == 403, "Part 2 design/project edits require admin" 
    archived = client.patch(
        f"/api/v1/projects/{project['id']}",
        json={"status": "archived"},
        headers=csrf_headers(admin_login),
    )
    assert archived.status_code == 200, archived.text
    assert archived.json()["status"] == "archived"


def test_logout_revokes_existing_token_and_login_is_rate_limited(client, admin_login):
    old_token = client.cookies.get("nf_session")
    assert old_token
    logout = client.post("/api/v1/auth/logout", headers=csrf_headers(admin_login))
    assert logout.status_code == 200
    replay = client.get("/api/v1/auth/me", headers={"Cookie": f"nf_session={old_token}"})
    assert replay.status_code == 401

    fresh = client.post(
        "/api/v1/auth/login",
        json={"username": "admin", "password": "admin-password"},
    )
    assert fresh.status_code == 200
    created = client.post(
        "/api/v1/users",
        json={"username": "rate-limit-user", "password": "correct-password", "roles": ["viewer"]},
        headers=csrf_headers(fresh.json()),
    )
    assert created.status_code == 201, created.text
    with TestClient(app) as limiter:
        for _ in range(5):
            failed = limiter.post(
                "/api/v1/auth/login",
                json={"username": "rate-limit-user", "password": "wrong-password"},
            )
            assert failed.status_code == 401
        blocked = limiter.post(
            "/api/v1/auth/login",
            json={"username": "rate-limit-user", "password": "correct-password"},
        )
        assert blocked.status_code == 429
        assert "Retry-After" in blocked.headers


def test_cross_sheet_row_questions_are_isolated(client, admin_login):
    project = create_project(client, admin_login, code="NET-SHEETS")
    workbook = Workbook()
    sheet_a = workbook.active
    sheet_a.title = "SheetA"
    headers = ["Cat1", "Cat2", "OPN", "MLNX OPN", "Qty", "Description", "Type", "Comment"]
    sheet_a.append(headers)
    sheet_a.append(["Compute", "Node", "OEM", "GB300NVL72", 10, "MGX GB300 NVL72", "Server", ""])
    sheet_a.append(["A", "B", "C", "D", "E", "F", "G", "H"])
    sheet_a.append(["A", "B", "C", "D", "E", "F", "G", "H"])
    sheet_a.append(["Converged Eth", "Leaf", "CUSTOMER", "SW-A", None, "TAN Leaf", "Switch", ""])
    sheet_b = workbook.create_sheet("SheetB")
    sheet_b.append(headers)
    sheet_b.append(["HPS", "Leaf", "CUSTOMER", "STORAGE", 8, "Storage Appliance", "Server", ""])
    sheet_b.append(["A", "B", "C", "D", "E", "F", "G", "H"])
    sheet_b.append(["A", "B", "C", "D", "E", "F", "G", "H"])
    sheet_b.append(["OOB", "Leaf", "CUSTOMER", "SW-B", None, "OOB Leaf", "Switch", ""])
    output = BytesIO()
    workbook.save(output)
    response = client.post(
        f"/api/v1/projects/{project['id']}/boms/upload",
        files={"file": ("multi.xlsx", output.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        data={"name": "Multi sheet", "use_llm": "false"},
        headers=csrf_headers(admin_login),
    )
    assert response.status_code == 201, response.text
    payload = response.json()
    keys = {question["field_key"] for question in payload["questions"]}
    assert "row:SheetA:5:qty" in keys and "row:SheetB:5:qty" in keys
    target = next(question for question in payload["questions"] if question["field_key"] == "row:SheetA:5:qty")
    answered = client.post(
        f"/api/v1/boms/{payload['bom']['id']}/questions/{target['id']}/answer",
        json={"answer": "7"},
        headers=csrf_headers(admin_login),
    )
    assert answered.status_code == 200, answered.text
    detail = client.get(f"/api/v1/boms/{payload['bom']['id']}").json()
    rows = {row["model"]: row for row in detail["rows"] if row["model"] in {"SW-A", "SW-B"}}
    assert rows["SW-A"]["qty"] == 7
    assert rows["SW-B"]["qty"] == 0, "answering SheetA row 5 must not modify SheetB row 5"


def test_concurrent_bom_version_conflict_returns_409(client, admin_login, monkeypatch):
    import app.routers.boms as boms_router

    project = create_project(client, admin_login, code="NET-RACE")
    headers = csrf_headers(admin_login)
    first = client.post(
        f"/api/v1/projects/{project['id']}/boms",
        json={"name": "First", "rows": [{"model": "SN5610", "qty": 2}]},
        headers=headers,
    )
    assert first.status_code == 201, first.text
    monkeypatch.setattr(boms_router, "_next_version", lambda db, project_id: 1)
    conflict = client.post(
        f"/api/v1/projects/{project['id']}/boms",
        json={"name": "Race", "rows": [{"model": "SN5610", "qty": 2}]},
        headers=headers,
    )
    assert conflict.status_code == 409
    listing = client.get(f"/api/v1/projects/{project['id']}/boms")
    assert listing.status_code == 200
    assert listing.json()["total"] == 1


def test_asset_export_is_not_silently_truncated_at_5000(client, admin_login):
    project = create_project(client, admin_login, code="NET-EXPORT")
    db = SessionLocal()
    try:
        for index in range(5001):
            db.add(Asset(
                project_id=project["id"],
                asset_no=f"SN5610-{index + 1:04d}",
                model="SN5610",
                model_key="SN5610",
                asset_seq=index + 1,
                role="东西向 Leaf",
                u_height=2,
                status="pending",
                hall_id="H01",
                row_id="R1",
                rack_code="A01",
                su="SU1",
                ports_json={},
                source_key=f"东西向 Leaf|SN5610|{index + 1}",
            ))
        db.commit()
    finally:
        db.close()
    response = client.get("/api/v1/assets/export.xlsx", params={"project_id": project["id"]})
    assert response.status_code == 200, response.text
    workbook = load_workbook(BytesIO(response.content), read_only=True)
    try:
        rows = list(workbook["资产台账"].iter_rows(min_row=2, values_only=True))
        assert sum(1 for row in rows if row and row[0]) == 5001
    finally:
        workbook.close()
