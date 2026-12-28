from __future__ import annotations

from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.constants import ROLE_NAMES


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    username: str
    display_name: str
    roles: List[str]
    status: str
    created_at: datetime
    updated_at: datetime
    last_login_at: Optional[datetime]


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=1, max_length=1024)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=1024)
    new_password: str = Field(min_length=8, max_length=1024)


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    code: Optional[str] = Field(default=None, max_length=100)
    customer: str = Field(default="", max_length=200)
    site: str = Field(default="", max_length=200)
    description: str = ""


class ProjectPatch(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    code: Optional[str] = Field(default=None, max_length=100)
    customer: Optional[str] = Field(default=None, max_length=200)
    site: Optional[str] = Field(default=None, max_length=200)
    description: Optional[str] = None
    status: Optional[str] = None

    @field_validator("status")
    @classmethod
    def valid_status(cls, value: Optional[str]) -> Optional[str]:
        if value is not None and value not in {"active", "archived"}:
            raise ValueError("status must be active or archived")
        return value


class UserCreate(BaseModel):
    username: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=8, max_length=1024)
    display_name: str = Field(default="", max_length=200)
    roles: List[str] = Field(default_factory=lambda: ["viewer"])

    @field_validator("roles")
    @classmethod
    def valid_roles(cls, roles: List[str]) -> List[str]:
        unknown = set(roles) - ROLE_NAMES
        if unknown:
            raise ValueError("unknown roles: " + ", ".join(sorted(unknown)))
        return roles


class UserPatch(BaseModel):
    display_name: Optional[str] = Field(default=None, max_length=200)
    roles: Optional[List[str]] = None
    status: Optional[str] = None

    @field_validator("roles")
    @classmethod
    def valid_roles(cls, roles: Optional[List[str]]) -> Optional[List[str]]:
        if roles is not None:
            unknown = set(roles) - ROLE_NAMES
            if unknown:
                raise ValueError("unknown roles: " + ", ".join(sorted(unknown)))
        return roles

    @field_validator("status")
    @classmethod
    def valid_status(cls, status: Optional[str]) -> Optional[str]:
        if status is not None and status not in {"active", "disabled"}:
            raise ValueError("status must be active or disabled")
        return status


class ProjectOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    code: Optional[str]
    customer: str
    site: str
    description: str
    status: str
    stage: str = "planning"
    created_by_id: str
    created_at: datetime
    updated_at: datetime


class FileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    project_id: Optional[str]
    sha256: str
    filename: str
    size: int
    mime: str
    kind: str
    uploaded_by_id: str
    created_at: datetime


class AuditLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    actor_id: Optional[str]
    action: str
    entity_type: str
    entity_id: Optional[str]
    detail: dict
    ip: Optional[str]
    created_at: datetime


class ProjectVersionCreate(BaseModel):
    name: Optional[str] = Field(default=None, max_length=200)
    notes: str = Field(default="", max_length=4000)
    source_bom_id: Optional[str] = Field(default=None, max_length=100)
    data_hall_id: Optional[str] = Field(default=None, max_length=100)
    layout_json: dict
    asset_rack_json: Optional[dict] = None
    source_bom_json: Optional[dict] = None
    summary_json: Optional[dict] = None


class ProjectVersionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    project_id: str
    version_no: int
    name: str
    notes: str
    stage: str
    source_bom_id: Optional[str]
    data_hall_id: Optional[str]
    layout_json: dict
    asset_rack_json: dict
    source_bom_json: dict
    summary_json: dict
    created_by_id: str
    created_at: datetime
