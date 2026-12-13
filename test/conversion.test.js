import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { runLogoutCommand } from "../src/cli-config.js";
import { currentOAuth, runLoginCommand, clearCredentials, atomicConfig } from "../src/oauth-cli.js";
import { listAssetFiles, readAssetFile, installGate } from "../src/source-inspector.js";
import {
  buildLockedPreviewCard, validJourney, actionUrl, supportsApps, capabilityObject,
  normalizePalette,
  releaseOrder,
  CARD_MIME,
  CARD_URI,
  SITE,
  RESOURCE,
} from "../src/conversion-ux.js";
const f = JSON.parse(fs.readFileSync(new URL("./conversion-fixtures.json", import.meta.url)));
const work = f.assets[0],
  slug = work.slug,
  type = "work";
const file = { path: "scene.js", content: "PRIVATE-SOURCE-MARKER" };
const allowed = ["single_buyer", "active_member", "unclaimed_member"];

for (const identity of [...Object.keys(f.decisions), "invalid_token", "revoked_token"]) {
  test("Source and install authorization · " + identity, async () => {
    let claimed = false,
      reads = 0,
      manifests = 0,
      zips = 0;
    const invalid = identity.endsWith("_token");
    const decision = () => f.decisions[claimed ? "active_member" : identity][0];
    const client = {
      hasApiKey: identity !== "anonymous",
      canInspectAccount: true,
      baseUrl: SITE,
      getCatalog: async () => {
        if (invalid)
          throw Object.assign(Error("Invalid credential"), { status: 401, code: "INVALID_API_KEY" });
        return { items: [work], skills: [] };
      },
      getAccount: async () => ({ asset: decision() }),
      getPublicAsset: async () => ({ ...work, code_files: [file], apiKey: "private-key-marker" }),
      getWorkDetail: async () => {
        reads++;
        return {
          ...work,
          code_files: [file],
          prompt_unlocked: true,
          entitlement: { ...decision(), already_unlocked: true },
        };
      },
      unlockAsset: async () => {
        assert.equal(identity, "unclaimed_member");
        claimed = true;
        return { ok: true };
      },
      prepareInstall: async () => {
        manifests++;
        return {};
      },
      downloadUint8Array: async () => {
        zips++;
        throw Error("Unexpected binary request");
      },
    };
    const entries = await listAssetFiles({ client, type, slug });
    const read = await readAssetFile({ client, type, slug, path: file.path });
    const gate = await installGate(client, type, slug);
    if (invalid) {
      assert.ok(entries.isError && read.isError && gate.isError);
    } else if (allowed.includes(identity)) {
      assert.equal(read.payload.content, file.content);
      assert.equal(gate, null);
      if (identity === "unclaimed_member") assert.equal(entries.structuredContent.source_bytes, 0);
    } else {
      for (const result of [entries, read, gate]) {
        assert.equal(result.isError, false);
        const c = result.structuredContent;
        assert.deepEqual(
          [c.state, c.fulfillment, c.authorized, c.installed, c.source_bytes],
          ["locked_preview", "not_delivered", false, false, 0],
        );
        assert.deepEqual(c.asset.palette, work.palette);
        assert.ok(validJourney(c.asset.journey_id));
        assert.equal(c.asset.offer.buy_url, SITE + "/buy/work/" + slug + "/?source=mcp&utm_source=mcp&utm_medium=mcp_tool&utm_campaign=pro_gate&journey_id=" + c.asset.journey_id);
        assert.ok(
          !JSON.stringify(result).includes(file.content) &&
            !JSON.stringify(result).includes(file.path) &&
            !JSON.stringify(result).includes("private-key-marker"),
        );
        assert.ok(!result.content[0].text.includes("[object Object]"));
      }
    }
    if (!allowed.includes(identity)) assert.deepEqual([reads, manifests, zips], [0, 0, 0]);
  });
}

test("Missing or expired authority cannot be replaced by legacy unlock flags", async () => {
  const client = {
    hasApiKey: true,
    baseUrl: SITE,
    getCatalog: async () => ({ items: [work] }),
    getPublicAsset: async () => work,
    getWorkDetail: async () => ({
      ...work,
      prompt_unlocked: true,
      code_files: [file],
      entitlement: { already_unlocked: true },
    }),
  };
  await assert.rejects(readAssetFile({ client, type, slug, path: file.path }), /Authoritative/);
  client.getWorkDetail = async () => ({
    ...work,
    prompt_unlocked: true,
    code_files: [file],
    entitlement: { ...f.decisions.expired_member[0], already_unlocked: true },
  });
  assert.equal(
    (await readAssetFile({ client, type, slug, path: file.path })).structuredContent.source_bytes,
    0,
  );
  assert.equal((await readAssetFile({ client, type, slug, path: "../invalid" })).isError, true);
});

test("Paid skills present membership only and public outlines preserve reviewed palette names", () => {
  const skill = f.assets[2],
    asset = { ...skill, offer: work.offer, trial_unit: work.trial_unit, trial_url: work.trial_url };
  const r = buildLockedPreviewCard({ asset, entitlement: f.decisions.free_login[2], lang: "zh" });
  assert.equal(r.structuredContent.asset.offer, null);
  assert.doesNotMatch(r.content[0].text, /\/buy\/work\/|\$7\.20|试读/);
  assert.deepEqual(normalizePalette(f.palette.input), f.palette.expected);
});

test("Release search filters exclusive UTC dates, paginates and keeps the latest release per slug", async () => {
  const rows = ["older", "beta", "alpha", "unknown"].map((slug) => ({ slug }));
  const release = (slug, day) => ({ slug, type: "work", released_at: "2026-12-0" + day + "T00:00:00Z" });
  const client = {
    getFeed: async (p) =>
      p.cursor
        ? { items: [release("older", 1), release("alpha", 1)], next_cursor: null }
        : { items: [release("beta", 3), release("alpha", 3)], next_cursor: "next" },
  };
  assert.deepEqual(
    (await releaseOrder(client, rows, "work", { since: "2026-12-01T00:00:00Z", sort: "newest" })).map(
      (r) => r.slug,
    ),
    ["alpha", "beta"],
  );
  await assert.rejects(releaseOrder(client, rows, "work", { since: "2026-02-30T00:00:00Z" }));
});

function configEnv(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "motion3d-login-"));
  const file = path.join(dir, "user", "config.json"),
    prev = process.env.MOTION3D_CONFIG_PATH,
    envKey = process.env.MOTION3D_API_KEY;
  process.env.MOTION3D_CONFIG_PATH = file;
  delete process.env.MOTION3D_API_KEY;
  t.after(() => {
    if (prev === undefined) delete process.env.MOTION3D_CONFIG_PATH;
    else process.env.MOTION3D_CONFIG_PATH = prev;
    if (envKey !== undefined) process.env.MOTION3D_API_KEY = envKey;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return file;
}
function tokens() {
  return {
    token_type: "Bearer",
    scope: "mcp:entitlements mcp:read",
    expires_in: 600,
    access_token: randomBytes(32).toString("base64url"),
    refresh_token: randomBytes(32).toString("base64url"),
  };
}

test("CLI loopback on a random port, S256 challenge, state/issuer checks, private atomic migration and revocation", async (t) => {
  const cfg = configEnv(t),
    oldKey = "m3d_" + randomBytes(24).toString("base64url");
  atomicConfig({ schemaVersion: 1, apiKey: oldKey, preference: "keep" });
  const issued = tokens();
  let flow, callback;
  const fetchImpl = async (url, init) => {
    assert.equal(url, SITE + "/oauth/token");
    const form = init.body;
    assert.equal(
      createHash("sha256").update(form.get("code_verifier")).digest("base64url"),
      flow.searchParams.get("code_challenge"),
    );
    assert.equal(form.get("redirect_uri"), flow.searchParams.get("redirect_uri"));
    assert.equal(form.get("resource"), RESOURCE);
    return Response.json(issued);
  };
  const status = await runLoginCommand(["--no-open", "--json"], {
    fetchImpl,
    open: () => assert.fail("no-open"),
    display: (url) => {
      flow = new URL(url);
      const back = new URL(flow.searchParams.get("redirect_uri"));
      assert.equal(back.hostname, "127.0.0.1");
      assert.equal(back.pathname, "/oauth/callback");
      assert.ok(Number(back.port) > 0);
      back.search = new URLSearchParams({
        state: flow.searchParams.get("state"),
        iss: "https://wrong.example",
        code: "synthetic-code",
      });
      callback = (async () => {
        assert.equal((await fetch(back)).status, 400);
        back.searchParams.set("iss", SITE);
        assert.equal((await fetch(back)).status, 200);
      })();
    },
  });
  await callback;
  assert.equal(status, 0);
  const record = JSON.parse(fs.readFileSync(cfg));
  assert.equal(record.auth_mode, "oauth");
  assert.equal(record.apiKey, undefined);
  assert.equal(record.preference, "keep");
  assert.equal(fs.statSync(cfg).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(cfg)).mode & 0o777, 0o700);
  assert.equal(
    await clearCredentials(cfg, async (url, init) => {
      assert.equal(url, SITE + "/oauth/revoke");
      assert.ok(init.body.get("token") === issued.refresh_token);
      return Response.json({ ok: true, revoked: true, family_revoked: true });
    }),
    "revoked",
  );
  assert.deepEqual(JSON.parse(fs.readFileSync(cfg)), { preference: "keep" });
});

test("CLI device grant defaults to five seconds and honors pending and slow_down intervals, does not expose device secret", async (t) => {
  configEnv(t);
  const waits = [],
    seen = [];
  let now = 0,
    polls = 0;
  const status = await runLoginCommand(["--device", "--no-open"], {
    delay: async (ms) => {
      now += ms;
      waits.push(ms);
    },
    clock: () => now,
    open: () => assert.fail("no-open"),
    display: (url, code) => seen.push(url, code),
    fetchImpl: async (url, init) => {
      if (url.endsWith("/device_authorization"))
        return Response.json({
          device_code: "device-secret",
          user_code: "ABCD-EFGH",
          verification_uri: SITE + "/device",
          expires_in: 600,
        });
      assert.equal(init.body.get("grant_type"), "urn:ietf:params:oauth:grant-type:device_code");
      return ++polls === 3
        ? Response.json(tokens())
        : Response.json({ error: polls === 1 ? "authorization_pending" : "slow_down" }, { status: 400 });
    },
  });
  assert.equal(status, 0);
  assert.deepEqual(waits, [5000, 5000, 10000]);
  assert.deepEqual(seen, [SITE + "/device", "ABCD-EFGH"]);
});

test("Refresh single flight and an ambiguous exchange cannot replay a rotating credential", async (t) => {
  const file = configEnv(t),
    o = { issuer: SITE, resource: RESOURCE, client_id: "motion3d-cli", ...tokens(), expires_at: 0 };
  atomicConfig({ auth_mode: "oauth", oauth: o });
  let calls = 0;
  const next = tokens();
  const refresh = () =>
    currentOAuth(file, async () => {
      calls++;
      return Response.json(next);
    });
  const results = await Promise.all([refresh(), refresh(), refresh()]);
  assert.equal(calls, 1);
  assert.ok(results.every((x) => x.access_token === next.access_token));
  atomicConfig({ auth_mode: "oauth", oauth: o });
  await assert.rejects(
    currentOAuth(file, async () => {
      calls++;
      throw Error("Network lost");
    }),
  );
  await assert.rejects(refresh(), /login/);
  assert.equal(calls, 2);
});

test("A live stdio process observes login, account switching, payment and logout; Apps capabilities and resources use actual JSON-RPC", async (t) => {
  const cfg = configEnv(t);
  fs.mkdirSync(path.dirname(cfg),{recursive:true});
  const preload = new URL("./mock-stdio-fetch.mjs", import.meta.url);
  const child = spawn(
    process.execPath,
    ["--import", preload.href, fileURLToPath(new URL("../src/index.js", import.meta.url)), "--stdio"],
    { env: { ...process.env, MOTION3D_CONFIG_PATH: cfg }, stdio: ["pipe", "pipe", "pipe"] },
  );
  const lines = createInterface({ input: child.stdout }),
    answers = new Map();
  lines.on("line", (line) => {
    const msg = JSON.parse(line);
    answers.get(msg.id)?.(msg);
  });
  t.after(() => {
    child.kill();
    lines.close();
  });
  let id = 0;
  const rpc = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      const timer = setTimeout(() => reject(Error("stdio response timeout")), 5000);
      answers.set(n, (msg) => {
        clearTimeout(timer);
        answers.delete(n);
        resolve(msg.result);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n");
    });
  await rpc("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [CARD_MIME] } } },
    clientInfo: { name: "test", version: "1" },
  });
  const tools = (await rpc("tools/list")).tools;
  assert.equal(tools.length, 12);
  assert.deepEqual(tools.filter(t => t._meta?.ui?.resourceUri === CARD_URI).map(t=>t.name), ["get_motion3d_asset_detail"]);
  for (const name of ["list_asset_files","read_asset_file"])
    assert.match(tools.find(t=>t.name === name).description,/without a token/);
  const fetchLog = cfg + ".requests";
  const requests = () => fs.existsSync(fetchLog) ? fs.readFileSync(fetchLog,"utf8").trim().split("\n").map(line => JSON.parse(line)) : [];
  async function checkLocal() {
    const count = requests().length;
    const call = (name,args) => rpc("tools/call",{name,arguments:args});
    const verify = await call("get_verify_checklist",{code_snippet:"const privateVariable = 314;",file_path:"private/customer-scene.tsx"});
    assert.ok(verify.structuredContent.snippet_audit);
    assert.ok((await call("compose_motion3d_plan",{slugs:["stratum-echo"], brand_name:"Private brand"})).structuredContent.resolved_assets.length);
    assert.ok((await call("get_camera_previs_script",{preset:"product-360-macro"})).structuredContent.comfyui_threejs_script);
    assert.ok((await call("get_shadcn_tsl_block",{name:"tsl-liquid-glass-card"})).structuredContent.tsx_component.content);
    assert.ok((await call("get_verify_checklist",{undeclared:"never-forward"})).isError);
    assert.equal(requests().length,count);
    return verify;
  }
  const anonVerify = await checkLocal();
  const locked = await rpc("tools/call",{name:"read_asset_file", arguments:{type,slug,path:"scene.js"}, _meta:{"openai/locale":"zh-CN"}});
  assert.equal(locked.isError,false,locked.content[0].text);
  assert.ok(locked.structuredContent.asset.offer.buy_url.includes("/zh/buy/work/"));
  const journey = locked.structuredContent.asset.journey_id;
  // The anonymous local lock is mirrored once through the Worker so the Ledger holds the prior locked_preview event.
  const mirrors = requests().filter(r => r.url === RESOURCE && JSON.parse(r.body).params.name === "list_asset_files");
  assert.equal(mirrors.length, 1);
  assert.deepEqual(JSON.parse(mirrors[0].body).params, {
    name: "list_asset_files", arguments: { type, slug },
    _meta: { "dev.motion3d/stdio": true, "dev.motion3d/journey-id": journey },
  });
  assert.deepEqual([mirrors[0].transport, mirrors[0].auth], ["stdio", false]);
  assert.doesNotMatch(mirrors[0].body, /scene\.js|zh-CN|locale/);
  // The localized monthly trial link keeps /zh/ and the same journey.
  if (locked.structuredContent.asset.trial_url)
    assert.ok(locked.structuredContent.asset.trial_url.endsWith("&journey_id=" + journey));
  assert.equal((await rpc("resources/read", { uri: CARD_URI })).contents[0].mimeType, CARD_MIME);
  const acct = () => rpc("tools/call", { name: "get_account_entitlements", arguments: {} });
  assert.ok((await acct()).isError);
  atomicConfig({ schemaVersion: 1, apiKey: "m3d_first" });
  assert.equal((await acct()).structuredContent.plan, "free");
  fs.writeFileSync(cfg + ".paid", "1");
  assert.equal((await acct()).structuredContent.plan, "lifetime");
  atomicConfig({ schemaVersion: 1, apiKey: "m3d_second" });
  assert.equal((await acct()).structuredContent.plan, "pro_yearly");
  const oauth = {
    issuer: SITE,
    resource: RESOURCE,
    client_id: "motion3d-cli",
    ...tokens(),
    expires_at: Math.floor(Date.now() / 1000) + 600,
  };
  atomicConfig({ auth_mode: "oauth", oauth });
  assert.deepEqual(await checkLocal(),anonVerify);
  const detail=await rpc("tools/call",{name:"get_motion3d_asset_detail",arguments:{type,slug}});
  assert.equal(detail.structuredContent.asset.slug,slug);
  assert.doesNotMatch(JSON.stringify(detail),/PAID_CONTENT|private-download|download_url|code_files/);
  atomicConfig({auth_mode:"oauth",oauth:{...oauth,expires_at:0}});
  assert.deepEqual(await checkLocal(),anonVerify);
  atomicConfig({auth_mode:"oauth",oauth});
  const readArgs={type,slug,path:"scene.js"};
  await rpc("tools/call",{name:"read_asset_file",arguments:readArgs,_meta:{"untrusted/arbitrary":"sensitive"}});
  assert.deepEqual(JSON.parse(requests().at(-1).body).params._meta,{"dev.motion3d/stdio":true,"dev.motion3d/journey-id":journey});
  await rpc("tools/call",{name:"read_asset_file",arguments:readArgs,_meta:{"dev.motion3d/journey-id":"invalid@example.test"}});
  assert.deepEqual(JSON.parse(requests().at(-1).body).params._meta,{"dev.motion3d/stdio":true});
  assert.equal((await acct()).structuredContent.plan, "pro_monthly");
  fs.unlinkSync(cfg);
  assert.ok((await acct()).isError);
  const paired = await rpc("tools/call", {
    name: "list_motion3d_tools",
    arguments: { connect_code: f.connect.ack.connect_code },
  });
  assert.equal(paired.structuredContent.from_actual_rs, true);
  // Anonymous official Stdio pairing carries both Stdio markers, so the receipt is stdio rather than unknown.
  const pairReq = requests().at(-1);
  assert.equal(JSON.parse(pairReq.body).params.name, "list_motion3d_tools");
  assert.equal(JSON.parse(pairReq.body).params._meta["dev.motion3d/stdio"], true);
  assert.deepEqual([pairReq.transport, pairReq.auth], ["stdio", false]);
  child.stdin.end();
  await once(child, "exit");
});

test("Two OS processes rotate once under the shared config lock", async (t) => {
  const cfg = configEnv(t);
  const oauth = { issuer: SITE, resource: RESOURCE, client_id: "motion3d-cli", ...tokens(), expires_at: 0 };
  atomicConfig({ auth_mode: "oauth", oauth });
  const mod = new URL("../src/oauth-cli.js", import.meta.url).href;
  const script = `import {currentOAuth} from ${JSON.stringify(mod)};
    import fs from "node:fs";
    import {randomBytes} from "node:crypto";
    const file=process.env.MOTION3D_CONFIG_PATH;
    await currentOAuth(file,async()=>{
      fs.appendFileSync(file+".count","exchange\\n");
      await new Promise(r=>setTimeout(r,80));
      return Response.json({token_type:"Bearer",scope:"mcp:read",expires_in:600,access_token:randomBytes(32).toString("hex"),refresh_token:randomBytes(32).toString("hex")});
    });`;
  const run = () =>
    once(
      spawn(process.execPath, ["--input-type=module", "-e", script], { env: process.env, stdio: "ignore" }),
      "exit",
    );
  const status = await Promise.all([run(), run(), run()]);
  assert.ok(status.every(([code]) => code === 0));
  assert.equal(fs.readFileSync(cfg + ".count", "utf8"), "exchange\n");
});

test("UTF-8 read caps preserve complete characters and upstream ZIP outages remain real errors", async () => {
  const free = f.assets[1];
  const client = {
    baseUrl: SITE,
    getCatalog: async () => ({ items: [free] }),
    getWorkDetail: async () => ({
      ...free,
      code_files: [{ path: "a.js", content: "界🍃".repeat(9000) }],
      download_url: "/api/download/sample",
    }),
    downloadUint8Array: async () => {
      throw Error("Package unavailable");
    },
  };
  const r = await readAssetFile({ client, slug: free.slug, type: "work", path: "a.js" });
  assert.ok(r.payload.bytes <= 48000 && r.payload.bytes > 47995);
  assert.equal(Buffer.byteLength(r.payload.content), r.payload.bytes);
  assert.ok(!r.payload.content.includes("\uFFFD"));
  await assert.rejects(
    readAssetFile({ client, slug: free.slug, type: "work", path: "other.js" }),
    /Package unavailable/,
  );
});

test("Rendered Apps card receives a host result and opens only a selected official link", async () => {
  const vm = await import("node:vm");
  const { renderAssetCardHtml } = await import("../src/conversion-ux.js");
  const elements = new Map(),
    messages = [];
  const element = () => ({
    style: {},
    children: [],
    replaceChildren() {
      this.children = [];
    },
    append(x) {
      this.children.push(x);
    },
  });
  const document = {
    createElement: element,
    getElementById: (id) => {
      if (!elements.has(id)) elements.set(id, element());
      return elements.get(id);
    },
  };
  const copied=[];
  const host = { postMessage: (msg) => messages.push(msg) };
  let onMessage;
  const context = {
    window: { parent: host },
    document,
    navigator: { language: "en", clipboard:{writeText:async url=>copied.push(url)} },
    URL,
    addEventListener: (name, fn) => {
      if (name === "message") onMessage = fn;
    },
  };
  vm.runInNewContext(renderAssetCardHtml().match(/<script>([\s\S]*?)<\/script>/)[1], context);
  assert.equal(messages[0].method, "ui/initialize");
  onMessage({ source: host, data: { jsonrpc: "2.0", id: 1, result: {} } });
  const card = buildLockedPreviewCard({ asset: work, entitlement: f.decisions.free_login[0] });
  onMessage({ source: host, data: { jsonrpc: "2.0", method: "ui/notifications/tool-result", params: card } });
  assert.equal(document.getElementById("title").textContent, work.title.en);
  assert.equal(document.getElementById("colors").children.length, 4);
  const button = document.getElementById("actions").children.find(b => b.textContent.includes("$7.20"));
  assert.match(button.textContent,/Copy link/);
  await button.onclick();
  assert.deepEqual(copied,[card.structuredContent.asset.offer.buy_url]);
  assert.equal(messages.filter(m=>m.method==="ui/open-link").length,0);
  onMessage({source:host, data:{jsonrpc:"2.0",id:1,result:{hostCapabilities:{openLinks:{}}}}});
  document
    .getElementById("actions")
    .children.find((b) => b.textContent.includes("$7.20"))
    .onclick();
  assert.equal(messages.at(-1).method, "ui/open-link");
  assert.equal(messages.at(-1).params.url, card.structuredContent.asset.offer.buy_url);
});

test("Logout follows the official AS receipt: confirmed family, no matching family, and ambiguous outcomes", async t => {
  const cfg = configEnv(t);
  const base = {issuer:SITE,resource:RESOURCE,client_id:"motion3d-cli",...tokens(),expires_at:0};
  const log = t.mock.method(console,"log",()=>{});
  let respond;
  const calls = [];
  t.mock.method(globalThis,"fetch",async (url,init) => {
    calls.push({url,fields:Object.fromEntries(init.body)});
    return respond();
  });
  // [label, response factory, expected code, refresh_revoked, revocation_status]
  const cases = [
    ["AS confirms family", () => Response.json({ok:true,revoked:true,family_revoked:true}), 0, true, "revoked"],
    ["access token only, family unconfirmed", () => Response.json({ok:true,revoked:true,family_revoked:false}), 1, false, "unknown"],
    ["Ledger receipt revoked only", () => Response.json({revoked:true}), 0, true, "revoked"],
    ["AS found no family", () => Response.json({ok:true,revoked:false,family_revoked:false}), 0, false, "not_found"],
    ["Ledger receipt not found", () => Response.json({revoked:false}), 0, false, "not_found"],
    ["200 without receipt", () => new Response(null,{status:200}), 1, false, "unknown"],
    ["200 non-JSON", () => new Response("ok",{status:200}), 1, false, "unknown"],
    ["204 no receipt", () => new Response(null,{status:204}), 1, false, "unknown"],
    ["503 outage", () => Response.json({revoked:true},{status:503}), 1, false, "unknown"],
    ["network error", () => { throw Error("network"); }, 1, false, "unknown"],
  ];
  for (const pending of [true,false]) {
    const oauth = {...base,...(pending?{refresh_pending:true}:{})};
    for (const [label,factory,code,refreshRevoked,statusName] of cases) {
      respond = factory;
      atomicConfig({auth_mode:"oauth",oauth});
      const exit = await runLogoutCommand(["--json"]);
      const result = JSON.parse(log.mock.calls.at(-1).arguments[0]);
      const where = label + (pending?" (refresh pending)":"");
      assert.equal(exit,code,where);
      assert.equal(result.ok,code===0,where);
      assert.equal(result.logged_out,true,where);
      assert.equal(result.refresh_revoked,refreshRevoked,where);
      assert.equal(result.revocation_status,statusName,where);
      assert.equal(result.server_active_family,statusName==="not_found"?false:undefined,where);
      assert.deepEqual(calls.at(-1),{url:SITE+"/oauth/revoke",fields:{
        client_id:oauth.client_id,token:oauth.refresh_token,token_type_hint:"refresh_token"
      }},where);
      assert.ok(!fs.existsSync(cfg),where);
    }
  }
  assert.equal(calls.length,cases.length*2);
  // No stored OAuth session: nothing to revoke and no network request.
  atomicConfig({schemaVersion:1,apiKey:"m3d_legacy"});
  assert.equal(await runLogoutCommand(["--json"]),0);
  const legacy = JSON.parse(log.mock.calls.at(-1).arguments[0]);
  assert.equal(legacy.refresh_revoked,null);
  assert.equal(legacy.revocation_status,"not_applicable");
  assert.equal(calls.length,cases.length*2);
});

test("Quota-exhausted members retain the reset, localized work purchase and membership-only video card", async () => {
  const journeyId = "1b54b942-486e-49d6-9bc1-9a353b564aa3";
  const query = "?source=mcp&utm_source=mcp&utm_medium=mcp_tool&utm_campaign=pro_gate&journey_id="+journeyId;
  for (const asset of [work,f.assets[2]]) {
    const {slug,type} = asset;
    for (const lang of ["zh","en"]) {
      const prefix = SITE + (lang==="zh"?"/zh":"");
      const client = {
        baseUrl:SITE,hasApiKey:true,canInspectAccount:true,lang,journeyId,
        getCatalog:async()=>({items:[work],skills:[f.assets[2]]}),
        getPublicAsset:async()=>asset,
        getAccount:async()=>({asset:{type,slug,may_read_now:false,may_claim_now:false,entitlement_basis:"none",
          reason:"QUOTA_EXCEEDED",policy_version:3,resets_at:1798732800}}),
      };
      for (const result of [await listAssetFiles({client,type,slug}),await readAssetFile({client,type,slug,path:"scene.js"}),await installGate(client,type,slug)]) {
        assert.equal(result.isError,false);
        const d=result.structuredContent;
        assert.equal(d.reason,"QUOTA_EXCEEDED");
        assert.equal(d.source_bytes,0);
        assert.equal(d.resets_at,1798732800);
        assert.match(result.content[0].text,/2026-12-31T16:00:00/);
        assert.equal(actionUrl(result,"membership"),prefix+"/plans/"+query);
        if(type==="work"){
          assert.equal(actionUrl(result,"checkout"),prefix+"/buy/work/"+slug+"/"+query);
          assert.match(result.content[0].text,/\$7\.20 \/ ¥49\.90/);
        } else {
          assert.equal(actionUrl(result,"checkout"),null);
          assert.doesNotMatch(JSON.stringify(result),/buy\/work|7\.20|49\.90/);
        }
      }
    }
  }
  const card=buildLockedPreviewCard({asset:work,entitlement:f.decisions.free_login[0],journeyId:"user@example.invalid"});
  assert.ok(validJourney(card.structuredContent.asset.journey_id));
  assert.doesNotMatch(JSON.stringify(card),/example.invalid/);
  card.structuredContent.asset.offer.buy_url += "&extra=anything";
  assert.equal(actionUrl(card,"checkout"),null);
});

test("Only explicit Apps MIME arrays and URL capability objects enable optional host features", () => {
  const caps = mimeTypes => ({extensions:{"io.modelcontextprotocol/ui":{mimeTypes}}});
  assert.equal(supportsApps(caps(CARD_MIME)),false);
  assert.equal(supportsApps(caps([123,CARD_MIME])),false);
  assert.equal(supportsApps(caps([CARD_MIME])),true);
  for(const value of [null,[],true,"url",new Date()]) assert.equal(capabilityObject(value),false);
  assert.equal(capabilityObject({}),true);
});

test("Monthly trial links keep the card language and the original journey", () => {
  const journeyId = "1b54b942-486e-49d6-9bc1-9a353b564aa3";
  for (const lang of ["zh", "en"]) {
    const card = buildLockedPreviewCard({ asset: work, entitlement: f.decisions.free_login[0], lang, journeyId });
    const expected = SITE + (lang === "zh" ? "/zh" : "") + "/studio/?mode=ai&slug=" + slug +
      "&intent=trial&source=mcp&utm_campaign=pro_gate&journey_id=" + journeyId;
    assert.equal(card.structuredContent.asset.trial_url, expected);
    assert.equal(actionUrl(card, "trial"), expected);
    assert.ok(card.content[0].text.includes(expected));
    const buy = new URL(card.structuredContent.asset.offer.buy_url), trial = new URL(expected);
    assert.equal(buy.pathname.startsWith("/zh/"), trial.pathname.startsWith("/zh/"));
    assert.equal(buy.searchParams.get("journey_id"), trial.searchParams.get("journey_id"));
    assert.equal(buy.searchParams.get("utm_campaign"), trial.searchParams.get("utm_campaign"));
    const tampered = structuredClone(card);
    tampered.structuredContent.asset.trial_url = SITE + "/studio/?mode=ai&slug=" + slug + "&intent=trial";
    assert.equal(actionUrl(tampered, "trial"), null);
  }
});

test("An anonymous official Stdio connect_code call is attributed as stdio by the Worker receipt classifier", async () => {
  const { Motion3DClient } = await import("../src/client.js");
  const { transportOf } = await import("../worker/src/receipts.js");
  let sent;
  const anon = new Motion3DClient({ baseUrl: SITE, apiKey: "", fetchImpl: async (url, init) => {
    sent = new Request(url, init);
    return Response.json({ result: { content: [{ type: "text", text: "ok" }], structuredContent: { tools: [{}] } } });
  } });
  await anon.remoteTool("list_motion3d_tools", { connect_code: f.connect.ack.connect_code });
  assert.equal(sent.url, RESOURCE);
  assert.equal(sent.headers.get("authorization"), null);
  const params = JSON.parse(await sent.clone().text()).params;
  assert.equal(transportOf(null, sent, params), "stdio");
  // A Remote host that relays the _meta marker cannot set the official CLI header.
  assert.equal(transportOf(null, new Request(RESOURCE, { method: "POST" }), params), "unknown");
  assert.equal(transportOf(null, new Request(RESOURCE, { method: "POST" }), { name: params.name }), "remote");
});
