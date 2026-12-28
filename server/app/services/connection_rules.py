from __future__ import annotations

from collections.abc import Sequence
from typing import Final, Optional

from app.services.connection_contract import (
    ConnectionDevice,
    ConnectionDocument,
    ConnectionLink,
    ConnectionPort,
    DocumentValidationError,
    ImplementationDocument,
    JsonMap,
    ValidationIssue,
)

PORT_DEVICE_KIND: Final = {"switch_port": "switch", "nic_port": "server"}
COLLECTIONS: Final = ("devices", "ports", "links")


def _issue(code: str, path: str, message: str) -> ValidationIssue:
    return ValidationIssue(code=code, path=path, message=message)


def _index_devices(items: Sequence[ConnectionDevice], issues: list[ValidationIssue]) -> dict[str, ConnectionDevice]:
    indexed: dict[str, ConnectionDevice] = {}
    for offset, item in enumerate(items):
        path = f"devices[{offset}]"
        if not item.name:
            issues.append(_issue("required", path + ".name", "设备名称必填"))
        if item.id in indexed:
            issues.append(_issue("duplicate", path + ".id", f"duplicate device ID: {item.id}"))
        else:
            indexed[item.id] = item
    return indexed


def _index_ports(
    items: Sequence[ConnectionPort], devices: dict[str, ConnectionDevice], issues: list[ValidationIssue]
) -> dict[str, ConnectionPort]:
    indexed: dict[str, ConnectionPort] = {}
    for offset, port in enumerate(items):
        path = f"ports[{offset}]"
        if not port.name:
            issues.append(_issue("required", path + ".name", "端口名称必填"))
        if port.id in indexed:
            issues.append(_issue("duplicate", path + ".id", f"duplicate port ID: {port.id}"))
            continue
        indexed[port.id] = port
        device = devices.get(port.device_id)
        if device is None:
            issues.append(_issue("reference", path + ".device_id", "端口设备不存在"))
            continue
        if device.kind != PORT_DEVICE_KIND[port.role]:
            issues.append(_issue("kind_mismatch", path + ".role", "端口角色与设备类型不匹配"))
        if port.role == "switch_port" and port.nic_id is not None:
            issues.append(_issue("nic_forbidden", path + ".nic_id", "nic_id is only valid for nic_port"))
    return indexed


def _validate_link(
    link: ConnectionLink,
    path: str,
    devices: dict[str, ConnectionDevice],
    ports: dict[str, ConnectionPort],
    whole_ports: dict[str, str],
    lane_usage: dict[tuple[str, int], str],
    issues: list[ValidationIssue],
) -> None:
    if not link.name:
        issues.append(_issue("required", path + ".name", "连线名称必填"))
    if link.a.device_id == link.b.device_id:
        issues.append(_issue("self_link", path, "a link must connect different devices"))
    for side in ("a", "b"):
        endpoint = getattr(link, side)
        endpoint_path = f"{path}.{side}"
        device = devices.get(endpoint.device_id)
        port = ports.get(endpoint.port_id)
        if device is None:
            issues.append(_issue("reference", endpoint_path + ".device_id", "端点设备不存在"))
        if port is None:
            issues.append(_issue("reference", endpoint_path + ".port_id", "端点端口不存在"))
        if device is not None and port is not None and port.device_id != device.id:
            issues.append(_issue("mismatch", endpoint_path + ".port_id", "端口不属于所选设备"))
        expected = "server" if link.kind == "server_access" and side == "a" else "switch"
        if device is not None and device.kind != expected:
            issues.append(_issue("kind", endpoint_path + ".device_id", f"{side.upper()} 端必须是 {expected}"))
        if port is None:
            continue
        lane = endpoint.lane
        if lane is not None and (lane < 1 or lane > port.breakout_lanes):
            issues.append(_issue("lane", endpoint_path + ".lane", f"lane 必须为 1-{port.breakout_lanes} 的整数，整口连接请留空"))
            continue
        if lane is None:
            owner = whole_ports.get(port.id)
            if owner is None:
                owner = next((link_id for (port_id, _), link_id in lane_usage.items() if port_id == port.id), None)
            if owner is not None:
                issues.append(_issue("port_conflict", endpoint_path + ".lane", f"whole-port conflict with {owner}"))
            else:
                whole_ports[port.id] = link.id
        else:
            owner = whole_ports.get(port.id)
            if owner is not None:
                issues.append(_issue("port_conflict", endpoint_path + ".lane", f"whole-port conflict with {owner}"))
            elif (port.id, lane) in lane_usage:
                issues.append(_issue("port_conflict", endpoint_path + ".lane", f"lane conflict with {lane_usage[port.id, lane]}"))
            else:
                lane_usage[port.id, lane] = link.id


def validate_document(document: ConnectionDocument) -> None:
    issues: list[ValidationIssue] = []
    devices = _index_devices(document.devices, issues)
    ports = _index_ports(document.ports, devices, issues)
    whole_ports: dict[str, str] = {}
    lane_usage: dict[tuple[str, int], str] = {}
    seen_links: set[str] = set()
    for offset, link in enumerate(document.links):
        path = f"links[{offset}]"
        if link.id in seen_links:
            issues.append(_issue("duplicate", path + ".id", f"duplicate link ID: {link.id}"))
        seen_links.add(link.id)
        _validate_link(link, path, devices, ports, whole_ports, lane_usage, issues)
    if issues:
        raise DocumentValidationError(issues)


def validate_implementation(document: ConnectionDocument, implementation: ImplementationDocument) -> None:
    link_ids = {item.id for item in document.links}
    issues: list[ValidationIssue] = []
    for link_id in implementation.links:
        if link_id not in link_ids:
            issues.append(_issue("unknown_link", f"links.{link_id}", "implementation link does not exist in the revision"))
    if issues:
        raise DocumentValidationError(issues)


def compare_documents(reference: ConnectionDocument, current: ConnectionDocument) -> JsonMap:
    differences: list[JsonMap] = []
    counts = {"devices": 0, "ports": 0, "links": 0}
    for collection in COLLECTIONS:
        before = {item["id"]: item for item in reference.model_dump(mode="json")[collection]}
        after = {item["id"]: item for item in current.model_dump(mode="json")[collection]}
        for item_id in sorted(set(before) | set(after)):
            if before.get(item_id) != after.get(item_id):
                differences.append({
                    "collection": collection,
                    "id": item_id,
                    "before": before.get(item_id),
                    "after": after.get(item_id),
                })
                counts[collection] += 1
    matched = not differences
    return {
        "valid": matched,
        "equal": matched,
        "mismatch_count": len(differences),
        "differences": differences,
        "summary": counts,
    }
