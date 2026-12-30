from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

PlanTier = Literal["starter", "pro", "team"]
TokenRole = Literal["owner", "member"]
TaskStatus = Literal["todo", "claimed", "in_review", "blocked", "done"]
LeaseMode = Literal["exclusive_intent", "shared_read"]


class RoomOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    plan_tier: PlanTier
    max_seats: int
    created_at: datetime


class CreateRoomRequest(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    plan_tier: PlanTier = "starter"
    owner_name: str = Field(default="owner", min_length=1, max_length=120)


class CreateRoomResponse(BaseModel):
    room: RoomOut
    token_id: UUID
    member_name: str
    role: TokenRole
    token: str
    created_at: datetime


class CreateTokenRequest(BaseModel):
    member_name: str = Field(min_length=1, max_length=120)
    role: TokenRole = "member"


class CreateTokenResponse(BaseModel):
    token_id: UUID
    room_id: UUID
    member_name: str
    role: TokenRole
    token: str
    created_at: datetime


class RevokeTokenResponse(BaseModel):
    token_id: UUID
    room_id: UUID
    member_name: str
    revoked_at: datetime
    seat_released: bool


class ActiveSeatOut(BaseModel):
    token_id: str
    member_name: str
    role: str
    ttl_seconds: int
    last_seen_at: str | None = None


class LeaseOut(BaseModel):
    id: UUID
    task_id: UUID
    owner: str
    paths: list[str]
    contracts: list[str]
    mode: LeaseMode
    expires_at: datetime
    last_heartbeat: datetime
    override_reason: str | None = None


class BlockerOut(BaseModel):
    task_id: UUID
    title: str
    repo: str | None
    assignee: str | None
    updated_at: datetime
    latest_blocker: dict[str, Any] | None = None


class DigestOut(BaseModel):
    id: UUID
    content: str
    token_estimate: int
    updated_at: datetime


class RoomStatusResponse(BaseModel):
    room: RoomOut
    active_seats: list[ActiveSeatOut]
    active_leases: list[LeaseOut]
    open_blockers: list[BlockerOut]
    latest_digest: DigestOut | None
    uncompressed_event_count: int = 0
    last_compressed_at: datetime | None = None
    compression_queue_tier: str


class CompressRoomResponse(BaseModel):
    room_id: UUID
    queue: str
    job_id: str | None = None
    enqueued: bool
    already_queued: bool
    reason: str


class MeResponse(BaseModel):
    room_id: UUID
    token_id: UUID
    member_name: str
    role: TokenRole
    plan_tier: PlanTier
    max_seats: int


class TaskOut(BaseModel):
    id: UUID
    room_id: UUID
    title: str
    status: TaskStatus
    assignee: str | None = None
    repo: str | None = None
    branch: str | None = None
    contracts: list[str]
    summary: str
    updated_at: datetime
    active_lease: LeaseOut | None = None


class CreateTaskRequest(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    status: TaskStatus = "todo"
    assignee: str | None = Field(default=None, max_length=120)
    repo: str | None = Field(default=None, max_length=200)
    branch: str | None = Field(default=None, max_length=200)
    contracts: list[str] = Field(default_factory=list)
    summary: str = Field(default="", max_length=4000)


class UpdateTaskRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=300)
    status: TaskStatus | None = None
    assignee: str | None = Field(default=None, max_length=120)
    repo: str | None = Field(default=None, max_length=200)
    branch: str | None = Field(default=None, max_length=200)
    contracts: list[str] | None = None
    summary: str | None = Field(default=None, max_length=4000)


class TokenListItem(BaseModel):
    id: UUID
    room_id: UUID
    member_name: str
    role: TokenRole
    revoked_at: datetime | None = None
    last_seen_at: datetime | None = None
    created_at: datetime
    seat_active: bool = False
    seat_ttl_seconds: int = 0


class EventOut(BaseModel):
    id: UUID
    room_id: UUID
    task_id: UUID | None = None
    actor: str
    event_type: str
    payload: dict[str, Any]
    compressed: bool
    created_at: datetime


class EventListResponse(BaseModel):
    items: list[EventOut]
    total: int
    limit: int
    offset: int


class LeaseConflictEdge(BaseModel):
    lease_a_id: UUID
    lease_b_id: UUID
    task_a_id: UUID
    task_b_id: UUID
    owner_a: str
    owner_b: str
    overlapping_paths: list[dict[str, str]]
    overlapping_contracts: list[str]
