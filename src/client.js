import { checkOAuth, currentOAuth, getConfigFilePath, readConfig } from "./oauth-cli.js";
import { readZipResponse, zipErrorPayload } from "./zip-download.js";
import { validJourney, RESOURCE } from "./conversion-ux.js";
export {getConfigFilePath};
import fs from "node:fs";

const DEFAULT_BASE_URL = "https://motion3d.dev";
const remoteTools = new Set(["search_motion3d_works", "search_motion3d_skills", "get_account_entitlements",
  "get_motion3d_asset_detail", "list_asset_files", "read_asset_file", "get_motion3d_install_package", "list_motion3d_tools", "extract_brand_dna"]);
const MAX_REDIRECTS = 5;

const pkg = JSON.parse(
  fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")
);
export const PKG_VERSION = String(pkg.version || "2.5.0");

export function maskToken(rawToken) {
  const tok = String(rawToken || "").trim();
  if (!tok) return null;
  if (tok.length < 16) return "****";
  return `${tok.slice(0, 6)}...${tok.slice(-4)}`;
}

export function readStoredAuthConfig() {
  return readConfig();
}

const UNEXPANDED_USER_CONFIG_RE = /^\$\{user_config\.[^}]+\}$/;

export function sanitizeApiKey(raw) {
  const k = String(raw ?? "").trim();
  if (!k || UNEXPANDED_USER_CONFIG_RE.test(k)) return "";
  return k;
}

export function resolveConfiguredApiKey(explicitKey, config) {
  if (explicitKey !== undefined) {
    const k = sanitizeApiKey(explicitKey);
    return { apiKey: k, source: k ? "explicit" : "none" };
  }
  const envKey = sanitizeApiKey(process.env.MOTION3D_API_KEY);
  if (envKey) {
    return { apiKey: envKey, source: "env:MOTION3D_API_KEY" };
  }
  const stored = config === undefined ? readStoredAuthConfig() : config;
  if (stored?.auth_mode === "oauth") return {apiKey:"", source:"oauth"};
  const cfgKey = sanitizeApiKey(stored?.apiKey);
  if (cfgKey) {
    return { apiKey: cfgKey, source: `config:${getConfigFilePath()}` };
  }
  return { apiKey: "", source: "none" };
}

export function isSameOrigin(baseUrl, targetUrl) {
  try {
    const a = new URL(baseUrl);
    const b = new URL(targetUrl, a);
    return a.origin === b.origin;
  } catch {
    return false;
  }
}

export class Motion3DApiError extends Error {
  constructor(message, { status = 500, code = "API_ERROR", payload = null } = {}) {
    super(message);
    this.name = "Motion3DApiError";
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

export class Motion3DClient {
  constructor({ baseUrl, apiKey, cacheTtlMs = 30000, fetchImpl = globalThis.fetch } = {}) {
    const stored = baseUrl && apiKey !== undefined ? null : readStoredAuthConfig();
    const rawBase =
      baseUrl ||
      process.env.MOTION3D_BASE_URL ||
      process.env.MOTION3D_API_URL ||
      stored?.baseUrl ||
      DEFAULT_BASE_URL;
    this.baseUrl = String(rawBase).replace(/\/+$/, "");

    this.explicitBaseUrl=baseUrl;
    this.explicitKey=apiKey;
    this.fetchImpl=fetchImpl;
    this._stamp=null;
    this.stored=stored;
    const resolved = resolveConfiguredApiKey(apiKey,stored);
    this.apiKey = resolved.apiKey;
    this.authSource = resolved.source;
    this.cacheTtlMs = Math.max(0, Number(cacheTtlMs) || 0);
    this._cache = new Map();
  }

  syncCredentials() {
    if (this.explicitKey !== undefined) return;
    const file=getConfigFilePath();
    const stat=fs.statSync(file,{bigint:true,throwIfNoEntry:false});
    const stamp=file+":"+(stat ? stat.ino+":"+stat.mtimeNs+":"+stat.size : "missing");
    if (this._stamp!==stamp) {
      this.stored=readConfig(file);
      this._stamp=stamp;
      this.baseUrl=String(this.explicitBaseUrl || process.env.MOTION3D_BASE_URL || process.env.MOTION3D_API_URL ||
        this.stored?.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
      this._cache.clear();
    }
    const resolved=resolveConfiguredApiKey(undefined,this.stored);
    if (resolved.apiKey!==this.apiKey || resolved.source!==this.authSource) this._cache.clear();
    this.apiKey=resolved.apiKey;this.authSource=resolved.source;
  }

  get hasApiKey() {
    this.syncCredentials();
    return Boolean(this.apiKey) || this.authSource==="oauth";
  }

  get maskedApiKey() {
    return maskToken(this.apiKey);
  }

  async _cachedJson(routePath, { fresh = false } = {}) {
    this.syncCredentials();
    if (this.hasApiKey) return this.requestJson(routePath);
    const now = Date.now();
    if (!fresh && this.cacheTtlMs > 0 && this._cache.has(routePath)) {
      const entry = this._cache.get(routePath);
      if (now - entry.ts < this.cacheTtlMs) return entry.data;
    }
    const data = await this.requestJson(routePath);
    if (this.cacheTtlMs > 0) {
      this._cache.set(routePath, { ts: now, data });
    }
    return data;
  }

  buildHeaders(extra = {}, { includeAuth = true } = {}) {
    const headers = {
      "User-Agent": `motion3d-mcp/${PKG_VERSION} (+https://motion3d.dev)`,
      "X-Motion3D-Client": "mcp",
      Accept: "application/json",
      ...extra,
    };
    if (includeAuth && this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    return headers;
  }

  /**
   * Executes a request with manual redirect handling so Authorization is
   * strictly attached ONLY on same-origin Motion3D hops and NEVER leaked across
   * cross-origin redirects or non-origin URLs.
   */
  async _fetchSafe(initialUrl, extraHeaders = {}, actionLabel = "reach Motion3D API", { method = "GET", body, timeoutMs = 12000 } = {}) {
    this.syncCredentials();
    let currentUrl = initialUrl;
    let res = null;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      let parsed;
      try {
        parsed = new URL(currentUrl, this.baseUrl);
      } catch {
        throw new Motion3DApiError("Invalid upstream URL", {
          status: 0,
          code: "INVALID_URL",
        });
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Motion3DApiError(`Blocked unsupported URL protocol: ${parsed.protocol}`, {
          status: 0,
          code: "UNSAFE_PROTOCOL",
        });
      }
      currentUrl = parsed.toString();
      const sameOrigin = isSameOrigin(this.baseUrl, currentUrl);

      if (!sameOrigin || parsed.username || parsed.password) throw new Motion3DApiError("Untrusted upstream destination",{status:0,code:"UNSAFE_URL"});
      try {
        const init = {
          method: hop === 0 ? method : "GET",
          redirect: "manual",
          headers: this.buildHeaders(extraHeaders, { includeAuth: sameOrigin && hop === 0 }),
        };
        if (hop === 0 && body !== undefined) {
          init.body = body;
        }
        res = await this.fetchImpl(currentUrl, {...init,signal:AbortSignal.timeout(timeoutMs)});
      } catch (err) {
        throw new Motion3DApiError(
          `Failed to ${actionLabel}`,
          { status: 0, code: "NETWORK_ERROR" }
        );
      }

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) break;
        if (hop === MAX_REDIRECTS) {
          throw new Motion3DApiError("Too many redirects", {
            status: res.status,
            code: "TOO_MANY_REDIRECTS",
          });
        }
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }
      break;
    }

    return res;
  }

  async requestJson(routePath, { method = "GET", body, timeoutMs = 12000 } = {}) {
    const targetUrl = /^https?:\/\//i.test(routePath)
      ? routePath
      : `${this.baseUrl}${routePath.startsWith("/") ? routePath : `/${routePath}`}`;
    const extraHeaders = body !== undefined ? { "Content-Type": "application/json" } : {};
    const res = await this._fetchSafe(targetUrl, extraHeaders, "reach Motion3D API", {
      method,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      timeoutMs,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = `Motion3D API returned HTTP ${res.status}`;
      throw new Motion3DApiError(msg, {
        status: res.status,
        code: data.error?.code || data.code || data.reason || `HTTP_${res.status}`,
        payload: data,
      });
    }
    return data;
  }

  /**
   * Downloads a binary buffer (e.g. ZIP) while strictly preventing Authorization leakage:
   * - Sends Bearer token only to same-origin Motion3D URLs
   * - Follows up to 5 redirects manually, stripping Authorization on any cross-origin hop
   */
  async downloadBuffer(downloadPathOrUrl) {
    const initialUrl = /^https?:\/\//i.test(downloadPathOrUrl)
      ? downloadPathOrUrl
      : `${this.baseUrl}${downloadPathOrUrl.startsWith("/") ? downloadPathOrUrl : `/${downloadPathOrUrl}`}`;

    const res = await this._fetchSafe(
      initialUrl,
      { Accept: "application/zip, application/octet-stream, */*" },
      "download package"
    );

    if (!res || !res.ok) {
      const status = res?.status || 500;
      const errMsg = `Failed to download package (HTTP ${status})`;
      const payload = await zipErrorPayload(res);
      throw new Motion3DApiError(errMsg, {
        status,
        code: payload?.code || `HTTP_${status}`,
        payload,
      });
    }
    const bytes = await readZipResponse(res);
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  async downloadUint8Array(downloadPathOrUrl) {
    const buf = await this.downloadBuffer(downloadPathOrUrl);
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  /** Fetches live catalog (with short in-memory TTL cache so multi-step agent turns stay fast & fresh). */
  async getCatalog(opts = {}) {
    return this._cachedJson("/api/catalog", opts);
  }

  async getSkillsCatalog(opts = {}) {
    return this._cachedJson("/api/skills", opts);
  }

  async getAgentSkills(opts = {}) {
    return this._cachedJson("/agent-skills-public.json", opts);
  }

  async getWorkDetail(slug) {
    return this.requestJson(`/api/works/${encodeURIComponent(slug)}`);
  }

  async getSkillDetail(slug) {
    return this.requestJson(`/api/skills/${encodeURIComponent(slug)}`);
  }

  async unlockAsset(type, slug) {
    const seg = type === "skill" ? "skills" : "works";
    return this.requestJson(`/api/${seg}/${encodeURIComponent(slug)}/unlock`, { method: "POST" });
  }

  get canInspectAccount() { return this.hasApiKey; }

  async forCall() {
    this.syncCredentials();
    if (this.authSource === "oauth") {
      const oauth=await currentOAuth(getConfigFilePath(),this.fetchImpl);
      if (!oauth) { this.syncCredentials(); return this.forCall(); }
      const scoped=new Motion3DClient({baseUrl:this.baseUrl,apiKey:"",fetchImpl:this.fetchImpl});
      scoped.oauth=checkOAuth(oauth);
      return scoped;
    }
    // Pin this invocation to one principal even if login/logout races a file read.
    const scoped=new Motion3DClient({baseUrl:this.baseUrl,apiKey:this.apiKey,cacheTtlMs:this.cacheTtlMs,fetchImpl:this.fetchImpl});
    if (!this.apiKey) scoped._cache=this._cache;
    return scoped;
  }

  /**
   * Calls the Remote resource server on behalf of this local Stdio process, including anonymous calls.
   * The `X-Motion3D-Transport: stdio` header and `dev.motion3d/stdio` _meta together mark the official CLI,
   * so receipts report `client_type: "stdio"` instead of folding anonymous Stdio into `unknown`.
   */
  async remoteTool(name,args) {
    if (!remoteTools.has(name)) throw Error("This tool runs locally");
    const meta = {"dev.motion3d/stdio": true};
    if (validJourney(this.journeyId)) meta["dev.motion3d/journey-id"] = this.journeyId;
    const key=this.oauth?.access_token || this.apiKey;
    let res;
    const remoteTimeoutMs = name === "extract_brand_dna" ? 30000 : 10000;
    try {res=await this.fetchImpl(RESOURCE,{method:"POST",redirect:"error",signal:AbortSignal.timeout(remoteTimeoutMs),
      headers:{"Content-Type":"application/json",Accept:"application/json, text/event-stream",
        "Accept-Language":this.lang === "zh" ? "zh" : "en",
        "X-Motion3D-Transport":"stdio",
        ...(key?{Authorization:"Bearer "+key}:{})},
      body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args,_meta:meta}})});}
    catch {throw new Motion3DApiError("Motion3D resource server unavailable",{code:"NETWORK_ERROR",status:0});}
    if (!res.ok) throw new Motion3DApiError("Motion3D resource server returned HTTP "+res.status,{status:res.status,
      code:res.status===401?"INVALID_API_KEY":res.status===403?"INSUFFICIENT_SCOPE":"UPSTREAM_ERROR"});
    const rpc=await res.json();
    if (!rpc.result?.content) throw Error("Invalid resource server response");
    return rpc.result;
  }

  async getAccount(type,slug) {
    return this.requestJson("/api/v2/me/entitlements"+(type?"?"+new URLSearchParams({type,slug}):""));
  }
  async getPublicAsset(type,slug) {
    return this.requestJson(`/api/v2/assets/${type}/${encodeURIComponent(slug)}/public`);
  }
  async getFeed(params={}) {
    return this.requestJson("/api/v2/releases/whats-new"+(Object.keys(params).length?"?"+new URLSearchParams(params):""));
  }

  async getMe() {
    return this.requestJson("/api/auth/me");
  }

  async getShadcnRegistry(opts = {}) {
    return this._cachedJson("/r/registry.json", opts);
  }

  async getShadcnBlock(name) {
    return this.requestJson(`/r/${encodeURIComponent(name)}.json`);
  }

  async prepareInstall(type, slug) {
    const kindPath = type === "skill" ? "skill" : "work";
    return this.requestJson(`/api/download/${kindPath}/${encodeURIComponent(slug)}?format=json`);
  }

  async extractBrandDna({ url, visual_dna = true, refresh = false } = {}) {
    return this.requestJson("/api/v2/studio/brand-extract", {
      method: "POST",
      timeoutMs: 30000,
      body: {
        url,
        visual_dna: Boolean(visual_dna),
        ...(refresh ? { refresh: true } : {}),
      },
    });
  }
}
