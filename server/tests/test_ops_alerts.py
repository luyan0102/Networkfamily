from __future__ import annotations

from io import BytesIO

from fastapi.testclient import TestClient
from openpyxl import load_workbook

from app.config import settings
from app.main import app
from app.routers import ops_alerts as ops_alerts_router
from tests.conftest import create_project, csrf_headers

API = "/api/v1"
INGEST = {"X-Ingest-Token": "test-ingest-token"}


def _user_session(client, admin_login, username, roles):
    created = client.post(f"{API}/users", json={"username": username, "password": "user-password", "roles": roles}, headers=csrf_headers(admin_login))
    assert created.status_code == 201, created.text
    session = TestClient(app); session.__enter__()
    login = session.post(f"{API}/auth/login", json={"username": username, "password": "user-password"})
    assert login.status_code == 200, login.text
    return session, login.json(), created.json()


def test_alert_ingest_list_patch_export_and_audit(client, admin_login, monkeypatch):
    project = create_project(client, admin_login, code="AL03-ALERT")
    monkeypatch.setattr(settings, "TACACS_INGEST_TOKEN", "test-ingest-token")
    payload = {"alerts": [
        {"project_id": project["id"], "source": "switch", "external_id": "sw-1", "severity": "critical", "title": "Leaf port down", "message": "Eth1/1 down", "device_ip": "10.0.0.1", "rack_code": "A01", "asset_no": "SN5610-0001", "occurred_at": "2026-12-25T01:00:00Z"},
        {"project_id": project["id"], "source": "syslog", "severity": "warning", "title": "Interface flap", "message": "flapping", "device_ip": "10.0.0.2", "occurred_at": "2026-12-25T02:00:00Z"},
    ]}
    ingested = client.post(f"{API}/ops/alerts/ingest", json=payload, headers=INGEST)
    assert ingested.status_code == 200 and ingested.json() == {"inserted": 2, "updated": 0}
    duplicate = client.post(f"{API}/ops/alerts/ingest", json=payload, headers=INGEST)
    assert duplicate.json() == {"inserted": 0, "updated": 2}
    anonymous = client.post(f"{API}/ops/alerts/ingest", json=payload)
    assert anonymous.status_code == 403

    viewer, viewer_login, _ = _user_session(client, admin_login, "alert-viewer", ["viewer"])
    try:
        listing = viewer.get(f"{API}/ops/alerts", params={"project_id": project["id"]}).json()
        assert listing["total"] == 2
        alert = next(item for item in listing["items"] if item["source"] == "switch")
        summary = viewer.get(f"{API}/ops/alerts/summary", params={"project_id": project["id"]}).json()
        assert summary["total"] == 2 and summary["by_severity"]["critical"] == 1 and summary["by_source"]["syslog"] == 1
        # All logged users have alerts:operate by default.
        patched = viewer.patch(
            f"{API}/ops/alerts/{alert['id']}",
            json={"status": "acknowledged", "assignee": "ops-oncall", "notes": "checking fiber"},
            headers=csrf_headers(viewer_login),
        )
        assert patched.status_code == 200, patched.text
        assert patched.json()["status"] == "acknowledged" and patched.json()["assignee"] == "ops-oncall"
        closed = viewer.patch(f"{API}/ops/alerts/{alert['id']}", json={"status": "closed"}, headers=csrf_headers(viewer_login)).json()
        assert closed["status"] == "closed" and closed["closed_at"]
        reopened = viewer.patch(f"{API}/ops/alerts/{alert['id']}", json={"status": "open"}, headers=csrf_headers(viewer_login)).json()
        assert reopened["status"] == "open" and reopened["closed_at"] is None
        exported = viewer.get(f"{API}/ops/alerts/export.xlsx", params={"project_id": project["id"]})
        assert exported.status_code == 200
        workbook = load_workbook(BytesIO(exported.content))
        assert workbook.active.title == "OpsAlerts" and workbook.active.max_row == 3
        projects = viewer.get(f"{API}/ops/projects").json()
        assert any(item["id"] == project["id"] for item in projects["items"])
        logs = client.get(f"{API}/audit-logs", params={"entity_type": "ops_alert"}).json()["items"]
        assert any(entry["action"] == "ops.alert.update" for entry in logs)
    finally:
        viewer.__exit__(None, None, None)


def test_nightingale_sync_requires_config_permission_and_maps_alerts(client, admin_login, monkeypatch):
    project = create_project(client, admin_login, code="AL03-N9E")
    raw = [{
        "id": "n9e-1", "title": "Core link high latency", "severity": 2, "device_ip": "10.22.0.9",
        "tags": {"rack": "B02", "host": "10.22.0.9"}, "trigger_time": 1790000000, "description": "RTT > 100ms",
    }]
    monkeypatch.setattr(ops_alerts_router, "fetch_nightingale_alerts", lambda: raw)
    viewer, viewer_login, _ = _user_session(client, admin_login, "n9e-viewer", ["viewer"])
    ops_user, ops_login, _ = _user_session(client, admin_login, "n9e-ops", ["ops"])
    try:
        denied = viewer.post(f"{API}/ops/nightingale/sync", params={"project_id": project["id"]}, headers=csrf_headers(viewer_login))
        assert denied.status_code == 403
        synced = ops_user.post(f"{API}/ops/nightingale/sync", params={"project_id": project["id"]}, headers=csrf_headers(ops_login))
        assert synced.status_code == 200, synced.text
        assert synced.json() == {"inserted": 1, "updated": 0, "total": 1}
        alerts = viewer.get(f"{API}/ops/alerts", params={"project_id": project["id"], "source": "nightingale"}).json()
        assert alerts["total"] == 1
        alert = alerts["items"][0]
        assert alert["severity"] == "high" and alert["device_ip"] == "10.22.0.9" and alert["rack_code"] == "B02"
        again = ops_user.post(f"{API}/ops/nightingale/sync", params={"project_id": project["id"]}, headers=csrf_headers(ops_login)).json()
        assert again == {"inserted": 0, "updated": 1, "total": 1}
    finally:
        viewer.__exit__(None, None, None)
        ops_user.__exit__(None, None, None)


def test_topology_guide_combines_project_rack_snapshot_connection_links_and_open_alerts(client, admin_login, monkeypatch):
    project = create_project(client, admin_login, code="AL03-TOPO")
    asset_rack = {
        "idc": {"name": "AL03", "label": "AL03_IDC", "category": "Cloud", "roomAddress": "DC1"},
        "buildings": [{"idcLabel": "AL03_IDC", "label": "AL03_IDC_DC1", "name": "DC1"}],
        "rooms": [{"idcLabel": "AL03_IDC", "buildingLabel": "AL03_IDC_DC1", "roomLabel": "AL03_IDC_DC1_103", "roomName": "103"}],
        "rows": [{"idcLabel": "AL03_IDC", "buildingLabel": "AL03_IDC_DC1", "roomLabel": "AL03_IDC_DC1_103", "rowLabel": "AL03_IDC_DC1_103_A", "rowName": "A"}],
        "racks": [{"idcLabel": "AL03_IDC", "buildingLabel": "AL03_IDC_DC1", "roomLabel": "AL03_IDC_DC1_103", "rowLabel": "AL03_IDC_DC1_103_A", "rackLabel": "A01", "rackName": "A01", "height": 48, "electricity": "8.8"}],
        "rackSpaces": [{"idcLabel": "AL03_IDC", "buildingLabel": "AL03_IDC_DC1", "roomLabel": "AL03_IDC_DC1_103", "rowLabel": "AL03_IDC_DC1_103_A", "rackLabel": "A01", "spaceLabel": "A01_U1", "unit": 1, "deviceType": "SN5610", "category": "M2", "roleCode": "S0"}],
        "counts": {"idc": 1, "buildings": 1, "rooms": 1, "rows": 1, "racks": 1, "rackSpaces": 1},
    }
    version = client.post(
        f"{API}/projects/{project['id']}/project-versions",
        json={"name": "ops snapshot", "layout_json": {"racks": [{"id": "r1"}]}, "asset_rack_json": asset_rack},
        headers=csrf_headers(admin_login),
    )
    assert version.status_code == 201
    plan = client.post(f"{API}/projects/{project['id']}/connection-plans", json={"name": "Ops plan"}, headers=csrf_headers(admin_login)).json()
    document = {
        "devices": [
            {"id": "sw-1", "kind": "switch", "name": "Leaf A", "model": "SN5610", "rack_code": "A01", "source_ref": "planned", "notes": None, "site_added": False},
            {"id": "sw-2", "kind": "switch", "name": "Leaf B", "model": "SN5610", "rack_code": "", "source_ref": "planned", "notes": None, "site_added": False},
        ],
        "ports": [
            {"id": "p1", "device_id": "sw-1", "name": "Eth1/1", "role": "switch_port", "nic_id": None, "speed": "400G", "breakout_lanes": 1},
            {"id": "p2", "device_id": "sw-2", "name": "Eth1/1", "role": "switch_port", "nic_id": None, "speed": "400G", "breakout_lanes": 1},
        ],
        "links": [{"id": "l1", "name": "Fabric", "kind": "switch_interconnect", "a": {"device_id": "sw-1", "port_id": "p1", "lane": None}, "b": {"device_id": "sw-2", "port_id": "p2", "lane": None}, "media": "MPO", "notes": None, "source": "manual"}],
    }
    revision = client.post(f"{API}/connection-plans/{plan['id']}/revisions", json={"document": document}, headers=csrf_headers(admin_login)).json()
    client.post(f"{API}/connection-revisions/{revision['id']}/publish", json={"expected_lock_version": 0}, headers=csrf_headers(admin_login))
    monkeypatch.setattr(settings, "TACACS_INGEST_TOKEN", "test-ingest-token")
    client.post(f"{API}/ops/alerts/ingest", json={"alerts": [{"project_id": project["id"], "source": "switch", "severity": "critical", "title": "Port down", "device_ip": "10.0.0.1", "rack_code": "A01"}]}, headers=INGEST)
    viewer, _, _ = _user_session(client, admin_login, "topo-viewer", ["viewer"])
    try:
        guide = viewer.get(f"{API}/ops/topology-guide", params={"project_id": project["id"]}).json()
        assert guide["version"]["version_no"] == 1 and guide["revision"]["id"] == revision["id"]
        assert any(node["id"] == "rack:A01" and node["type"] == "rack" for node in guide["nodes"])
        assert any(node["id"] == "asset:0" and node["role_code"] == "S0" for node in guide["nodes"])
        assert any(edge["kind"] == "link" and edge["from"] == "dev:sw-1" and edge["to"] == "dev:sw-2" for edge in guide["edges"])
        alert_ref = guide["alerts"][0]
        assert "rack:A01" in alert_ref["match_nodes"] and "asset:0" in alert_ref["match_nodes"]
    finally:
        viewer.__exit__(None, None, None)
