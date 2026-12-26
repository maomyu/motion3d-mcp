#!/usr/bin/env node
/**
 * Verifies a built `.mcpb` Claude Desktop Extension archive end-to-end:
 *  1. ZIP structure & zero forbidden/secret/test/pycache/git entries
 *  2. Anthropic MCPB v0.3 manifest.json schema parity with package.json
 *  3. Valid PNG icon + entry point presence
 *  4. Isolated unpack outside repo -> spawns `node server/src/index.js --stdio`
 *     -> MCP `initialize` + `tools/list` (16 tools, flat schemas) + `prompts/list` (5 prompts)
 *     + live offline `tools/call` (`get_verify_checklist` & `list_motion3d_tools`)
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { extractZipToDir, parseZipEntries } from "../src/zip.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));

const FORBIDDEN_RE =
  /(?:^|\/)(?:\.git|\.env(?:\..+)?|__pycache__|\.DS_Store|credentials|secrets?|\.npmrc|\.ssh)(?:\/|$)|^(?:worker|test|dist|cache|out)\/|\.pyc$|\.bak(?:\.|$)|\.key$|\.pem$/i;

function assertFlatSchema(schema, label) {
  const s = JSON.stringify(schema || {});
  assert.equal(/"(oneOf|anyOf|\$ref)"/.test(s), false, `${label} must have a strictly flat schema`);
}

export async function verifyMcpbArchive(mcpbPath) {
  const absPath = path.resolve(mcpbPath);
  assert.equal(fs.existsSync(absPath), true, `.mcpb archive missing: ${absPath}`);
  const zipBuf = fs.readFileSync(absPath);
  assert.ok(zipBuf.length > 10_000, `.mcpb archive unexpectedly tiny: ${zipBuf.length} bytes`);

  const entries = parseZipEntries(zipBuf);
  const entryNames = new Set(entries.map((e) => e.name));
  assert.ok(entryNames.has("manifest.json"), ".mcpb must contain manifest.json");
  assert.ok(entryNames.has("icon.png"), ".mcpb must contain icon.png");
  assert.ok(entryNames.has("LICENSE"), ".mcpb must contain LICENSE");

  for (const name of entryNames) {
    assert.equal(FORBIDDEN_RE.test(name), false, `Forbidden entry found inside .mcpb: ${name}`);
  }

  // Extract to completely isolated temp dir outside the repository
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-mcpb-verify-"));
  try {
    extractZipToDir(zipBuf, tmpDir, { stripTopFolder: false, overwrite: true });

    const manifest = JSON.parse(fs.readFileSync(path.join(tmpDir, "manifest.json"), "utf8"));
    assert.equal(manifest.manifest_version, "0.3");
    assert.equal(manifest.name, "motion3d-mcp");
    assert.equal(manifest.version, pkg.version);
    assert.equal(manifest.server?.type, "node");
    assert.equal(manifest.server?.entry_point, "server/src/index.js");
    assert.equal(manifest.server?.mcp_config?.command, "node");
    assert.ok(Array.isArray(manifest.server?.mcp_config?.args));
    assert.equal(manifest.user_config?.motion3d_api_key?.sensitive, true);
    assert.equal(manifest.user_config?.motion3d_api_key?.required, false);
    assert.equal(manifest.tools?.length, 16);
    assert.equal(manifest.prompts?.length, 5);
    for (const p of manifest.prompts) {
      const referencedArgs = [...String(p.text || "").matchAll(/\$\{arguments\.([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]);
      if (referencedArgs.length > 0) {
        assert.ok(Array.isArray(p.arguments), `Prompt '${p.name}' references \${arguments.*} and must declare arguments[]`);
        for (const argName of referencedArgs) {
          assert.ok(p.arguments.includes(argName), `Prompt '${p.name}' missing '${argName}' in arguments[]`);
        }
      }
    }

    const iconBuf = fs.readFileSync(path.join(tmpDir, manifest.icon));
    assert.deepEqual([...iconBuf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "icon.png must be a valid PNG");

    const entryAbs = path.join(tmpDir, manifest.server.entry_point);
    assert.equal(fs.existsSync(entryAbs), true, `Entry point missing after unpack: ${entryAbs}`);

    // Boot unpacked .mcpb server over real stdio JSON-RPC from isolated temp dir,
    // passing an UNEXPANDED `${user_config.motion3d_api_key}` literal (simulating Claude Desktop
    // leaving optional user_config blank) to verify zero-key anonymous browsing never 401s.
    const child = spawn(process.execPath, [entryAbs, "--stdio"], {
      cwd: tmpDir,
      env: {
        PATH: process.env.PATH,
        HOME: tmpDir,
        MOTION3D_API_KEY: "${user_config.motion3d_api_key}",
        MOTION3D_CONFIG_PATH: path.join(tmpDir, "isolated-config.json"),
      },
      stdio: ["pipe", "pipe", "pipe"],
    });

    const pending = new Map();
    let stdoutBuf = "";
    let stderrBuf = "";
    child.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString("utf8");
      let nl;
      while ((nl = stdoutBuf.indexOf("\n")) >= 0) {
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id !== undefined && pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      }
    });
    child.stderr.on("data", (d) => {
      stderrBuf += d.toString("utf8");
    });

    const rpc = (id, method, params = {}) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`Timeout waiting for ${method} (stderr: ${stderrBuf})`)),
          8000
        );
        pending.set(id, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });

    try {
      const init = await rpc(1, "initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "claude-desktop-mcpb-verify", version: "1.0.0" },
      });
      assert.equal(init.result.serverInfo.name, "motion3d-mcp");
      assert.equal(init.result.serverInfo.version, pkg.version);
      assert.ok(init.result.instructions.includes("119+"));

      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);

      const list = await rpc(2, "tools/list");
      const tools = list.result.tools || [];
      assert.equal(tools.length, 16, `Expected 16 tools, got ${tools.length}`);
      const toolNames = tools.map((t) => t.name).sort();
      const manifestNames = manifest.tools.map((t) => t.name).sort();
      assert.deepEqual(toolNames, manifestNames, "manifest.json tools must match live stdio tools/list exactly");
      for (const t of tools) {
        assertFlatSchema(t.inputSchema, t.name);
      }

      const renderTool = tools.find((t) => t.name === "video_render_short");
      assert.equal(renderTool.inputSchema.properties.overwrite.type, "boolean");

      const prompts = await rpc(3, "prompts/list");
      assert.equal(prompts.result.prompts.length, 5);

      const toolsCall = await rpc(4, "tools/call", {
        name: "list_motion3d_tools",
        arguments: { suite: "all" },
      });
      assert.equal(toolsCall.result.structuredContent.total_tools, 11);
      assert.equal(toolsCall.result.structuredContent.open_live_previews.total, 119);

      const verifyCall = await rpc(5, "tools/call", {
        name: "get_verify_checklist",
        arguments: { framework: "video-skill" },
      });
      assert.ok(verifyCall.result.structuredContent.static_checklist.some((c) => c.id === "VIDEO_SAFE_ZONE_VIOLATION"));

      return {
        ok: true,
        archive: absPath,
        bytes: zipBuf.length,
        entries: entries.length,
        version: init.result.serverInfo.version,
        tools_count: tools.length,
        prompts_count: prompts.result.prompts.length,
      };
    } finally {
      child.stdin.end();
      child.kill("SIGTERM");
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = process.argv[2] || path.join(ROOT, "dist", `motion3d-mcp-v${pkg.version}.mcpb`);
  const summary = await verifyMcpbArchive(target);
  console.log(JSON.stringify(summary, null, 2));
}
