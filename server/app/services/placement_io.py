# noqa: SIZE_OK - single owned module is mandated for the placement workbook and validation contract.
from __future__ import annotations

import json
import math
import re
from datetime import date, datetime, timezone
from io import BytesIO
from pathlib import Path
from typing import Any, Dict, List, Tuple, TypedDict, Union

from openpyxl import Workbook, load_workbook

Layout = Dict[str, Any]
NUMBER_PATTERN = re.compile(r"^[+-]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?$")
INTEGER_PATTERN = re.compile(r"^[+-]?\d+$")
HEADERS = {
    "hall_code": {"hall_code", "机房编号", "机房代码"},
    "rack_code": {"rack_code", "机柜编号"},
    "rack_type": {"rack_type", "机柜类型"},
    "row_id": {"row_id", "行id", "排id", "行编号"},
    "column_no": {"column_no", "column", "列号"},
    "position": {"position", "位置"},
    "ru": {"ru"},
    "power_kw": {"power_kw", "额定功率kw"},
    "pdu_kw": {"pdu_kw", "pdu功率kw"},
    "su": {"su"},
    "role": {"role", "角色"},
    "model": {"model", "型号"},
    "qty": {"qty", "数量"},
    "u_height": {"u_height", "u高"},
    "notes": {"notes", "备注"},
    "label": {"label", "名称"},
    "max_racks": {"max_racks", "最大机柜数"},
    "zone": {"zone", "区域"},
}
MAX_RACKS = 100000
MAX_COMPONENT_QTY = 100000
MAX_LAYOUT_QTY = 1000000
MAX_POWER_KW = 1000000
MAX_RU = 10000

PLACEMENT_HEADERS = [
    "hall_code", "rack_code", "rack_type", "row_id", "column_no", "position", "ru", "power_kw",
    "pdu_kw", "su", "role", "model", "qty", "notes",
]


class ValidationResult(TypedDict):
    errors: List[str]
    warnings: List[str]


class ParseResult(TypedDict):
    layout_json: Layout
    warnings: List[str]


def build_template_workbook() -> bytes:
    workbook = Workbook()
    guide = workbook.active
    guide.title = "说明"
    guide.append(["Rack 落位 Excel 模板使用说明"])
    guide.append([])
    for row in [
        ["1. 一个工作簿可填写一个或多个 Data Hall（机房）。DataHall 表每行代表一个机房，hall_code 是唯一标识，必须填写。"],
        ["2. 多 DataHall 编辑方式：DataHall 表增加多行（例如 DH-01、DH-02 两行）；RackRows 表每行填写对应 hall_code；Placement 表每行也填写 hall_code，系统按 hall_code 把机柜归属到对应机房。"],
        ["3. 只使用一个机房时，DataHall 只保留一行即可；Placement/RackRows 的 hall_code 可留空（默认归到 DataHall 第一行）。"],
        ["4. RackRows：每个机房的行台账（row_id、label、max_racks、zone）；同一机房内 row_id 唯一。"],
        ["5. Placement：每行一个机柜上的一个设备组件；同一机柜可多行，使用相同 hall_code + rack_code，并保持机柜属性（rack_type / row_id / column_no / position / ru / power_kw / pdu_kw / su）一致。"],
        ["6. rack_code 在全表必须唯一；position 必须为正整数；同一机房内 (row_id, position) 不能重复（不同机房可重复）。"],
        ["7. qty 必须为正数；同一机柜内相同 role+model 的多行会自动合并数量；role/model 用于资产台账，填真实角色/型号。"],
        ["8. 保留表头与原列名；示例行可复制或删除。上传后在「云端落位方案」的版本列表查看结果，确认版本后可生成资产。"],
        ["9. 多机房落位会作为同一个落位版本保存（可在多个方案中分别复用）；如需拆分成多个方案，可分别上传各自模板。"],
    ]:
        guide.append(row)
    hall = workbook.create_sheet("DataHall")
    hall.append(["hall_code", "name", "width_mm", "depth_mm", "it_power_mw", "cooling_mw", "rack_u", "rack_width_mm", "rack_depth_mm", "evidence_confirmed_by", "evidence_date"])
    hall.append(["DH-01", "A栋 1F Data Hall", 30000, 20000, 16, 18, 48, 600, 1200, "现场确认人", "2026-12-18"])
    hall.append(["DH-02", "A栋 2F Data Hall", 24000, 18000, 12, 14, 48, 600, 1200, "现场确认人", "2026-12-18"])
    rack_rows = workbook.create_sheet("RackRows")
    rack_rows.append(["hall_code", "row_id", "label", "max_racks", "zone"])
    rack_rows.append(["DH-01", "R1", "Row 1", 20, "A"])
    rack_rows.append(["DH-01", "R2", "Row 2", 20, "A"])
    rack_rows.append(["DH-02", "R1", "Row 1", 20, "A"])
    placement = workbook.create_sheet("Placement")
    placement.append(PLACEMENT_HEADERS)
    placement.append(["DH-01", "R1-01", "compute", "R1", 1, 1, 48, 135, 135, "SU1", "GPU", "GB300 NVL72", 1, "示例机柜"])
    placement.append(["DH-01", "R1-01"] + [None] * 8 + ["Leaf", "SN5610", 2, None])
    placement.append(["DH-01", "R1-02", "network", "R1", 2, 2, 48, 20, 22, "SU1", "Leaf", "SN5610", 1, None])
    placement.append(["DH-02", "R1-01", "network", "R1", 1, 1, 48, 20, 22, "SU1", "Leaf", "SN5610", 1, "DH-02 示例机柜"])
    for sheet in workbook.worksheets:
        sheet.freeze_panes = "A2"
    output = BytesIO()
    workbook.save(output)
    workbook.close()
    return output.getvalue()


def validate_layout(layout_json: Any) -> ValidationResult:
    errors: List[str] = []
    warnings: List[str] = []
    if not isinstance(layout_json, dict):
        return {"errors": ["layout_json 必须是对象", "布局中没有机柜"], "warnings": warnings}
    schema = layout_json.get("schema")
    if not isinstance(schema, str) or not schema.strip():
        errors.append("layout_json 缺少 schema")
    elif schema != "nf.placement/v1":
        errors.append(f"不支持的布局 schema：{schema}")
    racks = layout_json.get("racks")
    if not isinstance(racks, list) or not racks:
        return {"errors": ["布局中没有机柜"], "warnings": warnings}
    if len(racks) > MAX_RACKS:
        errors.append(f"机柜总数 {len(racks)} 超过上限 {MAX_RACKS}")
    codes = set()
    positions = set()
    rack_uids = set()
    halls_raw = layout_json.get("data_halls")
    hall_codes = {
        _text(hall.get("hall_code"))
        for hall in (halls_raw if isinstance(halls_raw, list) else [])
        if isinstance(hall, dict) and _text(hall.get("hall_code"))
    }
    total_qty = 0
    for index, rack in enumerate(racks, start=1):
        if not isinstance(rack, dict):
            errors.append(f"第 {index} 个机柜必须是对象")
            continue
        code = rack.get("rack_code")
        label = code.strip() if isinstance(code, str) else str(index)
        if not isinstance(code, str) or not code.strip():
            errors.append(f"第 {index} 个机柜缺少 rack_code")
        elif label in codes:
            errors.append(f"机柜编号重复: {label}")
        else:
            codes.add(label)
        uid = _text(rack.get("rack_uid") or rack.get("rack_id"))
        if uid:
            if uid in rack_uids:
                errors.append(f"机柜 rack_uid 重复: {uid}（{label}）")
            rack_uids.add(uid)
        positioned = rack.get("asset_eligible", True) is not False
        position = rack.get("position") if positioned else None
        if positioned and position is not None and (
            not isinstance(position, int)
            or isinstance(position, bool)
            or position < 1
            or position > MAX_RACKS
        ):
            errors.append(f"机柜 {label} 的 position 必须是 1–{MAX_RACKS} 的整数")
        limits = {"power_kw": MAX_POWER_KW, "pdu_kw": MAX_POWER_KW, "ru": MAX_RU}
        for field, maximum in limits.items():
            value = rack.get(field)
            if value is None:
                continue
            if (
                not isinstance(value, (int, float))
                or isinstance(value, bool)
                or not math.isfinite(float(value))
            ):
                errors.append(f"机柜 {label} 的 {field} 必须是有限数值")
            elif value < 0:
                errors.append(f"机柜 {label} 的 {field} 必须是大于等于 0 的有限数值")
            elif value > maximum:
                errors.append(f"机柜 {label} 的 {field} 超过上限 {maximum}")
        rack_hall = _text(rack.get("hall_code"))
        if hall_codes:
            if not rack_hall and positioned:
                errors.append(f"机柜 {label} 缺少 hall_code")
            elif rack_hall and rack_hall not in hall_codes:
                errors.append(f"机柜 {label} 的 hall_code={rack_hall} 未在 DataHall 表定义")
        row_id = _text(rack.get("row_id"))
        if positioned and not row_id:
            errors.append(f"机柜 {label} 缺少 row_id")
        if positioned and position is None:
            warnings.append(f"机柜 {label} 缺少 position")
        elif positioned and position is not None:
            key = json.dumps([rack_hall, row_id, position], ensure_ascii=False, sort_keys=True)
            if key in positions:
                errors.append(f"机柜位置重复: hall_code={rack_hall}, row_id={row_id}, position={position}")
            positions.add(key)
        components = rack.get("components", [])
        if not isinstance(components, list):
            errors.append(f"机柜 {label} 的 components 必须是数组")
            continue
        rack_qty = 0
        for component in components:
            if not isinstance(component, dict):
                errors.append(f"机柜 {label} 存在格式未知的组件")
                continue
            role = _text(component.get("role"))
            model = _text(component.get("model"))
            if not role:
                errors.append(f"机柜 {label} 存在缺少 role 的组件")
            if not model:
                errors.append(f"机柜 {label} 存在缺少 model 的组件")
            qty = component.get("qty")
            if qty is None:
                errors.append(f"机柜 {label} 存在缺少数量的组件")
                continue
            if (
                not isinstance(qty, (int, float))
                or isinstance(qty, bool)
                or not math.isfinite(float(qty))
            ):
                errors.append(f"机柜 {label} 存在数量格式未知的组件")
                continue
            if qty <= 0:
                errors.append(f"机柜 {label} 存在数量小于等于 0 的组件")
                continue
            if abs(float(qty) - round(float(qty))) > 1e-9:
                errors.append(f"机柜 {label} 的组件数量必须为整数")
                continue
            quantity_value = int(round(float(qty)))
            if quantity_value > MAX_COMPONENT_QTY:
                errors.append(f"机柜 {label} 的组件数量 {quantity_value} 超过上限 {MAX_COMPONENT_QTY}")
                continue
            rack_qty += quantity_value
        if rack_qty > MAX_LAYOUT_QTY:
            errors.append(f"机柜 {label} 的组件总数 {rack_qty} 超过上限 {MAX_LAYOUT_QTY}")
        total_qty += rack_qty
        if total_qty > MAX_LAYOUT_QTY:
            errors.append(f"布局组件总数超过上限 {MAX_LAYOUT_QTY}")
            break
    return {"errors": errors, "warnings": warnings}

def parse_placement_workbook(path: Union[str, Path]) -> ParseResult:
    workbook = load_workbook(path, read_only=True, data_only=True)
    warnings: List[str] = []
    try:
        halls = _parse_data_halls(workbook["DataHall"]) if "DataHall" in workbook.sheetnames else []
        rack_rows = _parse_rack_rows(workbook["RackRows"]) if "RackRows" in workbook.sheetnames else []
        if "Placement" not in workbook.sheetnames:
            raise ValueError("Placement 表为空")
        racks = _parse_placement(workbook["Placement"], warnings)
    finally:
        workbook.close()
    hall_codes = [_text(hall.get("hall_code")) for hall in halls if _text(hall.get("hall_code"))]
    default_hall = hall_codes[0] if hall_codes else ""
    for row in rack_rows:
        if not _text(row.get("hall_code")) and default_hall:
            row["hall_code"] = default_hall
    for rack in racks:
        code = _text(rack.get("hall_code"))
        if not code and default_hall:
            code = default_hall
            if len(hall_codes) > 1:
                warnings.append(f"机柜 {rack.get('rack_code')} 未填写 hall_code，已归入 {default_hall}")
        rack["hall_code"] = code
        if hall_codes and code and code not in hall_codes:
            warnings.append(f"机柜 {rack.get('rack_code')} 的 hall_code={code} 未在 DataHall 表定义")
    layout_json = {
        "schema": "nf.placement/v1",
        "data_hall": halls[0] if halls else {},
        "data_halls": halls,
        "rack_rows": rack_rows,
        "racks": racks,
        "meta": {"source": "excel", "parsed_at": datetime.now(timezone.utc).isoformat()},
    }
    return {"layout_json": layout_json, "warnings": warnings}


def _normalized_header(value: Any) -> str:
    return str(value).strip().lower().replace("-", "_").replace(" ", "_") if value is not None else ""


def _header_columns(row: Tuple[Any, ...]) -> Dict[str, int]:
    normalized = {_normalized_header(value): index for index, value in enumerate(row) if value is not None}
    columns = {}
    for field, aliases in HEADERS.items():
        for alias in aliases:
            if alias in normalized:
                columns[field] = normalized[alias]
                break
    return columns


def _value(row: Tuple[Any, ...], columns: Dict[str, int], field: str) -> Any:
    index = columns.get(field)
    return row[index] if index is not None and index < len(row) else None


def _text(value: Any) -> str:
    return "" if value is None else str(value).strip()


def _numeric(value: Any) -> Any:
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    if isinstance(value, bool):
        return value
    try:
        number = float(value)
    except (TypeError, ValueError):
        return value
    return int(number) if number.is_integer() else number


def _json_cell(value: Any) -> Any:
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    return value


def _parse_scalar(value: Any) -> Any:
    value = _json_cell(value)
    if isinstance(value, str):
        text = value.strip()
        if INTEGER_PATTERN.fullmatch(text):
            return int(text)
        if NUMBER_PATTERN.fullmatch(text):
            return float(text)
        return text
    return value


def _parse_data_hall(sheet: Any) -> Dict[str, Any]:
    result = {}
    for key, value in sheet.iter_rows(min_col=1, max_col=2, values_only=True):
        if key is None or _normalized_header(key) in {"字段", "field"}:
            continue
        result[str(key).strip()] = _parse_scalar(value)
    return result


def _parse_data_halls(sheet: Any) -> List[Dict[str, Any]]:
    rows = list(sheet.iter_rows(values_only=True))
    header_index = -1
    columns: Dict[str, int] = {}
    header_fields = {
        "name", "名称", "机房名称", "width_mm", "depth_mm", "rack_u", "rack_width_mm",
        "rack_depth_mm", "it_power_mw", "cooling_mw", "evidence_confirmed_by",
        "evidence_date", "site", "hall_id",
    }
    for index, row in enumerate(rows[:10]):
        normalized = [_normalized_header(value) for value in row]
        nonempty = [value for value in normalized if value]
        if not any(value in {"hall_code", "机房编号", "机房代码"} for value in normalized):
            continue
        if not any(value in header_fields for value in normalized):
            continue
        if len(nonempty) < 2 or len(set(nonempty)) != len(nonempty):
            continue
        header_index = index
        columns = {value: column for column, value in enumerate(normalized) if value}
        break
    if header_index < 0:
        legacy = _parse_data_hall(sheet)
        return [legacy] if legacy else []
    halls: List[Dict[str, Any]] = []
    for row in rows[header_index + 1:]:
        if not any(value is not None and _text(value) for value in row):
            continue
        data: Dict[str, Any] = {}
        for key, column in columns.items():
            if column < len(row):
                data[key] = _parse_scalar(row[column])
        code = _text(data.get("hall_code") or data.get("机房编号") or data.get("机房代码"))
        if not code:
            continue
        data["hall_code"] = code
        if "name" not in data:
            if "名称" in data:
                data["name"] = data["名称"]
            elif "机房名称" in data:
                data["name"] = data["机房名称"]
        halls.append(data)
    return halls


def _parse_rack_rows(sheet: Any) -> List[Dict[str, Any]]:
    rows = sheet.iter_rows(values_only=True)
    columns = {}
    for row in rows:
        if any(value is not None for value in row):
            columns = _header_columns(row)
            break
    result = []
    for row in rows:
        if not any(value is not None and _text(value) for value in row):
            continue
        result.append({field: _numeric(_value(row, columns, field)) if field == "max_racks" else _text(_value(row, columns, field)) for field in ("hall_code", "row_id", "label", "max_racks", "zone")})
    return result


def _parse_placement(sheet: Any, warnings: List[str]) -> List[Dict[str, Any]]:
    columns = {}
    header_row = 0
    for row_number, row in enumerate(sheet.iter_rows(max_row=10, values_only=True), start=1):
        candidate = _header_columns(row)
        if "rack_code" in candidate and "position" in candidate:
            columns, header_row = candidate, row_number
            break
    if not header_row:
        raise ValueError("Placement 表头未找到")
    racks: Dict[str, Dict[str, Any]] = {}
    component_indexes: Dict[str, Dict[Tuple[str, str], int]] = {}
    data_rows = 0
    for row_number, row in enumerate(sheet.iter_rows(min_row=header_row + 1, values_only=True), start=header_row + 1):
        if not any(value is not None and _text(value) for value in row):
            continue
        data_rows += 1
        code = _text(_value(row, columns, "rack_code"))
        if not code:
            warnings.append(f"Placement 第 {row_number} 行缺少 rack_code，已跳过")
            continue
        if code not in racks:
            racks[code] = {
                "hall_code": _text(_value(row, columns, "hall_code")) or None,
                "rack_code": code,
                "rack_type": _text(_value(row, columns, "rack_type")),
                "row_id": _text(_value(row, columns, "row_id")) or None,
                "column": _numeric(_value(row, columns, "column_no")),
                "position": _numeric(_value(row, columns, "position")),
                "ru": _numeric(_value(row, columns, "ru")),
                "power_kw": _numeric(_value(row, columns, "power_kw")),
                "pdu_kw": _numeric(_value(row, columns, "pdu_kw")),
                "su": _text(_value(row, columns, "su")),
                "components": [],
                "notes": _text(_value(row, columns, "notes")),
            }
            component_indexes[code] = {}
        else:
            rack = racks[code]
            metadata_fields = (
                ("hall_code", "hall_code", False),
                ("rack_type", "rack_type", False),
                ("row_id", "row_id", False),
                ("column_no", "column", True),
                ("position", "position", True),
                ("ru", "ru", True),
                ("power_kw", "power_kw", True),
                ("pdu_kw", "pdu_kw", True),
                ("su", "su", False),
            )
            for source_field, rack_field, numeric in metadata_fields:
                raw_value = _value(row, columns, source_field)
                value = _numeric(raw_value) if numeric else (_text(raw_value) or None)
                if value is None:
                    continue
                existing_value = rack.get(rack_field)
                if existing_value is None or existing_value == "":
                    rack[rack_field] = value
                elif existing_value != value:
                    raise ValueError(
                        f"Placement 第 {row_number} 行机柜 {code} 的 {source_field} 与首次定义不一致"
                    )
        raw_qty = _value(row, columns, "qty")
        if raw_qty is None or (isinstance(raw_qty, str) and not raw_qty.strip()):
            continue
        try:
            qty = float(raw_qty)
        except (TypeError, ValueError):
            warnings.append(f"Placement 第 {row_number} 行 qty 不是数值，已跳过组件")
            continue
        if qty == 0:
            continue
        component_key = (_text(_value(row, columns, "role")), _text(_value(row, columns, "model")))
        components = racks[code]["components"]
        existing = component_indexes[code].get(component_key)
        if existing is None:
            component = {"role": component_key[0], "model": component_key[1], "qty": qty}
            u_height = _numeric(_value(row, columns, "u_height"))
            if u_height is not None:
                component["u_height"] = u_height
            component_indexes[code][component_key] = len(components)
            components.append(component)
        else:
            components[existing]["qty"] += qty
    if data_rows == 0:
        raise ValueError("Placement 表为空")
    return list(racks.values())
