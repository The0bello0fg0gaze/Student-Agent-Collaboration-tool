import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { BoardClient } from "../src/client.js";
import { getScopePaths, type WorkboardCredentials } from "../src/config.js";
import { flushSpool, handleSessionStop } from "../src/hooks.js";
import { appendSpoolEntry, loadSessionState, readSpoolEntries, saveSessionState, shouldAutoFlush } from "../src/store.js";

test("debounced spool batching triggers at >=5 events or >=30s elapsed", () => {
  const now = Date.now();
  const fourRecent = Array.from({ length: 4 }, (_, i) => ({
    timestamp: now - 1000,
    toolName: "edit_file",
    filePath: `src/f${i}.ts`,
    note: "edit",
  }));
  assert.equal(shouldAutoFlush(fourRecent, now - 5000, { nowMs: now }), false);
  assert.equal(shouldAutoFlush(fourRecent, now - 31_000, { nowMs: now }), true);

  const fiveRecent = [
    ...fourRecent,
    { timestamp: now, toolName: "edit_file", filePath: "src/f4.ts", note: "edit" },
  ];
  assert.equal(shouldAutoFlush(fiveRecent, now - 1000, { nowMs: now }), true);
});

test("flush drains spooled events and Stop releases active session leases", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wb-flush-"));
  try {
    const paths = getScopePaths("project", { projectRoot: tmp });
    const creds: WorkboardCredentials = {
      serverUrl: "http://localhost:8000",
      token: "brd_live_testtoken123456",
      roomId: "room-1",
      tokenId: "tok-1",
      memberName: "alice",
      role: "member",
      scope: "project",
      projectRoot: tmp,
      updatedAt: new Date().toISOString(),
    };

    appendSpoolEntry(paths.spoolPath, {
      timestamp: Date.now(),
      taskId: "task-1",
      toolName: "edit_file",
      filePath: "src/a.ts",
      note: "edit a",
    });
    appendSpoolEntry(paths.spoolPath, {
      timestamp: Date.now(),
      taskId: "task-1",
      toolName: "edit_file",
      filePath: "src/b.ts",
      note: "edit b",
    });

    const recordedCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const client = new BoardClient({
      serverUrl: creds.serverUrl,
      token: creds.token,
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as { params: { name: string; arguments: Record<string, unknown> } };
        recordedCalls.push({ name: body.params.name, args: body.params.arguments });
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: { structuredContent: { ok: true } },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });

    const flushRes = await flushSpool(client, paths);
    assert.equal(flushRes.flushed, 2);
    assert.equal(flushRes.remaining, 0);
    assert.equal(readSpoolEntries(paths.spoolPath).length, 0);
    assert.equal(recordedCalls.length, 1);
    assert.equal(recordedCalls[0].name, "record_activity");
    assert.deepEqual(recordedCalls[0].args.files_touched, ["src/a.ts", "src/b.ts"]);

    // Stop hook releases active leases tracked in session state.
    const state = loadSessionState(paths.sessionPath);
    state.activeLeaseIds = ["lease-123"];
    state.touchedFiles = ["src/a.ts", "src/b.ts"];
    saveSessionState(paths.sessionPath, state);

    const stopRes = await handleSessionStop({}, creds, paths, client);
    assert.equal(stopRes.decision, "stop");
    const handoffCall = recordedCalls.find((c) => c.name === "handoff_and_release");
    assert.ok(handoffCall, "Expected handoff_and_release call");
    assert.equal(handoffCall.args.lease_id, "lease-123");
    assert.equal(loadSessionState(paths.sessionPath).activeLeaseIds.length, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
