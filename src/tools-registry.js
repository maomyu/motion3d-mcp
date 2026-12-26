/**
 * Shared zero-key Motion3D v114 / MCP v2.5.0 Studio & browser tools catalog + live
 * @motion3d Shadcn/TSL registry helpers — runtime-agnostic (zero Node-only APIs)
 * so BOTH Local Stdio (src/index.js) and Cloudflare Worker (worker/src/worker.js)
 * share one SSOT.
 */

import { getOpenPreviewInfo, OPEN_PREVIEW_COUNTS } from "./open-previews.js";

export const TOOL_SUITES = ["all", "ecommerce", "webgpu-vfx"];
export const SHADCN_BLOCK_FILTERS = ["all", "tsl", "works"];

const UTF8_ENCODER = new TextEncoder();

export const MOTION3D_TOOLS = [
  {
    slug: "neural-cloth-hero-lab",
    name_en: "Neural Cloth & Soft-Body Hero Lab",
    name_zh: "神经布料与软体首屏实验室（NeDO / XPBD）",
    suite: "webgpu-vfx",
    renderer: "webgpu-tsl",
    fallback: "webgl2-xpbd",
    description_en:
      "26KB NeDO WebGPU Neural Cloth & Soft-Body Hero Lab with automatic WebGL2 XPBD fallback — sculpt tactile fabric waves, wind fields, and cursor impulses locally in your browser and export standalone 60fps HTML, React TSX, 1080p PNG, or 5s 24fps H.264 MP4 (WebM fallback).",
    description_zh:
      "26KB NeDO WebGPU 神经布料与软体物理首屏实验室（自动降级 WebGL2 XPBD），支持实时风场与鼠标冲击波，一键导出 60fps 独立 HTML、React TSX、1080p PNG 或 5 秒真 CFR H.264 MP4（备选 WebM）。",
    capabilities: ["webgpu-tsl", "soft-body-cloth", "cursor-physics", "live-controller"],
    formats: ["HTML", "React TSX", "WebGPU TSL", "WebGL2 XPBD", "1080p PNG", "5s H.264 MP4 (WebM fallback)"],
    path: "/tools/neural-cloth-hero-lab/",
  },
  {
    slug: "3dgs-portal-hero-builder",
    name_en: "3DGS Bubble Portal Hero Builder",
    name_zh: "3DGS 气泡传送门首屏构建器",
    suite: "webgpu-vfx",
    renderer: "webgpu-tsl",
    fallback: "webgl2",
    description_en:
      "Client-side 3D Gaussian Splatting (3DGS) Bubble Portal & Splat-Meets-Mesh Hero Builder — load local .splat / .spz / .ply scenes with zero server upload, blend refractive portal shells with Three.js meshes, and export drop-in hero code.",
    description_zh:
      "100% 浏览器本地运行的 3D 高斯泼溅（3DGS）气泡传送门与 Splat-Meets-Mesh 首屏构建器，支持加载本地 .splat / .spz / .ply 资产并导出可嵌入首屏源码。",
    capabilities: ["gaussian-splatting", "webgpu-tsl", "3d-object", "cursor-physics", "live-controller"],
    formats: ["SPLAT", "SPZ", "PLY", "GLB", "HTML", "React TSX"],
    path: "/tools/3dgs-portal-hero-builder/",
  },
  {
    slug: "glb-viewer-and-compressor",
    name_en: "AI 3D to 1MB WebGPU Studio & GLB Compressor",
    name_zh: "AI 3D 转 1MB WebGPU 工作室与 GLB 压缩器",
    suite: "ecommerce",
    renderer: "webgpu-tsl",
    fallback: "webgl2",
    description_en:
      "Turn heavy AI-generated 3D meshes (Tripo / Meshy / Hunyuan / Rodin) into sub-1MB 60fps web assets locally in your browser — inspect PBR channels, audit A–D mobile grade, downscale textures to WebP/JPEG, bake rigid-body .bake studio radiosity, record 6s CFR 24fps H.264 MP4 (WebM fallback), preview in WebGPU/WebGL2, and download clean GLB 2.0 files.",
    description_zh:
      "浏览器本地将 AI 生成的高面数 3D 模型压缩至 1MB 级 60fps 网页可用 GLB：支持 PBR 材质检视、A–D 移动端性能评分、WebP/JPEG 贴图降采样、刚体 .bake 间接光烘焙、6 秒真 CFR 24fps H.264 MP4 转台录制（备选 WebM）与 WebGPU/WebGL2 影棚预览。",
    capabilities: ["webgpu-tsl", "3d-object", "live-controller"],
    formats: ["GLB 2.0", ".bake Radiosity", "WebP", "JPEG", "6s CFR 24fps H.264 MP4 (WebM fallback)", "Mobile 60fps Audit", "JSON Report"],
    path: "/tools/glb-viewer-and-compressor/",
  },
  {
    slug: "3d-product-configurator-builder",
    name_en: "3D Product Configurator Builder",
    name_zh: "3D 商品材质配置器构建工具",
    suite: "ecommerce",
    renderer: "webgl2",
    fallback: "webgl2",
    description_en:
      "Build 60fps Three.js 3D product configurators locally: swap PBR finishes, color swatches, SKU prices, and GLB meshes, then export standalone HTML, React, or Shopify Liquid with 0% transaction fees.",
    description_zh:
      "本地可视化搭建 60fps Three.js 3D 商品配置器：自定义 PBR 材质、色卡、SKU 价格与 GLB 模型，零抽佣导出独立 HTML、React 或 Shopify Liquid 代码。",
    capabilities: ["3d-object", "configurator-cart", "live-controller"],
    formats: ["GLB", "HTML", "React", "Shopify Liquid"],
    path: "/tools/3d-product-configurator-builder/",
  },
  {
    slug: "shopify-3d-embed-generator",
    name_en: "Shopify 3D Embed Generator",
    name_zh: "Shopify / Next.js 3D 嵌入代码生成器",
    suite: "ecommerce",
    renderer: "webgl2",
    fallback: "poster-first",
    description_en:
      "Generate LCP-safe 3D product embed code for Shopify Liquid, Next.js App Router, and Webflow with poster-first loading, DPR <= 2 cap, and iOS Quick Look AR (USDZ) support.",
    description_zh:
      "生成不影响 LCP 的 Shopify Liquid / Next.js App Router / Webflow 3D 商品嵌入代码，自带海报首帧预加载、DPR 封顶与 iOS Quick Look AR 支持。",
    capabilities: ["3d-object", "configurator-cart"],
    formats: ["Shopify Liquid", "Next.js TSX", "Webflow HTML", "GLB", "USDZ AR"],
    path: "/tools/shopify-3d-embed-generator/",
  },
  {
    slug: "3d-ecommerce-tco-calculator",
    name_en: "3D E-Commerce TCO Calculator",
    name_zh: "3D 电商三年 TCO 与 ROI 计算器",
    suite: "ecommerce",
    renderer: "dom",
    fallback: "none",
    description_en:
      "Compare 1-year and 3-year 3D configurator total cost of ownership across Threekit, Zakeke (1.5%–1.9% GMV fee), custom agencies, and 0%-fee self-hosted Three.js source ownership.",
    description_zh:
      "对比 Threekit、Zakeke（按 GMV 抽成 1.5%–1.9%）、定制外包与零抽佣自托管 Three.js 源码方案的 1 年及 3 年总拥有成本与 ROI。",
    capabilities: ["configurator-cart"],
    formats: ["Interactive ROI Model", "CSV / Markdown Summary"],
    path: "/tools/3d-ecommerce-tco-calculator/",
  },
  {
    slug: "webgl-hero-generator",
    name_en: "WebGL & GLSL Hero Background Generator",
    name_zh: "WebGL / GLSL 首屏背景生成器",
    suite: "webgpu-vfx",
    renderer: "webgl2",
    fallback: "webgl2",
    description_en:
      "Zero-login browser-local WebGL2/GLSL shader generator with 6 original styles (Fluid Gradient, Dot Matrix Ripple, Glass Refraction, Dark Aurora, Particle Nebula, Noise Silk). Copy single-file 60fps HTML or export 1080p PNG & 5s CFR 24fps H.264 MP4 loops (WebM fallback).",
    description_zh:
      "免登录浏览器本地 WebGL2 / GLSL 首屏着色器生成器，内置 6 套原创风格（流体渐变、点阵涟漪、玻璃折射、暗夜极光、粒子星云、噪波丝绸），支持导出单文件 60fps HTML、1080p PNG 与 5 秒真 CFR H.264 MP4 循环视频（备选 WebM）。",
    capabilities: ["cursor-physics", "live-controller"],
    formats: ["HTML", "GLSL", "1080p PNG", "5s H.264 MP4 (WebM fallback)"],
    path: "/tools/webgl-hero-generator/",
  },
  {
    slug: "3d-showcase-mockup",
    name_en: "3D Showcase Mockup Generator",
    name_zh: "3D 景深作品展台样机生成器",
    suite: "webgpu-vfx",
    renderer: "webgl2",
    fallback: "webgl2",
    description_en:
      "Drop 3–6 local product screenshots or logos via browser FileReader (zero upload) to build an interactive Three.js 3D depth gallery with mouse drag, wheel zoom, 3 studio themes, 1080p PNG & 6–10s CFR 24fps H.264 MP4 recording (WebM fallback).",
    description_zh:
      "本地拖入 3–6 张产品截图或 Logo（零上传），生成可拖拽缩放的 Three.js 3D 景深画廊，支持 3 套影棚主题与 1080p PNG / 6–10 秒真 CFR H.264 MP4 录制（备选 WebM）。",
    capabilities: ["3d-object", "cursor-physics", "live-controller"],
    formats: ["PNG", "JPG", "WebP", "1080p PNG", "6–10s H.264 MP4 (WebM fallback)"],
    path: "/tools/3d-showcase-mockup/",
  },
  {
    slug: "vfx-flipbook-generator",
    name_en: "VFX 4-Layer Flipbook Generator",
    name_zh: "4 层通道 VFX 序列帧精灵图生成器",
    suite: "webgpu-vfx",
    renderer: "webgl2",
    fallback: "webgl2",
    description_en:
      "Procedural VFX flipbook generator built on the 4-layer white-channel methodology (Glow, Rim, Mid, Core). Switch 5 16-frame presets and export 1024x1024 transparent 4x4 PNG spritesheets, WebGL/Three.js flipbook shaders, or 5s WebM loops.",
    description_zh:
      "基于 4 层白通道方法论（Glow / Rim / Mid / Core）的程序化 VFX 序列帧生成器，内置 5 套 16 帧预设，一键导出 1024×1024 透明 4×4 PNG 精灵图、WebGL/Three.js 着色器或 5 秒 WebM。",
    capabilities: ["live-controller"],
    formats: ["1024x1024 4x4 PNG", "GLSL / Three.js Shader", "WebM"],
    path: "/tools/vfx-flipbook-generator/",
  },
  {
    slug: "4k-cinema-recorder",
    name_en: "4K Cinema Recorder (WebCodecs + Sub-Frame Motion Blur)",
    name_zh: "浏览器 4K 电影录制器（WebCodecs + 子帧动态模糊）",
    suite: "webgpu-vfx",
    renderer: "webgpu-tsl",
    fallback: "webgl2",
    description_en:
      "Browser-native 4K Three.js launch film exporter powered by WebCodecs defaulting to Universal CFR H.264 MP4 (+faststart, with WebM VP9 fallback via vendored MIT webm-muxer), File System Access API disk streaming, 4x/8x sub-frame 180-degree shutter true motion blur, deterministic seek(t), and live Take Control 3D orbit.",
    description_zh:
      "免命令行纯浏览器 4K Three.js 发布片录制器：WebCodecs 默认导出通用真 CFR H.264 MP4（备选离线 MIT webm-muxer WebM VP9）+ File System Access API 磁盘直写 + 4×/8× 子帧 180° 快门真运动模糊 + Take Control 实时视角接管。",
    capabilities: ["webgpu-tsl", "3d-object", "live-controller"],
    formats: ["4K H.264 MP4 (Universal CFR)", "4K WebM (VP9 fallback)", "21:9 CinemaScope", "16:9 4K", "4K PNG Still"],
    path: "/tools/4k-cinema-recorder/",
  },
  {
    slug: "3d-camera-previs",
    name_en: "3D Camera Pre-vis Generator for AI Video (Seedance, ComfyUI & Kling)",
    name_zh: "AI 视频 3D 精准运镜生成器（Seedance / ComfyUI / 可灵）",
    suite: "webgpu-vfx",
    renderer: "webgl2",
    fallback: "webgl2",
    description_en:
      "Zero-login browser 3D camera pre-vis & depth map video generator for Seedance, ComfyUI, and Kling: drop any local .glb or pick 4 anti-bleed graybox scenes, apply 18 collision-free cinema moves, toggle Clean Clay / Linear Depth / View Normal / Spatial Grid, and export deterministic zero-drop 24fps MP4/WebM, 6-cam batch ZIPs, or ComfyUI Three.js r180+ scripts.",
    description_zh:
      "免登录纯浏览器 AI 视频 3D 精准运镜与深度图生成器：拖入本地 .glb 或选 4 套防透底灰模场景、18 套防穿模电影运镜、纯素白模/线性深度/法线四通道切换，零掉帧确定性导出 24fps MP4/WebM、6 机位 ZIP 与 ComfyUI r180+ 脚本。",
    capabilities: ["3d-object", "live-controller"],
    formats: ["MP4 (H.264)", "WebM (VP9)", "6-Cam Batch ZIP", "Linear Depth", "Normal Map", "ComfyUI Three.js r180+ Script"],
    path: "/tools/3d-camera-previs/",
  },
];

export function listMotion3DTools({ suite = "all", origin = "https://motion3d.dev", withUtm = (u) => u } = {}) {
  const normalizedSuite = TOOL_SUITES.includes(String(suite || "").toLowerCase())
    ? String(suite).toLowerCase()
    : "all";
  const baseOrigin = String(origin || "https://motion3d.dev").replace(/\/+$/, "");

  const filtered =
    normalizedSuite === "all"
      ? MOTION3D_TOOLS
      : MOTION3D_TOOLS.filter((t) => t.suite === normalizedSuite);

  const suiteCounts = {
    "webgpu-vfx": MOTION3D_TOOLS.filter((t) => t.suite === "webgpu-vfx").length,
    ecommerce: MOTION3D_TOOLS.filter((t) => t.suite === "ecommerce").length,
  };

  return {
    studio_url: withUtm(`${baseOrigin}/studio/`, "list_tools"),
    studio_ai_connect_url: withUtm(`${baseOrigin}/studio/?mode=ai`, "list_tools"),
    flagship_studio_workflows: [
      {
        mode: "remix",
        name_en: "3D Site Remix (All 119+ Open Watermark-Free Previews)",
        name_zh: "3D 官网改站（全部 119+ 套无水印实机预览）",
        url: withUtm(`${baseOrigin}/studio/?mode=remix`, "list_tools"),
      },
      {
        mode: "camera",
        name_en: "AI Video 3D Camera Pre-vis (18 Moves -> 24fps MP4 / Depth / Normal)",
        name_zh: "AI 视频 3D 运镜导演（18 种防穿模运镜直出 MP4 / 深度图）",
        url: withUtm(`${baseOrigin}/studio/?mode=camera`, "list_tools"),
      },
      {
        mode: "optimizer",
        name_en: "3D 1MB Optimizer (Compress 40MB AI GLB -> <1MB 60fps WebGPU)",
        name_zh: "3D 模型一键压 1MB（AI 生成大模型压至 60fps 网页可用）",
        url: withUtm(`${baseOrigin}/studio/?mode=optimizer`, "list_tools"),
      },
    ],
    open_live_previews: OPEN_PREVIEW_COUNTS,
    total_tools: MOTION3D_TOOLS.length,
    suite: normalizedSuite,
    returned_count: filtered.length,
    suite_counts: suiteCounts,
    auth_required: false,
    privacy_note:
      `All ${MOTION3D_TOOLS.length} browser 3D tools and the unified /studio/ workspace are 100% free, require zero login, and run locally in your browser with zero file uploads.`,
    hub_url: withUtm(`${baseOrigin}/tools/`, "list_tools"),
    tools: filtered.map((t) => ({
      slug: t.slug,
      name_en: t.name_en,
      name_zh: t.name_zh,
      suite: t.suite,
      is_free: true,
      requires_login: false,
      browser_local: true,
      renderer: t.renderer,
      fallback: t.fallback,
      description_en: t.description_en,
      description_zh: t.description_zh,
      capabilities: t.capabilities,
      formats: t.formats,
      url: withUtm(`${baseOrigin}${t.path}`, "list_tools"),
    })),
  };
}

const TSL_BLOCK_ALIASES = {
  "tsl-liquid-glass": "tsl-liquid-glass-card",
  "tsl-fast-gtao": "tsl-fast-gtao-stage",
  "tsl-xegtao": "tsl-fast-gtao-stage",
  "tsl-selective-bloom": "tsl-chromatic-bloom-hero",
  "tsl-bloom-8pass": "tsl-chromatic-bloom-hero",
  "tsl-curl-particles": "tsl-curl-fluid-compute",
  "tsl-holo-foil": "tsl-holographic-foil",
};

export function normalizeRegistryBlockName(rawName) {
  let s = String(rawName || "").trim();
  if (!s) return "";
  s = s.replace(/^@motion3d\//i, "").replace(/\.json$/i, "").trim();
  return TSL_BLOCK_ALIASES[s.toLowerCase()] || s;
}

export function isTslRegistryBlock(item = {}) {
  const meta = item.meta || {};
  const rendererStr = String(meta.renderer || item.renderer || "").toLowerCase();
  if (rendererStr.includes("webgpu") || /\btsl\b/.test(rendererStr)) return true;

  const kindStr = String(meta.kind || meta.group || meta.blockKind || "").toLowerCase();
  if (kindStr === "tsl" || kindStr.includes("webgpu") || kindStr.includes("tsl")) return true;

  const cats = Array.isArray(item.categories) ? item.categories : [];
  if (cats.some((c) => /webgpu|\btsl\b/i.test(String(c)))) return true;

  const tech = Array.isArray(meta.techStack)
    ? meta.techStack
    : Array.isArray(item.tech_stack)
      ? item.tech_stack
      : [];
  if (tech.some((t) => /webgpu|\btsl\b|\bwgsl\b/i.test(String(t)))) return true;

  const slug = String(item.name || "").toLowerCase();
  if (/^tsl-|webgpu|-tsl$/.test(slug)) return true;

  const text = `${item.title || ""} ${item.description || ""}`;
  if (/\bwebgpu\b|\btsl\b/i.test(text)) return true;

  return false;
}

export function deriveBlockRenderer(item = {}, isTsl = isTslRegistryBlock(item)) {
  if (isTsl) return "webgpu-tsl";
  const meta = item.meta || {};
  const raw = String(meta.renderer || item.renderer || "").toLowerCase();
  if (raw.includes("webgl")) return "webgl2";
  const tech = (
    Array.isArray(meta.techStack)
      ? meta.techStack
      : Array.isArray(item.tech_stack)
        ? item.tech_stack
        : []
  )
    .map((t) => String(t).toLowerCase())
    .join(" ");
  if (/webgl|glsl|three\.?js/.test(tech)) return "webgl2";
  return "dom-css";
}

export function buildBlockFallbackNotes(
  item = {},
  isTsl = isTslRegistryBlock(item),
  renderer = deriveBlockRenderer(item, isTsl)
) {
  const meta = item.meta || {};
  if (meta.fallbackNotes || meta.fallback_notes) {
    return String(meta.fallbackNotes || meta.fallback_notes);
  }
  if (isTsl || renderer === "webgpu-tsl") {
    return "Uses Three.js WebGPU + TSL (Three Shading Language) with automatic WebGL2 fallback when navigator.gpu is unavailable; clamps DPR <= 2 and pauses rAF on document.hidden.";
  }
  if (renderer === "webgl2") {
    return "Runs natively on WebGL2 (98%+ browser coverage, zero WebGPU requirement) with DPR <= 2 clamping, ResizeObserver sizing, and automatic visibilitychange rAF pause.";
  }
  return "Pure React / CSS / DOM component with zero GPU context requirement — runs across 100% of modern desktop and mobile browsers.";
}

function extractComponentFiles(item = {}) {
  const files = Array.isArray(item.files) ? item.files : [];
  const componentFiles = files.filter(
    (f) => f && (f.type === "registry:component" || /\.(tsx|jsx|ts)$/i.test(String(f.path || "")))
  );
  const chosen =
    componentFiles.length > 0
      ? componentFiles
      : files.filter((f) => typeof f?.content === "string").slice(0, 1);
  return chosen
    .filter((f) => typeof f?.content === "string")
    .map((f) => ({
      path: f.path,
      target: f.target || null,
      type: f.type || "registry:component",
      content: f.content,
    }));
}

export async function fetchShadcnTslBlock({
  client,
  name,
  filter = "all",
  include_code,
  origin = "https://motion3d.dev",
  withUtm = (u) => u,
}) {
  const baseOrigin = String(origin || client?.baseUrl || "https://motion3d.dev").replace(/\/+$/, "");
  const slug = normalizeRegistryBlockName(name);
  const normalizedFilter = SHADCN_BLOCK_FILTERS.includes(String(filter || "").toLowerCase())
    ? String(filter).toLowerCase()
    : "all";
  const shouldIncludeCode = typeof include_code === "boolean" ? include_code : Boolean(slug);

  // Mode A: Fetch a specific Shadcn / TSL block by slug
  if (slug) {
    if (!/^[a-z0-9][a-z0-9-_]*$/i.test(slug)) {
      return {
        isError: true,
        text: `Invalid Shadcn block name "${slug}". Use a valid lowercase slug (e.g. "dither-tide" or omit 'name' to list all live @motion3d blocks).`,
      };
    }

    let item;
    try {
      item = await client.getShadcnBlock(slug);
    } catch (err) {
      if (err?.status === 404) {
        let availableHint = "";
        try {
          const reg = await client.getShadcnRegistry();
          const names = (reg?.items || []).map((x) => x.name).filter(Boolean);
          if (names.length > 0) {
            availableHint = ` Available @motion3d blocks (${names.length}): ${names.join(", ")}.`;
          }
        } catch {}
        return {
          isError: true,
          text: `Shadcn block "${slug}" was not found at ${baseOrigin}/r/${slug}.json.${availableHint}`,
        };
      }
      throw err;
    }

    const blockName = item.name || slug;
    const isTsl = isTslRegistryBlock(item);
    const renderer = deriveBlockRenderer(item, isTsl);
    const fallbackNotes = buildBlockFallbackNotes(item, isTsl, renderer);
    const meta = item.meta || {};
    const techStack = Array.isArray(meta.techStack)
      ? meta.techStack
      : Array.isArray(item.tech_stack)
        ? item.tech_stack
        : [];
    const componentFiles = shouldIncludeCode ? extractComponentFiles(item) : [];

    const payload = {
      mode: "detail",
      name: blockName,
      title: item.title || blockName,
      description: item.description || "",
      block_kind: isTsl ? "tsl" : "works",
      is_tsl: isTsl,
      license: meta.license || "MIT",
      tier: meta.tier || "free",
      is_free: true,
      auth_required: false,
      cli_command: `npx shadcn@latest add @motion3d/${blockName}`,
      direct_url_cli_command: `npx shadcn@latest add ${baseOrigin}/r/${blockName}.json`,
      registry_config_snippet: {
        registries: {
          "@motion3d": `${baseOrigin}/r/{name}.json`,
        },
      },
      registry_item_url: `${baseOrigin}/r/${blockName}.json`,
      page_url: withUtm(meta.url || `${baseOrigin}/works/${blockName}/`, "shadcn_block"),
      ...(() => {
        const openPrev = getOpenPreviewInfo(blockName, baseOrigin, withUtm, "shadcn_block", {
          tier: meta.tier || "free",
          previewAvailable: meta.preview_available,
        });
        if (openPrev.has_open_live_preview) {
          return {
            has_open_live_preview: true,
            live_preview_url: openPrev.live_preview_url,
            clean_preview_url: openPrev.clean_preview_url,
          };
        }
        return meta.livePreview ? { live_preview_url: withUtm(meta.livePreview, "shadcn_block") } : {};
      })(),
      react_component: meta.reactComponent || null,
      native_react_canvas: Boolean(meta.nativeReactCanvas),
      renderer,
      fallback_notes: fallbackNotes,
      tech_stack: techStack,
      categories: Array.isArray(item.categories) ? item.categories : [],
      dependencies: Array.isArray(item.dependencies) ? item.dependencies : [],
      docs: item.docs || null,
      files: (Array.isArray(item.files) ? item.files : []).map((f) => ({
        path: f.path,
        target: f.target || null,
        type: f.type || "registry:file",
        ...(typeof f.content === "string" ? { bytes: UTF8_ENCODER.encode(f.content).byteLength } : Number.isSafeInteger(f.bytes) ? { bytes: f.bytes } : {}),
      })),
      include_code: shouldIncludeCode,
      ...(shouldIncludeCode && componentFiles.length > 0
        ? {
            tsx_component: componentFiles[0],
            component_files: componentFiles,
          }
        : {}),
    };

    return { isError: false, payload };
  }

  // Mode B: List all live blocks from ${baseUrl}/r/registry.json
  const registry = await client.getShadcnRegistry();
  const allItems = Array.isArray(registry?.items) ? registry.items : [];
  const classified = allItems.map((it) => {
    const isTsl = isTslRegistryBlock(it);
    return { item: it, isTsl };
  });

  const tslCount = classified.filter((x) => x.isTsl).length;
  const worksCount = classified.length - tslCount;

  const filteredEntries =
    normalizedFilter === "tsl"
      ? classified.filter((x) => x.isTsl)
      : normalizedFilter === "works"
        ? classified.filter((x) => !x.isTsl)
        : classified;

  const blocks = await Promise.all(
    filteredEntries.map(async ({ item: it, isTsl }) => {
      const meta = it.meta || {};
      const renderer = deriveBlockRenderer(it, isTsl);
      const fallbackNotes = buildBlockFallbackNotes(it, isTsl, renderer);
      const techStack = Array.isArray(meta.techStack)
        ? meta.techStack
        : Array.isArray(it.tech_stack)
          ? it.tech_stack
          : [];

      let tsxComponent = null;
      if (shouldIncludeCode) {
        let compFiles = extractComponentFiles(it);
        if (compFiles.length === 0 && it.name) {
          try {
            const fullItem = await client.getShadcnBlock(it.name);
            compFiles = extractComponentFiles(fullItem);
          } catch {}
        }
        if (compFiles.length > 0) tsxComponent = compFiles[0];
      }

      return {
        name: it.name,
        title: it.title || it.name,
        description: it.description || "",
        block_kind: isTsl ? "tsl" : "works",
        is_tsl: isTsl,
        license: meta.license || "MIT",
        tier: meta.tier || "free",
        cli_command: `npx shadcn@latest add @motion3d/${it.name}`,
        direct_url_cli_command: `npx shadcn@latest add ${baseOrigin}/r/${it.name}.json`,
        registry_item_url: `${baseOrigin}/r/${it.name}.json`,
        page_url: withUtm(meta.url || `${baseOrigin}/works/${it.name}/`, "shadcn_registry"),
        react_component: meta.reactComponent || null,
        native_react_canvas: Boolean(meta.nativeReactCanvas),
        renderer,
        fallback_notes: fallbackNotes,
        tech_stack: techStack,
        categories: Array.isArray(it.categories) ? it.categories : [],
        file_count: Array.isArray(it.files) ? it.files.length : 0,
        ...(shouldIncludeCode && tsxComponent ? { tsx_component: tsxComponent } : {}),
      };
    })
  );

  const payload = {
    mode: "list",
    registry_name: registry?.name || "motion3d",
    registry_url: `${baseOrigin}/r/registry.json`,
    homepage: withUtm(registry?.homepage || baseOrigin, "shadcn_registry"),
    description: registry?.description || "",
    filter: normalizedFilter,
    include_code: shouldIncludeCode,
    total_blocks: allItems.length,
    counts: {
      all: allItems.length,
      tsl: tslCount,
      works: worksCount,
    },
    returned_count: blocks.length,
    auth_required: false,
    license: "MIT",
    registry_config_snippet: {
      registries: {
        "@motion3d": `${baseOrigin}/r/{name}.json`,
      },
    },
    blocks,
    next_step_hint:
      "Call get_shadcn_tsl_block with { name: '<block-slug>' } to fetch the full drop-in React TSX component source, CLI command, and WebGPU/WebGL2 fallback notes.",
  };

  return { isError: false, payload };
}
