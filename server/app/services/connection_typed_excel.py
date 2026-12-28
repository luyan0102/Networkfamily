from __future__ import annotations

from dataclasses import dataclass
from typing import Final, Literal

from openpyxl import Workbook
from typing_extensions import TypeAlias

from app.services.connection_contract import JsonMap, ValidationIssue
from app.services.connection_excel_rows import (
    DEVICE_HEADERS,
    LINK_HEADERS,
    PORT_HEADERS,
    LocatedRow,
    append_table,
    read_rows_located,
)

WorkbookFormat: TypeAlias = Literal["legacy", "typed"]
ConnectionKind: TypeAlias = Literal["switch_interconnect", "server_access"]
TYPED_SHEET_KIND: Final = {
    "switch_interconnect": "Switch Interconnect",
    "server_access": "Server Access",
}


@dataclass(frozen=True)  # noqa: SLOTS_OK - the server supports Python 3.9.
class WorkbookConfigurationError(ValueError):
    message: str

    def __str__(self) -> str:
        return self.message


@dataclass(frozen=True)  # noqa: SLOTS_OK - the server supports Python 3.9.
class TypedDocumentParts:
    devices: list[JsonMap]
    ports: list[JsonMap]
    links: list[LocatedRow]


def validate_workbook_options(format: WorkbookFormat, active_kind: ConnectionKind | None) -> None:
    if format not in ("legacy", "typed"):
        raise WorkbookConfigurationError(f"unsupported workbook format: {format}")
    if active_kind is not None and (format != "typed" or active_kind not in TYPED_SHEET_KIND):
        raise WorkbookConfigurationError("active_kind requires format=typed and a supported connection kind")


def append_typed_tables(workbook: Workbook, rows: list[JsonMap], active_kind: ConnectionKind | None) -> None:
    for kind, title in TYPED_SHEET_KIND.items():
        append_table(workbook, title, LINK_HEADERS, [row for row in rows if row.get("kind") == kind])
    if active_kind is not None:
        workbook.active = workbook[TYPED_SHEET_KIND[active_kind]]


def has_typed_sheets(workbook: Workbook) -> bool:
    return any(title in workbook.sheetnames for title in TYPED_SHEET_KIND.values())


def _read_shared(
    workbook: Workbook,
    title: str,
    headers: tuple[str, ...],
    issues: list[ValidationIssue],
) -> list[JsonMap]:
    if title not in workbook.sheetnames:
        return []
    rows, row_issues = read_rows_located(workbook[title], headers)
    issues.extend(row_issues)
    return [item.values for item in rows]


def read_typed_document_parts(workbook: Workbook, issues: list[ValidationIssue]) -> TypedDocumentParts:
    required = ("Devices", "Ports", *TYPED_SHEET_KIND.values())
    for title in required:
        if title not in workbook.sheetnames:
            issues.append(ValidationIssue(code="missing_sheet", path=title, message="required sheet is missing", sheet=title))
    if "Connections" in workbook.sheetnames:
        issues.append(ValidationIssue(
            code="mixed_format", path="Connections", sheet="Connections",
            message="legacy Connections cannot coexist with typed connection sheets",
        ))
    devices = _read_shared(workbook, "Devices", DEVICE_HEADERS, issues)
    ports = _read_shared(workbook, "Ports", PORT_HEADERS, issues)
    links: list[LocatedRow] = []
    for kind, title in TYPED_SHEET_KIND.items():
        if title not in workbook.sheetnames:
            continue
        rows, row_issues = read_rows_located(workbook[title], LINK_HEADERS)
        issues.extend(row_issues)
        for located in rows:
            actual_kind = located.values.get("kind")
            if actual_kind != kind:
                issues.append(ValidationIssue(
                    code="kind_mismatch", path=f"{title}!C{located.row}", sheet=title, row=located.row,
                    message=f"row kind {actual_kind!r} does not match sheet kind {kind!r}",
                ))
            links.append(located)
    return TypedDocumentParts(devices, ports, links)


def _link_offset(path: str) -> int | None:
    if path.startswith("links["):
        closing = path.find("]", len("links["))
        raw = path[len("links["):closing] if closing > 0 else ""
    elif path.startswith("links."):
        raw = path[len("links."):].split(".", 1)[0]
    else:
        return None
    return int(raw) if raw.isdigit() else None


def locate_typed_issues(issues: list[ValidationIssue], links: list[LocatedRow]) -> list[ValidationIssue]:
    located: list[ValidationIssue] = []
    for issue in issues:
        offset = _link_offset(issue.path)
        if offset is None or offset >= len(links):
            located.append(issue)
            continue
        source = links[offset]
        located.append(issue.model_copy(update={"sheet": source.sheet, "row": source.row}))
    return located
