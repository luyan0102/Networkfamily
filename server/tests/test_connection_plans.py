from __future__ import annotations

from copy import deepcopy
from io import BytesIO

from fastapi.testclient import TestClient
from openpyxl import load_workbook

from app.main import app

from tests.conftest import create_project, csrf_headers

API = "/api/v1"
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
DEVICE_HEADERS = ["id", "kind", "name", "model", "rack_code", "source_ref", "notes", "site_added"]
PORT_HEADERS = ["id", "device_id", "name", "role", "nic_id", "speed", "breakout_lanes"]
LINK_HEADERS = [
    "id", "name", "kind", "a_device_id", "a_port_id", "a_lane",
    "b_device_id", "b_port_id", "b_lane", "media", "notes", "source",
]
IMPLEMENTATION_HEADERS = [
    "link_id", "install_status", "cable_ref", "installed_by", "installed_at", "verified_by",
    "verified_at", "notes", "actual_a_port", "actual_b_port", "module_a_serial", "module_b_serial",
]
UPDATED_AT = "2026-12-23T10:00:00Z"
VERIFIED_AT = "2026-12-23T11:00:00Z"


def frontend_document():
    """Exact shape emitted by js/project-connection-model.js normalizeDocument()."""
    return {
        "devices": [
            {
                "id": "switch-a", "kind": "switch", "name": "Leaf A", "model": "SN5610",
                "rack_code": "A01", "source_ref": "planned", "notes": "planned device", "site_added": False,
            },
            {
                "id": "switch-b", "kind": "switch", "name": "Spine B", "model": "SN5610",
                "rack_code": None, "source_ref": "site-added", "notes": "现场新增", "site_added": True,
            },
            {
                "id": "server-a", "kind": "server", "name": "Server A", "model": "Custom node",
                "rack_code": None, "source_ref": None, "notes": None, "site_added": False,
            },
        ],
        "ports": [
            {
                "id": "a-1", "device_id": "switch-a", "name": "Ethernet1/1", "role": "switch_port",
                "nic_id": None, "speed": "400G", "breakout_lanes": 4,
            },
            {
                "id": "b-1", "device_id": "switch-b", "name": "Ethernet1/1", "role": "switch_port",
                "nic_id": None, "speed": None, "breakout_lanes": 4,
            },
            {
                "id": "server-nic", "device_id": "server-a", "name": "BlueField port 1", "role": "nic_port",
                "nic_id": "nic-1", "speed": None, "breakout_lanes": 1,
            },
            {
                "id": "a-2", "device_id": "switch-a", "name": "Ethernet1/2", "role": "switch_port",
                "nic_id": None, "speed": None, "breakout_lanes": 1,
            },
            {
                "id": "server-nic-unassigned", "device_id": "server-a", "name": "未登记物理端口 BlueField 2",
                "role": "nic_port", "nic_id": None, "speed": None, "breakout_lanes": 1,
            },
            {
                "id": "a-3", "device_id": "switch-a", "name": "Ethernet1/3", "role": "switch_port",
                "nic_id": None, "speed": None, "breakout_lanes": 1,
            },
        ],
        "links": [
            {
                "id": "fabric-1", "name": "Fabric uplink", "kind": "switch_interconnect",
                "a": {"device_id": "switch-a", "port_id": "a-1", "lane": 1},
                "b": {"device_id": "switch-b", "port_id": "b-1", "lane": 1},
                "media": "MPO-12", "notes": "site survey", "source": "site-survey",
            },
            {
                "id": "access-1", "name": "Server access", "kind": "server_access",
                "a": {"device_id": "server-a", "port_id": "server-nic", "lane": None},
                "b": {"device_id": "switch-a", "port_id": "a-2", "lane": None},
                "media": "DAC", "notes": None, "source": "manual",
            },
            {
                "id": "access-2", "name": "Unassigned NIC access", "kind": "server_access",
                "a": {"device_id": "server-a", "port_id": "server-nic-unassigned", "lane": None},
                "b": {"device_id": "switch-a", "port_id": "a-3", "lane": None},
                "media": None, "notes": "NIC not assigned yet", "source": "site-added",
            },
        ],
    }


def frontend_implementation():
    return {
        "links": {
            "access-1": {
                "install_status": "in_progress",
                "cable_ref": "CAB-001",
                "installed_by": "technician",
                "installed_at": UPDATED_AT,
                "verified_by": None,
                "verified_at": None,
                "notes": "Actual field return",
                "actual_a_port": "现场 Eth1/9",
                "actual_b_port": None,
                "module_a_serial": "SERIAL-OPTIONAL",
                "module_b_serial": None,
            },
        },
    }


def new_plan(client, login, project_id):
    response = client.post(f"{API}/projects/{project_id}/connection-plans", json={"name": "Fabric"}, headers=csrf_headers(login))
    assert response.status_code == 201, response.text
    return response.json()


def new_revision(client, login, plan_id, body):
    response = client.post(f"{API}/connection-plans/{plan_id}/revisions", json=body, headers=csrf_headers(login))
    assert response.status_code == 201, response.text
    return response.json()


def upload_workbook(client, login, revision_id, content, dry_run=False, path="", form=None):
    url = path or f"{API}/connection-revisions/{revision_id}/import.xlsx"
    return client.post(
        url, params={"dry_run": dry_run}, files={"file": ("connections.xlsx", content, XLSX_MIME)},
        data=form or {}, headers=csrf_headers(login),
    )


def column_index(workbook, sheet, header):
    return [cell.value for cell in workbook[sheet][1]].index(header) + 1


def error_codes(response):
    detail = response.json()["detail"]
    if isinstance(detail, dict):
        return [item.get("code") for item in detail.get("errors", [])]
    return [item.get("code") for item in detail]


def test_frontend_exact_document_round_trip_and_revision_flow(client, admin_login):
    project = create_project(client, admin_login)
    plan = new_plan(client, admin_login, project["id"])
    first = new_revision(client, admin_login, plan["id"], {
        "document_json": frontend_document(), "notes": "frontend payload",
        "reference_bom_id": None, "reference_placement_id": None,
    })
    assert first["document"] == frontend_document()
    assert first["lock_version"] == 0
    assert first["status"] == "draft"
    assert first["notes"] == "frontend payload"
    assert first["implementation"] == {"links": {}}
    assert first["revision_no"] == 1

    fetched = client.get(f"{API}/connection-revisions/{first['id']}")
    assert fetched.status_code == 200
    assert fetched.json()["document"] == frontend_document()

    edited = deepcopy(frontend_document())
    edited["links"][0]["media"] = "MPO-24"
    updated = client.patch(
        f"{API}/connection-revisions/{first['id']}",
        json={"expected_lock_version": 0, "document": edited, "notes": "updated"},
        headers=csrf_headers(admin_login),
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["lock_version"] == 1
    assert updated.json()["notes"] == "updated"
    assert updated.json()["document"] == edited
    stale = client.patch(
        f"{API}/connection-revisions/{first['id']}",
        json={"expected_lock_version": 0, "notes": "stale"},
        headers=csrf_headers(admin_login),
    )
    assert stale.status_code == 409

    published = client.post(
        f"{API}/connection-revisions/{first['id']}/publish",
        json={"expected_lock_version": 1}, headers=csrf_headers(admin_login),
    )
    assert published.status_code == 200, published.text
    assert published.json()["status"] == "published"
    assert published.json()["lock_version"] == 2
    assert published.json()["published_at"] is not None
    immutable = client.patch(
        f"{API}/connection-revisions/{first['id']}",
        json={"expected_lock_version": 2, "notes": "no"}, headers=csrf_headers(admin_login),
    )
    assert immutable.status_code == 409

    cloned = new_revision(client, admin_login, plan["id"], {
        "parent_revision_id": first["id"], "notes": "cloned from parent",
    })
    assert cloned["status"] == "draft"
    assert cloned["revision_no"] == 2
    assert cloned["lock_version"] == 0
    assert cloned["parent_id"] == first["id"]
    assert cloned["document"] == edited
    assert cloned["implementation"] == {"links": {}}

    second_plan = new_plan(client, admin_login, project["id"])
    blank = new_revision(client, admin_login, second_plan["id"], {"document": frontend_document()})
    assert blank["document"] == frontend_document()
    alias_clone = new_revision(client, admin_login, second_plan["id"], {"source_revision_id": blank["id"]})
    assert alias_clone["document"] == frontend_document()
    assert alias_clone["parent_id"] == blank["id"]

    conflict = client.post(
        f"{API}/connection-plans/{plan['id']}/revisions",
        json={"document": frontend_document(), "document_json": {**frontend_document(), "links": []}},
        headers=csrf_headers(admin_login),
    )
    assert conflict.status_code == 422
    conflict = client.post(
        f"{API}/connection-plans/{plan['id']}/revisions",
        json={"parent_revision_id": first["id"], "source_revision_id": clone_id(cloned)},
        headers=csrf_headers(admin_login),
    )
    assert conflict.status_code == 422

    detail = client.get(f"{API}/connection-plans/{plan['id']}")
    assert detail.status_code == 200
    assert detail.json()["revision_count"] == 2
    assert detail.json()["revisions"][0]["document"] == edited
    assert client.get(f"{API}/connection-revisions/{cloned['id']}").json()["document"] == edited


def clone_id(revision):
    return revision["id"]


def test_plan_patch_accepts_canonical_expected_lock_and_resolves_alias(client, admin_login):
    project = create_project(client, admin_login)
    plan = new_plan(client, admin_login, project["id"])
    patched = client.patch(
        f"{API}/connection-plans/{plan['id']}",
        json={"expected_lock_version": 0, "name": "Patched fabric"}, headers=csrf_headers(admin_login),
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["name"] == "Patched fabric"
    assert patched.json()["lock_version"] == 1
    stale = client.patch(
        f"{API}/connection-plans/{plan['id']}",
        json={"expected_lock_version": 0, "name": "Stale"}, headers=csrf_headers(admin_login),
    )
    assert stale.status_code == 409
    aliased = client.patch(
        f"{API}/connection-plans/{plan['id']}",
        json={"lock_version": 1, "description": "alias lock"}, headers=csrf_headers(admin_login),
    )
    assert aliased.status_code == 200, aliased.text
    assert aliased.json()["lock_version"] == 2
    conflict = client.patch(
        f"{API}/connection-plans/{plan['id']}",
        json={"expected_lock_version": 2, "lock_version": 3, "description": "conflict"},
        headers=csrf_headers(admin_login),
    )
    assert conflict.status_code == 422
    equal_alias = client.patch(
        f"{API}/connection-plans/{plan['id']}",
        json={"expected_lock_version": 2, "lock_version": 2, "description": "equal alias"},
        headers=csrf_headers(admin_login),
    )
    assert equal_alias.status_code == 200, equal_alias.text
    assert equal_alias.json()["lock_version"] == 3


def test_validation_rejects_bad_topology_with_structured_issues(client, admin_login):
    project = create_project(client, admin_login)
    plan = new_plan(client, admin_login, project["id"])
    bad = frontend_document()
    bad["ports"][0]["role"] = "nic_port"
    bad["ports"].append(dict(bad["ports"][0], id="a-1", device_id="switch-b"))
    bad["links"].append({
        "id": "duplicate-whole", "name": "Conflict", "kind": "switch_interconnect",
        "a": {"device_id": "switch-a", "port_id": "a-1", "lane": None},
        "b": {"device_id": "switch-b", "port_id": "b-1", "lane": 2},
        "media": None, "notes": None, "source": None,
    })
    response = client.post(
        f"{API}/connection-plans/{plan['id']}/revisions",
        json={"document": bad, "unexpected": True}, headers=csrf_headers(admin_login),
    )
    assert response.status_code == 422
    response = client.post(
        f"{API}/connection-plans/{plan['id']}/revisions",
        json={"document_json": bad}, headers=csrf_headers(admin_login),
    )
    assert response.status_code == 422, response.text
    codes = error_codes(response)
    assert "kind_mismatch" in codes and "duplicate" in codes and "port_conflict" in codes
    assert all({"code", "path", "message"} <= set(item) for item in response.json()["detail"]["errors"])
    assert client.get(f"{API}/connection-plans/{plan['id']}").json()["revision_count"] == 0


def test_distinct_lanes_allowed_and_lane_and_whole_port_bounds(client, admin_login):
    project = create_project(client, admin_login)
    plan = new_plan(client, admin_login, project["id"])
    valid = frontend_document()
    valid["links"].append({
        "id": "fabric-2", "name": "Second lane", "kind": "switch_interconnect",
        "a": {"device_id": "switch-a", "port_id": "a-1", "lane": 2},
        "b": {"device_id": "switch-b", "port_id": "b-1", "lane": 2},
        "media": "MPO-12", "notes": None, "source": None,
    })
    created = new_revision(client, admin_login, plan["id"], {"document": valid})
    assert created["document"] == valid
    assert len(created["document"]["links"]) == 4

    out_of_bounds = deepcopy(valid)
    out_of_bounds["links"][-1]["a"]["lane"] = 5
    response = client.post(
        f"{API}/connection-plans/{plan['id']}/revisions", json={"document": out_of_bounds},
        headers=csrf_headers(admin_login),
    )
    assert response.status_code == 422
    assert "lane" in error_codes(response)

    whole_port = deepcopy(valid)
    whole_port["links"].append({
        "id": "fabric-whole", "name": "Whole port", "kind": "switch_interconnect",
        "a": {"device_id": "switch-a", "port_id": "a-1", "lane": None},
        "b": {"device_id": "switch-b", "port_id": "b-1", "lane": 3},
        "media": None, "notes": None, "source": None,
    })
    response = client.post(
        f"{API}/connection-plans/{plan['id']}/revisions", json={"document": whole_port},
        headers=csrf_headers(admin_login),
    )
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert any(item["code"] == "port_conflict" and "whole-port" in item["message"] for item in detail["errors"])

    duplicate_lane = deepcopy(valid)
    duplicate_lane["links"].append({
        "id": "fabric-3", "name": "Duplicate lane", "kind": "switch_interconnect",
        "a": {"device_id": "switch-a", "port_id": "a-1", "lane": 1},
        "b": {"device_id": "switch-b", "port_id": "b-1", "lane": 3},
        "media": None, "notes": None, "source": None,
    })
    response = client.post(
        f"{API}/connection-plans/{plan['id']}/revisions", json={"document": duplicate_lane},
        headers=csrf_headers(admin_login),
    )
    assert response.status_code == 422
    assert any(item["code"] == "port_conflict" and "lane conflict" in item["message"] for item in response.json()["detail"]["errors"])

    reversed_access = frontend_document()
    reversed_access["links"][1]["a"] = {"device_id": "switch-a", "port_id": "a-2", "lane": None}
    reversed_access["links"][1]["b"] = {"device_id": "server-a", "port_id": "server-nic", "lane": None}
    response = client.post(
        f"{API}/connection-plans/{plan['id']}/revisions", json={"document": reversed_access},
        headers=csrf_headers(admin_login),
    )
    assert response.status_code == 422
    assert any(item["code"] == "kind" and item["path"] == "links[1].a.device_id" for item in response.json()["detail"]["errors"])


def test_reference_review_accepts_canonical_json_and_never_writes(client, admin_login):
    project = create_project(client, admin_login)
    plan = new_plan(client, admin_login, project["id"])
    first = new_revision(client, admin_login, plan["id"], {"document": frontend_document()})
    second = new_revision(client, admin_login, plan["id"], {"document": frontend_document()})
    other_plan = new_plan(client, admin_login, project["id"])
    outside = new_revision(client, admin_login, other_plan["id"], {"document": frontend_document()})
    out_of_scope = client.post(
        f"{API}/connection-revisions/{second['id']}/review",
        json={"reference_revision_id": outside["id"]}, headers=csrf_headers(admin_login),
    )
    assert out_of_scope.status_code == 404

    before = client.get(f"{API}/connection-revisions/{second['id']}").json()
    same = client.post(
        f"{API}/connection-revisions/{second['id']}/review",
        json={"reference_json": frontend_document()}, headers=csrf_headers(admin_login),
    )
    assert same.status_code == 200, same.text
    assert same.json()["reference_json"] == frontend_document()
    assert same.json()["equal"] is True and same.json()["valid"] is True
    assert same.json()["differences"] == []
    assert same.json()["summary"] == {"devices": 0, "ports": 0, "links": 0}
    assert client.get(f"{API}/connection-revisions/{second['id']}").json() == before

    changed = deepcopy(frontend_document())
    changed["devices"][0]["name"] = "Renamed leaf"
    changed["links"][0]["media"] = "DAC"
    differ = client.post(
        f"{API}/connection-revisions/{second['id']}/review",
        json={"reference_json": changed}, headers=csrf_headers(admin_login),
    )
    assert differ.status_code == 200, differ.text
    assert differ.json()["equal"] is False and differ.json()["valid"] is False
    assert differ.json()["mismatch_count"] == 2
    assert differ.json()["reference_json"] == changed
    assert {(item["collection"], item["id"]) for item in differ.json()["differences"]} == {
        ("devices", "switch-a"), ("links", "fabric-1"),
    }
    assert differ.json()["summary"] == {"devices": 1, "ports": 0, "links": 1}
    assert client.get(f"{API}/connection-revisions/{second['id']}").json() == before

    scoped = client.post(
        f"{API}/connection-revisions/{second['id']}/review",
        json={"reference_revision_id": first["id"]}, headers=csrf_headers(admin_login),
    )
    assert scoped.status_code == 200
    assert scoped.json()["equal"] is True
    invalid = client.post(
        f"{API}/connection-revisions/{second['id']}/review",
        json={"reference_json": {}}, headers=csrf_headers(admin_login),
    )
    assert invalid.status_code == 422


def create_reference_bom(client, login, project_id):
    response = client.post(
        f"{API}/projects/{project_id}/boms",
        json={"name": "Reference BOM", "rows": [{"model": "SN5610", "qty": 1}]},
        headers=csrf_headers(login),
    )
    assert response.status_code == 201, response.text
    return response.json()["bom"]["id"]


def create_reference_placement(client, login, project_id):
    plan = client.post(
        f"{API}/projects/{project_id}/placement-plans",
        json={"name": "Reference placement"}, headers=csrf_headers(login),
    )
    assert plan.status_code == 201, plan.text
    version = client.post(
        f"{API}/placement-plans/{plan.json()['id']}/versions",
        json={"layout_json": {"schema": "nf.placement/v1", "racks": []}},
        headers=csrf_headers(login),
    )
    assert version.status_code == 201, version.text
    return version.json()["id"]


def test_revision_reference_bom_and_placement_metadata_is_typed_and_project_scoped(client, admin_login):
    project = create_project(client, admin_login)
    bom_id = create_reference_bom(client, admin_login, project["id"])
    placement_id = create_reference_placement(client, admin_login, project["id"])
    plan = new_plan(client, admin_login, project["id"])
    linked = new_revision(client, admin_login, plan["id"], {
        "document": frontend_document(),
        "reference_bom_id": bom_id,
        "reference_placement_id": placement_id,
    })
    assert linked["reference_bom_id"] == bom_id
    assert linked["reference_placement_id"] == placement_id
    cloned = new_revision(client, admin_login, plan["id"], {"parent_revision_id": linked["id"]})
    assert cloned["reference_bom_id"] == bom_id
    assert cloned["reference_placement_id"] == placement_id
    independent = new_revision(client, admin_login, plan["id"], {"document_json": {"devices": [], "ports": [], "links": []}})
    assert independent["reference_bom_id"] is None and independent["reference_placement_id"] is None

    other = create_project(client, admin_login, code="NET-002", name="Other campus")
    other_bom = create_reference_bom(client, admin_login, other["id"])
    other_placement = create_reference_placement(client, admin_login, other["id"])
    wrong_bom = client.post(
        f"{API}/connection-plans/{plan['id']}/revisions",
        json={"document": frontend_document(), "reference_bom_id": other_bom},
        headers=csrf_headers(admin_login),
    )
    assert wrong_bom.status_code == 422
    assert any(item["path"] == "reference_bom_id" for item in wrong_bom.json()["detail"]["errors"])
    wrong_placement = client.post(
        f"{API}/connection-plans/{plan['id']}/revisions",
        json={"document": frontend_document(), "reference_placement_id": other_placement},
        headers=csrf_headers(admin_login),
    )
    assert wrong_placement.status_code == 422
    assert any(item["path"] == "reference_placement_id" for item in wrong_placement.json()["detail"]["errors"])
    missing = client.post(
        f"{API}/connection-plans/{plan['id']}/revisions",
        json={"document": frontend_document(), "reference_bom_id": "missing-bom", "reference_placement_id": "missing-placement"},
        headers=csrf_headers(admin_login),
    )
    assert missing.status_code == 422
    assert len(missing.json()["detail"]["errors"]) == 2


def test_excel_canonical_fields_round_trip_dry_run_and_atomic_error_reporting(client, admin_login):
    project = create_project(client, admin_login)
    plan = new_plan(client, admin_login, project["id"])
    revision = new_revision(client, admin_login, plan["id"], {"document": frontend_document()})

    first = client.get(f"{API}/connection-revisions/{revision['id']}/export.xlsx")
    second = client.get(f"{API}/connection-revisions/{revision['id']}/export.xlsx")
    assert first.status_code == second.status_code == 200
    assert first.content == second.content
    workbook = load_workbook(BytesIO(first.content))
    assert workbook.sheetnames == ["Instructions", "Devices", "Ports", "Connections"]
    assert [cell.value for cell in workbook["Devices"][1]] == DEVICE_HEADERS
    assert [cell.value for cell in workbook["Ports"][1]] == PORT_HEADERS
    assert [cell.value for cell in workbook["Connections"][1]] == LINK_HEADERS
    assert workbook["Devices"]["G3"].value == "现场新增"
    assert workbook["Devices"]["H3"].value is True
    assert workbook["Connections"]["D2"].value == "switch-a"
    assert workbook["Connections"]["E2"].value == "a-1"

    clean_preview = upload_workbook(
        client, admin_login, revision["id"], first.content,
        dry_run=True, form={"expected_lock_version": 0},
    )
    assert clean_preview.status_code == 200, clean_preview.text
    assert clean_preview.json()["applied"] is False
    assert clean_preview.json()["dry_run"] is True
    assert clean_preview.json()["document"] == frontend_document()
    assert clean_preview.json()["errors"] == []
    stale_preview = upload_workbook(
        client, admin_login, revision["id"], first.content,
        dry_run=True, form={"expected_lock_version": 1},
    )
    assert stale_preview.status_code == 409
    conflict_lock = upload_workbook(
        client, admin_login, revision["id"], first.content,
        dry_run=True, form={"expected_lock_version": 0, "lock_version": 1},
    )
    assert conflict_lock.status_code == 422
    assert "lock_conflict" in error_codes(conflict_lock)

    bad = load_workbook(BytesIO(first.content))
    media_column = column_index(bad, "Connections", "media")
    notes_column = column_index(bad, "Connections", "notes")
    kind_column = column_index(bad, "Devices", "kind")
    bad["Connections"].cell(2, media_column, "MPO-24")
    bad["Connections"].cell(3, notes_column, "=1+column()")
    bad["Devices"].cell(3, kind_column, "illegal")
    buffer = BytesIO()
    bad.save(buffer)
    bad.close()
    rejected = upload_workbook(
        client, admin_login, revision["id"], buffer.getvalue(), form={"expected_lock_version": 0},
    )
    assert rejected.status_code == 422, rejected.text
    details = rejected.json()["detail"]["errors"]
    assert any(item["code"] == "formula" and item["sheet"] == "Connections" for item in details)
    assert len(details) >= 2
    assert all({"code", "path", "message"} <= set(item) for item in details)
    current = client.get(f"{API}/connection-revisions/{revision['id']}").json()
    assert current["lock_version"] == 0 and current["document"] == frontend_document()

    good = load_workbook(BytesIO(first.content))
    media_column = column_index(good, "Connections", "media")
    good["Connections"].cell(2, media_column, "MPO-24")
    buffer = BytesIO()
    good.save(buffer)
    good.close()
    preview = upload_workbook(client, admin_login, revision["id"], buffer.getvalue(), dry_run=True)
    assert preview.status_code == 200, preview.text
    assert preview.json()["applied"] is False
    assert preview.json()["document"]["links"][0]["media"] == "MPO-24"
    assert preview.json()["lock_version"] == 0
    applied = upload_workbook(
        client, admin_login, revision["id"], buffer.getvalue(), form={"expected_lock_version": 0},
    )
    assert applied.status_code == 200, applied.text
    assert applied.json()["applied"] is True
    assert applied.json()["revision"]["lock_version"] == 1
    assert applied.json()["document"]["links"][0]["media"] == "MPO-24"
    expected = frontend_document()
    expected["links"][0]["media"] = "MPO-24"
    assert applied.json()["document"] == expected
    logs = client.get(f"{API}/audit-logs", params={"action": "connection.revision.import"})
    assert logs.status_code == 200 and logs.json()["total"] == 1


def test_implementation_canonical_document_statuses_nulls_and_independent_lock(client, admin_login):
    project = create_project(client, admin_login)
    plan = new_plan(client, admin_login, project["id"])
    revision = new_revision(client, admin_login, plan["id"], {"document": frontend_document()})
    locked = client.put(
        f"{API}/connection-revisions/{revision['id']}/implementation",
        json={"expected_lock_version": 0, "document": {"links": {}}}, headers=csrf_headers(admin_login),
    )
    assert locked.status_code == 409
    published = client.post(
        f"{API}/connection-revisions/{revision['id']}/publish",
        json={"expected_lock_version": 0}, headers=csrf_headers(admin_login),
    )
    assert published.status_code == 200 and published.json()["lock_version"] == 1

    returned = client.put(
        f"{API}/connection-revisions/{revision['id']}/implementation",
        json={"expected_lock_version": 0, "document": frontend_implementation()},
        headers=csrf_headers(admin_login),
    )
    assert returned.status_code == 200, returned.text
    assert returned.json()["document"] == frontend_implementation()
    assert returned.json()["lock_version"] == 1
    assert returned.json()["implementation_lock_version"] == 1
    assert returned.json()["revision"]["lock_version"] == 1
    assert returned.json()["revision"]["id"] == revision["id"]
    current = client.get(f"{API}/connection-revisions/{revision['id']}").json()
    assert current["lock_version"] == 1
    assert current["document"] == frontend_document()
    assert current["implementation"] == frontend_implementation()
    assert current["implementation_lock_version"] == 1

    stale = client.put(
        f"{API}/connection-revisions/{revision['id']}/implementation",
        json={"expected_lock_version": 0, "document": {"links": {}}}, headers=csrf_headers(admin_login),
    )
    assert stale.status_code == 409
    expected_lock = 1
    for status in ("pending", "in_progress", "installed", "verified", "blocked"):
        payload = {"links": {"access-1": dict(frontend_implementation()["links"]["access-1"], install_status=status)}}
        response = client.put(
            f"{API}/connection-revisions/{revision['id']}/implementation",
            json={"expected_lock_version": expected_lock, "document": payload},
            headers=csrf_headers(admin_login),
        )
        assert response.status_code == 200, response.text
        assert response.json()["document"] == payload
        expected_lock += 1
    invalid = client.put(
        f"{API}/connection-revisions/{revision['id']}/implementation",
        json={"expected_lock_version": expected_lock, "document": {"links": {"access-1": {"install_status": "custom_status"}}}},
        headers=csrf_headers(admin_login),
    )
    assert invalid.status_code == 422
    unknown_link = client.put(
        f"{API}/connection-revisions/{revision['id']}/implementation",
        json={"expected_lock_version": expected_lock, "document": {"links": {"missing-link": {"install_status": "pending"}}}},
        headers=csrf_headers(admin_login),
    )
    assert unknown_link.status_code == 422
    assert "unknown_link" in error_codes(unknown_link)
    alias = client.put(
        f"{API}/connection-revisions/{revision['id']}/implementation",
        json={"lock_version": expected_lock, "document": {"links": {"access-1": frontend_implementation()["links"]["access-1"]}}},
        headers=csrf_headers(admin_login),
    )
    assert alias.status_code == 200, alias.text
    expected_lock += 1
    fetched = client.get(f"{API}/connection-revisions/{revision['id']}/implementation")
    assert fetched.status_code == 200
    assert fetched.json()["lock_version"] == expected_lock
    assert fetched.json()["document"]["links"]["access-1"]["cable_ref"] == "CAB-001"
    assert fetched.json()["revision"]["lock_version"] == 1


def test_implementation_excel_export_import_is_canonical_atomic_and_keeps_plan_lock(client, admin_login):
    project = create_project(client, admin_login)
    plan = new_plan(client, admin_login, project["id"])
    revision = new_revision(client, admin_login, plan["id"], {"document": frontend_document()})
    client.post(
        f"{API}/connection-revisions/{revision['id']}/publish",
        json={"expected_lock_version": 0}, headers=csrf_headers(admin_login),
    )
    original_document = client.get(f"{API}/connection-revisions/{revision['id']}").json()["document"]
    returned = client.put(
        f"{API}/connection-revisions/{revision['id']}/implementation",
        json={"expected_lock_version": 0, "document": frontend_implementation()},
        headers=csrf_headers(admin_login),
    )
    assert returned.status_code == 200

    exported = client.get(f"{API}/connection-revisions/{revision['id']}/implementation/export.xlsx")
    assert exported.status_code == 200
    workbook = load_workbook(BytesIO(exported.content))
    assert workbook.sheetnames == ["Instructions", "Devices", "Ports", "Connections", "Implementation"]
    assert [cell.value for cell in workbook["Implementation"][1]] == IMPLEMENTATION_HEADERS
    assert workbook["Implementation"]["A2"].value == "access-1"
    assert workbook["Implementation"]["B2"].value == "in_progress"
    assert workbook["Implementation"]["I2"].value == "现场 Eth1/9"
    assert workbook["Implementation"]["K2"].value == "SERIAL-OPTIONAL"

    workbook["Implementation"].append([
        "access-2", "installed", "CAB-9", "installer", "2026-12-23T12:00:00Z", "reviewer",
        None, "Imported", "现场 A1", None, "MOD-A", None,
    ])
    output = BytesIO()
    workbook.save(output)
    workbook.close()
    preview = upload_workbook(
        client, admin_login, revision["id"], output.getvalue(), dry_run=True,
        path=f"{API}/connection-revisions/{revision['id']}/implementation/import.xlsx",
        form={"expected_lock_version": 1},
    )
    assert preview.status_code == 200, preview.text
    assert preview.json()["applied"] is False
    assert preview.json()["document"]["links"]["access-2"] == {
        "install_status": "installed", "cable_ref": "CAB-9", "installed_by": "installer",
        "installed_at": "2026-12-23T12:00:00Z", "verified_by": "reviewer", "verified_at": None,
        "notes": "Imported", "actual_a_port": "现场 A1", "actual_b_port": None,
        "module_a_serial": "MOD-A", "module_b_serial": None,
    }
    stale = upload_workbook(
        client, admin_login, revision["id"], output.getvalue(), dry_run=True,
        path=f"{API}/connection-revisions/{revision['id']}/implementation/import.xlsx",
        form={"expected_lock_version": 0},
    )
    assert stale.status_code == 409
    applied = upload_workbook(
        client, admin_login, revision["id"], output.getvalue(),
        path=f"{API}/connection-revisions/{revision['id']}/implementation/import.xlsx",
        form={"expected_lock_version": 1},
    )
    assert applied.status_code == 200, applied.text
    assert applied.json()["applied"] is True
    assert applied.json()["lock_version"] == 2
    assert applied.json()["revision"]["lock_version"] == 1
    current = client.get(f"{API}/connection-revisions/{revision['id']}").json()
    assert current["status"] == "published"
    assert current["lock_version"] == 1
    assert current["document"] == original_document
    assert current["implementation"]["links"]["access-2"]["install_status"] == "installed"
    assert current["implementation"]["links"]["access-2"]["actual_a_port"] == "现场 A1"

    duplicate = load_workbook(BytesIO(exported.content))
    duplicate["Implementation"].append(["access-1", "blocked", "DUP", "", None, "", None, "", None, None, None, None])
    buffer = BytesIO()
    duplicate.save(buffer)
    duplicate.close()
    rejected = upload_workbook(
        client, admin_login, revision["id"], buffer.getvalue(),
        path=f"{API}/connection-revisions/{revision['id']}/implementation/import.xlsx",
    )
    assert rejected.status_code == 422
    assert "duplicate" in error_codes(rejected)
    after_reject = client.get(f"{API}/connection-revisions/{revision['id']}/implementation").json()
    assert after_reject["lock_version"] == 2


def test_plan_list_template_and_scope(client, admin_login):
    project = create_project(client, admin_login)
    plan = new_plan(client, admin_login, project["id"])
    listed = client.get(f"{API}/projects/{project['id']}/connection-plans")
    assert listed.status_code == 200 and listed.json()["total"] == 1
    assert client.get(f"{API}/projects/missing/connection-plans").status_code == 404
    assert client.get(f"{API}/connection-plans/missing").status_code == 404
    template = client.get(f"{API}/connection-plans/template.xlsx")
    assert template.status_code == 200 and template.content.startswith(b"PK")
    assert client.get(f"{API}/connection-plans/template.xlsx").content == template.content
    workbook = load_workbook(BytesIO(template.content))
    assert [cell.value for cell in workbook["Devices"][1]] == DEVICE_HEADERS
    assert [cell.value for cell in workbook["Ports"][1]] == PORT_HEADERS
    assert [cell.value for cell in workbook["Connections"][1]] == LINK_HEADERS


def test_delivery_grant_allows_full_part3_operations(client, admin_login):
    project = create_project(client, admin_login)
    plan = new_plan(client, admin_login, project["id"])
    revision = new_revision(client, admin_login, plan["id"], {"document": frontend_document()})
    client.post(
        f"{API}/connection-revisions/{revision['id']}/publish",
        json={"expected_lock_version": 0}, headers=csrf_headers(admin_login),
    )
    created = client.post(
        f"{API}/users",
        json={"username": "field-return", "password": "asset-password", "roles": ["asset"]},
        headers=csrf_headers(admin_login),
    )
    assert created.status_code == 201, created.text
    with TestClient(app) as asset_client:
        login = asset_client.post(f"{API}/auth/login", json={"username": "field-return", "password": "asset-password"})
        assert login.status_code == 200
        denied_before = asset_client.put(
            f"{API}/connection-revisions/{revision['id']}/implementation",
            json={"expected_lock_version": 0, "document": {"links": {}}}, headers=csrf_headers(login.json()),
        )
        assert denied_before.status_code == 403
        grant = client.post(
            "/api/v1/permissions/grants",
            json={"subject_type": "role", "subject_id": "asset", "permission": "delivery:access"},
            headers=csrf_headers(admin_login),
        )
        assert grant.status_code == 201, grant.text
        returned = asset_client.put(
            f"{API}/connection-revisions/{revision['id']}/implementation",
            json={"expected_lock_version": 0, "document": {"links": {}}}, headers=csrf_headers(login.json()),
        )
        assert returned.status_code == 200, returned.text
        assert returned.json()["lock_version"] == 1
        assert returned.json()["document"] == {"links": {}}


def test_legacy_device_preserves_missing_site_added(client, admin_login):
    project = create_project(client, admin_login)
    plan = new_plan(client, admin_login, project["id"])
    revision = new_revision(client, admin_login, plan["id"], {"document": {
        "devices": [{"id": "legacy-server", "kind": "server", "name": "Legacy server", "source_ref": "site-added"}],
        "ports": [], "links": [],
    }})
    assert revision["document"]["devices"][0]["site_added"] is None
    workbook = client.get(f"{API}/connection-revisions/{revision['id']}/export.xlsx")
    assert workbook.status_code == 200
    preview = upload_workbook(client, admin_login, revision["id"], workbook.content, dry_run=True)
    assert preview.status_code == 200, preview.text
    assert preview.json()["document"]["devices"][0]["site_added"] is None
    assert preview.json()["lock_version"] == 0


def test_publish_rejects_empty_plan_without_lock_increment(client, admin_login):
    project = create_project(client, admin_login)
    plan = new_plan(client, admin_login, project["id"])
    revision = new_revision(client, admin_login, plan["id"], {"document": {"devices": [], "ports": [], "links": []}})
    response = client.post(
        f"{API}/connection-revisions/{revision['id']}/publish",
        json={"expected_lock_version": 0}, headers=csrf_headers(admin_login),
    )
    assert response.status_code == 422, response.text
    current = client.get(f"{API}/connection-revisions/{revision['id']}").json()
    assert current["status"] == "draft"
    assert current["lock_version"] == 0
