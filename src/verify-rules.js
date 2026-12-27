/**
 * Motion3D Lightweight Self-Verify Engine (Runtime-Agnostic Static Rules + Checklists)
 * ----------------------------------------------------------------------------
 * Shared by BOTH MCP tool `get_verify_checklist` (Local Stdio + Cloudflare Worker)
 * and Local CLI `npx motion3d-mcp verify <target>`.
 *
 * Catches high-frequency 3D / WebGPU / Cross-Framework / Video Skill failure modes
 * in milliseconds with zero browser requirement, plus provides a structured
 * lightweight headless smoke-check contract.
 */

export const VERIFY_FRAMEWORKS = [
  "nextjs-app-router",
  "vite-react",
  "vue3",
  "vanilla-html",
  "video-skill",
];

export const VERIFY_RENDERERS = ["auto", "webgpu-tsl", "webgl2"];

const EXTERNAL_CDN_PATTERNS = [
  { re: /https?:\/\/cdn\.jsdelivr\.net\b/i, host: "cdn.jsdelivr.net" },
  { re: /https?:\/\/unpkg\.com\b/i, host: "unpkg.com" },
  { re: /https?:\/\/cdnjs\.cloudflare\.com\b/i, host: "cdnjs.cloudflare.com" },
  { re: /https?:\/\/esm\.sh\b/i, host: "esm.sh" },
  { re: /https?:\/\/fonts\.googleapis\.com\b/i, host: "fonts.googleapis.com" },
  { re: /https?:\/\/fonts\.gstatic\.com\b/i, host: "fonts.gstatic.com" },
];

function findLineNumber(text, index) {
  if (index < 0) return 1;
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function stripDelimitedBlock(text, openTok, closeTok) {
  let start = text.indexOf(openTok);
  if (start === -1) return text;
  const parts = [];
  let cursor = 0;
  const openLen = openTok.length;
  const closeLen = closeTok.length;
  while (start !== -1) {
    const end = text.indexOf(closeTok, start + openLen);
    if (end === -1) break; // Unclosed comment: stop immediately in O(1) — zero quadratic EOF rescan
    if (start > cursor) parts.push(text.slice(cursor, start));
    const slice = text.slice(start, end + closeLen);
    parts.push(slice.replace(/[^\n]/g, " "));
    cursor = end + closeLen;
    start = text.indexOf(openTok, cursor);
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts.join("");
}

function stripCommentsShallow(code) {
  let out = String(code || "");
  out = stripDelimitedBlock(out, "<!--", "-->");
  out = stripDelimitedBlock(out, "/*", "*/");
  return out.replace(/(^|[^:\\])\/\/[^\n]*/g, (m, pre) => pre + " ".repeat(Math.max(0, m.length - pre.length)));
}

function isNextClientComponent(code) {
  const head = stripCommentsShallow(String(code || "").replace(/^\uFEFF/, "").slice(0, 4096))
    .trimStart()
    .slice(0, 64);
  return /^(['"])use client\1\s*;?/.test(head);
}

/* ==================== 9:16 Video Composition & Safe-Zone Static Lint Helpers ==================== */

function parseCssColorRgb(rawColor) {
  const s = String(rawColor || "").trim().toLowerCase();
  if (!s || s === "transparent" || s === "inherit" || s === "initial" || s === "currentcolor") return null;
  const hex3 = s.match(/^#([0-9a-f]{3})$/i);
  if (hex3) {
    const h = hex3[1];
    return {
      r: parseInt(h[0] + h[0], 16),
      g: parseInt(h[1] + h[1], 16),
      b: parseInt(h[2] + h[2], 16),
      a: 1,
    };
  }
  const hex6 = s.match(/^#([0-9a-f]{6})$/i);
  if (hex6) {
    const h = hex6[1];
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: 1,
    };
  }
  const hex8 = s.match(/^#([0-9a-f]{8})$/i);
  if (hex8) {
    const h = hex8[1];
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: parseInt(h.slice(6, 8), 16) / 255,
    };
  }
  const rgbm = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/);
  if (rgbm) {
    return {
      r: Math.max(0, Math.min(255, Number(rgbm[1]))),
      g: Math.max(0, Math.min(255, Number(rgbm[2]))),
      b: Math.max(0, Math.min(255, Number(rgbm[3]))),
      a: rgbm[4] !== undefined ? Math.max(0, Math.min(1, Number(rgbm[4]))) : 1,
    };
  }
  const named = {
    white: { r: 255, g: 255, b: 255, a: 1 },
    black: { r: 0, g: 0, b: 0, a: 1 },
    yellow: { r: 255, g: 255, b: 0, a: 1 },
    red: { r: 255, g: 0, b: 0, a: 1 },
    gray: { r: 128, g: 128, b: 128, a: 1 },
    grey: { r: 128, g: 128, b: 128, a: 1 },
  };
  return named[s] || null;
}

function compositeOver(fg, bg) {
  const a = fg.a ?? 1;
  if (a >= 0.999 || !bg) return { r: fg.r, g: fg.g, b: fg.b };
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
  };
}

export function wcagContrastRatio(rgbA, rgbB) {
  if (!rgbA || !rgbB) return null;
  const relLum = ({ r, g, b }) => {
    const ch = [r, g, b].map((v) => {
      const s = Math.max(0, Math.min(255, v)) / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };
  const l1 = relLum(rgbA);
  const l2 = relLum(rgbB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return Number(((hi + 0.05) / (lo + 0.05)).toFixed(2));
}

function rgbToHex(rgb) {
  if (!rgb) return null;
  const h = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${h(rgb.r)}${h(rgb.g)}${h(rgb.b)}`;
}

function detectVideoViewport(raw) {
  const s = String(raw || "");
  // Look for explicit __KINO_RENDER__ or canvas/CSS dimensions
  const kinoW = s.match(/__KINO_RENDER__[\s\S]{0,400}\bwidth\s*:\s*(\d{3,4})\b/);
  const kinoH = s.match(/__KINO_RENDER__[\s\S]{0,400}\bheight\s*:\s*(\d{3,4})\b/);
  if (kinoW && kinoH) {
    return { width: Number(kinoW[1]), height: Number(kinoH[1]) };
  }
  const whAttr = s.match(/<canvas[^>]*\bwidth\s*=\s*["']?(\d{3,4})["']?[^>]*\bheight\s*=\s*["']?(\d{3,4})["']?/i);
  if (whAttr) {
    return { width: Number(whAttr[1]), height: Number(whAttr[2]) };
  }
  if (/aspect-ratio\s*:\s*9\s*\/\s*16|1080\s*[x×]\s*1920|width\s*:\s*1080px[\s\S]{0,160}height\s*:\s*1920px/i.test(s)) {
    return { width: 1080, height: 1920 };
  }
  if (/width\s*:\s*390px[\s\S]{0,160}height\s*:\s*844px/i.test(s)) {
    return { width: 390, height: 844 };
  }
  if (/aspect-ratio\s*:\s*16\s*\/\s*9|1920\s*[x×]\s*1080/i.test(s)) {
    return { width: 1920, height: 1080 };
  }
  return { width: 1080, height: 1920 };
}

function parseLengthFraction(valStr, axisPx) {
  const v = String(valStr || "").trim().toLowerCase();
  const pct = v.match(/^(-?[\d.]+)\s*(?:%|vh|vw)$/);
  if (pct) return Number(pct[1]) / 100;
  const px = v.match(/^(-?[\d.]+)\s*px$/);
  if (px && axisPx > 0) return Number(px[1]) / axisPx;
  if (v === "0") return 0;
  return null;
}

function parseDecls(declText) {
  const map = {};
  for (const part of String(declText || "").split(";")) {
    const colon = part.indexOf(":");
    if (colon <= 0) continue;
    const prop = part.slice(0, colon).trim().toLowerCase();
    const val = part.slice(colon + 1).replace(/!important/gi, "").trim();
    if (prop && val) map[prop] = val;
  }
  return map;
}

function extractColorFromBackground(bgVal) {
  const s = String(bgVal || "").trim();
  const hexMatch = s.match(/#[0-9a-f]{3,8}\b/i);
  if (hexMatch) return parseCssColorRgb(hexMatch[0]);
  const rgbMatch = s.match(/rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+(?:\s*,\s*[\d.]+)?\s*\)/i);
  if (rgbMatch) return parseCssColorRgb(rgbMatch[0]);
  return parseCssColorRgb(s);
}

/**
 * Evaluates the 4 pure-MIT 9:16 / short-video composition readability rules statically
 * on HTML/CSS video-skill source files.
 */
export function analyzeVideoCompositionStatic(filePath, raw, { viewport } = {}) {
  const findings = [];
  const clean = stripCommentsShallow(String(raw || ""));
  const vp = viewport && viewport.width && viewport.height ? viewport : detectVideoViewport(clean);
  const isVertical = vp.height > vp.width;
  const shortEdge = Math.min(vp.width, vp.height);
  const minFontPx = Number((shortEdge * 0.019).toFixed(2));

  // Collect style rules from <style> blocks + CSS files + inline style="..."
  const blocks = [];
  const isCssOnly = /\.css$/i.test(filePath);
  if (isCssOnly) {
    const ruleRe = /([^{}@][^{}]*?)\{([^{}]+)\}/g;
    let m;
    while ((m = ruleRe.exec(clean)) !== null) {
      blocks.push({ selector: m[1].trim(), decls: parseDecls(m[2]), index: m.index, isTextish: true });
    }
  } else {
    const styleTagRe = /<style[^>]*>([\s\S]*?)<\/style>/gi;
    let sm;
    while ((sm = styleTagRe.exec(clean)) !== null) {
      const styleBody = sm[1];
      const baseIdx = sm.index + sm[0].indexOf(styleBody);
      const ruleRe = /([^{}@][^{}]*?)\{([^{}]+)\}/g;
      let rm;
      while ((rm = ruleRe.exec(styleBody)) !== null) {
        blocks.push({ selector: rm[1].trim(), decls: parseDecls(rm[2]), index: baseIdx + rm.index, isTextish: true });
      }
    }
    const inlineRe = /<([a-z0-9-]+)([^>]*?)\bstyle\s*=\s*(['"])([\s\S]*?)\3([^>]*)>/gi;
    let im;
    while ((im = inlineRe.exec(clean)) !== null) {
      const tag = im[1].toLowerCase();
      const attrs = `${im[2]} ${im[5]}`;
      if (/aria-hidden\s*=\s*['"]true['"]/i.test(attrs)) continue;
      if (["canvas", "svg", "video", "img", "script", "link", "meta"].includes(tag)) continue;
      const clsMatch = attrs.match(/\b(?:class|id)\s*=\s*['"]([^'"]+)['"]/i);
      const label = clsMatch ? `${tag}.${clsMatch[1].trim().split(/\s+/)[0]}` : tag;
      blocks.push({ selector: label, decls: parseDecls(im[4]), index: im.index, isTextish: true, inlineTag: tag });
    }
  }

  // Detect default canvas/page background for contrast fallback
  let pageBg = null;
  for (const b of blocks) {
    if (/^(?:html|body|:root|\.stage|#stage|\.canvas-wrap)$/i.test(b.selector)) {
      const bg = extractColorFromBackground(b.decls["background-color"] || b.decls.background);
      if (bg && (bg.a ?? 1) >= 0.85) pageBg = bg;
    }
  }

  const TEXT_CTA_SEL_RE = /\b(h[1-6]|p|span|a|button|cta|title|headline|subtitle|subhead|caption|copy|label|badge|pill|card|text|footer|header|overlay|toast|banner|hook)\b/i;
  const IGNORE_SEL_RE = /\b(sr-only|visually-hidden|debug|canvas|bg|backdrop|stage|video|vignette|grid|glow|orb)\b/i;

  let checkedSafeZone = false;
  let checkedFont = false;
  let checkedContrast = false;
  let checkedCoverage = false;

  for (const b of blocks) {
    const sel = b.selector;
    if (!sel || /^(?:html|body|:root|\*|@)/i.test(sel)) continue;
    const isIgnored = IGNORE_SEL_RE.test(sel) && !TEXT_CTA_SEL_RE.test(sel);
    if (isIgnored) continue;
    const isTextOrCta = Boolean(b.inlineTag) || TEXT_CTA_SEL_RE.test(sel) || Boolean(b.decls["font-size"] || b.decls.color);
    if (!isTextOrCta) continue;

    const line = findLineNumber(clean, b.index);
    const decls = b.decls;

    // 1. 9:16 Safe Zone check (vertical viewports only)
    if (isVertical && (decls.position === "absolute" || decls.position === "fixed" || decls.top !== undefined || decls.bottom !== undefined || decls.right !== undefined)) {
      checkedSafeZone = true;
      const topFrac = parseLengthFraction(decls.top, vp.height);
      const bottomFrac = parseLengthFraction(decls.bottom, vp.height);
      const rightFrac = parseLengthFraction(decls.right, vp.width);
      if (topFrac !== null && topFrac >= 0 && topFrac < 0.08 && !/inset\s*:\s*0/.test(JSON.stringify(decls))) {
        findings.push({
          rule: "VIDEO_SAFE_ZONE_VIOLATION",
          severity: "error",
          file: filePath,
          line,
          zone: "top_8pct",
          message: `9:16 safe-zone violation on "${sel}": top=${decls.top} (${(topFrac * 100).toFixed(1)}%) falls inside top 8% platform status bar zone.`,
          fix: `Move "${sel}" down to at least top: 8% (>= ${Math.ceil(vp.height * 0.08)}px on ${vp.width}x${vp.height}).`,
        });
      }
      if (bottomFrac !== null && bottomFrac >= 0 && bottomFrac < 0.10) {
        findings.push({
          rule: "VIDEO_SAFE_ZONE_VIOLATION",
          severity: "error",
          file: filePath,
          line,
          zone: "bottom_10pct",
          message: `9:16 safe-zone violation on "${sel}": bottom=${decls.bottom} (${(bottomFrac * 100).toFixed(1)}%) falls inside bottom 10% caption/comment overlay zone.`,
          fix: `Raise "${sel}" to at least bottom: 10% (>= ${Math.ceil(vp.height * 0.10)}px on ${vp.width}x${vp.height}).`,
        });
      }
      if (
        rightFrac !== null &&
        rightFrac >= 0 &&
        rightFrac < 0.14 &&
        ((bottomFrac !== null && bottomFrac >= 0.10 && bottomFrac <= 0.55) ||
          (topFrac !== null && topFrac >= 0.45 && topFrac <= 0.90))
      ) {
        findings.push({
          rule: "VIDEO_SAFE_ZONE_VIOLATION",
          severity: "error",
          file: filePath,
          line,
          zone: "right_interaction_rail",
          message: `9:16 safe-zone violation on "${sel}": right=${decls.right} falls inside the right-hand 14% like/comment/share button rail.`,
          fix: `Keep visible text and CTAs at least 14% (${Math.ceil(vp.width * 0.14)}px) clear of the right edge in the middle-lower rail.`,
        });
      }
    }

    // 2. Minimum readable font size gate (< 1.9% short edge)
    if (decls["font-size"]) {
      const fpx = decls["font-size"].match(/^([\d.]+)\s*px$/i);
      if (fpx) {
        const sizePx = Number(fpx[1]);
        if (sizePx > 0) {
          checkedFont = true;
          if (sizePx < minFontPx) {
            findings.push({
              rule: "VIDEO_MIN_FONT_SIZE",
              severity: "error",
              file: filePath,
              line,
              font_size_px: sizePx,
              min_required_px: minFontPx,
              message: `Text on "${sel}" uses font-size ${sizePx}px, below the 1.9% short-edge legibility gate (${minFontPx}px for ${vp.width}x${vp.height}).`,
              fix: `Increase font-size on "${sel}" to at least ${Math.ceil(minFontPx)}px so copy stays legible on mobile screens.`,
            });
          }
        }
      }
    }

    // 3. Foreground text coverage ceiling (> 35% of viewport)
    const isExplicitTextBox = TEXT_CTA_SEL_RE.test(sel) || Boolean(decls["font-size"]);
    if (decls.width && decls.height && isExplicitTextBox) {
      const wf = parseLengthFraction(decls.width, vp.width);
      const hf = parseLengthFraction(decls.height, vp.height);
      if (wf !== null && hf !== null && wf > 0 && hf > 0 && (TEXT_CTA_SEL_RE.test(sel) || !(wf >= 0.99 && hf >= 0.99))) {
        checkedCoverage = true;
        const areaRatio = Math.min(1, wf) * Math.min(1, hf);
        if (areaRatio > 0.35) {
          findings.push({
            rule: "VIDEO_TEXT_COVERAGE_OVERFLOW",
            severity: "error",
            file: filePath,
            line,
            coverage_ratio: Number(areaRatio.toFixed(3)),
            max_ratio: 0.35,
            message: `Foreground text container "${sel}" covers ${(areaRatio * 100).toFixed(1)}% of the frame (> 35% subject-occlusion limit).`,
            fix: `Tighten copy and constrain "${sel}" bounding area to <= 35% of the canvas so the 3D/visual subject remains unobstructed.`,
          });
        }
      }
    }

    // 4. WCAG text-vs-background contrast warning (< 4.5:1 normal, < 3.0:1 large)
    if (decls.color) {
      const fgRaw = parseCssColorRgb(decls.color);
      const localBgRaw = extractColorFromBackground(decls["background-color"] || decls.background);
      const bgEffective = localBgRaw
        ? compositeOver(localBgRaw, pageBg || { r: 12, g: 14, b: 18 })
        : pageBg;
      if (fgRaw && bgEffective) {
        checkedContrast = true;
        const fgEffective = compositeOver(fgRaw, bgEffective);
        const fpxMatch = String(decls["font-size"] || "").match(/^([\d.]+)\s*px$/i);
        const fontSizePx = fpxMatch ? Number(fpxMatch[1]) : 18;
        const fontWeight = Number(decls["font-weight"]) || (/bold/i.test(String(decls["font-weight"] || "")) ? 700 : 400);
        const isLarge = fontSizePx >= 24 || (fontSizePx >= 18.66 && fontWeight >= 700);
        const requiredRatio = isLarge ? 3.0 : 4.5;
        const ratio = wcagContrastRatio(fgEffective, bgEffective);
        if (ratio !== null && ratio < requiredRatio) {
          findings.push({
            rule: "VIDEO_TEXT_CONTRAST_LOW",
            severity: "warn",
            file: filePath,
            line,
            contrast_ratio: ratio,
            required_ratio: requiredRatio,
            fg_hex: rgbToHex(fgEffective),
            bg_hex: rgbToHex(bgEffective),
            message: `Low text contrast on "${sel}": ${ratio}:1 (${rgbToHex(fgEffective)} on ${rgbToHex(bgEffective)}) is below WCAG ${requiredRatio}:1${isLarge ? " (large text)" : ""}.`,
            fix: `Increase text/background contrast on "${sel}" to >= ${requiredRatio}:1 or add a darker frosted scrim behind the copy.`,
          });
        }
      }
    }
  }

  return {
    viewport: vp,
    is_vertical: isVertical,
    min_font_px: minFontPx,
    checked: {
      safe_zone: checkedSafeZone,
      min_font_size: checkedFont,
      text_coverage: checkedCoverage,
      text_contrast: checkedContrast,
    },
    findings,
  };
}

/**
 * Runs 10 deterministic static checks on an array of `{ path, content }` source files.
 * Safe for both Node CLI and Cloudflare Worker (pure string analysis).
 */
export function analyzeSourceFiles(files = [], { framework = "auto", renderer = "auto" } = {}) {
  const findings = [];
  const passedChecks = new Set();

  const list = Array.isArray(files) ? files : [];
  const joinedAll = list.map((f) => String(f?.content || "")).join("\n");
  const resolvedFramework =
    framework && framework !== "auto"
      ? framework
      : list.some((f) => /\.vue$/i.test(f.path || ""))
        ? "vue3"
        : list.some((f) => /next\.config\.|\/app\/.*page\.(tsx|jsx|js)$/i.test(f.path || "")) ||
            /\bfrom\s+['"]next\//.test(joinedAll)
          ? "nextjs-app-router"
          : list.some((f) => /\.(tsx|jsx)$/i.test(f.path || ""))
            ? "vite-react"
            : joinedAll.includes("__KINO_RENDER__")
              ? "video-skill"
              : "vanilla-html";

  let hasAnyGpuCode = false;
  let hasAnyDispose = false;
  let hasAnyRaf = false;
  let hasAnyCancelRaf = false;
  let hasAnyDpr = false;
  let hasAnyDprClamp = false;
  let hasAnyCompute = false;
  let hasAnyWebGpuGuard = false;
  let hasAnyCdnLeak = false;
  let hasAnyAnimatorKit = false;
  let hasAnyKinoRender = false;
  let hasAnyVueProxyIssue = false;

  const projectHasRendererDispose = list.some((f) => {
    const c = stripCommentsShallow(String(f?.content || ""));
    return (
      /\b(?:renderer|gpuRenderer|webglRenderer|glRenderer|ctxRenderer)\s*\??\.\s*dispose\s*(?:\?\.)?\s*\(/.test(c) ||
      /\bdisposeMotion3DResources\s*\(/.test(c) ||
      /\bdisposeRenderer\s*\(/.test(c) ||
      /\bloseContext\s*\(/.test(c) ||
      /\bdeleteProgram\s*\(/.test(c)
    );
  });

  for (const file of list) {
    const filePath = String(file?.path || "snippet.tsx");
    const raw = String(file?.content || "");
    const clean = stripCommentsShallow(raw);
    const ext = (filePath.match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase();
    const isCode = ["js", "mjs", "cjs", "ts", "tsx", "jsx", "vue", "html", "htm"].includes(ext) || !ext;
    const isPkgJson = /(^|\/)package\.json$/i.test(filePath);
    const isVideoSkillTemplate =
      resolvedFramework === "video-skill" || ((ext === "html" || ext === "htm") && /__KINO_RENDER__/.test(clean));

    // Rule 9: Non-MIT @animatorkit/editor license compliance check (package.json raw + code comment-stripped)
    const akTarget = isPkgJson ? raw : clean;
    const akMatch = akTarget.match(/@animatorkit\/editor/i);
    if (akMatch) {
      hasAnyAnimatorKit = true;
      findings.push({
        rule: "NON_MIT_ANIMATORKIT_IMPORT",
        severity: "error",
        file: filePath,
        line: findLineNumber(akTarget, akMatch.index),
        message: "Commercial non-MIT package '@animatorkit/editor' detected. Motion3D only permits pure MIT 'animejs' (^5.0.1) + 'animejs/adapters/three'.",
        fix: "Remove '@animatorkit/editor' and use pure MIT `import { animate, createTimeline, engine } from 'animejs'` with `import { getInstances } from 'animejs/adapters/three'`.",
      });
    }

    if (isPkgJson || !isCode) continue;

    // Rule 6: External CDN leak check (comment-stripped so docs/comments don't false-positive)
    for (const { re, host } of EXTERNAL_CDN_PATTERNS) {
      const m = clean.match(re);
      if (m) {
        hasAnyCdnLeak = true;
        findings.push({
          rule: "EXTERNAL_CDN_LEAK",
          severity: "error",
          file: filePath,
          line: findLineNumber(clean, m.index),
          message: `External CDN reference (${host}) found — breaks offline/China builds and violates Motion3D self-hosted discipline.`,
          fix: `Install dependencies via npm (\`three@0.187.0\`) or self-host local assets instead of loading from ${host}.`,
        });
      }
    }

    const usesGpu =
      /\b(WebGLRenderer|WebGPURenderer|THREE\.|three\/webgpu|three\/tsl|getContext\s*\(\s*['"]webgl2?['"]|ShaderMaterial|MeshStandardMaterial|BufferGeometry)\b/.test(
        clean
      );
    const usesClientHooksOrRenderer =
      /\b(useEffect|useRef|useState|useLayoutEffect)\s*\(/.test(clean) ||
      /\bnew\s+(?:THREE\.)?(WebGLRenderer|WebGPURenderer)\s*\(/.test(clean) ||
      /getContext\s*\(\s*['"]webgl2?['"]/.test(clean) ||
      /\b(requestAnimationFrame|ResizeObserver|IntersectionObserver)\b/.test(clean) ||
      (/\.(tsx|jsx)$/i.test(filePath) && usesGpu);

    if (usesGpu) hasAnyGpuCode = true;

    // Rule 1a: Next.js App Router missing 'use client' (skip pure math/color helper modules without DOM/renderer/hooks)
    const isNextClientCandidate =
      resolvedFramework === "nextjs-app-router" &&
      ["tsx", "jsx", "ts", "js"].includes(ext) &&
      !/(^|\/)(next\.config|middleware|route)\./i.test(filePath) &&
      usesClientHooksOrRenderer;

    if (isNextClientCandidate && !isNextClientComponent(raw)) {
      findings.push({
        rule: "NEXT_MISSING_USE_CLIENT",
        severity: "error",
        file: filePath,
        line: 1,
        message: "Next.js App Router component uses Three.js renderer/WebGL or React client hooks without a top-level `'use client'` directive.",
        fix: "Add `'use client';` as line 1 of this file and wrap `dynamic(..., { ssr: false })` inside a Client Component.",
      });
    }

    // Rule 1b: Next.js 15/16 App Router `dynamic(..., { ssr: false })` inside a Server Component
    if (
      resolvedFramework === "nextjs-app-router" &&
      ["tsx", "jsx", "ts", "js"].includes(ext) &&
      !isNextClientComponent(raw)
    ) {
      const dynSsrMatch = clean.match(/\bdynamic\s*\([\s\S]{0,400}\bssr\s*:\s*false\b/);
      if (dynSsrMatch) {
        findings.push({
          rule: "NEXT_DYNAMIC_SSR_FALSE_IN_RSC",
          severity: "error",
          file: filePath,
          line: findLineNumber(clean, dynSsrMatch.index),
          message: "`dynamic(..., { ssr: false })` is not allowed in Next.js 15/16 App Router Server Components (`next build` fails).",
          fix: "Move `dynamic(..., { ssr: false })` into a dedicated `'use client'` wrapper (e.g. `Motion3DStageClient.tsx`) and import that wrapper from `app/page.tsx`.",
        });
      }
    }

    // Rule 2: Top-level SSR-unsafe window/document access (assignments AND bare top-level calls; strictly O(N))
    if (["nextjs-app-router", "vite-react", "vue3"].includes(resolvedFramework) && ["tsx", "jsx", "ts", "js"].includes(ext)) {
      const topWindowRe =
        /^(?:export[ \t]+)?(?:(?:const|let|var)[ \t]+[A-Za-z0-9_$]+[ \t]*=[^\n;]*\b(window|document)\.[A-Za-z0-9_$]+|(window|document)\.[A-Za-z0-9_$]+[ \t]*(?:\(|=))/gm;
      let tm;
      while ((tm = topWindowRe.exec(clean)) !== null) {
        const globalName = tm[1] || tm[2];
        const lineEnd = clean.indexOf("\n", tm.index);
        const lineText = clean.slice(tm.index, lineEnd === -1 ? clean.length : lineEnd);
        const prevSlice = clean.slice(Math.max(0, tm.index - 120), tm.index);
        const hasGuard =
          /typeof\s+(window|document)\s*!==\s*['"]undefined['"]/.test(lineText) ||
          /typeof\s+(window|document)\s*!==\s*['"]undefined['"]/.test(prevSlice);
        if (!hasGuard) {
          findings.push({
            rule: "SSR_UNSAFE_GLOBAL_ACCESS",
            severity: "error",
            file: filePath,
            line: findLineNumber(clean, tm.index),
            message: `Top-level access to \`${globalName}\` will crash SSR/hydration in ${resolvedFramework}.`,
            fix: `Move \`${globalName}\` access inside \`useEffect\` / \`onMounted\` or guard with \`typeof ${globalName} !== 'undefined'\`.`,
          });
        }
      }
    }

    // Rule 3: Missing WebGL/WebGPU renderer dispose() — strictly linear O(N) match (zero ReDoS backtracking)
    const rendererCtorMatch = clean.match(/\bnew\s+(?:THREE\.)?(WebGLRenderer|WebGPURenderer)\s*\(/);
    const createsWebglCtx = /getContext\s*\(\s*['"]webgl2?['"]/.test(clean);
    const createsRenderer = Boolean(rendererCtorMatch) || createsWebglCtx;
    let rendererVar = null;
    if (rendererCtorMatch) {
      const lineStart = clean.lastIndexOf("\n", rendererCtorMatch.index) + 1;
      const linePrefix = clean.slice(lineStart, rendererCtorMatch.index);
      const lhsMatch = linePrefix.match(/(?:(?:const|let|var)\s+)?([A-Za-z0-9_$]+)\s*=\s*$/);
      if (lhsMatch && !["new", "return"].includes(lhsMatch[1])) {
        rendererVar = lhsMatch[1];
      }
    }

    const fileHasRendererDispose =
      /\b(?:renderer|gpuRenderer|webglRenderer|glRenderer|ctxRenderer|r)\s*\??\.\s*dispose\s*(?:\?\.)?\s*\(/.test(clean) ||
      (rendererVar ? new RegExp(`\\b${rendererVar}\\s*\\??\\.\\s*dispose\\s*(?:\\?\\.)?\\s*\\(`).test(clean) : false) ||
      /\bdisposeMotion3DResources\s*\(/.test(clean) ||
      /\bdisposeRenderer\s*\(/.test(clean) ||
      /\bloseContext\s*\(/.test(clean) ||
      /\bdeleteProgram\s*\(/.test(clean);

    const isFactoryReturningRenderer =
      ["ts", "js", "mjs"].includes(ext) &&
      rendererVar &&
      new RegExp(`\\breturn\\s+(?:${rendererVar}\\b|\\{[^}]{0,200}\\b${rendererVar}\\b)`).test(clean) &&
      projectHasRendererDispose;

    if (fileHasRendererDispose) hasAnyDispose = true;
    if (createsRenderer && !fileHasRendererDispose && !isVideoSkillTemplate && !isFactoryReturningRenderer) {
      const rm = clean.match(/\bnew\s+(?:THREE\.)?(WebGLRenderer|WebGPURenderer)\s*\(|getContext\s*\(\s*['"]webgl2?['"]/);
      findings.push({
        rule: "MISSING_WEBGL_DISPOSE",
        severity: "error",
        file: filePath,
        line: findLineNumber(clean, rm ? rm.index : 0),
        message: "GPU renderer/WebGL context is created without `renderer.dispose()` / `disposeMotion3DResources()` cleanup — SPA route switches will leak contexts ('Too many active WebGL contexts').",
        fix: "In unmount/cleanup, traverse scene to dispose geometries, materials, textures & render targets, cancel rAF, and call `renderer.dispose()`.",
      });
    }

    // Rule 4: Missing requestAnimationFrame / setAnimationLoop cleanup
    const usesRaf = /\brequestAnimationFrame\s*\(/.test(clean);
    const cancelsRaf = /\bcancelAnimationFrame\s*\(/.test(clean);
    const usesAnimLoop = /\.setAnimationLoop\s*\(\s*(?!null\b)/.test(clean);
    const clearsAnimLoop = /\.setAnimationLoop\s*\(\s*null\s*\)/.test(clean);
    if (usesRaf || usesAnimLoop) hasAnyRaf = true;
    if (cancelsRaf || clearsAnimLoop) hasAnyCancelRaf = true;
    if (usesRaf && !cancelsRaf && resolvedFramework !== "vanilla-html" && !isVideoSkillTemplate) {
      const m = clean.match(/\brequestAnimationFrame\s*\(/);
      findings.push({
        rule: "MISSING_RAF_CLEANUP",
        severity: "warn",
        file: filePath,
        line: findLineNumber(clean, m ? m.index : 0),
        message: "`requestAnimationFrame` is started without matching `cancelAnimationFrame` in component cleanup.",
        fix: "Store the rAF ID and call `cancelAnimationFrame(rafId)` inside `useEffect` return / `onBeforeUnmount`.",
      });
    }
    if (usesAnimLoop && !clearsAnimLoop && resolvedFramework !== "vanilla-html" && !isVideoSkillTemplate) {
      const m = clean.match(/\.setAnimationLoop\s*\(/);
      findings.push({
        rule: "MISSING_RAF_CLEANUP",
        severity: "warn",
        file: filePath,
        line: findLineNumber(clean, m ? m.index : 0),
        message: "`renderer.setAnimationLoop(fn)` is set without calling `renderer.setAnimationLoop(null)` on unmount.",
        fix: "Call `renderer.setAnimationLoop(null)` before `renderer.dispose()` during cleanup.",
      });
    }

    // Rule 5: Unclamped devicePixelRatio
    const dprRe = /\b(?:window\.)?devicePixelRatio\b/g;
    if (dprRe.test(clean)) {
      hasAnyDpr = true;
      const clamped =
        /Math\.min\s*\([^)]{0,80}devicePixelRatio[^)]{0,40},\s*[12](?:\.\d+)?\s*\)|Math\.min\s*\(\s*[12](?:\.\d+)?\s*,[^)]{0,80}devicePixelRatio/.test(
          clean
        );
      if (clamped) {
        hasAnyDprClamp = true;
      } else {
        const m = clean.match(/\b(?:window\.)?devicePixelRatio\b/);
        findings.push({
          rule: "MISSING_DPR_CLAMP",
          severity: "warn",
          file: filePath,
          line: findLineNumber(clean, m ? m.index : 0),
          message: "`devicePixelRatio` is used without clamping to <= 2 (3x mobile screens render 9x pixels and throttle to <20fps).",
          fix: "Clamp DPR with `Math.min(window.devicePixelRatio || 1, 2)`.",
        });
      }
    }

    // Rule 7: WebGPU Compute / Storage without isWebGPUBackend WebGL2 fallback guard (catches Fn()().compute(N) too)
    const computeMatch = clean.match(/(?:\)|[A-Za-z0-9_$])\.compute(?:Async)?\s*\(|\bStorageBufferAttribute\b|\bstorage\s*\(/);
    if (computeMatch) {
      hasAnyCompute = true;
      const hasGuard =
        /\bisWebGPUBackend\b/.test(clean) ||
        /\bnavigator\.gpu\b/.test(clean) ||
        /\bforceWebGL\b/.test(clean);
      if (hasGuard) {
        hasAnyWebGpuGuard = true;
      } else {
        findings.push({
          rule: "COMPUTE_WITHOUT_WEBGPU_GUARD",
          severity: "error",
          file: filePath,
          line: findLineNumber(clean, computeMatch.index),
          message: "WebGPU Compute/Storage API is called without an `isWebGPUBackend` / `navigator.gpu` WebGL2 fallback branch (will crash Safari/Firefox/older GPUs).",
          fix: "Guard compute passes with `if (renderer.backend?.isWebGPUBackend) { ... } else { /* WebGL2 fallback */ }`.",
        });
      }
    }

    // Rule 11: Vue 3 wrapping Three.js / Renderer inside Proxy-creating ref()/reactive() (direct or object literal)
    if (ext === "vue" || resolvedFramework === "vue3") {
      const vueThreeMatch = clean.match(
        /\b(?:ref|reactive)\s*(?:<[^>]{1,60}>)?\s*\(\s*(?:\{[^}]{0,200}\b)?new\s+(?:THREE\.[A-Za-z0-9_$]+|WebG[LP]URenderer)\b/
      );
      if (vueThreeMatch) {
        hasAnyVueProxyIssue = true;
        findings.push({
          rule: "VUE_REACTIVE_THREE_OBJECT",
          severity: "error",
          file: filePath,
          line: findLineNumber(clean, vueThreeMatch.index),
          message: "Wrapping a Three.js object or renderer in Vue `ref()`/`reactive()` creates a deep Proxy that breaks WebGL/WebGPU private fields and kills 60fps performance.",
          fix: "Store Three.js scenes, meshes, cameras, and renderers in plain `let` variables or `shallowRef()` / `markRaw()` instead of `ref()`/`reactive()`.",
        });
      }
    }

    // Rule 8: Vanilla HTML file:// ESM / shader warning (informational warning)
    if ((ext === "html" || ext === "htm") && /<script[^>]+type\s*=\s*['"]module['"]/i.test(raw)) {
      findings.push({
        rule: "FILE_PROTOCOL_RISK",
        severity: "info",
        file: filePath,
        line: findLineNumber(raw, raw.search(/<script[^>]+type\s*=\s*['"]module['"]/i)),
        message: "HTML uses `<script type=\"module\">` — serve over local HTTP (`npx serve .`), NEVER double-click via `file://` (CORS blocks ES modules & shaders).",
        fix: "Preview locally with `npx serve .` or `python3 -m http.server 8080`.",
      });
    }

    // Rule 10: Video Skill seek(t) determinism check + 9:16 composition & safe-zone lint
    if (/__KINO_RENDER__/.test(clean) || resolvedFramework === "video-skill") {
      hasAnyKinoRender = true;
      const seekIdx = clean.search(/\bseek\s*(?:\(|:\s*(?:async\s*)?(?:function|\())/);
      if (seekIdx >= 0) {
        const seekSlice = clean.slice(seekIdx, seekIdx + 2500);
        const nonDetMatch = seekSlice.match(/\b(Date\.now|performance\.now|Math\.random)\s*\(/);
        if (nonDetMatch) {
          findings.push({
            rule: "VIDEO_NONDETERMINISTIC_SEEK",
            severity: "error",
            file: filePath,
            line: findLineNumber(clean, seekIdx + nonDetMatch.index),
            message: `Non-deterministic call \`${nonDetMatch[1]}()\` found inside \`seek(t)\` — breaks frame-exact \`max_diff === 0\` MP4 rendering.`,
            fix: "Drive all animation purely from parameter `t` (or use `animejs@5` with `engine.useDefaultMainLoop = false; timeline.seek(t * 1000); engine.update(t * 1000)`).",
          });
        }
      }
      if (["html", "htm", "css"].includes(ext) || resolvedFramework === "video-skill") {
        const comp = analyzeVideoCompositionStatic(filePath, raw);
        for (const vf of comp.findings) findings.push(vf);
      }
    }
  }

  // Record passed checks for clear positive verification signal
  if (!hasAnyAnimatorKit) passedChecks.add("MIT_LICENSE_CLEAN");
  if (!hasAnyCdnLeak) passedChecks.add("ZERO_EXTERNAL_CDN");
  if (!hasAnyGpuCode || hasAnyDispose || resolvedFramework === "video-skill") passedChecks.add("WEBGL_RESOURCE_DISPOSE");
  if (!hasAnyRaf || hasAnyCancelRaf || resolvedFramework === "vanilla-html" || resolvedFramework === "video-skill") passedChecks.add("RAF_CLEANUP");
  if (!hasAnyDpr || hasAnyDprClamp) passedChecks.add("MOBILE_DPR_CLAMP");
  if (!hasAnyCompute || hasAnyWebGpuGuard) passedChecks.add("WEBGPU_FALLBACK_GUARD");
  if (
    resolvedFramework !== "nextjs-app-router" ||
    !findings.some(
      (f) =>
        f.rule === "NEXT_MISSING_USE_CLIENT" ||
        f.rule === "NEXT_DYNAMIC_SSR_FALSE_IN_RSC" ||
        f.rule === "SSR_UNSAFE_GLOBAL_ACCESS"
    )
  ) {
    passedChecks.add("SSR_SAFE_BOUNDARY");
  }
  if (resolvedFramework === "vue3" && !hasAnyVueProxyIssue) {
    passedChecks.add("VUE_PROXY_SAFE");
  }
  if (!hasAnyKinoRender || !findings.some((f) => f.rule === "VIDEO_NONDETERMINISTIC_SEEK")) {
    passedChecks.add("DETERMINISTIC_SEEK");
  }
  const videoLintRules = new Set([
    "VIDEO_SAFE_ZONE_VIOLATION",
    "VIDEO_MIN_FONT_SIZE",
    "VIDEO_TEXT_COVERAGE_OVERFLOW",
    "VIDEO_TEXT_CONTRAST_LOW",
  ]);
  const videoLintFindings = findings.filter((f) => videoLintRules.has(f.rule));
  if (hasAnyKinoRender || resolvedFramework === "video-skill") {
    if (!videoLintFindings.some((f) => f.rule === "VIDEO_SAFE_ZONE_VIOLATION")) passedChecks.add("VIDEO_9_16_SAFE_ZONE");
    if (!videoLintFindings.some((f) => f.rule === "VIDEO_MIN_FONT_SIZE")) passedChecks.add("VIDEO_MIN_FONT_SIZE");
    if (!videoLintFindings.some((f) => f.rule === "VIDEO_TEXT_COVERAGE_OVERFLOW")) passedChecks.add("VIDEO_TEXT_COVERAGE");
    if (!videoLintFindings.some((f) => f.rule === "VIDEO_TEXT_CONTRAST_LOW")) passedChecks.add("VIDEO_TEXT_CONTRAST");
  }

  const errorCount = findings.filter((f) => f.severity === "error").length;
  const warningCount = findings.filter((f) => f.severity === "warn").length;
  const infoCount = findings.filter((f) => f.severity === "info").length;

  const videoLintSummary =
    hasAnyKinoRender || resolvedFramework === "video-skill"
      ? {
          status: videoLintFindings.some((f) => f.severity === "error")
            ? "fail"
            : videoLintFindings.some((f) => f.severity === "warn")
              ? "warn"
              : "pass",
          error_count: videoLintFindings.filter((f) => f.severity === "error").length,
          warning_count: videoLintFindings.filter((f) => f.severity === "warn").length,
          issues: videoLintFindings,
        }
      : undefined;

  return {
    ok: errorCount === 0,
    framework: resolvedFramework,
    renderer,
    files_scanned: list.length,
    error_count: errorCount,
    warning_count: warningCount,
    info_count: infoCount,
    passed_checks: [...passedChecks],
    findings,
    ...(videoLintSummary ? { video_lint: videoLintSummary } : {}),
  };
}

/**
 * Builds the structured response for the `get_verify_checklist` MCP tool.
 */
export function buildVerifyChecklist({
  framework = "nextjs-app-router",
  renderer = "auto",
  code_snippet = "",
  file_path = "",
} = {}) {
  const fw = VERIFY_FRAMEWORKS.includes(String(framework || "").toLowerCase())
    ? String(framework).toLowerCase()
    : "nextjs-app-router";
  const ren = VERIFY_RENDERERS.includes(String(renderer || "").toLowerCase())
    ? String(renderer).toLowerCase()
    : "auto";

  const staticChecks = [
    ...(fw === "nextjs-app-router"
      ? [
          {
            id: "NEXT_MISSING_USE_CLIENT",
            check: "3D / WebGL component begins with `'use client'` and `dynamic(..., { ssr: false })` lives inside a `'use client'` wrapper (required in Next.js 15/16 App Router).",
          },
          {
            id: "SSR_UNSAFE_GLOBAL_ACCESS",
            check: "Zero top-level `window`, `document`, or `navigator.gpu` reads during Server Rendering.",
          },
        ]
      : []),
    ...(fw === "vite-react"
      ? [
          {
            id: "STRICTMODE_IDEMPOTENT",
            check: "Async `renderer.init()` guarded with `let disposed = false` so React StrictMode double-mount never leaks a second canvas/context.",
          },
        ]
      : []),
    ...(fw === "vue3"
      ? [
          {
            id: "VUE_LIFECYCLE",
            check: "Initialize inside `onMounted()`, dispose inside `onBeforeUnmount()`, and NEVER wrap Three.js objects/renderers in Vue `ref()` or `reactive()` (use plain `let` or `shallowRef()`/`markRaw()`).",
          },
        ]
      : []),
    ...(fw === "vanilla-html"
      ? [
          {
            id: "HTTP_LOCAL_SERVE",
            check: "Serve over HTTP (`npx serve .` or `python3 -m http.server`) — NEVER open ES-module/GLSL files via `file://`.",
          },
        ]
      : []),
    ...(fw === "video-skill"
      ? [
          {
            id: "DETERMINISTIC_SEEK",
            check: "`window.__KINO_RENDER__.seek(t)` is pure in `t` (`max_diff === 0` across repeated seeks; zero `Date.now()`/`Math.random()`).",
          },
          {
            id: "VIDEO_SAFE_ZONE_VIOLATION",
            check: "On 9:16 vertical layouts (`height > width`), visible text and CTAs stay clear of the top 8% status zone, bottom 10% caption/comment zone, and right 14% interaction rail.",
          },
          {
            id: "VIDEO_MIN_FONT_SIZE",
            check: "Primary visible copy computed `font-size` is >= 1.9% of the short edge (e.g. >= 20.5px on 1080x1920) so text stays legible on phones.",
          },
          {
            id: "VIDEO_TEXT_COVERAGE_OVERFLOW",
            check: "Foreground text container union area stays <= 35% of the frame so copy never obscures the 3D/visual subject.",
          },
          {
            id: "VIDEO_TEXT_CONTRAST_LOW",
            check: "Visible text maintains WCAG contrast >= 4.5:1 (>= 3.0:1 for large text >= 24px or >= 18.66px bold) against its real local background.",
          },
        ]
      : []),
    {
      id: "WEBGL_RESOURCE_DISPOSE",
      check: "Component unmount traverses `scene`, disposes every geometry/material/texture/renderTarget, stops rAF, disconnects observers, and calls `renderer.dispose()`.",
    },
    {
      id: "MOBILE_DPR_CLAMP",
      check: "Clamp pixel ratio with `Math.min(window.devicePixelRatio || 1, 2)` and pause render loop on `document.hidden` / off-screen `IntersectionObserver`.",
    },
    ...(ren === "webgpu-tsl" || ren === "auto"
      ? [
          {
            id: "WEBGPU_FALLBACK_GUARD",
            check: "Compute/Storage passes strictly branch on `Boolean(renderer.backend?.isWebGPUBackend)` with automatic WebGL2 fallback when `navigator.gpu` is unavailable.",
          },
        ]
      : []),
    {
      id: "ZERO_EXTERNAL_CDN",
      check: "Zero external CDN links (jsDelivr, unpkg, Google Fonts) — bundle `three@0.187.0` (and optional pure-MIT `animejs@^5.0.1`) locally.",
    },
    {
      id: "MIT_LICENSE_CLEAN",
      check: "Zero non-MIT `@animatorkit/editor` imports (use pure MIT `animejs` core + `animejs/adapters/three` only).",
    },
  ];

  const runtimeSmokeChecks =
    fw === "video-skill"
      ? [
          "Verify `typeof window.__KINO_RENDER__?.seek === 'function'`.",
          "Capture keyframe at `t = 0`, `t = duration * 0.5`, `t = duration * 0.95`, then seek back to `t = duration * 0.5` and confirm pixel `max_diff === 0`.",
          "Confirm non-blank rendered frames (pixel variance > 0, not solid black or solid white), `0` console/page errors, and `0` external network requests under `--offline`.",
          "Run 9:16 visual lint on sampled keyframes: safe zones (top 8% / bottom 10% / right 14% rail), font size >= 1.9% short edge, foreground text coverage <= 35%, and local WCAG contrast >= 4.5:1 (>= 3.0:1 large).",
          "Emit a single scene-midpoint contact sheet via `--sheet out/sheet.png` (auto-reads `window.__SCENES__` or adapts 6/12/15/30 segments) so agents visually audit the full video in 1 image.",
        ]
      : [
          "0 browser `console.error`, 0 uncaught `pageerror`, and 0 `EXTERNAL_NETWORK_REQUEST` hits under `newContext({ offline: true, serviceWorkers: 'block' })` (`--offline` / `--mobile-qa`).",
          "5-viewport responsive matrix (`1440x900`, `1024x650`, `390x844`, `320x568`, `720x365`): `scrollWidth <= innerWidth`, interactive elements within viewport bounds, zero pairwise DOM overlap `> 1px x 1px` (`DOM_OVERLAP`), `<canvas>` non-empty & synced with container, and `390x844` touch targets `>= 30px` (`MOBILE_TOUCH_TARGET_SMALL`).",
          "`390x844` CDP real touch emulation (`Emulation.setTouchEmulationEnabled` + `Input.dispatchTouchEvent`): single-finger vertical swipe + two-finger pinch-zoom leave 0 console errors, responsive event loop, and live canvas.",
          "Generate a single 3x2 multi-viewport contact sheet via `--sheet out/sheet.png` so agents inspect all breakpoints in 1 compact image.",
          "Route unmount/remount cycle leaves 0 leaked WebGL contexts or runaway rAF callbacks.",
        ];

  let snippetAnalysis = null;
  const trimmedCode = String(code_snippet || "");
  if (trimmedCode.trim()) {
    const capped = trimmedCode.length > 65536 ? trimmedCode.slice(0, 65536) : trimmedCode;
    const defaultName =
      file_path ||
      (fw === "vue3"
        ? "Motion3DStage.vue"
        : fw === "vanilla-html" || fw === "video-skill"
          ? "index.html"
          : "Motion3DStage.tsx");
    snippetAnalysis = analyzeSourceFiles([{ path: defaultName, content: capped }], {
      framework: fw,
      renderer: ren,
    });
  }

  return {
    framework: fw,
    renderer: ren,
    fast_cli_commands: {
      static_scan: `npx motion3d-mcp verify ./src --framework ${fw} --json`,
      smoke_check_url: `npx motion3d-mcp verify ./src --url http://127.0.0.1:3000 --json`,
      mobile_qa_sheet: `npx motion3d-mcp verify ./src --url http://127.0.0.1:3000 --mobile-qa --sheet out/verify-sheet.png --json`,
      ...(fw === "video-skill"
        ? {
            video_determinism: `npx motion3d-mcp verify . --video-skill references/starter-template.html --offline --sheet out/video-sheet.png --json`,
          }
        : {}),
    },
    static_checklist: staticChecks,
    runtime_smoke_checks: runtimeSmokeChecks,
    ...(snippetAnalysis ? { snippet_audit: snippetAnalysis } : {}),
  };
}
