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
  constructor({ baseUrl, apiKey } = {}) {
    const rawBase = baseUrl || process.env.MOTION3D_BASE_URL || DEFAULT_BASE_URL;
    this.baseUrl = String(rawBase).replace(/\/+$/, "");
    const rawKey = apiKey !== undefined ? apiKey : (process.env.MOTION3D_API_KEY || "");
    this.apiKey = String(rawKey).trim();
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

  async requestJson(routePath) {
    const targetUrl = `${this.baseUrl}${routePath.startsWith("/") ? routePath : `/${routePath}`}`;
    let res;
    try {
      res = await fetch(targetUrl, {
        method: "GET",
        headers: this.buildHeaders({}, { includeAuth: isSameOrigin(this.baseUrl, targetUrl) }),
      });
    } catch (err) {
      throw new Motion3DApiError(
        `Failed to reach Motion3D API at ${this.baseUrl}: ${err.message || err}`,
        { status: 0, code: "NETWORK_ERROR" }
      );
    }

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
    let currentUrl = /^https?:\/\//i.test(downloadPathOrUrl)
      ? downloadPathOrUrl
      : `${this.baseUrl}${downloadPathOrUrl.startsWith("/") ? downloadPathOrUrl : `/${downloadPathOrUrl}`}`;

    let res = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const sameOrigin = isSameOrigin(this.baseUrl, currentUrl);
      try {
        res = await fetch(currentUrl, {
          method: "GET",
          redirect: "manual",
          headers: this.buildHeaders(
            { Accept: "application/zip, application/octet-stream, */*" },
            { includeAuth: sameOrigin }
          ),
        });
      } catch (err) {
        throw new Motion3DApiError(
          `Failed to download package from ${currentUrl}: ${err.message || err}`,
          { status: 0, code: "NETWORK_ERROR" }
        );
      }

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) break;
        if (hop === MAX_REDIRECTS) {
          throw new Motion3DApiError("Too many redirects while downloading package", {
            status: res.status,
            code: "TOO_MANY_REDIRECTS",
          });
        }
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }
      break;
    }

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

  /** Always fetches live catalog so newly published works & skills appear immediately without updating MCP. */
  async getCatalog() {
    return this.requestJson("/api/catalog");
  }

  async getSkillsCatalog() {
    return this.requestJson("/api/skills");
  }

  async getWorkDetail(slug) {
    return this.requestJson(`/api/works/${encodeURIComponent(slug)}`);
  }

  async getSkillDetail(slug) {
    return this.requestJson(`/api/skills/${encodeURIComponent(slug)}`);
  }

  async prepareInstall(type, slug) {
    const kindPath = type === "skill" ? "skill" : "work";
    return this.requestJson(`/api/download/${kindPath}/${encodeURIComponent(slug)}?format=json`);
  }
}
