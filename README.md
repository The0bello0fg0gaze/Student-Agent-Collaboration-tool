# Agentic Work Board — Backend (Phases 1 & 2)

Multi-tenant SaaS backend for coordinating AI coding agents across shared repositories. Built with **Python 3.12+**, **FastAPI**, **SQLAlchemy 2.0 (async + `asyncpg`)**, **Alembic**, **PostgreSQL 16 (Row-Level Security)**, **Redis 7**, **ARQ**, and a stateless **MCP Streamable HTTP** endpoint mounted at `/mcp`.

- **Phase 1**: Multi-tenant schema + RLS, HMAC-SHA256 tokens, uniform Redis seat enforcement (`SEAT_LIMIT_REACHED`), secret redaction, minimal REST Admin API, and 6 stateless MCP tools.
- **Phase 2**: Tier-isolated ARQ compression worker fleet (`queue:team`, `queue:pro`, `queue:starter`), threshold + periodic scheduler triggers, distributed lock (`lock:compress:{room_id}`), two-stage hierarchical summarization with prompt-injection defenses and output redaction, plus manual trigger & observability fields.

## Directory Structure

```text
Remote_Agent_Board/
├── Dockerfile                   # Shared image for worker & scheduler services
├── docker-compose.yml           # PostgreSQL 16, Redis 7, ARQ worker, scheduler
├── .env.example                 # Configuration template (Phases 1 & 2)
├── pyproject.toml               # Dependencies, pytest, ruff config
├── alembic.ini                  # Alembic configuration
├── docker/postgres/
│   └── init-app-role.sql        # Non-superuser `board_app` role (NOBYPASSRLS)
├── migrations/
│   └── versions/
│       ├── 0001_initial_schema_and_rls.py
│       └── 0002_phase2_compression_helpers.py
├── app/
│   ├── main.py                  # FastAPI app, lifespan (ARQ pool + FastMCP), routes
│   ├── config.py                # Pydantic settings (API + worker + provider tiers)
│   ├── db.py                    # Async engine + RLS `app.current_room_id` session helper
│   ├── redis_client.py          # Async Redis client
│   ├── models.py                # 6 SQLAlchemy 2.0 ORM models
│   ├── schemas.py               # Pydantic v2 API schemas
│   ├── security.py              # `brd_live_*` minting & HMAC-SHA256 hashing
│   ├── auth.py                  # Bearer auth, bootstrap guard, uniform seat enforcement
│   ├── api/
│   │   ├── health.py            # GET /health
│   │   └── admin.py             # /api/v1/rooms* (5 endpoints incl. POST /compress)
│   ├── mcp/
│   │   ├── middleware.py        # ASGI bearer auth + Redis seat check for /mcp
│   │   └── server.py            # Stateless Streamable HTTP MCP server (6 tools)
│   ├── services/
│   │   ├── seats.py             # Atomic Lua Redis seat limiter
│   │   ├── redaction.py         # Recursive secret redaction filter
│   │   ├── conflicts.py         # Advisory path glob/prefix & contract overlap detector
│   │   └── board.py             # Tenant-scoped domain logic shared by REST & MCP
│   └── worker/
│       ├── providers.py         # SummarizerProvider (`openai_compatible`, `ollama`)
│       ├── prompts.py           # Untrusted-data delimiters & injection defenses
│       ├── queue.py             # Tier queues, dedupe key, token-safe lock, threshold hook
│       ├── pipeline.py          # Two-stage compression pipeline + atomic persist
│       ├── tasks.py             # ARQ task + retry/backoff + tier WorkerSettings
│       ├── __main__.py          # CLI: `python -m app.worker --tier all|team|pro|starter`
│       └── scheduler.py         # Periodic cadence enqueue loop
└── tests/
    ├── conftest.py
    ├── test_redaction.py
    ├── test_conflicts.py
    ├── test_tenant_isolation.py
    ├── test_token_revocation.py
    ├── test_seat_limits.py
    ├── test_mcp_workflows.py
    ├── test_compression_triggers.py
    └── test_compression_pipeline.py
```

## Quickstart (Windows PowerShell)

### 1. Create `.env` and start infrastructure + worker fleet
```powershell
Copy-Item .env.example .env
# Edit .env to set TOKEN_PEPPER and SUMMARIZER_* provider settings

docker compose up -d --build --wait
```

### 2. Install local venv (for API dev / running tests)
```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
```

### 3. Run database migrations
```powershell
.\.venv\Scripts\alembic.exe upgrade head
```

### 4. Start the API + MCP server
```powershell
.\.venv\Scripts\uvicorn.exe app.main:app --reload --host 0.0.0.0 --port 8000
```

- Health check: `GET http://localhost:8000/health`
- Interactive docs: `http://localhost:8000/docs`
- MCP endpoint: `POST http://localhost:8000/mcp`

### Running Worker / Scheduler Outside Docker
```powershell
# All tier queues (queue:team, queue:pro, queue:starter) in one process
.\.venv\Scripts\python.exe -m app.worker --tier all

# Or dedicate processes per tier in production
.\.venv\Scripts\python.exe -m app.worker --tier team
.\.venv\Scripts\python.exe -m app.worker --tier pro
.\.venv\Scripts\python.exe -m app.worker --tier starter

# Periodic cadence scheduler loop
.\.venv\Scripts\python.exe -m app.worker.scheduler
```

## Phase 2 Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `SUMMARIZER_PROVIDER` | `openai_compatible` | `openai_compatible` (OpenAI/vLLM/LiteLLM) or `ollama` |
| `SUMMARIZER_BASE_URL` | `https://api.openai.com/v1` | Endpoint base URL (`http://localhost:11434` for Ollama) |
| `SUMMARIZER_API_KEY` | `""` | Bearer API key (optional for local Ollama / self-hosted vLLM) |
| `SUMMARIZER_TIMEOUT_SECONDS` | `45` | HTTP request timeout per LLM call |
| `SUMMARIZER_MODEL_STARTER` | `gpt-4o-mini` | Model for `starter` tier rooms |
| `SUMMARIZER_MODEL_PRO` | `gpt-4o-mini` | Model for `pro` tier rooms |
| `SUMMARIZER_MODEL_TEAM` | `gpt-4o` | Model for `team` tier rooms |
| `SUMMARIZER_{PROVIDER,BASE_URL,API_KEY}_{TIER}` | *(unset)* | Optional per-tier overrides (`STARTER`, `PRO`, `TEAM`) |
| `COMPRESS_THRESHOLD_{STARTER,PRO,TEAM}` | `25` / `15` / `10` | Uncompressed event count triggering immediate enqueue |
| `COMPRESS_CADENCE_{STARTER,PRO,TEAM}_SECONDS` | `2700` / `900` / `300` | Scheduler cadence (45m / 15m / 5m) |
| `SCHEDULER_POLL_SECONDS` | `30` | Scheduler DB scan interval |
| `COMPRESS_BATCH_SIZE` | `50` | Max oldest uncompressed events per job |
| `COMPRESS_LOCK_TTL_SECONDS` | `180` | TTL for `lock:compress:{room_id}` |
| `COMPRESS_MAX_TRIES` | `3` | Retry limit with exponential backoff |
| `COMPRESS_RETRY_BACKOFF_SECONDS` | `5` | Base backoff delay (`5s → 10s → 20s`) |
| `MANUAL_COMPRESS_COOLDOWN_SECONDS` | `60` | Rate limit on `POST /api/v1/rooms/{id}/compress` |

## REST Admin API

| Method & Path | Auth | Description |
| :--- | :--- | :--- |
| `POST /api/v1/rooms` | `X-Admin-Key` (if `ADMIN_BOOTSTRAP_KEY` set) | Create a room (`starter`=4, `pro`=6, `team`=12) and return owner token once |
| `POST /api/v1/rooms/{room_id}/tokens` | Owner Bearer token | Mint a new `member` or `owner` token (shown once) |
| `DELETE /api/v1/rooms/{room_id}/tokens/{token_id}` | Owner Bearer token | Revoke a token and release its Redis seat |
| `GET /api/v1/rooms/{room_id}/status` | Member/Owner Bearer token | Active seats, leases, blockers, digest, `uncompressed_event_count`, `last_compressed_at`, `compression_queue_tier` |
| `POST /api/v1/rooms/{room_id}/compress` | Owner Bearer token | Rate-limited manual trigger (`202 Accepted` / `429 RATE_LIMITED`) |

## MCP Tools (`/mcp`)

1. `board_snapshot(repo: str | None = None, include_raw_events: bool = False)`
2. `claim_lease(task_id: str, paths: list[str], contracts: list[str] = [], ttl_minutes: int = 20, override_reason: str | None = None)`
3. `heartbeat(lease_id: str, ttl_minutes: int = 20)`
4. `record_activity(task_id: str, files_touched: list[str], note: str, wip_ref: str | None = None)` — triggers threshold check
5. `post_blocker(task_id: str, severity: str, symptom: str, needs_from: str | None = None)` — triggers threshold check
6. `handoff_and_release(lease_id: str, status: str, summary: str, untested: str = "", next_step: str = "")` — triggers threshold check

## Running Tests & Lint

```powershell
.\.venv\Scripts\pytest.exe -v
.\.venv\Scripts\ruff.exe check app tests migrations
```
