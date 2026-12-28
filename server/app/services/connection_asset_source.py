from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Sequence
from dataclasses import dataclass, replace
from io import BytesIO
from typing import Final, Literal, Optional
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile

from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException
from pydantic import Field, ValidationError

from app.models import Asset, StoredFile
from app.services.asset_service import (
    AssetImportFormatError,
    ImportRow,
    ImportTable,
    cell_text,
    network_role_code,
    read_import_table,
)
from app.services.connection_contract import (
    CONNECTION_PORTS_MAX,
    ConnectionDevice,
    ConnectionDocument,
    ConnectionPort,
    JsonValue,
    StrictModel,
)
from app.services.connection_prefill import (
    AnyPrefillSource,
    AssetDocumentPrefillSource,
    AssetRegistryPrefillSource,
    ConnectionPrefill,
    DeviceKind,
    PrefillQuality,
    PrefillWarning,
)
from app.services.connection_rules import PORT_DEVICE_KIND

_KIND_PREFIX: Final[dict[DeviceKind, str]] = {"switch": "w", "server": "s"}
_SWITCH_CODES: Final = frozenset(
    {"GS0", "GS1", "GS2", "S0", "S1", "S2", "MS0", "MS1", "MS2", "BS0", "BS1", "BS2", "BORDER"}
)
_EXCLUDED = re.compile(
    r"(?i)(?<![a-z])(?:firewall|gpu|tray|optical|osfp|cdu|spare|reserved)(?![a-z])"
    r"|防火墙|计算托盘|光模块|光器件|预留|扩容"
)
_SWITCH = re.compile(r"(?i)(?<![a-z])(?:switch|leaf|spine|tor)(?![a-z])|交换机")
_SERVER = re.compile(r"(?i)(?<![a-z])(?:server|hps)(?![a-z])|服务器")
_CODE_PREFIX = re.compile(r"(?i)^(MS[0-2]|GS[0-2]|BS[0-2]|S[0-2])(?:\s|$)")


class _PortDescriptor(StrictModel):
    name: str = Field(min_length=1, max_length=200)
    role: Optional[Literal["switch_port", "nic_port"]] = None  # noqa: PY39_UNION
    type: Optional[Literal["switch_port", "nic_port"]] = None  # noqa: PY39_UNION
    speed: Optional[str] = Field(default=None, max_length=100)  # noqa: PY39_UNION
    nic_id: Optional[str] = Field(default=None, min_length=1, max_length=100)  # noqa: PY39_UNION
    breakout_lanes: int = Field(default=1, ge=1, le=1024)


@dataclass(frozen=True)  # noqa: SLOTS_OK - Python 3.9 compatibility
class _AssetRecord:
    asset_no: str
    model: str
    role: str
    role_code: str
    rack_code: str
    ports: JsonValue
    source_ref: str
    source_name: Literal["asset-registry", "asset-document"]
    path: str
    row: int | None = None


@dataclass(frozen=True)  # noqa: SLOTS_OK - Python 3.9 compatibility
class AssetDocumentIntegrityError(Exception):
    """The immutable file bytes differ from their registered digest."""

    file_id: str

    def __str__(self) -> str:
        return f"Stored asset document checksum mismatch: {self.file_id}"


def _cell(table: ImportTable, row: ImportRow, header: str) -> str:
    column = table.headers.get(header)
    if column is None:
        return ""
    return cell_text(row.values[column] if column < len(row.values) else None)


def read_asset_ledger(content: bytes) -> ImportTable:
    """Parse only the named asset-ledger worksheet, never an arbitrary workbook."""
    try:
        workbook = load_workbook(BytesIO(content), read_only=True, data_only=True)
        try:
            if "资产台账" not in workbook.sheetnames:
                raise AssetImportFormatError("缺少资产台账工作表")
        finally:
            workbook.close()
    except AssetImportFormatError:
        raise
    except (BadZipFile, InvalidFileException, ValueError, OSError, EOFError, ParseError, KeyError) as error:
        raise AssetImportFormatError("无法读取 Excel 文件") from error
    return read_import_table(content)


def _registry_records(assets: Sequence[Asset]) -> list[_AssetRecord]:
    return [
        _AssetRecord(
            asset_no=asset.asset_no.strip(), model=asset.model.strip(), role=asset.role.strip(),
            role_code="", rack_code=asset.rack_code.strip(), ports=asset.ports_json,
            source_ref=f"asset-registry:{asset.id}:{asset.asset_no.strip()}",
            source_name="asset-registry", path=f"assets[{index}]",
        )
        for index, asset in enumerate(assets)
    ]


def _document_records(table: ImportTable) -> list[_AssetRecord]:
    records: list[_AssetRecord] = []
    for row in table.rows:
        asset_no = _cell(table, row, "资产编号")
        ports = _cell(table, row, "ports_json") or _cell(table, row, "端口信息") or None
        records.append(_AssetRecord(
            asset_no=asset_no, model=_cell(table, row, "设备型号"),
            role=_cell(table, row, "设备角色"), role_code=_cell(table, row, "网络角色"),
            rack_code=_cell(table, row, "机柜编号"), ports=ports,
            source_ref=f"asset-document:{{file_id}}:{asset_no}", source_name="asset-document",
            path=f"rows[{row.number}]", row=row.number,
        ))
    return records


def _kind(record: _AssetRecord) -> tuple[DeviceKind | None, str]:
    role = f"{record.role} {record.role_code}".strip()
    if _EXCLUDED.search(role):
        return None, "excluded_asset"
    code = network_role_code(record.role, record.role_code).upper()
    if code not in _SWITCH_CODES:
        match = _CODE_PREFIX.match(record.role) or _CODE_PREFIX.match(record.role_code)
        code = match.group(0).strip().upper() if match else ""
    if code in _SWITCH_CODES:
        return "switch", ""
    has_switch = bool(_SWITCH.search(role))
    has_server = bool(_SERVER.search(role))
    if has_switch and has_server:
        return None, "ambiguous_role"
    if has_switch:
        return "switch", ""
    if has_server:
        return "server", ""
    return None, "unsupported_role"


def _port_json(record: _AssetRecord) -> JsonValue | None:
    if not isinstance(record.ports, str):
        return record.ports
    try:
        parsed = json.loads(record.ports)
    except json.JSONDecodeError:
        return None
    return parsed if isinstance(parsed, (dict, list)) else None


def _ports(record: _AssetRecord, device_id: str, kind: DeviceKind) -> tuple[list[ConnectionPort], bool]:
    raw = _port_json(record)
    if raw is None:
        return [], record.ports is not None
    if raw == {}:
        return [], False
    items = raw.get("ports") if isinstance(raw, dict) and set(raw) == {"ports"} else raw
    if not isinstance(items, list):
        return [], True
    ports: list[ConnectionPort] = []
    names: set[str] = set()
    for item in items:
        try:
            descriptor = _PortDescriptor.model_validate(item)
        except ValidationError:
            return [], True
        name = descriptor.name.strip()
        role = descriptor.role or descriptor.type
        if (
            not name or role is None or PORT_DEVICE_KIND[role] != kind
            or (descriptor.role and descriptor.type and descriptor.role != descriptor.type)
            or (role == "switch_port" and descriptor.nic_id is not None)
            or (descriptor.nic_id is not None and not descriptor.nic_id.strip())
            or name in names
        ):
            return [], True
        names.add(name)
        speed = descriptor.speed.strip() if descriptor.speed is not None else None
        nic_id = descriptor.nic_id.strip() if descriptor.nic_id is not None else None
        digest = hashlib.sha1(f"{record.asset_no}|{name}".encode("utf-8")).hexdigest()[:20]
        ports.append(ConnectionPort(
            id=f"ast-p-{digest}", device_id=device_id, name=name, role=role,
            speed=speed or None, nic_id=nic_id or None,
            breakout_lanes=descriptor.breakout_lanes,
        ))
    return ports, False


def _build(records: Sequence[_AssetRecord], source: AnyPrefillSource) -> ConnectionPrefill:
    devices: list[ConnectionDevice] = []
    ports: list[ConnectionPort] = []
    warnings: list[PrefillWarning] = []
    seen: set[str] = set()
    counts: dict[DeviceKind, int] = {"switch": 0, "server": 0}
    for record in records:
        if record.asset_no in seen:
            warnings.append(PrefillWarning(code="duplicate_asset_no", path=record.path, message="Duplicate asset number skipped"))
            continue
        seen.add(record.asset_no)
        if not 1 <= len(record.asset_no) <= 100:
            warnings.append(PrefillWarning(code="invalid_asset_no", path=record.path, message="Asset number must contain 1-100 characters"))
            continue
        kind, reason = _kind(record)
        if kind is None:
            warnings.append(PrefillWarning(code=reason, path=record.path, message="Asset role is excluded, ambiguous, or unsupported"))
            continue
        if not record.model or len(record.model) > 300 or len(record.rack_code) > 100:
            warnings.append(PrefillWarning(code="missing_model" if not record.model else "invalid_asset_fields", path=record.path, message="Actual model and rack fields must fit the connection contract"))
            continue
        digest = hashlib.sha1(record.asset_no.encode("utf-8")).hexdigest()[:20]
        device_id = f"ast-{_KIND_PREFIX[kind]}-{digest}"
        row_note = f"; row={record.row}" if record.row is not None else ""
        role = record.role or record.role_code
        devices.append(ConnectionDevice(
            id=device_id, kind=kind, name=record.asset_no, model=record.model,
            rack_code=record.rack_code or None, source_ref=record.source_ref,
            notes=f"role={role}; source={record.source_name}{row_note}"[:5000], site_added=False,
        ))
        parsed_ports, unsupported = _ports(record, device_id, kind)
        if unsupported:
            warnings.append(PrefillWarning(code="unsupported_ports", path=f"{record.path}.ports_json", message="Only explicit named switch_port/nic_port descriptors are supported"))
        else:
            accepted = parsed_ports[:max(0, CONNECTION_PORTS_MAX - len(ports))]
            skipped = len(parsed_ports) - len(accepted)
            if skipped:
                warnings.append(PrefillWarning(
                    code="ports_limit_exceeded", path=f"{record.path}.ports_json[{len(accepted)}]",
                    message=f"Document port limit {CONNECTION_PORTS_MAX} reached; skipped {skipped} port descriptors",
                ))
            ports.extend(accepted)
        counts[kind] += 1
    devices.sort(key=lambda device: device.name)
    ports.sort(key=lambda port: port.id)
    quality = PrefillQuality(racks_read=0, racks_skipped=0, components_read=len(records), devices=len(devices), switches=counts["switch"], servers=counts["server"], warnings=len(warnings))
    return ConnectionPrefill(source=source, document=ConnectionDocument(devices=devices, ports=ports, links=[]), warnings=warnings, quality=quality)


def build_registry_prefill(project_id: str, assets: Sequence[Asset], source_placement_version_id: str | None = None) -> ConnectionPrefill:
    source = AssetRegistryPrefillSource(project_id=project_id, source_placement_version_id=source_placement_version_id)
    return _build(_registry_records(assets), source)


def build_document_prefill(project_id: str, stored_file: StoredFile, content: bytes) -> ConnectionPrefill:
    if hashlib.sha256(content).hexdigest() != stored_file.sha256:
        raise AssetDocumentIntegrityError(stored_file.id)
    table = read_asset_ledger(content)
    records = [
        replace(record, source_ref=f"asset-document:{stored_file.id}:{record.asset_no}")
        for record in _document_records(table)
    ]
    source = AssetDocumentPrefillSource(project_id=project_id, asset_file_id=stored_file.id, asset_file_name=stored_file.filename, asset_file_sha256=stored_file.sha256)
    return _build(records, source)
