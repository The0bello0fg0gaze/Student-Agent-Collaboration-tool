import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { getScopePaths, type WorkboardCredentials } from "../src/config.js";
import { handlePostEdit } from "../src/hooks.js";
import { isSensitiveOrNoisyPath } from "../src/paths.js";
import { redactText, redactionSelfTest } from "../src/redaction.js";
import { appendSpoolEntry, readSpoolEntries } from "../src/store.js";

test("denylist filters sensitive and noisy paths across Windows and POSIX", () => {
  const blocked = [
    ".env",
    ".env.local",
    "apps/api/.env.production",
    "certs/server.pem",
    "keys/private.key",
    ".ssh/id_rsa",
    "config/credentials.json",
    "config/app_secrets.yaml",
    "node_modules/pkg/index.js",
    ".git/config",
    "package-lock.json",
    "pnpm-lock.yaml",
    "C:\\repo\\node_modules\\foo\\bar.js",
  ];
  for (const p of blocked) {
    assert.equal(isSensitiveOrNoisyPath(p), true, `Expected blocked: ${p}`);
  }

  const allowed = ["src/api/auth.py", "client-cli/src/hooks.ts", "README.md", "app/models.py"];
  for (const p of allowed) {
    assert.equal(isSensitiveOrNoisyPath(p), false, `Expected allowed: ${p}`);
  }
});

test("client-side secret redaction masks API keys, Bearer, PEM, xAI, and AQ keys before spool", () => {
  assert.equal(redactionSelfTest(), true);
  const raw =
    "sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ123456 " +
    "xai-abcdefghijklmnopqrstuvwxyz0123456789 " +
    "AQ.Ab8RN6ExampleKeyValue1234567890abcdef " +
    "brd_live_abcdefghijklmnopqrstuvwxyz012345 " +
    "Bearer my_secret_bearer_token_12345 " +
    "-----BEGIN RSA PRIVATE KEY-----\nSECRETBYTES\n-----END RSA PRIVATE KEY-----";
  const { text, count } = redactText(raw);
  assert.ok(count >= 6);
  for (const leak of [
    "sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ123456",
    "xai-abcdefghijklmnopqrstuvwxyz0123456789",
    "AQ.Ab8RN6ExampleKeyValue1234567890abcdef",
    "brd_live_abcdefghijklmnopqrstuvwxyz012345",
    "my_secret_bearer_token_12345",
    "SECRETBYTES",
  ]) {
    assert.equal(text.includes(leak), false, `Leaked secret fragment: ${leak}`);
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wb-spool-redact-"));
  try {
    const paths = getScopePaths("project", { projectRoot: tmp });
    appendSpoolEntry(paths.spoolPath, {
      timestamp: Date.now(),
      toolName: "edit_file",
      filePath: "src/config.ts",
      note: "Updated API_KEY=supersecretvalue123",
    });
    const entries = readSpoolEntries(paths.spoolPath);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].note.includes("supersecretvalue123"), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("handlePostEdit skips denylisted paths and spools normal files", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wb-post-"));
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

    await handlePostEdit(
      { toolCall: { name: "write_file", args: { Path: path.join(tmp, ".env.local") } }, workspacePaths: [tmp] },
      creds,
      paths,
      { spawnFlush: false },
    );
    await handlePostEdit(
      { toolCall: { name: "edit_file", args: { Path: path.join(tmp, "src", "auth.ts") } }, workspacePaths: [tmp] },
      creds,
      paths,
      { spawnFlush: false },
    );

    const entries = readSpoolEntries(paths.spoolPath);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].filePath, "src/auth.ts");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
