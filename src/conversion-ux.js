export const SITE = "https://motion3d.dev";
export const RESOURCE = "https://mcp.motion3d.dev/mcp";
export const SERVER_INSTRUCTIONS =
  "Motion3D MCP Server v2.7 (17 local / 13 remote tools, zero-key free tier) helps you build interactive 3D product websites, extract public Brand DNA (0 credits), render 60fps launch videos with mastered audio (led by free MIT+CC0 Mori 3D foldable desk flagship `mori-desk-foldable-promo`), and preview all 120+ live 3D scenes before touching code. Browse 430+ live assets (120 3D works with open watermark-free `/preview/<slug>/?clean=1` links + 310 Video Skills, 42 free MIT), pull 26 free MIT Shadcn blocks, and open 13 free browser tools. Engineering capabilities: extract public Brand DNA (`extract_brand_dna`, 0 credits), extract exact files (`list_asset_files` + `read_asset_file`, zero-leak Pro source protection), generate framework plans for Next.js / Vite React / Vue 3 / HTML (`compose_motion3d_plan` pinned to three@0.187.0 + optional MIT animejs@5), run universal `--mobile-qa` 5-viewport/CDP-touch/offline checks & single-image `--sheet` contact sheets (`get_verify_checklist`), generate 18 cinema camera previs scripts, and render local BT.709 -14 LUFS short videos with blind audio QA (`video_list_styles`, `video_setup_runtime`, `video_render_short`, `video_check_job`).";
export const ACCOUNT_ENTITLEMENTS_DESCRIPTION =
  "Inspect the signed-in Motion3D account's current subscription plan (Free, Pro Monthly, Pro Yearly, or Lifetime), verify single-purchase or membership ownership for a specific 3D work or video skill, check the free account's remaining monthly Pro module trial excerpt balance, and return recent commercial releases plus license, review, and update links. Strictly read-only with zero side effects; never charges, spends quota, or modifies billing or entitlements.";
export const ACCOUNT_ENTITLEMENTS_PARAM_DESCRIPTIONS = {
  type: "Optional asset type ('work' or 'skill') to verify ownership and monthly Pro trial eligibility for one specific 3D work or video skill. Must be provided together with 'slug'; omit both to return only the global account plan and trial balance summary.",
  slug: "Optional unique asset slug (e.g., 'stratum-echo' or 'kinetic-orb-showreel-ident') to check entitlement status for a single item. Must be provided together with 'type'; omit both to return only the global account plan, owned works, and trial quota summary.",
  intent: "Optional caller intent context: 'inspect' (default) to check current subscription plan, owned works, and monthly trial balance, or 'link' when verifying an active account connection and retrieving license, review, and update links. Strictly read-only in both modes.",
};
export const CARD_URI = "ui://motion3d/asset-card-v1.html";
export const CARD_MIME = "text/html;profile=mcp-app";
export const FEED_URIS = ["motion3d://releases/whats-new", "motion3d://catalog/whats-new"];
// The host forwards the complete result of each mounted tool to the iframe.
export const CARD_TOOLS = new Set(["get_motion3d_asset_detail"]);
export const PUBLIC_CARD_HINT = "Call list_asset_files or read_asset_file directly without a token. An unauthorized Pro work returns a public preview card with its module outline, available watermark-free preview, permanent single purchase and available free monthly trial. Pro video skills offer membership only.";
export const SCOPES = ["mcp:checkout_intent", "mcp:entitlements", "mcp:read", "mcp:retention", "mcp:trial"];
export const supportsApps = (caps) => {
  const types = caps?.extensions?.["io.modelcontextprotocol/ui"]?.mimeTypes;
  return Array.isArray(types) && types.every(t => typeof t === "string") && types.includes(CARD_MIME);
};
export const capabilityObject = (value) => value !== null && typeof value === "object" &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
export const validJourney = (id) => typeof id === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
export const language = (locale) => typeof locale === "string" && /^zh(?:$|[-_.])/i.test(locale) ? "zh" : "en";
function gateLink(path, lang, journeyId) {
  return SITE + (language(lang) === "zh" ? "/zh" : "") + path +
    "?source=mcp&utm_source=mcp&utm_medium=mcp_tool&utm_campaign=pro_gate&journey_id=" + journeyId;
}
// The monthly trial keeps the card's language prefix and journey so a purchase after the trial stays attributed.
function trialLink(slug, lang, journeyId) {
  return SITE + (language(lang) === "zh" ? "/zh" : "") + "/studio/?mode=ai&slug=" + slug +
    "&intent=trial&source=mcp&utm_campaign=pro_gate&journey_id=" + journeyId;
}
export const securitySchemes = (name) =>
  name === "get_account_entitlements"
    ? [{ type: "oauth2", scopes: ["mcp:entitlements"] }]
    : [{ type: "noauth" }, { type: "oauth2", scopes: ["mcp:read"] }];

export function normalizePalette(input) {
  const result = [];
  for (const item of Array.isArray(input) ? input : [input]) {
    let hex = typeof item === "string" ? item : item?.hex;
    if (typeof hex !== "string" || !/^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(hex.trim())) continue;
    hex = hex.trim().toUpperCase();
    if (hex.length === 4) hex = "#" + [...hex.slice(1)].map((c) => c + c).join("");
    if (result.some((s) => s.hex === hex)) continue;
    const name = typeof item?.name === "string" ? [...item.name.trim()].slice(0, 80).join("") : null;
    result.push({ hex, name: name || null });
    if (result.length === 8) break;
  }
  return result;
}

export const paletteText = (input) =>
  normalizePalette(input)
    .map(({ hex, name }) => (name ? `${hex} (${name})` : hex))
    .join(", ");
const labels = (obj) => ({
  en: typeof obj?.en === "string" ? obj.en : "",
  zh: typeof obj?.zh === "string" ? obj.zh : "",
});
const outline = (arr) =>
  (Array.isArray(arr) ? arr : []).slice(0, 16).map(({ id, label }) => ({ id, label: labels(label) }));
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const validSlug = (s) => typeof s === "string" && s.length <= 96 && slugPattern.test(s);

export function publicAsset(raw, type, slug, { lang, journeyId } = {}) {
  if (
    !validSlug(slug) ||
    raw?.slug !== slug ||
    raw.type !== type ||
    !["work", "skill"].includes(type) ||
    !["free", "standard", "featured"].includes(raw.tier)
  )
    throw Error("Invalid public asset");
  const paidWork = type === "work" && raw.tier !== "free";
  const id = validJourney(journeyId) ? journeyId : crypto.randomUUID();
  const preview = SITE + "/preview/" + slug + "/";
  const trial = raw.trial_unit;
  const hasTrial =
    paidWork && trial?.slug === slug && validSlug(trial.slice_id) && typeof trial.version === "string";
  return {
    type,
    slug,
    journey_id: id,
    tier: raw.tier,
    title: labels(raw.title),
    version: raw.version,
    palette: normalizePalette(raw.palette),
    modules: outline(raw.modules),
    slots: outline(raw.slots),
    page_url: SITE + "/" + type + "s/" + slug + "/",
    live_preview_url: type === "work" && raw.live_preview_url === preview ? preview : null,
    clean_preview_url:
      type === "work" && raw.clean_preview_url === preview + "?clean=1" ? preview + "?clean=1" : null,
    membership_url: gateLink("/plans/", lang, id),
    offer: paidWork
      ? { sku_key: "single_49", usd_minor: 720, cny_minor: 4990, buy_url: gateLink("/buy/work/" + slug + "/", lang, id) }
      : null,
    trial_url: hasTrial ? trialLink(slug, lang, id) : null,
    trial_unit: hasTrial ? { slug, slice_id: trial.slice_id, version: trial.version } : null,
  };
}

export function decisionFor(d, type, slug, quota) {
  if (
    d?.policy_version !== 3 ||
    d.type !== type ||
    d.slug !== slug ||
    typeof d.may_read_now !== "boolean" ||
    typeof d.may_claim_now !== "boolean" ||
    !["none", "single_buy", "membership", "free_mit"].includes(d.entitlement_basis) ||
    ![
      "LOGIN_REQUIRED",
      "MEMBER_CLAIMED",
      "MEMBER_ELIGIBLE",
      "FREE_MIT",
      "OWNED_SINGLE",
      "QUOTA_EXCEEDED",
      "UPGRADE_OR_BUY",
      "MEMBERSHIP_REQUIRED",
    ].includes(d.reason)
  ) {
    throw Error("Authoritative entitlement policy unavailable");
  }
  const reset = d.quota_reset_at ?? d.quota_resets_at ?? d.resets_at ?? d.reset_at ??
    d.quota?.resets_at ?? d.quota?.reset_at ?? quota?.resets_at ?? quota?.reset_at;
  const validReset = (Number.isSafeInteger(reset) && reset > 0 && reset <= 253402300799) ||
    (typeof reset === "string" && /^\d{4}-\d\d-\d\dT[\d:.+-]+Z?$/.test(reset) && Number.isFinite(Date.parse(reset)));
  return {
    type,
    slug,
    may_read_now: d.may_read_now,
    may_claim_now: d.may_claim_now,
    entitlement_basis: d.entitlement_basis,
    reason: d.reason,
    ...(d.reason === "QUOTA_EXCEEDED" && validReset ? { resets_at: reset } : {}),
    policy_version: 3,
  };
}

export function buildLockedPreviewCard({ asset: raw, entitlement, lang = "en", journeyId }) {
  const asset = publicAsset(raw, raw.type, raw.slug, { lang, journeyId });
  const zh = language(lang) === "zh";
  const decision = decisionFor(entitlement, asset.type, asset.slug);
  const reset = decision.resets_at;
  const local = (x) => (zh ? x.zh || x.en : x.en || x.zh);
  const structuredContent = {
    state: "locked_preview",
    fulfillment: "not_delivered",
    authorized: false,
    installed: false,
    source_bytes: 0,
    asset,
    reason: decision.reason,
    ...(reset ? { resets_at: reset } : {}),
    entitlement: decision,
  };
  const text = [
    local(asset.title) + (zh ? " · 公开预览" : " · Public preview"),
    zh ? "尚未交付或安装源码。" : "Source has not been delivered or installed.",
    ...(decision.reason === "QUOTA_EXCEEDED" ? [
      zh ? "本期会员领取额度已用完。可等待重置或查看会员升级选项。" : "Membership quota reached. Wait for the reset or review membership upgrades.",
      ...(reset ? [(zh ? "额度重置时间 · " : "Quota resets · ") + (typeof reset === "number" ? new Date(reset * 1000).toISOString() : reset)] : []),
    ] : []),
    ...(asset.modules.length
      ? [(zh ? "模块 · " : "Modules · ") + asset.modules.map((x) => local(x.label)).join(", ")]
      : []),
    ...(asset.slots.length
      ? [(zh ? "可替换项 · " : "Editable slots · ") + asset.slots.map((x) => local(x.label)).join(", ")]
      : []),
    paletteText(asset.palette),
    asset.clean_preview_url || asset.page_url,
    ...(asset.offer ? [(zh ? "永久单买 · " : "Permanent purchase · ") + "$7.20 / ¥49.90 · " + asset.offer.buy_url] : []),
    (zh ? "会员 · " : "Membership · ") + asset.membership_url,
    ...(asset.trial_url
      ? [
          (zh ? "免费账号每月可试读精选片段 · " : "Free account · monthly excerpt previews · ") +
            asset.trial_url,
        ]
      : []),
  ]
    .filter(Boolean)
    .join("\n");
  return { isError: false, structuredContent, content: [{ type: "text", text }] };
}

export function actionUrl(result, action) {
  const a = result?.structuredContent?.asset;
  if (!a || !validSlug(a.slug)) return null;
  const matches = (url, path) => validJourney(a.journey_id) &&
    ["zh", "en"].some(lang => url === gateLink(path, lang, a.journey_id));
  if (action === "membership" && matches(a.membership_url, "/plans/")) return a.membership_url;
  if (a.type !== "work" || a.tier === "free") return null;
  if (action === "checkout" && matches(a.offer?.buy_url, "/buy/work/" + a.slug + "/"))
    return a.offer.buy_url;
  if (action === "trial" && validJourney(a.journey_id) &&
    ["zh", "en"].some(lang => a.trial_url === trialLink(a.slug, lang, a.journey_id)))
    return a.trial_url;
  return null;
}

export function renderAssetCardHtml() {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;background:#141a1c;color:#f2f0e9;font:15px/1.5 system-ui}main{padding:clamp(18px,5vw,36px);border-top:4px solid #c6a78e}h1{font:500 clamp(22px,5vw,33px)/1.18 Georgia,serif;margin:0}p{color:#c4cfcc;white-space:pre-line}section,nav{display:flex;gap:8px;flex-wrap:wrap}button{border:1px solid #738781;background:#243632;color:inherit;border-radius:6px;font:inherit;padding:8px 14px;cursor:pointer}i{height:22px;width:45px;border:1px solid #8c918e;border-radius:3px}</style>
<main><h1 id="title">Motion3D</h1><p id="info"></p><section id="colors"></section><p id="details"></p><nav id="actions"></nav></main><script>
const host=window.parent;let id=0,openLinks=false,lastResult;const post=(value)=>host.postMessage({jsonrpc:"2.0",...value},"*");
function request(method,params){post({id:++id,method,params});return id}
function element(id){return document.getElementById(id)}
async function copyLink(url,button,lang){
  try {await navigator.clipboard.writeText(url)}
  catch {
    const field=document.createElement("textarea");
    field.readOnly=true;field.value=url;button.after(field);field.select();
    if(!document.execCommand?.("copy"))return;
    field.remove();
  }
  button.textContent=lang==="zh"?"已复制链接":"Link copied";
}
function draw(result){const d=result.structuredContent||{},a=d.asset||d,lang=navigator.language.startsWith("zh")?"zh":"en";
element("title").textContent=a.title?.[lang]||a.title_en||a.name_en||a.slug||"Motion3D";
element("info").textContent=d.state==="locked_preview"?(lang==="zh"?"公开预览 · 尚未交付源码":"Public preview · Source not delivered"):(a.one_liner_en||"");
element("colors").replaceChildren();for(const p of a.palette||[]){if(!/^#[0-9A-F]{6}$/.test(p.hex))continue;const s=document.createElement("i");s.style.backgroundColor=p.hex;s.title=p.name||p.hex;element("colors").append(s)}
element("details").textContent=[...(a.modules||[]),...(a.slots||[])].map(x=>x.label?.[lang]||x.label?.en).filter(Boolean).join(" · ");
element("actions").replaceChildren();
for(const [label,url] of [[lang==="zh"?"预览":"Preview",a.clean_preview_url||a.page_url],["$7.20 / ¥49.90",a.offer?.buy_url],[lang==="zh"?"会员":"Membership",a.membership_url],[lang==="zh"?"每月试读":"Monthly preview",a.trial_url]]){
  if(!url)continue;let u;try{u=new URL(url)}catch{continue}
  if(u.origin!=="https://motion3d.dev"||u.username||u.password||!/^\\/(?:zh\\/)?(works|skills|preview|buy\\/work|plans|studio)\\//.test(u.pathname))continue;
  const b=document.createElement("button");b.textContent=openLinks?label:(lang==="zh"?"复制链接 · ":"Copy link · ")+label;
  b.onclick=()=>openLinks?request("ui/open-link",{url:u.href}):copyLink(u.href,b,lang);
  element("actions").append(b);
}}
addEventListener("message",e=>{if(e.source!==host)return;const m=e.data;if(m?.jsonrpc!=="2.0")return;
  if(m.id===1&&m.result){
    const cap=m.result.hostCapabilities?.openLinks;
    openLinks=!!cap&&typeof cap==="object"&&!Array.isArray(cap);
    post({method:"ui/notifications/initialized",params:{}});if(lastResult)draw(lastResult);
  }
  if(m.method==="ui/notifications/tool-result"){lastResult=m.params||{};draw(lastResult)}
});
request("ui/initialize",{appInfo:{name:"Motion3D",version:"2.5.0"},appCapabilities:{},protocolVersion:"2026-01-26"});
</script></html>`;
}

export function getAssetCardResource(uri) {
  return uri === CARD_URI
    ? {
        contents: [
          {
            uri,
            mimeType: CARD_MIME,
            text: renderAssetCardHtml(),
            _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } },
          },
        ],
      }
    : null;
}

export async function releaseOrder(client, rows, type, { sort, since }) {
  if (sort && !["relevance", "newest"].includes(sort)) throw Error("Invalid sort");
  if (
    since !== undefined &&
    (typeof since !== "string" ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(since) ||
      new Date(since).toISOString().replace(".000Z", "Z") !== since)
  )
    throw Error("Invalid UTC release date");
  if (sort !== "newest" && !since) return rows;
  let cursor;
  const latest = new Map(),
    seen = new Set();
  do {
    const feed = await client.getFeed({
      type,
      limit: 50,
      ...(since ? { since } : {}),
      ...(cursor ? { cursor } : {}),
    });
    for (const r of feed.items) {
      if (
        r.type === type &&
        (!since || r.released_at > since) &&
        (!latest.has(r.slug) || latest.get(r.slug) < r.released_at)
      )
        latest.set(r.slug, r.released_at);
    }
    cursor = feed.next_cursor;
    if (cursor && seen.has(cursor)) throw Error("Invalid feed pagination");
    seen.add(cursor);
  } while (cursor);
  const result = rows.filter((r) => !since || latest.has(r.slug));
  if (sort === "newest") {
    const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    result.sort(
      (a, b) => compare(latest.get(b.slug) || "", latest.get(a.slug) || "") || compare(a.slug, b.slug),
    );
  }
  return result;
}

export async function accountResult(client, { type, slug, intent = "inspect" }) {
  if (
    (type === undefined) !== (slug === undefined) ||
    (type !== undefined && (!["work", "skill"].includes(type) || !validSlug(slug))) ||
    !["inspect", "link"].includes(intent)
  )
    throw Error("Pass type and slug together; use inspect or link.");
  if (client.hasApiKey === false) throw Error("LOGIN_REQUIRED · Run npx motion3d-mcp login");
  const a = await client.getAccount(type, slug);
  if (
    a?.policy_version !== 3 ||
    !["free", "pro_monthly", "pro_yearly", "lifetime"].includes(a.plan) ||
    !a.trial
  )
    throw Error("Account policy unavailable");
  const { month_key, allowance, used, remaining, resets_at } = a.trial;
  const result = {
    plan: a.plan,
    membership_ends_at: a.membership_ends_at,
    owns_works: a.owns_works.filter(validSlug),
    trial: { month_key, allowance, used, remaining, resets_at },
    asset: type ? decisionFor(a.asset, type, slug) : null,
    policy_version: 3,
  };
  const catalog = await client.getCatalog();
  const commercial = new Set([
    ...(catalog.items || [])
      .filter((w) => ["standard", "featured"].includes(w.tier))
      .map((w) => "work/" + w.slug),
    ...(catalog.skills || [])
      .filter((v) => v.access_level === "pro" || ["standard", "featured"].includes(v.tier))
      .map((v) => "skill/" + v.slug),
  ]);
  const recent = [],
    seen = new Set();
  let cursor;
  do {
    const feed = await client.getFeed({ limit: 20, ...(cursor ? { cursor } : {}) });
    for (const r of feed.items) {
      const key = r.type + "/" + r.slug;
      if (!commercial.delete(key)) continue;
      recent.push({
        type: r.type,
        slug: r.slug,
        title: labels(r.title),
        summary: labels(r.summary),
        released_at: r.released_at,
      });
      if (recent.length === 3) break;
    }
    cursor = feed.next_cursor;
    if (cursor && seen.has(cursor)) throw Error("Invalid feed pagination");
    seen.add(cursor);
  } while (cursor && commercial.size && recent.length < 3);
  const links = { licenses: SITE + "/licenses/", reviews: SITE + "/reviews/", releases: SITE + "/updates/" };
  return {
    structuredContent: result,
    content: [{ type: "text", text: JSON.stringify({ ...result, recent_releases: recent, links }, null, 2) }],
  };
}
