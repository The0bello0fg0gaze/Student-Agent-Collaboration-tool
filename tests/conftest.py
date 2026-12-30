import json
import os
from collections.abc import AsyncIterator
from typing import Any
from uuid import UUID

import httpx
import pytest
import pytest_asyncio
from alembic import command
from alembic.config import Config
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import Settings
from app.db import tenant_session
from app.main import create_app
from app.models import Digest, Task

TEST_DB_URL = os.getenv(
    "TEST_DATABASE_URL",
    "postgresql+asyncpg://board_app:board_app_dev@localhost:5432/work_board_test",
)
TEST_MIGRATION_URL = os.getenv(
    "TEST_DATABASE_MIGRATION_URL",
    "postgresql+asyncpg://postgres:postgres_dev@localhost:5432/work_board_test",
)
TEST_REDIS_URL = os.getenv("TEST_REDIS_URL", "redis://localhost:6379/1")
TEST_PEPPER = "test-pepper-at-least-16-bytes-long-0123456789"


def _run_migrations_sync() -> None:
    cfg = Config("alembic.ini")
    cfg.set_main_option("sqlalchemy.url", TEST_MIGRATION_URL)
    command.upgrade(cfg, "head")


@pytest.fixture(scope="session")
def migrated_test_db() -> str:
    _run_migrations_sync()
    return TEST_DB_URL


@pytest.fixture
def test_settings(migrated_test_db: str) -> Settings:
    return Settings(
        app_env="test",
        database_url=migrated_test_db,
        database_migration_url=TEST_MIGRATION_URL,
        redis_url=TEST_REDIS_URL,
        token_pepper=TEST_PEPPER,
        seat_ttl_seconds=300,
        mcp_allowed_hosts="localhost,localhost:*,127.0.0.1,127.0.0.1:*,testserver",
        admin_bootstrap_key="",
    )


@pytest_asyncio.fixture
async def clean_state(migrated_test_db: str) -> AsyncIterator[None]:
    """Truncate DB tables and flush Redis test DB before each test."""
    admin_engine = create_async_engine(TEST_MIGRATION_URL)
    async with admin_engine.begin() as conn:
        await conn.execute(
            text("TRUNCATE TABLE digests, events, leases, tasks, api_tokens, rooms CASCADE")
        )
    await admin_engine.dispose()

    from redis.asyncio import Redis

    r = Redis.from_url(TEST_REDIS_URL, decode_responses=True)
    await r.flushdb()
    await r.aclose()
    yield


@pytest_asyncio.fixture
async def app(test_settings: Settings, clean_state: None):
    """Run FastAPI + FastMCP lifespan in a single task so anyio cancel scopes exit cleanly."""
    import asyncio

    application = create_app(test_settings)
    ready = asyncio.Event()
    stop = asyncio.Event()
    startup_error: list[BaseException] = []

    async def _run_lifespan() -> None:
        try:
            async with application.router.lifespan_context(application):
                ready.set()
                await stop.wait()
        except BaseException as exc:
            startup_error.append(exc)
            ready.set()

    task = asyncio.create_task(_run_lifespan())
    await ready.wait()
    if startup_error:
        await task
        raise startup_error[0]
    try:
        yield application
    finally:
        stop.set()
        await task


@pytest_asyncio.fixture
async def client(app) -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as ac:
        yield ac


async def create_room(
    client: httpx.AsyncClient,
    name: str,
    plan_tier: str = "starter",
    owner_name: str = "owner",
    headers: dict[str, str] | None = None,
) -> dict[str, Any]:
    resp = await client.post(
        "/api/v1/rooms",
        json={"name": name, "plan_tier": plan_tier, "owner_name": owner_name},
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def mint_token(
    client: httpx.AsyncClient,
    room_id: str,
    owner_token: str,
    member_name: str,
    role: str = "member",
) -> dict[str, Any]:
    resp = await client.post(
        f"/api/v1/rooms/{room_id}/tokens",
        json={"member_name": member_name, "role": role},
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def seed_task(
    app,
    room_id: str | UUID,
    title: str,
    *,
    repo: str = "acme/api",
    branch: str = "main",
    status: str = "todo",
    contracts: list[str] | None = None,
) -> UUID:
    rid = UUID(str(room_id))
    async with tenant_session(app.state.session_factory, rid) as session:
        task = Task(
            room_id=rid,
            title=title,
            repo=repo,
            branch=branch,
            status=status,
            contracts=contracts or [],
        )
        session.add(task)
        await session.flush()
        return task.id


async def seed_digest(
    app,
    room_id: str | UUID,
    content: str,
    token_estimate: int = 42,
) -> UUID:
    rid = UUID(str(room_id))
    async with tenant_session(app.state.session_factory, rid) as session:
        digest = Digest(
            room_id=rid,
            content=content,
            token_estimate=token_estimate,
        )
        session.add(digest)
        await session.flush()
        return digest.id


async def mcp_rpc(
    client: httpx.AsyncClient,
    token: str,
    method: str,
    params: dict[str, Any] | None = None,
    req_id: int = 1,
) -> httpx.Response:
    return await client.post(
        "/mcp",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/json, text/event-stream",
            "Content-Type": "application/json",
        },
        json={
            "jsonrpc": "2.0",
            "id": req_id,
            "method": method,
            "params": params or {},
        },
    )


def parse_mcp_tool_result(resp: httpx.Response) -> tuple[bool, Any]:
    """Return `(is_error, parsed_content)` from a stateless JSON-mode MCP tools/call response."""
    assert resp.status_code == 200, f"Unexpected HTTP {resp.status_code}: {resp.text}"
    body = resp.json()
    assert "result" in body, f"Missing RPC result: {body}"
    result = body["result"]
    is_error = bool(result.get("isError", False))
    if "structuredContent" in result and isinstance(result["structuredContent"], dict):
        return is_error, result["structuredContent"]
    content = result.get("content", [])
    if content and content[0].get("type") == "text":
        text_val = content[0]["text"]
        try:
            return is_error, json.loads(text_val)
        except json.JSONDecodeError:
            return is_error, text_val
    return is_error, result


async def call_tool(
    client: httpx.AsyncClient,
    token: str,
    tool_name: str,
    arguments: dict[str, Any],
) -> tuple[bool, Any]:
    resp = await mcp_rpc(
        client,
        token,
        "tools/call",
        {"name": tool_name, "arguments": arguments},
    )
    return parse_mcp_tool_result(resp)
