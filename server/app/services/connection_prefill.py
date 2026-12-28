from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass
from typing import Literal, Optional, Union

from pydantic import Field

from app.services.connection_contract import (
    ConnectionDevice,
    ConnectionDocument,
    JsonValue,
    StrictModel,
)

DeviceKind = Literal["switch", "server"]
_DEVICE_PREFIX: dict[DeviceKind, str] = {"switch": "w", "server": "s"}
PLACEMENT_SCHEMA = "nf.placement/v1"
SUPPORTED_ROLE_CODES = frozenset(
    {"GS0", "GS1", "GS2", "S0", "S1", "S2", "MS0", "MS1", "MS2", "BS0", "BS1", "BS2", "BORDER"}
)
EXCLUDED_RACK_TYPES = frozenset({"cdu", "spare", "reserved", "tray"})
MAX_QUANTITY = 512

_EXCLUDED_ROLE_RE = re.compile(
    r"(?i)(?<![a-z])(?:gpu|tray|osfp|nic|card|cdu|pdu|spare|reserved|power)(?![a-z])"
    r"|compute\s+trays?|management\s+cable|计算托盘|计算网络接口|光模块|随柜附带管理口|预留|扩容|防火墙|firewall"
)
_SWITCH_TOKEN_RE = re.compile(r"(?i)(?<![a-z])(?:switch|leaf|spine|core|tor)(?![a-z])|交换机")
_SERVER_TOKEN_RE = re.compile(r"(?i)(?<![a-z])server(?![a-z])|服务器")
_HPS_TOKEN_RE = re.compile(r"(?i)(?<![a-z])hps(?![a-z])")
_SN_MODEL_RE = re.compile(r"(?i)(?<![a-z0-9])(sn\d{4})(?![a-z0-9])")
_Q3400_MODEL_RE = re.compile(r"(?i)(?<![a-z0-9])(q3400(?:-[a-z0-9]+)?)(?![a-z0-9])")


class PrefillSourceMeta(StrictModel):
    project_id: str
    placement_plan_id: str
    placement_plan_name: str
    placement_version_id: str
    version_no: int
    status: str
    lock_version: int


class PrefillSource(PrefillSourceMeta):
    source_kind: Literal["placement"] = "placement"
    layout_schema: str


class AssetRegistryPrefillSource(StrictModel):
    project_id: str
    source_kind: Literal["asset_registry"] = "asset_registry"
    source_placement_version_id: Optional[str] = None


class AssetDocumentPrefillSource(StrictModel):
    project_id: str
    source_kind: Literal["asset_document"] = "asset_document"
    asset_file_id: str
    asset_file_name: str
    asset_file_sha256: str


AnyPrefillSource = Union[PrefillSource, AssetRegistryPrefillSource, AssetDocumentPrefillSource]  # noqa: PY39_UNION


class PrefillWarning(StrictModel):
    code: str
    path: str
    message: str


class PrefillQuality(StrictModel):
    racks_read: int
    racks_skipped: int
    components_read: int
    devices: int
    switches: int
    servers: int
    warnings: int


class ConnectionPrefill(StrictModel):
    source: AnyPrefillSource = Field(discriminator="source_kind")
    document: ConnectionDocument
    warnings: list[PrefillWarning]
    quality: PrefillQuality


@dataclass(frozen=True)
class PrefillSchemaError(Exception):
    issues: tuple[PrefillWarning, ...]


@dataclass
class _Group:
    kind: DeviceKind
    role_key: str
    model_norm: str
    qty: int
    model: str
    rack_code: Optional[str]


def _text(value: JsonValue) -> str:
    return value.strip() if isinstance(value, str) else ""


def _normalize(value: str) -> str:
    return " ".join(value.split()).upper()


def _validate_layout(layout: JsonValue) -> tuple[str, list[JsonValue]]:
    if not isinstance(layout, dict):
        raise PrefillSchemaError((PrefillWarning(code="invalid_layout", path="layout_json", message="layout_json must be an object"),))
    schema = layout.get("schema")
    if not isinstance(schema, str) or schema != PLACEMENT_SCHEMA:
        message = f"layout_json.schema must be {PLACEMENT_SCHEMA!r}"
        raise PrefillSchemaError((PrefillWarning(code="unsupported_layout_schema", path="layout_json.schema", message=message),))
    racks = layout.get("racks")
    if not isinstance(racks, list):
        raise PrefillSchemaError((PrefillWarning(code="invalid_racks", path="layout_json.racks", message="layout_json.racks must be a list"),))
    return schema, racks


def _classify_role(role: str, role_code: str) -> tuple[Optional[DeviceKind], str]:
    if role_code.strip().upper() in SUPPORTED_ROLE_CODES:
        return "switch", ""
    has_switch = bool(_SWITCH_TOKEN_RE.search(role))
    has_server = bool(_SERVER_TOKEN_RE.search(role))
    if has_switch and has_server:
        return None, "ambiguous"
    if has_switch:
        return "switch", ""
    return ("server", "") if has_server or _HPS_TOKEN_RE.search(role) else (None, "unsupported")


def _component_model(component: dict[str, JsonValue], role: str, role_code: str) -> Optional[str]:
    raw = component.get("model")
    if isinstance(raw, str) and raw.strip():
        model = raw.strip()
        return model if len(model) <= 300 else None
    if raw is not None and not isinstance(raw, str):
        return None
    source = f"{role} {role_code}"
    match = _SN_MODEL_RE.search(source) or _Q3400_MODEL_RE.search(source)
    return match.group(1).upper() if match else None


def _component_quantity(value: JsonValue) -> Optional[int]:
    if isinstance(value, bool) or type(value) is not int:
        return None
    return value if 1 <= value <= MAX_QUANTITY else None


def _rack_exclusion(rack: dict[str, JsonValue]) -> Optional[str]:
    if rack.get("asset_eligible") is False:
        return "rack is marked asset_eligible=false"
    rack_type = _text(rack.get("rack_type")).lower()
    return f"rack type '{rack_type}' is excluded" if rack_type in EXCLUDED_RACK_TYPES else None


def _rack_identity(rack: dict[str, JsonValue]) -> tuple[Optional[str], Optional[str], str]:
    rack_code = _text(rack.get("rack_code"))
    rack_uid = _text(rack.get("rack_uid"))
    rack_id = _text(rack.get("rack_id"))
    fallback = f"hall:{_text(rack.get('hall_code'))}/rack:{rack_code}" if rack_code else ""
    rack_key = rack_uid or rack_id or fallback
    if not rack_key:
        return None, None, "rack identity is missing"
    if len(rack_key) > 188 or len(rack_code) > 100:
        return None, None, "rack identity exceeds supported length"
    return rack_key, rack_code or None, ""


def _planning_name(model: str, rack_label: str, index: int) -> str:
    suffix = f" {rack_label} #{index}"
    room = 200 - len("PLANNING ") - len(suffix)
    return (f"PLANNING {model[:room].rstrip()}{suffix}" if room > 0 else f"PLANNING {model}{suffix}")[:200]


def build_connection_prefill(layout: JsonValue, meta: PrefillSourceMeta) -> ConnectionPrefill:
    schema, racks = _validate_layout(layout)
    source = PrefillSource(
        project_id=meta.project_id,
        placement_plan_id=meta.placement_plan_id,
        placement_plan_name=meta.placement_plan_name,
        placement_version_id=meta.placement_version_id,
        version_no=meta.version_no,
        status=meta.status,
        lock_version=meta.lock_version,
        layout_schema=schema,
    )
    warnings: list[PrefillWarning] = []
    groups: dict[tuple[str, str, str, str], _Group] = {}
    racks_read = racks_skipped = components_read = 0
    for rack_index, rack in enumerate(racks):
        path = f"racks[{rack_index}]"
        if not isinstance(rack, dict):
            warnings.append(PrefillWarning(code="invalid_rack", path=path, message="rack must be an object"))
            racks_skipped += 1
            continue
        exclusion = _rack_exclusion(rack)
        if exclusion is not None:
            warnings.append(PrefillWarning(code="excluded_rack", path=path, message=exclusion))
            racks_skipped += 1
            continue
        rack_key, rack_code, identity_error = _rack_identity(rack)
        if rack_key is None:
            warnings.append(PrefillWarning(code="invalid_rack", path=path, message=identity_error or "rack identity is missing"))
            racks_skipped += 1
            continue
        racks_read += 1
        components = rack.get("components", [])
        if not isinstance(components, list):
            warnings.append(PrefillWarning(code="invalid_rack_components", path=f"{path}.components", message="components must be a list"))
            continue
        for component_index, component in enumerate(components):
            components_read += 1
            component_path = f"{path}.components[{component_index}]"
            if not isinstance(component, dict):
                warnings.append(PrefillWarning(code="invalid_component", path=component_path, message="component must be an object"))
                continue
            if component.get("asset_eligible") is False:
                warnings.append(PrefillWarning(code="excluded_component", path=component_path, message="component is marked asset_eligible=false"))
                continue
            role = _text(component.get("role"))
            role_code = _text(component.get("role_code")) or _text(component.get("roleCode"))
            if _EXCLUDED_ROLE_RE.search(role):
                warnings.append(PrefillWarning(code="excluded_component", path=component_path, message="non-device or placeholder component is excluded"))
                continue
            kind, reason = _classify_role(role, role_code)
            if kind is None:
                code = "ambiguous_role" if reason == "ambiguous" else "unsupported_role"
                message = "component role mixes switch and server terms" if reason == "ambiguous" else "component role is not a switch or server"
                warnings.append(PrefillWarning(code=code, path=component_path, message=message))
                continue
            model = _component_model(component, role, role_code)
            if model is None:
                warnings.append(PrefillWarning(code="missing_model", path=component_path, message="component model is required and was not provided"))
                continue
            qty = _component_quantity(component.get("qty"))
            if qty is None:
                warnings.append(PrefillWarning(code="invalid_quantity", path=component_path, message="quantity must be an integer from 1 to 512"))
                continue
            role_key = _normalize(role or role_code)
            model_norm = _normalize(model)
            key = (rack_key, kind, role_key, model_norm)
            existing = groups.get(key)
            if existing is None:
                groups[key] = _Group(kind, role_key, model_norm, qty, model, rack_code)
            else:
                existing.qty += qty
                existing.model = min(existing.model, model)
    devices: list[ConnectionDevice] = []
    counts: dict[DeviceKind, int] = {"switch": 0, "server": 0}
    for key in sorted(groups):
        group = groups[key]
        rack_key = key[0]
        rack_label = group.rack_code or rack_key
        source_ref = f"rack-layout:{rack_key}"
        for index in range(1, group.qty + 1):
            seed = f"{rack_key}|{group.kind}|{group.model_norm}|{group.role_key}|{index}"
            digest = hashlib.sha1(seed.encode("utf-8")).hexdigest()[:20]
            devices.append(ConnectionDevice(
                id=f"plc-{_DEVICE_PREFIX[group.kind]}-{digest}",
                kind=group.kind,
                name=_planning_name(group.model, rack_label, index),
                model=group.model,
                rack_code=group.rack_code,
                source_ref=source_ref,
                notes=None,
                site_added=False,
            ))
            counts[group.kind] += 1
    quality = PrefillQuality(
        racks_read=racks_read,
        racks_skipped=racks_skipped,
        components_read=components_read,
        devices=len(devices),
        switches=counts["switch"],
        servers=counts["server"],
        warnings=len(warnings),
    )
    return ConnectionPrefill(
        source=source,
        document=ConnectionDocument(devices=devices, ports=[], links=[]),
        warnings=warnings,
        quality=quality,
    )
