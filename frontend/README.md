# Agentic Work Board — Web Dashboard (`frontend/`)

Customizable React + TypeScript + Tailwind CSS dashboard anchored by the **Radial Command Atlas** (`/`) and connected to the Phase 4 FastAPI backend.

## Quickstart (Windows PowerShell)

```powershell
Set-Location frontend
npm.cmd install
npm.cmd run dev
```

Open `http://localhost:5173`.
- Use **Connect with Token** (`brd_live_*`) or **Create Room** against a running FastAPI server (`http://localhost:8000`, proxied automatically via `vite.config.ts`).
- Or click **Explore Interactive Demo Room** to preview the full Radial Command Atlas, Bento Overview, Tasks & Leases Kanban/Table, Conflict Radar, Audit Log, Token Admin, and Customize Drawer with zero backend setup.

## Build & Test

```powershell
npm.cmd run build
npm.cmd test
```
