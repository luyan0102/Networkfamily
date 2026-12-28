from __future__ import annotations

from contextlib import closing
from io import BytesIO
from zipfile import is_zipfile

import pytest
from fastapi.testclient import TestClient
from httpx import Response
from openpyxl import load_workbook

from app.services.connection_contract import JsonMap
from app.services.connection_excel import XLSX_MIME, parse_workbook
from app.services.connection_excel_rows import DEVICE_HEADERS
from tests.conftest import create_project
from tests.test_connection_prefill import (
    API,
    _create_placement,
    _db_snapshot,
    _layout,
    _prefill,
)

EXPECTED_SHEETS = ["Instructions", "Devices", "Ports", "Switch Interconnect", "Server Access"]
SOURCE_METADATA_KEYS = (
    "placement_plan_id",
    "placement_plan_name",
    "placement_version_id",
    "version_no",
    "status",
    "lock_version",
    "layout_schema",
)


@pytest.fixture()
def placement_source(
    client: TestClient, admin_login: JsonMap
) -> tuple[JsonMap, JsonMap, JsonMap]:
    project = create_project(client, admin_login)
    layout = _layout({
        "rack_uid": "uid-a01",
        "rack_code": "A01",
        "rack_type": "network",
        "components": [
            {"role": "Leaf", "model": "SN5610", "qty": 2},
            {"role": "Server", "model": "HPS Node", "qty": 1},
        ],
    })
    plan, version = _create_placement(client, admin_login, project["id"], layout)
    return project, plan, version


def _xlsx(client: TestClient, project_id: str, params: JsonMap) -> Response:
    return client.get(
        f"{API}/projects/{project_id}/connection-prefill.xlsx", params=params
    )


def test_xlsx_matches_json_source_and_document_without_writes(
    client: TestClient,
    admin_login: JsonMap,
    placement_source: tuple[JsonMap, JsonMap, JsonMap],
) -> None:
    # Given: a real API-created placement source and its canonical JSON preview.
    project, plan, version = placement_source
    before = _db_snapshot()
    json_response = _prefill(client, project["id"], version["id"])
    assert json_response.status_code == 200, json_response.text
    expected = json_response.json()

    # When: the same source is downloaded as a typed workbook.
    response = _xlsx(client, project["id"], {
        "reference_placement_id": version["id"],
        "active_kind": "switch_interconnect",
    })

    # Then: the response is a valid XLSX whose device and source facts match JSON exactly.
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == XLSX_MIME
    assert "attachment" in response.headers["content-disposition"]
    assert response.headers["content-disposition"].endswith('.xlsx"')
    assert is_zipfile(BytesIO(response.content))
    with closing(load_workbook(BytesIO(response.content), data_only=False)) as book:
        assert book.sheetnames == EXPECTED_SHEETS
        assert book.active.title == "Switch Interconnect"
        assert [cell.value for cell in book["Devices"][1]] == list(DEVICE_HEADERS)
        actual_devices = list(book["Devices"].iter_rows(min_row=2, values_only=True))
        expected_devices = [
            tuple(device.get(field) for field in DEVICE_HEADERS)
            for device in expected["document"]["devices"]
        ]
        assert actual_devices == expected_devices
        assert book["Ports"].max_row == 1
        assert book["Switch Interconnect"].max_row == 1
        assert book["Server Access"].max_row == 1
        instructions = [
            row[0]
            for row in book["Instructions"].iter_rows(
                min_row=4, max_col=1, values_only=True
            )
        ]
        for key in SOURCE_METADATA_KEYS:
            assert f"{key}={expected['source'][key]}" in instructions
        assert all(not str(line).startswith("project_id=") for line in instructions)
    assert expected["source"]["placement_plan_id"] == plan["id"]
    assert (
        parse_workbook(response.content).document.model_dump(mode="json")
        == expected["document"]
    )
    assert expected["document"]["ports"] == []
    assert expected["document"]["links"] == []
    assert _db_snapshot() == before


def test_xlsx_selects_server_access_tab(
    client: TestClient,
    admin_login: JsonMap,
    placement_source: tuple[JsonMap, JsonMap, JsonMap],
) -> None:
    # Given: a real source with both typed sheets present in the export.
    project, _, version = placement_source

    # When: server access is the selected connection kind.
    response = _xlsx(client, project["id"], {
        "reference_placement_id": version["id"],
        "active_kind": "server_access",
    })

    # Then: Excel opens on Server Access without dropping any required tabs.
    assert response.status_code == 200, response.text
    with closing(load_workbook(BytesIO(response.content))) as book:
        assert book.active.title == "Server Access"
        assert book.sheetnames == EXPECTED_SHEETS
        assert book["Server Access"].max_row == 1
        assert book["Switch Interconnect"].max_row == 1


def test_xlsx_active_kind_is_optional(
    client: TestClient,
    admin_login: JsonMap,
    placement_source: tuple[JsonMap, JsonMap, JsonMap],
) -> None:
    # Given: no active-kind query selection.
    project, _, version = placement_source

    # When: only the required placement source is supplied.
    response = _xlsx(client, project["id"], {"reference_placement_id": version["id"]})

    # Then: the builder's default opening sheet is used.
    assert response.status_code == 200, response.text
    with closing(load_workbook(BytesIO(response.content))) as book:
        assert book.active.title == "Instructions"
        assert book.sheetnames == EXPECTED_SHEETS


@pytest.mark.parametrize(
    "case,expected_status",
    [("required", 422), ("schema", 422), ("unknown", 404), ("cross_project", 404)],
)
def test_xlsx_error_contract_matches_json(
    client: TestClient,
    admin_login: JsonMap,
    placement_source: tuple[JsonMap, JsonMap, JsonMap],
    case: str,
    expected_status: int,
) -> None:
    # Given: real required, schema, unknown and cross-project error sources.
    project, _, version = placement_source
    _, wrong_schema = _create_placement(
        client,
        admin_login,
        project["id"],
        {"schema": "nf.placement/v2", "racks": []},
        name="Wrong schema",
    )
    other_project = create_project(
        client, admin_login, code="NET-002", name="Other campus"
    )
    _, other_version = _create_placement(
        client,
        admin_login,
        other_project["id"],
        _layout({
            "rack_uid": "secret-rack",
            "components": [{"role": "Leaf", "model": "SECRET-MODEL", "qty": 1}],
        }),
        name="Secret plan",
    )
    references = {
        "required": None,
        "schema": wrong_schema["id"],
        "unknown": "does-not-exist",
        "cross_project": other_version["id"],
    }
    placement_id = references[case]
    params: JsonMap = {} if placement_id is None else {"reference_placement_id": placement_id}

    # When: JSON and XLSX encounter the same source error.
    json_response = client.get(
        f"{API}/projects/{project['id']}/connection-prefill", params=params
    )
    response = _xlsx(client, project["id"], params)

    # Then: status and detail are identical, including generic scoped-source 404s.
    assert json_response.status_code == response.status_code == expected_status
    assert response.json() == json_response.json()
    assert "SECRET-MODEL" not in response.text and "secret-rack" not in response.text


def test_xlsx_unauthenticated_contract_matches_json(
    client: TestClient,
    admin_login: JsonMap,
    placement_source: tuple[JsonMap, JsonMap, JsonMap],
) -> None:
    # Given: a valid source but no authenticated session.
    project, _, version = placement_source
    client.cookies.clear()

    # When: either prefill representation is requested anonymously.
    json_response = _prefill(client, project["id"], version["id"])
    response = _xlsx(client, project["id"], {"reference_placement_id": version["id"]})

    # Then: both endpoints fail authentication identically.
    assert json_response.status_code == response.status_code == 401
    assert response.json() == json_response.json()
