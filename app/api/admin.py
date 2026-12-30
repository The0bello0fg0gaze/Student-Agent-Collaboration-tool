from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import and_, select

from app.auth import ensure_room_member, ensure_room_owner, get_auth_context, require_bootstrap_key
from app.db import set_current_room_id, tenant_session
from app.models import ApiToken, Room
from app.schemas import (
    CompressRoomResponse,
    CreateRoomRequest,
    CreateRoomResponse,
    CreateTokenRequest,
    CreateTokenResponse,
    RevokeTokenResponse,
    RoomOut,
    RoomStatusResponse,
)
from app.security import TIER_MAX_SEATS, generate_raw_token, hash_token
from app.services.board import ActorContext, NotFoundError, get_room_status
from app.services.seats import release_seat
from app.worker.queue import enqueue_room_compression, manual_compress_ratelimit_key

router = APIRouter(prefix="/api/v1", tags=["admin"])


@router.post(
    "/rooms",
    response_model=CreateRoomResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_bootstrap_key)],
)
async def create_room(body: CreateRoomRequest, request: Request) -> CreateRoomResponse:
    settings = request.app.state.settings
    room_id = uuid4()
    max_seats = TIER_MAX_SEATS[body.plan_tier]
    raw_token = generate_raw_token()
    token_digest = hash_token(raw_token, settings.token_pepper)

    async with request.app.state.session_factory() as session:
        async with session.begin():
            await set_current_room_id(session, room_id)
            room = Room(
                id=room_id,
                name=body.name.strip(),
                plan_tier=body.plan_tier,
                max_seats=max_seats,
            )
            session.add(room)
            await session.flush()

            token_row = ApiToken(
                room_id=room_id,
                member_name=body.owner_name.strip(),
                role="owner",
                token_hash=token_digest,
            )
            session.add(token_row)
            await session.flush()

    return CreateRoomResponse(
        room=RoomOut.model_validate(room),
        token_id=token_row.id,
        member_name=token_row.member_name,
        role=token_row.role,  # type: ignore[arg-type]
        token=raw_token,
        created_at=token_row.created_at,
    )


@router.post(
    "/rooms/{room_id}/tokens",
    response_model=CreateTokenResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_token(
    room_id: UUID,
    body: CreateTokenRequest,
    request: Request,
    auth: ActorContext = Depends(get_auth_context),
) -> CreateTokenResponse:
    ensure_room_owner(auth, room_id)
    settings = request.app.state.settings
    raw_token = generate_raw_token()
    token_digest = hash_token(raw_token, settings.token_pepper)

    async with tenant_session(request.app.state.session_factory, room_id) as session:
        token_row = ApiToken(
            room_id=room_id,
            member_name=body.member_name.strip(),
            role=body.role,
            token_hash=token_digest,
        )
        session.add(token_row)
        await session.flush()

    return CreateTokenResponse(
        token_id=token_row.id,
        room_id=token_row.room_id,
        member_name=token_row.member_name,
        role=token_row.role,  # type: ignore[arg-type]
        token=raw_token,
        created_at=token_row.created_at,
    )


@router.delete(
    "/rooms/{room_id}/tokens/{token_id}",
    response_model=RevokeTokenResponse,
)
async def revoke_token(
    room_id: UUID,
    token_id: UUID,
    request: Request,
    auth: ActorContext = Depends(get_auth_context),
) -> RevokeTokenResponse:
    ensure_room_owner(auth, room_id)

    async with tenant_session(request.app.state.session_factory, room_id) as session:
        token_row = (
            await session.execute(
                select(ApiToken).where(
                    and_(ApiToken.id == token_id, ApiToken.room_id == room_id)
                )
            )
        ).scalar_one_or_none()
        if token_row is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Token not found in this room",
            )
        if token_row.revoked_at is None:
            token_row.revoked_at = datetime.now(UTC)
        await session.flush()
        revoked_at = token_row.revoked_at
        member_name = token_row.member_name

    seat_released = await release_seat(request.app.state.redis, room_id, token_id)
    return RevokeTokenResponse(
        token_id=token_id,
        room_id=room_id,
        member_name=member_name,
        revoked_at=revoked_at,
        seat_released=seat_released,
    )


@router.get(
    "/rooms/{room_id}/status",
    response_model=RoomStatusResponse,
)
async def room_status(
    room_id: UUID,
    request: Request,
    auth: ActorContext = Depends(get_auth_context),
) -> RoomStatusResponse:
    ensure_room_member(auth, room_id)

    try:
        async with tenant_session(request.app.state.session_factory, room_id) as session:
            data = await get_room_status(session, room_id, request.app.state.redis)
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    return RoomStatusResponse.model_validate(data)


@router.post(
    "/rooms/{room_id}/compress",
    response_model=CompressRoomResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def trigger_room_compression(
    room_id: UUID,
    request: Request,
    auth: ActorContext = Depends(get_auth_context),
) -> CompressRoomResponse:
    ensure_room_owner(auth, room_id)
    settings = request.app.state.settings
    redis = request.app.state.redis

    rl_key = manual_compress_ratelimit_key(room_id)
    cooldown = settings.manual_compress_cooldown_seconds
    allowed = await redis.set(rl_key, "1", nx=True, ex=cooldown)
    if not allowed:
        retry_after = max(1, int(await redis.ttl(rl_key)))
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={
                "error": {
                    "code": "RATE_LIMITED",
                    "message": f"Manual compression rate limited. Retry in {retry_after}s.",
                    "retry_after_seconds": retry_after,
                }
            },
            headers={"Retry-After": str(retry_after)},
        )

    result = await enqueue_room_compression(
        redis,
        room_id=room_id,
        plan_tier=auth.plan_tier,
        reason="manual",
        settings=settings,
        arq_pool=getattr(request.app.state, "arq_pool", None),
    )
    return CompressRoomResponse.model_validate(result)
