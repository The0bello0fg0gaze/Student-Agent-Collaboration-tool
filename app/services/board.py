from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from redis.asyncio import Redis
from sqlalchemy import String, and_, desc, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ApiToken, Digest, Event, Lease, Room, Task
from app.services.conflicts import detect_lease_conflicts
from app.services.redaction import redact_text, redact_value
from app.services.seats import list_active_seats, refresh_active_seat
from app.worker.queue import queue_name_for_tier

VALID_TASK_STATUSES = {"todo", "claimed", "in_review", "blocked", "done"}
VALID_SEVERITIES = {"low", "medium", "high", "critical"}


class BoardError(Exception):
    """Base error for domain operations."""


class NotFoundError(BoardError):
    pass


class ForbiddenError(BoardError):
    pass


class ValidationError(BoardError):
    pass


@dataclass(frozen=True)
class ActorContext:
    room_id: UUID
    token_id: UUID
    member_name: str
    role: str
    max_seats: int
    plan_tier: str


def _clamp_ttl(ttl_minutes: int) -> int:
    if ttl_minutes < 1:
        return 1
    if ttl_minutes > 240:
        return 240
    return ttl_minutes


def _parse_uuid(value: str, label: str) -> UUID:
    try:
        return UUID(str(value))
    except (ValueError, TypeError) as exc:
        raise ValidationError(f"Invalid UUID for {label}: {value}") from exc


def _serialize_lease(lease: Lease) -> dict[str, Any]:
    return {
        "id": str(lease.id),
        "task_id": str(lease.task_id),
        "owner": lease.owner,
        "paths": lease.paths or [],
        "contracts": lease.contracts or [],
        "mode": lease.mode,
        "expires_at": lease.expires_at.isoformat(),
        "last_heartbeat": lease.last_heartbeat.isoformat(),
        "override_reason": lease.override_reason,
    }


async def _fetch_latest_digest(session: AsyncSession, room_id: UUID) -> Digest | None:
    stmt = (
        select(Digest)
        .where(Digest.room_id == room_id)
        .order_by(desc(Digest.updated_at))
        .limit(1)
    )
    return (await session.execute(stmt)).scalar_one_or_none()


async def _fetch_active_leases(
    session: AsyncSession,
    room_id: UUID,
    repo: str | None = None,
) -> list[Lease]:
    now = datetime.now(UTC)
    stmt = select(Lease).where(and_(Lease.room_id == room_id, Lease.expires_at > now))
    if repo is not None:
        stmt = stmt.join(Task, and_(Task.id == Lease.task_id, Task.room_id == room_id)).where(
            Task.repo == repo
        )
    stmt = stmt.order_by(Lease.expires_at.asc())
    return list((await session.execute(stmt)).scalars().all())


async def _fetch_open_blockers(
    session: AsyncSession,
    room_id: UUID,
    repo: str | None = None,
) -> list[dict[str, Any]]:
    stmt = select(Task).where(and_(Task.room_id == room_id, Task.status == "blocked"))
    if repo is not None:
        stmt = stmt.where(Task.repo == repo)
    stmt = stmt.order_by(desc(Task.updated_at))
    blocked_tasks = list((await session.execute(stmt)).scalars().all())
    if not blocked_tasks:
        return []

    task_ids = [t.id for t in blocked_tasks]
    ev_stmt = (
        select(Event)
        .where(
            and_(
                Event.room_id == room_id,
                Event.task_id.in_(task_ids),
                Event.event_type == "blocker",
            )
        )
        .order_by(desc(Event.created_at))
    )
    events = list((await session.execute(ev_stmt)).scalars().all())
    latest_by_task: dict[UUID, dict[str, Any]] = {}
    for ev in events:
        if ev.task_id is not None and ev.task_id not in latest_by_task:
            latest_by_task[ev.task_id] = {
                "event_id": str(ev.id),
                "actor": ev.actor,
                "payload": ev.payload,
                "created_at": ev.created_at.isoformat(),
            }

    return [
        {
            "task_id": t.id,
            "title": t.title,
            "repo": t.repo,
            "assignee": t.assignee,
            "updated_at": t.updated_at,
            "latest_blocker": latest_by_task.get(t.id),
        }
        for t in blocked_tasks
    ]


async def get_room_status(
    session: AsyncSession,
    room_id: UUID,
    redis: Redis,
) -> dict[str, Any]:
    room = (
        await session.execute(select(Room).where(Room.id == room_id))
    ).scalar_one_or_none()
    if room is None:
        raise NotFoundError("Room not found")

    active_seats = await list_active_seats(redis, room_id)
    active_leases = await _fetch_active_leases(session, room_id)
    open_blockers = await _fetch_open_blockers(session, room_id)
    digest = await _fetch_latest_digest(session, room_id)
    uncompressed_count = int(
        (
            await session.execute(
                select(func.count(Event.id)).where(
                    and_(Event.room_id == room_id, Event.compressed.is_(False))
                )
            )
        ).scalar_one()
    )

    return {
        "room": {
            "id": room.id,
            "name": room.name,
            "plan_tier": room.plan_tier,
            "max_seats": room.max_seats,
            "created_at": room.created_at,
        },
        "active_seats": active_seats,
        "active_leases": [
            {
                "id": lease.id,
                "task_id": lease.task_id,
                "owner": lease.owner,
                "paths": lease.paths or [],
                "contracts": lease.contracts or [],
                "mode": lease.mode,
                "expires_at": lease.expires_at,
                "last_heartbeat": lease.last_heartbeat,
                "override_reason": lease.override_reason,
            }
            for lease in active_leases
        ],
        "open_blockers": open_blockers,
        "latest_digest": (
            {
                "id": digest.id,
                "content": digest.content,
                "token_estimate": digest.token_estimate,
                "updated_at": digest.updated_at,
            }
            if digest is not None
            else None
        ),
        "uncompressed_event_count": uncompressed_count,
        "last_compressed_at": digest.updated_at if digest is not None else None,
        "compression_queue_tier": queue_name_for_tier(room.plan_tier),
    }


async def get_board_snapshot(
    session: AsyncSession,
    room_id: UUID,
    repo: str | None = None,
    include_raw_events: bool = False,
) -> dict[str, Any]:
    digest = await _fetch_latest_digest(session, room_id)
    leases = await _fetch_active_leases(session, room_id, repo=repo)
    blockers = await _fetch_open_blockers(session, room_id, repo=repo)

    limit = 100 if include_raw_events else 20
    ev_stmt = select(Event).where(Event.room_id == room_id)
    if repo is not None:
        ev_stmt = ev_stmt.join(
            Task, and_(Task.id == Event.task_id, Task.room_id == room_id)
        ).where(Task.repo == repo)
    if not include_raw_events:
        ev_stmt = ev_stmt.where(Event.compressed.is_(False))
    ev_stmt = ev_stmt.order_by(desc(Event.created_at)).limit(limit)
    events = list((await session.execute(ev_stmt)).scalars().all())

    recent_activity = [
        {
            "event_id": str(ev.id),
            "task_id": str(ev.task_id) if ev.task_id else None,
            "actor": ev.actor,
            "event_type": ev.event_type,
            "compressed": ev.compressed,
            "created_at": ev.created_at.isoformat(),
            **(
                {"payload": ev.payload}
                if include_raw_events
                else {"summary": _summarize_event(ev)}
            ),
        }
        for ev in events
    ]

    return {
        "repo_filter": repo,
        "latest_digest": (
            {
                "id": str(digest.id),
                "content": digest.content,
                "token_estimate": digest.token_estimate,
                "updated_at": digest.updated_at.isoformat(),
            }
            if digest is not None
            else None
        ),
        "active_leases": [_serialize_lease(lease) for lease in leases],
        "open_blockers": [
            {
                **b,
                "task_id": str(b["task_id"]),
                "updated_at": b["updated_at"].isoformat(),
            }
            for b in blockers
        ],
        "recent_activity": recent_activity,
    }


def _summarize_event(ev: Event) -> str:
    payload = ev.payload or {}
    if ev.event_type == "activity":
        return str(payload.get("note", ""))[:160]
    if ev.event_type == "blocker":
        return str(payload.get("symptom", ""))[:160]
    if ev.event_type == "handoff":
        return str(payload.get("summary", ""))[:160]
    if ev.event_type == "claim":
        paths = payload.get("paths") or []
        return f"claimed {len(paths)} path(s)"
    return ev.event_type


async def claim_lease(
    session: AsyncSession,
    auth: ActorContext,
    task_id: str,
    paths: list[str],
    contracts: list[str] | None = None,
    ttl_minutes: int = 20,
    override_reason: str | None = None,
) -> dict[str, Any]:
    task_uuid = _parse_uuid(task_id, "task_id")
    task = (
        await session.execute(
            select(Task).where(and_(Task.id == task_uuid, Task.room_id == auth.room_id))
        )
    ).scalar_one_or_none()
    if task is None:
        raise NotFoundError("Task not found in this room")

    now = datetime.now(UTC)
    ttl = _clamp_ttl(ttl_minutes)
    expires_at = now + timedelta(minutes=ttl)

    clean_paths, _ = redact_value(paths or [])
    clean_contracts, _ = redact_value(contracts or [])
    clean_override = redact_text(override_reason)[0] if override_reason else None

    # Idempotently renew if the same owner already holds an active lease on this task.
    existing_stmt = (
        select(Lease)
        .where(
            and_(
                Lease.room_id == auth.room_id,
                Lease.task_id == task_uuid,
                Lease.owner == auth.member_name,
                Lease.expires_at > now,
            )
        )
        .limit(1)
    )
    lease = (await session.execute(existing_stmt)).scalar_one_or_none()
    renewed = lease is not None
    if lease is not None:
        lease.paths = list(clean_paths)
        lease.contracts = list(clean_contracts)
        lease.expires_at = expires_at
        lease.last_heartbeat = now
        lease.override_reason = clean_override
    else:
        lease = Lease(
            room_id=auth.room_id,
            task_id=task_uuid,
            owner=auth.member_name,
            paths=list(clean_paths),
            contracts=list(clean_contracts),
            mode="exclusive_intent",
            expires_at=expires_at,
            last_heartbeat=now,
            override_reason=clean_override,
        )
        session.add(lease)
    await session.flush()

    # Check advisory conflicts against all OTHER active leases in the same room.
    other_stmt = select(Lease).where(
        and_(
            Lease.room_id == auth.room_id,
            Lease.id != lease.id,
            Lease.expires_at > now,
        )
    )
    other_leases = list((await session.execute(other_stmt)).scalars().all())
    conflicts = detect_lease_conflicts(list(clean_paths), list(clean_contracts), other_leases)

    if task.status in {"todo", "claimed", "in_review"}:
        task.status = "claimed"
        task.assignee = auth.member_name
        task.updated_at = now

    claim_event = Event(
        room_id=auth.room_id,
        task_id=task_uuid,
        actor=auth.member_name,
        event_type="claim",
        payload={
            "lease_id": str(lease.id),
            "paths": list(clean_paths),
            "contracts": list(clean_contracts),
            "ttl_minutes": ttl,
            "renewed": renewed,
            "override_reason": clean_override,
            "conflict_count": len(conflicts),
        },
        compressed=False,
    )
    session.add(claim_event)
    await session.flush()

    return {
        "lease": _serialize_lease(lease),
        "renewed": renewed,
        "conflicts": conflicts,
    }


async def heartbeat_lease(
    session: AsyncSession,
    auth: ActorContext,
    redis: Redis,
    lease_id: str,
    ttl_minutes: int = 20,
    seat_ttl_seconds: int = 300,
) -> dict[str, Any]:
    lease_uuid = _parse_uuid(lease_id, "lease_id")
    lease = (
        await session.execute(
            select(Lease).where(and_(Lease.id == lease_uuid, Lease.room_id == auth.room_id))
        )
    ).scalar_one_or_none()
    if lease is None:
        raise NotFoundError("Lease not found in this room")
    if lease.owner != auth.member_name and auth.role != "owner":
        raise ForbiddenError("Only the lease owner or room owner can send heartbeats")

    now = datetime.now(UTC)
    ttl = _clamp_ttl(ttl_minutes)
    lease.expires_at = now + timedelta(minutes=ttl)
    lease.last_heartbeat = now
    await session.flush()

    new_seat_ttl = await refresh_active_seat(
        redis,
        room_id=auth.room_id,
        token_id=auth.token_id,
        member_name=auth.member_name,
        role=auth.role,
        ttl_seconds=seat_ttl_seconds,
    )
    return {
        "lease_id": str(lease.id),
        "task_id": str(lease.task_id),
        "owner": lease.owner,
        "expires_at": lease.expires_at.isoformat(),
        "last_heartbeat": lease.last_heartbeat.isoformat(),
        "seat_ttl_seconds": new_seat_ttl,
    }


async def record_activity(
    session: AsyncSession,
    auth: ActorContext,
    task_id: str,
    files_touched: list[str],
    note: str,
    wip_ref: str | None = None,
) -> dict[str, Any]:
    task_uuid = _parse_uuid(task_id, "task_id")
    task = (
        await session.execute(
            select(Task).where(and_(Task.id == task_uuid, Task.room_id == auth.room_id))
        )
    ).scalar_one_or_none()
    if task is None:
        raise NotFoundError("Task not found in this room")

    payload, redacted_count = redact_value(
        {
            "files_touched": files_touched or [],
            "note": note,
            "wip_ref": wip_ref,
        }
    )
    event = Event(
        room_id=auth.room_id,
        task_id=task_uuid,
        actor=auth.member_name,
        event_type="activity",
        payload=payload,
        compressed=False,
    )
    session.add(event)
    task.updated_at = datetime.now(UTC)
    await session.flush()

    return {
        "event_id": str(event.id),
        "task_id": str(task_uuid),
        "event_type": event.event_type,
        "compressed": event.compressed,
        "redacted_count": redacted_count,
        "created_at": event.created_at.isoformat(),
    }


async def post_blocker(
    session: AsyncSession,
    auth: ActorContext,
    task_id: str,
    severity: str,
    symptom: str,
    needs_from: str | None = None,
) -> dict[str, Any]:
    task_uuid = _parse_uuid(task_id, "task_id")
    sev = severity.strip().lower()
    if sev not in VALID_SEVERITIES:
        raise ValidationError(
            f"Invalid severity '{severity}'. Expected one of {sorted(VALID_SEVERITIES)}"
        )

    task = (
        await session.execute(
            select(Task).where(and_(Task.id == task_uuid, Task.room_id == auth.room_id))
        )
    ).scalar_one_or_none()
    if task is None:
        raise NotFoundError("Task not found in this room")

    payload, redacted_count = redact_value(
        {
            "severity": sev,
            "symptom": symptom,
            "needs_from": needs_from,
        }
    )
    task.status = "blocked"
    task.updated_at = datetime.now(UTC)

    event = Event(
        room_id=auth.room_id,
        task_id=task_uuid,
        actor=auth.member_name,
        event_type="blocker",
        payload=payload,
        compressed=False,
    )
    session.add(event)
    await session.flush()

    return {
        "event_id": str(event.id),
        "task_id": str(task_uuid),
        "status": task.status,
        "severity": sev,
        "redacted_count": redacted_count,
        "created_at": event.created_at.isoformat(),
    }


async def handoff_and_release(
    session: AsyncSession,
    auth: ActorContext,
    lease_id: str,
    status: str,
    summary: str,
    untested: str = "",
    next_step: str = "",
) -> dict[str, Any]:
    lease_uuid = _parse_uuid(lease_id, "lease_id")
    target_status = status.strip().lower()
    if target_status not in VALID_TASK_STATUSES:
        raise ValidationError(
            f"Invalid status '{status}'. Expected one of {sorted(VALID_TASK_STATUSES)}"
        )

    lease = (
        await session.execute(
            select(Lease).where(and_(Lease.id == lease_uuid, Lease.room_id == auth.room_id))
        )
    ).scalar_one_or_none()

    if lease is None:
        # Idempotent replay check: return prior handoff event for this lease_id if present.
        prior_stmt = (
            select(Event)
            .where(
                and_(
                    Event.room_id == auth.room_id,
                    Event.event_type == "handoff",
                    Event.payload["lease_id"].astext == str(lease_uuid),
                )
            )
            .order_by(desc(Event.created_at))
            .limit(1)
        )
        prior = (await session.execute(prior_stmt)).scalar_one_or_none()
        if prior is not None:
            return {
                "event_id": str(prior.id),
                "lease_id": str(lease_uuid),
                "task_id": str(prior.task_id) if prior.task_id else None,
                "status": prior.payload.get("status"),
                "released": True,
                "already_released": True,
                "created_at": prior.created_at.isoformat(),
            }
        raise NotFoundError("Lease not found in this room")

    if lease.owner != auth.member_name and auth.role != "owner":
        raise ForbiddenError("Only the lease owner or room owner can release this lease")

    task = (
        await session.execute(
            select(Task).where(and_(Task.id == lease.task_id, Task.room_id == auth.room_id))
        )
    ).scalar_one_or_none()

    payload, redacted_count = redact_value(
        {
            "lease_id": str(lease.id),
            "status": target_status,
            "summary": summary,
            "untested": untested,
            "next_step": next_step,
            "released": True,
        }
    )

    if task is not None:
        task.status = target_status
        task.summary = payload["summary"]
        if target_status == "todo":
            task.assignee = None
        task.updated_at = datetime.now(UTC)

    event = Event(
        room_id=auth.room_id,
        task_id=lease.task_id,
        actor=auth.member_name,
        event_type="handoff",
        payload=payload,
        compressed=False,
    )
    session.add(event)
    await session.delete(lease)
    await session.flush()

    return {
        "event_id": str(event.id),
        "lease_id": str(lease_uuid),
        "task_id": str(lease.task_id),
        "status": target_status,
        "released": True,
        "already_released": False,
        "redacted_count": redacted_count,
        "created_at": event.created_at.isoformat(),
    }


def _lease_to_dict(lease: Lease) -> dict[str, Any]:
    return {
        "id": lease.id,
        "task_id": lease.task_id,
        "owner": lease.owner,
        "paths": lease.paths or [],
        "contracts": lease.contracts or [],
        "mode": lease.mode,
        "expires_at": lease.expires_at,
        "last_heartbeat": lease.last_heartbeat,
        "override_reason": lease.override_reason,
    }


def _task_to_dict(task: Task, active_lease: Lease | None = None) -> dict[str, Any]:
    return {
        "id": task.id,
        "room_id": task.room_id,
        "title": task.title,
        "status": task.status,
        "assignee": task.assignee,
        "repo": task.repo,
        "branch": task.branch,
        "contracts": task.contracts or [],
        "summary": task.summary or "",
        "updated_at": task.updated_at,
        "active_lease": _lease_to_dict(active_lease) if active_lease is not None else None,
    }


async def list_tasks(
    session: AsyncSession,
    room_id: UUID,
    *,
    status: str | None = None,
    repo: str | None = None,
    assignee: str | None = None,
) -> list[dict[str, Any]]:
    stmt = select(Task).where(Task.room_id == room_id)
    if status:
        if status not in VALID_TASK_STATUSES:
            raise ValidationError(
                f"Invalid status '{status}'. Expected one of {sorted(VALID_TASK_STATUSES)}"
            )
        stmt = stmt.where(Task.status == status)
    if repo:
        stmt = stmt.where(Task.repo == repo)
    if assignee:
        stmt = stmt.where(Task.assignee == assignee)
    stmt = stmt.order_by(desc(Task.updated_at))
    tasks = list((await session.execute(stmt)).scalars().all())
    if not tasks:
        return []

    leases = await _fetch_active_leases(session, room_id)
    lease_by_task: dict[UUID, Lease] = {}
    for lease in leases:
        # Keep the longest-lived active lease per task for summary display.
        existing = lease_by_task.get(lease.task_id)
        if existing is None or lease.expires_at > existing.expires_at:
            lease_by_task[lease.task_id] = lease

    return [_task_to_dict(task, lease_by_task.get(task.id)) for task in tasks]


async def create_task(
    session: AsyncSession,
    auth: ActorContext,
    *,
    title: str,
    status: str = "todo",
    assignee: str | None = None,
    repo: str | None = None,
    branch: str | None = None,
    contracts: list[str] | None = None,
    summary: str = "",
) -> dict[str, Any]:
    if status not in VALID_TASK_STATUSES:
        raise ValidationError(
            f"Invalid status '{status}'. Expected one of {sorted(VALID_TASK_STATUSES)}"
        )
    clean_title, _ = redact_text(title.strip())
    clean_summary, _ = redact_text(summary.strip()) if summary else ("", 0)
    clean_contracts, _ = redact_value(contracts or [])
    now = datetime.now(UTC)
    task = Task(
        room_id=auth.room_id,
        title=clean_title,
        status=status,
        assignee=assignee.strip() if assignee and assignee.strip() else None,
        repo=repo.strip() if repo and repo.strip() else None,
        branch=branch.strip() if branch and branch.strip() else None,
        contracts=[str(c).strip() for c in clean_contracts if str(c).strip()],
        summary=clean_summary,
        updated_at=now,
    )
    session.add(task)
    await session.flush()
    return _task_to_dict(task, None)


async def update_task(
    session: AsyncSession,
    auth: ActorContext,
    *,
    task_id: UUID,
    updates: dict[str, Any],
) -> dict[str, Any]:
    task = (
        await session.execute(
            select(Task).where(and_(Task.id == task_id, Task.room_id == auth.room_id))
        )
    ).scalar_one_or_none()
    if task is None:
        raise NotFoundError("Task not found in this room")

    if "status" in updates and updates["status"] is not None:
        st = str(updates["status"]).strip().lower()
        if st not in VALID_TASK_STATUSES:
            raise ValidationError(
                f"Invalid status '{st}'. Expected one of {sorted(VALID_TASK_STATUSES)}"
            )
        task.status = st
    if "title" in updates and updates["title"] is not None:
        task.title = redact_text(str(updates["title"]).strip())[0]
    if "summary" in updates and updates["summary"] is not None:
        task.summary = redact_text(str(updates["summary"]).strip())[0]
    if "assignee" in updates:
        val = updates["assignee"]
        task.assignee = str(val).strip() if val and str(val).strip() else None
    if "repo" in updates:
        val = updates["repo"]
        task.repo = str(val).strip() if val and str(val).strip() else None
    if "branch" in updates:
        val = updates["branch"]
        task.branch = str(val).strip() if val and str(val).strip() else None
    if "contracts" in updates and updates["contracts"] is not None:
        clean_contracts, _ = redact_value(updates["contracts"])
        task.contracts = [str(c).strip() for c in clean_contracts if str(c).strip()]

    task.updated_at = datetime.now(UTC)
    await session.flush()

    active_leases = await _fetch_active_leases(session, auth.room_id)
    active_lease = next((le for le in active_leases if le.task_id == task.id), None)
    return _task_to_dict(task, active_lease)


async def delete_task(
    session: AsyncSession,
    auth: ActorContext,
    *,
    task_id: UUID,
) -> None:
    task = (
        await session.execute(
            select(Task).where(and_(Task.id == task_id, Task.room_id == auth.room_id))
        )
    ).scalar_one_or_none()
    if task is None:
        raise NotFoundError("Task not found in this room")
    await session.delete(task)
    await session.flush()


async def list_tokens(
    session: AsyncSession,
    room_id: UUID,
    redis: Redis,
) -> list[dict[str, Any]]:
    stmt = (
        select(ApiToken)
        .where(ApiToken.room_id == room_id)
        .order_by(ApiToken.revoked_at.is_not(None).asc(), desc(ApiToken.created_at))
    )
    rows = list((await session.execute(stmt)).scalars().all())
    active_seats = await list_active_seats(redis, room_id)
    seat_by_id = {str(s["token_id"]): int(s["ttl_seconds"]) for s in active_seats}

    return [
        {
            "id": tok.id,
            "room_id": tok.room_id,
            "member_name": tok.member_name,
            "role": tok.role,
            "revoked_at": tok.revoked_at,
            "last_seen_at": tok.last_seen_at,
            "created_at": tok.created_at,
            "seat_active": str(tok.id) in seat_by_id and tok.revoked_at is None,
            "seat_ttl_seconds": seat_by_id.get(str(tok.id), 0) if tok.revoked_at is None else 0,
        }
        for tok in rows
    ]


async def list_events(
    session: AsyncSession,
    room_id: UUID,
    *,
    event_type: str | None = None,
    compressed: bool | None = None,
    task_id: UUID | None = None,
    query: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    filters = [Event.room_id == room_id]
    if event_type:
        filters.append(Event.event_type == event_type.strip().lower())
    if compressed is not None:
        filters.append(Event.compressed.is_(compressed))
    if task_id is not None:
        filters.append(Event.task_id == task_id)
    if query and query.strip():
        pattern = f"%{query.strip()}%"
        filters.append(
            or_(
                Event.actor.ilike(pattern),
                Event.event_type.ilike(pattern),
                Event.payload.cast(String).ilike(pattern),
            )
        )

    total = int(
        (await session.execute(select(func.count(Event.id)).where(and_(*filters)))).scalar_one()
    )
    stmt = (
        select(Event)
        .where(and_(*filters))
        .order_by(desc(Event.created_at), desc(Event.id))
        .limit(max(1, min(limit, 200)))
        .offset(max(0, offset))
    )
    rows = list((await session.execute(stmt)).scalars().all())
    return {
        "items": [
            {
                "id": ev.id,
                "room_id": ev.room_id,
                "task_id": ev.task_id,
                "actor": ev.actor,
                "event_type": ev.event_type,
                "payload": ev.payload or {},
                "compressed": ev.compressed,
                "created_at": ev.created_at,
            }
            for ev in rows
        ],
        "total": total,
        "limit": max(1, min(limit, 200)),
        "offset": max(0, offset),
    }


async def get_conflicts_matrix(
    session: AsyncSession,
    room_id: UUID,
) -> list[dict[str, Any]]:
    leases = await _fetch_active_leases(session, room_id)
    edges: list[dict[str, Any]] = []
    for i in range(len(leases)):
        la = leases[i]
        rest = leases[i + 1 :]
        if not rest:
            break
        hits = detect_lease_conflicts(la.paths or [], la.contracts or [], rest)
        for hit in hits:
            edges.append(
                {
                    "lease_a_id": la.id,
                    "lease_b_id": UUID(hit["lease_id"]),
                    "task_a_id": la.task_id,
                    "task_b_id": UUID(hit["task_id"]),
                    "owner_a": la.owner,
                    "owner_b": hit["owner"],
                    "overlapping_paths": hit["overlapping_paths"],
                    "overlapping_contracts": hit["overlapping_contracts"],
                }
            )
    return edges
