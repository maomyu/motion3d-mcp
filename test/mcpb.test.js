import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { verifyMcpbArchive } from "../scripts/verify-mcpb.mjs";
import { extractZipToDir } from "../src/zip.js";

const MCP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(MCP_ROOT, "package.json"), "utf8"));

test("MCPB Desktop Extension builds cleanly, passes security/schema validation, and responds to stdio initialize + tools/list (16 tools) when unpacked in isolation", async () => {
  const buildOut = execFileSync(process.execPath, [path.join(MCP_ROOT, "scripts", "build-mcpb.mjs")], {
    cwd: MCP_ROOT,
    encoding: "utf8",
  });
  const built = JSON.parse(buildOut);
  assert.equal(built.ok, true);
  assert.equal(built.version, pkg.version);
  assert.equal(built.manifest_version, "0.3");
  assert.ok(built.bytes > 10_000 && built.bytes < 25 * 1024 * 1024, `Unexpected .mcpb size: ${built.bytes}`);

  const result = await verifyMcpbArchive(built.output);
  assert.equal(result.ok, true);
  assert.equal(result.version, pkg.version);
  assert.equal(result.tools_count, 16);
  assert.equal(result.prompts_count, 5);
});

test("Unpacked .mcpb server ignores unexpanded ${user_config.motion3d_api_key} and completes anonymous search_motion3d_works without HTTP 401", async () => {
  const mcpbPath = path.join(MCP_ROOT, "dist", `motion3d-mcp-v${pkg.version}.mcpb`);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-mcpb-anon-"));
  let seenAuthHeader = null;

  const mockApi = http.createServer((req, res) => {
    seenAuthHeader = req.headers.authorization || null;
    if (seenAuthHeader) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, code: "INVALID_API_KEY", error_en: "Unexpected Authorization header" }));
      return;
    }
    const u = new URL(req.url, "http://127.0.0.1");
    if (u.pathname === "/api/catalog" || u.pathname === "/catalog-public.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          schema_version: 2,
          authenticated: false,
          plan: "guest",
          items: [
            {
              slug: "stratum-echo",
              title_en: "Stratum Echo",
              tier: "free",
              pillar: "sections",
              category: "hero-section",
              industry: "ai-tech",
              renderer: "webgl2",
              tech_stack: ["Three.js", "WebGL2"],
            },
          ],
          skills: [],
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => mockApi.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${mockApi.address().port}`;

  try {
    extractZipToDir(fs.readFileSync(mcpbPath), tmpDir, { stripTopFolder: false, overwrite: true });
    const entryAbs = path.join(tmpDir, "server", "src", "index.js");
    const child = spawn(process.execPath, [entryAbs, "--stdio"], {
      cwd: tmpDir,
      env: {
        PATH: process.env.PATH,
        HOME: tmpDir,
        MOTION3D_BASE_URL: baseUrl,
        MOTION3D_API_KEY: "${user_config.motion3d_api_key}",
        MOTION3D_CONFIG_PATH: path.join(tmpDir, "missing-config.json"),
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
        const timer = setTimeout(() => reject(new Error(`Timeout on ${method}: ${stderrBuf}`)), 8000);
        pending.set(id, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });

    try {
      await rpc(1, "initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "mcpb-anon-test", version: "1.0.0" },
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);

      const res = await rpc(2, "tools/call", {
        name: "search_motion3d_works",
        arguments: { query: "stratum" },
      });
      assert.notEqual(res.result?.isError, true, `Expected zero-key anonymous search to succeed, got: ${JSON.stringify(res.result)}`);
      assert.equal(seenAuthHeader, null, "Unexpanded ${user_config.motion3d_api_key} MUST NOT be sent as Bearer Authorization");
      const text = res.result?.content?.[0]?.text || "";
      assert.ok(text.includes("stratum-echo"), "Expected search_motion3d_works to return stratum-echo");
    } finally {
      child.stdin.end();
      child.kill("SIGTERM");
    }
  } finally {
    mockApi.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
