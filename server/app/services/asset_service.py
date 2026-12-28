from __future__ import annotations

import json
import math
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from io import BytesIO
from typing import Union
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile

from openpyxl import Workbook, load_workbook
from openpyxl.utils.exceptions import InvalidFileException
from sqlalchemy import or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Asset, AssetChangeLog, AssetCounter, AssetImportBatch, PlacementVersion
from app.services.excel_safety import safe_excel_text

ASSET_STATUSES = {"pending", "in_stock", "in_use", "repair", "retired", "removed"}
EDITABLE_HEADERS = {
    "序列号": "serial_no",
    "资产标签号": "asset_tag",
    "责任人": "owner",
    "状态": "status",
    "管理IP": "mgmt_ip",
    "业务IP": "biz_ip",
    "U起始": "u_start",
    "U结束": "u_end",
    "采购日期": "purchase_date",
    "保修到期": "warranty_until",
    "备注": "notes",
}
PROTECTED_HEADERS = {
    "设备型号": "model",
    "设备角色": "role",
    "机房": "hall_id",
    "行": "row_id",
    "机柜编号": "rack_code",
}
LEDGER_HEADERS = [
    "资产编号", "设备型号", "设备角色", "设备U高", "序列号", "资产标签号", "责任人", "状态",
    "机房", "行", "机柜编号", "SU", "U起始", "U结束", "管理IP", "业务IP", "采购日期", "保修到期", "备注",
    "网络角色",
]
LEDGER_FIELDS = [
    "asset_no", "model", "role", "u_height", "serial_no", "asset_tag", "owner", "status",
    "hall_id", "row_id", "rack_code", "su", "u_start", "u_end", "mgmt_ip", "biz_ip",
    "purchase_date", "warranty_until", "notes", "role_code",
]

AssetValue = Union[str, int, dict, None]
CellValue = Union[str, int, float, date, datetime, None]


class AssetImportFormatError(Exception):
    pass


class AssetRowError(Exception):
    pass


@dataclass(frozen=True)  # noqa: SLOTS_OK - Python 3.9 compatibility
class AssetFilters:
    hall_id: str = ""
    rack_code: str = ""
    model: str = ""
    role: str = ""
    status: str = ""
    q: str = ""


@dataclass(frozen=True)  # noqa: SLOTS_OK - Python 3.9 compatibility
class AssetSpec:
    source_key: str
    model: str
    role: str
    u_height: int
    hall_id: str
    row_id: str
    rack_code: str
    su: str
    rack_uid: str = ""


@dataclass(frozen=True)  # noqa: SLOTS_OK - Python 3.9 compatibility
class SyncResult:
    created: int
    updated: int
    removed: int
    total: int
    version_id: str


@dataclass(frozen=True)  # noqa: SLOTS_OK - Python 3.9 compatibility
class ChangeContext:
    db: Session
    actor_id: str | None
    reason: str
    batch_id: str | None = None


@dataclass(frozen=True)  # noqa: SLOTS_OK - Python 3.9 compatibility
class ImportRow:
    number: int
    values: tuple[CellValue, ...]


@dataclass(frozen=True)  # noqa: SLOTS_OK - Python 3.9 compatibility
class ImportTable:
    headers: dict[str, int]
    rows: list[ImportRow]


@dataclass(frozen=True)  # noqa: SLOTS_OK - Python 3.9 compatibility
class ImportResult:
    batch_id: str
    matched: int
    updated: int
    error_count: int
    errors: list[dict[str, str | int]]


def model_key(model: str) -> str:
    return (re.sub(r"[^A-Za-z0-9]+", "", model).upper() or "UNKNOWN")[:40]


ROLE_CODE_PREFIX_RE = re.compile(r"^(GS\d+|S\d+|MS\d+|BS\d+)\s+|^border\s+(?!Leaf\b)", re.IGNORECASE)


def normalize_role_code(code: str) -> str:
    value = (code or "").strip()
    if not value:
        return ""
    if value.lower() == "border":
        return "border"
    return value.upper()


def network_role_code(role: str = "", label: str = "") -> str:
    raw = f"{role or ''} {label or ''}".strip()
    if not raw:
        return ""
    prefix = ROLE_CODE_PREFIX_RE.match(raw)
    if prefix:
        return normalize_role_code(prefix.group(1) or "border")
    if (re.search(r"SN2201(?:_M)?", raw, re.I) and re.search(r"随柜附带|机架内\s*TOR|SN2201_M", raw, re.I)) or re.search(
        r"机架内\s*TOR|服务器\s*/\s*OBJ&CP\s*管理\s*Leaf", raw, re.I
    ):
        return "BS0"
    if re.search(r"Border\s*Leaf|\bBorder\b|防火墙|Firewall|Internet\s*Border", raw, re.I):
        return "border"
    if "OOB" in raw.upper():
        if re.search(r"OOB.*(?:Leaf|for\s*OOB)|OOB管理\s*扩展|管理平面扩展|Core\s*Pod\s*Leaf", raw, re.I):
            return "MS0"
        if re.search(r"Spine", raw, re.I):
            return "MS1"
        if re.search(r"Core", raw, re.I):
            return "MS2"
        return "MS0"
    if re.search(r"SuperSpine|Super\s*Spine", raw, re.I) or ("东西向" in raw and re.search(r"Core", raw, re.I)):
        return "GS2"
    if re.search(r"共享核心|Shared\s*CI|Common\s*Core|HPS\s*Common\s*Core", raw, re.I):
        return "S2"
    if re.search(r"南北向|TAN\s*Leaf|融合\s*CI|CI\s*(?:Leaf|Spine)|HPS\s*(?:Leaf|Spine)|Control\s*(?:Leaf|Spine)", raw, re.I):
        if re.search(r"Spine", raw, re.I):
            return "S1"
        if re.search(r"Leaf", raw, re.I):
            return "S0"
        if re.search(r"Core", raw, re.I):
            return "S2"
    if re.search(r"东西向|Compute\s*Leaf|Compute\s*Spine|Two-Tier\s*Spine", raw, re.I):
        if re.search(r"Spine", raw, re.I):
            return "GS1"
        if re.search(r"Leaf", raw, re.I):
            return "GS0"
        if re.search(r"Core", raw, re.I):
            return "GS2"
    return ""


def display_role(role: str, code: str) -> str:
    clean_role = ROLE_CODE_PREFIX_RE.sub("", (role or "").strip()).strip()
    clean_code = normalize_role_code(code)
    if not clean_code:
        return clean_role
    return f"{clean_code} {clean_role}".strip()


def default_u_height(model: str, role: str = "", label: str = "") -> int:
    context = f"{model} {role} {label}".upper()
    if "HPS 服务器" in context or "普通服务器" in context:
        return 2
    normalized = model.upper()
    if "SN5610" in normalized or "SN5600" in normalized:
        return 2
    if "SN4700" in normalized or "SN2201" in normalized:
        return 1
    if "Q3400" in normalized:
        return 4
    if "NVL72" in normalized and ("GB300" in normalized or "GB200" in normalized):
        return 48
    if "GB200" in normalized:
        return 48
    return 1


def cell_text(value: CellValue) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def positive_override(value: CellValue, fallback: int) -> int:
    return value if type(value) is int and value > 0 else fallback


def quantity(value: CellValue) -> int:
    if value is None or isinstance(value, bool) or (isinstance(value, str) and not value.strip()):
        raise ValueError("组件数量缺失或格式无效")
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        raise ValueError("组件数量格式无效")
    if not math.isfinite(number) or number <= 0:
        raise ValueError("组件数量必须为正数")
    rounded = int(round(number))
    if rounded < 1:
        raise ValueError("组件数量必须为正数")
    return rounded


def asset_specs(layout: dict) -> list[AssetSpec]:
    hall_data = layout.get("data_hall") or {}
    default_hall_id = cell_text(hall_data.get("hall_code") or hall_data.get("name") or "")
    specs: list[AssetSpec] = []
    global_ordinals: dict[tuple[str, str], int] = {}
    seen_rack_uids: set[str] = set()
    for rack in layout.get("racks") or []:
        if not isinstance(rack, dict):
            continue
        if rack.get("asset_eligible", True) is False:
            continue
        hall_id = cell_text(rack.get("hall_code") or default_hall_id)
        rack_code = cell_text(rack.get("rack_code"))
        rack_type = cell_text(rack.get("rack_type"))
        row_id = cell_text(rack.get("row_id"))
        su = cell_text(rack.get("su"))
        rack_uid = cell_text(rack.get("rack_uid") or rack.get("rack_id"))
        if rack_uid:
            if rack_uid in seen_rack_uids:
                raise ValueError(f"布局中 rack_uid 重复：{rack_uid}")
            seen_rack_uids.add(rack_uid)
        position = rack.get("position")
        stable_identity = rack_uid
        if not stable_identity and isinstance(position, (int, float)) and not isinstance(position, bool) and int(position) >= 1 and float(position).is_integer():
            stable_identity = f"slot:{hall_id}|{row_id}|{int(position)}"
        if not stable_identity and su:
            stable_identity = f"su:{su}|{rack_type}"
        local_ordinals: dict[tuple[str, str], int] = {}

        def next_source_key(role: str, model: str) -> str:
            key = (role, model)
            if stable_identity:
                local_ordinals[key] = local_ordinals.get(key, 0) + 1
                return f"{stable_identity}|{role}|{model}|{local_ordinals[key]}"
            global_ordinals[key] = global_ordinals.get(key, 0) + 1
            return f"{role}|{model}|{global_ordinals[key]}"

        components = rack.get("components")
        if isinstance(components, list) and components:
            eligible = [
                component
                for component in components
                if isinstance(component, dict) and component.get("asset_eligible", True) is not False
            ]
            for component in eligible:
                label = cell_text(component.get("label"))
                raw_role = cell_text(component.get("role") or rack_type or "rack")
                role_code = normalize_role_code(
                    cell_text(component.get("role_code") or component.get("roleCode"))
                ) or network_role_code(raw_role, label)
                role = display_role(raw_role, role_code)
                model = cell_text(component.get("model") or rack.get("model") or rack_type or "rack")
                u_height = positive_override(
                    component.get("u_height"),
                    default_u_height(model, role, label),
                )
                for _ in range(quantity(component.get("qty"))):
                    specs.append(AssetSpec(next_source_key(role, model), model, role, u_height, hall_id, row_id, rack_code, su, stable_identity))
            continue
        role = rack_type or "rack"
        model = cell_text(rack.get("model") or rack_type or "rack")
        u_height = positive_override(rack.get("ru"), default_u_height(model, role, rack_type))
        specs.append(AssetSpec(next_source_key(role, model), model, role, u_height, hall_id, row_id, rack_code, su, stable_identity))
    return specs


def allocate_identity(db: Session, model: str) -> tuple[str, str, int]:
    key = model_key(model)
    for _ in range(3):
        counter = db.query(AssetCounter).filter(AssetCounter.model_key == key).with_for_update().one_or_none()
        if counter is not None:
            sequence = counter.next_seq
            counter.next_seq = sequence + 1
            db.flush()
            return f"{key}-{sequence:04d}", key, sequence
        try:
            with db.begin_nested():
                db.add(AssetCounter(model_key=key, next_seq=2))
                db.flush()
            return f"{key}-0001", key, 1
        except IntegrityError:
            continue
    raise RuntimeError("无法分配资产编号，请重试")


def history_value(value: AssetValue) -> str | None:
    if value is None:
        return None
    if isinstance(value, dict):
        return json.dumps(value, ensure_ascii=False, sort_keys=True)
    return str(value)


def apply_changes(
    context: ChangeContext,
    asset: Asset,
    values: Mapping[str, AssetValue],
) -> list[str]:
    changed: list[str] = []
    for field, value in values.items():
        old_value = getattr(asset, field)
        if old_value == value:
            continue
        setattr(asset, field, value)
        context.db.add(AssetChangeLog(
            asset_id=asset.id,
            batch_id=context.batch_id,
            field=field,
            old_value=history_value(old_value),
            new_value=history_value(value),
            changed_by_id=context.actor_id,
            reason=context.reason,
        ))
        changed.append(field)
    return changed


def restored_status(db: Session, asset: Asset) -> str:
    if asset.status != "removed":
        return asset.status
    previous = (
        db.query(AssetChangeLog)
        .filter(
            AssetChangeLog.asset_id == asset.id,
            AssetChangeLog.field == "status",
            AssetChangeLog.new_value == "removed",
        )
        .order_by(AssetChangeLog.changed_at.desc(), AssetChangeLog.id.desc())
        .first()
    )
    if previous and previous.old_value in ASSET_STATUSES and previous.old_value != "removed":
        return previous.old_value
    return "pending"


def sync_assets(db: Session, project_id: str, version: PlacementVersion, actor_id: str) -> SyncResult:
    specs = asset_specs(version.layout_json or {})
    scope = f"{version.plan_id}|"
    existing = db.query(Asset).filter(
        Asset.project_id == project_id,
        Asset.source_key.like(scope + "%"),
    ).all()
    by_source_key: dict[str, list[Asset]] = {}
    by_location: dict[tuple[str, str, str, str, str], list[Asset]] = {}
    for asset in sorted(existing, key=lambda item: (item.asset_seq, item.id)):
        by_source_key.setdefault(asset.source_key, []).append(asset)
        location = (
            asset.hall_id or "",
            asset.row_id or "",
            asset.rack_code or "",
            asset.role or "",
            asset.model or "",
        )
        by_location.setdefault(location, []).append(asset)
    context = ChangeContext(db=db, actor_id=actor_id, reason="placement sync")
    created = updated = 0
    matched_ids: set[str] = set()
    for spec in specs:
        source_key = scope + spec.source_key
        location = (
            spec.hall_id or "",
            spec.row_id or "",
            spec.rack_code or "",
            spec.role or "",
            spec.model or "",
        )
        asset = None

        def take(candidates: list[Asset]) -> Asset | None:
            for index, candidate in enumerate(candidates):
                if candidate.id in matched_ids:
                    continue
                return candidates.pop(index)
            return None

        if spec.rack_uid:
            asset = take(by_source_key.get(source_key, []))
            if asset is None:
                asset = take(by_location.get(location, []))
        else:
            asset = take(by_location.get(location, []))
            if asset is None:
                asset = take(by_source_key.get(source_key, []))
        if asset is None:
            asset_no, key, sequence = allocate_identity(db, spec.model)
            asset = Asset(
                project_id=project_id,
                asset_no=asset_no,
                model=spec.model,
                model_key=key,
                asset_seq=sequence,
                role=spec.role,
                u_height=spec.u_height,
                status="pending",
                hall_id=spec.hall_id,
                row_id=spec.row_id,
                rack_code=spec.rack_code,
                su=spec.su,
                ports_json={},
                source_key=source_key,
                source_placement_version_id=version.id,
            )
            db.add(asset)
            db.flush()
            created += 1
            matched_ids.add(asset.id)
            continue
        values = {
            "model": spec.model,
            "role": spec.role,
            "u_height": spec.u_height,
            "hall_id": spec.hall_id,
            "row_id": spec.row_id,
            "rack_code": spec.rack_code,
            "su": spec.su,
            "source_key": source_key,
        }
        if asset.status == "removed":
            values["status"] = restored_status(db, asset)
        if apply_changes(context, asset, values):
            updated += 1
        asset.source_placement_version_id = version.id
        matched_ids.add(asset.id)
    removed = 0
    for asset in existing:
        if asset.id not in matched_ids and asset.status != "removed":
            if apply_changes(context, asset, {"status": "removed"}):
                removed += 1
    db.flush()
    return SyncResult(created, updated, removed, len(specs), version.id)


def filtered_assets(db: Session, project_id: str, filters: AssetFilters):
    query = db.query(Asset).filter(Asset.project_id == project_id)
    for field, value in (
        (Asset.hall_id, filters.hall_id),
        (Asset.rack_code, filters.rack_code),
        (Asset.model, filters.model),
        (Asset.role, filters.role),
        (Asset.status, filters.status),
    ):
        if value:
            query = query.filter(field == value)
    if filters.q:
        pattern = f"%{filters.q}%"
        query = query.filter(or_(
            Asset.asset_no.ilike(pattern), Asset.model.ilike(pattern), Asset.serial_no.ilike(pattern),
            Asset.asset_tag.ilike(pattern), Asset.owner.ilike(pattern), Asset.mgmt_ip.ilike(pattern),
        ))
    return query.order_by(Asset.rack_code, Asset.asset_no)


def build_asset_workbook(assets: Sequence[Asset]) -> bytes:
    workbook = Workbook()
    try:
        ledger = workbook.active
        ledger.title = "资产台账"
        ledger.append(LEDGER_HEADERS)
        for asset in assets:
            ledger.append([safe_excel_text(getattr(asset, field)) for field in LEDGER_FIELDS])
        ledger.freeze_panes = "A2"
        ledger.auto_filter.ref = ledger.dimensions
        positions = workbook.create_sheet("机柜位置")
        positions.append(["机柜编号", "机房", "行", "资产台数", "U高合计"])
        grouped: dict[tuple[str, str, str], list[int]] = {}
        for asset in assets:
            entry = grouped.setdefault((asset.hall_id, asset.rack_code, asset.row_id), [0, 0])
            entry[0] += 1
            entry[1] += asset.u_height or 0
        for (hall_id, rack_code, row_id), (count, u_total) in sorted(grouped.items()):
            positions.append([safe_excel_text(rack_code), safe_excel_text(hall_id), safe_excel_text(row_id), count, u_total])
        instructions = workbook.create_sheet("填写说明")
        instructions.append(["回传填写说明"])
        instructions.append(["可编辑列", "、".join(EDITABLE_HEADERS)])
        instructions.append(["受保护列", "资产编号、设备型号、设备角色、网络角色、机房、行、机柜编号"])
        instructions.append(["状态可选值", "、".join(sorted(ASSET_STATUSES))])
        instructions.append(["日期格式", "YYYY-MM-DD；请勿修改资产编号用于匹配资产"])
        output = BytesIO()
        workbook.save(output)
        return output.getvalue()
    finally:
        workbook.close()


def read_import_table(content: bytes) -> ImportTable:
    try:
        workbook = load_workbook(BytesIO(content), read_only=True, data_only=True)
        try:
            sheet = workbook["资产台账"] if "资产台账" in workbook.sheetnames else workbook.worksheets[0]
            raw_rows = []
            for row in sheet.iter_rows(values_only=True):
                raw_rows.append(row)
                if len(raw_rows) > 10001:
                    raise AssetImportFormatError("导入文件超过 10000 行上限")
        finally:
            workbook.close()
    except (BadZipFile, InvalidFileException, ValueError, OSError, EOFError, ParseError, KeyError) as error:
        raise AssetImportFormatError("无法读取 Excel 文件") from error
    for index, row in enumerate(raw_rows[:10]):
        headers = {cell_text(value): column for column, value in enumerate(row) if cell_text(value)}
        if "资产编号" in headers:
            rows = [ImportRow(number, values) for number, values in enumerate(raw_rows[index + 1:], index + 2) if any(cell_text(value) for value in values)]
            return ImportTable(headers, rows)
    raise AssetImportFormatError("未找到资产编号表头")


MAX_U_POSITION = 256


def parse_u(value: CellValue) -> int | None:
    if not cell_text(value):
        return None
    try:
        number = float(value) if value is not None else 0
    except (TypeError, ValueError, OverflowError) as error:
        raise AssetRowError("U位必须为 1–256 的正整数") from error
    if not number.is_integer() or number < 1 or number > MAX_U_POSITION:
        raise AssetRowError("U位必须为 1–256 的正整数")
    return int(number)


def import_assets(db: Session, project_id: str, content: bytes, actor_id: str) -> ImportResult:
    table = read_import_table(content)
    batch = AssetImportBatch(project_id=project_id, imported_by_id=actor_id, errors_json=[])
    db.add(batch)
    db.flush()
    assets = {asset.asset_no: asset for asset in db.query(Asset).filter(Asset.project_id == project_id).all()}
    context = ChangeContext(db=db, actor_id=actor_id, reason="excel import", batch_id=batch.id)
    errors: list[dict[str, str | int]] = []
    matched = updated = 0

    def value(row: ImportRow, header: str) -> CellValue:
        column = table.headers[header]
        return row.values[column] if column < len(row.values) else None

    for row in table.rows:
        asset_no = cell_text(value(row, "资产编号"))
        asset = assets.get(asset_no)
        if asset is None:
            errors.append({"row": row.number, "asset_no": asset_no, "message": "资产编号不存在"})
            continue
        matched += 1
        try:
            for header, field in PROTECTED_HEADERS.items():
                if header in table.headers and cell_text(value(row, header)) != cell_text(getattr(asset, field)):
                    raise AssetRowError("受保护字段不可修改")
            changes: dict[str, AssetValue] = {}
            field_limits = {
                "serial_no": 200, "asset_tag": 200, "owner": 200, "mgmt_ip": 100,
                "biz_ip": 200, "purchase_date": 30, "warranty_until": 30,
                "status": 30, "notes": 5000,
            }
            for header, field in EDITABLE_HEADERS.items():
                if header not in table.headers:
                    continue
                raw_value = value(row, header)
                if field in {"u_start", "u_end"}:
                    changes[field] = parse_u(raw_value)
                    continue
                text = cell_text(raw_value)
                limit = field_limits.get(field)
                if limit is not None and len(text) > limit:
                    raise AssetRowError(f"{header} 长度不能超过 {limit} 个字符")
                if field == "status" and text not in ASSET_STATUSES:
                    raise AssetRowError("状态无效")
                changes[field] = text
            if "u_start" in changes or "u_end" in changes:
                effective_start = changes.get("u_start", asset.u_start)
                effective_end = changes.get("u_end", asset.u_end)
                if effective_start is not None and effective_end is not None and effective_end < effective_start:
                    raise AssetRowError("U位结束不能小于起始U位")
        except AssetRowError as error:
            errors.append({"row": row.number, "asset_no": asset_no, "message": str(error)})
            continue
        if apply_changes(context, asset, changes):
            updated += 1
    batch.matched_count = matched
    batch.updated_count = updated
    batch.error_count = len(errors)
    batch.errors_json = errors
    batch.status = "partial" if errors else "done"
    db.flush()
    return ImportResult(batch.id, matched, updated, len(errors), errors)
