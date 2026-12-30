import json
from contextvars import ContextVar

from starlette.types import ASGIApp, Receive, Scope, Send

from app.auth import AuthenticationError, SeatLimitError, authenticate_and_claim_seat
from app.services.board import ActorContext

current_auth_ctx: ContextVar[ActorContext | None] = ContextVar("current_auth_ctx", default=None)


def get_current_mcp_auth() -> ActorContext:
    ctx = current_auth_ctx.get()
    if ctx is None:
        raise RuntimeError("Missing MCP authentication context")
    return ctx


async def _send_json_error(
    send: Send,
    status_code: int,
    payload: dict,
    headers: list[tuple[bytes, bytes]] | None = None,
) -> None:
    body = json.dumps(payload).encode("utf-8")
    resp_headers: list[tuple[bytes, bytes]] = [
        (b"content-type", b"application/json"),
        (b"content-length", str(len(body)).encode("ascii")),
    ]
    if headers:
        resp_headers.extend(headers)
    await send(
        {
            "type": "http.response.start",
            "status": status_code,
            "headers": resp_headers,
        }
    )
    await send({"type": "http.response.body", "body": body})


class McpAuthAndSeatMiddleware:
    """ASGI middleware authenticating bearer tokens and enforcing Redis seats for `/mcp`."""

    def __init__(self, app: ASGIApp, runtime_state) -> None:
        self.app = app
        self.runtime_state = runtime_state

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        if path != "/mcp" and not path.startswith("/mcp/"):
            await _send_json_error(send, 404, {"error": "Not found"})
            return

        auth_header: str | None = None
        for name, value in scope.get("headers", []):
            if name.lower() == b"authorization":
                auth_header = value.decode("latin-1")
                break

        try:
            auth = await authenticate_and_claim_seat(
                auth_header,
                session_factory=self.runtime_state.session_factory,
                redis=self.runtime_state.redis,
                settings=self.runtime_state.settings,
            )
        except AuthenticationError as exc:
            await _send_json_error(
                send,
                401,
                {"error": {"code": "UNAUTHORIZED", "message": exc.message}},
                headers=[(b"www-authenticate", b"Bearer")],
            )
            return
        except SeatLimitError as exc:
            await _send_json_error(send, 429, exc.to_payload())
            return

        token = current_auth_ctx.set(auth)
        try:
            await self.app(scope, receive, send)
        finally:
            current_auth_ctx.reset(token)
