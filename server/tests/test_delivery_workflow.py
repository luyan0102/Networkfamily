from __future__ import annotations

from fastapi.testclient import TestClient

from app.config import settings
from app.main import app
from tests.conftest import create_project, csrf_headers

API = "/api/v1"


def document():
    return {
        "devices": [
            {"id": "sw-1", "kind": "switch", "name": "Leaf A", "model": "SN5610", "rack_code": "A01", "source_ref": "planned", "notes": None, "site_added": False},
            {"id": "sw-2", "kind": "switch", "name": "Leaf B", "model": "SN5610", "rack_code": "A02", "source_ref": "planned", "notes": None, "site_added": False},
            {"id": "srv-1", "kind": "server", "name": "HPS-1", "model": "HPS", "rack_code": "B01", "source_ref": "planned", "notes": None, "site_added": False},
        ],
        "ports": [
            {"id": "a1", "device_id": "sw-1", "name": "Eth1/1", "role": "switch_port", "nic_id": None, "speed": "400G", "breakout_lanes": 1},
            {"id": "b1", "device_id": "sw-2", "name": "Eth1/1", "role": "switch_port", "nic_id": None, "speed": "400G", "breakout_lanes": 1},
            {"id": "s1", "device_id": "srv-1", "name": "BF1", "role": "nic_port", "nic_id": "nic-1", "speed": "400G", "breakout_lanes": 1},
            {"id": "a2", "device_id": "sw-1", "name": "Eth1/2", "role": "switch_port", "nic_id": None, "speed": "400G", "breakout_lanes": 1},
        ],
        "links": [
            {"id": "link-1", "name": "Fabric uplink", "kind": "switch_interconnect", "a": {"device_id": "sw-1", "port_id": "a1", "lane": None}, "b": {"device_id": "sw-2", "port_id": "b1", "lane": None}, "media": "MPO", "notes": None, "source": "manual"},
            {"id": "link-2", "name": "Server access", "kind": "server_access", "a": {"device_id": "srv-1", "port_id": "s1", "lane": None}, "b": {"device_id": "sw-1", "port_id": "a2", "lane": None}, "media": "DAC", "notes": None, "source": "manual"},
        ],
    }


def _login_user(client, admin_login, username, roles, grant=None):
    created = client.post(
        f"{API}/users", json={"username": username, "password": "user-password", "roles": roles},
        headers=csrf_headers(admin_login),
    )
    assert created.status_code == 201, created.text
    user = created.json()
    if grant:
        response = client.post(
            f"{API}/permissions/grants",
            json={"subject_type": "user", "subject_id": user["id"], "permission": grant},
            headers=csrf_headers(admin_login),
        )
        assert response.status_code == 201, response.text
    session = TestClient(app)
    session.__enter__()
    login = session.post(f"{API}/auth/login", json={"username": username, "password": "user-password"})
    assert login.status_code == 200, login.text
    return session, login.json(), user


def _setup_published_revision(client, admin_login):
    project = create_project(client, admin_login, code="AL03-DELIVERY")
    plan = client.post(f"{API}/projects/{project['id']}/connection-plans", json={"name": "Delivery plan"}, headers=csrf_headers(admin_login)).json()
    revision = client.post(f"{API}/connection-plans/{plan['id']}/revisions", json={"document": document()}, headers=csrf_headers(admin_login)).json()
    published = client.post(f"{API}/connection-revisions/{revision['id']}/publish", json={"expected_lock_version": 0}, headers=csrf_headers(admin_login))
    assert published.status_code == 200, published.text
    return project, plan, published.json()


def test_delivery_confirm_endtable_deploy_login_check_and_enter_operations_gate(client, admin_login, monkeypatch):
    project, plan, revision = _setup_published_revision(client, admin_login)
    rid = revision["id"]
    delivery, delivery_login, _ = _login_user(client, admin_login, "delivery-builder", ["viewer"], grant="delivery:access")
    viewer, viewer_login, _ = _login_user(client, admin_login, "plain-ops", ["viewer"])
    try:
        # Non-delivery user cannot access Part 3 endpoints.
        assert viewer.get(f"{API}/connection-revisions/{rid}/deployment-tasks").status_code == 403
        # Published revision must be confirmed separately; lock increments on confirm.
        confirmed = delivery.post(
            f"{API}/connection-revisions/{rid}/confirm-endtable",
            json={"expected_lock_version": revision["lock_version"]}, headers=csrf_headers(delivery_login),
        )
        assert confirmed.status_code == 200, confirmed.text
        assert confirmed.json()["endtable_confirmed_at"] and confirmed.json()["endtable_confirmation"]["links"]
        assert confirmed.json()["lock_version"] == revision["lock_version"] + 1
        again = delivery.post(
            f"{API}/connection-revisions/{rid}/confirm-endtable",
            json={"expected_lock_version": confirmed.json()["lock_version"]}, headers=csrf_headers(delivery_login),
        )
        assert again.status_code == 409

        generated = delivery.post(
            f"{API}/connection-revisions/{rid}/deployment-tasks/generate",
            json={}, headers=csrf_headers(delivery_login),
        )
        assert generated.status_code == 200, generated.text
        tasks = generated.json()["tasks"]
        assert len(tasks) == 5 and generated.json()["summary"]["all_complete"] is False
        assert {t["task_type"] for t in tasks} == {"device", "link"}

        # Device access metadata (no plaintext secrets) + SN; reject unknown extra fields.
        bad = delivery.put(
            f"{API}/connection-revisions/{rid}/device-access",
            json={"entries": [{"device_id": "sw-1", "password": "plaintext"}]}, headers=csrf_headers(delivery_login),
        )
        assert bad.status_code == 422
        entries = []
        for device_id, rack, ip, cred in [("sw-1", "A01", "10.0.0.1", "vault://dev/sw-1"), ("sw-2", "A02", "10.0.0.2", "vault://dev/sw-2"), ("srv-1", "B01", "10.0.0.3", "vault://dev/srv-1")]:
            entries.append({"device_id": device_id, "sn": "SN-" + device_id, "rack_code": rack, "unit_no": "U10", "mgmt_ip": ip, "oob_ip": "192.0.2.10", "login_protocol": "SSH", "port": "22", "username": "ops", "auth_method": "vault", "credential_ref": cred})
        saved = delivery.put(
            f"{API}/connection-revisions/{rid}/device-access",
            json={"entries": entries}, headers=csrf_headers(delivery_login),
        )
        assert saved.status_code == 200, saved.text
        assert saved.json()["summary"]["all_passed"] is False

        # Gate must block before deployment tasks verified and login checks pass.
        early = client.post(f"{API}/connection-revisions/{rid}/enter-operations", headers=csrf_headers(admin_login))
        assert early.status_code == 422
        detail = early.json()["detail"]["errors"]
        assert any("部署实施未全部完成" in item for item in detail)
        assert any("设备登录" in item or "登录检查" in item for item in detail)

        # Verify all deployment tasks.
        for task in tasks:
            response = delivery.patch(
                f"{API}/deployment-tasks/{task['id']}",
                json={"status": "verified", "assignee": "field-team", "notes": "done"}, headers=csrf_headers(delivery_login),
            )
            assert response.status_code == 200, response.text
        summary = delivery.get(f"{API}/connection-revisions/{rid}/deployment-tasks").json()["summary"]
        assert summary["all_complete"] is True and summary["blocking_count"] == 0

        # Collector targets + ingest (token authenticated), all pass.
        monkeypatch.setattr(settings, "TACACS_INGEST_TOKEN", "test-ingest-token")
        headers = {"X-Ingest-Token": "test-ingest-token"}
        targets = client.get(f"{API}/ops/device-login-checks/targets", params={"revision_id": rid}, headers=headers)
        assert targets.status_code == 200 and len(targets.json()["targets"]) == 3
        results = [{"revision_id": rid, "device_id": item["device_id"], "connectivity_ok": True, "auth_ok": True, "collect_ok": True, "error": ""} for item in targets.json()["targets"]]
        ingest = client.post(f"{API}/ops/device-login-checks/ingest", json={"results": results}, headers=headers)
        assert ingest.status_code == 200 and ingest.json()["updated"] == 3
        checks = delivery.get(f"{API}/connection-revisions/{rid}/login-checks").json()["summary"]
        assert checks["all_passed"] is True and checks["failed_count"] == 0

        # Final admin confirmation only; delivery user is denied.
        denied = delivery.post(f"{API}/connection-revisions/{rid}/enter-operations", json={"expected_lock_version": confirmed.json()["lock_version"]}, headers=csrf_headers(delivery_login))
        assert denied.status_code == 403
        entered = client.post(
            f"{API}/connection-revisions/{rid}/enter-operations",
            json={"expected_lock_version": confirmed.json()["lock_version"]}, headers=csrf_headers(admin_login),
        )
        assert entered.status_code == 200, entered.text
        assert entered.json()["project_stage"] == "operations"
        project_after = client.get(f"{API}/projects/{project['id']}").json()
        assert project_after["stage"] == "operations"
        logs = client.get(f"{API}/audit-logs", params={"entity_type": "project", "action": "project.enter_operations"}).json()
        assert logs["total"] == 1
    finally:
        delivery.__exit__(None, None, None)
        viewer.__exit__(None, None, None)


def test_confirm_endtable_requires_delivery_and_published(client, admin_login):
    project = create_project(client, admin_login, code="AL03-DRAFT")
    plan = client.post(f"{API}/projects/{project['id']}/connection-plans", json={"name": "Draft plan"}, headers=csrf_headers(admin_login)).json()
    revision = client.post(f"{API}/connection-plans/{plan['id']}/revisions", json={"document": document()}, headers=csrf_headers(admin_login)).json()
    draft = client.post(f"{API}/connection-revisions/{revision['id']}/confirm-endtable", json={"expected_lock_version": 0}, headers=csrf_headers(admin_login))
    assert draft.status_code == 409
    published = client.post(f"{API}/connection-revisions/{revision['id']}/publish", json={"expected_lock_version": 0}, headers=csrf_headers(admin_login)).json()
    stale = client.post(f"{API}/connection-revisions/{revision['id']}/confirm-endtable", json={"expected_lock_version": 0}, headers=csrf_headers(admin_login))
    assert stale.status_code == 409
    viewer, viewer_login, _ = _login_user(client, admin_login, "no-delivery", ["viewer"])
    try:
        denied = viewer.post(f"{API}/connection-revisions/{revision['id']}/confirm-endtable", json={"expected_lock_version": published["lock_version"]}, headers=csrf_headers(viewer_login))
        assert denied.status_code == 403
    finally:
        viewer.__exit__(None, None, None)


def test_deployment_generation_uses_latest_project_version_asset_rack_snapshot(client, admin_login):
    project, plan, revision = _setup_published_revision(client, admin_login)
    rid = revision["id"]
    snapshot = {
        "idc": {"name": "AL03", "label": "AL03_IDC", "category": "Cloud", "roomAddress": "DC1"},
        "buildings": [{"idcLabel": "AL03_IDC", "label": "AL03_DC1", "name": "DC1"}],
        "rooms": [{"idcLabel": "AL03_IDC", "buildingLabel": "AL03_DC1", "roomLabel": "AL03_DC1_103", "roomName": "103"}],
        "rows": [{"idcLabel": "AL03_IDC", "buildingLabel": "AL03_DC1", "roomLabel": "AL03_DC1_103", "rowLabel": "AL03_DC1_103_A", "rowName": "A"}],
        "racks": [
            {"rackLabel": "AL03_DC1_103_A_A01", "rackName": "A01", "roomLabel": "AL03_DC1_103", "roomName": "103", "rowName": "A"},
            {"rackLabel": "AL03_DC1_103_A_A02", "rackName": "A02", "roomLabel": "AL03_DC1_103", "roomName": "103", "rowName": "A"},
            {"rackLabel": "AL03_DC1_103_A_B01", "rackName": "B01", "roomLabel": "AL03_DC1_103", "roomName": "103", "rowName": "B"},
        ],
        "rackSpaces": [
            {"rackLabel": "AL03_DC1_103_A_A01", "spaceLabel": "AL03_DC1_103_A_A01-01", "unit": 1, "deviceType": "SN5610", "category": "M2", "roleCode": "S0", "roleLabel": "融合 CI Leaf (SN5610)", "sn": "SN-LEAF-A"},
            {"rackLabel": "AL03_DC1_103_A_A02", "spaceLabel": "AL03_DC1_103_A_A02-02", "unit": 2, "deviceType": "SN5610", "category": "M2", "roleCode": "S1", "roleLabel": "融合 CI Spine (SN5610)"},
            {"rackLabel": "AL03_DC1_103_A_B01", "spaceLabel": "AL03_DC1_103_A_B01-05", "unit": 5, "deviceType": "HPS", "category": "M3", "roleCode": "HPS", "roleLabel": "HPS 服务器"},
        ],
    }
    version = client.post(
        f"{API}/projects/{project['id']}/project-versions",
        json={"name": "DELIVERY v1", "layout_json": {"schema": "x", "racks": [{"id": "r1"}]}, "asset_rack_json": snapshot},
        headers=csrf_headers(admin_login),
    )
    assert version.status_code == 201, version.text
    vid = version.json()["id"]
    confirmed = client.post(
        f"{API}/connection-revisions/{rid}/confirm-endtable",
        json={"expected_lock_version": revision["lock_version"]}, headers=csrf_headers(admin_login),
    )
    assert confirmed.status_code == 200, confirmed.text
    # No project_version_id supplied: server must pick latest project version automatically.
    generated = client.post(
        f"{API}/connection-revisions/{rid}/deployment-tasks/generate",
        json={}, headers=csrf_headers(admin_login),
    )
    assert generated.status_code == 200, generated.text
    body = generated.json()
    assert body["project_version_id"] == vid and body["asset_rack_matched"] == 3
    by_key = {task["task_key"]: task for task in body["tasks"]}
    sw1 = by_key["sw-1"]
    assert sw1["project_version_id"] == vid
    assert sw1["rack_code"] == "AL03_DC1_103_A_A01"
    assert sw1["payload"]["unit_no"] == "1" and sw1["payload"]["sn"] == "SN-LEAF-A"
    assert sw1["payload"]["asset_rack_matched"] is True
    srv = by_key["srv-1"]
    assert srv["rack_code"] == "AL03_DC1_103_A_B01" and srv["payload"]["unit_no"] == "5"
    access = client.get(f"{API}/connection-revisions/{rid}/device-access").json()
    records = {item["device_id"]: item for item in access["records"]}
    assert records["sw-1"]["sn"] == "SN-LEAF-A" and records["sw-1"]["unit_no"] == "1"
    assert records["sw-1"]["rack_code"] == "AL03_DC1_103_A_A01"
    assert records["sw-1"]["project_version_id"] == vid
    link = by_key["link-1"]
    assert "AL03_DC1_103_A_A01" in link["rack_code"] and "AL03_DC1_103_A_A02" in link["rack_code"]


def test_legacy_implementation_and_deployment_status_stay_in_sync_and_operations_stage_survives_new_version(client, admin_login, monkeypatch):
    project = create_project(client, admin_login, code="AL03-SYNC")
    doc = document()
    doc["devices"][0]["rack_code"] = None  # fallback match by role/model/name
    plan = client.post(f"{API}/projects/{project['id']}/connection-plans", json={"name": "Sync plan"}, headers=csrf_headers(admin_login)).json()
    revision = client.post(f"{API}/connection-plans/{plan['id']}/revisions", json={"document": doc}, headers=csrf_headers(admin_login)).json()
    published = client.post(f"{API}/connection-revisions/{revision['id']}/publish", json={"expected_lock_version": 0}, headers=csrf_headers(admin_login)).json()
    rid = published["id"]
    snapshot = {
        "idc": {"name": "AL03", "label": "AL03_IDC", "category": "Cloud", "roomAddress": "DC1"},
        "buildings": [{"idcLabel": "AL03_IDC", "label": "AL03_DC1", "name": "DC1"}],
        "rooms": [{"idcLabel": "AL03_IDC", "buildingLabel": "AL03_DC1", "roomLabel": "AL03_DC1_103", "roomName": "103"}],
        "rows": [{"idcLabel": "AL03_IDC", "buildingLabel": "AL03_DC1", "roomLabel": "AL03_DC1_103", "rowLabel": "AL03_DC1_103_A", "rowName": "A"}],
        "racks": [{"rackLabel": "AL03_DC1_103_A_A01", "rackName": "A01", "roomLabel": "AL03_DC1_103", "roomName": "103"}],
        "rackSpaces": [
            {"rackLabel": "AL03_DC1_103_A_A01", "spaceLabel": "AL03_DC1_103_A_A01-01", "unit": 1, "deviceType": "SN5610", "roleCode": "S0", "roleLabel": "融合 CI Leaf (SN5610)", "sn": "SN-FALLBACK"},
        ],
    }
    version = client.post(
        f"{API}/projects/{project['id']}/project-versions",
        json={"name": "SYNC v1", "layout_json": {"racks": [{"id": "r1"}]}, "asset_rack_json": snapshot},
        headers=csrf_headers(admin_login),
    )
    assert version.status_code == 201, version.text
    confirmed = client.post(
        f"{API}/connection-revisions/{rid}/confirm-endtable",
        json={"expected_lock_version": published["lock_version"]}, headers=csrf_headers(admin_login),
    )
    assert confirmed.status_code == 200, confirmed.text
    current_lock = confirmed.json()["lock_version"]
    generated = client.post(f"{API}/connection-revisions/{rid}/deployment-tasks/generate", json={}, headers=csrf_headers(admin_login))
    assert generated.status_code == 200, generated.text
    body = generated.json()
    # sw-1 has no rack_code in connection doc but is matched to the asset space by role/model/name.
    sw1 = next(t for t in body["tasks"] if t["task_key"] == "sw-1")
    assert sw1["rack_code"] == "AL03_DC1_103_A_A01" and sw1["payload"]["unit_no"] == "1"
    task_by_key = {t["task_key"]: t for t in body["tasks"]}

    # Old implementation install_status=verified syncs link-1 deployment task to verified.
    impl = client.get(f"{API}/connection-revisions/{rid}/implementation").json()
    doc_impl = impl["document"]
    doc_impl["links"]["link-1"] = {
        "install_status": "verified", "cable_ref": "CAB-1", "installed_by": "team-a",
        "verified_by": "qa", "module_a_serial": "MA-1", "module_b_serial": "MB-1",
    }
    saved = client.put(
        f"{API}/connection-revisions/{rid}/implementation",
        json={"expected_lock_version": impl["lock_version"], "document": doc_impl},
        headers=csrf_headers(admin_login),
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["lock_version"] == impl["lock_version"] + 1
    tasks_after = client.get(f"{API}/connection-revisions/{rid}/deployment-tasks").json()["tasks"]
    assert next(t for t in tasks_after if t["task_key"] == "link-1")["status"] == "verified"
    assert next(t for t in tasks_after if t["task_key"] == "link-2")["status"] == "pending"

    # Patch link task to issue -> legacy install_status becomes blocked and implementation lock increments.
    link1_task = next(t for t in tasks_after if t["task_key"] == "link-1")
    patched = client.patch(
        f"{API}/deployment-tasks/{link1_task['id']}", json={"status": "issue"}, headers=csrf_headers(admin_login)
    )
    assert patched.status_code == 200, patched.text
    implementation_after_issue = client.get(f"{API}/connection-revisions/{rid}/implementation").json()
    assert implementation_after_issue["lock_version"] == saved.json()["lock_version"] + 1
    assert implementation_after_issue["document"]["links"]["link-1"]["install_status"] == "blocked"

    # Complete all tasks + login checks, enter operations, then creating a new project version keeps operations stage.
    for task in client.get(f"{API}/connection-revisions/{rid}/deployment-tasks").json()["tasks"]:
        client.patch(f"{API}/deployment-tasks/{task['id']}", json={"status": "verified"}, headers=csrf_headers(admin_login))
    access = client.get(f"{API}/connection-revisions/{rid}/device-access").json()
    entries = []
    for item in access["records"]:
        entries.append({"device_id": item["device_id"], "sn": item["sn"] or f"SN-{item['device_id']}", "mgmt_ip": "10.0.0.9",
                        "login_protocol": "SSH", "username": "ops", "auth_method": "vault", "credential_ref": f"vault://{item['device_id']}"})
    assert client.put(f"{API}/connection-revisions/{rid}/device-access", json={"entries": entries}, headers=csrf_headers(admin_login)).status_code == 200
    monkeypatch.setattr(settings, "TACACS_INGEST_TOKEN", "sync-token")
    headers = {"X-Ingest-Token": "sync-token"}
    targets = client.get(f"{API}/ops/device-login-checks/targets", params={"revision_id": rid}, headers=headers).json()["targets"]
    results = [{"revision_id": rid, "device_id": t["device_id"], "connectivity_ok": True, "auth_ok": True, "collect_ok": True} for t in targets]
    assert client.post(f"{API}/ops/device-login-checks/ingest", json={"results": results}, headers=headers).status_code == 200
    entered = client.post(f"{API}/connection-revisions/{rid}/enter-operations", json={"expected_lock_version": current_lock}, headers=csrf_headers(admin_login))
    assert entered.status_code == 200, entered.text
    nxt = client.post(
        f"{API}/projects/{project['id']}/project-versions",
        json={"name": "post-ops snapshot", "layout_json": {"racks": [{"id": "r1"}]}, "asset_rack_json": snapshot},
        headers=csrf_headers(admin_login),
    )
    assert nxt.status_code == 201, nxt.text
    assert nxt.json()["stage"] == "planning", "new design version after operations starts planning"
    assert client.get(f"{API}/projects/{project['id']}").json()["stage"] == "operations"
