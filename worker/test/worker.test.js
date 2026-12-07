import test from "node:test";
import assert from "node:assert/strict";
import { createWorkerHandler, SERVER_VERSION } from "../src/worker.js";

const FIXTURE_CATALOG = {
  schema_version: 2,
  authenticated: false,
  plan: "guest",
  items: [
    {
      slug: "dither-tide",
      title_en: "Dither Tide",
      title_zh: "抖动潮汐",
      tier: "free",
      pillar: "scenes-shaders",
      category: "webgl-shader",
      category_en: "WebGL Shaders",
      industry: "ai-tech",
      theme: "dark",
      capabilities: ["cursor-physics", "live-controller"],
      tech_stack: ["WebGL2", "GLSL"],
      tags: ["shader", "dither", "fluid"],
      one_liner_en: "60fps WebGL2 4x4 Bayer ordered-dither fluid shader.",
      pricing: { usd: 0, cny: 0 },
    },
  ],
  skills: [
    {
      slug: "code-diff-devtool-launch",
      name_en: "Code-Diff Devtool Launch",
      access_level: "free",
      category: "launch-film",
      aspect_ratio: "16:9",
      resolution: "1920x1080",
      fps: 60,
      default_duration_s: 20,
      tagline_en: "Deterministic 1080p SaaS launch video for developer tools.",
      tags: ["launch", "saas", "devtool", "mp4"],
    },
  ],
};

function makeFixtureFetch(recordedCalls = []) {
  return async (url, init = {}) => {
    recordedCalls.push({ url, headers: init.headers || {} });
    const parsed = new URL(url);
    if (parsed.pathname === "/api/catalog") {
      return Response.json(FIXTURE_CATALOG);
    }
    if (parsed.pathname === "/api/skills") {
      return Response.json({
        schema_version: 2,
        authenticated: Boolean(init.headers?.Authorization),
        plan: init.headers?.Authorization ? "pro" : "guest",
        skills: FIXTURE_CATALOG.skills,
      });
    }
    if (parsed.pathname === "/api/works/dither-tide") {
      return Response.json({ ...FIXTURE_CATALOG.items[0], type: "work", files: ["index.html", "shader.glsl"] });
    }
    if (parsed.pathname === "/api/download/work/dither-tide") {
      return Response.json({
        ok: true,
        slug: "dither-tide",
        name_en: "Dither Tide",
        is_free: true,
        access_reason: "free_mit",
        download_url: "https://motion3d.dev/api/signed/dither-tide.zip",
      });
    }
    if (parsed.pathname === "/api/redirect-cross") {
      return new Response(null, { status: 302, headers: { location: "https://external.example.com/secret-leak-check" } });
    }
    if (parsed.origin === "https://external.example.com") {
      return Response.json({ leakedAuth: Boolean(init.headers?.Authorization) });
    }
    if (parsed.pathname === "/llms.txt") {
      return new Response("# Motion3D\nTest summary", { headers: { "content-type": "text/plain" } });
    }
    return Response.json({ error: "Not found" }, { status: 404 });
  };
}

test("GET /health and /.well-known/mcp/server-card.json return valid discovery metadata", async () => {
  const worker = createWorkerHandler({ fetchImpl: makeFixtureFetch() });
  const healthRes = await worker.fetch(new Request("https://mcp.motion3d.dev/health"));
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.version, SERVER_VERSION);
  assert.equal(health.transport, "streamable-http");

  const cardRes = await worker.fetch(new Request("https://mcp.motion3d.dev/.well-known/mcp/server-card.json"));
  assert.equal(cardRes.status, 200);
  const card = await cardRes.json();
  assert.equal(card.transport.url, "https://mcp.motion3d.dev/mcp");
  assert.equal(card.tools.length, 4);
});

test("GET /mcp returns 405 for SSE-only Accept, HTML for browsers, JSON for application/json", async () => {
  const worker = createWorkerHandler({ fetchImpl: makeFixtureFetch() });
  const sseRes = await worker.fetch(new Request("https://mcp.motion3d.dev/mcp", { headers: { Accept: "text/event-stream" } }));
  assert.equal(sseRes.status, 405);

  const htmlRes = await worker.fetch(new Request("https://mcp.motion3d.dev/", { headers: { Accept: "text/html" } }));
  assert.equal(htmlRes.status, 200);
  assert.match(await htmlRes.text(), /Motion3D Remote MCP Server/);

  const jsonRes = await worker.fetch(new Request("https://mcp.motion3d.dev/mcp", { headers: { Accept: "application/json" } }));
  assert.equal(jsonRes.status, 200);
  const data = await jsonRes.json();
  assert.equal(data.serverInfo.name, "motion3d-mcp");
});

test("Streamable HTTP MCP lifecycle: initialize, notification 202, tools/list, tools/call, resources & prompts", async () => {
  const calls = [];
  const worker = createWorkerHandler({ fetchImpl: makeFixtureFetch(calls) });

  // 1. initialize
  const initRes = await worker.fetch(
    new Request("https://mcp.motion3d.dev/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }),
    })
  );
  assert.equal(initRes.status, 200);
  assert.ok(initRes.headers.get("mcp-session-id"));
  const initBody = await initRes.json();
  assert.equal(initBody.result.protocolVersion, "2025-03-26");
  assert.equal(initBody.result.serverInfo.name, "motion3d-mcp");

  // 2. notification -> 202 Accepted
  const notifRes = await worker.fetch(
    new Request("https://mcp.motion3d.dev/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    })
  );
  assert.equal(notifRes.status, 202);

  // 3. tools/list
  const listRes = await worker.fetch(
    new Request("https://mcp.motion3d.dev/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    })
  );
  const listBody = await listRes.json();
  assert.deepEqual(
    listBody.result.tools.map((t) => t.name),
    ["search_motion3d_works", "search_motion3d_skills", "get_motion3d_asset_detail", "get_motion3d_install_package"]
  );

  // 4. search_motion3d_works
  const searchRes = await worker.fetch(
    new Request("https://mcp.motion3d.dev/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "search_motion3d_works", arguments: { query: "dither shader", tier: "free" } },
      }),
    })
  );
  const searchPayload = JSON.parse((await searchRes.json()).result.content[0].text);
  assert.equal(searchPayload.matched_count, 1);
  assert.equal(searchPayload.works[0].slug, "dither-tide");
  assert.match(searchPayload.works[0].shadcn_install, /npx shadcn@latest add/);

  // 5. get_motion3d_install_package
  const pkgRes = await worker.fetch(
    new Request("https://mcp.motion3d.dev/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "get_motion3d_install_package", arguments: { slug: "dither-tide", type: "work" } },
      }),
    })
  );
  const pkgPayload = JSON.parse((await pkgRes.json()).result.content[0].text);
  assert.equal(pkgPayload.ok, true);
  assert.equal(pkgPayload.is_free, true);
  assert.ok(pkgPayload.install_commands.shadcn_cli);
  assert.ok(pkgPayload.download_url);

  // 6. resources/read
  const resRead = await worker.fetch(
    new Request("https://mcp.motion3d.dev/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 5,
        method: "resources/read",
        params: { uri: "motion3d://catalog/free" },
      }),
    })
  );
  const resFree = JSON.parse((await resRead.json()).result.contents[0].text);
  assert.equal(resFree.free_works_count, 1);
  assert.equal(resFree.free_skills_count, 1);

  // 7. prompts/list & prompts/get (including beginner quickstart prompts)
  const promptsListRes = await worker.fetch(
    new Request("https://mcp.motion3d.dev/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 6, method: "prompts/list" }),
    })
  );
  const promptNames = (await promptsListRes.json()).result.prompts.map((p) => p.name);
  assert.ok(promptNames.includes("quickstart_demo"));
  assert.ok(promptNames.includes("build_3d_hero"));
  assert.ok(promptNames.includes("make_launch_video"));
  assert.ok(promptNames.includes("find_3d_website_blueprint"));

  const quickPromptRes = await worker.fetch(
    new Request("https://mcp.motion3d.dev/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 7,
        method: "prompts/get",
        params: { name: "quickstart_demo", arguments: { language: "zh" } },
      }),
    })
  );
  const quickText = (await quickPromptRes.json()).result.messages[0].content.text;
  assert.ok(quickText.includes("stratum-echo"));
  assert.ok(quickText.includes("turbine-cutaway-exploded-view"));
  assert.ok(quickText.includes("voxel-terrain-galaxy-reel"));
});

test("Bearer token is forwarded per-request ONLY without bleeding to anonymous requests", async () => {
  const calls = [];
  const worker = createWorkerHandler({ fetchImpl: makeFixtureFetch(calls) });

  await worker.fetch(
    new Request("https://mcp.motion3d.dev/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer m3d_secret_test" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_motion3d_skills", arguments: {} } }),
    })
  );
  await worker.fetch(
    new Request("https://mcp.motion3d.dev/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "search_motion3d_skills", arguments: {} } }),
    })
  );

  assert.equal(calls[0].headers.Authorization, "Bearer m3d_secret_test");
  assert.equal(calls[1].headers.Authorization, undefined);
});
