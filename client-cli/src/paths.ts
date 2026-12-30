import path from "node:path";

const GLOB_CHARS = /[*?[\]]/;

const DENYLIST_DIR_SEGMENTS = new Set([
  "node_modules",
  ".git",
  ".venv",
  "venv",
  "__pycache__",
  ".workboard",
]);

const DENYLIST_BASENAMES = new Set([
  ".env",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "poetry.lock",
  "cargo.lock",
  "composer.lock",
  "gemfile.lock",
  "uv.lock",
  "credentials",
  "credentials.json",
  "secrets.json",
  "secrets.yaml",
  "secrets.yml",
  ".npmrc",
  ".pypirc",
  ".netrc",
]);

const DENYLIST_PATTERNS: RegExp[] = [
  /^\.env\..+$/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /^id_rsa(\..+)?$/i,
  /^id_ed25519(\..+)?$/i,
  /^id_ecdsa(\..+)?$/i,
  /secret/i,
  /credential/i,
  /\.lock$/i,
];

export function normalizePath(input: string): string {
  if (!input) return "";
  let cleaned = input.trim().replace(/\\/g, "/");
  cleaned = cleaned.replace(/\/+/g, "/");
  while (cleaned.startsWith("./")) {
    cleaned = cleaned.slice(2);
  }
  if (cleaned.length > 1 && cleaned.endsWith("/")) {
    cleaned = cleaned.slice(0, -1);
  }
  return cleaned;
}

export function toWorkspaceRelative(filePath: string, workspaceRoot?: string): string {
  const normFile = normalizePath(filePath);
  if (!workspaceRoot) return normFile;

  const normRoot = normalizePath(workspaceRoot);
  if (!normRoot) return normFile;

  // Case-insensitive drive/prefix comparison on Windows-style paths.
  const isWinLike = /^[a-zA-Z]:\//.test(normFile) && /^[a-zA-Z]:\//.test(normRoot);
  const cmpFile = isWinLike ? normFile.toLowerCase() : normFile;
  const cmpRoot = isWinLike ? normRoot.toLowerCase() : normRoot;

  if (cmpFile === cmpRoot) return ".";
  if (cmpFile.startsWith(cmpRoot + "/")) {
    return normFile.slice(normRoot.length + 1);
  }

  // Fallback for same-OS native absolute paths.
  if (path.isAbsolute(filePath) && path.isAbsolute(workspaceRoot)) {
    const rel = path.relative(workspaceRoot, filePath);
    if (rel && !rel.startsWith("..")) {
      return normalizePath(rel);
    }
  }
  return normFile;
}

export function isSensitiveOrNoisyPath(filePath: string): boolean {
  const norm = normalizePath(filePath);
  if (!norm) return true;
  const segments = norm.split("/").filter(Boolean);
  for (const seg of segments) {
    if (DENYLIST_DIR_SEGMENTS.has(seg.toLowerCase())) {
      return true;
    }
  }
  const base = (segments[segments.length - 1] ?? "").toLowerCase();
  if (DENYLIST_BASENAMES.has(base)) {
    return true;
  }
  return DENYLIST_PATTERNS.some((re) => re.test(base));
}

function hasGlob(p: string): boolean {
  return GLOB_CHARS.test(p);
}

function staticPrefix(p: string): string {
  const parts = p.split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (hasGlob(part)) break;
    out.push(part);
  }
  return out.join("/");
}

function escapeRegexChar(ch: string): string {
  return ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}

function globToRegex(pattern: string): RegExp {
  let out = "^";
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        if (pattern[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 3;
        } else {
          out += ".*";
          i += 2;
        }
      } else {
        out += "[^/]*";
        i += 1;
      }
    } else if (ch === "?") {
      out += "[^/]";
      i += 1;
    } else if (ch === "[") {
      const end = pattern.indexOf("]", i + 1);
      if (end === -1) {
        out += "\\[";
        i += 1;
      } else {
        out += pattern.slice(i, end + 1);
        i = end + 1;
      }
    } else {
      out += escapeRegexChar(ch);
      i += 1;
    }
  }
  out += "$";
  return new RegExp(out);
}

function isDirPrefix(prefix: string, target: string): boolean {
  if (!prefix) return false;
  return target === prefix || target.startsWith(prefix + "/");
}

export function pathsOverlap(left: string, right: string): boolean {
  const a = normalizePath(left);
  const b = normalizePath(right);
  if (!a || !b) return false;
  if (a === b) return true;

  const aGlob = hasGlob(a);
  const bGlob = hasGlob(b);

  if (!aGlob && !bGlob) {
    return isDirPrefix(a, b) || isDirPrefix(b, a);
  }
  if (aGlob && !bGlob) {
    return globToRegex(a).test(b) || isDirPrefix(b, staticPrefix(a));
  }
  if (bGlob && !aGlob) {
    return globToRegex(b).test(a) || isDirPrefix(a, staticPrefix(b));
  }

  if (globToRegex(a).test(b) || globToRegex(b).test(a)) {
    return true;
  }
  const pa = staticPrefix(a);
  const pb = staticPrefix(b);
  if (pa && pb && (isDirPrefix(pa, pb) || isDirPrefix(pb, pa))) {
    if (a.includes("**") || b.includes("**")) return true;
    const aDir = a.includes("/") ? a.slice(0, a.lastIndexOf("/")) : "";
    const bDir = b.includes("/") ? b.slice(0, b.lastIndexOf("/")) : "";
    if (aDir === bDir) {
      const aBase = a.slice(aDir ? aDir.length + 1 : 0);
      const bBase = b.slice(bDir ? bDir.length + 1 : 0);
      const aDot = aBase.lastIndexOf(".");
      const bDot = bBase.lastIndexOf(".");
      const aExt = aDot > -1 ? aBase.slice(aDot + 1) : "";
      const bExt = bDot > -1 ? bBase.slice(bDot + 1) : "";
      if (aExt && bExt && !hasGlob(aExt) && !hasGlob(bExt) && aExt !== bExt) {
        return false;
      }
      return true;
    }
    return isDirPrefix(pa, b) || isDirPrefix(pb, a);
  }
  if ((!pa && a.includes("**")) || (!pb && b.includes("**"))) {
    return true;
  }
  return false;
}

export interface LeaseEntry {
  id: string;
  task_id: string;
  owner: string;
  paths: string[];
  contracts?: string[];
  expires_at: string;
}

export interface LeaseConflictMatch {
  lease: LeaseEntry;
  matchedPattern: string;
  targetPath: string;
}

export function findLeaseConflictsForPath(
  targetPath: string,
  leases: LeaseEntry[],
  selfOwner: string,
  nowMs: number = Date.now(),
): LeaseConflictMatch[] {
  const normTarget = normalizePath(targetPath);
  if (!normTarget) return [];
  const matches: LeaseConflictMatch[] = [];
  for (const lease of leases) {
    if (lease.owner === selfOwner) continue;
    const expMs = Date.parse(lease.expires_at);
    if (Number.isFinite(expMs) && expMs <= nowMs) continue;
    for (const pattern of lease.paths ?? []) {
      if (pathsOverlap(normTarget, pattern)) {
        matches.push({ lease, matchedPattern: pattern, targetPath: normTarget });
        break;
      }
    }
  }
  return matches;
}
