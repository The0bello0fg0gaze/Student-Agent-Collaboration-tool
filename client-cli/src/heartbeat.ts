import { spawn } from "node:child_process";

import { BoardClient } from "./client.js";
import type { ConfigScope, ScopePaths, WorkboardCredentials } from "./config.js";
import { loadSessionState, saveSessionState } from "./store.js";

export const DEFAULT_HEARTBEAT_INTERVAL_MS = 5 * 60 * 1000;

export function spawnHeartbeatDaemon(
  cliEntryPath: string,
  scope: ConfigScope,
  paths: ScopePaths,
  projectRoot?: string,
): number | undefined {
  const state = loadSessionState(paths.sessionPath);
  if (state.heartbeatPid && isProcessAlive(state.heartbeatPid)) {
    return state.heartbeatPid;
  }
  const args = [cliEntryPath, "_heartbeat", "--scope", scope];
  if (projectRoot) {
    args.push("--root", projectRoot);
  }
  try {
    const child = spawn(process.execPath, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.unref();
    if (child.pid) {
      state.heartbeatPid = child.pid;
      saveSessionState(paths.sessionPath, state);
      return child.pid;
    }
  } catch {
    // Heartbeat helper is best-effort; never fail session startup.
  }
  return undefined;
}

export function stopHeartbeatDaemon(paths: ScopePaths): boolean {
  const state = loadSessionState(paths.sessionPath);
  const pid = state.heartbeatPid;
  if (!pid) return false;
  let stopped = false;
  try {
    process.kill(pid);
    stopped = true;
  } catch {
    stopped = false;
  }
  state.heartbeatPid = undefined;
  saveSessionState(paths.sessionPath, state);
  return stopped;
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function runHeartbeatTick(
  client: BoardClient,
  paths: ScopePaths,
  ttlMinutes = 20,
): Promise<{ pinged: number; errors: number }> {
  const state = loadSessionState(paths.sessionPath);
  let pinged = 0;
  let errors = 0;
  for (const leaseId of state.activeLeaseIds) {
    try {
      await client.heartbeat(leaseId, ttlMinutes);
      pinged += 1;
    } catch {
      errors += 1;
    }
  }
  return { pinged, errors };
}

export async function runHeartbeatLoop(
  creds: WorkboardCredentials,
  paths: ScopePaths,
  intervalMs = DEFAULT_HEARTBEAT_INTERVAL_MS,
): Promise<void> {
  const client = new BoardClient({
    serverUrl: creds.serverUrl,
    token: creds.token,
    timeoutMs: creds.timeoutMs,
  });
  let running = true;
  const stop = () => {
    running = false;
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);

  while (running) {
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
    if (!running) break;
    await runHeartbeatTick(client, paths);
  }
}
