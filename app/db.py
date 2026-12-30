from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)


def create_engine_and_sessionmaker(
    database_url: str,
) -> tuple[AsyncEngine, async_sessionmaker[AsyncSession]]:
    engine = create_async_engine(
        database_url,
        pool_pre_ping=True,
        pool_size=10,
        max_overflow=20,
    )
    session_factory = async_sessionmaker(
        bind=engine,
        class_=AsyncSession,
        expire_on_commit=False,
        autoflush=False,
    )
    return engine, session_factory


async def set_current_room_id(session: AsyncSession, room_id: UUID) -> None:
    """Set transaction-local PostgreSQL RLS tenant context (`app.current_room_id`)."""
    await session.execute(
        text("SELECT set_config('app.current_room_id', :room_id, true)"),
        {"room_id": str(room_id)},
    )


@asynccontextmanager
async def tenant_session(
    session_factory: async_sessionmaker[AsyncSession],
    room_id: UUID,
) -> AsyncIterator[AsyncSession]:
    """Open a transactional async session strictly scoped to `room_id` via RLS."""
    async with session_factory() as session:
        async with session.begin():
            await set_current_room_id(session, room_id)
            yield session
