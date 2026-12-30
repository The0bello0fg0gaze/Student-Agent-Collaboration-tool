from typing import Any

from arq import Retry
from arq.connections import RedisSettings

from app.config import Settings, get_settings
from app.db import create_engine_and_sessionmaker
from app.redis_client import create_redis_client
from app.worker.pipeline import compress_room_pipeline
from app.worker.providers import SummarizerError
from app.worker.queue import TIER_QUEUE_NAMES


async def startup(ctx: dict[str, Any]) -> None:
    settings: Settings = ctx.get("settings") or get_settings()
    engine, session_factory = create_engine_and_sessionmaker(settings.database_url)
    redis = create_redis_client(settings.redis_url)
    ctx["settings"] = settings
    ctx["engine"] = engine
    ctx["session_factory"] = session_factory
    ctx["redis"] = redis


async def shutdown(ctx: dict[str, Any]) -> None:
    redis = ctx.get("redis")
    engine = ctx.get("engine")
    if redis is not None:
        await redis.aclose()
    if engine is not None:
        await engine.dispose()


async def compress_room(ctx: dict[str, Any], room_id: str) -> dict[str, Any]:
    """ARQ task entrypoint compressing one room with exponential backoff retries."""
    settings: Settings = ctx["settings"]
    job_try = int(ctx.get("job_try", 1))
    max_tries = settings.compress_max_tries
    is_final = job_try >= max_tries

    try:
        return await compress_room_pipeline(
            room_id,
            session_factory=ctx["session_factory"],
            redis=ctx["redis"],
            settings=settings,
            provider=ctx.get("provider"),
            attempt=job_try,
            is_final_attempt=is_final,
        )
    except SummarizerError as exc:
        if not is_final:
            defer_seconds = settings.compress_retry_backoff_seconds * (2 ** (job_try - 1))
            raise Retry(defer=defer_seconds) from exc
        raise


def _base_worker_settings(target_queue_name: str, target_max_jobs: int) -> type:
    cfg = get_settings()

    class _TierWorkerSettings:
        functions = [compress_room]
        on_startup = startup
        on_shutdown = shutdown
        queue_name = target_queue_name
        redis_settings = RedisSettings.from_dsn(cfg.redis_url)
        max_jobs = target_max_jobs
        max_tries = cfg.compress_max_tries
        job_timeout = int(cfg.compress_lock_ttl_seconds)
        keep_result = 60

    return _TierWorkerSettings


TeamWorkerSettings = _base_worker_settings(TIER_QUEUE_NAMES["team"], target_max_jobs=4)
ProWorkerSettings = _base_worker_settings(TIER_QUEUE_NAMES["pro"], target_max_jobs=2)
StarterWorkerSettings = _base_worker_settings(TIER_QUEUE_NAMES["starter"], target_max_jobs=1)
