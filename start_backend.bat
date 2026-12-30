@echo off
setlocal EnableExtensions
cd /d "%~dp0"

echo ============================================
echo   Agentic Work Board - Starting Backend
echo ============================================
echo.

if not exist ".env" (
    echo [INFO] .env not found. Copying from .env.example...
    copy /Y ".env.example" ".env" >nul
    echo [WARN] Please fill in TOKEN_PEPPER and SUMMARIZER_API_KEY in .env later.
    echo.
)

if not exist ".venv\Scripts\uvicorn.exe" (
    echo [ERROR] Virtual environment not found at .venv\
    echo         Create it with: python -m venv .venv ^&^& .venv\Scripts\python.exe -m pip install -e ".[dev]"
    pause
    exit /b 1
)

echo [1/3] Starting Docker services (postgres, redis, worker, scheduler)...
docker compose up -d --wait
if errorlevel 1 (
    echo [ERROR] Docker Compose failed. Make sure Docker Desktop is running.
    pause
    exit /b 1
)

echo [2/3] Running database migrations (alembic upgrade head)...
".venv\Scripts\alembic.exe" upgrade head
if errorlevel 1 (
    echo [ERROR] Database migration failed.
    pause
    exit /b 1
)

echo [3/3] Starting FastAPI + MCP server...
echo.
echo   Health: http://localhost:8000/health
echo   Docs:   http://localhost:8000/docs
echo   MCP:    http://localhost:8000/mcp
echo.
echo   Press Ctrl+C to stop the API server.
echo   (To stop Docker containers too: docker compose down)
echo.

".venv\Scripts\uvicorn.exe" app.main:app --reload --host 0.0.0.0 --port 8000
if errorlevel 1 (
    echo.
    echo [ERROR] Server exited with an error.
    pause
    exit /b 1
)
