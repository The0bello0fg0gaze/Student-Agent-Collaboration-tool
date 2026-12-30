import json
import logging
import time
from collections import defaultdict
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from redis.asyncio import Redis
from sqlalchemy import and_, desc, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.db import tenant_session
from app.models import Digest, Event, Lease, Room, Task
from app.services.redaction import redact_text
from app.worker.prompts import (
    ROOM_DIGEST_SYSTEM_PROMPT,
    TASK_MICRO_SUMMARY_SYSTEM_PROMPT,
    build_room_digest_prompt,
    build_task_summary_prompt,
)
from app.worker.providers import (
    SummarizerError,
    SummarizerProvider,
    build_provider_for_tier,
    estimate_tokens,
)
from app.worker.queue import (
    acquire_compress_lock,
    compress_pending_key,
    release_compress_lock,
)

logger = logging.getLogger("work_board.worker.telemetry")


def _emit_telemetry(payload: dict[str, Any], *, is_error: bool = False) -> None:
    line = json.dumps(payload, default=str, sort_keys=True)
    if is_error:
        logger.error(line)
    else:
        logger.info(line)


async def _fetch_room_snapshot_for_compression(
    session: AsyncSession,
    room_id: UUID,
    batch_size: int,
) -> dict[str, Any] | None:
    room = (
        await session.execute(select(Room).where(Room.id == room_id))
    ).scalar_one_or_none()
    if room is None:
        return None

    events = list(
        (
            await session.execute(
                select(Event)
                .where(and_(Event.room_id == room_id, Event.compressed.is_(False)))
                .order_by(Event.created_at.asc(), Event.id.asc())
                .limit(batch_size)
            )
        )
        .scalars()
        .all()
    )
    if not events:
        return {"room": room, "events": []}

    tasks = list(
        (await session.execute(select(Task).where(Task.room_id == room_id))).scalars().all()
    )
    now = datetime.now(UTC)
    leases = list(
        (
            await session.execute(
                select(Lease)
                .where(and_(Lease.room_id == room_id, Lease.expires_at > now))
                .order_by(Lease.expires_at.asc())
            )
        )
        .scalars()
        .all()
    )
    previous_digest = (
        await session.execute(
            select(Digest)
            .where(Digest.room_id == room_id)
            .order_by(desc(Digest.updated_at))
            .limit(1)
        )
    ).scalar_one_or_none()

    return {
        "room": room,
        "events": events,
        "tasks": tasks,
        "leases": leases,
        "previous_digest": previous_digest,
    }


async def compress_room_pipeline(
    room_id: UUID | str,
    *,
    session_factory: async_sessionmaker[AsyncSession],
    redis: Redis,
    settings: Settings,
    provider: SummarizerProvider | None = None,
    attempt: int = 1,
    is_final_attempt: bool = False,
) -> dict[str, Any]:
    """Run the two-stage hierarchical compression pipeline for a single room."""
    rid = UUID(str(room_id))
    start_ns = time.monotonic_ns()
    lock_token = await acquire_compress_lock(
        redis, rid, ttl_seconds=settings.compress_lock_ttl_seconds
    )
    if lock_token is None:
        return {"status": "skipped_locked", "room_id": str(rid), "events_processed": 0}

    plan_tier = "unknown"
    model_name = "unknown"
    events_processed = 0
    total_input_tokens = 0
    total_output_tokens = 0
    clear_pending = False

    try:
        async with tenant_session(session_factory, rid) as session:
            snapshot = await _fetch_room_snapshot_for_compression(
                session, rid, settings.compress_batch_size
            )

        if snapshot is None:
            clear_pending = True
            return {"status": "room_not_found", "room_id": str(rid), "events_processed": 0}

        room: Room = snapshot["room"]
        plan_tier = room.plan_tier
        events: list[Event] = snapshot["events"]
        if not events:
            clear_pending = True
            return {
                "status": "noop",
                "room_id": str(rid),
                "plan_tier": plan_tier,
                "events_processed": 0,
            }

        tasks: list[Task] = snapshot["tasks"]
        leases: list[Lease] = snapshot["leases"]
        previous_digest: Digest | None = snapshot["previous_digest"]
        batch_event_ids = [ev.id for ev in events]
        events_processed = len(batch_event_ids)

        active_provider = provider or build_provider_for_tier(settings, plan_tier)
        model_name = active_provider.model

        # Group batch events by task_id (with an explicit "unassigned" bucket).
        task_map: dict[UUID, Task] = {t.id: t for t in tasks}
        grouped: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for ev in events:
            bucket = str(ev.task_id) if ev.task_id is not None else "unassigned"
            grouped[bucket].append(
                {
                    "id": str(ev.id),
                    "type": ev.event_type,
                    "actor": ev.actor,
                    "created_at": ev.created_at.isoformat(),
                    "payload": ev.payload,
                }
            )

        # Stage 1 — Task Micro-Summaries (outside DB transaction).
        micro_summaries: list[dict[str, Any]] = []
        task_summary_updates: dict[UUID, str] = {}
        for bucket, bucket_events in grouped.items():
            task_meta: dict[str, Any] | None = None
            task_uuid: UUID | None = None
            if bucket != "unassigned":
                task_uuid = UUID(bucket)
                task_obj = task_map.get(task_uuid)
                if task_obj is not None:
                    task_meta = {
                        "task_id": str(task_obj.id),
                        "title": task_obj.title,
                        "status": task_obj.status,
                        "assignee": task_obj.assignee,
                        "repo": task_obj.repo,
                        "contracts": task_obj.contracts or [],
                    }
            user_prompt = build_task_summary_prompt(task_meta, bucket_events)
            stage1_res = await active_provider.summarize(
                TASK_MICRO_SUMMARY_SYSTEM_PROMPT,
                user_prompt,
                max_tokens=260,
            )
            total_input_tokens += stage1_res.input_tokens
            total_output_tokens += stage1_res.output_tokens

            clean_micro, _ = redact_text(stage1_res.text)
            micro_summaries.append(
                {
                    "task_id": bucket,
                    "title": task_meta["title"] if task_meta else "Unassigned events",
                    "status": task_meta["status"] if task_meta else "n/a",
                    "summary": clean_micro,
                }
            )
            if task_uuid is not None and task_uuid in task_map:
                task_summary_updates[task_uuid] = clean_micro

        # Stage 2 — Room Digest Rollup (~300-500 tokens).
        lease_view = [
            {
                "task_id": str(le.task_id),
                "owner": le.owner,
                "paths": le.paths or [],
                "contracts": le.contracts or [],
                "expires_at": le.expires_at.isoformat(),
            }
            for le in leases
        ]
        blocker_view = [
            {
                "task_id": str(t.id),
                "title": t.title,
                "assignee": t.assignee,
                "repo": t.repo,
                "summary": task_summary_updates.get(t.id, t.summary),
            }
            for t in tasks
            if t.status == "blocked"
        ]
        digest_prompt = build_room_digest_prompt(
            previous_digest=previous_digest.content if previous_digest else None,
            micro_summaries=micro_summaries,
            active_leases=lease_view,
            open_blockers=blocker_view,
        )
        stage2_res = await active_provider.summarize(
            ROOM_DIGEST_SYSTEM_PROMPT,
            digest_prompt,
            max_tokens=600,
        )
        total_input_tokens += stage2_res.input_tokens
        total_output_tokens += stage2_res.output_tokens

        # Re-run Phase 1 secret redaction on the final generated digest before persistence.
        clean_digest, digest_redactions = redact_text(stage2_res.text)
        digest_tokens = estimate_tokens(clean_digest)
        now = datetime.now(UTC)

        # Atomic Persist: task micro-summaries + digest upsert + mark exact batch IDs compressed.
        async with tenant_session(session_factory, rid) as session:
            for tid, new_summary in task_summary_updates.items():
                await session.execute(
                    update(Task)
                    .where(and_(Task.id == tid, Task.room_id == rid))
                    .values(summary=new_summary, updated_at=now)
                )

            upsert_stmt = (
                pg_insert(Digest)
                .values(
                    id=uuid4(),
                    room_id=rid,
                    content=clean_digest,
                    token_estimate=digest_tokens,
                    updated_at=now,
                )
                .on_conflict_do_update(
                    index_elements=[Digest.room_id],
                    set_={
                        "content": clean_digest,
                        "token_estimate": digest_tokens,
                        "updated_at": now,
                    },
                )
            )
            await session.execute(upsert_stmt)

            await session.execute(
                update(Event)
                .where(
                    and_(
                        Event.room_id == rid,
                        Event.id.in_(batch_event_ids),
                    )
                )
                .values(compressed=True)
            )

        clear_pending = True
        duration_ms = round((time.monotonic_ns() - start_ns) / 1_000_000, 2)
        telemetry = {
            "status": "ok",
            "room_id": str(rid),
            "plan_tier": plan_tier,
            "events_processed": events_processed,
            "input_tokens": total_input_tokens,
            "output_tokens": total_output_tokens,
            "duration_ms": duration_ms,
            "provider_model": model_name,
            "digest_token_estimate": digest_tokens,
            "digest_redactions": digest_redactions,
            "attempt": attempt,
        }
        _emit_telemetry(telemetry)
        return telemetry

    except SummarizerError as exc:
        duration_ms = round((time.monotonic_ns() - start_ns) / 1_000_000, 2)
        _emit_telemetry(
            {
                "status": "error",
                "room_id": str(rid),
                "plan_tier": plan_tier,
                "events_processed": 0,
                "input_tokens": total_input_tokens,
                "output_tokens": total_output_tokens,
                "duration_ms": duration_ms,
                "provider_model": model_name,
                "attempt": attempt,
                "error": str(exc),
            },
            is_error=True,
        )
        if is_final_attempt:
            clear_pending = True
        raise
    except Exception as exc:
        duration_ms = round((time.monotonic_ns() - start_ns) / 1_000_000, 2)
        _emit_telemetry(
            {
                "status": "fatal_error",
                "room_id": str(rid),
                "plan_tier": plan_tier,
                "events_processed": 0,
                "input_tokens": total_input_tokens,
                "output_tokens": total_output_tokens,
                "duration_ms": duration_ms,
                "provider_model": model_name,
                "attempt": attempt,
                "error": str(exc),
            },
            is_error=True,
        )
        clear_pending = True
        raise
    finally:
        if clear_pending:
            await redis.delete(compress_pending_key(rid))
        await release_compress_lock(redis, rid, lock_token)
