import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  HOOK_ENTRY_KEY,
  MCP_SERVER_KEY,
  buildHooksConfig,
  getScopePaths,
  installHookScripts,
  mergeMcpConfig,
  readJsonFile,
  removeHookScripts,
  removeHooksEntry,
  removeMcpEntry,
  writeJsonFile,
} from "../src/config.js";

test("init merge and uninstall preserve unrelated MCP servers and hooks", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wb-merge-"));
  try {
    const paths = getScopePaths("project", { projectRoot: tmp });

    const existingMcp = {
      mcpServers: {
        "custom-sqlite": { command: "sqlite-mcp", args: ["dev.db"] },
      },
    };
    const mergedMcp = mergeMcpConfig(existingMcp, "https://board.example.com/", "brd_live_testtoken123456");
    writeJsonFile(paths.mcpConfigPath, mergedMcp);

    const readMcp = readJsonFile<{ mcpServers: Record<string, Record<string, unknown>> }>(paths.mcpConfigPath);
    assert.ok(readMcp?.mcpServers["custom-sqlite"]);
    assert.equal(readMcp?.mcpServers[MCP_SERVER_KEY].url, "https://board.example.com/mcp");

    const existingHooks = {
      "my-linter": {
        PostToolUse: [{ matcher: "run_command", hooks: [{ type: "command", command: "echo lint" }] }],
      },
    };
    installHookScripts(paths, path.join(tmp, "dist", "cli.js"));
    const mergedHooks = buildHooksConfig(existingHooks, paths, tmp);
    writeJsonFile(paths.hooksConfigPath, mergedHooks);

    const readHooks = readJsonFile<Record<string, unknown>>(paths.hooksConfigPath);
    assert.ok(readHooks?.["my-linter"]);
    assert.ok(readHooks?.[HOOK_ENTRY_KEY]);

    // Uninstall removes only Work Board entries and leaves unrelated configs intact.
    const { updated: mcpAfter, removed: mcpRemoved } = removeMcpEntry(readMcp);
    assert.equal(mcpRemoved, true);
    assert.ok((mcpAfter.mcpServers as Record<string, unknown>)["custom-sqlite"]);
    assert.equal(MCP_SERVER_KEY in (mcpAfter.mcpServers as Record<string, unknown>), false);

    const { updated: hooksAfter, removed: hooksRemoved } = removeHooksEntry(readHooks);
    assert.equal(hooksRemoved, true);
    assert.ok(hooksAfter["my-linter"]);
    assert.equal(HOOK_ENTRY_KEY in hooksAfter, false);

    assert.equal(removeHookScripts(paths), true);
    assert.equal(fs.existsSync(path.join(paths.hooksDir, "pre-edit.mjs")), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
