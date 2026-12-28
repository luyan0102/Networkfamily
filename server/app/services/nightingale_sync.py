from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import httpx

from app.config import settings


def fetch_nightingale_alerts() -> list[dict[str, Any]]:
    base = (settings.NIGHTINGALE_BASE_URL or "").rstrip("/")
    token = settings.NIGHTINGALE_API_TOKEN
    if not base:
        raise ValueError("Nightingale base_url 未配置")
    if not token:
        raise ValueError("Nightingale API Token 未配置")
    path = settings.NIGHTINGALE_ALERT_PATH if settings.NIGHTINGALE_ALERT_PATH.startswith("/") else "/" + settings.NIGHTINGALE_ALERT_PATH
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
    with httpx.Client(timeout=settings.NIGHTINGALE_TIMEOUT_SECONDS) as client:
        response = client.get(base + path, headers=headers)
        response.raise_for_status()
        payload = response.json()
    data = payload
    if isinstance(payload, dict):
        for key in ("data", "items", "alerts", "list"):
            if isinstance(payload.get(key), list):
                data = payload[key]
                break
        else:
            if isinstance(payload.get("data"), dict):
                inner = payload["data"]
                for key in ("items", "alerts", "list", "total"):  # noqa: E501
                    if isinstance(inner.get(key), list):
                        data = inner[key]
                        break
    if not isinstance(data, list):
        raise ValueError("Nightingale 告警响应不是列表")
    return [item for item in data if isinstance(item, dict)]


def _severity(value: Any) -> str:
    text = str(value if value is not None else "").strip().lower()
    if text in {"critical", "high", "warning", "info"}:
        return text
    if text in {"1", "p1", "fatal", "emergency", "disaster"}:
        return "critical"
    if text in {"2", "p2", "major", "error"}:
        return "high"
    if text in {"3", "p3", "minor", "warn"}:
        return "warning"
    return "info"


def normalize_nightingale_alert(item: dict[str, Any]) -> dict[str, Any]:
    tags = item.get("tags") if isinstance(item.get("tags"), dict) else {}
    tags_map = item.get("tags_map") if isinstance(item.get("tags_map"), dict) else {}
    def pick(*keys: str) -> Any:
        for key in keys:
            value = item.get(key)
            if value not in (None, ""):
                return value
            if key in tags:
                return tags[key]
            if key in tags_map:
                return tags_map[key]
        return ""
    external = str(pick("id", "alert_id", "fingerprint", "hash") or "")
    title = str(pick("title", "name", "rule_name", "alertname") or "Nightingale 告警")
    message = str(pick("message", "description", "summary", "annotations") or "")
    device_ip = str(pick("device_ip", "ip", "host", "target_ip", "ident") or "")
    occurred = pick("first_trigger_time", "trigger_time", "starts_at", "timestamp", "created_at") or ""
    return {
        "source": "nightingale", "external_id": external, "severity": _severity(pick("severity", "level", "priority")),
        "title": title[:300], "message": message, "device_ip": device_ip[:100],
        "device_id": str(pick("device_id", "node_id") or "")[:200], "rack_code": str(pick("rack_code", "rack") or "")[:100],
        "asset_no": str(pick("asset_no", "asset") or "")[:200], "link_id": str(pick("link_id", "link") or "")[:200],
        "occurred_at": str(occurred) if occurred else "",
        "raw_json": item,
    }
