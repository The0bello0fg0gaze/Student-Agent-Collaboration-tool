import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { BoardClient, ClientHttpError, formatSeatLimitMessage } from "../src/client.js";
import { getScopePaths, type WorkboardCredentials } from "../src/config.js";
import { handlePreEdit, handleSessionStart } from "../src/hooks.js";

function makeCreds(root: string): WorkboardCredentials {
  return {
    serverUrl: "http://localhost:8000",
    token: "brd_live_testtoken123456",
    roomId: "room-1",
    tokenId: "tok-1",
    memberName: "alice",
    role: "member",
    scope: "project",
    projectRoot: root,
    timeoutMs: 80,
    updatedAt: new Date().toISOString(),
  };
}

test("hooks fail open when server times out or returns 500", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wb-failopen-"));
  try {
    const paths = getScopePaths("project", { projectRoot: tmp });
    const creds = makeCreds(tmp);

    const timeoutClient = new BoardClient({
      serverUrl: creds.serverUrl,
      token: creds.token,
      timeoutMs: 50,
      fetchImpl: async (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
          });
        }),
    });

    const preTimeout = await handlePreEdit(
      { toolCall: { name: "edit_file", args: { Path: path.join(tmp, "src/app.ts") } }, workspacePaths: [tmp] },
      creds,
      paths,
      timeoutClient,
    );
    assert.equal(preTimeout.decision, "allow");

    const error500Client = new BoardClient({
      serverUrl: creds.serverUrl,
      token: creds.token,
      fetchImpl: async () => new Response("internal error", { status: 500 }),
    });

    const startRes = await handleSessionStart({ workspacePaths: [tmp] }, creds, paths, error500Client, {
      spawnHeartbeat: false,
    });
    assert.ok(startRes.injectSteps && startRes.injectSteps.length === 1);
    assert.ok(startRes.injectSteps[0].systemMessage.systemMessage.includes("fail-open"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("429 SEAT_LIMIT_REACHED formats occupant list clearly", async () => {
  const client = new BoardClient({
    serverUrl: "http://localhost:8000",
    token: "brd_live_testtoken123456",
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          error: {
            code: "SEAT_LIMIT_REACHED",
            max_seats: 4,
            active_seats: [
              { token_id: "1", member_name: "alice", role: "owner", ttl_seconds: 240 },
              { token_id: "2", member_name: "bob", role: "member", ttl_seconds: 120 },
            ],
          },
        }),
        { status: 429, headers: { "Content-Type": "application/json" } },
      ),
  });

  await assert.rejects(
    async () => client.boardSnapshot(),
    (err: unknown) => {
      assert.ok(err instanceof ClientHttpError);
      assert.equal(err.code, "SEAT_LIMIT_REACHED");
      const msg = formatSeatLimitMessage(err);
      assert.ok(msg.includes("alice (240s left)"));
      assert.ok(msg.includes("bob (120s left)"));
      return true;
    },
  );

  // Verify 429 SEAT_LIMIT_REACHED surfaces inside SessionStart systemMessage and fails open on PreToolUse.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wb-seat429-"));
  try {
    const paths = getScopePaths("project", { projectRoot: tmp });
    const creds = makeCreds(tmp);
    const startRes = await handleSessionStart({ workspacePaths: [tmp] }, creds, paths, client, {
      spawnHeartbeat: false,
    });
    const injected = startRes.injectSteps?.[0]?.systemMessage?.systemMessage ?? "";
    assert.ok(injected.includes("Seat limit reached (4 max)"));
    assert.ok(injected.includes("alice (240s left)"));
    assert.ok(injected.includes("bob (120s left)"));

    const preRes = await handlePreEdit(
      { toolCall: { name: "edit_file", args: { Path: path.join(tmp, "src/index.ts") } }, workspacePaths: [tmp] },
      creds,
      paths,
      client,
    );
    assert.equal(preRes.decision, "allow");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
