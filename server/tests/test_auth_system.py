from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app
from tests.conftest import ADMIN_PASSWORD, ADMIN_USERNAME, csrf_headers


def test_health_readiness_and_version(client):
    assert client.get("/healthz").json() == {"status": "ok"}
    assert client.get("/readyz").json() == {"status": "ready"}
    version = client.get("/api/version")
    assert version.status_code == 200
    assert version.json() == {
        "name": "networkfamily",
        "version": "0.1.0",
        "commit": "",
        "buildTime": "",
        "env": "test",
    }


def test_login_wrong_password_and_me(client, admin_login):
    assert admin_login["user"]["username"] == ADMIN_USERNAME
    assert "admin" in admin_login["user"]["roles"]
    assert admin_login["csrf_token"]
    assert client.get("/api/v1/auth/me").status_code == 200
    me = client.get("/api/v1/auth/me").json()
    assert me["csrf_token"] == admin_login["csrf_token"]
    assert "projects:write" in me["permissions"]

    with TestClient(app) as anonymous:
        assert anonymous.get("/api/v1/auth/me").status_code == 401
        wrong = anonymous.post(
            "/api/v1/auth/login",
            json={"username": ADMIN_USERNAME, "password": "wrong-password"},
        )
        assert wrong.status_code == 401


def test_csrf_required_for_cookie_authenticated_unsafe_requests(client, admin_login):
    payload = {"name": "CSRF test"}
    missing = client.post("/api/v1/projects", json=payload)
    assert missing.status_code == 403
    incorrect = client.post(
        "/api/v1/projects", json=payload, headers={"X-CSRF-Token": "incorrect"}
    )
    assert incorrect.status_code == 403
    valid = client.post("/api/v1/projects", json=payload, headers=csrf_headers(admin_login))
    assert valid.status_code == 201


def test_change_password(client, admin_login):
    wrong = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "wrong", "new_password": "new-password"},
        headers=csrf_headers(admin_login),
    )
    assert wrong.status_code == 401
    changed = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": ADMIN_PASSWORD, "new_password": "new-password"},
        headers=csrf_headers(admin_login),
    )
    assert changed.status_code == 200
    assert client.get("/api/v1/auth/me").status_code == 401, "password change must revoke existing sessions"
    old_login = client.post(
        "/api/v1/auth/login", json={"username": ADMIN_USERNAME, "password": ADMIN_PASSWORD}
    )
    assert old_login.status_code == 401
    new_login = client.post(
        "/api/v1/auth/login", json={"username": ADMIN_USERNAME, "password": "new-password"}
    )
    assert new_login.status_code == 200
    fresh = new_login.json()
    logged_out = client.post("/api/v1/auth/logout", headers=csrf_headers(fresh))
    assert logged_out.status_code == 200
    assert client.get("/api/v1/auth/me").status_code == 401
