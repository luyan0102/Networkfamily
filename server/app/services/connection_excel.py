from __future__ import annotations

from dataclasses import dataclass
from io import BytesIO
from typing import Final, Sequence

from openpyxl import load_workbook
from pydantic import ValidationError

from app.services.connection_contract import (
    ConnectionDocument,
    DocumentValidationError,
    ImplementationDocument,
    JsonMap,
    ValidationIssue,
)
from app.services.connection_excel_rows import (
    DEVICE_HEADERS,
    IMPLEMENTATION_HEADERS,
    LINK_HEADERS,
    PORT_HEADERS,
    LocatedRow,
    append_table,
    new_workbook,
    read_rows,
    validation_issues,
)
from app.services.connection_rules import validate_document, validate_implementation
from app.services.connection_typed_excel import (
    ConnectionKind,
    TYPED_SHEET_KIND as TYPED_SHEET_KIND,
    WorkbookFormat,
    append_typed_tables,
    has_typed_sheets,
    locate_typed_issues,
    read_typed_document_parts,
    validate_workbook_options,
)

XLSX_MIME: Final = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
SHEET_COLLECTIONS: Final = {"devices": "Devices", "ports": "Ports", "links": "Connections"}


@dataclass(frozen=True)  # noqa: SLOTS_OK - the server supports Python 3.9.
class ParsedConnectionWorkbook:
    document: ConnectionDocument
    implementation: ImplementationDocument | None
    reference: ConnectionDocument | None


def _link_rows(links: list[JsonMap]) -> list[JsonMap]:
    rows: list[JsonMap] = []
    for link in links:
        a = link["a"]
        b = link["b"]
        rows.append({
            "id": link["id"], "name": link["name"], "kind": link["kind"],
            "a_device_id": a["device_id"], "a_port_id": a["port_id"], "a_lane": a["lane"],
            "b_device_id": b["device_id"], "b_port_id": b["port_id"], "b_lane": b["lane"],
            "media": link["media"], "notes": link["notes"], "source": link["source"],
        })
    return rows


def _link_payload(row: JsonMap) -> JsonMap:
    return {
        "id": row.get("id"), "name": row.get("name"), "kind": row.get("kind"),
        "a": {"device_id": row.get("a_device_id"), "port_id": row.get("a_port_id"), "lane": row.get("a_lane")},
        "b": {"device_id": row.get("b_device_id"), "port_id": row.get("b_port_id"), "lane": row.get("b_lane")},
        "media": row.get("media"), "notes": row.get("notes"), "source": row.get("source"),
    }


def _implementation_rows(implementation: ImplementationDocument) -> list[JsonMap]:
    rows: list[JsonMap] = []
    for link_id, fields in implementation.model_dump(mode="json")["links"].items():
        rows.append({"link_id": link_id, **fields})
    return rows


# Legacy positional arguments stay compatible; typed options are the explicit keyword-only integration contract.
def build_workbook(
    document: ConnectionDocument,
    reference: ConnectionDocument | None = None,
    implementation: ImplementationDocument | None = None,
    *,
    format: WorkbookFormat = "legacy",
    active_kind: ConnectionKind | None = None,
    metadata_lines: Sequence[str] | None = None,
) -> bytes:
    validate_workbook_options(format, active_kind)
    workbook = new_workbook()
    guide = workbook.active
    guide.title = "Instructions"
    guide.append(["NetworkFamily user-editable connection plan"])
    guide.append(["Keep stable user IDs; Connections uses nested device/port endpoint IDs and optional 1-based breakout lanes."])
    guide.append(["Do not use formulas. Devices, Ports and Connections are applied atomically."])
    for line in metadata_lines or ():
        guide.append([line])
    dumped = document.model_dump(mode="json")
    append_table(workbook, "Devices", DEVICE_HEADERS, dumped["devices"])
    append_table(workbook, "Ports", PORT_HEADERS, dumped["ports"])
    links = _link_rows(dumped["links"])
    if format == "typed":  # noqa: IF_VARIANT_OK - the server supports Python 3.9 without match statements.
        append_typed_tables(workbook, links, active_kind)
    else:
        append_table(workbook, "Connections", LINK_HEADERS, links)
    if reference is not None:
        append_table(workbook, "Reference", LINK_HEADERS, _link_rows(reference.model_dump(mode="json")["links"]))
    if implementation is not None:
        append_table(workbook, "Implementation", IMPLEMENTATION_HEADERS, _implementation_rows(implementation))
    output = BytesIO()
    workbook.save(output)
    workbook.close()
    return output.getvalue()


def build_template_workbook(*, format: WorkbookFormat = "legacy") -> bytes:
    return build_workbook(ConnectionDocument(devices=[], ports=[], links=[]), format=format)


def _read_document_parts(workbook, issues: list[ValidationIssue]) -> tuple[list[JsonMap], list[JsonMap], list[JsonMap]]:
    devices, device_issues = read_rows(workbook["Devices"], DEVICE_HEADERS) if "Devices" in workbook.sheetnames else ([], [])
    ports, port_issues = read_rows(workbook["Ports"], PORT_HEADERS) if "Ports" in workbook.sheetnames else ([], [])
    links, link_issues = read_rows(workbook["Connections"], LINK_HEADERS) if "Connections" in workbook.sheetnames else ([], [])
    issues.extend(device_issues + port_issues + link_issues)
    for sheet in ("Devices", "Ports", "Connections"):
        if sheet not in workbook.sheetnames:
            issues.append(ValidationIssue(code="missing_sheet", path=sheet, message="required sheet is missing", sheet=sheet))
    return devices, ports, links


def _optional_reference(workbook) -> tuple[ConnectionDocument | None, list[ValidationIssue]]:
    if "Reference" not in workbook.sheetnames:
        return None, []
    rows, issues = read_rows(workbook["Reference"], LINK_HEADERS)
    if issues:
        return None, issues
    try:
        reference = ConnectionDocument.model_validate({
            "devices": [], "ports": [],
            "links": [_link_payload(row) for row in rows],
        })
    except ValidationError as error:
        return None, validation_issues(error, {"links": "Reference"})
    return reference, []


def _with_sheet_locations(issues: list[ValidationIssue]) -> list[ValidationIssue]:
    located: list[ValidationIssue] = []
    for issue in issues:
        sheet: str | None = None
        row: int | None = None
        for collection, title in SHEET_COLLECTIONS.items():
            prefix = f"{collection}["
            if issue.path.startswith(prefix):
                closing = issue.path.find("]", len(prefix))
                if closing > len(prefix) and issue.path[len(prefix):closing].isdigit():
                    row = int(issue.path[len(prefix):closing]) + 2
                sheet = title
                break
        if sheet is None and issue.code == "unknown_link" and issue.path.startswith("links."):
            sheet = "Implementation"
        located.append(issue.model_copy(update={"sheet": sheet or issue.sheet, "row": row or issue.row}))
    return located


def _parse_implementation_rows(rows: list[JsonMap]) -> tuple[ImplementationDocument | None, list[ValidationIssue]]:
    entries: dict[str, JsonMap] = {}
    issues: list[ValidationIssue] = []
    for offset, row in enumerate(rows):
        link_id = row.get("link_id")
        row_number = offset + 2
        if not isinstance(link_id, str) or not link_id.strip():
            issues.append(ValidationIssue(
                code="required", path=f"Implementation!A{row_number}",
                message="link_id is required", sheet="Implementation", row=row_number,
            ))
            continue
        link_id = link_id.strip()
        if link_id in entries:
            issues.append(ValidationIssue(
                code="duplicate", path=f"links.{link_id}",
                message=f"duplicate implementation link ID: {link_id}", sheet="Implementation", row=row_number,
            ))
            continue
        entries[link_id] = {name: row.get(name) for name in IMPLEMENTATION_HEADERS if name != "link_id"}
    if issues:
        return None, issues
    try:
        implementation = ImplementationDocument.model_validate({"links": entries})
    except ValidationError as error:
        return None, validation_issues(error, {"links": "Implementation"})
    return implementation, []


def parse_workbook(content: bytes) -> ParsedConnectionWorkbook:
    with BytesIO(content) as stream:
        workbook = load_workbook(stream, read_only=False, data_only=False)
    issues: list[ValidationIssue] = []
    try:
        link_locations: list[LocatedRow] = []
        if has_typed_sheets(workbook):
            typed = read_typed_document_parts(workbook, issues)
            devices, ports, link_locations = typed.devices, typed.ports, typed.links
            link_rows = [item.values for item in link_locations]
        else:
            devices, ports, link_rows = _read_document_parts(workbook, issues)
        document: ConnectionDocument | None = None
        try:
            document = ConnectionDocument.model_validate({
                "devices": devices, "ports": ports,
                "links": [_link_payload(row) for row in link_rows],
            })
        except ValidationError as error:
            model_issues = validation_issues(error, dict(SHEET_COLLECTIONS))
            issues.extend(locate_typed_issues(model_issues, link_locations))
        reference, reference_issues = _optional_reference(workbook)
        issues.extend(reference_issues)
        implementation: ImplementationDocument | None = None
        if "Implementation" in workbook.sheetnames:
            implementation_rows, row_issues = read_rows(workbook["Implementation"], IMPLEMENTATION_HEADERS)
            issues.extend(row_issues)
            if not row_issues:
                implementation, implementation_issues = _parse_implementation_rows(implementation_rows)
                issues.extend(implementation_issues)
        if document is not None:
            try:
                validate_document(document)
            except DocumentValidationError as error:
                document_issues = _with_sheet_locations(error.issues)
                issues.extend(locate_typed_issues(document_issues, link_locations))
            if implementation is not None:
                try:
                    validate_implementation(document, implementation)
                except DocumentValidationError as error:
                    issues.extend(_with_sheet_locations(error.issues))
        if issues or document is None:
            raise DocumentValidationError(issues or [
                ValidationIssue(code="required", path="document", message="connection document is required"),
            ])
        return ParsedConnectionWorkbook(document, implementation, reference)
    finally:
        workbook.close()
