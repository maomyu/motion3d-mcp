// Preloaded only in the stdio wire test. Production code never reads a test endpoint or principal.
import fs from "node:fs";
import { RESOURCE } from "../src/conversion-ux.js";
globalThis.fetch = async (url, init = {}) => {
  const log = process.env.MOTION3D_CONFIG_PATH + ".requests";
  const key = new Headers(init.headers).get("authorization");
  fs.appendFileSync(log, JSON.stringify({url, body:init.body, transport:new Headers(init.headers).get("x-motion3d-transport"), auth:Boolean(key)}) + "\n");
  const asset = {type:"work",slug:"chronos-atelier-film",tier:"featured",title:{en:"Example",zh:"示例"}};
  if (url === RESOURCE) {
    const p = JSON.parse(init.body).params;
    if (p.name === "list_asset_files" && !key) return Response.json({
      result: { content:[{type:"text",text:"locked"}], structuredContent:{ state:"locked_preview", source_bytes:0 } },
    });
    if (p.name === "list_motion3d_tools" && p.arguments.connect_code && !key)
      return Response.json({
        result: { content: [{ type: "text", text: "paired" }], structuredContent: { from_actual_rs: true } },
      });
    if (p.name === "read_asset_file") return Response.json({
      result: { content:[{type:"text",text:"paid content"}], structuredContent:{ authorized:true, slug:asset.slug, type:asset.type } },
    });
    const o = JSON.parse(fs.readFileSync(process.env.MOTION3D_CONFIG_PATH)).oauth;
    if (key !== "Bearer " + o.access_token) throw Error("Credential mismatch");
    return Response.json({
      result: { content: [{ type: "text", text: "account" }], structuredContent: { plan: "pro_monthly" } },
    });
  }
  if (new URL(url).pathname === "/api/catalog") return Response.json({ items: [asset], skills: [] });
  if (new URL(url).pathname.endsWith("/public")) return Response.json({...asset,code_files:[{content:"PAID_CONTENT"}],download_url:"/private-download"});
  if (new URL(url).pathname === "/api/v2/releases/whats-new")
    return Response.json({ items: [], next_cursor: null });
  if (new URL(url).pathname !== "/api/v2/me/entitlements") throw Error("Unexpected request");
  if (!key) return Response.json({}, { status: 401 });
  const plan =
    key === "Bearer m3d_second"
      ? "pro_yearly"
      : fs.existsSync(process.env.MOTION3D_CONFIG_PATH + ".paid")
        ? "lifetime"
        : "free";
  return Response.json({
    policy_version: 3,
    plan,
    trial: { remaining: 1, resets_at: 1 },
    owns_works: [],
    asset: null,
    membership_ends_at: null,
  });
};
