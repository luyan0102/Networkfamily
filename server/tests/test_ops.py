# noqa: SIZE_OK — the required single test module owns the complete operations contract.
from __future__ import annotations

import importlib.util
import json
from datetime import timedelta, timezone
from pathlib import Path

import pytest

from app.config import settings
from app.services.tacacs_parser import (
    classify_risk,
    parse_log_line,
    parse_tacacs_config,
    parse_timestamp,
)

AUTH_LINE = (
    "2026-12-18 12:51:38 +0800 10.22.11.253\trafaytest\t"
    "M-GigabitEthernet0/0/0\t10.22.59.132\tshell login succeeded"
)
AUTHZ_LINE = (
    "2026-12-18 12:54:58 +0800 10.22.11.253\trafaytest\tvty0\t"
    "10.22.59.132\trafaytest_restricted_admin\tpermit\tshell\t"
    "screen-length disable <cr>"
)
ACCT_LINE = (
    "2026-12-18 12:56:28 +0800 10.22.11.253\trafaytest\tvty0\t"
    "10.22.59.132\tstop\tshell\tdisplay saved-configuration"
)


def test_parse_timestamp_returns_aware_utc_convertible_datetime() -> None:
    parsed = parse_timestamp("2026-12-18 12:51:38 +0800")
    assert parsed.utcoffset() == timedelta(hours=8)
    assert parsed.astimezone(timezone.utc).isoformat() == "2026-12-18T04:51:38+00:00"
    assert parse_timestamp("2026-12-18T04:51:38Z").tzinfo is not None
    with pytest.raises(ValueError):
        parse_timestamp("not-a-time")


@pytest.mark.parametrize(
    ("category", "line", "result", "risk"),
    [
        ("authentication", AUTH_LINE, "success", "info"),
        ("authorization", AUTHZ_LINE, "permit", "info"),
        ("authorization", AUTHZ_LINE.replace("\tpermit\t", "\tdeny\t"), "deny", "warning"),
        ("authorization", AUTHZ_LINE.replace("screen-length disable <cr>", "bash"), "permit", "critical"),
        ("accounting", ACCT_LINE, "stop", "info"),
    ],
)
def test_parse_log_line_classifies_real_samples(category, line, result, risk) -> None:
    event = parse_log_line(category, line, "sample.log")
    assert event is not None
    assert event["event_time"].astimezone(timezone.utc).hour == 4
    assert event["device_ip"] == "10.22.11.253"
    assert event["username"] == "rafaytest"
    assert event["client_ip"] == "10.22.59.132"
    assert event["category"] == category
    assert event["result"] == result
    assert event["risk_level"] == risk
    assert event["source_file"] == "sample.log"
    assert event["raw_line"] == line
    assert event["is_simulation"] is False


def test_parse_log_line_preserves_authorization_profile_and_tabbed_command() -> None:
    line = AUTHZ_LINE.replace("screen-length disable <cr>", "display\tcurrent-configuration")
    event = parse_log_line("authorization", line)
    assert event is not None
    assert event["profile"] == "rafaytest_restricted_admin"
    assert event["service"] == "shell"
    assert event["command"] == "display\tcurrent-configuration"


def test_parse_log_line_rejects_malformed_input() -> None:
    assert parse_log_line("authentication", "") is None
    assert parse_log_line("accounting", "not a tacacs log") is None
    assert parse_log_line("other", AUTH_LINE) is None


def test_classify_risk_prioritizes_critical_command_over_deny() -> None:
    assert classify_risk("sudo reload", "deny") == "critical"
    assert classify_risk("display version", "deny") == "warning"
    assert classify_risk("display version", "permit") == "info"


def test_parse_tacacs_config_extracts_accounts_and_devices() -> None:
    parsed = parse_tacacs_config(
        """
        # TACACS configuration
        profile admin { }
        user netadmin {
            profile = admin
            profile = operator # secondary
        }
        device internal {
            address = 127.0.0.1
        }
        device core-sw {
            address = 127.0.0.1
            address = 10.22.11.253 # management
            address = 10.22.11.254
        }
        """
    )
    assert parsed["accounts"] == [
        {"username": "netadmin", "profiles": ["admin", "operator"], "status": "active"}
    ]
    assert parsed["devices"] == [
        {"name": "internal", "address": "127.0.0.1", "profiles": []},
        {"name": "core-sw", "address": "10.22.11.253, 10.22.11.254", "profiles": []},
    ]


INGEST_URL = "/api/v1/ops/tacacs/ingest"
INGEST_HEADERS = {"X-Ingest-Token": "test-ingest-token"}


def make_event(category="authentication", command="shell login succeeded", **overrides):
    event = {
        "event_time": "2026-12-18T12:51:38+08:00",
        "device_ip": "10.22.11.253",
        "username": "netadmin",
        "port": "vty0",
        "client_ip": "10.22.59.132",
        "profile": "admin",
        "category": category,
        "result": "success" if category == "authentication" else "permit",
        "service": "shell",
        "command": command,
        "risk_level": "info",
        "raw_line": command,
        "source_file": category + ".log",
    }
    event.update(overrides)
    return event


def ingest(client, payload, headers=INGEST_HEADERS):
    return client.post(INGEST_URL, json=payload, headers=headers)


def enable_ingest(monkeypatch) -> None:
    monkeypatch.setattr(settings, "TACACS_INGEST_TOKEN", "test-ingest-token")


def test_ingest_returns_503_when_token_is_unconfigured(client, monkeypatch) -> None:
    monkeypatch.setattr(settings, "TACACS_INGEST_TOKEN", None)
    response = ingest(client, {})
    assert response.status_code == 503
    assert "未配置" in response.json()["detail"]


@pytest.mark.parametrize("headers", [{}, {"X-Ingest-Token": "wrong-token"}])
def test_ingest_rejects_missing_or_wrong_service_token(client, monkeypatch, headers) -> None:
    enable_ingest(monkeypatch)
    response = ingest(client, {}, headers=headers)
    assert response.status_code == 403


def test_ingest_upserts_config_deduplicates_events_and_tracks_authentication(
    client, admin_login, monkeypatch
) -> None:
    enable_ingest(monkeypatch)
    events = [
        make_event(),
        make_event(
            category="authorization",
            result="permit",
            command="bash",
            risk_level="critical",
            event_time="2026-12-18T12:54:58+08:00",
        ),
    ]
    payload = {
        "accounts": [{"username": "netadmin", "profiles": ["admin"]}],
        "devices": [{"name": "core-sw", "address": "10.22.11.253"}],
        "events": events + [make_event(event_time="invalid")],
    }
    first = ingest(client, payload)
    assert first.status_code == 200, first.text
    assert first.json() == {
        "accounts_upserted": 1,
        "devices_upserted": 1,
        "events_inserted": 2,
        "events_duplicate": 0,
        "events_skipped": 1,
        "errors": first.json()["errors"],
    }
    assert len(first.json()["errors"]) == 1

    repeated = ingest(client, payload)
    assert repeated.status_code == 200
    assert repeated.json()["events_inserted"] == 0
    assert repeated.json()["events_duplicate"] == 2
    assert repeated.json()["events_skipped"] == 1

    accounts = client.get("/api/v1/ops/tacacs/accounts")
    assert accounts.status_code == 200
    assert accounts.json()["total"] == 1
    account = accounts.json()["items"][0]
    assert account["username"] == "netadmin"
    assert account["profiles"] == ["admin"]
    assert account["last_auth_result"] == "success"
    assert account["last_auth_at"].startswith("2026-12-18T04:51:38")


def test_event_filters_pagination_and_summary(client, admin_login, monkeypatch) -> None:
    enable_ingest(monkeypatch)
    events = [
        make_event(),
        make_event(
            category="authorization", command="bash", risk_level="critical",
            event_time="2026-12-18T12:54:58+08:00",
        ),
        make_event(
            category="authorization", result="deny", command="display current-configuration",
            risk_level="warning", event_time="2026-12-18T12:55:58+08:00",
        ),
    ]
    response = ingest(client, {"events": events})
    assert response.status_code == 200, response.text

    category = client.get("/api/v1/ops/tacacs/events?category=authorization")
    assert category.status_code == 200
    assert category.json()["total"] == 2
    critical = client.get("/api/v1/ops/tacacs/events?risk_level=critical&q=bash")
    assert critical.json()["total"] == 1
    assert critical.json()["items"][0]["command"] == "bash"
    page = client.get("/api/v1/ops/tacacs/events?category=authorization&limit=1&offset=1")
    assert page.json()["total"] == 2
    assert page.json()["limit"] == 1
    assert page.json()["offset"] == 1
    assert page.json()["items"][0]["command"] == "bash"

    summary = client.get("/api/v1/ops/tacacs/summary")
    assert summary.status_code == 200
    assert summary.json()["events"] == 3
    assert summary.json()["accounts"] == 0
    assert summary.json()["by_risk"] == {"critical": 1, "high": 0, "warning": 1, "info": 1}
    assert summary.json()["by_category"] == {
        "authentication": 1, "authorization": 2, "accounting": 0
    }
    assert summary.json()["last_event_at"].startswith("2026-12-18T04:55:58")


@pytest.mark.parametrize(
    "path",
    ["/api/v1/ops/tacacs/accounts", "/api/v1/ops/tacacs/events",
     "/api/v1/ops/tacacs/summary", "/api/v1/ops/monitor"],
)
def test_ops_reads_require_authentication(client, path) -> None:
    assert client.get(path).status_code == 401


def test_monitor_reports_deferred_nightingale_jump_url(client, admin_login, monkeypatch) -> None:
    monkeypatch.setattr(settings, "NIGHTINGALE_BASE_URL", "https://night.example")
    response = client.get("/api/v1/ops/monitor")
    assert response.status_code == 200
    body = response.json()
    assert body["provider"] == "nightingale"
    assert body["configured"] is True and body["base_url"] == "https://night.example"
    assert body["dashboards_url"] == "https://night.example/dashboards?ids=1&isLeaf=true"
    assert body["api_configured"] is False and body["status"] == "deferred"


def test_monitor_reports_unconfigured_nightingale(client, admin_login, monkeypatch) -> None:
    monkeypatch.setattr(settings, "NIGHTINGALE_BASE_URL", None)
    response = client.get("/api/v1/ops/monitor")
    assert response.status_code == 200
    assert response.json()["configured"] is False
    assert response.json()["dashboards_url"] is None


def load_collector():
    path = Path(__file__).resolve().parents[2] / "scripts" / "tacacs_collector.py"
    if not path.exists():
        pytest.skip("tacacs_collector.py runs on the host and is not included in the API image")
    spec = importlib.util.spec_from_file_location("nf_tacacs_collector", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_collector_parse_functions_match_log_contract() -> None:
    collector = load_collector()
    auth = collector.parse_auth_line(AUTH_LINE)
    authz = collector.parse_authz_line(AUTHZ_LINE)
    acct = collector.parse_acct_line(ACCT_LINE)
    assert auth["result"] == "success"
    assert auth["category"] == "authentication"
    assert authz["profile"] == "rafaytest_restricted_admin"
    assert authz["command"] == "screen-length disable <cr>"
    assert acct["result"] == "stop"
    assert acct["category"] == "accounting"
    config = collector.parse_config("user netadmin { profile = admin }\ndevice internal { address = 127.0.0.1 }")
    assert config["accounts"][0]["username"] == "netadmin"
    assert config["devices"][0]["name"] == "internal"


def test_collector_posts_payload_and_advances_only_complete_lines(tmp_path, monkeypatch) -> None:
    collector = load_collector()
    log_dir = tmp_path / "logs"
    log_dir.mkdir()
    partial = AUTH_LINE.replace("12:51:38", "12:52:38")
    (log_dir / "authentication.log").write_bytes((AUTH_LINE + "\n" + partial).encode())
    config_path = tmp_path / "tac_plus-ng.cfg"
    config_path.write_text("user netadmin { profile = admin }\ndevice core { address = 10.22.11.253 }\n")
    state_path = tmp_path / "private" / "state.json"
    requests = []

    class Response:
        status = 200

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    def fake_urlopen(request, timeout):
        requests.append((request, timeout))
        return Response()

    monkeypatch.setattr(collector.urllib.request, "urlopen", fake_urlopen)
    args = [
        "--once", "--api-url", "http://api.example", "--token", "secret",
        "--log-dir", str(log_dir), "--config", str(config_path), "--state", str(state_path),
    ]
    assert collector.main(args) == 0
    first = json.loads(requests[0][0].data)
    assert requests[0][0].full_url == "http://api.example/api/v1/ops/tacacs/ingest"
    assert requests[0][1] == 30
    assert len(first["events"]) == 1
    assert len(first["accounts"]) == 1
    assert len(first["devices"]) == 1
    assert json.loads(state_path.read_text())["files"]["authentication.log"]["offset"] == len(
        (AUTH_LINE + "\n").encode()
    )

    with (log_dir / "authentication.log").open("ab") as stream:
        stream.write(b"\n")
    assert collector.main(args) == 0
    second = json.loads(requests[1][0].data)
    assert len(second["events"]) == 1
    assert second["events"][0]["event_time"].startswith("2026-12-18T04:52:38")

    assert collector.main(args) == 0
    assert json.loads(requests[2][0].data)["events"] == []


def test_collector_dry_run_needs_no_token_and_does_not_write_state(tmp_path, capsys) -> None:
    collector = load_collector()
    log_dir = tmp_path / "logs"
    log_dir.mkdir()
    (log_dir / "accounting.log").write_text(ACCT_LINE + "\n")
    state_path = tmp_path / "state.json"
    result = collector.main([
        "--once", "--dry-run", "--token", "", "--log-dir", str(log_dir),
        "--config", str(tmp_path / "missing.cfg"), "--state", str(state_path),
    ])
    assert result == 0
    assert not state_path.exists()
    assert "events=1" in capsys.readouterr().out


def test_collector_read_batch_respects_event_budget(tmp_path) -> None:
    collector = load_collector()
    log_dir = tmp_path / "logs"
    log_dir.mkdir()
    second_line = AUTH_LINE.replace("12:51:38", "12:53:38")
    (log_dir / "authentication.log").write_bytes((AUTH_LINE + "\n" + second_line + "\n").encode())
    events, state = collector.read_new_events(log_dir, {"files": {}}, max_events=1, max_bytes=1024 * 1024)
    assert len(events) == 1
    assert state["files"]["authentication.log"]["offset"] == len((AUTH_LINE + "\n").encode())
    more, state2 = collector.read_new_events(log_dir, state, max_events=1, max_bytes=1024 * 1024)
    assert len(more) == 1
    assert more[0]["event_time"].hour == 4
    assert state2["files"]["authentication.log"]["offset"] == len((AUTH_LINE + "\n" + second_line + "\n").encode())
