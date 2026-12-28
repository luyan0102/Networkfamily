from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime
from typing import Annotated, Final, Literal, Optional
from typing_extensions import TypeAlias

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

StableId = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
RecordId = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=32)]
PlanName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
NameText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
ModelText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)]
RackCodeText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)]
SourceText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
SpeedText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)]
MediaText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
NotesText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=5000)]
DescriptionText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=5000)]

JsonValue: TypeAlias = "None | bool | int | float | str | list[JsonValue] | dict[str, JsonValue]"
JsonMap: TypeAlias = "dict[str, JsonValue]"
CONNECTION_PORTS_MAX: Final = 50000


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)


class ConnectionDevice(StrictModel):
    id: StableId
    kind: Literal["switch", "server"]
    name: NameText = ""
    model: Optional[ModelText] = None
    rack_code: Optional[RackCodeText] = None
    source_ref: Optional[SourceText] = None
    notes: Optional[NotesText] = None
    site_added: Optional[bool] = None


class ConnectionPort(StrictModel):
    id: StableId
    device_id: StableId
    name: NameText = ""
    role: Literal["switch_port", "nic_port"]
    nic_id: Optional[StableId] = None
    speed: Optional[SpeedText] = None
    breakout_lanes: int = Field(default=1, ge=1, le=1024)


class ConnectionEndpoint(StrictModel):
    device_id: StableId
    port_id: StableId
    lane: Optional[int] = Field(default=None, ge=1, le=1024)


class ConnectionLink(StrictModel):
    id: StableId
    name: NameText = ""
    kind: Literal["switch_interconnect", "server_access"]
    a: ConnectionEndpoint
    b: ConnectionEndpoint
    media: Optional[MediaText] = None
    notes: Optional[NotesText] = None
    source: Optional[SourceText] = None


class ConnectionDocument(StrictModel):
    devices: list[ConnectionDevice] = Field(max_length=10000)
    ports: list[ConnectionPort] = Field(max_length=CONNECTION_PORTS_MAX)
    links: list[ConnectionLink] = Field(max_length=100000)


class LockRequest(StrictModel):
    """Canonical expected_lock_version with an unambiguous legacy alias resolver."""

    expected_lock_version: Optional[int] = Field(default=None, ge=0, le=1000000000)
    lock_version: Optional[int] = Field(default=None, ge=0, le=1000000000)

    @model_validator(mode="after")
    def resolve_expected_lock(self) -> "LockRequest":
        if (
            self.expected_lock_version is not None
            and self.lock_version is not None
            and self.expected_lock_version != self.lock_version
        ):
            raise ValueError("expected_lock_version and lock_version conflict")
        if self.expected_lock_version is None and self.lock_version is None:
            raise ValueError("expected_lock_version is required")
        return self

    @property
    def resolved_lock_version(self) -> int:
        if self.expected_lock_version is not None:
            return self.expected_lock_version
        if self.lock_version is not None:
            return self.lock_version
        raise ValueError("expected_lock_version is required")


class ConnectionPlanCreate(StrictModel):
    name: PlanName
    description: DescriptionText = ""


class ConnectionPlanPatch(LockRequest):
    name: Optional[PlanName] = None
    description: Optional[DescriptionText] = None


class RevisionCreate(StrictModel):
    document: Optional[ConnectionDocument] = None
    document_json: Optional[ConnectionDocument] = None
    parent_revision_id: Optional[RecordId] = None
    source_revision_id: Optional[RecordId] = None
    notes: NotesText = ""
    reference_bom_id: Optional[RecordId] = None
    reference_placement_id: Optional[RecordId] = None
    reference_asset_file_id: Optional[RecordId] = None

    @model_validator(mode="after")
    def resolve_aliases(self) -> "RevisionCreate":
        if (
            self.document is not None
            and self.document_json is not None
            and self.document != self.document_json
        ):
            raise ValueError("document and document_json conflict")
        if (
            self.parent_revision_id is not None
            and self.source_revision_id is not None
            and self.parent_revision_id != self.source_revision_id
        ):
            raise ValueError("parent_revision_id and source_revision_id conflict")
        return self

    @property
    def resolved_document(self) -> Optional[ConnectionDocument]:
        return self.document if self.document is not None else self.document_json

    @property
    def resolved_source_revision_id(self) -> Optional[str]:
        return self.parent_revision_id if self.parent_revision_id is not None else self.source_revision_id


class RevisionPatch(LockRequest):
    document: Optional[ConnectionDocument] = None
    notes: Optional[NotesText] = None
    reference_asset_file_id: Optional[RecordId] = None


class VersionLock(LockRequest):
    pass


ImplementationStatus = Literal["pending", "in_progress", "installed", "verified", "blocked"]


class ImplementationLink(StrictModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=False)

    install_status: Optional[ImplementationStatus] = None
    cable_ref: Optional[NameText] = None
    installed_by: Optional[NameText] = None
    installed_at: Optional[datetime] = None
    verified_by: Optional[NameText] = None
    verified_at: Optional[datetime] = None
    notes: Optional[NotesText] = None
    actual_a_port: Optional[NameText] = None
    actual_b_port: Optional[NameText] = None
    module_a_serial: Optional[NameText] = None
    module_b_serial: Optional[NameText] = None


class ImplementationDocument(StrictModel):
    links: dict[StableId, ImplementationLink] = Field(max_length=100000)


class ImplementationUpdate(LockRequest):
    document: ImplementationDocument


class ReviewRequest(StrictModel):
    reference_json: Optional[ConnectionDocument] = None
    reference_document: Optional[ConnectionDocument] = None
    reference_revision_id: Optional[RecordId] = None
    reference_bom_id: Optional[RecordId] = None
    reference_placement_id: Optional[RecordId] = None

    @model_validator(mode="after")
    def requires_one_reference(self) -> "ReviewRequest":
        if (
            self.reference_json is not None
            and self.reference_document is not None
            and self.reference_json != self.reference_document
        ):
            raise ValueError("reference_json and reference_document conflict")
        document = self.resolved_reference_document
        if (document is None) == (self.reference_revision_id is None):
            raise ValueError("exactly one reference is required")  # noqa: GENERIC_ERR_OK - Pydantic boundary
        return self

    @property
    def resolved_reference_document(self) -> Optional[ConnectionDocument]:
        return self.reference_json if self.reference_json is not None else self.reference_document


class ValidationIssue(StrictModel):
    code: str
    path: str
    message: str
    sheet: Optional[str] = None
    row: Optional[int] = None


@dataclass(frozen=True)  # noqa: SLOTS_OK - the server supports Python 3.9.
class DocumentValidationError(Exception):
    issues: list[ValidationIssue]

    def __str__(self) -> str:
        return "; ".join(issue.message for issue in self.issues)


def json_model(model: StrictModel) -> JsonMap:
    """Serialize with Pydantic's JSON semantics for reversible database storage."""
    return json.loads(model.model_dump_json())
