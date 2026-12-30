import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type ConfigScope = "project" | "global";

export const MCP_SERVER_KEY = "agentic-work-board";
export const HOOK_ENTRY_KEY = "agentic-work-board";
export const DEFAULT_TIMEOUT_MS = 1500;
export const HOOK_NAMES = ["session-start", "pre-edit", "post-edit", "session-stop"] as const;
export type HookName = (typeof HOOK_NAMES)[number];

export interface WorkboardCredentials {
  serverUrl: string;
  token: string;
  roomId: string;
  tokenId: string;
  memberName: string;
  role: string;
  scope: ConfigScope;
  projectRoot?: string;
  timeoutMs?: number;
  updatedAt: string;
}

export interface ScopePaths {
  scope: ConfigScope;
  baseDir: string;
  mcpConfigPath: string;
  hooksConfigPath: string;
  hooksDir: string;
  workboardDir: string;
  credentialsPath: string;
  cachePath: string;
  spoolPath: string;
  sessionPath: string;
}

export function roomHash(roomId: string): string {
  return crypto.createHash("sha256").update(roomId).digest("hex").slice(0, 16);
}

export function getScopePaths(
  scope: ConfigScope,
  options?: { projectRoot?: string; homeDir?: string; roomId?: string },
): ScopePaths {
  const home = options?.homeDir ?? os.homedir();
  const root = path.resolve(options?.projectRoot ?? process.cwd());
  const globalWorkboard = path.join(home, ".workboard");

  if (scope === "project") {
    const baseDir = path.join(root, ".agents");
    const workboardDir = path.join(root, ".workboard");
    return {
      scope,
      baseDir,
      mcpConfigPath: path.join(baseDir, "mcp_config.json"),
      hooksConfigPath: path.join(baseDir, "hooks.json"),
      hooksDir: path.join(baseDir, "hooks", "workboard"),
      workboardDir,
      credentialsPath: path.join(workboardDir, "credentials.json"),
      cachePath: path.join(workboardDir, "cache.json"),
      spoolPath: path.join(workboardDir, "spool.jsonl"),
      sessionPath: path.join(workboardDir, "session.json"),
    };
  }

  const baseDir = path.join(home, ".gemini", "config");
  const cacheFile = options?.roomId
    ? path.join(globalWorkboard, "cache", `${roomHash(options.roomId)}.json`)
    : path.join(globalWorkboard, "cache", "default.json");

  return {
    scope,
    baseDir,
    mcpConfigPath: path.join(baseDir, "mcp_config.json"),
    hooksConfigPath: path.join(baseDir, "hooks.json"),
    hooksDir: path.join(globalWorkboard, "hooks"),
    workboardDir: globalWorkboard,
    credentialsPath: path.join(globalWorkboard, "credentials.json"),
    cachePath: cacheFile,
    spoolPath: path.join(globalWorkboard, "spool.jsonl"),
    sessionPath: path.join(globalWorkboard, "session.json"),
  };
}

export function readJsonFile<T = Record<string, unknown>>(filePath: string): T | null {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function restrictFilePermissions(filePath: string, mode: number): boolean {
  if (process.platform !== "win32") {
    try {
      fs.chmodSync(filePath, mode);
      return true;
    } catch {
      return false;
    }
  }
  // Best-effort Windows ACL tightening for owner-only files (0600).
  if (mode === 0o600) {
    try {
      const user =
        process.env.USERDOMAIN && process.env.USERNAME
          ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}`
          : process.env.USERNAME || os.userInfo().username;
      execFileSync(
        "icacls",
        [filePath, "/inheritance:r", "/grant:r", `${user}:(R,W)`],
        { stdio: "ignore", windowsHide: true },
      );
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function writeJsonFile(filePath: string, data: unknown, mode?: number): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const content = JSON.stringify(data, null, 2) + "\n";
  fs.writeFileSync(filePath, content, { encoding: "utf8", mode });
  if (mode !== undefined) {
    restrictFilePermissions(filePath, mode);
  }
}

export function saveCredentials(paths: ScopePaths, creds: WorkboardCredentials): void {
  writeJsonFile(paths.credentialsPath, creds, 0o600);
}

export function loadCredentials(
  scope?: ConfigScope,
  options?: { projectRoot?: string; homeDir?: string },
): { creds: WorkboardCredentials; paths: ScopePaths } | null {
  const order: ConfigScope[] = scope ? [scope] : ["project", "global"];
  for (const s of order) {
    const paths = getScopePaths(s, options);
    const creds = readJsonFile<WorkboardCredentials>(paths.credentialsPath);
    if (creds && creds.serverUrl && creds.token) {
      const fullPaths = getScopePaths(s, {
        ...options,
        roomId: creds.roomId,
      });
      const envToken = process.env.WORKBOARD_TOKEN;
      return {
        creds: envToken ? { ...creds, token: envToken } : creds,
        paths: fullPaths,
      };
    }
  }
  return null;
}

export function normalizeServerUrl(url: string): string {
  let clean = url.trim().replace(/\/+$/, "");
  if (clean.toLowerCase().endsWith("/mcp")) {
    clean = clean.slice(0, -4);
  }
  return clean;
}

export function mergeMcpConfig(
  existing: Record<string, unknown> | null,
  serverUrl: string,
  tokenOrEnvRef: string,
): Record<string, unknown> {
  const base = existing && typeof existing === "object" ? { ...existing } : {};
  const existingServers =
    base.mcpServers && typeof base.mcpServers === "object"
      ? { ...(base.mcpServers as Record<string, unknown>) }
      : {};
  existingServers[MCP_SERVER_KEY] = {
    url: `${normalizeServerUrl(serverUrl)}/mcp`,
    headers: {
      Authorization: `Bearer ${tokenOrEnvRef}`,
    },
  };
  base.mcpServers = existingServers;
  return base;
}

export function removeMcpEntry(
  existing: Record<string, unknown> | null,
): { updated: Record<string, unknown>; removed: boolean } {
  const base = existing && typeof existing === "object" ? { ...existing } : {};
  if (!base.mcpServers || typeof base.mcpServers !== "object") {
    return { updated: base, removed: false };
  }
  const servers = { ...(base.mcpServers as Record<string, unknown>) };
  const removed = MCP_SERVER_KEY in servers;
  delete servers[MCP_SERVER_KEY];
  base.mcpServers = servers;
  return { updated: base, removed };
}

function quoteCommandArg(arg: string): string {
  if (process.platform === "win32") {
    return `"${arg.replace(/"/g, '\\"')}"`;
  }
  return `'${arg.replace(/'/g, "'\\''")}'`;
}

export function buildHooksConfig(
  existing: Record<string, unknown> | null,
  paths: ScopePaths,
  projectRoot?: string,
): Record<string, unknown> {
  const base = existing && typeof existing === "object" ? { ...existing } : {};
  const rootArg = projectRoot ? ` --root ${quoteCommandArg(path.resolve(projectRoot))}` : "";
  const makeCmd = (hookName: HookName) => {
    const scriptPath = path.join(paths.hooksDir, `${hookName}.mjs`);
    return `node ${quoteCommandArg(scriptPath)} --scope ${paths.scope}${rootArg}`;
  };

  base[HOOK_ENTRY_KEY] = {
    enabled: true,
    SessionStart: [
      {
        type: "command",
        command: makeCmd("session-start"),
        timeout: 10,
      },
    ],
    PreToolUse: [
      {
        matcher: "edit_file|write_file",
        hooks: [
          {
            type: "command",
            command: makeCmd("pre-edit"),
            timeout: 10,
          },
        ],
      },
    ],
    PostToolUse: [
      {
        matcher: "edit_file|write_file",
        hooks: [
          {
            type: "command",
            command: makeCmd("post-edit"),
            timeout: 10,
          },
        ],
      },
    ],
    Stop: [
      {
        type: "command",
        command: makeCmd("session-stop"),
        timeout: 15,
      },
    ],
  };
  return base;
}

export function removeHooksEntry(
  existing: Record<string, unknown> | null,
): { updated: Record<string, unknown>; removed: boolean } {
  const base = existing && typeof existing === "object" ? { ...existing } : {};
  const removed = HOOK_ENTRY_KEY in base;
  delete base[HOOK_ENTRY_KEY];
  return { updated: base, removed };
}

export function installHookScripts(paths: ScopePaths, cliDistPath: string): string[] {
  fs.mkdirSync(paths.hooksDir, { recursive: true });
  const absCli = path.resolve(cliDistPath);
  const written: string[] = [];

  for (const name of HOOK_NAMES) {
    const filePath = path.join(paths.hooksDir, `${name}.mjs`);
    const script = [
      "#!/usr/bin/env node",
      'import { pathToFileURL } from "node:url";',
      `const cliUrl = ${JSON.stringify(absCli)};`,
      "const mod = await import(pathToFileURL(cliUrl).href);",
      `await mod.runHookFromArgv(${JSON.stringify(name)}, process.argv.slice(2));`,
      "",
    ].join("\n");
    fs.writeFileSync(filePath, script, { encoding: "utf8", mode: 0o755 });
    if (process.platform !== "win32") {
      try {
        fs.chmodSync(filePath, 0o755);
      } catch {
        // Ignore chmod failures on restricted filesystems.
      }
    }
    written.push(filePath);
  }
  return written;
}

export function removeHookScripts(paths: ScopePaths): boolean {
  let removedAny = false;
  for (const name of HOOK_NAMES) {
    const filePath = path.join(paths.hooksDir, `${name}.mjs`);
    if (fs.existsSync(filePath)) {
      fs.rmSync(filePath, { force: true });
      removedAny = true;
    }
  }
  try {
    if (fs.existsSync(paths.hooksDir) && fs.readdirSync(paths.hooksDir).length === 0) {
      fs.rmdirSync(paths.hooksDir);
    }
  } catch {
    // Ignore non-empty dir.
  }
  return removedAny;
}
