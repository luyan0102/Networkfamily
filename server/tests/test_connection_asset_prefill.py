# noqa: SIZE_OK - asset registry/document integration scenarios share one real API fixture module.
from __future__ import annotations

import hashlib
import json
from io import BytesIO
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook

from app.config import settings
from app.database import SessionLocal
from app.main import app
from app.models import Asset, AuditLog, PlacementPlan, PlacementVersion, StoredFile
from app.services.asset_service import CellValue
from tests.conftest import create_project, csrf_headers

API = "/api/v1"
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
DEFAULT_HEADERS = ["资产编号", "设备型号", "设备角色", "机柜编号", "备注", "ports_json"]


def _asset_id(asset_no: str, kind: str) -> str:
    prefix = "w" if kind == "switch" else "s"
    return f"ast-{prefix}-{hashlib.sha1(asset_no.encode('utf-8')).hexdigest()[:20]}"


def _make_version(project_id: str, actor_id: str, *, name: str) -> dict[str, str]:
    with SessionLocal() as db:
        plan = PlacementPlan(project_id=project_id, name=name, created_by_id=actor_id)
        db.add(plan)
        db.flush()
        version = PlacementVersion(
            plan_id=plan.id,
            version_no=1,
            status="confirmed",
            layout_json={"schema": "nf.placement/v1", "racks": []},
            created_by_id=actor_id,
        )
        db.add(version)
        db.commit()
        return {"plan_id": plan.id, "version_id": version.id}


def _add_asset(
    project_id: str,
    asset_no: str,
    *,
    model: str = "SN5610",
    role: str = "GS0 Compute Leaf",
    rack_code: str = "A01",
    source_placement_version_id: str | None = None,
    ports_json=None,
) -> dict[str, str]:
    with SessionLocal() as db:
        asset = Asset(
            project_id=project_id,
            asset_no=asset_no,
            model=model,
            model_key=asset_no,
            asset_seq=1,
            role=role,
            rack_code=rack_code,
            ports_json={} if ports_json is None else ports_json,
            source_placement_version_id=source_placement_version_id,
            source_key=f"test:{project_id}:{asset_no}",
        )
        db.add(asset)
        db.commit()
        db.refresh(asset)
        return {"id": asset.id, "asset_no": asset.asset_no}


def _ledger_bytes(
    rows: list[dict[str, CellValue]],
    *,
    headers: list[str] | None = None,
    sheet_name: str = "资产台账",
    leading_rows: list[list[str]] | None = None,
) -> bytes:
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = sheet_name
    columns = DEFAULT_HEADERS if headers is None else headers
    for leading in leading_rows or []:
        sheet.append(leading)
    sheet.append(columns)
    for row in rows:
        sheet.append([row.get(column) for column in columns])
    output = BytesIO()
    workbook.save(output)
    workbook.close()
    return output.getvalue()


def _upload(client: TestClient, login, project_id: str, content: bytes, filename="ledger.xlsx"):
    return client.post(
        f"{API}/projects/{project_id}/connection-assets/prefill/upload",
        files={"file": (filename, content, XLSX_MIME)},
        headers=csrf_headers(login),
    )


def _registry(client: TestClient, project_id: str, **params: str):
    return client.get(f"{API}/projects/{project_id}/connection-assets/prefill", params=params)


def _file_prefill(client: TestClient, project_id: str, file_id: str):
    return client.get(
        f"{API}/projects/{project_id}/connection-assets/prefill/file",
        params={"asset_file_id": file_id},
    )


def _create_user(client: TestClient, login, username: str, roles: list[str]) -> str:
    response = client.post(
        f"{API}/users",
        json={"username": username, "password": "asset-password", "roles": roles},
        headers=csrf_headers(login),
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _assert_safe_error(response, status: int) -> None:
    assert response.status_code == status, response.text
    assert "storage_path" not in response.text
    assert str(Path(settings.UPLOAD_DIR).resolve()) not in response.text


def test_registry_prefill_uses_real_devices_and_only_explicit_port_descriptors(client, admin_login):
    # Given: registered switch/server rows, unsupported roles, and one complete port per device.
    project = create_project(client, admin_login)
    switch = _add_asset(
        project["id"], "SN-0001", ports_json={"ports": [{
            "name": "Ethernet1/1", "type": "switch_port", "speed": "800G", "breakout_lanes": 2,
        }]},
    )
    server = _add_asset(
        project["id"], "HPS-0001", model="HPS Node", role="HPS 服务器", rack_code="B02",
        ports_json=[{"name": "enp1s0f0", "role": "nic_port", "speed": "400G", "nic_id": "nic-0"}],
    )
    _add_asset(project["id"], "UNKNOWN-0001", role="Mystery controller")
    _add_asset(project["id"], "LEAF-NO-MODEL", model="", role="Leaf switch")

    # When: the registry prefill is read twice.
    first = _registry(client, project["id"])
    second = _registry(client, project["id"])

    # Then: only actual supported devices and explicit descriptors are present deterministically.
    assert first.status_code == second.status_code == 200
    assert first.json() == second.json()
    body = first.json()
    assert body["source"] == {
        "project_id": project["id"],
        "source_kind": "asset_registry",
        "source_placement_version_id": None,
    }
    assert body["quality"] == {
        "racks_read": 0, "racks_skipped": 0, "components_read": 4,
        "devices": 2, "switches": 1, "servers": 1, "warnings": 2,
    }
    devices = {device["name"]: device for device in body["document"]["devices"]}
    assert set(devices) == {"SN-0001", "HPS-0001"}
    assert devices["SN-0001"] == {
        "id": _asset_id("SN-0001", "switch"), "kind": "switch", "name": "SN-0001",
        "model": "SN5610", "rack_code": "A01",
        "source_ref": f"asset-registry:{switch['id']}:SN-0001",
        "notes": "role=GS0 Compute Leaf; source=asset-registry", "site_added": False,
    }
    assert devices["HPS-0001"]["id"] == _asset_id("HPS-0001", "server")
    assert devices["HPS-0001"]["source_ref"] == f"asset-registry:{server['id']}:HPS-0001"
    ports = {port["name"]: port for port in body["document"]["ports"]}
    assert set(ports) == {"Ethernet1/1", "enp1s0f0"}
    assert ports["Ethernet1/1"]["device_id"] == _asset_id("SN-0001", "switch")
    assert ports["Ethernet1/1"]["role"] == "switch_port"
    assert ports["Ethernet1/1"]["speed"] == "800G"
    assert ports["Ethernet1/1"]["breakout_lanes"] == 2
    assert ports["Ethernet1/1"]["nic_id"] is None
    assert ports["enp1s0f0"]["device_id"] == _asset_id("HPS-0001", "server")
    assert ports["enp1s0f0"]["role"] == "nic_port"
    assert ports["enp1s0f0"]["nic_id"] == "nic-0"
    assert body["document"]["links"] == []
    assert {warning["code"] for warning in body["warnings"]} == {"unsupported_role", "missing_model"}
    assert "storage_path" not in first.text


def test_document_and_registry_converge_on_stable_asset_identity_without_importing_assets(client, admin_login):
    # Given: a numeric registry asset number and a document carrying the same numeric cell.
    project = create_project(client, admin_login)
    registered = _add_asset(project["id"], "1001", role="Compute switch", model="SN5610", rack_code="R07")
    content = _ledger_bytes([
        {"资产编号": 1001.0, "设备型号": "SN5610", "设备角色": "Compute switch", "机柜编号": "R07", "备注": "现场台账"},
    ])
    with SessionLocal() as db:
        asset_count = db.query(Asset).count()
        audit_count = db.query(AuditLog).count()

    # When: the workbook is uploaded for a document-only prefill.
    response = _upload(client, admin_login, project["id"], content)

    # Then: file metadata and document device match the registry without creating Asset rows.
    assert response.status_code == 201, response.text
    body = response.json()
    stored = body["file"]
    prefill = body["prefill"]
    assert stored["kind"] == "asset-ledger"
    assert stored["sha256"] == hashlib.sha256(content).hexdigest()
    assert set(body) == {"file", "prefill"}
    assert prefill["source"] == {
        "project_id": project["id"], "source_kind": "asset_document",
        "asset_file_id": stored["id"], "asset_file_name": "ledger.xlsx",
        "asset_file_sha256": stored["sha256"],
    }
    assert prefill["document"]["devices"] == [{
        "id": _asset_id("1001", "switch"), "kind": "switch", "name": "1001",
        "model": "SN5610", "rack_code": "R07",
        "source_ref": f"asset-document:{stored['id']}:1001",
        "notes": "role=Compute switch; source=asset-document; row=2", "site_added": False,
    }]
    registry = _registry(client, project["id"]).json()
    registry_device = next(device for device in registry["document"]["devices"] if device["name"] == "1001")
    document_device = prefill["document"]["devices"][0]
    for field in ("id", "kind", "name", "model", "rack_code", "site_added"):
        assert registry_device[field] == document_device[field]
    assert registry_device["source_ref"] == f"asset-registry:{registered['id']}:1001"
    assert document_device["source_ref"] != registry_device["source_ref"]
    with SessionLocal() as db:
        assert db.query(Asset).count() == asset_count
        assert db.query(AuditLog).filter(AuditLog.action == "file.upload").count() == 1
        assert db.query(AuditLog).count() == audit_count + 1
    assert "storage_path" not in response.text and str(Path(settings.UPLOAD_DIR).resolve()) not in response.text


def test_document_preview_extends_headers_counts_duplicates_and_rejects_unsupported_ports(client, admin_login):
    # Given: an extended ledger with a title row, a duplicate number, and unsupported port metadata.
    project = create_project(client, admin_login)
    rows = [
        {"资产编号": "A-1", "设备型号": "SN5610", "设备角色": "GS1 Spine", "机柜编号": "A01", "扩展列": "kept as source data", "ports_json": json.dumps({"ports": [{"name": "p1", "role": "switch_port"}]})},
        {"资产编号": "A-1", "设备型号": "OTHER", "设备角色": "Server", "机柜编号": "Z99"},
        {"资产编号": "SRV-1", "设备型号": "Node", "设备角色": "Server", "ports_json": '{"metadata":{"count":48}}'},
    ]
    content = _ledger_bytes(
        rows,
        headers=DEFAULT_HEADERS + ["扩展列"],
        leading_rows=[["现场资产清单", " immutable source preview"]],
    )

    # When: the validated upload is persisted and its preview is read through the immutable file endpoint.
    uploaded = _upload(client, admin_login, project["id"], content)
    assert uploaded.status_code == 201, uploaded.text
    file_id = uploaded.json()["file"]["id"]
    preview = _file_prefill(client, project["id"], file_id)

    # Then: the first duplicate wins, rows are counted, unsupported metadata yields no fabricated ports.
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["source"]["asset_file_id"] == file_id
    assert body["source"]["asset_file_name"] == "ledger.xlsx"
    assert body["source"]["asset_file_sha256"] == hashlib.sha256(content).hexdigest()
    assert body["quality"] == {
        "racks_read": 0, "racks_skipped": 0, "components_read": 3,
        "devices": 2, "switches": 1, "servers": 1, "warnings": 2,
    }
    assert [_["name"] for _ in body["document"]["devices"]] == ["A-1", "SRV-1"]
    assert [port["name"] for port in body["document"]["ports"]] == ["p1"]
    assert {warning["code"] for warning in body["warnings"]} == {"duplicate_asset_no", "unsupported_ports"}
    assert all("OTHER" not in json.dumps(device) for device in body["document"]["devices"])


def test_registry_supported_role_codes_and_explicit_server_roles(client, admin_login):
    # Given: every supported switch role code plus explicit server/HPS roles.
    project = create_project(client, admin_login)
    codes = ["GS0", "GS1", "GS2", "S0", "S1", "S2", "MS0", "MS1", "MS2", "BS0", "BS1", "BS2"]
    for index, code in enumerate(codes):
        _add_asset(project["id"], f"SW-{index}", role=code, model="SN5610")
    for index, role in enumerate(["Server", "HPS", "HPS 服务器"]):
        _add_asset(project["id"], f"SRV-{index}", role=role, model="Node")

    # When: registry mapping is requested.
    response = _registry(client, project["id"])

    # Then: all explicit role codes and server tokens map without implicit GPU/rack inference.
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["quality"]["switches"] == len(codes)
    assert body["quality"]["servers"] == 3
    assert body["quality"]["devices"] == len(codes) + 3
    assert body["warnings"] == []
    assert all(device["id"] == _asset_id(device["name"], device["kind"]) for device in body["document"]["devices"])


def test_registry_excluded_ambiguous_and_unsupported_port_data_warn_without_devices_or_fabrication(client, admin_login):
    # Given: forbidden hardware categories, conflicting roles and invalid port descriptors.
    project = create_project(client, admin_login)
    excluded = ["Firewall", "GPU tray", "Optical module", "CDU", "Spare", "Reserved"]
    for index, role in enumerate(excluded):
        _add_asset(project["id"], f"EX-{index}", role=role)
    _add_asset(project["id"], "MIXED", role="Switch server")
    _add_asset(project["id"], "BAD-PORTS", role="Switch", ports_json={"ports": [{"name": "invented", "role": "uplink"}]})

    # When: registry mapping encounters those rows.
    response = _registry(client, project["id"])

    # Then: exclusions and ambiguity are warnings, while the valid device retains empty ports.
    assert response.status_code == 200, response.text
    body = response.json()
    assert [device["name"] for device in body["document"]["devices"]] == ["BAD-PORTS"]
    assert body["document"]["ports"] == [] and body["document"]["links"] == []
    codes = [warning["code"] for warning in body["warnings"]]
    assert codes.count("excluded_asset") == len(excluded)
    assert codes.count("ambiguous_role") == 1
    assert codes.count("unsupported_ports") == 1
    assert "uplink" not in json.dumps(body["document"])


@pytest.mark.parametrize(
    "case,content",
    [
        ("empty", b""),
        ("corrupt_zip", b"PK\x03\x04broken"),
        ("json", b'{"assets":[{"asset_no":"A-1"}]}'),
        ("wrong_sheet", _ledger_bytes([], sheet_name=" arbitrary ")),
        ("missing_asset_header", _ledger_bytes([], headers=["设备型号", "设备角色"])),
    ],
)
def test_upload_rejects_malformed_documents_without_persisting_blob(client, admin_login, case, content):
    # Given: a project and no stored files before one malformed document upload.
    project = create_project(client, admin_login)

    # When: the malformed document is uploaded.
    response = _upload(client, admin_login, project["id"], content)

    # Then: a client error is returned and neither immutable content nor metadata is persisted.
    _assert_safe_error(response, 400)
    with SessionLocal() as db:
        assert db.query(StoredFile).count() == 0, case
        assert db.query(Asset).count() == 0
    project_dir = Path(settings.UPLOAD_DIR).resolve() / project["id"]
    remaining = list(project_dir.rglob("*")) if project_dir.exists() else []
    assert all(not path.name.startswith(".upload-") for path in remaining)
    assert all(not path.is_file() for path in remaining)


def test_generic_file_upload_contract_remains_unchanged_for_binding_metadata(client, admin_login):
    # Given: a project and binding metadata uploaded through the original generic route.
    project = create_project(client, admin_login)

    # When: an existing asset-ledger metadata file is stored without requesting prefill conversion.
    response = client.post(
        f"{API}/projects/{project['id']}/files",
        files={"file": ("binding.xlsx", b"asset-ledger workbook", XLSX_MIME)},
        data={"kind": "asset-ledger"},
        headers=csrf_headers(admin_login),
    )

    # Then: the original metadata upload contract remains available to its independent binding flow.
    assert response.status_code == 201, response.text
    assert response.json()["kind"] == "asset-ledger"
    assert "storage_path" not in response.text


def test_file_preview_scope_kind_missing_and_hash_mismatch_fail_safely(client, admin_login):
    # Given: a valid immutable ledger, another project, a wrong-kind file, and a tampered stored blob.
    project = create_project(client, admin_login)
    other_project = create_project(client, admin_login, code="NET-OTHER")
    content = _ledger_bytes([{"资产编号": "A-1", "设备型号": "SN5610", "设备角色": "Switch"}])
    uploaded = _upload(client, admin_login, project["id"], content)
    assert uploaded.status_code == 201, uploaded.text
    file_id = uploaded.json()["file"]["id"]
    wrong_kind = client.post(
        f"{API}/projects/{project['id']}/files",
        files={"file": ("generic.xlsx", content, XLSX_MIME)},
        data={"kind": "attachment"},
        headers=csrf_headers(admin_login),
    )
    assert wrong_kind.status_code == 201, wrong_kind.text
    with SessionLocal() as db:
        stored = db.get(StoredFile, file_id)
        assert stored is not None
        path = Path(stored.storage_path)
    path.write_bytes(content + b"altered")

    # When: each unsafe selection or altered file is requested.
    cross_project = _file_prefill(client, other_project["id"], file_id)
    wrong_type = _file_prefill(client, project["id"], wrong_kind.json()["id"])
    missing = _file_prefill(client, project["id"], "missing-file")
    altered = _file_prefill(client, project["id"], file_id)

    # Then: generic errors expose neither asset data nor storage paths.
    for response in (cross_project, wrong_type, missing):
        _assert_safe_error(response, 404)
        assert "SN5610" not in response.text and "A-1" not in response.text
    _assert_safe_error(altered, 409)
    assert "altered" not in altered.text


def test_registry_placement_filter_is_project_scoped_and_does_not_leak_assets(client, admin_login):
    # Given: two project versions and assets sourced from each version.
    project = create_project(client, admin_login)
    other_project = create_project(client, admin_login, code="NET-OTHER")
    actor_id = admin_login["user"]["id"]
    first = _make_version(project["id"], actor_id, name="First layout")
    second = _make_version(project["id"], actor_id, name="Second layout")
    unrelated = _make_version(other_project["id"], actor_id, name="Secret layout")
    _add_asset(project["id"], "V1", source_placement_version_id=first["version_id"])
    _add_asset(project["id"], "V2", source_placement_version_id=second["version_id"])
    _add_asset(other_project["id"], "SECRET", model="SECRET-MODEL", source_placement_version_id=unrelated["version_id"])

    # When: the optional source filter is valid, absent, unknown, and cross-project.
    filtered = _registry(client, project["id"], source_placement_version_id=first["version_id"])
    unfiltered = _registry(client, project["id"])
    unknown = _registry(client, project["id"], source_placement_version_id="missing-version")
    cross_project = _registry(client, project["id"], source_placement_version_id=unrelated["version_id"])

    # Then: only the requested project/version facts are returned and failures are generic 404s.
    assert filtered.status_code == unfiltered.status_code == 200
    assert [device["name"] for device in filtered.json()["document"]["devices"]] == ["V1"]
    assert filtered.json()["source"]["source_placement_version_id"] == first["version_id"]
    assert {device["name"] for device in unfiltered.json()["document"]["devices"]} == {"V1", "V2"}
    for response in (unknown, cross_project):
        _assert_safe_error(response, 404)
        assert "SECRET-MODEL" not in response.text and "V1" not in response.text


def test_connection_asset_roles_and_authentication(client, admin_login):
    # Given: default non-admin roles have no Part 3 delivery access; delivery is granted explicitly.
    project = create_project(client, admin_login)
    _add_asset(project["id"], "A-1")
    created_ids = {}
    for username, roles in [("asset-reader", ["asset"]), ("audit-reader", ["auditor"]), ("planner-user", ["planner"])]:
        created_ids[username] = _create_user(client, admin_login, username, roles)
    content = _ledger_bytes([])

    # When: each user accesses the prefill read and upload surfaces before any grant.
    outcomes = {}
    for username in ("asset-reader", "audit-reader", "planner-user"):
        with TestClient(app) as actor:
            login_response = actor.post(f"{API}/auth/login", json={"username": username, "password": "asset-password"})
            assert login_response.status_code == 200, login_response.text
            login = login_response.json()
            read = _registry(actor, project["id"])
            upload = _upload(actor, login, project["id"], content)
            outcomes[username] = (read.status_code, upload.status_code)

    # Then: all non-admin roles are denied before grant.
    assert outcomes == {"asset-reader": (403, 403), "audit-reader": (403, 403), "planner-user": (403, 403)}

    # When: admin grants delivery:access to the asset-reader user only, then rechecks.
    grant = client.post(
        "/api/v1/permissions/grants",
        json={"subject_type": "user", "subject_id": created_ids["asset-reader"], "permission": "delivery:access"},
        headers=csrf_headers(admin_login),
    )
    assert grant.status_code == 201, grant.text
    with TestClient(app) as actor:
        login = actor.post(f"{API}/auth/login", json={"username": "asset-reader", "password": "asset-password"}).json()
        assert _registry(actor, project["id"]).status_code == 200
        assert _upload(actor, login, project["id"], content).status_code == 201
    client.cookies.clear()
    anonymous = _registry(client, project["id"])
    assert anonymous.status_code == 401


def test_asset_source_ref_stays_within_contract_and_overlong_document_number_is_warned(client, admin_login):
    # Given: a maximum-length registered asset number and an overlong document number.
    project = create_project(client, admin_login)
    asset_no = "A" * 100
    registered = _add_asset(project["id"], asset_no)
    content = _ledger_bytes([{"资产编号": "B" * 101, "设备型号": "SN5610", "设备角色": "Switch"}])

    # When: registry and document previews are generated.
    registry = _registry(client, project["id"])
    uploaded = _upload(client, admin_login, project["id"], content)

    # Then: valid references remain <=200 characters and invalid identity is never truncated into a fake asset.
    device = registry.json()["document"]["devices"][0]
    assert device["source_ref"] == f"asset-registry:{registered['id']}:{asset_no}"
    assert len(device["source_ref"]) <= 200 and len(device["id"]) <= 100
    assert uploaded.status_code == 201, uploaded.text
    prefill = uploaded.json()["prefill"]
    assert prefill["document"]["devices"] == []
    assert prefill["document"]["ports"] == []
    assert [warning["code"] for warning in prefill["warnings"]] == ["invalid_asset_no"]


def test_existing_placement_prefill_marks_its_source_kind(client, admin_login):
    # Given: a normal empty placement version.
    project = create_project(client, admin_login)
    version = _make_version(project["id"], admin_login["user"]["id"], name="Placement compatibility")

    # When: the original placement prefill API is called.
    response = client.get(
        f"{API}/projects/{project['id']}/connection-prefill",
        params={"reference_placement_id": version["version_id"]},
    )

    # Then: all original source fields remain and only the additive discriminator is introduced.
    assert response.status_code == 200, response.text
    source = response.json()["source"]
    assert source["source_kind"] == "placement"
    assert source["placement_version_id"] == version["version_id"]
    assert source["placement_plan_id"] == version["plan_id"]
    assert source["layout_schema"] == "nf.placement/v1"
    assert response.json()["quality"]["racks_read"] == 0
