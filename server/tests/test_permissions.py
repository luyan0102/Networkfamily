from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app
from tests.conftest import csrf_headers, create_project

API = "/api/v1"


def _create_user(client, admin_login, username, roles, password="user-password"):
    response = client.post(
        f"{API}/users",
        json={"username": username, "password": password, "roles": roles},
        headers=csrf_headers(admin_login),
    )
    assert response.status_code == 201, response.text
    return response.json()


def _login(username, password="user-password"):
    client = TestClient(app)
    client.__enter__()
    response = client.post(f"{API}/auth/login", json={"username": username, "password": password})
    assert response.status_code == 200, response.text
    return client, response.json()


def test_admin_has_all_permissions_and_default_users_only_ops(client, admin_login):
    admin_me = client.get(f"{API}/auth/me").json()
    assert {"bom:access", "design:access", "delivery:access", "ops:access", "alerts:operate", "ops:config", "assets:access"} <= set(admin_me["permissions"])

    _create_user(client, admin_login, "plain-viewer", ["viewer"])
    viewer, _ = _login("plain-viewer")
    try:
        perms = set(viewer.get(f"{API}/auth/me").json()["permissions"])
        assert perms == {"ops:access", "alerts:operate"}
        assert viewer.get(f"{API}/ops/monitor").status_code == 200
        assert viewer.get(f"{API}/ops/tacacs/accounts").status_code == 200
        assert viewer.get(f"{API}/projects").status_code == 403
        assert viewer.get(f"{API}/audit-logs").status_code == 403
    finally:
        viewer.__exit__(None, None, None)


def test_ops_role_has_ops_config_but_not_delivery(client, admin_login):
    _create_user(client, admin_login, "ops-user", ["ops"])
    ops, _ = _login("ops-user")
    try:
        perms = set(ops.get(f"{API}/auth/me").json()["permissions"])
        assert {"ops:access", "alerts:operate", "ops:config"} <= perms
        assert "delivery:access" not in perms
    finally:
        ops.__exit__(None, None, None)


def test_role_and_user_level_delivery_grants_are_independent_and_audited(client, admin_login):
    project = create_project(client, admin_login)
    role_user = _create_user(client, admin_login, "planner-delivery", ["planner"])
    single_user = _create_user(client, admin_login, "viewer-delivery", ["viewer"])
    _create_user(client, admin_login, "other-viewer", ["viewer"])

    # Non-grantable permissions are rejected; unknown subjects are 404.
    assert client.post(
        f"{API}/permissions/grants",
        json={"subject_type": "role", "subject_id": "planner", "permission": "bom:access"},
        headers=csrf_headers(admin_login),
    ).status_code == 422
    assert client.post(
        f"{API}/permissions/grants",
        json={"subject_type": "role", "subject_id": "missing-role", "permission": "delivery:access"},
        headers=csrf_headers(admin_login),
    ).status_code == 404

    role_grant = client.post(
        f"{API}/permissions/grants",
        json={"subject_type": "role", "subject_id": "planner", "permission": "delivery:access"},
        headers=csrf_headers(admin_login),
    )
    assert role_grant.status_code == 201, role_grant.text
    user_grant = client.post(
        f"{API}/permissions/grants",
        json={"subject_type": "user", "subject_id": single_user["id"], "permission": "delivery:access"},
        headers=csrf_headers(admin_login),
    )
    assert user_grant.status_code == 201, user_grant.text
    duplicate = client.post(
        f"{API}/permissions/grants",
        json={"subject_type": "user", "subject_id": single_user["id"], "permission": "delivery:access"},
        headers=csrf_headers(admin_login),
    )
    assert duplicate.status_code == 409

    planner, planner_login = _login("planner-delivery")
    viewer, _ = _login("viewer-delivery")
    other, _ = _login("other-viewer")
    try:
        assert "delivery:access" in planner.get(f"{API}/auth/me").json()["permissions"]
        assert planner.get(f"{API}/projects").status_code == 200
        assert planner.get(f"{API}/projects/{project['id']}/placement-plans").status_code == 200
        assert planner.get(f"{API}/projects/{project['id']}/boms").status_code == 403
        assert planner.get(f"{API}/projects/{project['id']}/assets").status_code == 403

        assert "delivery:access" in viewer.get(f"{API}/auth/me").json()["permissions"]
        assert viewer.get(f"{API}/projects").status_code == 200
        assert "delivery:access" not in other.get(f"{API}/auth/me").json()["permissions"]
        assert other.get(f"{API}/projects").status_code == 403
    finally:
        planner.__exit__(None, None, None)
        viewer.__exit__(None, None, None)
        other.__exit__(None, None, None)

    # Revoke user-level grant; user loses delivery access immediately.
    revoked = client.delete(f"{API}/permissions/grants/{user_grant.json()['id']}", headers=csrf_headers(admin_login))
    assert revoked.status_code == 200
    viewer2, _ = _login("viewer-delivery")
    try:
        assert "delivery:access" not in viewer2.get(f"{API}/auth/me").json()["permissions"]
        assert viewer2.get(f"{API}/projects").status_code == 403
    finally:
        viewer2.__exit__(None, None, None)

    grants = client.get(f"{API}/permissions").json()
    assert any(g["subject_type"] == "role" and g["subject_id"] == "planner" for g in grants["grants"])
    assert grants["grantable"] == ["delivery:access", "ops:config"]
    logs = client.get(f"{API}/audit-logs", params={"entity_type": "permission_grant", "limit": 20}).json()["items"]
    assert {entry["action"] for entry in logs} >= {"permission.grant.create", "permission.grant.delete"}


def test_non_admin_cannot_manage_permission_grants(client, admin_login):
    created = _create_user(client, admin_login, "grant-viewer", ["viewer"])
    viewer, viewer_login = _login("grant-viewer")
    try:
        assert viewer.get(f"{API}/permissions").status_code == 403
        response = viewer.post(
            f"{API}/permissions/grants",
            json={"subject_type": "user", "subject_id": created["id"], "permission": "delivery:access"},
            headers=csrf_headers(viewer_login),
        )
        assert response.status_code == 403
    finally:
        viewer.__exit__(None, None, None)
