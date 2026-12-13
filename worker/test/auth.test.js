import test from "node:test";
import assert from "node:assert/strict";
import {
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  createHash,
  createHmac,
  sign,
  verify,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { createWorkerHandler } from "../src/worker.js";
import { CARD_MIME, CARD_URI, RESOURCE, SITE } from "../../src/conversion-ux.js";
const f = JSON.parse(readFileSync(new URL("../../test/conversion-fixtures.json", import.meta.url)));
const as = generateKeyPairSync("rsa", { modulusLength: 2048 }),
  rs = generateKeyPairSync("rsa", { modulusLength: 2048 });
const sub = "usr_" + "1".repeat(32),
  digest = (v) => createHash("sha256").update(v).digest("hex");
const encode = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
const decode = (v) => JSON.parse(Buffer.from(v, "base64url"));
const metadata = new URL("/.well-known/oauth-protected-resource/mcp", RESOURCE).href;

function access(claims = {}, header = {}, signer = as) {
  const now = Math.floor(Date.now() / 1000);
  const input =
    encode({ alg: "RS256", kid: "as", typ: "at+jwt", ...header }) +
    "." +
    encode({
      iss: SITE,
      aud: RESOURCE,
      sub,
      client_id: "motion3d-cli",
      scope: "mcp:entitlements mcp:read",
      sid: randomUUID(),
      jti: randomUUID(),
      exp: now + 600,
      iat: now,
      ...claims,
    });
  return input + "." + sign("RSA-SHA256", Buffer.from(input), signer.privateKey).toString("base64url");
}

function setup({ active = true, failStatus = false, identity = "single_buyer", stall = false, kid = "as" } = {}) {
  const calls = [],
    pending = [],
    validations = [],
    events = [],
    acks = [],
    nonces = new Set(),
    jtis = new Set();
  const legacy = "m3d_" + randomBytes(24).toString("base64url");
  const env = {
    LEDGER_ORIGIN: "https://ledger.example",
    MCP_SITE_HMAC_KID: "site",
    MCP_LEDGER_HMAC_KID: "ledger",
    MCP_SITE_HMAC_KEY: randomBytes(32).toString("base64url"),
    MCP_LEDGER_HMAC_KEY: randomBytes(32).toString("base64url"),
    MCP_ASSERTION_KID: "service",
    MCP_ASSERTION_PRIVATE_JWK: JSON.stringify(rs.privateKey.export({ format: "jwk" })),
    MCP_SESSION_KEY: randomBytes(32).toString("base64url"),
  };
  const asset = f.assets[0],
    slug = asset.slug;
  const worker = createWorkerHandler({
    fetchImpl: async (url, init = {}) => {
      const u = new URL(url),
        target = u.pathname + u.search,
        h = new Headers(init.headers),
        body = init.body || "";
      const data = body ? JSON.parse(body) : null;
      calls.push(u.pathname);
      // Record boolean checks outside the fetch handler so background failures cannot hide assertions.
      validations.push(!h.has("authorization") && !h.has("cookie"));
      if (h.has("x-m3d-internal-sig")) {
        const aud = u.origin === env.LEDGER_ORIGIN ? "ledger" : "site",
          method = init.method || "GET";
        const a = h.get("x-m3d-mcp-service-assertion") || "",
          nonce = h.get("x-m3d-internal-nonce");
        const canonical = [
          "M3D-HMAC-V1",
          aud,
          aud,
          method,
          target,
          h.get("x-m3d-internal-ts"),
          nonce,
          digest(body),
          digest(a),
          "",
          "",
          h.get("content-type") || "",
        ].join("\n");
        const mac = createHmac(
          "sha256",
          Buffer.from(env["MCP_" + aud.toUpperCase() + "_HMAC_KEY"], "base64url"),
        )
          .update(canonical)
          .digest("hex");
        validations.push(h.get("x-m3d-internal-sig") === "v1." + aud + "." + mac && !nonces.has(nonce));
        nonces.add(nonce);
        if (a) {
          const [head, payload, sig] = a.split("."),
            claims = decode(payload);
          validations.push(
            decode(head).typ === "m3d-service+jwt" &&
              verify(
                "RSA-SHA256",
                Buffer.from(head + "." + payload),
                rs.publicKey,
                Buffer.from(sig, "base64url"),
              ),
          );
          validations.push(
            claims.iss === "https://mcp.motion3d.dev" &&
              claims.aud === SITE &&
              claims.sub === sub &&
              claims.target === target &&
              claims.method === method &&
              claims.body_sha256 === digest(body) &&
              claims.exp === claims.iat + 60 &&
              !jtis.has(claims.jti),
          );
          jtis.add(claims.jti);
        }
      }
      if (u.pathname === "/oauth/jwks")
        return Response.json({
          keys: [{ ...as.publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" }],
        });
      if (u.pathname.endsWith("/oauth/tokens/status")) {
        validations.push(
          Object.keys(data).sort().join(",") === "client_id,family_id,jti,sub" && h.has("x-m3d-internal-sig"),
        );
        return Response.json({ active }, { status: failStatus ? 503 : 200 });
      }
      if (u.pathname.endsWith("/legacy/resolve")) {
        validations.push(h.has("x-m3d-internal-sig") && !h.has("x-m3d-mcp-service-assertion"));
        return data?.api_key === legacy
          ? Response.json({ sub, scope: "mcp:entitlements mcp:read" })
          : Response.json({}, { status: 401 });
      }
      if (u.pathname === "/api/v2/me/entitlements") {
        validations.push(h.has("x-m3d-mcp-service-assertion"));
        return Response.json({
          ...f.account,
          asset: u.searchParams.has("slug") ? f.decisions[identity][0] : null,
          email: "hidden@example.invalid",
          apiKey: "synthetic-sensitive-marker",
        });
      }
      if (u.pathname === "/api/v2/releases/whats-new") return Response.json(f.feed);
      if (u.pathname === "/api/catalog")
        return Response.json({ items: [{ ...asset, title_en: asset.title.en }], skills: [] });
      if (u.pathname.endsWith("/public")) return Response.json(asset);
      if (u.pathname === `/api/works/${slug}/unlock` && identity === "unclaimed_member") {
        identity = "active_member";
        return Response.json({ ok: true });
      }
      if (u.pathname === `/api/download/work/${slug}`)
        return Response.json({ download_url: "/api/download/receipt?ticket=synthetic-signature", is_free: false });
      if (u.pathname === `/api/works/${slug}`) {
        validations.push(h.has("x-m3d-mcp-service-assertion"));
        return Response.json({
          ...asset,
          entitlement: f.decisions[identity][0],
          code_files: [{ path: "scene.js", content: "authorized-content" }],
        });
      }
      if (u.pathname.endsWith("/ack") || u.pathname.endsWith("/events")) {
        (u.pathname.endsWith("/ack") ? acks : events).push(data);
        validations.push(
          h.has("x-m3d-internal-sig") &&
            (!u.pathname.endsWith("/events") || !h.has("x-m3d-mcp-service-assertion")),
        );
        if (stall) return new Promise(() => {});
        return Response.json({ ok: true });
      }
      return Response.json({}, { status: 404 });
    },
  });
  const rpc = (message, { token, headers = {} } = {}) =>
    worker.fetch(
      new Request(RESOURCE, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: "Bearer " + token } : {}),
          ...headers,
        },
        body: JSON.stringify(message),
      }),
      env,
      { waitUntil: (p) => pending.push(p) },
    );
  const call = (name, args = {}, options = {}, meta = {}) =>
    rpc(
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args, _meta: meta } },
      options,
    );
  const request = (method, params, options) => rpc({ jsonrpc: "2.0", id: 2, method, params }, options);
  return { worker, call, request, rpc, env, calls, pending, validations, events, acks, legacy, slug };
}

test("RFC 9728 aliases, CORS challenge, optional anonymous tools and preflight of the entire batch", async () => {
  const s = setup();
  for (const suffix of [
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-protected-resource/mcp",
  ]) {
    const res = await s.worker.fetch(new Request("https://mcp.motion3d.dev" + suffix));
    assert.equal((await res.json()).resource, RESOURCE);
  }
  const res = await s.call("get_account_entitlements");
  assert.equal(res.status, 401);
  assert.equal(res.headers.get("www-authenticate"), 'Bearer resource_metadata="' + metadata + '", scope="mcp:entitlements"');
  assert.match(res.headers.get("access-control-expose-headers"), /WWW-Authenticate/);
  const batch = await s.rpc(
    ["list_motion3d_tools", "get_account_entitlements"].map((name, id) => ({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name },
    })),
  );
  assert.equal(batch.status, 401);
  assert.equal(s.calls.length, 0);
  assert.equal((await s.call("list_motion3d_tools")).status, 200);
});

test("RS validates signature, type, audience, issuer, time, revocation and scope before sending any account request", async () => {
  const s = setup(),
    now = Math.floor(Date.now() / 1000);
  for (const token of [
    access({ aud: [RESOURCE] }),
    access({ iss: "https://other.example" }),
    access({ nbf: now + 3 }),
    access({ iat: now - 800, exp: now - 200 }),
    access({}, { typ: "JWT" }),
    access({}, { kid: "unknown" }),
    access({}, {}, rs),
    "bad",
    access({ sub: "bad" }),
    access({ scope: "read" }),
  ]) {
    const res = await s.call("list_motion3d_tools", {}, { token });
    assert.equal(res.status, 401);
    assert.match(res.headers.get("www-authenticate"), /invalid_token/);
  }
  const res = await s.call("get_account_entitlements", {}, { token: access({ scope: "mcp:read" }) });
  assert.equal(res.status, 403);
  assert.match(res.headers.get("www-authenticate"), /insufficient_scope.*mcp:entitlements/);
  assert.equal(s.calls.filter((p) => p === "/oauth/jwks").length, 1);
  for (const mode of [{ active: false }, { failStatus: true }]) {
    const denied = await setup(mode).call("get_account_entitlements", {}, { token: access() });
    assert.equal(denied.status, mode.failStatus ? 503 : 401);
    if (denied.status === 401) assert.match(denied.headers.get("www-authenticate"),/scope="mcp:entitlements"/);
  }
});

test("OAuth and legacy authorization produce independently verifiable request-bound assertions, no bearer or PII downstream", async () => {
  const s = setup();
  for (const token of [access(), s.legacy]) {
    const res = await s.call("get_account_entitlements", { intent: "link" }, { token });
    const r = (await res.json()).result;
    assert.equal(r.structuredContent.plan, f.account.plan);
    assert.ok(
      !JSON.stringify(r).includes("hidden@example") && !JSON.stringify(r).includes("synthetic-sensitive"),
    );
    const read = (
      await (
        await s.call("read_asset_file", { type: "work", slug: s.slug, path: "scene.js" }, { token })
      ).json()
    ).result;
    assert.equal(read.structuredContent.content, "authorized-content");
  }
  assert.ok(s.calls.includes("/internal/v3/legacy/resolve"));
  assert.ok(s.validations.every(Boolean));
});

test("Apps negotiation is session-local, resources are self-contained, URL elicitation needs an explicit action and SSE", async () => {
  const s = setup();
  const init = async (capabilities) =>
    (await s.request("initialize", { protocolVersion: "2025-11-25", capabilities })).headers.get(
      "mcp-session-id",
    );
  const session = await init({
    extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [CARD_MIME] } },
    elicitation: { url: {} },
  });
  const basic = await init({});
  for (const [id, apps] of [
    [session, true],
    [basic, false],
  ]) {
    const { result } = await (
      await s.request("tools/list", {}, { headers: { "mcp-session-id": id } })
    ).json();
    assert.equal(result.tools.length, 12);
    assert.equal(
      result.tools.find((t) => t.name === "get_motion3d_asset_detail")._meta.ui?.resourceUri,
      apps ? CARD_URI : undefined,
    );
  }
  // Route actual results through precisely the mounters advertised to the host.
  const member = {token:access(),headers:{"mcp-session-id":session}};
  const defs = (await (await s.request("tools/list",{},member)).json()).result.tools;
  assert.deepEqual(defs.filter(t=>t._meta?.ui?.resourceUri).map(t=>t.name),["get_motion3d_asset_detail"]);
  const viewMessages = [];
  for (const name of ["get_motion3d_asset_detail","list_asset_files","read_asset_file","get_motion3d_install_package"]) {
    const args={type:"work",slug:s.slug,...(name==="read_asset_file"?{path:"scene.js"}:{})};
    const {result} = await (await s.call(name,args,member)).json();
    assert.ok(!result.isError);
    if(name==="read_asset_file") assert.match(JSON.stringify(result),/authorized-content/);
    if(name==="get_motion3d_install_package") {
      assert.equal(new URL(result.structuredContent.download_url).searchParams.get("ticket"),"synthetic-signature");
      assert.equal(result.structuredContent.download_url_ttl_seconds,120);
    }
    if(defs.find(t=>t.name===name)._meta?.ui) viewMessages.push({method:"ui/notifications/tool-result",params:result});
  }
  assert.equal(viewMessages.length,1);
  assert.doesNotMatch(JSON.stringify(viewMessages),/authorized-content|scene[.]js|download_url|receipt|synthetic-signature/);
  const { result } = await (await s.request("resources/read", { uri: CARD_URI })).json();
  assert.equal(result.contents[0].mimeType, CARD_MIME);
  assert.match(result.contents[0].text, /ui\/open-link/);
  assert.deepEqual(result.contents[0]._meta.ui.csp, { connectDomains: [], resourceDomains: [] });
  const args = { type: "work", slug: s.slug };
  const options = { headers: { "mcp-session-id": session, accept: "application/json, text/event-stream" } };
  const fallback = await s.call("get_motion3d_install_package", args, options);
  assert.match(fallback.headers.get("content-type"), /application\/json/);
  const r = (await fallback.json()).result;
  assert.equal(r.isError, false);
  assert.match(r.content[0].text, /\$7.20/);
  const stream = await s.call("get_motion3d_install_package", args, options, {
    "dev.motion3d/open-action": "checkout",
  });
  assert.equal(stream.headers.get("content-type"), "text/event-stream");
  const reader = stream.body.getReader(),
    first = new TextDecoder().decode((await reader.read()).value);
  const elicit = JSON.parse(first.split("data: ")[1].trim());
  assert.equal(elicit.method, "elicitation/create");
  const link = new URL(elicit.params.url);
  assert.equal(link.origin + link.pathname, f.assets[0].offer.buy_url);
  assert.equal(link.searchParams.get("utm_campaign"),"pro_gate");
  assert.equal(
    (await s.rpc({ jsonrpc: "2.0", id: elicit.id, result: { action: "decline" } }, options)).status,
    202,
  );
  const last = new TextDecoder().decode((await reader.read()).value);
  assert.match(last, /locked_preview/);
});

test("First successful nonempty business call ACK and sanitized events run in waitUntil; slow ingress does not hold response", async () => {
  const s = setup(),
    code = f.connect.ack.connect_code;
  await s.request("initialize", {});
  await s.request("tools/list", {});
  await s.call("search_motion3d_works", {
    connect_code: code,
    query: "private-unmatched-search",
    tier: "free",
  });
  await s.call(
    "read_asset_file",
    { slug: s.slug, type: "work", path: "scene.js" },
    { headers: { "X-Motion3D-Connect-Handle": code } },
  );
  await Promise.all(s.pending);
  assert.equal(s.acks.length, 0);
  await s.call("list_motion3d_tools", { connect_code: code });
  await s.call("search_motion3d_works", {}, { headers: { "X-Motion3D-Connect-Handle": code } });
  await Promise.all(s.pending);
  assert.deepEqual(s.acks.map((x) => x.tool).sort(), ["list_motion3d_tools", "search_motion3d_works"]);
  assert.ok(
    s.events.length >= 2 &&
      s.events.every((e) =>
        Object.keys(e).every((k) =>
          ["event_id", "name", "client_type", "type", "slug", "industry", "journey_id"].includes(k),
        ),
      ),
  );
  assert.ok(
    !JSON.stringify(s.events).includes("private-unmatched-search") &&
      !JSON.stringify(s.events).includes(code),
  );
  assert.ok(s.validations.every(Boolean));
  const stuck = setup({ stall: true });
  const start = performance.now();
  assert.equal((await stuck.call("list_motion3d_tools", { connect_code: code })).status, 200);
  assert.ok(performance.now() - start < 200);
  assert.equal(stuck.pending.length, 1);
});

for (const identity of [...Object.keys(f.decisions), "invalid_token", "revoked_token"]) {
  test("HTTP delivery matrix · " + identity, async () => {
    const s = setup({ identity, active: identity !== "revoked_token" });
    const args = { type: "work", slug: s.slug },
      token = identity === "anonymous" ? undefined : identity === "invalid_token" ? "invalid" : access();
    for (const tool of ["list_asset_files", "read_asset_file", "get_motion3d_install_package"]) {
      const res = await s.call(tool, tool === "read_asset_file" ? { ...args, path: "scene.js" } : args, {
        token,
      });
      if (identity.endsWith("_token")) {
        assert.equal(res.status, 401);
        continue;
      }
      assert.equal(res.status, 200);
      const r = (await res.json()).result;
      if (["single_buyer", "active_member", "unclaimed_member"].includes(identity)) {
        assert.ok(!r.isError);
        if (tool === "read_asset_file") assert.equal(r.structuredContent.content, "authorized-content");
      } else {
        assert.equal(r.isError, false);
        assert.equal(r.structuredContent.source_bytes, 0);
        assert.equal(r.structuredContent.fulfillment, "not_delivered");
        assert.doesNotMatch(
          JSON.stringify(r),
          /authorized-content|scene[.]js|download_url|\[object Object\]/,
        );
      }
    }
    if (!["single_buyer", "active_member", "unclaimed_member"].includes(identity)) {
      assert.equal(
        s.calls.filter(
          (p) => p.startsWith("/api/works/") || p.startsWith("/api/download/") || p.startsWith("/_pkg/"),
        ).length,
        0,
      );
    }
    await Promise.all(s.pending);
    assert.ok(s.validations.every(Boolean));
  });
}

test("Worker enforces advertised input constraints and supported HTTP protocol versions", async () => {
  const s = setup();
  const init = await s.request("initialize",{protocolVersion:"2025-11-25",capabilities:{}});
  const session = init.headers.get("mcp-session-id");
  for (const version of ["2099-01-01","","2025-11-25, 2025-03-26"]) {
    const result = await s.request("ping",{}, {headers:{"mcp-session-id":session,"mcp-protocol-version":version}});
    assert.equal(result.status,400);
  }
  assert.equal((await s.request("ping",{},{headers:{"mcp-session-id":session,"mcp-protocol-version":"2025-11-25"}})).status,200);
  for (const [name,args] of [
    ["search_motion3d_works",{limit:0}],["search_motion3d_works",{limit:51}],
    ["search_motion3d_skills",{limit:101}],["search_motion3d_works",{limit:1.5}],
    ["compose_motion3d_plan",{slugs:[5]}],["compose_motion3d_plan",{slugs:[""]}],
    ["compose_motion3d_plan",{slugs:Array(7).fill("sample")}],["get_verify_checklist",[]],
    ["get_camera_previs_script",{duration:1}],["list_motion3d_tools",{unlisted:1}],
  ]) {
    const {result} = await (await s.call(name,args)).json();
    assert.equal(result.isError,true);
    assert.match(result.content[0].text,/Invalid tool arguments/);
  }
  assert.equal(s.calls.length,0);
  for (const limit of [1,50]) assert.ok(!(await (await s.call("search_motion3d_works",{limit})).json()).result.isError);
});

test("Apps and URL elicitation reject malformed capabilities and zero-weight SSE", async () => {
  const s=setup();
  for (const [url,accept] of [[[],"text/event-stream"],[{},"application/json, text/event-stream; q=0"],[{},"text/event-stream-nope"],[{},"text/event-stream;q=garbage"]]) {
    const init = await s.request("initialize",{protocolVersion:"2025-11-25",capabilities:{
      extensions:{"io.modelcontextprotocol/ui":{mimeTypes:CARD_MIME}},elicitation:{url}
    }});
    const headers={"mcp-session-id":init.headers.get("mcp-session-id"),accept};
    const {result} = await (await s.request("tools/list",{},{headers})).json();
    assert.ok(result.tools.every(t=>!t._meta.ui));
    const res=await s.call("get_motion3d_install_package",{type:"work",slug:s.slug},{headers},{"dev.motion3d/open-action":"checkout"});
    assert.match(res.headers.get("content-type"),/application\/json/);
  }
});

test("RS accepts AS key identifiers through 64 characters and rejects longer identifiers", async () => {
  for (const n of [49,64,65]) {
    const kid="x".repeat(n);
    const s=setup({kid});
    const res=await s.call("get_account_entitlements",{}, {token:access({},{kid})});
    assert.equal(res.status,n===65 ? 401 : 200);
  }
});

test("An OAuth Stdio retry without an HTTP session attributes only a successful delivery and an opaque journey", async () => {
  const s = setup(), journey = randomUUID();
  const args={type:"work",slug:s.slug,path:"scene.js"}, options={token:access()};
  const call = id => s.call("read_asset_file",args,options,{"dev.motion3d/stdio":true,"dev.motion3d/journey-id":id});
  assert.ok((await (await call(journey)).json()).result.structuredContent.authorized);
  await call("private@example.invalid");
  const locked = setup({identity:"expired_member"});
  await locked.call("read_asset_file",args,options,{"dev.motion3d/stdio":true,"dev.motion3d/journey-id":journey});
  await Promise.all([...s.pending,...locked.pending]);
  assert.equal(s.events.length,1);
  assert.deepEqual({...s.events[0],event_id:null},{name:"retry_succeeded",client_type:"stdio",type:"work",slug:s.slug,journey_id:journey,event_id:null});
  assert.deepEqual(locked.events.map(e=>e.name),["locked_preview"]);
});

test("Connect receipts carry the real transport: official anonymous Stdio is stdio, relayed markers stay unknown", async () => {
  const code = f.connect.ack.connect_code;
  const stdioHeaders = { "X-Motion3D-Transport": "stdio" };
  const stdioMeta = { "dev.motion3d/stdio": true };
  const cases = [
    ["anonymous official Stdio", {}, stdioHeaders, stdioMeta, "stdio"],
    ["anonymous relayed _meta only", {}, {}, stdioMeta, "unknown"],
    ["anonymous header only", {}, stdioHeaders, {}, "unknown"],
    ["anonymous Remote", {}, {}, {}, "remote"],
    ["OAuth official CLI", { token: "cli" }, stdioHeaders, stdioMeta, "stdio"],
    ["OAuth Remote client claiming Stdio", { token: "remote" }, stdioHeaders, stdioMeta, "remote"],
    ["OAuth Remote client", { token: "remote" }, {}, {}, "remote"],
    ["legacy token through official Stdio", { token: "legacy" }, stdioHeaders, stdioMeta, "stdio"],
  ];
  for (const [label, { token }, headers, meta, expected] of cases) {
    const s = setup();
    const bearer = token === "cli" ? access() : token === "remote" ? access({ client_id: "https://remote.example/client.json" }) :
      token === "legacy" ? s.legacy : undefined;
    const res = await s.call("list_motion3d_tools", { connect_code: code }, { token: bearer, headers }, meta);
    assert.equal(res.status, 200, label);
    await Promise.all(s.pending);
    assert.deepEqual(s.acks, [{ connect_code: code, tool: "list_motion3d_tools", client_type: expected }], label);
    assert.ok(s.validations.every(Boolean), label);
  }
});

test("An anonymous Stdio lock mirrored through the Worker lets a later OAuth Stdio retry pass the Ledger prior-event check", async () => {
  const journey = randomUUID();
  const meta = { "dev.motion3d/stdio": true, "dev.motion3d/journey-id": journey };
  const headers = { "X-Motion3D-Transport": "stdio" };
  // Mirror call sent by the local process after an anonymous local lock card: type and slug only.
  const anon = setup({ identity: "anonymous" });
  const mirror = (await (await anon.call("list_asset_files", { type: "work", slug: anon.slug }, { headers }, meta)).json()).result;
  assert.equal(mirror.structuredContent.state, "locked_preview");
  assert.equal(mirror.structuredContent.asset.journey_id, journey);
  await Promise.all(anon.pending);
  assert.deepEqual(anon.events.map(e => ({ ...e, event_id: typeof e.event_id })), [
    { event_id: "string", name: "locked_preview", client_type: "stdio", journey_id: journey, type: "work", slug: anon.slug },
  ]);
  assert.ok(anon.events.every(e => Object.keys(e).every(k => ["event_id", "name", "client_type", "type", "slug", "journey_id"].includes(k))));
  assert.ok(!anon.calls.some(p => p.startsWith("/api/works/") || p.startsWith("/api/download/")));
  // After purchase the same Stdio process retries with OAuth in the same journey.
  const paid = setup();
  const retry = await paid.call("read_asset_file", { type: "work", slug: paid.slug, path: "scene.js" }, { token: access(), headers }, meta);
  assert.ok((await retry.json()).result.structuredContent.authorized);
  await Promise.all(paid.pending);
  assert.deepEqual(paid.events.map(e => e.name), ["retry_succeeded"]);
  // In-memory Ledger rule: retry_succeeded needs a prior mcp locked_preview with the same journey, type and slug.
  const ledger = [...anon.events];
  const [succeeded] = paid.events;
  assert.ok(ledger.some(e => e.name === "locked_preview" && e.journey_id === succeeded.journey_id &&
    e.type === succeeded.type && e.slug === succeeded.slug));
  assert.ok(anon.validations.every(Boolean) && paid.validations.every(Boolean));
});

test("Stateless DELETE /mcp is 405 instead of a 204 that would leave the session usable", async () => {
  const s = setup();
  const init = await s.request("initialize", { protocolVersion: "2025-11-25", capabilities: {} });
  const session = init.headers.get("mcp-session-id");
  for (const path of ["/mcp", "/"]) {
    const res = await s.worker.fetch(
      new Request(new URL(path, RESOURCE), { method: "DELETE", headers: { "mcp-session-id": session, "mcp-protocol-version": "2025-11-25" } }),
      s.env,
      { waitUntil: () => {} },
    );
    assert.equal(res.status, 405);
    assert.ok(!res.headers.get("allow").includes("DELETE"));
    assert.ok(!res.headers.get("access-control-allow-methods").includes("DELETE"));
  }
  // The signed session was never claimed to be terminated; it stays valid until it expires.
  const ping = await s.request("ping", {}, { headers: { "mcp-session-id": session, "mcp-protocol-version": "2025-11-25" } });
  assert.equal(ping.status, 200);
});

test("Cross-instance URL elicitation wakes the waiting SSE stream promptly via BroadcastChannel and Cache API fallback", async (t) => {
  const sharedKey = randomBytes(32).toString("base64url");
  const makeInstance = () => {
    const s = setup();
    s.env.MCP_SESSION_KEY = sharedKey;
    return s;
  };
  const runCross = async (delayMs, action) => {
    const a = makeInstance(), b = makeInstance();
    const init = await a.request("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {
        extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [CARD_MIME] } },
        elicitation: { url: {} },
      },
    });
    const session = init.headers.get("mcp-session-id");
    const headers = {
      "mcp-session-id": session,
      "mcp-protocol-version": "2025-11-25",
      accept: "application/json, text/event-stream",
    };
    const journey = randomUUID();
    const streamRes = await a.call(
      "get_motion3d_asset_detail",
      { type: "work", slug: a.slug },
      { headers },
      { "dev.motion3d/journey-id": journey, "dev.motion3d/open-action": "membership" },
    );
    assert.equal(streamRes.status, 200);
    assert.equal(streamRes.headers.get("content-type"), "text/event-stream");
    const reader = streamRes.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    const nextEvent = async () => {
      while (!buf.includes("\n\n")) {
        const { value, done } = await reader.read();
        assert.ok(!done);
        buf += value;
      }
      const [chunk, ...rest] = buf.split("\n\n");
      buf = rest.join("\n\n");
      return JSON.parse(chunk.split("data: ")[1]);
    };
    const prompt = await nextEvent();
    assert.equal(prompt.method, "elicitation/create");
    assert.equal(prompt.params.mode, "url");
    assert.equal(new URL(prompt.params.url).searchParams.get("journey_id"), journey);
    const shownAt = performance.now();
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    const chosenAt = performance.now();
    const reply = await b.rpc({ jsonrpc: "2.0", id: prompt.id, result: { action } }, { headers });
    assert.equal(reply.status, 202);
    const finalRpc = await nextEvent();
    const endAt = performance.now();
    assert.equal((await reader.read()).done, true);
    assert.equal(finalRpc.result.isError, undefined);
    assert.equal(finalRpc.result.structuredContent.asset.journey_id, journey);
    assert.equal(finalRpc.result.structuredContent.asset.membership_url, prompt.params.url);
    assert.ok(endAt >= chosenAt);
    assert.ok(chosenAt - shownAt >= delayMs - 15);
    assert.ok(endAt - chosenAt < 1000, `expected prompt wakeup after choice, got ${Math.round(endAt - chosenAt)}ms`);
    await Promise.all([...a.pending, ...b.pending]);
    assert.ok(a.validations.every(Boolean) && b.validations.every(Boolean));
  };

  // Native BroadcastChannel path across separate handler instances (immediate + delayed user choice)
  await runCross(0, "decline");
  await runCross(150, "accept");

  // Workers Cache API fallback path when BroadcastChannel is absent
  const origBC = globalThis.BroadcastChannel;
  const origCaches = globalThis.caches;
  const store = new Map();
  t.after(() => {
    globalThis.BroadcastChannel = origBC;
    if (origCaches === undefined) delete globalThis.caches;
    else globalThis.caches = origCaches;
  });
  globalThis.BroadcastChannel = undefined;
  globalThis.caches = {
    default: {
      async put(req, res) { store.set(req.url, res.clone()); },
      async match(req) { return store.get(req.url)?.clone(); },
    },
  };
  await runCross(60, "cancel");
  assert.equal(store.size, 1);
});

test("Cross-instance Remote retry emits deterministic retry_succeeded only with valid journey and excludes free or spoofed calls", async () => {
  const journey = randomUUID();
  const remoteToken = access({ client_id: "https://remote.example/client.json" });
  const args = { type: "work", slug: f.assets[0].slug, path: "scene.js" };

  // Instance A records locked_preview
  const a = setup({ identity: "expired_member" });
  const lockedRes = await a.call("read_asset_file", args, { token: remoteToken }, { "dev.motion3d/journey-id": journey });
  assert.equal((await lockedRes.json()).result.structuredContent.state, "locked_preview");
  await Promise.all(a.pending);
  assert.deepEqual(a.events.map((e) => e.name), ["locked_preview"]);

  // Separate Instance B (empty local journey map) handles authorized Remote retry with same journey
  const b = setup({ identity: "single_buyer" });
  const retryRes = await b.call("read_asset_file", args, { token: remoteToken }, { "dev.motion3d/journey-id": journey });
  assert.equal((await retryRes.json()).result.structuredContent.authorized, true);
  // Second retry on Instance C produces the exact same deterministic event_id for Ledger deduplication
  const c = setup({ identity: "single_buyer" });
  const retryRes2 = await c.call("read_asset_file", args, { token: remoteToken }, { "dev.motion3d/journey-id": journey });
  assert.equal((await retryRes2.json()).result.structuredContent.authorized, true);

  // Negative controls: no journey, invalid journey, and spoofed anonymous stdio header-less call emit no retry_succeeded
  const noJourney = setup({ identity: "single_buyer" });
  await noJourney.call("read_asset_file", args, { token: remoteToken });
  await noJourney.call("read_asset_file", args, { token: remoteToken }, { "dev.motion3d/journey-id": "not-a-uuid" });
  const spoofed = setup({ identity: "single_buyer" });
  await spoofed.call("read_asset_file", args, {}, { "dev.motion3d/stdio": true, "dev.motion3d/journey-id": journey });

  await Promise.all([...b.pending, ...c.pending, ...noJourney.pending, ...spoofed.pending]);
  assert.equal(b.events.length, 1);
  assert.equal(c.events.length, 1);
  assert.equal(b.events[0].event_id, c.events[0].event_id);
  assert.deepEqual(
    { ...b.events[0], event_id: null },
    { event_id: null, name: "retry_succeeded", client_type: "remote", type: "work", slug: f.assets[0].slug, journey_id: journey },
  );
  assert.equal(noJourney.events.length, 0);
  assert.ok(!spoofed.events.some((e) => e.name === "retry_succeeded"));
  assert.ok([a, b, c, noJourney, spoofed].every((x) => x.validations.every(Boolean)));
});

test("workerd redirect safety: JWKS and signed internal fetches use redirect:manual and reject 3xx fail-closed", async () => {
  const seenRedirects = [];
  const env = {
    LEDGER_ORIGIN: "https://ledger.motion3d.dev",
    MCP_SITE_HMAC_KID: "site-k1",
    MCP_SITE_HMAC_KEY: randomBytes(32).toString("base64url"),
    MCP_LEDGER_HMAC_KID: "ledger-k1",
    MCP_LEDGER_HMAC_KEY: randomBytes(32).toString("base64url"),
    MCP_ASSERTION_KID: "assert-k1",
    MCP_ASSERTION_PRIVATE_JWK: JSON.stringify(rs.privateKey.export({ format: "jwk" })),
    MCP_SESSION_KEY: randomBytes(32).toString("base64url"),
  };

  // 1. Legacy m3d_ resolve receiving 302 redirect must fail closed with 503 and pass redirect:"manual"
  const hLegacy = createWorkerHandler({
    fetchImpl: async (url, init = {}) => {
      seenRedirects.push({ url, redirect: init.redirect });
      return new Response(null, { status: 302, headers: { Location: "https://evil.example/steal" } });
    },
  });
  const legacyRes = await hLegacy.fetch(
    new Request(RESOURCE, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: "Bearer m3d_" + "a".repeat(32),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_account_entitlements", arguments: {} } }),
    }),
    env,
  );
  assert.equal(legacyRes.status, 503);
  assert.equal(seenRedirects[0].redirect, "manual");

  // 2. OAuth JWKS fetch receiving 302 redirect must fail closed with 503 and pass redirect:"manual"
  const hJwks = createWorkerHandler({
    fetchImpl: async (url, init = {}) => {
      seenRedirects.push({ url, redirect: init.redirect });
      return new Response(null, { status: 302, headers: { Location: "https://evil.example/jwks" } });
    },
  });
  const jwtRes = await hJwks.fetch(
    new Request(RESOURCE, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: "Bearer " + access({}, { kid: "unknown-kid" }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_account_entitlements", arguments: {} } }),
    }),
    env,
  );
  assert.equal(jwtRes.status, 503);
  assert.equal(seenRedirects[1].redirect, "manual");
  assert.ok(seenRedirects[1].url.endsWith("/oauth/jwks"));
});
