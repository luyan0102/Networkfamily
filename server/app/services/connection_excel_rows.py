from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Final

from openpyxl import Workbook
from openpyxl.cell import Cell
from openpyxl.worksheet.worksheet import Worksheet
from pydantic import ValidationError

from app.services.connection_contract import JsonMap, JsonValue, ValidationIssue
from app.services.excel_safety import excel_text_from_cell, safe_excel_text

DEVICE_HEADERS: Final = ("id", "kind", "name", "model", "rack_code", "source_ref", "notes", "site_added")
PORT_HEADERS: Final = ("id", "device_id", "name", "role", "nic_id", "speed", "breakout_lanes")
LINK_HEADERS: Final = (
    "id", "name", "kind", "a_device_id", "a_port_id", "a_lane",
    "b_device_id", "b_port_id", "b_lane", "media", "notes", "source",
)
IMPLEMENTATION_HEADERS: Final = (
    "link_id", "install_status", "cable_ref", "installed_by", "installed_at",
    "verified_by", "verified_at", "notes", "actual_a_port", "actual_b_port",
    "module_a_serial", "module_b_serial",
)
FORMULA_PREFIXES: Final = ("=", "+", "-", "@", "\t", "\r")
OPTIONAL_TEXT_FIELDS: Final = {
    "model", "rack_code", "source_ref", "notes", "nic_id", "speed", "media", "source",
    "cable_ref", "installed_by", "verified_by", "actual_a_port", "actual_b_port",
    "module_a_serial", "module_b_serial", "install_status",
}
OPTIONAL_TIME_FIELDS: Final = {"installed_at", "verified_at"}
INTEGER_FIELDS: Final = {"breakout_lanes", "a_lane", "b_lane"}
TEXT_FIELDS: Final = {
    "id", "kind", "name", "device_id", "role", "a_device_id", "a_port_id",
    "b_device_id", "b_port_id", "link_id",
}


@dataclass(frozen=True)  # noqa: SLOTS_OK - the server supports Python 3.9.
class LocatedRow:
    values: JsonMap
    sheet: str
    row: int


def new_workbook() -> Workbook:
    workbook = Workbook()
    workbook.properties.created = datetime(2000, 1, 1, tzinfo=timezone.utc)
    workbook.properties.modified = datetime(2000, 1, 1, tzinfo=timezone.utc)
    workbook.properties.creator = "NetworkFamily"
    workbook.properties.lastModifiedBy = "NetworkFamily"
    return workbook


def append_table(workbook: Workbook, title: str, headers: tuple[str, ...], rows: list[JsonMap]) -> None:
    sheet = workbook.create_sheet(title)
    sheet.append(list(headers))
    for item in rows:
        sheet.append([safe_excel_text(item.get(field)) for field in headers])
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = f"A1:{sheet.cell(1, len(headers)).coordinate}"
    for column, name in enumerate(headers, start=1):
        sheet.column_dimensions[sheet.cell(1, column).column_letter].width = min(40, max(12, len(name) + 2))


def read_rows(sheet: Worksheet, headers: tuple[str, ...]) -> tuple[list[JsonMap], list[ValidationIssue]]:
    located, issues = read_rows_located(sheet, headers)
    return [item.values for item in located], issues


def read_rows_located(sheet: Worksheet, headers: tuple[str, ...]) -> tuple[list[LocatedRow], list[ValidationIssue]]:
    actual = tuple(str(cell.value).strip() if cell.value is not None else "" for cell in next(sheet.iter_rows(min_row=1, max_row=1)))
    if actual != headers:
        message = f"expected headers: {','.join(headers)}"
        return [], [ValidationIssue(code="header", path=sheet.title, message=message, sheet=sheet.title, row=1)]
    issues: list[ValidationIssue] = []
    rows: list[LocatedRow] = []
    for row_number, values in enumerate(sheet.iter_rows(min_row=2), start=2):
        if all(cell.value is None for cell in values):
            continue
        for cell in values:
            if _has_formula(cell):
                issues.append(ValidationIssue(
                    code="formula", path=f"{sheet.title}!{cell.coordinate}",
                    message="formulas are not allowed", sheet=sheet.title, row=row_number,
                ))
        item: JsonMap = {}
        for name, cell in zip(headers, values):
            value = cell.value.isoformat() if isinstance(cell.value, datetime) else excel_text_from_cell(cell.value)
            item[name] = _parse_value(name, value)
        rows.append(LocatedRow(item, sheet.title, row_number))
    return rows, issues


def _has_formula(cell: Cell) -> bool:
    return cell.data_type == "f" or (isinstance(cell.value, str) and cell.value.startswith(FORMULA_PREFIXES))


def _as_text(value: JsonValue) -> JsonValue:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return str(value)
    return value


def _parse_integer(value: JsonValue) -> JsonValue:
    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value) if value.is_integer() else value
    if isinstance(value, str):
        stripped = value.strip()
        if not stripped:
            return None
        try:
            return int(stripped)
        except ValueError:
            return value
    return value


def _parse_bool(value: JsonValue) -> JsonValue:
    if value is None:
        return None
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)) and value in (0, 1):
        return bool(value)
    if isinstance(value, str):
        stripped = value.strip().lower()
        if stripped in ("", "false", "0", "no", "n"):
            return False
        if stripped in ("true", "1", "yes", "y"):
            return True
    return value


def _parse_value(name: str, value: JsonValue) -> JsonValue:
    if name == "site_added":
        return _parse_bool(value)
    if name in INTEGER_FIELDS:
        parsed = _parse_integer(value)
        if parsed is None and name == "breakout_lanes":
            return 1
        return parsed
    if name in OPTIONAL_TEXT_FIELDS or name in OPTIONAL_TIME_FIELDS:
        if value is None or (isinstance(value, str) and not value.strip()):
            return None
        text = _as_text(value)
        return text.strip() if name == "install_status" and isinstance(text, str) else text
    if name in TEXT_FIELDS:
        return "" if value is None else _as_text(value)
    return value


def validation_issues(error: ValidationError, sheets: dict[str, str]) -> list[ValidationIssue]:
    issues: list[ValidationIssue] = []
    for entry in error.errors():
        loc = tuple(str(value) for value in entry["loc"])
        path = ".".join(loc) or "workbook"
        row = int(loc[1]) + 2 if len(loc) > 1 and loc[1].isdigit() else None
        collection = loc[0] if loc else ""
        issues.append(ValidationIssue(
            code=str(entry["type"]), path=path, message=str(entry["msg"]),
            sheet=sheets.get(collection, collection.title()), row=row,
        ))
    return issues
