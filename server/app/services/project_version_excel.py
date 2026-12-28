from __future__ import annotations

from io import BytesIO
from typing import Any

from openpyxl import Workbook


SHEET_HEADERS = {
    "IDC": ["Name", "Label", "Category", "Room Address"],
    "Building": ["IDC Label", "Building Label", "Building Name"],
    "Room": ["IDC Label", "Building Label", "Room Label", "Room Name"],
    "Row": ["IDC Label", "Building Label", "Room Label", "Row Label", "Row Name"],
    "Rack": ["IDC Label", "Building Label", "Room Label", "Row Label", "Rack Label", "Rack Name", "State", "Use State", "Category", "Height", "Electricity", "Elasticity Rack", "Elasticity Capacity"],
    "RackSpace": ["IDC Label", "Building Label", "Room Label", "Row Label", "Rack Label", "RackSpace Label", "Unit No", "Hpos", "SN", "Use State", "DeviceType", "Category", "DeviceType", "网络角色"],
}


def validate_asset_rack_snapshot(value: Any) -> dict:
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise ValueError("asset_rack_json must be an object")
    lists = ("buildings", "rooms", "rows", "racks", "rackSpaces")
    clean: dict[str, Any] = {}
    if not isinstance(value.get("idc"), dict):
        raise ValueError("asset_rack_json.idc must be an object")
    clean["idc"] = value["idc"]
    for key in lists:
        items = value.get(key, [])
        if not isinstance(items, list) or len(items) > 200000:
            raise ValueError(f"asset_rack_json.{key} must be a list")
        if any(not isinstance(item, dict) for item in items):
            raise ValueError(f"asset_rack_json.{key} entries must be objects")
        clean[key] = items
    for key in ("snapshot_version", "preliminary", "source_platform", "planning"):
        if key in value:
            clean[key] = value[key]
    if isinstance(value.get("warnings"), list):
        clean["warnings"] = value["warnings"][:1000]
    counts = value.get("counts")
    if isinstance(counts, dict):
        clean["counts"] = counts
    clean["counts"] = {
        "idc": 1, "buildings": len(clean["buildings"]), "rooms": len(clean["rooms"]),
        "rows": len(clean["rows"]), "racks": len(clean["racks"]), "rackSpaces": len(clean["rackSpaces"]),
    }
    return clean


def _row_values(sheet_name: str, data: dict) -> list[list[Any]]:
    idc = data.get("idc") or {}
    if sheet_name == "IDC":
        return [[idc.get("name", ""), idc.get("label", ""), idc.get("category", ""), idc.get("roomAddress", "")]]
    if sheet_name == "Building":
        return [[r.get("idcLabel", ""), r.get("label", ""), r.get("name", "")] for r in data.get("buildings", [])]
    if sheet_name == "Room":
        return [[r.get("idcLabel", ""), r.get("buildingLabel", ""), r.get("roomLabel", ""), r.get("roomName", "")] for r in data.get("rooms", [])]
    if sheet_name == "Row":
        return [[r.get("idcLabel", ""), r.get("buildingLabel", ""), r.get("roomLabel", ""), r.get("rowLabel", ""), r.get("rowName", "")] for r in data.get("rows", [])]
    if sheet_name == "Rack":
        return [[r.get("idcLabel", ""), r.get("buildingLabel", ""), r.get("roomLabel", ""), r.get("rowLabel", ""), r.get("rackLabel", ""), r.get("rackName", ""), r.get("state", ""), r.get("useState", ""), r.get("category", ""), r.get("height", ""), r.get("electricity", ""), r.get("elasticityRack", ""), r.get("elasticityCapacity", "")] for r in data.get("racks", [])]
    if sheet_name == "RackSpace":
        rows = []
        for s in data.get("rackSpaces", []):
            role = s.get("roleCode") or ""
            device_type = s.get("deviceType") or ""
            rows.append([
                s.get("idcLabel", ""), s.get("buildingLabel", ""), s.get("roomLabel", ""), s.get("rowLabel", ""),
                s.get("rackLabel", ""), s.get("spaceLabel", ""), s.get("unit", ""), s.get("hpos", ""),
                s.get("sn", ""), s.get("useState", ""), f"{role} · {device_type}" if role else device_type,
                s.get("category", ""), device_type, role,
            ])
        return rows
    return []


def build_asset_rack_workbook(snapshot: dict) -> bytes:
    workbook = Workbook()
    workbook.remove(workbook.active)
    for name, headers in SHEET_HEADERS.items():
        sheet = workbook.create_sheet(name)
        sheet.append(headers)
        for row in _row_values(name, snapshot):
            sheet.append([None if value is None else value for value in row])
        sheet.freeze_panes = "A2"
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()
