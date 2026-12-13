import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { RESOURCE, SITE } from "./conversion-ux.js";

export const CLIENT = "motion3d-cli";
const SCOPE = "mcp:entitlements mcp:read";
export const getConfigFilePath = () =>
  path.resolve(process.env.MOTION3D_CONFIG_PATH || path.join(os.homedir(), ".motion3d", "config.json"));
export function readConfig(file = getConfigFilePath()) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw Error("Cannot read Motion3D credentials");
  }
}
function privateDir(file) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { mode: 0o700, recursive: true });
  // Do not chmod shared system or home directories when the user selects a custom file.
  if (![os.tmpdir(), os.homedir(), path.parse(dir).root].includes(dir)) fs.chmodSync(dir, 0o700);
}
export function atomicConfig(record, file = getConfigFilePath()) {
  privateDir(file);
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    const fd = fs.openSync(tmp, "wx", 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(record, null, 2) + "\n");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// Lamport bakery tickets. Each writer owns a unique filename, including after a process restart.
// The zero ticket is visible throughout number selection, and crashed owners cannot hold the queue.
export async function withConfigLock(file, fn) {
  privateDir(file);
  const dir = file + ".writers";
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const owner = process.pid + "-" + randomUUID();
  let mine = path.join(dir, "0." + owner);
  fs.writeFileSync(mine, "", { flag: "wx", mode: 0o600 });
  function tickets() {
    const rows = [];
    for (const name of fs.readdirSync(dir)) {
      const m = /^(\d+)\.(\d+)-([a-f0-9-]+)$/.exec(name);
      if (!m) continue;
      try {
        process.kill(Number(m[2]), 0);
      } catch (e) {
        if (e.code === "ESRCH") {
          fs.rmSync(path.join(dir, name), { force: true });
          continue;
        }
      }
      rows.push({ number: Number(m[1]), owner: name.slice(name.indexOf(".") + 1) });
    }
    return rows;
  }
  try {
    const number = Math.max(0, ...tickets().map((t) => t.number)) + 1;
    const next = path.join(dir, number + "." + owner);
    fs.renameSync(mine, next);
    mine = next;
    const deadline = Date.now() + 25000;
    while (
      tickets().some(
        (t) => t.owner !== owner && (t.number < number || (t.number === number && t.owner < owner)),
      )
    ) {
      if (Date.now() >= deadline) throw Error("Credential writer is busy");
      await sleep(25);
    }
    return await fn();
  } finally {
    fs.rmSync(mine, { force: true });
  }
}

export function withoutCredentials(record) {
  const clean = { ...(record || {}) };
  for (const k of [
    "apiKey",
    "oauth",
    "auth_mode",
    "schemaVersion",
    "verified",
    "plan",
    "emailMasked",
    "activatedAt",
  ])
    delete clean[k];
  return clean;
}

async function form(endpoint, fields, fetchImpl = fetch) {
  let response;
  try {
    response = await fetchImpl(SITE + endpoint, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields),
    });
  } catch {
    throw Error("Authorization service unavailable");
  }
  if (endpoint === "/oauth/revoke") {
    // Only an HTTP 200 JSON receipt can say anything about the server-side family; 204/5xx stay unknown.
    if (response.status !== 200) throw Error("Revocation unconfirmed");
    return response.json().catch(() => null);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = [
      "authorization_pending",
      "slow_down",
      "access_denied",
      "expired_token",
      "invalid_grant",
    ].includes(data.error)
      ? data.error
      : "oauth_request_failed";
    throw Object.assign(Error(code), { code });
  }
  return data;
}
function credential(tokens) {
  if (
    tokens.token_type !== "Bearer" ||
    typeof tokens.access_token !== "string" ||
    !tokens.access_token ||
    typeof tokens.refresh_token !== "string" ||
    !tokens.refresh_token ||
    !Number.isSafeInteger(tokens.expires_in) ||
    tokens.expires_in <= 0 ||
    typeof tokens.scope !== "string"
  )
    throw Error("Invalid authorization response");
  return {
    issuer: SITE,
    resource: RESOURCE,
    client_id: CLIENT,
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + tokens.expires_in,
    scope: tokens.scope,
  };
}
export function checkOAuth(o) {
  if (
    o?.issuer !== SITE ||
    o.resource !== RESOURCE ||
    o.client_id !== CLIENT ||
    !o.access_token ||
    !o.refresh_token ||
    !Number.isSafeInteger(o.expires_at) ||
    o.refresh_pending
  )
    throw Error("Run npx motion3d-mcp login to reconnect");
  return o;
}
const refreshes = new Map();
export async function currentOAuth(file = getConfigFilePath(), fetchImpl = fetch) {
  const current = readConfig(file);
  if (current?.auth_mode !== "oauth") return null;
  if (!current.oauth?.refresh_pending && checkOAuth(current.oauth).expires_at > Date.now() / 1000 + 60)
    return current.oauth;
  if (!refreshes.has(file))
    refreshes.set(
      file,
      withConfigLock(file, async () => {
        const record = readConfig(file);
        if (record?.auth_mode !== "oauth") return null;
        const o = checkOAuth(record.oauth);
        if (o.expires_at > Date.now() / 1000 + 60) return o;
        // Persist the uncertain state before sending. A crashed/aborted exchange must never replay a rotating token.
        atomicConfig({ ...record, oauth: { ...o, refresh_pending: true } }, file);
        const next = credential(
          await form(
            "/oauth/token",
            {
              grant_type: "refresh_token",
              client_id: CLIENT,
              resource: RESOURCE,
              refresh_token: o.refresh_token,
            },
            fetchImpl,
          ),
        );
        atomicConfig({ ...record, oauth: next }, file);
        return next;
      }).finally(() => refreshes.delete(file)),
    );
  return refreshes.get(file);
}

function openBrowser(url) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "rundll32" : "xdg-open";
  const args = process.platform === "win32" ? ["url.dll,FileProtocolHandler", url] : [url];
  const child = spawn(cmd, args, { stdio: "ignore", detached: true, shell: false });
  child.on("error", () => {});
  child.unref();
}

async function browserGrant({ present, fetchImpl, timeoutMs }) {
  const state = randomBytes(32).toString("base64url"),
    verifier = randomBytes(48).toString("base64url");
  let redirect, resolveCode, rejectCode;
  const code = new Promise((r, j) => {
    resolveCode = r;
    rejectCode = j;
  });
  const listener = http.createServer((req, res) => {
    let url;
    try {
      if (!req.url?.startsWith("/oauth/callback?")) throw Error();
      url = new URL(req.url, "http://127.0.0.1");
    } catch {
      res.writeHead(400);
      res.end("Invalid callback");
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (
      req.method !== "GET" ||
      req.headers.host !== new URL(redirect).host ||
      url.pathname !== "/oauth/callback" ||
      ["state", "iss"].some((k) => url.searchParams.getAll(k).length !== 1) ||
      url.searchParams.get("iss") !== SITE ||
      url.searchParams.get("state") !== state
    ) {
      res.writeHead(400);
      res.end("Invalid callback");
      return;
    }
    if (url.searchParams.has("error")) {
      res.end("Authorization cancelled");
      rejectCode(Error("Authorization cancelled"));
      return;
    }
    if (url.searchParams.getAll("code").length !== 1 || !url.searchParams.get("code")) {
      res.writeHead(400);
      res.end("Missing code");
      return;
    }
    res.end("Motion3D authorization received. Return to your terminal.");
    resolveCode(url.searchParams.get("code"));
  });
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  redirect = "http://127.0.0.1:" + listener.address().port + "/oauth/callback";
  const timer = setTimeout(() => rejectCode(Error("Browser login expired")), timeoutMs);
  try {
    const u = new URL("/oauth/authorize", SITE);
    u.search = new URLSearchParams({
      response_type: "code",
      client_id: CLIENT,
      redirect_uri: redirect,
      scope: SCOPE,
      state,
      resource: RESOURCE,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    });
    present(u.href);
    return await form(
      "/oauth/token",
      {
        grant_type: "authorization_code",
        client_id: CLIENT,
        code: await code,
        redirect_uri: redirect,
        code_verifier: verifier,
        resource: RESOURCE,
      },
      fetchImpl,
    );
  } finally {
    clearTimeout(timer);
    listener.close();
    listener.closeAllConnections?.();
  }
}

async function deviceGrant({ present, fetchImpl, delay, clock }) {
  const d = await form(
    "/oauth/device_authorization",
    { client_id: CLIENT, resource: RESOURCE, scope: SCOPE },
    fetchImpl,
  );
  const intervalSeconds = d.interval === undefined ? 5 : d.interval;
  const u = new URL(d.verification_uri_complete || d.verification_uri);
  if (
    u.origin !== SITE ||
    u.pathname !== "/device" ||
    u.username ||
    u.password ||
    !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(d.user_code) ||
    !d.device_code ||
    !Number.isSafeInteger(intervalSeconds) ||
    intervalSeconds < 1 ||
    !(d.expires_in > 0)
  )
    throw Error("Invalid device authorization response");
  present(u.href, d.user_code);
  let interval = intervalSeconds * 1000;
  const end = clock() + Math.min(d.expires_in, 600) * 1000;
  while (clock() + interval < end) {
    await delay(interval);
    try {
      return await form(
        "/oauth/token",
        {
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          client_id: CLIENT,
          device_code: d.device_code,
          resource: RESOURCE,
        },
        fetchImpl,
      );
    } catch (e) {
      if (e.code === "slow_down") interval += 5000;
      else if (e.code !== "authorization_pending") throw e;
    }
  }
  throw Error("Device login expired");
}

export async function runLoginCommand(
  argv = [],
  {
    fetchImpl = fetch,
    open = openBrowser,
    display,
    delay = sleep,
    clock = Date.now,
    timeoutMs = 300000,
  } = {},
) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("npx motion3d-mcp login [--device] [--no-open] [--json]");
    return 0;
  }
  const json = argv.includes("--json");
  const present = (url, user_code) => {
    if (display) display(url, user_code);
    else
      console.error(
        json
          ? JSON.stringify({ verification_url: url, ...(user_code ? { user_code } : {}) })
          : (user_code ? user_code + " · " : "") + url,
      );
    if (!argv.includes("--no-open")) open(url);
  };
  try {
    const tokens = argv.includes("--device")
      ? await deviceGrant({ present, fetchImpl, delay, clock })
      : await browserGrant({ present, fetchImpl, timeoutMs });
    const oauth = credential(tokens),
      file = getConfigFilePath();
    await withConfigLock(file, () =>
      atomicConfig(
        { ...withoutCredentials(readConfig(file)), schemaVersion: 2, auth_mode: "oauth", oauth },
        file,
      ),
    );
    console.log(
      json ? JSON.stringify({ ok: true, auth_mode: "oauth", scope: oauth.scope }) : "Signed in to Motion3D.",
    );
    return 0;
  } catch (e) {
    console.error(json ? JSON.stringify({ ok: false, error: e.message }) : e.message);
    return 1;
  }
}

/**
 * Classify an /oauth/revoke receipt. RFC 7009 answers 200 for unknown tokens too, so HTTP 200 alone
 * never proves a family was revoked. The Motion3D AS reports `revoked` (and `family_revoked`) from the
 * Ledger lookup, which locates the family through current and historical token hashes.
 * @returns {"revoked"|"not_found"|"unknown"}
 */
export function revocationStatus(receipt) {
  if (!receipt || typeof receipt !== "object") return "unknown";
  if (receipt.ok === false) return "unknown";
  if (receipt.family_revoked === true) return "revoked";
  if (receipt.family_revoked === false) return receipt.revoked === false ? "not_found" : "unknown";
  // Older refresh-only endpoints reported just the Ledger lookup result.
  if (receipt.revoked === true) return "revoked";
  if (receipt.revoked === false) return "not_found";
  return "unknown";
}

/** @returns {Promise<null|"revoked"|"not_found"|"unknown">} null when no OAuth session was stored. */
export async function clearCredentials(file = getConfigFilePath(), fetchImpl = fetch) {
  return withConfigLock(file, async () => {
    const record = readConfig(file);
    let revoked = null;
    if (record?.auth_mode === "oauth") {
      const o = record.oauth;
      revoked = "unknown";
      // A pending rotation blocks reuse at /token, but its last known token still identifies the family at /revoke.
      if (o?.issuer === SITE && o.resource === RESOURCE && o.client_id === CLIENT && o.refresh_token) {
        try {
          revoked = revocationStatus(
            await form(
              "/oauth/revoke",
              { client_id: CLIENT, token: o.refresh_token, token_type_hint: "refresh_token" },
              fetchImpl,
            ),
          );
        } catch {
          revoked = "unknown";
        }
      }
    }
    const clean = withoutCredentials(record);
    if (Object.keys(clean).length) atomicConfig(clean, file);
    else fs.rmSync(file, { force: true });
    return revoked;
  });
}
