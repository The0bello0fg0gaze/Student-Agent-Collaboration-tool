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
