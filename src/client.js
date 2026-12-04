const DEFAULT_BASE_URL = "https://motion3d.dev";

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

  buildHeaders(extra = {}) {
    const headers = {
      "User-Agent": "motion3d-mcp/1.0.0 (+https://motion3d.dev)",
      "X-Motion3D-Client": "mcp",
      Accept: "application/json",
      ...extra,
    };
    if (this.apiKey) {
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
        headers: this.buildHeaders(),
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

  async downloadBuffer(downloadPathOrUrl) {
    const targetUrl = /^https?:\/\//i.test(downloadPathOrUrl)
      ? downloadPathOrUrl
      : `${this.baseUrl}${downloadPathOrUrl.startsWith("/") ? downloadPathOrUrl : `/${downloadPathOrUrl}`}`;
    const res = await fetch(targetUrl, {
      method: "GET",
      redirect: "follow",
      headers: this.buildHeaders({ Accept: "application/zip, application/octet-stream, */*" }),
    });
    if (!res.ok) {
      let errMsg = `Failed to download package (HTTP ${res.status})`;
      let payload = null;
      try {
        payload = await res.json();
        errMsg = payload.error_en || payload.error || errMsg;
      } catch {}
      throw new Motion3DApiError(errMsg, {
        status: res.status,
        code: payload?.code || `HTTP_${res.status}`,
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
