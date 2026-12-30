from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.admin import router as admin_router
from app.api.health import router as health_router
from app.config import Settings, get_settings
from app.db import create_engine_and_sessionmaker
from app.mcp.middleware import McpAuthAndSeatMiddleware
from app.mcp.server import create_mcp_server
from app.redis_client import create_redis_client
from app.worker.queue import create_arq_pool


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or get_settings()
    engine, session_factory = create_engine_and_sessionmaker(cfg.database_url)
    redis = create_redis_client(cfg.redis_url)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        arq_pool = await create_arq_pool(cfg.redis_url)
        app.state.arq_pool = arq_pool
        async with mcp.session_manager.run():
            try:
                yield
            finally:
                await arq_pool.aclose()
                await redis.aclose()
                await engine.dispose()

    app = FastAPI(
        title="Agentic Work Board",
        version="0.1.0",
        description="Multi-tenant SaaS Agentic Work Board backend (Phases 1–4)",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins_list,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["Authorization", "Content-Type", "X-Admin-Key"],
        expose_headers=["Retry-After"],
    )
    app.state.settings = cfg
    app.state.engine = engine
    app.state.session_factory = session_factory
    app.state.redis = redis
    app.state.arq_pool = None

    mcp = create_mcp_server(app.state)
    mcp_asgi_app = McpAuthAndSeatMiddleware(mcp.streamable_http_app(), app.state)
    app.state.mcp = mcp

    app.include_router(health_router)
    app.include_router(admin_router)
    # Mount at "/" after REST routes so POST /mcp avoids a 307 trailing-slash redirect.
    app.mount("/", mcp_asgi_app)

    return app


app = create_app()
