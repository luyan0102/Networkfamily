from __future__ import annotations

import hashlib
import os
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from fastapi import HTTPException, Request, UploadFile
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.config import settings
from app.models import StoredFile


@dataclass(frozen=True)  # noqa: SLOTS_OK - Python 3.9 compatibility
class ProjectUpload:
    """One streaming upload and its already-authorized persistence context."""

    db: Session
    project_id: str
    actor_id: str
    request: Request
    file: UploadFile
    kind: str
    validator: Callable[[Path], None] | None = None


async def store_project_upload(upload: ProjectUpload) -> StoredFile:
    """Persist checked bytes under the project/content digest and audit one file row."""
    upload_root = Path(settings.UPLOAD_DIR).resolve()
    project_dir = upload_root / upload.project_id
    project_dir.mkdir(parents=True, exist_ok=True)
    temporary_path = project_dir / (".upload-" + uuid.uuid4().hex)
    checksum = hashlib.sha256()
    size = 0
    maximum_size = settings.MAX_UPLOAD_MB * 1024 * 1024
    try:
        with temporary_path.open("wb") as output:
            while True:
                chunk = await upload.file.read(1024 * 1024)
                if not chunk:
                    break
                size += len(chunk)
                if size > maximum_size:
                    raise HTTPException(status_code=413, detail="File exceeds maximum upload size")
                checksum.update(chunk)
                output.write(chunk)
        if size == 0:
            raise HTTPException(status_code=400, detail="Empty files are not allowed")
        if upload.validator is not None:
            upload.validator(temporary_path)
        digest = checksum.hexdigest()
        filename = Path(upload.file.filename or "upload").name[:255]
        if not filename:
            filename = "upload"
        final_path = project_dir / digest[:2] / (digest + Path(filename).suffix)
        final_path.parent.mkdir(parents=True, exist_ok=True)
        os.replace(str(temporary_path), str(final_path))
        stored_file = StoredFile(
            project_id=upload.project_id, sha256=digest, filename=filename, size=size,
            mime=upload.file.content_type or "application/octet-stream", kind=upload.kind,
            storage_path=str(final_path), uploaded_by_id=upload.actor_id,
        )
        upload.db.add(stored_file)
        upload.db.flush()
        write_audit(
            upload.db, actor_id=upload.actor_id, action="file.upload", entity_type="file",
            entity_id=stored_file.id,
            detail={"project_id": upload.project_id, "filename": filename, "sha256": digest, "size": size},
            request=upload.request,
        )
        upload.db.commit()
        upload.db.refresh(stored_file)
        return stored_file
    finally:
        await upload.file.close()
        if temporary_path.exists():
            temporary_path.unlink()
