#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BoardClient, ClientHttpError, formatSeatLimitMessage } from "./client.js";
import {
  DEFAULT_TIMEOUT_MS,
  HOOK_NAMES,
  buildHooksConfig,
  getScopePaths,
  installHookScripts,
  loadCredentials,
  mergeMcpConfig,
  normalizeServerUrl,
  readJsonFile,
  removeHookScripts,
  removeHooksEntry,
  removeMcpEntry,
  saveCredentials,
  writeJsonFile,
  type ConfigScope,
  type HookName,
} from "./config.js";
import { runHeartbeatLoop } from "./heartbeat.js";
import {
  handlePostEdit,
  handlePreEdit,
  handleSessionStart,
  handleSessionStop,
  flushSpool,
  type HookStdinPayload,
} from "./hooks.js";
import { redactionSelfTest } from "./redaction.js";
import { loadCache, loadSessionState, readSpoolEntries } from "./store.js";

function parseArgs(argv: string[]): { positionals: string[]; flags: Record<string, string | boolean> } {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

function getScopeFlag(flags: Record<string, string | boolean>): ConfigScope {
  return flags.scope === "project" ? "project" : "global";
}

function currentCliPath(): string {
  return fileURLToPath(import.meta.url);
}

async function readStdinJson<T>(): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {} as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return {} as T;
  }
}

export async function runHookFromArgv(hookName: HookName, argv: string[]): Promise<void> {
  const { flags } = parseArgs(argv);
  const scope = getScopeFlag(flags);
  const projectRoot = typeof flags.root === "string" ? flags.root : undefined;
  const payload = await readStdinJson<HookStdinPayload>();
  const loaded = loadCredentials(scope, { projectRoot });

  if (!loaded) {
    // Fail open when not initialized.
    process.stdout.write(JSON.stringify(hookName === "pre-edit" ? { decision: "allow" } : {}) + "\n");
    return;
  }

  const { creds, paths } = loaded;
  const client = new BoardClient({
    serverUrl: creds.serverUrl,
    token: creds.token,
    timeoutMs: creds.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  });

  let output: unknown = {};
  try {
    if (hookName === "session-start") {
      output = await handleSessionStart(payload, creds, paths, client, {
        cliEntryPath: currentCliPath(),
        scope,
      });
    } else if (hookName === "pre-edit") {
      output = await handlePreEdit(payload, creds, paths, client);
    } else if (hookName === "post-edit") {
      output = await handlePostEdit(payload, creds, paths, {
        cliEntryPath: currentCliPath(),
        scope,
      });
    } else if (hookName === "session-stop") {
      output = await handleSessionStop(payload, creds, paths, client);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[Work Board] Hook ${hookName} fail-open: ${msg}\n`);
    output = hookName === "pre-edit" ? { decision: "allow" } : {};
  }

  process.stdout.write(JSON.stringify(output) + "\n");
}

async function cmdInit(flags: Record<string, string | boolean>): Promise<void> {
  const url = typeof flags.url === "string" ? normalizeServerUrl(flags.url) : "";
  const token = typeof flags.token === "string" ? flags.token.trim() : "";
  const scope = getScopeFlag(flags);
  const projectRoot = typeof flags.root === "string" ? path.resolve(flags.root) : process.cwd();
  const roomIdFlag = typeof flags.room === "string" ? flags.room.trim() : undefined;
  const memberName = typeof flags.member === "string" ? flags.member.trim() : "local-agent";
  const tokenEnv = flags["token-env"] === true;

  if (!url || !token) {
    throw new Error("Usage: workboard init --url <server_url> --token <brd_live_...> [--scope project|global]");
  }
  if (!token.startsWith("brd_live_")) {
    throw new Error("Token must start with 'brd_live_'");
  }

  const client = new BoardClient({ serverUrl: url, token, timeoutMs: 5000 });
  const health = await client.health(5000);
  if (health.status !== "ok") {
    throw new Error(`Server health check returned degraded status: ${JSON.stringify(health)}`);
  }

  // Validate bearer token against /mcp (works without needing room_id beforehand).
  const tools = await client.listTools(5000);
  if (!tools.includes("board_snapshot")) {
    throw new Error("Server /mcp did not advertise expected Work Board tools.");
  }

  let resolvedRoomId = roomIdFlag ?? "default";
  let resolvedRole = "member";
  if (roomIdFlag) {
    const statusObj = (await client.getRoomStatus(roomIdFlag, 5000)) as {
      room?: { id?: string };
      active_seats?: Array<{ token_id: string; member_name: string; role: string }>;
    };
    if (statusObj.room?.id) resolvedRoomId = statusObj.room.id;
    const match = statusObj.active_seats?.find((s) => s.member_name === memberName);
    if (match?.role) resolvedRole = match.role;
  }

  const paths = getScopePaths(scope, { projectRoot, roomId: resolvedRoomId });
  saveCredentials(paths, {
    serverUrl: url,
    token,
    roomId: resolvedRoomId,
    tokenId: "",
    memberName,
    role: resolvedRole,
    scope,
    projectRoot: scope === "project" ? projectRoot : undefined,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    updatedAt: new Date().toISOString(),
  });

  const existingMcp = readJsonFile<Record<string, unknown>>(paths.mcpConfigPath);
  const tokenRef = tokenEnv ? "${WORKBOARD_TOKEN}" : token;
  const mergedMcp = mergeMcpConfig(existingMcp, url, tokenRef);
  writeJsonFile(paths.mcpConfigPath, mergedMcp, 0o600);

  const scripts = installHookScripts(paths, currentCliPath());
  const existingHooks = readJsonFile<Record<string, unknown>>(paths.hooksConfigPath);
  const mergedHooks = buildHooksConfig(
    existingHooks,
    paths,
    scope === "project" ? projectRoot : undefined,
  );
  writeJsonFile(paths.hooksConfigPath, mergedHooks);

  console.log(`Initialized Agentic Work Board (${scope} scope)`);
  console.log(`  MCP config:   ${paths.mcpConfigPath}`);
  console.log(`  Hooks config: ${paths.hooksConfigPath}`);
  console.log(`  Credentials:  ${paths.credentialsPath}`);
  console.log(`  Hook scripts: ${scripts.length} installed in ${paths.hooksDir}`);
}

async function cmdStatus(flags: Record<string, string | boolean>): Promise<void> {
  const scope = flags.scope ? getScopeFlag(flags) : undefined;
  const projectRoot = typeof flags.root === "string" ? path.resolve(flags.root) : process.cwd();
  const loaded = loadCredentials(scope, { projectRoot });
  if (!loaded) {
    throw new Error("Work Board is not initialized. Run: workboard init --url <url> --token <brd_live_...>");
  }
  const { creds, paths } = loaded;
  const client = new BoardClient({
    serverUrl: creds.serverUrl,
    token: creds.token,
    timeoutMs: 5000,
  });

  const spool = readSpoolEntries(paths.spoolPath);
  const state = loadSessionState(paths.sessionPath);
  const cache = loadCache(paths.cachePath);

  console.log(`Work Board Status (${creds.scope} scope -> ${creds.serverUrl})`);
  console.log(`  Local cache:  ${cache ? new Date(cache.fetchedAt).toISOString() : "empty"}`);
  console.log(`  Spool queue:  ${spool.length} pending event(s)`);
  console.log(`  Session refs: ${state.touchedFiles.length} touched file(s), ${state.activeLeaseIds.length} lease(s)`);

  try {
    const snap = await client.boardSnapshot();
    console.log("\nLatest Digest:");
    console.log(snap.latest_digest?.content ? `  ${snap.latest_digest.content}` : "  (none)");
    console.log(`\nActive Leases (${snap.active_leases.length}):`);
    for (const l of snap.active_leases) {
      console.log(`  - ${l.owner} [${l.task_id}] expires ${l.expires_at}: ${l.paths.join(", ")}`);
    }
    console.log(`\nOpen Blockers (${snap.open_blockers.length}):`);
    for (const b of snap.open_blockers) {
      console.log(`  - ${b.title} [${b.task_id}]`);
    }
  } catch (err) {
    if (err instanceof ClientHttpError && err.code === "SEAT_LIMIT_REACHED") {
      console.error(`\n${formatSeatLimitMessage(err)}`);
    } else {
      console.error(`\nRemote fetch failed (fail-open): ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

async function cmdFlush(flags: Record<string, string | boolean>): Promise<void> {
  const scope = flags.scope ? getScopeFlag(flags) : undefined;
  const projectRoot = typeof flags.root === "string" ? path.resolve(flags.root) : process.cwd();
  const taskId = typeof flags["task-id"] === "string" ? flags["task-id"] : undefined;
  const loaded = loadCredentials(scope, { projectRoot });
  if (!loaded) {
    throw new Error("Work Board is not initialized.");
  }
  const { creds, paths } = loaded;
  const client = new BoardClient({
    serverUrl: creds.serverUrl,
    token: creds.token,
    timeoutMs: 5000,
  });
  const res = await flushSpool(client, paths, { defaultTaskId: taskId });
  console.log(
    `Flush complete: flushed=${res.flushed} remaining=${res.remaining} skipped_no_task=${res.skippedNoTask}` +
      (res.error ? ` error="${res.error}"` : ""),
  );
}

async function cmdDoctor(flags: Record<string, string | boolean>): Promise<void> {
  const scope = flags.scope ? getScopeFlag(flags) : undefined;
  const projectRoot = typeof flags.root === "string" ? path.resolve(flags.root) : process.cwd();
  const checks: Array<{ name: string; ok: boolean; detail: string }> = [];

  const nodeMajor = Number(process.versions.node.split(".")[0]);
  checks.push({
    name: "Node.js version",
    ok: nodeMajor >= 20,
    detail: `v${process.versions.node} (requires >=20)`,
  });

  const redactOk = redactionSelfTest();
  checks.push({
    name: "Secret redaction self-test",
    ok: redactOk,
    detail: redactOk ? "API keys and Bearer tokens masked" : "Self-test failed",
  });

  const loaded = loadCredentials(scope, { projectRoot });
  checks.push({
    name: "Credentials loaded",
    ok: Boolean(loaded),
    detail: loaded ? `${loaded.paths.credentialsPath} (${loaded.creds.scope})` : "Not initialized",
  });

  if (loaded) {
    const { creds, paths } = loaded;
    let permDetail = "POSIX 0600 expected";
    let permOk = true;
    try {
      if (process.platform === "win32") {
        permDetail = "Windows ACL restricted to current user via icacls during init";
      } else {
        const mode = fs.statSync(paths.credentialsPath).mode & 0o777;
        permOk = mode === 0o600;
        permDetail = `mode ${mode.toString(8)} (${permOk ? "ok" : "expected 600"})`;
      }
    } catch {
      permOk = false;
      permDetail = "unable to stat credentials file";
    }
    checks.push({
      name: "Credential permissions",
      ok: permOk,
      detail: permDetail,
    });
    checks.push({
      name: "MCP config exists",
      ok: fs.existsSync(paths.mcpConfigPath),
      detail: paths.mcpConfigPath,
    });
    checks.push({
      name: "Hooks config exists",
      ok: fs.existsSync(paths.hooksConfigPath),
      detail: paths.hooksConfigPath,
    });

    const missingHooks = HOOK_NAMES.filter(
      (n) => !fs.existsSync(path.join(paths.hooksDir, `${n}.mjs`)),
    );
    checks.push({
      name: "Hook scripts installed",
      ok: missingHooks.length === 0,
      detail: missingHooks.length === 0 ? `All ${HOOK_NAMES.length} present` : `Missing: ${missingHooks.join(", ")}`,
    });

    const client = new BoardClient({
      serverUrl: creds.serverUrl,
      token: creds.token,
      timeoutMs: 3000,
    });
    try {
      const h = await client.health(3000);
      checks.push({
        name: "Server reachability",
        ok: h.status === "ok",
        detail: `${creds.serverUrl}/health -> ${h.status}`,
      });
    } catch (err) {
      checks.push({
        name: "Server reachability",
        ok: false,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
    try {
      const tools = await client.listTools(3000);
      checks.push({
        name: "Token validity & MCP",
        ok: tools.includes("board_snapshot"),
        detail: `${tools.length} tool(s) discovered`,
      });
    } catch (err) {
      checks.push({
        name: "Token validity & MCP",
        ok: false,
        detail:
          err instanceof ClientHttpError && err.code === "SEAT_LIMIT_REACHED"
            ? formatSeatLimitMessage(err)
            : err instanceof Error
              ? err.message
              : String(err),
      });
    }
  }

  let allOk = true;
  for (const c of checks) {
    if (!c.ok) allOk = false;
    console.log(`[${c.ok ? "PASS" : "FAIL"}] ${c.name}: ${c.detail}`);
  }
  if (!allOk) {
    process.exitCode = 1;
  }
}

async function cmdUninstall(flags: Record<string, string | boolean>): Promise<void> {
  const scope = getScopeFlag(flags);
  const projectRoot = typeof flags.root === "string" ? path.resolve(flags.root) : process.cwd();
  const paths = getScopePaths(scope, { projectRoot });

  let mcpRemoved = false;
  if (fs.existsSync(paths.mcpConfigPath)) {
    const existing = readJsonFile<Record<string, unknown>>(paths.mcpConfigPath);
    const { updated, removed } = removeMcpEntry(existing);
    if (removed) {
      writeJsonFile(paths.mcpConfigPath, updated);
      mcpRemoved = true;
    }
  }

  let hooksRemoved = false;
  if (fs.existsSync(paths.hooksConfigPath)) {
    const existing = readJsonFile<Record<string, unknown>>(paths.hooksConfigPath);
    const { updated, removed } = removeHooksEntry(existing);
    if (removed) {
      writeJsonFile(paths.hooksConfigPath, updated);
      hooksRemoved = true;
    }
  }

  const scriptsRemoved = removeHookScripts(paths);
  let credsRemoved = false;
  if (fs.existsSync(paths.credentialsPath)) {
    fs.rmSync(paths.credentialsPath, { force: true });
    credsRemoved = true;
  }

  console.log(`Uninstalled Agentic Work Board (${scope} scope)`);
  console.log(`  MCP entry removed:    ${mcpRemoved}`);
  console.log(`  Hooks entry removed:  ${hooksRemoved}`);
  console.log(`  Hook scripts removed: ${scriptsRemoved}`);
  console.log(`  Credentials removed:  ${credsRemoved}`);
}

async function main(): Promise<void> {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  const cmd = positionals[0];

  if (cmd === "init") {
    await cmdInit(flags);
  } else if (cmd === "status") {
    await cmdStatus(flags);
  } else if (cmd === "flush") {
    await cmdFlush(flags);
  } else if (cmd === "doctor") {
    await cmdDoctor(flags);
  } else if (cmd === "uninstall") {
    await cmdUninstall(flags);
  } else if (cmd === "hook" && positionals[1]) {
    await runHookFromArgv(positionals[1] as HookName, process.argv.slice(4));
  } else if (cmd === "_heartbeat") {
    const scope = getScopeFlag(flags);
    const projectRoot = typeof flags.root === "string" ? path.resolve(flags.root) : undefined;
    const loaded = loadCredentials(scope, { projectRoot });
    if (loaded) {
      await runHeartbeatLoop(loaded.creds, loaded.paths);
    }
  } else {
    console.log(
      [
        "Agentic Work Board CLI",
        "Commands:",
        "  init --url <url> --token <brd_live_...> [--scope project|global] [--room <uuid>] [--member <name>] [--token-env]",
        "  status [--scope project|global]",
        "  flush [--scope project|global] [--task-id <uuid>]",
        "  doctor [--scope project|global]",
        "  uninstall [--scope project|global]",
      ].join("\n"),
    );
    if (cmd) process.exitCode = 1;
  }
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(currentCliPath());

if (invokedDirectly) {
  main().catch((err) => {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
