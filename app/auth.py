from datetime import UTC, datetime
from uuid import UUID

from fastapi import Header, HTTPException, Request, status
from redis.asyncio import Redis
from sqlalchemy import text, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.db import set_current_room_id
from app.models import ApiToken
from app.security import constant_time_equal, hash_token, parse_bearer_token
from app.services.board import ActorContext
from app.services.seats import acquire_or_refresh_seat


class AuthenticationError(Exception):
    def __init__(self, message: str = "Invalid or revoked API token") -> None:
        super().__init__(message)
        self.message = message


class SeatLimitError(Exception):
    def __init__(self, max_seats: int, active_seats: list[dict]) -> None:
        super().__init__(f"Active seat limit ({max_seats}) reached")
        self.max_seats = max_seats
        self.active_seats = active_seats

    def to_payload(self) -> dict:
        return {
            "error": {
                "code": "SEAT_LIMIT_REACHED",
                "message": f"Active seat limit ({self.max_seats}) reached for room.",
                "max_seats": self.max_seats,
                "active_seats": self.active_seats,
            }
        }


async def authenticate_and_claim_seat(
    authorization_header: str | None,
    *,
    session_factory: async_sessionmaker[AsyncSession],
    redis: Redis,
    settings: Settings,
) -> ActorContext:
    """Validate bearer token, update last_seen_at, and enforce Redis seat limit."""
    raw_token = parse_bearer_token(authorization_header)
    if raw_token is None:
        raise AuthenticationError("Missing or malformed Bearer token")

    token_digest = hash_token(raw_token, settings.token_pepper)

    async with session_factory() as session:
        async with session.begin():
            row = (
                await session.execute(
                    text("SELECT * FROM resolve_api_token(:token_hash)"),
                    {"token_hash": token_digest},
                )
            ).mappings().one_or_none()
            if row is None or row["revoked_at"] is not None:
                raise AuthenticationError("Invalid or revoked API token")

            auth = ActorContext(
                room_id=row["room_id"],
                token_id=row["token_id"],
                member_name=row["member_name"],
                role=row["role"],
                max_seats=row["max_seats"],
                plan_tier=row["plan_tier"],
            )

            seat_result = await acquire_or_refresh_seat(
                redis,
                room_id=auth.room_id,
                token_id=auth.token_id,
                member_name=auth.member_name,
                role=auth.role,
                max_seats=auth.max_seats,
                ttl_seconds=settings.seat_ttl_seconds,
            )
            if not seat_result.allowed:
                raise SeatLimitError(auth.max_seats, seat_result.active_seats)

            await set_current_room_id(session, auth.room_id)
            await session.execute(
                update(ApiToken)
                .where(ApiToken.id == auth.token_id, ApiToken.room_id == auth.room_id)
                .values(last_seen_at=datetime.now(UTC))
            )

    return auth


async def require_bootstrap_key(
    request: Request,
    x_admin_key: str | None = Header(default=None, alias="X-Admin-Key"),
) -> None:
    """Guard room creation when `ADMIN_BOOTSTRAP_KEY` is configured."""
    settings: Settings = request.app.state.settings
    expected = settings.admin_bootstrap_key
    if not expected:
        return
    if not x_admin_key or not constant_time_equal(x_admin_key, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing X-Admin-Key",
        )


async def get_auth_context(
    request: Request,
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> ActorContext:
    try:
        return await authenticate_and_claim_seat(
            authorization,
            session_factory=request.app.state.session_factory,
            redis=request.app.state.redis,
            settings=request.app.state.settings,
        )
    except AuthenticationError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=exc.message,
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc
    except SeatLimitError as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=exc.to_payload(),
        ) from exc


def ensure_room_member(auth: ActorContext, room_id: UUID) -> None:
    if auth.room_id != room_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Token is not authorized for this room",
        )


def ensure_room_owner(auth: ActorContext, room_id: UUID) -> None:
    ensure_room_member(auth, room_id)
    if auth.role != "owner":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Owner role required for this action",
        )
