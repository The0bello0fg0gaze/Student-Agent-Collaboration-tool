import logging
import secrets
import time
from typing import Any
from uuid import UUID

from arq.connections import ArqRedis, RedisSettings, create_pool
from redis.asyncio import Redis
from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.db import tenant_session
from app.models import Event

logger = logging.getLogger(__name__)

# Tier-isolated Redis ARQ queue names ordered highest -> lowest priority.
TIER_QUEUE_NAMES: dict[str, str] = {
    "team": "queue:team",
    "pro": "queue:pro",
    "starter": "queue:starter",
}

_RELEASE_LOCK_LUA = """
if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('DEL', KEYS[1])
else
    return 0
end
"""


def queue_name_for_tier(plan_tier: str) -> str:
    return TIER_QUEUE_NAMES.get(plan_tier, TIER_QUEUE_NAMES["starter"])


def compress_lock_key(room_id: UUID | str) -> str:
    return f"lock:compress:{room_id}"


def compress_pending_key(room_id: UUID | str) -> str:
    return f"pending:compress:{room_id}"


def compress_last_enqueued_key(room_id: UUID | str) -> str:
    return f"compress:last_enqueued:{room_id}"


def manual_compress_ratelimit_key(room_id: UUID | str) -> str:
    return f"ratelimit:compress:{room_id}"


async def acquire_compress_lock(
    redis: Redis,
    room_id: UUID | str,
    ttl_seconds: int = 180,
) -> str | None:
    """Acquire `lock:compress:{room_id}` returning an owner token, or None if already held."""
    token = secrets.token_hex(16)
    acquired = await redis.set(
        compress_lock_key(room_id),
        token,
        nx=True,
        ex=ttl_seconds,
    )
    return token if acquired else None


async def release_compress_lock(redis: Redis, room_id: UUID | str, token: str) -> bool:
    """Release `lock:compress:{room_id}` only if the caller still owns it."""
    deleted = await redis.eval(_RELEASE_LOCK_LUA, 1, compress_lock_key(room_id), token)
    return bool(deleted)


async def create_arq_pool(redis_url: str) -> ArqRedis:
    return await create_pool(RedisSettings.from_dsn(redis_url))


async def enqueue_room_compression(
    redis: Redis,
    *,
    room_id: UUID | str,
    plan_tier: str,
    reason: str,
    settings: Settings,
    arq_pool: ArqRedis | None = None,
) -> dict[str, Any]:
    """Enqueue a compression job onto the room's tier queue without double-enqueueing."""
    rid = str(room_id)
    queue = queue_name_for_tier(plan_tier)
    pending_key = compress_pending_key(rid)

    claimed = await redis.set(pending_key, "1", nx=True, ex=settings.compress_pending_ttl_seconds)
    if not claimed:
        return {
            "room_id": rid,
            "queue": queue,
            "job_id": None,
            "enqueued": False,
            "already_queued": True,
            "reason": reason,
        }

    job_id = f"compress:{rid}:{int(time.time() * 1000)}:{secrets.token_hex(3)}"
    owns_pool = arq_pool is None
    pool = arq_pool
    try:
        if pool is None:
            pool = await create_arq_pool(settings.redis_url)
        await pool.enqueue_job(
            "compress_room",
            rid,
            _job_id=job_id,
            _queue_name=queue,
        )
        await redis.set(
            compress_last_enqueued_key(rid),
            str(int(time.time())),
            ex=max(settings.cadence_for_tier(plan_tier) * 2, 3600),
        )
        return {
            "room_id": rid,
            "queue": queue,
            "job_id": job_id,
            "enqueued": True,
            "already_queued": False,
            "reason": reason,
        }
    except Exception:
        # Roll back pending marker so a future trigger can retry enqueueing.
        await redis.delete(pending_key)
        raise
    finally:
        if owns_pool and pool is not None:
            await pool.aclose()


async def count_uncompressed_events(session: AsyncSession, room_id: UUID) -> int:
    stmt = select(func.count(Event.id)).where(
        and_(Event.room_id == room_id, Event.compressed.is_(False))
    )
    return int((await session.execute(stmt)).scalar_one())


async def maybe_enqueue_on_threshold(
    *,
    session_factory: async_sessionmaker[AsyncSession],
    redis: Redis,
    arq_pool: ArqRedis | None,
    room_id: UUID,
    plan_tier: str,
    settings: Settings,
) -> dict[str, Any] | None:
    """After an event commits, enqueue compression if uncompressed count meets tier threshold."""
    try:
        async with tenant_session(session_factory, room_id) as session:
            count = await count_uncompressed_events(session, room_id)
        if count < settings.threshold_for_tier(plan_tier):
            return None
        return await enqueue_room_compression(
            redis,
            room_id=room_id,
            plan_tier=plan_tier,
            reason="threshold",
            settings=settings,
            arq_pool=arq_pool,
        )
    except Exception as exc:
        logger.warning(
            "Threshold enqueue failed for room=%s tier=%s: %s",
            room_id,
            plan_tier,
            exc,
        )
        return None
