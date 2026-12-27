import { SITE, RESOURCE, SCOPES, supportsApps, capabilityObject } from "../../src/conversion-ux.js";

export const METADATA_URL = new URL("/.well-known/oauth-protected-resource/mcp", RESOURCE).href;
export const metadata = {
  resource: RESOURCE,
  authorization_servers: [SITE],
  scopes_supported: SCOPES,
  bearer_methods_supported: ["header"],
};
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const rsa = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const subject = /^usr_[a-f0-9]{32}$/;
const accessTokenKid = /^[A-Za-z0-9_-]{1,64}$/;
const serviceKid = /^[A-Za-z0-9_-]{1,48}$/;
const unavailable = () => new AuthFailure(503);
const invalid = () => new AuthFailure(401, "invalid_token");
export class AuthFailure extends Error {
  constructor(status, error, scope) {
    super(error || "Service unavailable");
    Object.assign(this, { status, error, scope });
  }
}
export function authResponse(e, headers) {
  const h = new Headers(headers);
  h.set("Cache-Control", "no-store");
  if (e.status === 401 || e.status === 403) {
    h.set(
      "WWW-Authenticate",
      `Bearer resource_metadata="${METADATA_URL}"` +
        (e.error ? `, error="${e.error}"` : "") +
        (e.scope ? `, scope="${e.scope}"` : ""),
    );
  }
  return Response.json(
    { error: e.error || (e.status === 401 ? "unauthorized" : "temporarily_unavailable") },
    { status: e.status, headers: h },
  );
}

const hex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
export const b64 = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
function unbase(s) {
  if (typeof s !== "string" || !/^[A-Za-z0-9_-]+$/.test(s)) throw invalid();
  return Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
}
const json64 = (x) => b64(encoder.encode(JSON.stringify(x)));
const digest = async (text) => hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
async function hmac(secret, input) {
  const raw = unbase(secret);
  if (raw.length < 32) throw unavailable();
  const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", key, encoder.encode(input));
}
function validScope(s) {
  return typeof s === "string" && s.length <= 90 && s.split(" ").every((t) => SCOPES.includes(t));
}
export function requireScopes(messages, actor) {
  for (const msg of messages) {
    if (msg?.id === undefined || msg?.method !== "tools/call") continue;
    const name = msg.params?.name;
    const required = name === "get_account_entitlements" ? "mcp:entitlements" : "mcp:read";
    if (!actor && required === "mcp:entitlements") throw new AuthFailure(401, undefined, required);
    if (actor && !actor.scope.split(" ").includes(required))
      throw new AuthFailure(403, "insufficient_scope", required);
  }
}
export function createAuth(fetchImpl, siteOrigin) {
  let cached,
    pending,
    lastRefresh = 0;
  async function keyFor(kid) {
    const now = Date.now();
    if (!cached || now >= cached.expires || (!cached.keys.has(kid) && now - lastRefresh >= 5000)) {
      if (!pending) {
        if (cached && !cached.keys.has(kid)) lastRefresh = now;
        pending = (async () => {
          const res = await fetchImpl(SITE + "/oauth/jwks", {
            redirect: "manual",
            signal: AbortSignal.timeout(4000),
          });
          if (!res.ok || (res.status >= 300 && res.status < 400) || res.type === "opaqueredirect") throw unavailable();
          const { keys } = await res.json();
          const valid = new Map();
          for (const k of keys) {
            if (k.kty !== "RSA" || k.alg !== "RS256" || k.use !== "sig" || typeof k.kid !== "string" || !accessTokenKid.test(k.kid) || k.d)
              continue;
            const key = await crypto.subtle.importKey("jwk", k, rsa, false, ["verify"]);
            if (key.algorithm.modulusLength < 2048 || valid.has(k.kid)) throw unavailable();
            valid.set(k.kid, key);
          }
          cached = { keys: valid, expires: Date.now() + 300000 };
        })().finally(() => {
          pending = null;
        });
      }
      try {
        await pending;
      } catch {
        throw unavailable();
      }
    }
    if (!cached.keys.has(kid)) throw invalid();
    return cached.keys.get(kid);
  }

  return function forEnv(env) {
    function canSign(aud) {
      const base = aud === "site" ? siteOrigin : env.LEDGER_ORIGIN;
      const prefix = aud === "site" ? "MCP_SITE" : "MCP_LEDGER";
      const kid = env[prefix + "_HMAC_KID"],
        secret = env[prefix + "_HMAC_KEY"];
      return Boolean(base && serviceKid.test(kid || "") && secret);
    }
    async function signed(aud, target, init = {}, actor = null) {
      const base = aud === "site" ? siteOrigin : env.LEDGER_ORIGIN;
      const prefix = aud === "site" ? "MCP_SITE" : "MCP_LEDGER";
      const kid = env[prefix + "_HMAC_KID"],
        secret = env[prefix + "_HMAC_KEY"];
      if (!base || !serviceKid.test(kid || "") || !secret) throw unavailable();
      const url = new URL(target, base);
      if (
        url.origin !== base ||
        url.protocol !== "https:" ||
        url.pathname + url.search !== target ||
        /\/\/|%2f|%5c|\\/i.test(url.pathname) ||
        new Set(url.searchParams.keys()).size !== [...url.searchParams.keys()].length
      )
        throw unavailable();
      const method = init.method || "GET",
        body = init.body || "",
        ts = Math.floor(Date.now() / 1000);
      const bodyHash = await digest(body),
        headers = new Headers(init.headers);
      let assertion = "";
      if (actor) {
        if (aud !== "site" || !env.MCP_ASSERTION_PRIVATE_JWK || !serviceKid.test(env.MCP_ASSERTION_KID || ""))
          throw unavailable();
        const key = await crypto.subtle.importKey(
          "jwk",
          JSON.parse(env.MCP_ASSERTION_PRIVATE_JWK),
          rsa,
          false,
          ["sign"],
        );
        if (key.algorithm.modulusLength < 2048) throw unavailable();
        const head = json64({ typ: "m3d-service+jwt", alg: "RS256", kid: env.MCP_ASSERTION_KID });
        const payload = json64({
          iss: new URL(RESOURCE).origin,
          aud: SITE,
          sub: actor.sub,
          client_id: actor.client_id,
          scope: actor.scope,
          iat: ts,
          exp: ts + 60,
          jti: crypto.randomUUID(),
          method,
          target,
          body_sha256: bodyHash,
        });
        assertion =
          head +
          "." +
          payload +
          "." +
          b64(await crypto.subtle.sign(rsa, key, encoder.encode(head + "." + payload)));
        headers.set("X-M3D-MCP-Service-Assertion", assertion);
      }
      const nonce = b64(crypto.getRandomValues(new Uint8Array(16)));
      const input = [
        "M3D-HMAC-V1",
        kid,
        aud,
        method,
        target,
        ts,
        nonce,
        bodyHash,
        await digest(assertion),
        headers.get("Idempotency-Key") || "",
        headers.get("Range") || "",
        headers.get("Content-Type") || "",
      ].join("\n");
      headers.set("X-M3D-Internal-Ts", String(ts));
      headers.set("X-M3D-Internal-Nonce", nonce);
      headers.set("X-M3D-Internal-Sig", "v1." + kid + "." + hex(await hmac(secret, input)));
      const { timeoutMs, ...fetchRest } = init;
      const effectiveTimeoutMs = Number(timeoutMs) > 0 ? Number(timeoutMs) : 8000;
      const res = await fetchImpl(url.href, {
        ...fetchRest,
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(effectiveTimeoutMs),
      });
      if ((res.status >= 300 && res.status < 400) || res.type === "opaqueredirect") throw unavailable();
      return res;
    }
    async function post(aud, path, body, actor) {
      return signed(
        aud,
        path,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
        actor,
      );
    }
    async function authenticate(request) {
      const h = request.headers.get("authorization"),
        legacy = request.headers.get("x-motion3d-api-key");
      if (h === null && legacy === null) return null;
      if ((h !== null && legacy !== null) || (h !== null && !/^Bearer [^\s,]+$/i.test(h))) throw invalid();
      const token = h === null ? legacy : h.slice(7);
      if (!token || token.length > 8192 || (legacy !== null && !token.startsWith("m3d_"))) throw invalid();
      if (token.startsWith("m3d_")) {
        if (!/^m3d_[A-Za-z0-9_-]{32}$/.test(token)) throw invalid();
        const res = await post("site", "/internal/v3/legacy/resolve", { api_key: token });
        if ([401, 403].includes(res.status)) throw invalid();
        if (!res.ok) throw unavailable();
        const { sub, scope } = await res.json();
        if (!subject.test(sub) || !validScope(scope)) throw unavailable();
        return { sub, scope: [...new Set(scope.split(" "))].sort().join(" "), client_id: "legacy-m3d" };
      }
      let header, claims, signature;
      const parts = token.split(".");
      try {
        if (parts.length !== 3) throw invalid();
        header = JSON.parse(decoder.decode(unbase(parts[0])));
        claims = JSON.parse(decoder.decode(unbase(parts[1])));
        signature = unbase(parts[2]);
      } catch {
        throw invalid();
      }
      const now = Math.floor(Date.now() / 1000);
      if (
        !header ||
        !claims ||
        Object.keys(header).some((k) => !["typ", "alg", "kid"].includes(k)) ||
        header.typ !== "at+jwt" ||
        header.alg !== "RS256" ||
        typeof header.kid !== "string" || !accessTokenKid.test(header.kid) ||
        claims.iss !== SITE ||
        claims.aud !== RESOURCE ||
        !subject.test(claims.sub) ||
        !validScope(claims.scope) ||
        typeof claims.client_id !== "string" ||
        !claims.client_id.length ||
        claims.client_id.length > 2048 ||
        !uuid.test(claims.sid) ||
        !uuid.test(claims.jti) ||
        !Number.isSafeInteger(claims.exp) ||
        !Number.isSafeInteger(claims.iat) ||
        claims.exp - claims.iat !== 600 ||
        claims.iat > now + 30 ||
        claims.exp <= now ||
        (claims.nbf !== undefined && (!Number.isSafeInteger(claims.nbf) || claims.nbf > now))
      )
        throw invalid();
      const key = await keyFor(header.kid);
      if (!(await crypto.subtle.verify(rsa, key, signature, encoder.encode(parts[0] + "." + parts[1]))))
        throw invalid();
      const { sid: family_id, jti, client_id, sub, scope } = claims;
      const status = await post("ledger", "/internal/v3/oauth/tokens/status", {
        family_id,
        jti,
        client_id,
        sub,
      });
      if (!status.ok) throw unavailable();
      const active = (await status.json()).active;
      if (active === false) throw invalid();
      if (active !== true) throw unavailable();
      return { sub, client_id, scope: [...new Set(scope.split(" "))].sort().join(" ") };
    }
    return { authenticate, signed, post, canSign };
  };
}

export function transportSessions() {
  let localKey;
  const sessionKey = (env) =>
    env.MCP_SESSION_KEY || (localKey ??= b64(crypto.getRandomValues(new Uint8Array(32))));
  return {
    async issue(env, capabilities, protocol) {
      const data = json64({
        id: crypto.randomUUID(),
        exp: Date.now() + 3600000,
        protocol,
        apps: supportsApps(capabilities),
        url: capabilityObject(capabilities?.elicitation?.url),
      });
      return data + "." + b64(await hmac(sessionKey(env), data));
    },
    async read(env, id) {
      if (!id || id.length > 1500) return {};
      const [data, mac, ...other] = id.split(".");
      if (other.length || !data || !mac || b64(await hmac(sessionKey(env), data)) !== mac) return {};
      try {
        const s = JSON.parse(decoder.decode(unbase(data)));
        return s.exp > Date.now() ? s : {};
      } catch {
        return {};
      }
    },
  };
}
