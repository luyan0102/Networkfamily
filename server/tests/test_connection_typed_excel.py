from __future__ import annotations

from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook

from app.services.connection_contract import (
    ConnectionDocument, DocumentValidationError, ImplementationDocument, JsonMap, ValidationIssue,
)
from app.services.connection_excel import build_workbook, parse_workbook
from app.services.connection_excel_rows import LINK_HEADERS
from tests.conftest import csrf_headers, create_project

API = "/api/v1"
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
TABS = {"switch_interconnect": "Switch Interconnect", "server_access": "Server Access"}
FIVE_SHEETS = ["Instructions", "Devices", "Ports", "Switch Interconnect", "Server Access"]
EXPECTED_HEADERS = (
    "id", "name", "kind", "a_device_id", "a_port_id", "a_lane",
    "b_device_id", "b_port_id", "b_lane", "media", "notes", "source",
)


def document() -> ConnectionDocument:
    return ConnectionDocument.model_validate({
        "devices": [
            {"id": "switch-a", "kind": "switch", "name": "Leaf A", "model": "SN5610", "site_added": False},
            {"id": "switch-b", "kind": "switch", "name": "Leaf B", "rack_code": "A02", "source_ref": "planned"},
            {"id": "server-a", "kind": "server", "name": "Server A", "notes": "shared once", "site_added": True},
        ],
        "ports": [
            {"id": "a-1", "device_id": "switch-a", "name": "Eth1/1", "role": "switch_port", "breakout_lanes": 4},
            {"id": "b-1", "device_id": "switch-b", "name": "Eth1/1", "role": "switch_port", "breakout_lanes": 4},
            {"id": "b-2", "device_id": "switch-b", "name": "Eth1/2", "role": "switch_port", "breakout_lanes": 4},
            {"id": "nic-1", "device_id": "server-a", "name": "NIC1", "role": "nic_port", "nic_id": "nic-main", "breakout_lanes": 4},
        ],
        "links": [
            {"id": "fabric-1", "name": "Fabric 1", "kind": "switch_interconnect", "a": {"device_id": "switch-a", "port_id": "a-1", "lane": 1}, "b": {"device_id": "switch-b", "port_id": "b-1", "lane": 1}, "media": "MPO-12"},
            {"id": "access-1", "name": "Access 1", "kind": "server_access", "a": {"device_id": "server-a", "port_id": "nic-1", "lane": 2}, "b": {"device_id": "switch-b", "port_id": "b-2", "lane": 2}, "notes": "keep nested IDs"},
        ],
    })


def opened(content: bytes) -> Workbook:
    return load_workbook(BytesIO(content), data_only=False)


def saved(workbook: Workbook) -> bytes:
    output = BytesIO()
    workbook.save(output)
    workbook.close()
    return output.getvalue()


def issues(content: bytes) -> list[ValidationIssue]:
    with pytest.raises(DocumentValidationError) as caught:
        parse_workbook(content)
    return caught.value.issues


def revision(client: TestClient, login: JsonMap) -> JsonMap:
    project = create_project(client, login)
    plan = client.post(f"{API}/projects/{project['id']}/connection-plans", json={"name": "Fabric"}, headers=csrf_headers(login)).json()
    created = client.post(f"{API}/connection-plans/{plan['id']}/revisions", json={"document": document().model_dump(mode="json")}, headers=csrf_headers(login))
    assert created.status_code == 201, created.text
    return created.json()


def test_legacy_default_is_unchanged() -> None:
    # Given the existing canonical document and legacy public signature.
    original = document()
    # When legacy is requested explicitly instead of by the default.
    legacy = build_workbook(original)
    explicit = build_workbook(original, format="legacy")
    # Then output and parsing remain the old single-Connections behavior.
    assert legacy == explicit
    assert LINK_HEADERS == EXPECTED_HEADERS
    book = opened(legacy)
    assert book.sheetnames == ["Instructions", "Devices", "Ports", "Connections"]
    assert parse_workbook(legacy).document == original


def test_typed_workbook_splits_only_links_and_shares_devices_and_ports() -> None:
    # Given two link kinds whose devices and ports overlap.
    original = document()
    # When a typed workbook is built.
    book = opened(build_workbook(original, format="typed"))
    # Then both typed tabs exist and shared collections are neither split nor duplicated.
    assert book.sheetnames == FIVE_SHEETS
    assert [cell.value for cell in book[TABS["switch_interconnect"]][1]] == list(EXPECTED_HEADERS)
    assert book[TABS["switch_interconnect"]]["A2"].value == "fabric-1"
    assert book[TABS["switch_interconnect"]].max_row == 2
    assert book[TABS["server_access"]]["A2"].value == "access-1"
    assert book[TABS["server_access"]].max_row == 2
    assert [row[0].value for row in book["Devices"].iter_rows(min_row=2)] == ["switch-a", "switch-b", "server-a"]
    assert [row[0].value for row in book["Ports"].iter_rows(min_row=2)] == ["a-1", "b-1", "b-2", "nic-1"]


def test_typed_workbook_allows_empty_tabs_and_adds_source_metadata() -> None:
    # Given a document containing only switch links and source metadata.
    original = ConnectionDocument(devices=document().devices, ports=document().ports, links=[document().links[0]])
    # When typed output includes Instructions metadata.
    book = opened(build_workbook(original, format="typed", metadata_lines=["source_version=7"]))
    # Then the other tab is still present and the reduced document round-trips.
    assert book[TABS["server_access"]].max_row == 1
    assert book["Instructions"]["A4"].value == "source_version=7"
    assert parse_workbook(saved(book)).document == original


@pytest.mark.parametrize("kind,title", list(TABS.items()))
def test_active_kind_selects_opening_tab_without_deleting_the_other(kind: str, title: str) -> None:
    # Given both supported active-kind selections.
    # When typed output chooses an opening tab.
    book = opened(build_workbook(document(), format="typed", active_kind=kind))
    # Then only workbook activation changes.
    assert book.active.title == title
    assert book.sheetnames == FIVE_SHEETS


def test_typed_round_trip_preserves_canonical_ids_nested_endpoints_and_numbers() -> None:
    # Given canonical devices, ports, optional fields and 1-based numeric lanes.
    original = document().model_dump(mode="json")
    # When the typed bytes are parsed as a document.
    parsed = parse_workbook(build_workbook(document(), format="typed"))
    # Then no endpoint flattening, ID merging or number coercion changes the document.
    assert parsed.document.model_dump(mode="json") == original
    assert parsed.reference is None and parsed.implementation is None


def test_typed_reference_and_implementation_keep_legacy_schemas() -> None:
    # Given optional legacy-compatible sections.
    original = document()
    reference = ConnectionDocument(devices=[], ports=[], links=list(original.links))
    implementation = ImplementationDocument.model_validate({"links": {"fabric-1": {"install_status": "installed"}, "access-1": {"install_status": "pending"}}})
    # When typed output contains both optional sections.
    book = opened(build_workbook(original, reference, implementation, format="typed", active_kind="server_access"))
    # Then their headers, content and parsed models retain the old semantics.
    assert book.sheetnames == FIVE_SHEETS + ["Reference", "Implementation"]
    assert [cell.value for cell in book["Reference"][1]] == list(EXPECTED_HEADERS)
    parsed = parse_workbook(saved(book))
    assert (parsed.document, parsed.reference, parsed.implementation) == (original, reference, implementation)


def test_typed_rejects_cross_kind_row_at_actual_excel_location() -> None:
    # Given the wrong kind value in the switch tab.
    book = opened(build_workbook(document(), format="typed"))
    book[TABS["switch_interconnect"]]["C2"] = "server_access"
    # When parsing the inconsistent typed workbook.
    found = issues(saved(book))
    # Then the issue names the typed sheet, cell and actual row.
    assert any((item.code, item.path, item.sheet, item.row) == ("kind_mismatch", "Switch Interconnect!C2", "Switch Interconnect", 2) for item in found)


@pytest.mark.parametrize("missing", ["Devices", "Ports", "Server Access"])
def test_typed_presence_requires_shared_tables_and_both_typed_tabs(missing: str) -> None:
    # Given a typed workbook with one required table removed.
    book = opened(build_workbook(document(), format="typed"))
    del book[missing]
    # When parsing without falling back to legacy Connections.
    found = issues(saved(book))
    # Then every absent required sheet is located precisely.
    assert any((item.code, item.sheet) == ("missing_sheet", missing) for item in found)


def test_typed_rejects_even_an_empty_legacy_connections_tab() -> None:
    # Given typed tabs coexisting with an empty legacy tab.
    book = opened(build_workbook(document(), format="typed"))
    book.create_sheet("Connections")
    # When parsing the mixed-format workbook.
    found = issues(saved(book))
    # Then neither legacy fallback nor merging is allowed.
    assert any(item.code == "mixed_format" and item.sheet == "Connections" for item in found)


def test_cross_tab_duplicate_link_id_reports_the_second_typed_row() -> None:
    # Given the fabric ID duplicated after the access row on the other typed tab.
    book = opened(build_workbook(document(), format="typed"))
    values = [cell.value for cell in book[TABS["switch_interconnect"]][2]]
    book[TABS["server_access"]].append(values)
    book[TABS["server_access"]]["C3"] = "server_access"
    # When validating the merged document.
    found = issues(saved(book))
    # Then the duplicate is reported at the second tab's real row rather than a merged row.
    assert any(item.code == "duplicate" and item.sheet == "Server Access" and item.row == 3 for item in found)


def test_typed_formula_rejection_keeps_typed_location() -> None:
    # Given a formula in the access tab.
    book = opened(build_workbook(document(), format="typed"))
    book[TABS["server_access"]]["K2"] = "=1+1"
    # When parsing user-provided cells.
    found = issues(saved(book))
    # Then the normal formula guard identifies the typed cell.
    assert any((item.code, item.path, item.sheet, item.row) == ("formula", "Server Access!K2", "Server Access", 2) for item in found)


def test_typed_model_validator_error_keeps_original_tab_and_row() -> None:
    # Given a lane rejected by the nested endpoint model on the second link row.
    book = opened(build_workbook(document(), format="typed"))
    book[TABS["server_access"]]["F2"] = 0
    # When Pydantic validates the merged links.
    found = issues(saved(book))
    # Then its logical path is supplemented with the real typed tab and Excel row.
    assert any(item.path == "links.1.a.lane" and item.sheet == "Server Access" and item.row == 2 for item in found)


def test_typed_template_route_emits_both_empty_tabs(client: TestClient, admin_login: JsonMap) -> None:
    # Given an authenticated template request.
    # When the typed format is selected.
    response = client.get(f"{API}/connection-plans/template.xlsx", params={"format": "typed"})
    # Then the real API route returns the five-sheet canonical template.
    assert response.status_code == 200, response.text
    assert opened(response.content).sheetnames == FIVE_SHEETS


def test_typed_export_route_selects_active_kind(client: TestClient, admin_login: JsonMap) -> None:
    # Given a persisted canonical revision.
    created = revision(client, admin_login)
    # When typed revision export selects server access.
    response = client.get(f"{API}/connection-revisions/{created['id']}/export.xlsx", params={"format": "typed", "active_kind": "server_access"})
    # Then exported bytes open on that tab but retain both kinds.
    assert response.status_code == 200, response.text
    book = opened(response.content)
    assert book.active.title == "Server Access" and book.sheetnames == FIVE_SHEETS


@pytest.mark.parametrize("params", [{"format": "invalid"}, {"format": "legacy", "active_kind": "server_access"}, {"format": "typed", "active_kind": "invalid"}])
def test_export_rejects_invalid_format_and_active_kind_combinations(client: TestClient, admin_login: JsonMap, params: JsonMap) -> None:
    # Given unsupported export query values or combinations.
    created = revision(client, admin_login)
    # When the real FastAPI boundary handles the request.
    response = client.get(f"{API}/connection-revisions/{created['id']}/export.xlsx", params=params)
    # Then it rejects the request instead of silently exporting another format.
    assert response.status_code == 422


def test_template_rejects_invalid_format(client: TestClient, admin_login: JsonMap) -> None:
    # Given an unsupported template format.
    # When the real route validates it.
    response = client.get(f"{API}/connection-plans/template.xlsx", params={"format": "csv"})
    # Then the query boundary returns 422.
    assert response.status_code == 422


def test_invalid_typed_apply_never_writes_document_or_increments_lock(client: TestClient, admin_login: JsonMap) -> None:
    # Given a draft revision and a typed import with a kind mismatch.
    created = revision(client, admin_login)
    before = client.get(f"{API}/connection-revisions/{created['id']}").json()
    book = opened(build_workbook(document(), format="typed"))
    book[TABS["switch_interconnect"]]["C2"] = "server_access"
    # When the invalid typed workbook is applied with the current lock.
    response = client.post(f"{API}/connection-revisions/{created['id']}/import.xlsx", files={"file": ("typed.xlsx", saved(book), XLSX_MIME)}, data={"expected_lock_version": "0"}, headers=csrf_headers(admin_login))
    # Then validation aborts the write and neither document nor lock changes.
    assert response.status_code == 422, response.text
    after = client.get(f"{API}/connection-revisions/{created['id']}").json()
    assert after["document"] == before["document"]
    assert after["lock_version"] == before["lock_version"] == 0
