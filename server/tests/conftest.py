from __future__ import annotations

import os
import shutil
import tempfile
from pathlib import Path

TEST_RUNTIME = tempfile.TemporaryDirectory(prefix="networkfamily-m0-tests-")
TEST_ROOT = Path(TEST_RUNTIME.name)
os.environ["DATABASE_URL"] = "sqlite:///" + str(TEST_ROOT / "test.db")
os.environ["UPLOAD_DIR"] = str(TEST_ROOT / "uploads")
os.environ["APP_ENV"] = "test"
os.environ["APP_SECRET_KEY"] = "test-only-session-secret"
os.environ["APP_COMMIT"] = ""
os.environ["APP_BUILD_TIME"] = ""
os.environ["BOOTSTRAP_ADMIN_USERNAME"] = "admin"
os.environ["BOOTSTRAP_ADMIN_PASSWORD"] = "admin-password"

import pytest
from fastapi.testclient import TestClient

from app.database import Base, engine
from app.main import app

ADMIN_USERNAME = "admin"
ADMIN_PASSWORD = "admin-password"


@pytest.fixture()
def client():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    upload_dir = Path(os.environ["UPLOAD_DIR"])
    if upload_dir.exists():
        shutil.rmtree(upload_dir)
    upload_dir.mkdir(parents=True)
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture()
def admin_login(client):
    response = client.post(
        "/api/v1/auth/login",
        json={"username": ADMIN_USERNAME, "password": ADMIN_PASSWORD},
    )
    assert response.status_code == 200, response.text
    return response.json()


def csrf_headers(login_data):
    return {"X-CSRF-Token": login_data["csrf_token"]}


def create_project(client, login_data, **overrides):
    payload = {"name": "Campus network", "code": "NET-001", "customer": "Example", "site": "Shanghai"}
    payload.update(overrides)
    response = client.post("/api/v1/projects", json=payload, headers=csrf_headers(login_data))
    assert response.status_code == 201, response.text
    return response.json()
