from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app
from tests.conftest import create_project, csrf_headers


def test_project_crud_pagination_and_permissions(client, admin_login):
    created = create_project(client, admin_login)
    second = create_project(client, admin_login, name="Second", code="NET-002")

    listing = client.get("/api/v1/projects?limit=1&offset=0")
    assert listing.status_code == 200
    assert listing.json()["total"] == 2
    assert len(listing.json()["items"]) == 1
    fetched = client.get("/api/v1/projects/" + created["id"])
    assert fetched.status_code == 200
    assert fetched.json()["name"] == "Campus network"

    updated = client.patch(
        "/api/v1/projects/" + created["id"],
        json={"name": "Updated network", "description": "M0 test"},
        headers=csrf_headers(admin_login),
    )
    assert updated.status_code == 200
    assert updated.json()["name"] == "Updated network"

    viewer = client.post(
        "/api/v1/users",
        json={"username": "viewer", "password": "viewer-password", "roles": ["viewer"]},
        headers=csrf_headers(admin_login),
    )
    assert viewer.status_code == 201
    with TestClient(app) as viewer_client:
        login = viewer_client.post(
            "/api/v1/auth/login", json={"username": "viewer", "password": "viewer-password"}
        )
        assert login.status_code == 200
        viewer_csrf = csrf_headers(login.json())
        denied = viewer_client.post(
            "/api/v1/projects", json={"name": "Forbidden"}, headers=viewer_csrf
        )
        assert denied.status_code == 403
        assert viewer_client.get("/api/v1/projects/" + created["id"]).status_code == 403
        assert viewer_client.get("/api/v1/projects").status_code == 403
        archive_denied = viewer_client.delete(
            "/api/v1/projects/" + created["id"], headers=viewer_csrf
        )
        assert archive_denied.status_code == 403

    archived = client.delete(
        "/api/v1/projects/" + second["id"], headers=csrf_headers(admin_login)
    )
    assert archived.status_code == 200
    assert archived.json()["status"] == "archived"
    duplicate = client.post(
        "/api/v1/projects",
        json={"name": "Duplicate", "code": "NET-001"},
        headers=csrf_headers(admin_login),
    )
    assert duplicate.status_code == 409


def test_audit_log_ignores_untrusted_forwarded_client_ip(client, admin_login):
    headers = {**csrf_headers(admin_login), "X-Forwarded-For": "203.0.113.9, 10.0.0.5"}
    created = client.post(
        "/api/v1/projects",
        json={"name": "Forwarded audit", "code": "NET-FWD"},
        headers=headers,
    )
    assert created.status_code == 201, created.text
    logs = client.get("/api/v1/audit-logs", params={"action": "project.create", "limit": 10}).json()["items"]
    entry = next(item for item in logs if item["entity_id"] == created.json()["id"])
    assert entry["ip"] != "203.0.113.9"
    assert entry["ip"] == "testclient"
