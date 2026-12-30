import asyncio
import logging
import time
from datetime import UTC, datetime

from redis.asyncio import Redis
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings, get_settings
from app.db import create_engine_and_sessionmaker
from app.redis_client import create_redis_client
from app.worker.queue import (
    compress_last_enqueued_key,
    create_arq_pool,
    enqueue_room_compression,
)

logger = logging.getLogger("work_board.scheduler")


async def run_scheduler_tick(
    *,
    session_factory: async_sessionmaker[AsyncSession],
    redis: Redis,
    settings: Settings,
    arq_pool=None,
    now_ts: float | None = None,
) -> list[dict]:
    """Scan rooms with uncompressed events and enqueue any past their tier cadence."""
    now = now_ts if now_ts is not None else time.time()
    now_dt = datetime.fromtimestamp(now, tz=UTC)
    enqueued: list[dict] = []

    async with session_factory() as session:
        rows = (
            await session.execute(text("SELECT * FROM list_rooms_with_uncompressed_events(1)"))
        ).mappings().all()

    for row in rows:
        room_id = row["room_id"]
        plan_tier = str(row["plan_tier"])
        cadence = settings.cadence_for_tier(plan_tier)

        last_enqueued_raw = await redis.get(compress_last_enqueued_key(room_id))
        if last_enqueued_raw is not None:
            try:
                if (now - float(last_enqueued_raw)) < cadence:
                    continue
            except ValueError:
                pass
        else:
            reference_dt = row["last_compressed_at"] or row["oldest_event_at"]
            if reference_dt is not None and (now_dt - reference_dt).total_seconds() < cadence:
                continue

        result = await enqueue_room_compression(
            redis,
            room_id=room_id,
            plan_tier=plan_tier,
            reason="scheduled",
            settings=settings,
            arq_pool=arq_pool,
        )
        enqueued.append(result)
        logger.info(
            "Scheduled compression check room=%s tier=%s result=%s",
            room_id,
            plan_tier,
            result,
        )

    return enqueued


async def run_scheduler_loop(settings: Settings | None = None) -> None:
    cfg = settings or get_settings()
    engine, session_factory = create_engine_and_sessionmaker(cfg.database_url)
    redis = create_redis_client(cfg.redis_url)
    arq_pool = await create_arq_pool(cfg.redis_url)
    logger.info("Scheduler started (poll=%ss)", cfg.scheduler_poll_seconds)
    try:
        while True:
            try:
                await run_scheduler_tick(
                    session_factory=session_factory,
                    redis=redis,
                    settings=cfg,
                    arq_pool=arq_pool,
                )
            except Exception as exc:
                logger.exception("Scheduler tick failed: %s", exc)
            await asyncio.sleep(cfg.scheduler_poll_seconds)
    finally:
        await arq_pool.aclose()
        await redis.aclose()
        await engine.dispose()


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    asyncio.run(run_scheduler_loop())


if __name__ == "__main__":
    main()
