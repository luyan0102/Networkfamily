from __future__ import annotations

import hashlib
import json

import pytest

import app.services.connection_asset_source as asset_source
from app.database import SessionLocal
from app.models import Asset, StoredFile
from app.services.asset_service import CellValue
from app.services.connection_contract import JsonValue
from app.services.connection_rules import validate_document
from tests.conftest import create_project
from tests.test_connection_asset_prefill import (
    _add_asset,
    _ledger_bytes,
    _file_prefill,
    _registry,
    _upload,
)


def _raw_many_descriptors(asset_no: str) -> dict[str, JsonValue]:
    return {"ports": [
        {"name": f"{asset_no}-{index}", "role": "switch_port"}
        for index in range(2)
    ]}


def _unit_asset(asset_no: str) -> Asset:
    return Asset(
        id=hashlib.sha1(asset_no.encode("utf-8")).hexdigest()[:32],
        project_id="unit-project", asset_no=asset_no, model="SN5610", model_key=asset_no,
        asset_seq=1, role="Switch", rack_code="A01",
        ports_json=_raw_many_descriptors(asset_no), source_key=f"unit:{asset_no}",
    )


def _cap_warning(path: str) -> dict[str, str]:
    return {
        "code": "ports_limit_exceeded",
        "path": path,
        "message": "Document port limit 2 reached; skipped 2 port descriptors",
    }


def test_border_role_codes_are_switches_but_firewall_stays_excluded(client, admin_login):
    # Given: uppercase/lowercase BORDER roles and a separate firewall asset.
    project = create_project(client, admin_login)
    _add_asset(project["id"], "BORDER-UPPER", role="BORDER")
    _add_asset(project["id"], "BORDER-LOWER", role="border")
    _add_asset(project["id"], "FIREWALL", role="Firewall")

    # When: registry role mapping is requested.
    response = _registry(client, project["id"])

    # Then: both BORDER spellings are switches while Firewall remains an exclusion warning.
    assert response.status_code == 200, response.text
    body = response.json()
    assert [device["name"] for device in body["document"]["devices"]] == ["BORDER-LOWER", "BORDER-UPPER"]
    assert all(device["kind"] == "switch" for device in body["document"]["devices"])
    assert body["quality"]["components_read"] == 3
    assert body["quality"]["devices"] == 2
    assert body["quality"]["switches"] == 2
    assert body["quality"]["servers"] == 0
    assert body["quality"]["warnings"] == 1
    assert [(item["code"], item["path"]) for item in body["warnings"]] == [("excluded_asset", "assets[2]")]


@pytest.mark.parametrize(
    "asset_no,role,descriptors",
    [
        ("SW-NIC", "Switch", [{"name": "p0", "role": "nic_port"}]),
        ("SERVER-SWITCH", "Server", [{"name": "p0", "role": "switch_port"}]),
        ("SW-HIDDEN-NIC", "Switch", [{"name": "p0", "role": "switch_port", "nic_id": "hidden"}]),
        ("DISAGREE", "Switch", [{"name": "p0", "role": "switch_port", "type": "nic_port"}]),
        ("CLEAN-THEN-BAD", "Server", [
            {"name": "good", "role": "nic_port", "nic_id": "nic-0"},
            {"name": "bad", "role": "switch_port"},
        ]),
    ],
)
def test_invalid_device_port_sets_are_fully_discarded_with_source_warning(
    client, admin_login, asset_no: str, role: str, descriptors: list[dict[str, CellValue]]
):
    # Given: one real device whose complete descriptor list contains a kind/role/NIC violation.
    project = create_project(client, admin_login)
    _add_asset(
        project["id"], asset_no, role=role,
        model="Node" if role == "Server" else "SN5610",
        ports_json={"ports": descriptors},
    )

    # When: the registry prefill sanitizes that one asset's ports.
    response = _registry(client, project["id"])

    # Then: the device remains counted but its entire port set and only one precise warning remain.
    assert response.status_code == 200, response.text
    body = response.json()
    assert [device["name"] for device in body["document"]["devices"]] == [asset_no]
    assert all(device["id"] for device in body["document"]["devices"])
    assert body["document"]["ports"] == []
    assert body["document"]["links"] == []
    assert body["quality"]["components_read"] == 1
    assert body["quality"]["devices"] == 1
    assert body["quality"]["warnings"] == 1
    assert body["warnings"] == [{
        "code": "unsupported_ports",
        "path": "assets[0].ports_json",
        "message": "Only explicit named switch_port/nic_port descriptors are supported",
    }]


def test_document_port_cap_unit_preserves_devices_and_warns_at_first_skipped_descriptor(monkeypatch):
    # Given: two in-memory switch assets with two valid descriptors each and a reduced cap of two.
    monkeypatch.setattr(asset_source, "CONNECTION_PORTS_MAX", 2)
    assets = [_unit_asset("CAP-A"), _unit_asset("CAP-B")]

    # When: the shared builder creates one canonical prefill without any database writes.
    prefill = asset_source.build_registry_prefill("unit-project", assets)

    # Then: only the first actual descriptor survives, both devices stay counted, and the warning is exact.
    assert [port.name for port in prefill.document.ports] == ["CAP-A-0", "CAP-A-1"]
    assert len(prefill.document.ports) == 2
    assert prefill.quality.components_read == 2
    assert prefill.quality.devices == 2
    assert prefill.quality.switches == 2
    assert prefill.quality.servers == 0
    assert prefill.quality.warnings == 1
    assert [warning.model_dump(mode="json") for warning in prefill.warnings] == [
        _cap_warning("assets[1].ports_json[0]")
    ]
    validate_document(prefill.document)


def test_scaled_port_cap_keeps_registry_upload_and_immutable_preview_successful(client, admin_login, monkeypatch):
    # Given: the same two registered/document assets with raw multi-descriptor data and a reduced cap.
    monkeypatch.setattr(asset_source, "CONNECTION_PORTS_MAX", 2)
    project = create_project(client, admin_login)
    rows: list[dict[str, CellValue]] = []
    for asset_no in ("CAP-A", "CAP-B"):
        descriptors = _raw_many_descriptors(asset_no)
        _add_asset(project["id"], asset_no, role="Switch", ports_json=descriptors)
        rows.append({
            "资产编号": asset_no, "设备型号": "SN5610", "设备角色": "Switch",
            "ports_json": json.dumps(descriptors),
        })
    content = _ledger_bytes(rows)

    # When: registry, upload, and the persisted file preview all sanitize beyond the reduced cap.
    registry = _registry(client, project["id"])
    uploaded = _upload(client, admin_login, project["id"], content)
    assert uploaded.status_code == 201, uploaded.text
    preview = _file_prefill(client, project["id"], uploaded.json()["file"]["id"])

    # Then: no path/500 leaks occur, valid descriptors survive, warnings locate each source, and identities converge.
    assert registry.status_code == preview.status_code == 200
    registry_body = registry.json()
    upload_body = uploaded.json()
    preview_body = preview.json()
    assert upload_body["file"]["sha256"] == hashlib.sha256(content).hexdigest()
    assert upload_body["prefill"] == preview_body
    for body in (registry_body, upload_body["prefill"], preview_body):
        assert [port["name"] for port in body["document"]["ports"]] == ["CAP-A-0", "CAP-A-1"]
        assert body["quality"]["components_read"] == 2
        assert body["quality"]["devices"] == 2
        assert body["quality"]["switches"] == 2
        assert body["quality"]["servers"] == 0
        assert body["quality"]["warnings"] == 1
        assert "storage_path" not in json.dumps(body)
    assert registry_body["warnings"] == [_cap_warning("assets[1].ports_json[0]")]
    assert preview_body["warnings"] == [_cap_warning("rows[3].ports_json[0]")]
    identity = lambda body: [
        (device["id"], device["name"], device["kind"])
        for device in body["document"]["devices"]
    ]
    assert identity(registry_body) == identity(preview_body)
    assert registry_body["document"]["ports"] == preview_body["document"]["ports"]
    with SessionLocal() as db:
        assert db.query(StoredFile).count() == 1
        assert db.query(Asset).count() == 2
