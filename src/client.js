import fs from "node:fs";

const DEFAULT_BASE_URL = "https://motion3d.dev";
const MAX_REDIRECTS = 5;

const pkg = JSON.parse(
  fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")
);
export const PKG_VERSION = String(pkg.version || "1.0.0");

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
  constructor({ baseUrl, apiKey, cacheTtlMs = 30000 } = {}) {
    const rawBase =
      baseUrl ||
      process.env.MOTION3D_BASE_URL ||
      process.env.MOTION3D_API_URL ||
      DEFAULT_BASE_URL;
    this.baseUrl = String(rawBase).replace(/\/+$/, "");
    const rawKey = apiKey !== undefined ? apiKey : (process.env.MOTION3D_API_KEY || "");
    this.apiKey = String(rawKey).trim();
    this.cacheTtlMs = Math.max(0, Number(cacheTtlMs) || 0);
    this._cache = new Map();
  }

  get hasApiKey() {
    return Boolean(this.apiKey);
  }

  async _cachedJson(routePath, { fresh = false } = {}) {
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
   * Executes a GET request with manual redirect handling so Authorization is
   * strictly attached ONLY on same-origin Motion3D hops and NEVER leaked across
   * cross-origin redirects or non-origin URLs.
   */
  async _fetchSafe(initialUrl, extraHeaders = {}, actionLabel = "reach Motion3D API") {
    let currentUrl = initialUrl;
    let res = null;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      let parsed;
      try {
        parsed = new URL(currentUrl, this.baseUrl);
      } catch {
        throw new Motion3DApiError(`Invalid URL: ${currentUrl}`, {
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

      try {
        res = await fetch(currentUrl, {
          method: "GET",
          redirect: "manual",
          headers: this.buildHeaders(extraHeaders, { includeAuth: sameOrigin }),
        });
      } catch (err) {
        throw new Motion3DApiError(
          `Failed to ${actionLabel} at ${currentUrl}: ${err.message || err}`,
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

  async requestJson(routePath) {
    const targetUrl = /^https?:\/\//i.test(routePath)
      ? routePath
      : `${this.baseUrl}${routePath.startsWith("/") ? routePath : `/${routePath}`}`;
    const res = await this._fetchSafe(targetUrl, {}, "reach Motion3D API");

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data.error_en || data.error || `Motion3D API returned HTTP ${res.status}`;
      throw new Motion3DApiError(msg, {
        status: res.status,
        code: data.code || data.reason || `HTTP_${res.status}`,
        payload: data,
      });
    }
    return data;
  }

  /**
   * Downloads a ZIP archive while strictly preventing Authorization header leakage:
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
      let errMsg = `Failed to download package (HTTP ${status})`;
      let payload = null;
      try {
        payload = await res.json();
        errMsg = payload.error_en || payload.error || errMsg;
      } catch {}
      throw new Motion3DApiError(errMsg, {
        status,
        code: payload?.code || `HTTP_${status}`,
        payload,
      });
    }
    const arrBuf = await res.arrayBuffer();
    return Buffer.from(arrBuf);
  }

  /** Fetches live catalog (with short in-memory TTL cache so multi-step agent turns stay fast & fresh). */
  async getCatalog(opts = {}) {
    return this._cachedJson("/api/catalog", opts);
  }

  async getSkillsCatalog(opts = {}) {
    return this._cachedJson("/api/skills", opts);
  }

  async getWorkDetail(slug) {
    return this.requestJson(`/api/works/${encodeURIComponent(slug)}`);
  }

  async getSkillDetail(slug) {
    return this.requestJson(`/api/skills/${encodeURIComponent(slug)}`);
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
}
