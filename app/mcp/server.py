from typing import Any

from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from pydantic import Field

from app.db import tenant_session
from app.mcp.middleware import get_current_mcp_auth
from app.services import board
from app.worker.queue import maybe_enqueue_on_threshold


def create_mcp_server(runtime_state) -> FastMCP:
    """Create the stateless Streamable HTTP MCP server with 6 tenant-scoped tools."""
    security = TransportSecuritySettings(
        enable_dns_rebinding_protection=True,
        allowed_hosts=runtime_state.settings.allowed_hosts_list,
    )
    mcp = FastMCP(
        name="Agentic Work Board",
        stateless_http=True,
        json_response=True,
        streamable_http_path="/mcp",
        transport_security=security,
    )

    @mcp.tool()
    async def board_snapshot(
        repo: str | None = None,
        include_raw_events: bool = False,
    ) -> dict[str, Any]:
        """Return latest digest, active leases, open blockers, and recent activity for the room."""
        auth = get_current_mcp_auth()
        async with tenant_session(runtime_state.session_factory, auth.room_id) as session:
            return await board.get_board_snapshot(
                session,
                auth.room_id,
                repo=repo,
                include_raw_events=include_raw_events,
            )

    @mcp.tool()
    async def claim_lease(
        task_id: str,
        paths: list[str],
        contracts: list[str] = Field(default_factory=list),
        ttl_minutes: int = 20,
        override_reason: str | None = None,
    ) -> dict[str, Any]:
        """Create or renew an advisory lease and return any overlapping path/contract conflicts."""
        auth = get_current_mcp_auth()
        async with tenant_session(runtime_state.session_factory, auth.room_id) as session:
            return await board.claim_lease(
                session,
                auth,
                task_id=task_id,
                paths=paths,
                contracts=contracts,
                ttl_minutes=ttl_minutes,
                override_reason=override_reason,
            )

    @mcp.tool()
    async def heartbeat(lease_id: str, ttl_minutes: int = 20) -> dict[str, Any]:
        """Extend an active lease TTL and refresh the caller's active seat in Redis."""
        auth = get_current_mcp_auth()
        async with tenant_session(runtime_state.session_factory, auth.room_id) as session:
            return await board.heartbeat_lease(
                session,
                auth,
                runtime_state.redis,
                lease_id=lease_id,
                ttl_minutes=ttl_minutes,
                seat_ttl_seconds=runtime_state.settings.seat_ttl_seconds,
            )

    async def _check_threshold(auth) -> None:
        await maybe_enqueue_on_threshold(
            session_factory=runtime_state.session_factory,
            redis=runtime_state.redis,
            arq_pool=getattr(runtime_state, "arq_pool", None),
            room_id=auth.room_id,
            plan_tier=auth.plan_tier,
            settings=runtime_state.settings,
        )

    @mcp.tool()
    async def record_activity(
        task_id: str,
        files_touched: list[str],
        note: str,
        wip_ref: str | None = None,
    ) -> dict[str, Any]:
        """Append a secret-redacted activity event (`compressed=false`) for a task."""
        auth = get_current_mcp_auth()
        async with tenant_session(runtime_state.session_factory, auth.room_id) as session:
            result = await board.record_activity(
                session,
                auth,
                task_id=task_id,
                files_touched=files_touched,
                note=note,
                wip_ref=wip_ref,
            )
        await _check_threshold(auth)
        return result

    @mcp.tool()
    async def post_blocker(
        task_id: str,
        severity: str,
        symptom: str,
        needs_from: str | None = None,
    ) -> dict[str, Any]:
        """Mark a task as blocked and append a sanitized blocker event."""
        auth = get_current_mcp_auth()
        async with tenant_session(runtime_state.session_factory, auth.room_id) as session:
            result = await board.post_blocker(
                session,
                auth,
                task_id=task_id,
                severity=severity,
                symptom=symptom,
                needs_from=needs_from,
            )
        await _check_threshold(auth)
        return result

    @mcp.tool()
    async def handoff_and_release(
        lease_id: str,
        status: str,
        summary: str,
        untested: str = "",
        next_step: str = "",
    ) -> dict[str, Any]:
        """Release the lease, update the task, and record a structured handoff event."""
        auth = get_current_mcp_auth()
        async with tenant_session(runtime_state.session_factory, auth.room_id) as session:
            result = await board.handoff_and_release(
                session,
                auth,
                lease_id=lease_id,
                status=status,
                summary=summary,
                untested=untested,
                next_step=next_step,
            )
        if not result.get("already_released"):
            await _check_threshold(auth)
        return result

    return mcp
