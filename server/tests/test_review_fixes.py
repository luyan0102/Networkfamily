from __future__ import annotations

import importlib.util
import inspect
import threading
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.audit import _client_ip
from app.config import settings
from app.database import SessionLocal
from app.main import app
from app.models import Asset, AuditLog
from app.services.asset_service import AssetRowError, parse_u
from app.services.bom_parser import parse_bom_workbook
from app.services.tacacs_parser import parse_log_line
from tests.conftest import ADMIN_PASSWORD, ADMIN_USERNAME, create_project, csrf_headers
from tests.test_assets import (
    exported_workbook,
    import_workbook,
    setup_assets,
    workbook_bytes,
)
from tests.test_boms import _sample_workbook, _upload, XLSX_MIME
from tests.test_ops import AUTH_LINE
from tests.test_placement import (
    create_confirmed_bom,
    create_hall,
    create_plan,
    create_version,
    layout,
    rack,
)


@contextmanager
def user_session(client, admin_login, username, roles):
    created = client.post(
        "/api/v1/users",
        json={"username": username, "password": f"{username}-password", "roles": roles},
        headers=csrf_headers(admin_login),
    )
    assert created.status_code == 201, created.text
    with TestClient(app) as session_client:
        login = session_client.post(
            "/api/v1/auth/login",
            json={"username": username, "password": f"{username}-password"},
        )
        assert login.status_code == 200, login.text
        yield session_client, login.json()


def load_collector():
    path = Path(__file__).resolve().parents[2] / "scripts" / "tacacs_collector.py"
    if not path.exists():
        raise AssertionError("tacacs_collector.py missing")
    spec = importlib.util.spec_from_file_location("nf_tacacs_collector_review", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_client_ip_ignores_spoofing_unless_peer_is_trusted_proxy():
    original = settings.TRUSTED_PROXIES
    try:
        settings.TRUSTED_PROXIES = "127.0.0.1,172.16.0.0/12"
        request = SimpleNamespace(
            headers={
                "x-real-ip": "203.0.113.9",
                "x-forwarded-for": "203.0.113.9, 10.0.0.5",
            },
            client=SimpleNamespace(host="172.18.0.2"),
        )
        assert _client_ip(request) == "203.0.113.9"
        request.client.host = "198.51.100.77"
        assert _client_ip(request) == "198.51.100.77"
        invalid_header = SimpleNamespace(
            headers={"x-forwarded-for": "not-an-ip, 10.0.0.1"},
            client=SimpleNamespace(host="127.0.0.1"),
        )
        assert _client_ip(invalid_header) == "127.0.0.1"
    finally:
        settings.TRUSTED_PROXIES = original


def test_bom_create_rejects_nonfinite_and_out_of_range_numbers(client, admin_login):
    project = create_project(client, admin_login)
    headers = {**csrf_headers(admin_login), "Content-Type": "application/json"}
    url = f"/api/v1/projects/{project['id']}/boms"
    for raw in [
        '{"name":"bad","rows":[{"model":"SN5610","qty":1e999}]}',
        '{"name":"bad","rows":[{"model":"SN5610","qty":-1}]}',
        '{"name":"bad","rows":[{"model":"SN5610","qty":2000000000}]}',
        '{"name":"bad","summary":{"total_qty":1e999},"rows":[{"model":"SN5610","qty":1}]}',
    ]:
        response = client.post(url, content=raw, headers=headers)
        assert response.status_code in {400, 422}, response.text


def test_data_hall_payload_validation_rejects_bad_space_and_evidence(client, admin_login):
    project = create_project(client, admin_login)
    base_data = {
        "schema": "aolani.data-hall/v1",
        "metadata": {"version": 1, "surveyBy": "tester", "surveyDate": "2026-12-21"},
        "identity": {"name": "Hall A", "site": "Site", "hallId": "DH-01"},
        "space": {"widthMm": 30000, "depthMm": 20000, "aisleMm": 1500, "maxRacksPerRow": 16},
        "rack": {"ru": 48, "widthMm": 600, "depthMm": 1200},
        "rows": [{"id": "A", "label": "A排", "maxRacks": 16, "zone": "A", "status": "available"}],
        "utilities": {"itPowerMw": 10, "coolingMw": 12},
        "evidence": {"source": "site", "confirmedBy": "tester"},
    }
    url = f"/api/v1/projects/{project['id']}/data-halls"
    invalid_payloads = [
        {"name": "Bad", "hall_code": "DH-BAD", "data": {**base_data, "space": {**base_data["space"], "widthMm": -1}}},
        {"name": "Bad", "hall_code": "DH-BAD2", "data": {"schema": "wrong"}},
        {"name": "Bad", "hall_code": "DH-BAD4", "data": {**base_data, "evidence": {"source": "template", "confirmedBy": ""}}},
    ]
    for payload in invalid_payloads:
        response = client.post(url, json=payload, headers=csrf_headers(admin_login))
        assert response.status_code == 422, response.text
    raw_nan = client.post(
        url,
        content='{"name":"Bad","hall_code":"DH-BAD3","data":{"width_mm":NaN}}',
        headers={**csrf_headers(admin_login), "Content-Type": "application/json"},
    )
    assert raw_nan.status_code == 422, raw_nan.text
    nested_nan = client.post(
        url,
        content='{"name":"Bad","hall_code":"DH-BAD5","data":{"schema":"aolani.data-hall/v1","space":{"widthMm":30000,"extra":{"x":NaN}}}}',
        headers={**csrf_headers(admin_login), "Content-Type": "application/json"},
    )
    assert nested_nan.status_code == 422, nested_nan.text
    for invalid_date in ("2026-99-99", "2026-02-30"):
        bad_date_data = {**base_data, "metadata": {**base_data["metadata"], "surveyDate": invalid_date}}
        bad_date = client.post(
            url, json={"name": "Bad date", "hall_code": "DH-DATE", "data": bad_date_data}, headers=csrf_headers(admin_login)
        )
        assert bad_date.status_code == 422, bad_date.text
    created = client.post(url, json={"name": "Good", "hall_code": "DH-01", "data": base_data}, headers=csrf_headers(admin_login))
    assert created.status_code == 201, created.text
    hall_id = created.json()["id"]
    bad_patch = client.patch(
        f"/api/v1/data-halls/{hall_id}",
        json={"data": {"width_mm": 0}},
        headers=csrf_headers(admin_login),
    )
    assert bad_patch.status_code == 422, bad_patch.text
    from app.models import DataHall
    from app.routers.placement import _hall_evidence_errors

    invalid_model = DataHall(
        project_id=project["id"],
        name="Invalid date hall",
        hall_code="DH-INVALID",
        data_json={**base_data, "metadata": {**base_data["metadata"], "surveyDate": "2026-02-30"}},
        created_by_id=admin_login["user"]["id"],
    )
    evidence_errors = _hall_evidence_errors(invalid_model)
    assert any("勘测日期" in message for message in evidence_errors), evidence_errors
    good_patch = client.patch(
        f"/api/v1/data-halls/{hall_id}",
        json={"data": {**base_data, "space": {**base_data["space"], "widthMm": 32000}}},
        headers=csrf_headers(admin_login),
    )
    assert good_patch.status_code == 200, good_patch.text


def test_asset_patch_limits_and_role_isolation(client, admin_login):
    project, _ = setup_assets(client, admin_login)
    listing = client.get(f"/api/v1/projects/{project['id']}/assets")
    assert listing.status_code == 200
    asset_id = listing.json()["items"][0]["id"]
    headers = csrf_headers(admin_login)
    assert client.patch(f"/api/v1/assets/{asset_id}", json={"u_end": 9999}, headers=headers).status_code == 422
    assert client.patch(f"/api/v1/assets/{asset_id}", json={"notes": "x" * 5001}, headers=headers).status_code == 422
    infinite_json = client.patch(
        f"/api/v1/assets/{asset_id}",
        content='{"ports_json":{"x":1e999}}',
        headers={**headers, "Content-Type": "application/json"},
    )
    assert infinite_json.status_code == 422
    nested_infinite_json = client.patch(
        f"/api/v1/assets/{asset_id}",
        content='{"ports_json":{"outer":{"inner":NaN}}}',
        headers={**headers, "Content-Type": "application/json"},
    )
    assert nested_infinite_json.status_code == 422
    ok = client.patch(
        f"/api/v1/assets/{asset_id}",
        json={"owner": "Asset Owner", "u_start": 2, "u_end": 8, "ports_json": {"eth0": "up"}},
        headers=headers,
    )
    assert ok.status_code == 200, ok.text

    for username, roles, asset_status, ops_status in [
        ("viewer-r", ["viewer"], 403, 200),
        ("ops-r", ["ops"], 403, 200),
        ("planner-r", ["planner"], 403, 200),
        ("auditor-r", ["auditor"], 403, 200),
    ]:
        with user_session(client, admin_login, username, roles) as (role_client, _login):
            assert role_client.get(f"/api/v1/projects/{project['id']}/assets").status_code == asset_status
            assert role_client.get(f"/api/v1/assets/{asset_id}").status_code == asset_status
            assert role_client.get(f"/api/v1/assets/{asset_id}/history").status_code == asset_status
            assert role_client.get("/api/v1/assets/export.xlsx", params={"project_id": project["id"]}).status_code == asset_status
            assert role_client.get("/api/v1/ops/tacacs/accounts").status_code == ops_status
            assert role_client.get("/api/v1/ops/tacacs/events").status_code == ops_status
            assert role_client.get("/api/v1/ops/tacacs/summary").status_code == ops_status


def test_bom_upload_defaults_llm_off(client, admin_login, monkeypatch):
    from app.routers import boms as boms_router

    calls = []
    original = boms_router.parse_bom_workbook

    def spy(path, filename, use_llm=True, preferred_sheet=None):
        calls.append(use_llm)
        return original(path, filename, use_llm=use_llm, preferred_sheet=preferred_sheet)

    monkeypatch.setattr(boms_router, "parse_bom_workbook", spy)
    project = create_project(client, admin_login)
    response = client.post(
        f"/api/v1/projects/{project['id']}/boms/upload",
        files={"file": ("sample.xlsx", _sample_workbook(), XLSX_MIME)},
        data={"name": "默认关闭大模型"},
        headers=csrf_headers(admin_login),
    )
    assert response.status_code == 201, response.text
    assert calls == [False]
    assert inspect.signature(parse_bom_workbook).parameters["use_llm"].default is False


def test_tacacs_failure_words_and_asset_unique_constraint():
    collector = load_collector()
    for phrase in ("login unsuccessful", "login not successful", "login failed"):
        line = AUTH_LINE.replace("login succeeded", phrase)
        backend = parse_log_line("authentication", line)
        assert backend is not None and backend["result"] == "failure" and backend["risk_level"] == "warning"
        script = collector.parse_log_line("authentication", line)
        assert script is not None and script["result"] == "failure" and script["risk_level"] == "warning"

    constraint = next(
        (item for item in Asset.__table__.constraints if getattr(item, "name", None) == "uq_assets_project_source_key"),
        None,
    )
    assert constraint is not None
    assert [column.name for column in constraint.columns] == ["project_id", "source_key"]


def test_input_bounds_for_asset_import_and_bom_answers(client, admin_login):
    for value in (1e20, "1e20", 999):
        with pytest.raises(AssetRowError):
            parse_u(value)
    assert parse_u(48) == 48
    assert parse_u("") is None

    project, _ = setup_assets(client, admin_login)
    workbook = exported_workbook(client, project["id"])
    sheet = workbook["资产台账"]
    columns = {cell.value: cell.column for cell in sheet[1]}
    target_row = next(
        row for row in range(2, sheet.max_row + 1) if sheet.cell(row, columns["资产编号"]).value == "SN5610-0001"
    )
    sheet.cell(target_row, columns["U起始"]).value = 1e20
    imported = import_workbook(client, admin_login, project["id"], workbook_bytes(workbook))
    assert imported.status_code == 200, imported.text
    assert imported.json()["error_count"] >= 1

    upload_project = create_project(client, admin_login, name="Question bounds", code="QB-001")
    uploaded = _upload(client, admin_login, upload_project["id"])
    assert uploaded.status_code == 201, uploaded.text
    bom_id = uploaded.json()["bom"]["id"]
    question_id = uploaded.json()["questions"][0]["id"]
    rejected = client.post(
        f"/api/v1/boms/{bom_id}/questions/{question_id}/answer",
        json={"answer": "1e300"},
        headers=csrf_headers(admin_login),
    )
    assert rejected.status_code == 400, rejected.text
    detail = client.get(f"/api/v1/boms/{bom_id}").json()
    assert detail["questions"][0]["status"] == "open"


def test_nested_nan_json_returns_4xx_not_500(client, admin_login):
    project = create_project(client, admin_login)
    headers = {**csrf_headers(admin_login), "Content-Type": "application/json"}
    nested_bom = client.post(
        f"/api/v1/projects/{project['id']}/boms",
        content='{"name":"bad","summary":{"nested":{"x":NaN}},"rows":[{"model":"X","qty":1}]}',
        headers=headers,
    )
    assert nested_bom.status_code in {400, 422}, nested_bom.text
    nested_input = client.post(
        f"/api/v1/projects/{project['id']}/boms",
        content='{"name":"bad","input_json":{"nested":[{"x":1e999}]},"rows":[{"model":"X","qty":1}]}',
        headers=headers,
    )
    assert nested_input.status_code in {400, 422}, nested_input.text

    plan = client.post(
        f"/api/v1/projects/{project['id']}/placement-plans",
        json={"name": "NaN plan"},
        headers=csrf_headers(admin_login),
    )
    assert plan.status_code == 201, plan.text
    plan_id = plan.json()["id"]
    nested_layout = client.post(
        f"/api/v1/placement-plans/{plan_id}/versions",
        content='{"layout_json":{"schema":"nf.placement/v1","meta":{"x":NaN},"racks":[{"rack_code":"A01","components":[{"role":"GPU","model":"GB300 NVL72","qty":1}]}]}}',
        headers=headers,
    )
    assert nested_layout.status_code == 422, nested_layout.text
    valid_layout = layout(rack("A01"))
    created = client.post(
        f"/api/v1/placement-plans/{plan_id}/versions",
        json={"layout_json": valid_layout},
        headers=csrf_headers(admin_login),
    )
    assert created.status_code == 201, created.text
    version_id = created.json()["id"]
    nested_patch = client.patch(
        f"/api/v1/placement-versions/{version_id}",
        content='{"layout_json":{"schema":"nf.placement/v1","meta":{"x":NaN},"racks":[{"rack_code":"A01","components":[{"role":"GPU","model":"GB300 NVL72","qty":1}]}]}}',
        headers=headers,
    )
    assert nested_patch.status_code == 422, nested_patch.text


def test_placement_confirm_and_patch_are_atomic_under_sqlite(client, admin_login):
    project = create_project(client, admin_login)
    hall = create_hall(client, admin_login, project["id"])
    layout_json = layout(rack("A01"))
    bom_id = create_confirmed_bom(client, admin_login, project["id"], layout_json)
    plan = create_plan(client, admin_login, project["id"])
    version = create_version(client, admin_login, plan["id"], layout_json)
    patched = client.patch(
        f"/api/v1/placement-versions/{version['id']}",
        json={"data_hall_id": hall["id"], "bom_version_id": bom_id},
        headers=csrf_headers(admin_login),
    )
    assert patched.status_code == 200, patched.text

    def login_client(session_client):
        response = session_client.post(
            "/api/v1/auth/login", json={"username": ADMIN_USERNAME, "password": ADMIN_PASSWORD}
        )
        assert response.status_code == 200, response.text
        return response.json()

    confirm_url = f"/api/v1/placement-versions/{version['id']}/confirm"
    barrier = threading.Barrier(2)
    results = []

    def confirm_once():
        with TestClient(app) as thread_client:
            login_data = login_client(thread_client)
            barrier.wait()
            response = thread_client.post(confirm_url, headers=csrf_headers(login_data))
            results.append(response.status_code)

    threads = [threading.Thread(target=confirm_once) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sorted(results) == [200, 409], results
    db = SessionLocal()
    try:
        assert (
            db.query(AuditLog)
            .filter(AuditLog.action == "placement.version.confirm", AuditLog.entity_id == version["id"])
            .count()
            == 1
        )
    finally:
        db.close()

    layout_two = layout(rack("B01"))
    bom_two = create_confirmed_bom(client, admin_login, project["id"], layout_two, name="BOM 2")
    plan_two = create_plan(client, admin_login, project["id"], name="Plan 2")
    version_two = create_version(client, admin_login, plan_two["id"], layout_two)
    patched_two = client.patch(
        f"/api/v1/placement-versions/{version_two['id']}",
        json={"data_hall_id": hall["id"], "bom_version_id": bom_two},
        headers=csrf_headers(admin_login),
    )
    assert patched_two.status_code == 200, patched_two.text
    barrier = threading.Barrier(2)
    results = []

    def patch_once():
        with TestClient(app) as thread_client:
            login_data = login_client(thread_client)
            barrier.wait()
            response = thread_client.patch(
                f"/api/v1/placement-versions/{version_two['id']}",
                json={"notes": "MUTATED-AFTER-CONFIRM", "layout_json": layout(rack("B01", qty=2))},
                headers=csrf_headers(login_data),
            )
            results.append(("patch", response.status_code))

    def confirm_second():
        with TestClient(app) as thread_client:
            login_data = login_client(thread_client)
            barrier.wait()
            response = thread_client.post(
                f"/api/v1/placement-versions/{version_two['id']}/confirm",
                headers=csrf_headers(login_data),
            )
            results.append(("confirm", response.status_code))

    threads = [threading.Thread(target=patch_once), threading.Thread(target=confirm_second)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sorted(code for _, code in results) == [200, 409], results
    final = client.get(f"/api/v1/placement-versions/{version_two['id']}").json()
    if final["status"] == "confirmed":
        assert final["notes"] != "MUTATED-AFTER-CONFIRM"
        assert final["layout_json"]["racks"][0]["components"][0]["qty"] == 1


def test_confirmation_checks_disappearing_models_duplicate_rack_uid_and_huge_int(client, admin_login):
    from app.services.asset_service import asset_specs
    from app.services.placement_io import validate_layout

    project = create_project(client, admin_login)
    plan = create_plan(client, admin_login, project["id"])
    hall = create_hall(client, admin_login, project["id"], hall_code="DH-01")
    gpu_rack = rack("A01", position=1, model="GB300 NVL72", qty=1)
    switch_rack = rack("A02", position=2, model="SN5610", qty=2)
    bom_id = create_confirmed_bom(client, admin_login, project["id"], layout(gpu_rack, switch_rack))
    only_gpu = layout(gpu_rack)
    version = client.post(
        f"/api/v1/placement-plans/{plan['id']}/versions",
        json={"layout_json": only_gpu, "data_hall_id": hall["id"], "bom_version_id": bom_id},
        headers=csrf_headers(admin_login),
    ).json()
    confirmed = client.post(f"/api/v1/placement-versions/{version['id']}/confirm", headers=csrf_headers(admin_login))
    assert confirmed.status_code == 400, confirmed.text
    errors = confirmed.json()["detail"]["errors"]
    assert any("数量不守恒" in item and "sn5610" in item.lower() for item in errors), errors

    duplicate_rack_a = {**rack("DUP-A", position=1), "rack_uid": "legacy-rack-7"}
    duplicate_rack_b = {**rack("DUP-B", position=2), "rack_uid": "legacy-rack-7"}
    duplicate_layout = layout(duplicate_rack_a, duplicate_rack_b)
    validation = validate_layout(duplicate_layout)
    assert any("rack_uid 重复" in item for item in validation["errors"]), validation
    duplicate_bom = create_confirmed_bom(client, admin_login, project["id"], duplicate_layout, name="Duplicate UID BOM")
    duplicate_version = client.post(
        f"/api/v1/placement-plans/{plan['id']}/versions",
        json={"layout_json": duplicate_layout, "data_hall_id": hall["id"], "bom_version_id": duplicate_bom},
        headers=csrf_headers(admin_login),
    ).json()
    duplicate_confirm = client.post(f"/api/v1/placement-versions/{duplicate_version['id']}/confirm", headers=csrf_headers(admin_login))
    assert duplicate_confirm.status_code == 400, duplicate_confirm.text
    assert any("rack_uid 重复" in item for item in duplicate_confirm.json()["detail"]["errors"])
    with pytest.raises(ValueError, match="rack_uid 重复"):
        asset_specs(duplicate_layout)

    specs = asset_specs(
        {
            "racks": [
                {
                    "rack_uid": "hps-1", "rack_code": "H01", "rack_type": "hps", "hall_code": "DH-01",
                    "components": [
                        {"role": "HPS 服务器", "model": "HPS 服务器（2×400G）", "qty": 4},
                        {"role": "普通服务器", "model": "普通服务器（200G×2）", "qty": 3},
                    ],
                }
            ]
        }
    )
    assert len(specs) == 7
    assert all(spec.u_height == 2 for spec in specs), [spec.u_height for spec in specs]

    huge = "9" * 400
    huge_response = client.post(
        f"/api/v1/projects/{project['id']}/data-halls",
        content='{"name":"Huge","hall_code":"HUGE","data":{"schema":"aolani.data-hall/v1","space":{"widthMm":' + huge + '}}}',
        headers={**csrf_headers(admin_login), "Content-Type": "application/json"},
    )
    assert huge_response.status_code == 422, huge_response.text


def test_asset_sync_assigns_network_role_codes(client, admin_login):
    from tests.test_assets import make_version

    project = create_project(client, admin_login)
    layout_json = {
        "data_hall": {"hall_code": "H01", "name": "Hall one"},
        "racks": [
            {
                "rack_uid": "role-rack-1", "hall_code": "H01", "rack_code": "A01", "rack_type": "network",
                "row_id": "R1", "position": 1,
                "components": [
                    {"role": "东西向 Leaf", "role_code": "GS0", "model": "SN5610", "qty": 1},
                    {"role": "南北向 Spine", "role_code": "S1", "model": "SN5610", "qty": 1},
                    {"role": "OOB管理 Spine", "role_code": "MS1", "model": "SN4700", "qty": 1},
                ],
            },
            {
                "rack_uid": "role-rack-2", "hall_code": "H01", "rack_code": "A02", "rack_type": "core",
                "row_id": "R1", "position": 2,
                "components": [
                    {"role": "Border Leaf", "role_code": "border", "model": "SN4700", "qty": 1},
                    {"role": "SN2201 机架内 TOR（随柜附带）", "role_code": "BS0", "model": "SN2201", "qty": 1},
                    {"role": "OOB管理 Leaf", "role_code": "MS0", "model": "SN2201", "qty": 1},
                ],
            },
        ],
    }
    version = make_version(project["id"], admin_login["user"]["id"], layout_json)
    synced = client.post(f"/api/v1/placement-versions/{version['id']}/assets:sync", headers=csrf_headers(admin_login))
    assert synced.status_code == 200, synced.text
    assets = client.get(f"/api/v1/projects/{project['id']}/assets").json()["items"]
    roles = {(item["model"], item["role_code"]): item["role"] for item in assets}
    assert roles[("SN5610", "GS0")] == "GS0 东西向 Leaf"
    assert roles[("SN5610", "S1")] == "S1 南北向 Spine"
    assert roles[("SN4700", "MS1")] == "MS1 OOB管理 Spine"
    assert roles[("SN4700", "border")] == "border Border Leaf"
    assert roles[("SN2201", "BS0")] == "BS0 SN2201 机架内 TOR（随柜附带）"
    assert roles[("SN2201", "MS0")] == "MS0 OOB管理 Leaf"
    # Exported asset ledger keeps the combined role code + device role with U heights.
    workbook = exported_workbook(client, project["id"])
    rows = list(workbook["资产台账"].iter_rows(values_only=True))
    assert any(row[2] == "GS0 东西向 Leaf" for row in rows[1:]), rows[:4]
    assert any(row[2] == "BS0 SN2201 机架内 TOR（随柜附带）" and row[3] == 1 for row in rows[1:]), rows[:4]
