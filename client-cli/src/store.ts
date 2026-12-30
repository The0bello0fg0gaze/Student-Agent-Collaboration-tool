import fs from "node:fs";
import path from "node:path";

import type { BoardSnapshot } from "./client.js";
import { readJsonFile, writeJsonFile } from "./config.js";
import { redactText } from "./redaction.js";

export interface LocalCache {
  fetchedAt: number;
  snapshot: BoardSnapshot;
}

export interface SpoolEntry {
  timestamp: number;
  conversationId?: string;
  taskId?: string;
  toolName: string;
  filePath: string;
  note: string;
  wipRef?: string;
}

export interface SessionState {
  conversationId?: string;
  startedAt: number;
  touchedFiles: string[];
  activeLeaseIds: string[];
  defaultTaskId?: string;
  lastFlushAt: number;
  heartbeatPid?: number;
}

export function loadCache(cachePath: string): LocalCache | null {
  const data = readJsonFile<LocalCache>(cachePath);
  if (!data || typeof data.fetchedAt !== "number" || !data.snapshot) return null;
  return data;
}

export function saveCache(cachePath: string, snapshot: BoardSnapshot, nowMs = Date.now()): LocalCache {
  const cache: LocalCache = { fetchedAt: nowMs, snapshot };
  writeJsonFile(cachePath, cache);
  return cache;
}

export function appendSpoolEntry(spoolPath: string, entry: SpoolEntry): void {
  fs.mkdirSync(path.dirname(spoolPath), { recursive: true });
  const sanitized: SpoolEntry = {
    ...entry,
    filePath: redactText(entry.filePath).text,
    note: redactText(entry.note).text,
    ...(entry.wipRef ? { wipRef: redactText(entry.wipRef).text } : {}),
  };
  fs.appendFileSync(spoolPath, JSON.stringify(sanitized) + "\n", "utf8");
}

export function readSpoolEntries(spoolPath: string): SpoolEntry[] {
  if (!fs.existsSync(spoolPath)) return [];
  const raw = fs.readFileSync(spoolPath, "utf8");
  const out: SpoolEntry[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      out.push(JSON.parse(trimmed) as SpoolEntry);
    } catch {
      // Skip malformed lines cleanly.
    }
  }
  return out;
}

export function writeSpoolEntries(spoolPath: string, entries: SpoolEntry[]): void {
  if (entries.length === 0) {
    if (fs.existsSync(spoolPath)) {
      fs.writeFileSync(spoolPath, "", "utf8");
    }
    return;
  }
  fs.mkdirSync(path.dirname(spoolPath), { recursive: true });
  const body = entries.map((e) => JSON.stringify(e)).join("\n") + "\n";
  fs.writeFileSync(spoolPath, body, "utf8");
}

export function loadSessionState(sessionPath: string): SessionState {
  const existing = readJsonFile<SessionState>(sessionPath);
  if (existing && typeof existing.startedAt === "number") {
    return {
      ...existing,
      touchedFiles: Array.isArray(existing.touchedFiles) ? existing.touchedFiles : [],
      activeLeaseIds: Array.isArray(existing.activeLeaseIds) ? existing.activeLeaseIds : [],
      lastFlushAt: typeof existing.lastFlushAt === "number" ? existing.lastFlushAt : 0,
    };
  }
  return {
    startedAt: Date.now(),
    touchedFiles: [],
    activeLeaseIds: [],
    lastFlushAt: 0,
  };
}

export function saveSessionState(sessionPath: string, state: SessionState): void {
  writeJsonFile(sessionPath, state);
}

export function shouldAutoFlush(
  entries: SpoolEntry[],
  lastFlushAt: number,
  options?: { minEvents?: number; maxAgeMs?: number; nowMs?: number },
): boolean {
  if (entries.length === 0) return false;
  const minEvents = options?.minEvents ?? 5;
  const maxAgeMs = options?.maxAgeMs ?? 30_000;
  const nowMs = options?.nowMs ?? Date.now();
  if (entries.length >= minEvents) return true;
  if (lastFlushAt <= 0) {
    return nowMs - entries[0].timestamp >= maxAgeMs;
  }
  return nowMs - lastFlushAt >= maxAgeMs;
}
