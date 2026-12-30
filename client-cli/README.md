# Agentic Work Board CLI (`client-cli/`)

Zero-runtime-dependency cross-platform Node.js/TypeScript CLI and Antigravity lifecycle hooks connecting your local workspace to a remote Agentic Work Board server (`/mcp`).

Works on **Windows**, **macOS**, and **Linux** (requires **Node.js 20+**).

## Install & Build

```powershell
cd client-cli
npm install
npm run build
```

You can then invoke it via `node ./dist/src/cli.js <cmd>` or link globally (`npm link` → `workboard <cmd>`).

## Quickstart for Antigravity Users

### 1. Initialize (global or project-scoped)
```powershell
# Global (~/.gemini/config/mcp_config.json + ~/.gemini/config/hooks.json)
workboard init --url http://localhost:8000 --token brd_live_your_token_here --scope global

# Project-scoped (.agents/mcp_config.json + .agents/hooks.json)
workboard init --url http://localhost:8000 --token brd_live_your_token_here --scope project --room <room_uuid> --member alice
```

Pass `--token-env` if you want `mcp_config.json` to reference `${WORKBOARD_TOKEN}` instead of storing the raw token in the MCP config file. Local credentials for hooks are saved in `~/.workboard/credentials.json` (or `.workboard/credentials.json`) with `0600` permissions on POSIX and best-effort owner-only ACL restriction (`icacls /inheritance:r /grant:r <user>:(R,W)`) on Windows.

> **Windows note:** POSIX `0600` mode bits are not enforced by Windows NTFS. `init` automatically applies a best-effort `icacls` rule restricting `credentials.json` and `mcp_config.json` to the current user; verify with `icacls $env:USERPROFILE\.workboard\credentials.json`.

### 2. Commands

| Command | Description |
| :--- | :--- |
| `workboard init --url <url> --token <brd_live_...> [--scope project\|global] [--room <uuid>] [--member <name>] [--token-env]` | Validates `/health` and `/mcp`, merges MCP entry and lifecycle hooks without overwriting unrelated config, installs cross-platform hook scripts. |
| `workboard status [--scope project\|global]` | Prints local cache age, spool queue size, active room digest, active leases, and open blockers. |
| `workboard flush [--scope project\|global] [--task-id <uuid>]` | Manually drains queued `PostToolUse` activity events to `record_activity`. |
| `workboard doctor [--scope project\|global]` | Checks Node.js version, config paths, hook scripts, server reachability, token validity, and secret-redaction self-test. |
| `workboard uninstall [--scope project\|global]` | Removes only the `agentic-work-board` MCP server entry, hook entry, installed hook scripts, and local credentials while preserving unrelated configs. |

## Installed Lifecycle Hooks (`hooks.json`)

| Hook | Script | Behavior |
| :--- | :--- | :--- |
| `SessionStart` | `session-start.mjs` | Calls `board_snapshot`, updates local cache (`.workboard/cache.json` or `~/.workboard/cache/<room_hash>.json`), injects quoted untrusted peer context, and starts the detached 5-minute heartbeat helper. |
| `PreToolUse` (`edit_file\|write_file`) | `pre-edit.mjs` | Checks local lease cache (refreshes if `> 10s` old) with Windows/POSIX glob normalization; returns `{"decision": "ask", "reason": "..."}` on another member's overlapping active lease. |
| `PostToolUse` (`edit_file\|write_file`) | `post-edit.mjs` | Filters sensitive/noisy paths (`.env*`, `*.pem`, `*.key`, `id_rsa*`, secrets/credentials, `node_modules/`, `.git/`, lockfiles), redacts secrets client-side, appends to `spool.jsonl`, and spawns a detached flush when `>= 5` events or `>= 30s` elapsed. |
| `Stop` | `session-stop.mjs` | Stops the heartbeat helper, flushes remaining spooled events, and calls `handoff_and_release` for active session leases. |

Every hook enforces a strict `1500ms` network timeout and **fails open** on server timeout, 5xx errors, or offline state. `429 SEAT_LIMIT_REACHED` responses display a clear message listing current active seat holders.

## Running Tests

```powershell
cd client-cli
npm test
```
