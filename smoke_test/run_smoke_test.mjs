import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

import { BoardClient } from "../client-cli/dist/src/client.js";
import { getScopePaths } from "../client-cli/dist/src/config.js";
import {
  flushSpool,
  handlePostEdit,
  handlePreEdit,
  handleSessionStart,
  handleSessionStop,
} from "../client-cli/dist/src/hooks.js";
import { loadSessionState, readSpoolEntries, saveSessionState } from "../client-cli/dist/src/store.js";

const SERVER_URL = process.env.WORKBOARD_URL || "http://localhost:8000";
const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const SMOKE_ROOT = path.resolve(import.meta.dirname);
const PYTHON_EXE = path.join(REPO_ROOT, ".venv", "Scripts", "python.exe");

function logStep(step, msg) {
  console.log(`\n[${step}] ${msg}`);
}

function seedTasksInPostgres(roomId) {
  const pyCode = [
    "import asyncio, json, uuid",
    "from app.config import get_settings",
    "from app.db import create_engine_and_sessionmaker, tenant_session",
    "from app.models import Task",
    "async def main():",
    "    cfg = get_settings()",
    "    eng, sf = create_engine_and_sessionmaker(cfg.database_url)",
    `    rid = uuid.UUID('${roomId}')`,
    "    async with tenant_session(sf, rid) as s:",
    "        t1 = Task(room_id=rid, title='Refactor auth middleware', repo='acme/api', status='todo', contracts=['AuthAPI:v2'])",
    "        t2 = Task(room_id=rid, title='Patch auth retry logic', repo='acme/api', status='todo', contracts=['authapi:v2'])",
    "        s.add_all([t1, t2])",
    "        await s.flush()",
    "        print(json.dumps({'task1': str(t1.id), 'task2': str(t2.id)}))",
    "    await eng.dispose()",
    "asyncio.run(main())",
  ].join("\n");
  const out = execFileSync(PYTHON_EXE, ["-c", pyCode], { cwd: REPO_ROOT, encoding: "utf8" });
  return JSON.parse(out.trim());
}

function cleanupRoom(roomId, tokenIds) {
  const pyCode = [
    "import asyncio, uuid",
    "from sqlalchemy import text",
    "from app.config import get_settings",
    "from app.db import create_engine_and_sessionmaker",
    "from app.redis_client import create_redis_client",
    "from app.services.seats import release_seat",
    "async def main():",
    "    cfg = get_settings()",
    "    eng, _ = create_engine_and_sessionmaker(cfg.migration_url)",
    "    r = create_redis_client(cfg.redis_url)",
    `    rid = uuid.UUID('${roomId}')`,
    `    tids = ${JSON.stringify(tokenIds)}`,
    "    for tid in tids:",
    "        await release_seat(r, rid, uuid.UUID(tid))",
    "    async with eng.begin() as conn:",
    "        await conn.execute(text('DELETE FROM rooms WHERE id = :rid'), {'rid': rid})",
    "    await r.aclose()",
    "    await eng.dispose()",
    "asyncio.run(main())",
  ].join("\n");
  execFileSync(PYTHON_EXE, ["-c", pyCode], { cwd: REPO_ROOT, encoding: "utf8" });
}

async function run() {
  let roomId = null;
  const tokenIds = [];
  const tmpBob = fs.mkdtempSync(path.join(os.tmpdir(), "wb-smoke-bob-"));

  try {
    // 1. Health check
    logStep("1/8", `Checking ${SERVER_URL}/health`);
    const healthResp = await fetch(`${SERVER_URL}/health`);
    assert.equal(healthResp.status, 200, "Server /health did not return 200");
    console.log("  OK:", await healthResp.text());

    // 2. Create temporary room + Alice (owner) and Bob (member) tokens
    logStep("2/8", "Creating temporary room with Alice (owner) and Bob (member)");
    const adminKey = process.env.ADMIN_BOOTSTRAP_KEY || "";
    const roomResp = await fetch(`${SERVER_URL}/api/v1/rooms`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(adminKey ? { "X-Admin-Key": adminKey } : {}),
      },
      body: JSON.stringify({ name: "Smoke Test Room", plan_tier: "starter", owner_name: "alice" }),
    });
    assert.equal(roomResp.status, 201, `Failed creating room: ${await roomResp.clone().text()}`);
    const roomData = await roomResp.json();
    roomId = roomData.room.id;
    tokenIds.push(roomData.token_id);
    const aliceToken = roomData.token;

    const bobTokResp = await fetch(`${SERVER_URL}/api/v1/rooms/${roomId}/tokens`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ member_name: "bob", role: "member" }),
    });
    assert.equal(bobTokResp.status, 201, "Failed minting Bob token");
    const bobData = await bobTokResp.json();
    tokenIds.push(bobData.token_id);
    const bobToken = bobData.token;
    console.log(`  Room: ${roomId} (starter, max_seats=${roomData.room.max_seats})`);
    console.log("  Minted tokens for alice (owner) and bob (member)");

    // 3. Seed 2 tasks under RLS
    logStep("3/8", "Seeding 2 tasks in PostgreSQL via RLS tenant_session");
    const { task1, task2 } = seedTasksInPostgres(roomId);
    console.log(`  task1=${task1}`);
    console.log(`  task2=${task2}`);

    const alice = new BoardClient({ serverUrl: SERVER_URL, token: aliceToken, timeoutMs: 3000 });
    const bob = new BoardClient({ serverUrl: SERVER_URL, token: bobToken, timeoutMs: 3000 });

    // 4. Alice claims src/api/*.py and records activity containing a fake secret
    logStep("4/8", "Alice claims lease on src/api/*.py + AuthAPI:v2 and records activity");
    const aliceClaim = await alice.callTool("claim_lease", {
      task_id: task1,
      paths: ["src/api/*.py"],
      contracts: ["AuthAPI:v2"],
      ttl_minutes: 20,
    });
    assert.equal(aliceClaim.conflicts.length, 0);
    const aliceLeaseId = aliceClaim.lease.id;
    console.log(`  Alice lease granted: ${aliceLeaseId} (conflicts=0)`);

    const aliceAct = await alice.recordActivity({
      taskId: task1,
      filesTouched: ["src/api/auth.py"],
      note: "Updated token check with leaked key sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ123456",
    });
    assert.ok(aliceAct.redacted_count >= 1, "Expected server-side secret redaction");
    console.log(`  Alice activity recorded (redacted_count=${aliceAct.redacted_count}, compressed=${aliceAct.compressed})`);

    // 5. Bob runs Phase 3 SessionStart + PreToolUse hooks against live server
    logStep("5/8", "Bob runs Phase 3 SessionStart & PreToolUse conflict gate");
    const bobPaths = getScopePaths("project", { projectRoot: tmpBob });
    const bobCreds = {
      serverUrl: SERVER_URL,
      token: bobToken,
      roomId,
      tokenId: bobData.token_id,
      memberName: "bob",
      role: "member",
      scope: "project",
      projectRoot: SMOKE_ROOT,
      timeoutMs: 3000,
      updatedAt: new Date().toISOString(),
    };

    const startOut = await handleSessionStart(
      { conversationId: "smoke-bob-1", workspacePaths: [SMOKE_ROOT] },
      bobCreds,
      bobPaths,
      bob,
      { spawnHeartbeat: false },
    );
    const injected = startOut.injectSteps?.[0]?.systemMessage?.systemMessage ?? "";
    assert.ok(injected.includes("alice"), "SessionStart context should mention alice's lease");
    assert.ok(injected.includes("src/api/*.py"), "SessionStart context should include lease path");
    console.log("  SessionStart injected Alice's active lease context");

    // PreToolUse on conflicting path (using Windows-style backslashes!)
    const preConflict = await handlePreEdit(
      {
        toolCall: { name: "edit_file", args: { Path: path.join(SMOKE_ROOT, "src", "api", "auth.py") } },
        workspacePaths: [SMOKE_ROOT],
      },
      bobCreds,
      bobPaths,
      bob,
    );
    assert.equal(preConflict.decision, "ask");
    assert.ok(preConflict.reason.includes("alice"));
    console.log(`  PreToolUse(src\\api\\auth.py) -> decision=${preConflict.decision}`);
    console.log(`    reason: ${preConflict.reason}`);

    // PreToolUse on non-conflicting docs path
    const preClean = await handlePreEdit(
      {
        toolCall: { name: "edit_file", args: { Path: path.join(SMOKE_ROOT, "docs", "notes.md") } },
        workspacePaths: [SMOKE_ROOT],
      },
      bobCreds,
      bobPaths,
      bob,
    );
    assert.equal(preClean.decision, "allow");
    console.log(`  PreToolUse(docs\\notes.md)   -> decision=${preClean.decision}`);

    // 6. Bob claims overlapping lease via /mcp -> advisory conflict detected
    logStep("6/8", "Bob calls claim_lease on overlapping path & contract");
    const bobClaim = await bob.callTool("claim_lease", {
      task_id: task2,
      paths: ["src/api/auth.py"],
      contracts: ["authapi:v2"],
      override_reason: "Coordinating hotfix with Alice",
    });
    assert.equal(bobClaim.conflicts.length, 1);
    assert.equal(bobClaim.conflicts[0].owner, "alice");
    const bobLeaseId = bobClaim.lease.id;
    console.log(`  Bob lease granted with advisory conflict against ${bobClaim.conflicts[0].owner} (paths + contract)`);

    // 7. Bob runs PostToolUse (denylist + spool) -> post_blocker -> Stop (flush + handoff_and_release)
    logStep("7/8", "Bob runs PostToolUse (denylist + spool), post_blocker, and Stop release");
    await handlePostEdit(
      {
        toolCall: { name: "write_file", args: { Path: path.join(SMOKE_ROOT, ".env.local") } },
        workspacePaths: [SMOKE_ROOT],
      },
      bobCreds,
      bobPaths,
      { spawnFlush: false },
    );
    await handlePostEdit(
      {
        toolCall: { name: "edit_file", args: { Path: path.join(SMOKE_ROOT, "src", "api", "auth.py") } },
        workspacePaths: [SMOKE_ROOT],
      },
      bobCreds,
      bobPaths,
      { spawnFlush: false },
    );
    const spooled = readSpoolEntries(bobPaths.spoolPath);
    assert.equal(spooled.length, 1, ".env.local should have been filtered out");
    assert.equal(spooled[0].filePath, "src/api/auth.py");
    console.log("  PostToolUse filtered .env.local and spooled src/api/auth.py");

    const bobState = loadSessionState(bobPaths.sessionPath);
    bobState.defaultTaskId = task2;
    bobState.activeLeaseIds = [bobLeaseId];
    saveSessionState(bobPaths.sessionPath, bobState);

    await bob.callTool("post_blocker", {
      task_id: task2,
      severity: "high",
      symptom: "Waiting on AuthAPI:v2 schema confirmation",
      needs_from: "alice",
    });
    console.log("  Bob posted high-severity blocker on task2");

    const flushRes = await flushSpool(bob, bobPaths, { defaultTaskId: task2 });
    assert.equal(flushRes.flushed, 1);
    assert.equal(flushRes.remaining, 0);
    console.log(`  Flushed spool -> flushed=${flushRes.flushed} remaining=${flushRes.remaining}`);

    const stopRes = await handleSessionStop({}, bobCreds, bobPaths, bob);
    assert.equal(stopRes.decision, "stop");
    console.log("  Stop hook released Bob's lease via handoff_and_release");

    // 8. Alice inspects live board_snapshot + REST /status
    logStep("8/8", "Verifying final live state via Alice's board_snapshot and GET /status");
    const snap = await alice.boardSnapshot({ includeRawEvents: true });
    assert.equal(snap.open_blockers.length, 1);
    assert.equal(snap.active_leases.length, 1);
    assert.equal(snap.active_leases[0].owner, "alice");
    assert.ok(!JSON.stringify(snap).includes("sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ123456"));

    const statusObj = await alice.getRoomStatus(roomId);
    console.log(`  Active seats: ${statusObj.active_seats.map((s) => s.member_name).join(", ")}`);
    console.log(`  Active leases remaining: ${statusObj.active_leases.length} (owner=${statusObj.active_leases[0].owner})`);
    console.log(`  Open blockers: ${statusObj.open_blockers.length}`);
    console.log(`  Uncompressed events: ${statusObj.uncompressed_event_count}`);
    console.log(`  Queue tier: ${statusObj.compression_queue_tier}`);
    console.log("\n=== LIVE 2-AGENT SMOKE TEST PASSED ===");
  } finally {
    fs.rmSync(tmpBob, { recursive: true, force: true });
    if (roomId) {
      cleanupRoom(roomId, tokenIds);
      console.log(`Cleaned up temporary room ${roomId} and Redis seats.`);
    }
  }
}

run().catch((err) => {
  console.error("\nSMOKE TEST FAILED:", err);
  process.exitCode = 1;
});
