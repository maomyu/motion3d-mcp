/**
 * Motion3D v75 Open Watermark-Free Live Previews SSOT (32 total: 12 Free MIT + 20 Flagship Pro).
 * Mirrors kinoform-deploy/netlify/edge-functions/preview-gate.ts exactly.
 * Runtime-agnostic (shared by Local Stdio MCP and Cloudflare Worker).
 */

export const FREE_MIT_WORK_SLUGS = [
  "neural-silk-hero",
  "nocturne-veil",
  "cairn-seal",
  "halftone-swell",
  "maren-desk",
  "noctis-loom",
  "solaia-louvre",
  "tactile-3d-dock",
  "stride-carbon-runner",
  "pelagic-glass",
  "stratum-echo",
  "dither-tide",
];

export const OPEN_PRO_PREVIEW_SLUGS = [
  "chronos-atelier-film",
  "atelier-drape-couture",
  "kyoto-pavilion-splat",
  "monolith-cinema-launch",
  "plush-foil-packaging",
  "obsidian-mirror-gallery",
  "aero-titanium-card",
  "arc-folio",
  "birch-treasury",
  "circadian-smart-ring",
  "cyclorama-hall",
  "pluvia-station",
  "prisma-eyewear-lens",
  "scroll-deck-3d",
  "kronos-macropad-3d",
  "breva",
  "caldera-foundry",
  "caldern",
  "gauge-lidar",
  "heliomesh",
];

export const OPEN_LIVE_PREVIEW_LIST = [...FREE_MIT_WORK_SLUGS, ...OPEN_PRO_PREVIEW_SLUGS];
export const FREE_MIT_WORK_SET = new Set(FREE_MIT_WORK_SLUGS);
export const OPEN_PRO_PREVIEW_SET = new Set(OPEN_PRO_PREVIEW_SLUGS);
export const OPEN_LIVE_PREVIEW_SET = new Set(OPEN_LIVE_PREVIEW_LIST);

export const OPEN_PREVIEW_COUNTS = {
  total: OPEN_LIVE_PREVIEW_LIST.length, // 32
  free_mit: FREE_MIT_WORK_SLUGS.length, // 12
  pro_flagship: OPEN_PRO_PREVIEW_SLUGS.length, // 20
};

export function isOpenLivePreview(slug) {
  return OPEN_LIVE_PREVIEW_SET.has(String(slug || "").trim().toLowerCase());
}

/**
 * Computes accurate v75 preview URLs for a 3D work:
 * - For all 32 open watermark-free previews (12 Free MIT + 20 flagship Pro):
 *   returns real fullscreen `/preview/<slug>/` AND clean share `/preview/<slug>/?clean=1`.
 * - For the remaining locked Pro works (whose `/preview/<slug>/` is edge-gated 403):
 *   points `live_preview_url` to `/works/<slug>/` and sets `clean_preview_url: null`.
 */
export function getOpenPreviewInfo(slug, origin = "https://motion3d.dev", withUtm = (u) => u, campaign = "browse") {
  const cleanSlug = String(slug || "").trim().toLowerCase();
  const baseOrigin = String(origin || "https://motion3d.dev").replace(/\/+$/, "");
  const isFree = FREE_MIT_WORK_SET.has(cleanSlug);
  const isOpen = OPEN_LIVE_PREVIEW_SET.has(cleanSlug);

  if (isOpen) {
    const rawLive = `${baseOrigin}/preview/${cleanSlug}/`;
    const rawClean = `${baseOrigin}/preview/${cleanSlug}/?clean=1`;
    return {
      has_open_live_preview: true,
      watermark_free: true,
      preview_access: isFree ? "free-mit" : "pro-open-preview",
      live_preview_url: withUtm(rawLive, campaign),
      clean_preview_url: rawClean,
    };
  }

  return {
    has_open_live_preview: false,
    watermark_free: false,
    preview_access: "detail-page-only",
    live_preview_url: withUtm(`${baseOrigin}/works/${cleanSlug}/`, campaign),
    clean_preview_url: null,
  };
}
