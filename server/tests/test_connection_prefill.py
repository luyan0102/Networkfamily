# noqa: SIZE_OK - connection prefill contract scenarios are intentionally centralized in this owned test module.
from __future__ import annotations

import hashlib
import re

from app.connection_models import ConnectionPlan, ConnectionRevision
from app.database import SessionLocal
from app.models import (
    Asset,
    AuditLog,
    BomVersion,
    PlacementPlan,
    PlacementVersion,
    User,
)

from tests.conftest import ADMIN_USERNAME, create_project, csrf_headers

API = "/api/v1"
SCHEMA = "nf.placement/v1"


def _layout(*racks):
    return {"schema": SCHEMA, "racks": list(racks)}


def _create_placement(client, login, project_id, layout_json, name="Prefill plan"):
    plan_response = client.post(
        f"{API}/projects/{project_id}/placement-plans",
        json={"name": name},
        headers=csrf_headers(login),
    )
    assert plan_response.status_code == 201, plan_response.text
    plan = plan_response.json()
    version_response = client.post(
        f"{API}/placement-plans/{plan['id']}/versions",
        json={"layout_json": layout_json},
        headers=csrf_headers(login),
    )
    assert version_response.status_code == 201, version_response.text
    return plan, version_response.json()


def _prefill(client, project_id, placement_version_id):
    return client.get(
        f"{API}/projects/{project_id}/connection-prefill",
        params={"reference_placement_id": placement_version_id},
    )


def _expected_device_id(rack_key, kind, model_norm, role_key, index):
    prefix = "w" if kind == "switch" else "s"
    raw = f"{rack_key}|{kind}|{model_norm}|{role_key}|{index}"
    digest = hashlib.sha1(raw.encode("utf-8")).hexdigest()[:20]
    return f"plc-{prefix}-{digest}"


def _db_snapshot():
    with SessionLocal() as db:
        versions = [
            (
                version.id,
                version.plan_id,
                version.version_no,
                version.status,
                version.lock_version,
                version.layout_json,
                version.validation_json,
                version.notes,
                version.confirmed_at,
            )
            for version in db.query(PlacementVersion).order_by(PlacementVersion.id).all()
        ]
        plans = [
            (plan.id, plan.project_id, plan.name, plan.kind, plan.description, plan.bom_version_id)
            for plan in db.query(PlacementPlan).order_by(PlacementPlan.id).all()
        ]
        return {
            "versions": versions,
            "plans": plans,
            "boms": db.query(BomVersion).count(),
            "assets": db.query(Asset).count(),
            "connection_plans": db.query(ConnectionPlan).count(),
            "connection_revisions": db.query(ConnectionRevision).count(),
            "audits": db.query(AuditLog).count(),
        }


def test_prefill_maps_rack_facts_deterministically_without_writes(client, admin_login):
    # Given: a project with a placement version containing only device facts.
    project = create_project(client, admin_login)
    layout_json = _layout(
        {
            "rack_uid": "uid-a01",
            "rack_id": "rid-ignored",
            "hall_code": "DH-01",
            "rack_code": "A01",
            "rack_type": "network",
            "row_id": "R1",
            "components": [
                {"role": "东西向 Leaf", "role_code": "GS0", "model": "SN5610", "qty": 2},
                {"role": "东西向  Leaf ", "role_code": "GS0", "model": " sn5610 ", "qty": 1},
                {"role": "服务器", "model": "HPS Node", "qty": 1},
                {"role": "HPS Leaf", "model": "SN5600", "qty": 1},
                {"role": "设备", "role_code": "ms0", "model": "SN2201", "qty": 1},
                {"role": "Border Leaf", "role_code": "border", "model": "SN4700", "qty": 1},
                {"role": "Leaf Q3400", "model": "", "qty": 1},
            ],
        },
        {
            "rack_id": "rid-b02",
            "hall_code": "DH-01",
            "rack_code": "B02",
            "rack_type": "compute",
            "components": [{"role": "HPS 服务器", "model": "HPS Server", "qty": 2}],
        },
    )
    plan, version = _create_placement(client, admin_login, project["id"], layout_json)
    before = _db_snapshot()

    # When: the read-only prefill endpoint is called twice.
    first = _prefill(client, project["id"], version["id"])
    second = _prefill(client, project["id"], version["id"])

    # Then: the frozen source/document/warnings/quality shape is returned deterministically.
    assert first.status_code == 200, first.text
    assert second.status_code == 200, second.text
    assert first.json() == second.json()
    body = first.json()
    assert set(body) == {"source", "document", "warnings", "quality"}
    assert body["source"] == {
        "project_id": project["id"],
        "source_kind": "placement",
        "placement_plan_id": plan["id"],
        "placement_plan_name": "Prefill plan",
        "placement_version_id": version["id"],
        "version_no": version["version_no"],
        "status": version["status"],
        "lock_version": version["lock_version"],
        "layout_schema": SCHEMA,
    }
    assert body["warnings"] == []
    assert body["quality"] == {
        "racks_read": 2,
        "racks_skipped": 0,
        "components_read": 8,
        "devices": 10,
        "switches": 7,
        "servers": 3,
        "warnings": 0,
    }
    assert body["document"]["ports"] == []
    assert body["document"]["links"] == []
    devices = body["document"]["devices"]
    assert len(devices) == 10
    assert len({device["id"] for device in devices}) == 10
    expected_keys = {"id", "kind", "name", "model", "rack_code", "source_ref", "notes", "site_added"}
    for device in devices:
        assert set(device) == expected_keys
        assert "u_start" not in device and "u_end" not in device
        assert device["site_added"] is False
        assert device["notes"] is None
        assert device["source_ref"] in {"rack-layout:uid-a01", "rack-layout:rid-b02"}
        assert device["id"].startswith("plc-w-" if device["kind"] == "switch" else "plc-s-")
        assert re.fullmatch(r"plc-[ws]-[0-9a-f]{20}", device["id"])
        assert plan["id"] not in device["id"] and version["id"] not in device["id"]
        assert device["rack_code"] in {"A01", "B02"}
        assert re.fullmatch(r"PLANNING .+ (A01|B02) #\d+", device["name"])
    uid_devices = [device for device in devices if device["source_ref"] == "rack-layout:uid-a01"]
    rid_devices = [device for device in devices if device["source_ref"] == "rack-layout:rid-b02"]
    assert len(uid_devices) == 8 and len(rid_devices) == 2
    assert [device["kind"] for device in rid_devices] == ["server", "server"]
    assert [device["name"] for device in rid_devices] == [
        "PLANNING HPS Server B02 #1",
        "PLANNING HPS Server B02 #2",
    ]
    aggregated = [device for device in devices if device["model"] == "SN5610"]
    assert [device["name"] for device in aggregated] == [
        "PLANNING SN5610 A01 #1",
        "PLANNING SN5610 A01 #2",
        "PLANNING SN5610 A01 #3",
    ]
    assert {device["model"] for device in uid_devices} == {
        "SN5610", "HPS Node", "SN5600", "SN2201", "SN4700", "Q3400",
    }
    assert sum(device["kind"] == "switch" for device in uid_devices) == 7
    assert sum(device["kind"] == "server" for device in uid_devices) == 1

    # Then: reading prefill does not write placement, BOM, asset, plan/revision or audit state.
    assert _db_snapshot() == before


def test_prefill_identity_is_stable_across_versions_plans_and_shuffled_rows(client, admin_login):
    # Given: two placement versions and a second plan with reordered/split source rows.
    project = create_project(client, admin_login)
    first_layout = _layout(
        {
            "hall_code": "DH-01",
            "rack_code": "A01",
            "rack_type": "network",
            "components": [
                {"role": "Leaf", "model": "SN5610", "qty": 2},
                {"role": "Server", "model": "Node", "qty": 1},
            ],
        },
        {
            "rack_id": "rid-b02",
            "hall_code": "DH-01",
            "rack_code": "B02",
            "rack_type": "network",
            "components": [{"role": "Spine", "model": "SN5610", "qty": 1}],
        },
    )
    second_layout = _layout(
        {
            "rack_code": "B02",
            "hall_code": "DH-01",
            "rack_type": "network",
            "rack_id": "rid-b02",
            "components": [{"role": "spine", "model": "SN5610", "qty": 1}],
        },
        {
            "rack_code": "A01",
            "hall_code": "DH-01",
            "rack_type": "network",
            "components": [
                {"role": "Server", "model": "Node", "qty": 1},
                {"role": "leaf", "model": " sn5610 ", "qty": 1},
                {"role": " LEAF ", "model": "SN5610", "qty": 1},
            ],
        },
    )
    plan, first_version = _create_placement(client, admin_login, project["id"], first_layout)
    second_response = client.post(
        f"{API}/placement-plans/{plan['id']}/versions",
        json={"layout_json": second_layout},
        headers=csrf_headers(admin_login),
    )
    assert second_response.status_code == 201, second_response.text
    second_version = second_response.json()
    other_plan, other_version = _create_placement(
        client, admin_login, project["id"], second_layout, name="Other plan"
    )

    # When: prefill is requested for each version and the shuffled/re-read views.
    first = _prefill(client, project["id"], first_version["id"])
    second = _prefill(client, project["id"], second_version["id"])
    reread = _prefill(client, project["id"], first_version["id"])
    other = _prefill(client, project["id"], other_version["id"])

    # Then: IDs are stable across version, plan, ordering and duplicate-row splitting.
    assert first.status_code == second.status_code == reread.status_code == other.status_code == 200
    assert first.json() == reread.json()
    assert first.json()["document"] == second.json()["document"] == other.json()["document"]
    expected_ids = {
        _expected_device_id("hall:DH-01/rack:A01", "switch", "SN5610", "LEAF", 1),
        _expected_device_id("hall:DH-01/rack:A01", "switch", "SN5610", "LEAF", 2),
        _expected_device_id("hall:DH-01/rack:A01", "server", "NODE", "SERVER", 1),
        _expected_device_id("rid-b02", "switch", "SN5610", "SPINE", 1),
    }
    for response in (first, second, other):
        body = response.json()
        devices = body["document"]["devices"]
        assert {device["id"] for device in devices} == expected_ids
        assert len(devices) == 4
        assert len({device["id"] for device in devices}) == 4
        assert body["quality"]["devices"] == 4
        assert body["quality"]["switches"] == 3
        assert body["quality"]["servers"] == 1
        assert all(
            plan["id"] not in device["id"]
            and first_version["id"] not in device["id"]
            and second_version["id"] not in device["id"]
            and other_version["id"] not in device["id"]
            for device in devices
        )
        assert all(device["source_ref"] in {"rack-layout:hall:DH-01/rack:A01", "rack-layout:rid-b02"} for device in devices)
    assert first.json()["source"]["placement_version_id"] == first_version["id"]
    assert second.json()["source"]["placement_version_id"] == second_version["id"]
    assert other.json()["source"]["placement_version_id"] == other_version["id"]
    assert other.json()["source"]["placement_plan_id"] == other_plan["id"]


def test_prefill_warns_for_malformed_excluded_and_invalid_entries(client, admin_login):
    # Given: a layout with excluded racks, descriptors, ambiguous roles and invalid quantities.
    project = create_project(client, admin_login)
    components = [
        {"role": "GPU", "model": "GB300 NVL72", "qty": 1},
        {"role": "Compute Tray", "model": "GB300 Tray", "qty": 1},
        {"role": "计算托盘", "model": "托架", "qty": 1},
        {"role": "计算网络接口", "model": "接口", "qty": 1},
        {"role": "光模块", "model": "OSFP-800G", "qty": 1},
        {"role": "随柜附带管理口", "model": "管理口", "qty": 1},
        {"role": "预留", "model": "SN5610", "qty": 1},
        {"role": "扩容", "model": "SN5610", "qty": 1},
        {"role": "CDU", "model": "CDU-1", "qty": 1},
        {"role": "PDU", "model": "PDU-1", "qty": 1},
        {"role": "Spare", "model": "SN5610", "qty": 1},
        {"role": "Reserved", "model": "SN5610", "qty": 1},
        {"role": "Power", "model": "PSU", "qty": 1},
        {"role": "Management Cable", "model": "CAB", "qty": 1},
        {"role": "NIC Card", "model": "NIC", "qty": 1},
        {"role": "OSFP", "model": "OSFP", "qty": 1},
        {"role": "防火墙", "role_code": "BORDER", "model": "SN4700", "qty": 1},
        {"role": "Leaf", "model": "SN5610", "qty": 1, "asset_eligible": False},
        {"role": "Leaf/Server", "model": "SN5610", "qty": 1},
        {"role": "神秘设备", "model": "X", "qty": 1},
        {"role": "Leaf", "model": "", "qty": 1},
        {"role": "Leaf", "model": "SN5610", "qty": 0},
        {"role": "Leaf", "model": "SN5610", "qty": True},
        {"role": "Leaf", "model": "SN5610", "qty": 513},
        {"role": "Leaf", "model": "SN5610", "qty": 1.5},
        {"role": "Leaf", "model": "SN5610", "qty": "2"},
        {"role": "Leaf", "model": "SN5610", "qty": 256},
        {"role": "Leaf SN5610", "model": "", "qty": 1},
        {"role": "Q3400 交换机", "model": "", "qty": 1},
        {"role": 123, "role_code": "GS0", "model": "SN5610", "qty": 1},
        "not-an-object",
        {"role": "Server", "model": "HPS", "qty": 2},
        {"role": "HPS", "model": "HPS Node", "qty": 1},
    ]
    layout_json = _layout(
        "bad-rack",
        {"rack_uid": "uid-cdu", "rack_code": "C01", "rack_type": "cdu", "components": []},
        {"rack_uid": "uid-spare", "rack_code": "C02", "rack_type": "spare", "components": []},
        {"rack_uid": "uid-reserved", "rack_code": "C03", "rack_type": "reserved", "components": []},
        {"rack_uid": "uid-tray", "rack_code": "C04", "rack_type": "tray", "components": []},
        {
            "rack_uid": "uid-off",
            "rack_code": "C05",
            "rack_type": "network",
            "asset_eligible": False,
            "components": [],
        },
        {"rack_uid": "uid-noid", "rack_type": "network"},
        {"rack_uid": "uid-valid", "rack_code": "A01", "rack_type": "network", "components": components},
    )
    _, version = _create_placement(client, admin_login, project["id"], layout_json)

    # When: prefill is requested for the malformed layout.
    response = _prefill(client, project["id"], version["id"])

    # Then: invalid pieces become explicit warnings and only valid device facts survive.
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["quality"] == {
        "racks_read": 2,
        "racks_skipped": 6,
        "components_read": 33,
        "devices": 262,
        "switches": 259,
        "servers": 3,
        "warnings": 33,
    }
    assert len(body["warnings"]) == 33
    assert all(set(item) == {"code", "path", "message"} for item in body["warnings"])
    codes = [item["code"] for item in body["warnings"]]
    assert codes.count("invalid_rack") == 1
    assert codes.count("excluded_rack") == 5
    assert codes.count("excluded_component") == 18
    assert codes.count("ambiguous_role") == 1
    assert codes.count("unsupported_role") == 1
    assert codes.count("missing_model") == 1
    assert codes.count("invalid_quantity") == 5
    assert codes.count("invalid_component") == 1
    devices = body["document"]["devices"]
    assert len(devices) == 262
    assert len({device["id"] for device in devices}) == 262
    assert body["document"]["ports"] == [] and body["document"]["links"] == []
    models = {device["model"] for device in devices}
    assert models == {"SN5610", "Q3400", "HPS", "HPS Node"}
    assert sum(device["kind"] == "switch" for device in devices) == 259
    assert sum(device["kind"] == "server" for device in devices) == 3
    assert all(device["rack_code"] == "A01" for device in devices)
    assert all(device["site_added"] is False for device in devices)
    assert all(device["source_ref"] == "rack-layout:uid-valid" for device in devices)


def test_prefill_validation_auth_and_project_scope(client, admin_login):
    # Given: a project with a valid version, another project's version, and a non-object layout row.
    project = create_project(client, admin_login)
    plan, version = _create_placement(
        client, admin_login, project["id"], _layout({"rack_uid": "uid-a01", "rack_code": "A01", "components": []})
    )
    other_project = create_project(client, admin_login, code="NET-002", name="Other campus")
    _, other_version = _create_placement(
        client,
        admin_login,
        other_project["id"],
        _layout(
            {"rack_uid": "secret-rack", "rack_code": "Z99", "components": [
                {"role": "Leaf", "model": "SECRET-MODEL", "qty": 1}
            ]}
        ),
        name="Secret plan",
    )
    _, wrong_schema_version = _create_placement(
        client, admin_login, project["id"], {"schema": "nf.placement/v2", "racks": []}, name="Wrong schema"
    )
    _, wrong_racks_version = _create_placement(
        client, admin_login, project["id"], {"schema": SCHEMA, "racks": {}}, name="Wrong racks"
    )
    _, missing_schema_version = _create_placement(
        client, admin_login, project["id"], {"racks": []}, name="Missing schema"
    )
    with SessionLocal() as db:
        admin = db.query(User).filter(User.username == ADMIN_USERNAME).one()
        raw_version = PlacementVersion(
            plan_id=plan["id"],
            version_no=2,
            parent_id=version["id"],
            status="draft",
            layout_json=["not-an-object"],
            validation_json={},
            notes="",
            created_by_id=admin.id,
        )
        db.add(raw_version)
        db.commit()
        db.refresh(raw_version)
        raw_version_id = raw_version.id

    # When: invalid, missing, unknown, cross-project and unauthenticated requests are made.
    missing_query = client.get(f"{API}/projects/{project['id']}/connection-prefill")
    empty_query = client.get(
        f"{API}/projects/{project['id']}/connection-prefill",
        params={"reference_placement_id": "   "},
    )
    wrong_schema = _prefill(client, project["id"], wrong_schema_version["id"])
    wrong_racks = _prefill(client, project["id"], wrong_racks_version["id"])
    missing_schema = _prefill(client, project["id"], missing_schema_version["id"])
    non_object_layout = _prefill(client, project["id"], raw_version_id)
    unknown_version = _prefill(client, project["id"], "does-not-exist")
    cross_project = _prefill(client, project["id"], other_version["id"])
    unknown_project = _prefill(client, "missing-project", version["id"])
    client.cookies.clear()
    anonymous = _prefill(client, project["id"], version["id"])

    # Then: validation errors are 422 detail objects and scoped sources fail closed with 404.
    for response in (missing_query, empty_query, wrong_schema, wrong_racks, missing_schema, non_object_layout):
        assert response.status_code == 422, response.text
        detail = response.json()["detail"]
        assert isinstance(detail, dict) and set(detail) == {"message", "errors"}
        assert isinstance(detail["message"], str) and detail["message"]
        assert isinstance(detail["errors"], list) and detail["errors"]
        assert all(set(item) == {"code", "path", "message"} for item in detail["errors"])
        assert all(isinstance(item["code"], str) and item["code"] for item in detail["errors"])
        assert all(isinstance(item["path"], str) and item["path"] for item in detail["errors"])
        assert all(isinstance(item["message"], str) and item["message"] for item in detail["errors"])
    assert missing_query.json()["detail"]["errors"][0]["path"] == "reference_placement_id"
    assert empty_query.json()["detail"]["errors"][0]["path"] == "reference_placement_id"
    assert any("schema" in item["path"] for item in wrong_schema.json()["detail"]["errors"])
    assert any(item["path"] == "layout_json.racks" for item in wrong_racks.json()["detail"]["errors"])
    assert missing_schema.json()["detail"]["errors"][0]["path"] == "layout_json.schema"
    assert non_object_layout.json()["detail"]["errors"][0]["path"] == "layout_json"
    expected_404 = {"detail": "Placement version not found in this project"}
    assert unknown_version.status_code == 404 and unknown_version.json() == expected_404
    assert cross_project.status_code == 404 and cross_project.json() == expected_404
    assert unknown_project.status_code == 404 and unknown_project.json() == expected_404
    assert "SECRET-MODEL" not in cross_project.text and "secret-rack" not in cross_project.text
    assert anonymous.status_code == 401
