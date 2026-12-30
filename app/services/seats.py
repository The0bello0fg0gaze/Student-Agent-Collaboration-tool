import json
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from redis.asyncio import Redis

# Atomic seat acquisition/refresh script.
# Tracks live seats using exact keys `room:{room_id}:active:{token_id}` with TTL.
# Uses a companion set `room:{room_id}:seat_index` to avoid O(N) global KEYS scans.
_ACQUIRE_OR_REFRESH_LUA = """
local seat_key = KEYS[1]
local index_key = KEYS[2]
local key_prefix = ARGV[1]
local token_id = ARGV[2]
local seat_json = ARGV[3]
local ttl = tonumber(ARGV[4])
local max_seats = tonumber(ARGV[5])

if redis.call('EXISTS', seat_key) == 1 then
    redis.call('SETEX', seat_key, ttl, seat_json)
    redis.call('SADD', index_key, token_id)
    return {'ALLOWED', ttl, '[]'}
end

local members = redis.call('SMEMBERS', index_key)
local active = {}
for _, mid in ipairs(members) do
    local mkey = key_prefix .. mid
    local mttl = redis.call('TTL', mkey)
    if mttl and mttl > 0 then
        local raw = redis.call('GET', mkey)
        table.insert(active, {token_id = mid, ttl_seconds = mttl, raw = raw})
    else
        redis.call('SREM', index_key, mid)
    end
end

if #active >= max_seats then
    return {'DENIED', 0, cjson.encode(active)}
end

redis.call('SETEX', seat_key, ttl, seat_json)
redis.call('SADD', index_key, token_id)
return {'ALLOWED', ttl, '[]'}
"""


def seat_key(room_id: UUID | str, token_id: UUID | str) -> str:
    return f"room:{room_id}:active:{token_id}"


def seat_prefix(room_id: UUID | str) -> str:
    return f"room:{room_id}:active:"


def seat_index_key(room_id: UUID | str) -> str:
    return f"room:{room_id}:seat_index"


@dataclass(frozen=True)
class SeatCheckResult:
    allowed: bool
    ttl_seconds: int
    active_seats: list[dict[str, Any]]


def _parse_active_entries(raw_entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    parsed: list[dict[str, Any]] = []
    for entry in raw_entries:
        meta: dict[str, Any] = {}
        raw = entry.get("raw")
        if isinstance(raw, str) and raw:
            try:
                loaded = json.loads(raw)
                if isinstance(loaded, dict):
                    meta = loaded
            except json.JSONDecodeError:
                meta = {}
        parsed.append(
            {
                "token_id": entry.get("token_id", meta.get("token_id", "")),
                "member_name": meta.get("member_name", "unknown"),
                "role": meta.get("role", "member"),
                "ttl_seconds": int(entry.get("ttl_seconds", 0)),
                "last_seen_at": meta.get("last_seen_at"),
            }
        )
    parsed.sort(key=lambda s: (s["member_name"], s["token_id"]))
    return parsed


async def acquire_or_refresh_seat(
    redis: Redis,
    *,
    room_id: UUID,
    token_id: UUID,
    member_name: str,
    role: str,
    max_seats: int,
    ttl_seconds: int = 300,
) -> SeatCheckResult:
    """Atomically acquire a seat slot or refresh its TTL; deny when room is full."""
    payload = json.dumps(
        {
            "token_id": str(token_id),
            "member_name": member_name,
            "role": role,
            "last_seen_at": datetime.now(UTC).isoformat(),
        }
    )
    status, ttl, raw_active = await redis.eval(
        _ACQUIRE_OR_REFRESH_LUA,
        2,
        seat_key(room_id, token_id),
        seat_index_key(room_id),
        seat_prefix(room_id),
        str(token_id),
        payload,
        str(ttl_seconds),
        str(max_seats),
    )
    if status == "ALLOWED":
        return SeatCheckResult(allowed=True, ttl_seconds=int(ttl), active_seats=[])

    decoded = json.loads(raw_active) if isinstance(raw_active, str) and raw_active else []
    active_list = _parse_active_entries(decoded if isinstance(decoded, list) else [])
    return SeatCheckResult(allowed=False, ttl_seconds=0, active_seats=active_list)


async def refresh_active_seat(
    redis: Redis,
    *,
    room_id: UUID,
    token_id: UUID,
    member_name: str,
    role: str,
    ttl_seconds: int = 300,
) -> int:
    """Refresh an already-active seat's TTL and return its new TTL in seconds."""
    payload = json.dumps(
        {
            "token_id": str(token_id),
            "member_name": member_name,
            "role": role,
            "last_seen_at": datetime.now(UTC).isoformat(),
        }
    )
    key = seat_key(room_id, token_id)
    await redis.set(key, payload, ex=ttl_seconds)
    await redis.sadd(seat_index_key(room_id), str(token_id))
    return int(await redis.ttl(key))


async def list_active_seats(redis: Redis, room_id: UUID) -> list[dict[str, Any]]:
    """List live active seats for a room and lazily prune expired index entries."""
    idx_key = seat_index_key(room_id)
    member_ids = await redis.smembers(idx_key)
    if not member_ids:
        return []

    raw_entries: list[dict[str, Any]] = []
    stale_ids: list[str] = []
    for mid in member_ids:
        key = seat_key(room_id, mid)
        ttl = await redis.ttl(key)
        if ttl and ttl > 0:
            raw = await redis.get(key)
            raw_entries.append({"token_id": mid, "ttl_seconds": ttl, "raw": raw})
        else:
            stale_ids.append(mid)

    if stale_ids:
        await redis.srem(idx_key, *stale_ids)
    return _parse_active_entries(raw_entries)


async def release_seat(redis: Redis, room_id: UUID, token_id: UUID) -> bool:
    """Immediately delete a token's Redis seat key and remove it from the room index."""
    deleted = await redis.delete(seat_key(room_id, token_id))
    await redis.srem(seat_index_key(room_id), str(token_id))
    return bool(deleted)
