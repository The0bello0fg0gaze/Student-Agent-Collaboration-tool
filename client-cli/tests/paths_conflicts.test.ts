import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { BoardClient } from "../src/client.js";
import { getScopePaths, type WorkboardCredentials } from "../src/config.js";
import { handlePreEdit } from "../src/hooks.js";
import { findLeaseConflictsForPath, pathsOverlap, toWorkspaceRelative } from "../src/paths.js";
import { saveCache } from "../src/store.js";

test("cross-platform Windows and POSIX glob matching detects conflicts", () => {
  assert.equal(
    toWorkspaceRelative("C:\\Users\\dev\\repo\\src\\api\\auth.py", "c:/users/dev/repo"),
    "src/api/auth.py",
  );
  assert.equal(pathsOverlap("src\\api\\auth.py", "src/api/*.py"), true);
  assert.equal(pathsOverlap("src/api/v1/routes.py", "src/**/*.py"), true);
  assert.equal(pathsOverlap("src/api/auth.py", "src/api"), true);
  assert.equal(pathsOverlap("src/api/*.py", "src/api/*.md"), false);
  assert.equal(pathsOverlap("docs/readme.md", "src/api/*.py"), false);

  const future = new Date(Date.now() + 10 * 60_000).toISOString();
  const past = new Date(Date.now() - 60_000).toISOString();
  const leases = [
    { id: "l1", task_id: "t1", owner: "bob", paths: ["src/api/*.py"], expires_at: future },
    { id: "l2", task_id: "t2", owner: "alice", paths: ["src/api/auth.py"], expires_at: future },
    { id: "l3", task_id: "t3", owner: "carol", paths: ["src/api/auth.py"], expires_at: past },
  ];

  // Own lease and expired lease are ignored; bob's active glob triggers conflict.
  const hits = findLeaseConflictsForPath("src\\api\\auth.py", leases, "alice");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].lease.owner, "bob");
});

test("handlePreEdit uses fresh cache and asks on peer conflict", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wb-pre-"));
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
    const future = new Date(Date.now() + 600_000).toISOString();
    saveCache(paths.cachePath, {
      active_leases: [
        { id: "lease-bob", task_id: "task-99", owner: "bob", paths: ["src/api/*.py"], expires_at: future },
      ],
      open_blockers: [],
      recent_activity: [],
    });

    // No network call expected because cache is fresh.
    const client = new BoardClient({
      serverUrl: creds.serverUrl,
      token: creds.token,
      fetchImpl: async () => {
        throw new Error("should not hit network when cache is fresh");
      },
    });

    const conflict = await handlePreEdit(
      {
        toolCall: { name: "edit_file", args: { Path: path.join(tmp, "src", "api", "users.py") } },
        workspacePaths: [tmp],
      },
      creds,
      paths,
      client,
    );
    assert.equal(conflict.decision, "ask");
    assert.ok(conflict.reason?.includes("bob"));
    assert.ok(conflict.reason?.includes("task-99"));

    const clean = await handlePreEdit(
      {
        toolCall: { name: "edit_file", args: { Path: path.join(tmp, "docs", "notes.md") } },
        workspacePaths: [tmp],
      },
      creds,
      paths,
      client,
    );
    assert.equal(clean.decision, "allow");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
