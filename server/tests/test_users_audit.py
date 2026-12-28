from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app
from tests.conftest import create_project, csrf_headers


def test_admin_user_management_and_auditor_access(client, admin_login):
    created = client.post(
        "/api/v1/users",
        json={
            "username": "auditor",
            "password": "auditor-password",
            "display_name": "Audit User",
            "roles": ["auditor"],
        },
        headers=csrf_headers(admin_login),
    )
    assert created.status_code == 201
    user_id = created.json()["id"]
    updated = client.patch(
        "/api/v1/users/" + user_id,
        json={"display_name": "Read Only", "roles": ["viewer"], "status": "disabled"},
        headers=csrf_headers(admin_login),
    )
    assert updated.status_code == 200
    assert updated.json()["status"] == "disabled"
    assert updated.json()["display_name"] == "Read Only"
    users = client.get("/api/v1/users")
    assert users.status_code == 200
    assert users.json()["total"] == 2

    disabled_login = client.post(
        "/api/v1/auth/login", json={"username": "auditor", "password": "auditor-password"}
    )
    assert disabled_login.status_code == 401


def test_audit_logs_filters_and_rbac(client, admin_login):
    project = create_project(client, admin_login)
    client.patch(
        "/api/v1/projects/" + project["id"],
        json={"name": "Audited project"},
        headers=csrf_headers(admin_login),
    )
    logs = client.get("/api/v1/audit-logs?entity_type=project&limit=20")
    assert logs.status_code == 200
    assert logs.json()["total"] == 2
    assert {entry["action"] for entry in logs.json()["items"]} == {
        "project.create",
        "project.update",
    }
    login_logs = client.get("/api/v1/audit-logs?action=auth.login")
    assert login_logs.json()["total"] == 1

    auditor = client.post(
        "/api/v1/users",
        json={"username": "auditor", "password": "auditor-password", "roles": ["auditor"]},
        headers=csrf_headers(admin_login),
    )
    assert auditor.status_code == 201
    with TestClient(app) as auditor_client:
        login = auditor_client.post(
            "/api/v1/auth/login", json={"username": "auditor", "password": "auditor-password"}
        )
        assert login.status_code == 200
        assert auditor_client.get("/api/v1/audit-logs").status_code == 403
        denied = auditor_client.post(
            "/api/v1/users",
            json={"username": "not-allowed", "password": "not-allowed-password"},
            headers=csrf_headers(login.json()),
        )
        assert denied.status_code == 403
