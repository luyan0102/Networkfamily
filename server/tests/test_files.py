from __future__ import annotations

import hashlib
from pathlib import Path

from app.config import settings
from tests.conftest import create_project, csrf_headers


def test_file_upload_list_download_and_checksum(client, admin_login, monkeypatch):
    project = create_project(client, admin_login)
    content = b"NetworkFamily M0 file\n"
    expected_digest = hashlib.sha256(content).hexdigest()
    uploaded = client.post(
        "/api/v1/projects/" + project["id"] + "/files",
        files={"file": ("notes.txt", content, "text/plain")},
        data={"kind": "document"},
        headers=csrf_headers(admin_login),
    )
    assert uploaded.status_code == 201, uploaded.text
    item = uploaded.json()
    assert item["sha256"] == expected_digest
    assert item["size"] == len(content)
    assert item["kind"] == "document"
    expected_path = (
        Path(settings.UPLOAD_DIR).resolve()
        / project["id"]
        / expected_digest[:2]
        / (expected_digest + ".txt")
    )
    assert expected_path.read_bytes() == content

    listed = client.get("/api/v1/projects/" + project["id"] + "/files")
    assert listed.status_code == 200
    assert [entry["id"] for entry in listed.json()["items"]] == [item["id"]]
    downloaded = client.get("/api/v1/files/" + item["id"] + "/download")
    assert downloaded.status_code == 200
    assert downloaded.content == content
    assert "notes.txt" in downloaded.headers["content-disposition"]

    empty = client.post(
        "/api/v1/projects/" + project["id"] + "/files",
        files={"file": ("empty.txt", b"", "text/plain")},
        headers=csrf_headers(admin_login),
    )
    assert empty.status_code == 400

    monkeypatch.setattr(settings, "MAX_UPLOAD_MB", 0)
    too_large = client.post(
        "/api/v1/projects/" + project["id"] + "/files",
        files={"file": ("large.txt", b"x", "text/plain")},
        headers=csrf_headers(admin_login),
    )
    assert too_large.status_code == 413
