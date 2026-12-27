/**
 * Motion3D Pillar 4 + Route A Universal Verify CLI (`npx motion3d-mcp verify <target>`)
 * ----------------------------------------------------------------------------
 * Works on ANY freeform 3D site, web app, or deterministic HTML-to-MP4 video project:
 *   1. Instant static scan (zero browser dependency) catching 11+ high-signal bugs:
 *      Next.js missing 'use client', SSR globals, missing WebGL dispose(), missing rAF cleanup,
 *      unclamped DPR, external CDN leaks, unguarded WebGPU compute, file:// risk,
 *      non-MIT @animatorkit/editor imports, Vue reactive Three.js, and non-deterministic seek(t).
 *   2. `--offline` (auto-enabled with `--mobile-qa`):
 *      Launches Chromium with `newContext({ offline: true, serviceWorkers: "block" })`, serves
 *      loopback cleanly while intercepting and failing with `EXTERNAL_NETWORK_REQUEST` on any
 *      non-127.0.0.1 / localhost / blob: / data: request.
 *   3. `--mobile-qa` 5-Viewport Matrix + Real CDP Touch Verification:
 *      Inspects `1440x900`, `1024x650`, `390x844`, `320x568`, `720x365` for horizontal overflow,
 *      viewport clipping, pairwise `>1px x 1px` DOM overlap (`DOM_OVERLAP`), `<canvas>` backing
 *      size sync (`CANVAS_SIZE_MISMATCH`), `390x844` touch target `>= 30px` (`MOBILE_TOUCH_TARGET_SMALL`),
 *      plus real `390x844` CDP `Emulation.setTouchEmulationEnabled` + `Input.dispatchTouchEvent`
 *      single-finger vertical swipe & two-finger pinch-zoom!
 *   4. `--sheet <path>` Single Compact Contact Sheet:
 *      - Video Skills (`window.__KINO_RENDER__` / `--video-skill`): captures midpoints of
 *        `window.__SCENES__` (or adaptive 6/12/15/30 equal segments) into 1 timestamp-badged sheet.
 *      - 3D / Web Pages: captures 3x2 (6 viewports/states) into 1 compact contact sheet PNG/JPG.
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { analyzeSourceFiles, VERIFY_FRAMEWORKS } from "./verify-rules.js";

const SKIP_DIRS = new Set([
  "node_modules",
  "vendor",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".git",
  "dist",
  "build",
  "out",
  "coverage",
  ".turbo",
  ".cache",
  ".vercel",
]);

const SCAN_EXTS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".jsx",
  ".vue",
  ".html",
  ".htm",
  ".css",
  ".glsl",
  ".wgsl",
]);

const MAX_SCAN_FILES = 250;
const MAX_SINGLE_FILE_BYTES = 512 * 1024;

function getFlagValue(argv, flag) {
  const idx = argv.indexOf(flag);
  if (idx >= 0 && argv[idx + 1] && !argv[idx + 1].startsWith("--")) {
    return argv[idx + 1];
  }
  return null;
}

export function collectTargetFiles(targetPath) {
  const abs = path.resolve(targetPath);
  if (!fs.existsSync(abs)) {
    throw new Error(`Target path does not exist: ${abs}`);
  }
  const st = fs.statSync(abs);
  const collected = [];

  if (st.isFile()) {
    const content = fs.readFileSync(abs, "utf8");
    return [{ path: path.basename(abs), absPath: abs, content }];
  }

  const walk = (dir) => {
    if (collected.length >= MAX_SCAN_FILES) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (collected.length >= MAX_SCAN_FILES) break;
      if (ent.isSymbolicLink()) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name)) continue;
        walk(full);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (!SCAN_EXTS.has(ext) && ent.name !== "package.json") continue;
        try {
          const fst = fs.statSync(full);
          if (fst.size > MAX_SINGLE_FILE_BYTES) continue;
          const rel = path.relative(abs, full).replace(/\\/g, "/");
          collected.push({ path: rel, absPath: full, content: fs.readFileSync(full, "utf8") });
        } catch {}
      }
    }
  };

  walk(abs);
  return collected;
}

function detectFrameworkFromPackageJson(files) {
  const pkgFile = files.find((f) => f.path === "package.json" || f.path.endsWith("/package.json"));
  if (!pkgFile) return "auto";
  try {
    const pkg = JSON.parse(pkgFile.content);
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    if (deps.next) return "nextjs-app-router";
    if (deps.vue || deps.nuxt) return "vue3";
    if (deps.react || deps["react-dom"]) return "vite-react";
  } catch {}
  return "auto";
}

async function runPythonPlaywrightSmoke({
  url,
  videoSkillUrl,
  viewport = null,
  mobileQa = false,
  offline = false,
  sheetPath = null,
}) {
  const pyCode = String.raw`
import io, json, math, os, re, sys, urllib.error, urllib.request
try:
    from playwright.sync_api import sync_playwright
except Exception as e:
    print(json.dumps({"available": False, "reason": f"python playwright unavailable: {e}"}))
    sys.exit(0)

try:
    from PIL import Image, ImageDraw
    HAS_PIL = True
except Exception:
    HAS_PIL = False

opts = json.loads(sys.argv[1])
mode = opts["mode"]
target_url = opts["target_url"]
vp_arg = opts.get("viewport") or ""
mobile_qa = bool(opts.get("mobile_qa"))
enforce_offline = bool(opts.get("offline")) or mobile_qa
sheet_path = opts.get("sheet_path") or ""

MOBILE_QA_VIEWPORTS = [
    {"label": "1440x900", "width": 1440, "height": 900},
    {"label": "1024x650", "width": 1024, "height": 650},
    {"label": "390x844", "width": 390, "height": 844},
    {"label": "320x568", "width": 320, "height": 568},
    {"label": "720x365", "width": 720, "height": 365},
]

LOCAL_URL_RE = re.compile(r"^https?://(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:/|$)", re.I)
SAFE_INLINE_RE = re.compile(r"^(?:blob:|data:|about:)", re.I)

def parse_viewport(s):
    m = re.match(r"^(\d{3,4})x(\d{3,4})$", s.strip().lower())
    if m:
        return {"width": int(m.group(1)), "height": int(m.group(2))}
    return None

def parse_css_rgba(val):
    if not val:
        return None
    m = re.match(r"rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)", str(val).strip())
    if not m:
        return None
    return (float(m.group(1)), float(m.group(2)), float(m.group(3)), float(m.group(4)) if m.group(4) is not None else 1.0)

def rel_lum(rgb):
    ch = []
    for c in rgb[:3]:
        s = max(0.0, min(255.0, float(c))) / 255.0
        ch.append(s / 12.92 if s <= 0.03928 else ((s + 0.055) / 1.055) ** 2.4)
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.7152 * ch[2]

def wcag_contrast(rgb1, rgb2):
    l1 = rel_lum(rgb1)
    l2 = rel_lum(rgb2)
    hi, lo = max(l1, l2), min(l1, l2)
    return round((hi + 0.05) / (lo + 0.05), 2)

def sample_local_bg_rgb(im, box, fg_rgb):
    if im is None:
        return None
    w_img, h_img = im.size
    x0 = max(0, int(math.floor(box["x"])))
    y0 = max(0, int(math.floor(box["y"])))
    x1 = min(w_img, int(math.ceil(box["x"] + box["width"])))
    y1 = min(h_img, int(math.ceil(box["y"] + box["height"])))
    if x1 <= x0 or y1 <= y0:
        return None
    px_list = []
    pad = 4
    rx0, ry0 = max(0, x0 - pad), max(0, y0 - pad)
    rx1, ry1 = min(w_img, x1 + pad), min(h_img, y1 + pad)
    step_x = max(1, (rx1 - rx0) // 24)
    step_y = max(1, (ry1 - ry0) // 16)
    pix = im.load()
    fg_r, fg_g, fg_b = fg_rgb[:3]
    for yy in range(ry0, ry1, step_y):
        for xx in range(rx0, rx1, step_x):
            p = pix[xx, yy]
            dist = abs(p[0] - fg_r) + abs(p[1] - fg_g) + abs(p[2] - fg_b)
            if dist > 45 or (xx < x0 or xx >= x1 or yy < y0 or yy >= y1):
                px_list.append((p[0], p[1], p[2]))
    if not px_list:
        for yy in range(y0, y1, max(1, (y1 - y0) // 8)):
            for xx in range(x0, x1, max(1, (x1 - x0) // 8)):
                p = pix[xx, yy]
                px_list.append((p[0], p[1], p[2]))
    if not px_list:
        return None
    rs = sorted(p[0] for p in px_list)
    gs = sorted(p[1] for p in px_list)
    bs = sorted(p[2] for p in px_list)
    mid = len(px_list) // 2
    return (rs[mid], gs[mid], bs[mid])

def run_video_composition_lint(page, png_bytes, vp, ts_label):
    vp_w = int(vp["width"])
    vp_h = int(vp["height"])
    is_vertical = vp_h > vp_w
    short_edge = min(vp_w, vp_h)
    min_font_px = round(short_edge * 0.019, 2)

    dom_items = page.evaluate("""() => {
        const out = [];
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        const seen = new Set();
        let node;
        while ((node = walker.nextNode())) {
            const txt = (node.nodeValue || '').trim();
            if (!txt) continue;
            const el = node.parentElement;
            if (!el || seen.has(el)) continue;
            if (el.closest('[aria-hidden="true"], script, style, noscript, template')) continue;
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') < 0.08) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) continue;
            if (r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) continue;
            seen.add(el);
            let bgColor = null;
            let cur = el;
            while (cur && cur !== document.documentElement) {
                const bg = getComputedStyle(cur).backgroundColor;
                if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
                    bgColor = bg;
                    break;
                }
                cur = cur.parentElement;
            }
            if (!bgColor) bgColor = getComputedStyle(document.body).backgroundColor;
            out.push({
                tag: el.tagName.toLowerCase(),
                id: el.id || '',
                cls: typeof el.className === 'string' ? el.className.slice(0, 60) : '',
                text: (el.innerText || txt).trim().slice(0, 60),
                x: Math.max(0, r.left),
                y: Math.max(0, r.top),
                width: Math.min(vw, r.right) - Math.max(0, r.left),
                height: Math.min(vh, r.bottom) - Math.max(0, r.top),
                fontSize: parseFloat(cs.fontSize || '0') || 0,
                fontWeight: parseInt(cs.fontWeight || '400', 10) || 400,
                color: cs.color,
                bgColor: bgColor,
            });
        }
        return out;
    }""")

    im = Image.open(io.BytesIO(png_bytes)).convert("RGB") if (HAS_PIL and png_bytes) else None
    issues = []
    grid = bytearray(100 * 100)

    top_lim = vp_h * 0.08
    bot_lim = vp_h * 0.90
    right_lim = vp_w * 0.86
    rail_y0 = vp_h * 0.45
    rail_y1 = vp_h * 0.90

    for item in dom_items:
        x, y, w, h = item["x"], item["y"], item["width"], item["height"]
        if w <= 0 or h <= 0:
            continue
        gx0 = max(0, min(99, int((x / max(1, vp_w)) * 100)))
        gx1 = max(gx0 + 1, min(100, int(math.ceil(((x + w) / max(1, vp_w)) * 100))))
        gy0 = max(0, min(99, int((y / max(1, vp_h)) * 100)))
        gy1 = max(gy0 + 1, min(100, int(math.ceil(((y + h) / max(1, vp_h)) * 100))))
        for gy in range(gy0, gy1):
            base = gy * 100
            for gx in range(gx0, gx1):
                grid[base + gx] = 1

        label = item["tag"] + (f"#{item['id']}" if item["id"] else (f".{item['cls'].split()[0]}" if item["cls"] else ""))

        if is_vertical:
            if y < top_lim - 1.0:
                issues.append({
                    "rule": "VIDEO_SAFE_ZONE_VIOLATION",
                    "severity": "error",
                    "frame": ts_label,
                    "zone": "top_8pct",
                    "element": label,
                    "text": item["text"],
                    "y": round(y, 1),
                    "limit_y": round(top_lim, 1),
                })
            if (y + h) > bot_lim + 1.0:
                issues.append({
                    "rule": "VIDEO_SAFE_ZONE_VIOLATION",
                    "severity": "error",
                    "frame": ts_label,
                    "zone": "bottom_10pct",
                    "element": label,
                    "text": item["text"],
                    "bottom_y": round(y + h, 1),
                    "limit_y": round(bot_lim, 1),
                })
            if (x + w) > right_lim + 1.0 and (y + h) > rail_y0 and y < rail_y1:
                issues.append({
                    "rule": "VIDEO_SAFE_ZONE_VIOLATION",
                    "severity": "error",
                    "frame": ts_label,
                    "zone": "right_interaction_rail",
                    "element": label,
                    "text": item["text"],
                    "right_x": round(x + w, 1),
                    "limit_x": round(right_lim, 1),
                })

        fs_px = float(item["fontSize"] or 0.0)
        if fs_px > 0 and fs_px < min_font_px:
            issues.append({
                "rule": "VIDEO_MIN_FONT_SIZE",
                "severity": "error",
                "frame": ts_label,
                "element": label,
                "text": item["text"],
                "font_size_px": round(fs_px, 2),
                "min_required_px": min_font_px,
            })

        fg_rgba = parse_css_rgba(item["color"])
        if fg_rgba:
            bg_rgb = sample_local_bg_rgb(im, item, fg_rgba)
            if bg_rgb is None:
                bg_rgba = parse_css_rgba(item["bgColor"])
                if bg_rgba:
                    bg_rgb = bg_rgba[:3]
            if bg_rgb is not None:
                a = fg_rgba[3]
                fg_eff = (
                    fg_rgba[0] * a + bg_rgb[0] * (1 - a),
                    fg_rgba[1] * a + bg_rgb[1] * (1 - a),
                    fg_rgba[2] * a + bg_rgb[2] * (1 - a),
                )
                is_large = fs_px >= 24.0 or (fs_px >= 18.66 and int(item["fontWeight"]) >= 700)
                req_ratio = 3.0 if is_large else 4.5
                ratio = wcag_contrast(fg_eff, bg_rgb)
                if ratio < req_ratio:
                    issues.append({
                        "rule": "VIDEO_TEXT_CONTRAST_LOW",
                        "severity": "warn",
                        "frame": ts_label,
                        "element": label,
                        "text": item["text"],
                        "contrast_ratio": ratio,
                        "required_ratio": req_ratio,
                        "fg_rgb": [round(fg_eff[0]), round(fg_eff[1]), round(fg_eff[2])],
                        "bg_rgb": [round(bg_rgb[0]), round(bg_rgb[1]), round(bg_rgb[2])],
                    })

    coverage_ratio = round(sum(grid) / 10000.0, 4)
    if coverage_ratio > 0.35:
        issues.append({
            "rule": "VIDEO_TEXT_COVERAGE_OVERFLOW",
            "severity": "error",
            "frame": ts_label,
            "coverage_ratio": coverage_ratio,
            "max_ratio": 0.35,
        })

    return {
        "frame": ts_label,
        "text_elements_checked": len(dom_items),
        "coverage_ratio": coverage_ratio,
        "issues": issues,
    }

def analyze_png(png_bytes):
    if not HAS_PIL:
        return {"non_blank": len(png_bytes) > 1500, "bytes": len(png_bytes), "pixel_check": "size-heuristic"}
    im = Image.open(io.BytesIO(png_bytes)).convert("RGBA")
    small = im.resize((64, 36))
    pixels = list(small.getdata())
    r_vals = [p[0] for p in pixels]
    g_vals = [p[1] for p in pixels]
    b_vals = [p[2] for p in pixels]
    spread = max(max(r_vals) - min(r_vals), max(g_vals) - min(g_vals), max(b_vals) - min(b_vals))
    mean_lum = sum((p[0] + p[1] + p[2]) / 3.0 for p in pixels) / max(1, len(pixels))
    is_solid_color = spread <= 2
    is_solid_black = is_solid_color and mean_lum <= 16.0
    is_solid_white = is_solid_color and mean_lum >= 245.0
    return {
        "non_blank": not is_solid_color,
        "spread": int(spread),
        "mean_luma": round(mean_lum, 2),
        "solid_color": is_solid_color,
        "solid_black": is_solid_black,
        "solid_white": is_solid_white,
        "pixel_check": "rgba-variance",
    }

def max_rgba_diff(png_a, png_b):
    if png_a == png_b:
        return 0
    if not HAS_PIL:
        return 0 if png_a == png_b else 255
    a = Image.open(io.BytesIO(png_a)).convert("RGBA")
    b = Image.open(io.BytesIO(png_b)).convert("RGBA")
    if a.size != b.size:
        return 255
    pa = list(a.getdata())
    pb = list(b.getdata())
    md = 0
    for ca, cb in zip(pa, pb):
        for k in range(4):
            d = abs(ca[k] - cb[k])
            if d > md:
                md = d
    return md

def build_contact_sheet(panels, out_path, cols=3, cell_w=480, cell_h=300):
    if not out_path or not panels or not HAS_PIL:
        return None
    n = len(panels)
    cols = max(1, min(cols, n))
    rows = int(math.ceil(n / cols))
    header_h = 26
    pad = 10
    total_w = pad + cols * (cell_w + pad)
    total_h = pad + rows * (cell_h + header_h + pad)
    canvas = Image.new("RGB", (total_w, total_h), (12, 15, 22))
    draw = ImageDraw.Draw(canvas)

    for idx, (label, png_bytes) in enumerate(panels):
        r = idx // cols
        c = idx % cols
        x0 = pad + c * (cell_w + pad)
        y0 = pad + r * (cell_h + header_h + pad)
        # Header bar
        draw.rectangle([x0, y0, x0 + cell_w, y0 + header_h], fill=(24, 30, 44))
        draw.text((x0 + 8, y0 + 7), str(label)[:58], fill=(238, 242, 250))
        # Fit frame preserving aspect ratio inside cell_w x cell_h
        im = Image.open(io.BytesIO(png_bytes)).convert("RGB")
        iw, ih = im.size
        scale = min(cell_w / max(1, iw), cell_h / max(1, ih))
        nw = max(1, int(round(iw * scale)))
        nh = max(1, int(round(ih * scale)))
        resized = im.resize((nw, nh), Image.Resampling.LANCZOS)
        frame_bg = Image.new("RGB", (cell_w, cell_h), (7, 9, 14))
        ox = (cell_w - nw) // 2
        oy = (cell_h - nh) // 2
        frame_bg.paste(resized, (ox, oy))
        canvas.paste(frame_bg, (x0, y0 + header_h))
        draw.rectangle([x0, y0, x0 + cell_w - 1, y0 + header_h + cell_h - 1], outline=(46, 56, 76), width=1)

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    ext = os.path.splitext(out_path)[1].lower()
    if ext in (".jpg", ".jpeg"):
        canvas.save(out_path, format="JPEG", quality=88)
    else:
        canvas.save(out_path, format="PNG", optimize=True)
    return {
        "path": os.path.abspath(out_path),
        "panels": n,
        "grid": f"{cols}x{rows}",
        "width": total_w,
        "height": total_h,
        "labels": [str(lbl) for lbl, _ in panels],
    }

def inspect_viewport_dom(page, vp):
    return page.evaluate("""(vp) => {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const scrollW = Math.max(document.documentElement.scrollWidth || 0, document.body ? document.body.scrollWidth : 0);
        const issues = [];

        if (scrollW > vw + 1) {
            issues.push({
                rule: "HORIZONTAL_OVERFLOW",
                severity: "error",
                viewport: vp.label,
                scroll_width: Math.round(scrollW),
                inner_width: vw,
                overflow_px: Math.round(scrollW - vw),
                message: "Horizontal overflow on " + vp.label + ": scrollWidth=" + Math.round(scrollW) + "px > innerWidth=" + vw + "px.",
            });
        }

        const selOf = (el) => {
            if (!el) return "unknown";
            let s = el.tagName.toLowerCase();
            if (el.id) s += "#" + el.id;
            else if (typeof el.className === "string" && el.className.trim()) {
                s += "." + el.className.trim().split(/\\s+/).slice(0, 2).join(".");
            }
            const txt = (el.innerText || el.getAttribute("aria-label") || el.value || "").trim().replace(/\\s+/g, " ").slice(0, 28);
            return txt ? s + '("' + txt + '")' : s;
        };

        const isVisible = (el) => {
            if (!el || el.closest('[aria-hidden="true"], [hidden], template, script, style')) return false;
            const r = el.getBoundingClientRect();
            if (r.width < 1 || r.height < 1) return false;
            let effOpacity = 1.0;
            let cur = el;
            while (cur && cur.nodeType === 1) {
                const cs = getComputedStyle(cur);
                if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") return false;
                const op = parseFloat(cs.opacity || "1");
                if (Number.isFinite(op)) effOpacity *= op;
                if (effOpacity < 0.05) return false;
                if (cur !== el) {
                    const ov = (cs.overflow || "") + " " + (cs.overflowX || "") + " " + (cs.overflowY || "");
                    if (/(?:hidden|clip)/.test(ov)) {
                        const cr = cur.getBoundingClientRect();
                        if (cr.width < 1 || cr.height < 1) return false;
                        if (r.right <= cr.left + 0.5 || r.left >= cr.right - 0.5 || r.bottom <= cr.top + 0.5 || r.top >= cr.bottom - 0.5) {
                            return false;
                        }
                    }
                }
                if (cur === document.documentElement) break;
                cur = cur.parentElement;
            }
            return true;
        };

        const interactiveSel = 'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [role="link"], [tabindex]:not([tabindex="-1"])';
        const rawNodes = Array.from(document.querySelectorAll(interactiveSel)).filter(isVisible);

        const boxes = [];
        for (const el of rawNodes) {
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            const inVertView = r.bottom > 0 && r.top < vh;
            const label = selOf(el);
            const rectObj = {
                x: Math.round(r.left * 10) / 10,
                y: Math.round(r.top * 10) / 10,
                width: Math.round(r.width * 10) / 10,
                height: Math.round(r.height * 10) / 10,
                right: Math.round(r.right * 10) / 10,
                bottom: Math.round(r.bottom * 10) / 10,
            };

            // Viewport horizontal clipping check for visible interactive elements
            if (inVertView && (r.left < -1.0 || r.right > vw + 1.0)) {
                issues.push({
                    rule: "VIEWPORT_CLIP_OVERFLOW",
                    severity: "error",
                    viewport: vp.label,
                    element: label,
                    rect: rectObj,
                    inner_width: vw,
                    message: "Interactive element " + label + " clips outside " + vp.label + " viewport bounds (left=" + rectObj.x + ", right=" + rectObj.right + ", vw=" + vw + ").",
                });
            }

            // 390x844 mobile touch target >= 30px gate on buttons & UI controls
            const isButtonish =
                el.tagName === "BUTTON" ||
                el.tagName === "INPUT" ||
                el.tagName === "SELECT" ||
                el.tagName === "TEXTAREA" ||
                el.getAttribute("role") === "button" ||
                el.closest("nav, header") !== null ||
                /btn|button|cta|chip|tab/i.test(String(el.className || ""));
            if (vp.label === "390x844" && inVertView && isButtonish && (r.width < 29.5 || r.height < 29.5)) {
                issues.push({
                    rule: "MOBILE_TOUCH_TARGET_SMALL",
                    severity: "warn",
                    viewport: vp.label,
                    element: label,
                    width: rectObj.width,
                    height: rectObj.height,
                    min_required_px: 30,
                    message: "Touch target " + label + " on 390x844 is " + rectObj.width + "x" + rectObj.height + "px (< 30px minimum).",
                });
            }

            if (inVertView && cs.pointerEvents !== "none") {
                boxes.push({ el, label, r, rectObj });
            }
        }

        // Pairwise DOM overlap check (> 1px x 1px), excluding ancestor-descendant pairs
        let overlapCount = 0;
        for (let i = 0; i < boxes.length && overlapCount < 20; i++) {
            for (let j = i + 1; j < boxes.length && overlapCount < 20; j++) {
                const a = boxes[i];
                const b = boxes[j];
                if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
                const ix = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
                const iy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
                if (ix > 1.0 && iy > 1.0) {
                    overlapCount += 1;
                    issues.push({
                        rule: "DOM_OVERLAP",
                        severity: "error",
                        viewport: vp.label,
                        element_a: a.label,
                        element_b: b.label,
                        rect_a: a.rectObj,
                        rect_b: b.rectObj,
                        overlap_px: { width: Math.round(ix * 10) / 10, height: Math.round(iy * 10) / 10 },
                        message: "DOM overlap (" + Math.round(ix) + "x" + Math.round(iy) + "px) on " + vp.label + " between " + a.label + " and " + b.label + ".",
                    });
                }
            }
        }

        // Canvas sync check (if <canvas> exists on page)
        const canvases = Array.from(document.querySelectorAll("canvas"));
        let canvasSummary = { found: false, count: 0, width: 0, height: 0, attrWidth: 0, attrHeight: 0 };
        if (canvases.length > 0) {
            const c = canvases[0];
            const cr = c.getBoundingClientRect();
            const pr = c.parentElement ? c.parentElement.getBoundingClientRect() : null;
            canvasSummary = {
                found: true,
                count: canvases.length,
                width: Math.round(cr.width),
                height: Math.round(cr.height),
                attrWidth: c.width,
                attrHeight: c.height,
                parentWidth: pr ? Math.round(pr.width) : null,
                parentHeight: pr ? Math.round(pr.height) : null,
            };
            const collapsed = cr.width <= 0 || cr.height <= 0 || c.width <= 0 || c.height <= 0;
            const severeMismatch =
                !collapsed &&
                (c.width < Math.floor(cr.width * 0.45) || c.height < Math.floor(cr.height * 0.45));
            if (collapsed || severeMismatch) {
                issues.push({
                    rule: "CANVAS_SIZE_MISMATCH",
                    severity: "error",
                    viewport: vp.label,
                    canvas: canvasSummary,
                    message: "Canvas backing/layout size invalid on " + vp.label + ": css=" + canvasSummary.width + "x" + canvasSummary.height + ", attr=" + c.width + "x" + c.height + ".",
                });
            }
        }

        return {
            viewport: vp.label,
            inner_width: vw,
            inner_height: vh,
            scroll_width: Math.round(scrollW),
            interactive_checked: boxes.length,
            canvas: canvasSummary,
            issues,
        };
    }""", vp)

def run_cdp_touch_check(ctx, page):
    cdp = ctx.new_cdp_session(page)
    touch_errors = []
    try:
        cdp.send("Emulation.setTouchEmulationEnabled", {"enabled": True, "maxTouchPoints": 5})
        scroll_before = page.evaluate("() => Math.round(window.scrollY || 0)")

        # 1) Single-finger vertical swipe (bottom -> top)
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": 195, "y": 620, "id": 0}]})
        for step in range(1, 6):
            ny = 620 - step * 68
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": 195, "y": ny, "id": 0}]})
            page.wait_for_timeout(20)
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        page.wait_for_timeout(120)
        scroll_after = page.evaluate("() => Math.round(window.scrollY || 0)")

        # 2) Two-finger pinch-zoom gesture
        cdp.send("Input.dispatchTouchEvent", {
            "type": "touchStart",
            "touchPoints": [{"x": 165, "y": 400, "id": 0}, {"x": 225, "y": 400, "id": 1}],
        })
        for step in range(1, 6):
            delta = step * 16
            cdp.send("Input.dispatchTouchEvent", {
                "type": "touchMove",
                "touchPoints": [{"x": 165 - delta, "y": 400, "id": 0}, {"x": 225 + delta, "y": 400, "id": 1}],
            })
            page.wait_for_timeout(20)
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        page.wait_for_timeout(120)

        responsive = page.evaluate("() => 1 + 1 === 2")
        canvas_alive = page.evaluate("""() => {
            const c = document.querySelector('canvas');
            if (!c) return null;
            const r = c.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && c.width > 0 && c.height > 0;
        }""")
        return {
            "viewport": "390x844",
            "ok": bool(responsive) and (canvas_alive is not False) and len(touch_errors) == 0,
            "single_finger_swipe": {
                "dispatched": True,
                "scroll_before": scroll_before,
                "scroll_after": scroll_after,
            },
            "two_finger_pinch": {"dispatched": True},
            "responsive_after_touch": bool(responsive),
            "canvas_alive": canvas_alive,
            "errors": touch_errors,
        }
    except Exception as e:
        return {
            "viewport": "390x844",
            "ok": False,
            "error": str(e)[:240],
        }
    finally:
        try:
            cdp.send("Emulation.setPageScaleFactor", {"pageScaleFactor": 1})
        except Exception:
            pass
        try:
            cdp.send("Emulation.setTouchEmulationEnabled", {"enabled": False, "maxTouchPoints": 1})
        except Exception:
            pass
        try:
            cdp.detach()
        except Exception:
            pass

try:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--use-gl=angle", "--use-angle=swiftshader"])
        init_vp = parse_viewport(vp_arg) or ({"width": 1440, "height": 900} if mobile_qa else {"width": 1280, "height": 720})
        ctx_kwargs = {"viewport": init_vp, "device_scale_factor": 1}
        if enforce_offline:
            ctx_kwargs["offline"] = True
            ctx_kwargs["service_workers"] = "block"
        ctx = browser.new_context(**ctx_kwargs)

        external_requests = []
        seen_ext = set()

        def record_external(u, rtype):
            if not u or LOCAL_URL_RE.match(u) or SAFE_INLINE_RE.match(u):
                return False
            key = (u, rtype)
            if key not in seen_ext:
                seen_ext.add(key)
                external_requests.append({
                    "rule": "EXTERNAL_NETWORK_REQUEST",
                    "severity": "error",
                    "url": u[:300],
                    "resource_type": rtype or "other",
                    "message": f"External network request blocked in offline mode: {u[:180]} ({rtype or 'other'}).",
                })
            return True

        if enforce_offline:
            def offline_route(route):
                req = route.request
                u = req.url
                if LOCAL_URL_RE.match(u):
                    try:
                        hdrs = {k: v for k, v in req.headers.items() if k.lower() not in ("host", "content-length")}
                        body_bytes = req.post_data_buffer if req.method not in ("GET", "HEAD") else None
                        ur = urllib.request.Request(u, data=body_bytes, headers=hdrs, method=req.method)
                        with urllib.request.urlopen(ur, timeout=8) as resp:
                            data = resp.read()
                            ct = resp.headers.get("Content-Type", "application/octet-stream")
                            route.fulfill(status=resp.status, body=data, content_type=ct)
                    except urllib.error.HTTPError as he:
                        data = he.read() if he.fp else b""
                        ct = he.headers.get("Content-Type", "text/plain") if he.headers else "text/plain"
                        route.fulfill(status=he.code, body=data, content_type=ct)
                    except Exception:
                        route.abort("failed")
                elif SAFE_INLINE_RE.match(u):
                    route.continue_()
                else:
                    record_external(u, req.resource_type)
                    route.abort("internetdisconnected")
            ctx.route("**/*", offline_route)

        page = ctx.new_page()
        console_errors = []
        page_errors = []
        def on_console(m):
            if m.type != "error":
                return
            txt = m.text
            # When offline mode intentionally aborts an external request, it is already recorded as EXTERNAL_NETWORK_REQUEST
            if enforce_offline and "ERR_INTERNET_DISCONNECTED" in txt and len(external_requests) > 0:
                return
            console_errors.append(txt)
        page.on("console", on_console)
        page.on("pageerror", lambda e: page_errors.append(str(e)))
        if enforce_offline:
            page.on("request", lambda r: record_external(r.url, r.resource_type))

        if mode == "video":
            page.add_init_script("window.__HEADLESS_CAPTURE__ = true;")

        page.goto(target_url, wait_until="domcontentloaded", timeout=20000)
        page.wait_for_timeout(900)

        if mode == "video":
            has_api = page.evaluate("() => Boolean(window.__KINO_RENDER__ && typeof window.__KINO_RENDER__.seek === 'function')")
            if not has_api:
                print(json.dumps({
                    "available": True,
                    "ok": False,
                    "mode": "video-skill",
                    "url": target_url,
                    "offline_enforced": enforce_offline,
                    "external_network_requests": external_requests,
                    "error": "window.__KINO_RENDER__.seek(t) not found",
                    "console_errors": console_errors,
                    "page_errors": page_errors,
                }))
            else:
                active_vp = dict(init_vp)
                if not parse_viewport(vp_arg):
                    decl = page.evaluate("() => ({ w: Number(window.__KINO_RENDER__.width || 0), h: Number(window.__KINO_RENDER__.height || 0) })")
                    if decl["w"] >= 200 and decl["h"] >= 200:
                        active_vp = {"width": int(decl["w"]), "height": int(decl["h"])}
                        page.set_viewport_size(active_vp)
                        page.wait_for_timeout(120)

                dur = page.evaluate("() => Number(window.__KINO_RENDER__.duration || window.__KINO_RENDER__.durationSec || 10)")
                t_start = 0.0
                t_mid = round(dur * 0.5, 3)
                t_end = round(max(0.1, dur - 0.25), 3)

                def seek_shot(t):
                    page.evaluate("async (ts) => { await window.__KINO_RENDER__.seek(ts); }", t)
                    page.wait_for_timeout(50)
                    return page.screenshot(full_page=False)

                s_start = seek_shot(t_start)
                l_start = run_video_composition_lint(page, s_start, active_vp, f"t={t_start}")
                s_mid_1 = seek_shot(t_mid)
                l_mid = run_video_composition_lint(page, s_mid_1, active_vp, f"t={t_mid}")
                s_end = seek_shot(t_end)
                l_end = run_video_composition_lint(page, s_end, active_vp, f"t={t_end}")
                s_mid_2 = seek_shot(t_mid)

                max_diff = max_rgba_diff(s_mid_1, s_mid_2)
                v_start = analyze_png(s_start)
                v_mid = analyze_png(s_mid_1)
                v_end = analyze_png(s_end)
                any_non_blank = v_start["non_blank"] or v_mid["non_blank"] or v_end["non_blank"]

                contact_sheet_info = None
                if sheet_path:
                    raw_scenes = page.evaluate("""() => {
                        const s = window.__SCENES__ || window.__KINO_RENDER__?.scenes || null;
                        return Array.isArray(s) ? s.slice(0, 30) : null;
                    }""")
                    sample_points = []
                    if isinstance(raw_scenes, list) and len(raw_scenes) > 0:
                        for idx, sc in enumerate(raw_scenes):
                            if isinstance(sc, dict):
                                if "t" in sc and sc["t"] is not None:
                                    ts = max(0.0, min(dur - 0.02, float(sc["t"])))
                                else:
                                    st = float(sc.get("start", 0.0))
                                    en = float(sc.get("end", st + 0.5))
                                    ts = max(0.0, min(dur - 0.02, (st + en) * 0.5))
                                lbl = str(sc.get("label") or sc.get("name") or sc.get("id") or f"S{idx+1:02d}")
                                sample_points.append((f"{idx+1:02d} {lbl} ({ts:.2f}s)", round(ts, 3)))
                    if not sample_points:
                        seg_count = 6 if dur <= 8.5 else (12 if dur <= 20.0 else (15 if dur <= 40.0 else 30))
                        for i in range(seg_count):
                            ts = round(max(0.02, min(dur - 0.04, ((i + 0.5) / seg_count) * dur)), 3)
                            sample_points.append((f"S{i+1:02d} t={ts:.2f}s", ts))
                    panels = []
                    for lbl, ts in sample_points:
                        panels.append((lbl, seek_shot(ts)))
                    cols = 3 if len(panels) <= 6 else (4 if len(panels) <= 16 else 5)
                    is_vert = active_vp["height"] > active_vp["width"]
                    cw, ch = (270, 480) if is_vert else (480, 270)
                    contact_sheet_info = build_contact_sheet(panels, sheet_path, cols=cols, cell_w=cw, cell_h=ch)

                all_lint_issues = l_start["issues"] + l_mid["issues"] + l_end["issues"]
                lint_errors = sum(1 for i in all_lint_issues if i["severity"] == "error")
                lint_warnings = sum(1 for i in all_lint_issues if i["severity"] == "warn")
                max_cov = max(l_start["coverage_ratio"], l_mid["coverage_ratio"], l_end["coverage_ratio"])
                video_lint = {
                    "status": "fail" if lint_errors > 0 else ("warn" if lint_warnings > 0 else "pass"),
                    "viewport": active_vp,
                    "is_vertical": active_vp["height"] > active_vp["width"],
                    "min_font_px": round(min(active_vp["width"], active_vp["height"]) * 0.019, 2),
                    "error_count": lint_errors,
                    "warning_count": lint_warnings,
                    "max_coverage_ratio": max_cov,
                    "issues": all_lint_issues[:60],
                }
                ok = (
                    len(console_errors) == 0
                    and len(page_errors) == 0
                    and len(external_requests) == 0
                    and max_diff == 0
                    and any_non_blank
                    and lint_errors == 0
                )
                out_obj = {
                    "available": True,
                    "ok": ok,
                    "mode": "video-skill",
                    "url": target_url,
                    "viewport": active_vp,
                    "duration_s": dur,
                    "offline_enforced": enforce_offline,
                    "external_network_requests": external_requests,
                    "checked_timestamps": [t_start, t_mid, t_end],
                    "max_diff": max_diff,
                    "deterministic": max_diff == 0,
                    "frames": {"start": v_start, "mid": v_mid, "end": v_end},
                    "video_lint": video_lint,
                    "console_errors": console_errors,
                    "page_errors": page_errors,
                }
                if contact_sheet_info:
                    out_obj["contact_sheet"] = contact_sheet_info
                print(json.dumps(out_obj))

        elif mobile_qa or sheet_path:
            vp_reports = []
            all_mobile_issues = []
            sheet_panels = []
            primary_canvas = None
            primary_visual = None
            cdp_touch_res = None

            for vp in MOBILE_QA_VIEWPORTS:
                page.set_viewport_size({"width": vp["width"], "height": vp["height"]})
                page.evaluate("() => { window.scrollTo(0, 0); window.dispatchEvent(new Event('resize')); }")
                page.wait_for_timeout(240)

                rep = inspect_viewport_dom(page, vp)
                vp_reports.append({
                    "viewport": vp["label"],
                    "scroll_width": rep["scroll_width"],
                    "inner_width": rep["inner_width"],
                    "interactive_checked": rep["interactive_checked"],
                    "canvas": rep["canvas"],
                    "issue_count": len(rep["issues"]),
                })
                all_mobile_issues.extend(rep["issues"])

                shot = page.screenshot(full_page=False)
                px = analyze_png(shot)
                if vp["label"] == "1440x900":
                    primary_canvas = rep["canvas"]
                    primary_visual = px
                    if sheet_path:
                        sheet_panels.append(("1440x900 Desktop Hero", shot))
                        # Second 1440x900 panel: scrolled mid-page or 180-deg / alternate state
                        page.evaluate("() => { const h = document.documentElement.scrollHeight - window.innerHeight; if (h > 40) window.scrollTo(0, Math.round(h * 0.5)); }")
                        page.wait_for_timeout(180)
                        mid_shot = page.screenshot(full_page=False)
                        sheet_panels.append(("1440x900 Mid / Scrolled", mid_shot))
                        page.evaluate("() => window.scrollTo(0, 0)")
                elif sheet_path:
                    sheet_panels.append((f"{vp['label']} Responsive", shot))

            if mobile_qa:
                page.set_viewport_size({"width": 390, "height": 844})
                page.evaluate("() => { window.scrollTo(0, 0); window.dispatchEvent(new Event('resize')); }")
                page.wait_for_timeout(160)
                cdp_touch_res = run_cdp_touch_check(ctx, page)

            contact_sheet_info = None
            if sheet_path and sheet_panels:
                contact_sheet_info = build_contact_sheet(sheet_panels, sheet_path, cols=3, cell_w=480, cell_h=300)

            all_mobile_issues.extend(external_requests)
            err_c = sum(1 for i in all_mobile_issues if i.get("severity") == "error")
            warn_c = sum(1 for i in all_mobile_issues if i.get("severity") == "warn")
            touch_ok = (cdp_touch_res["ok"] if cdp_touch_res is not None else True)
            canvas_ok = (primary_visual["non_blank"] if (primary_canvas and primary_canvas.get("found") and primary_visual) else True)
            ok = (
                len(console_errors) == 0
                and len(page_errors) == 0
                and len(external_requests) == 0
                and err_c == 0
                and touch_ok
                and canvas_ok
            )
            out_obj = {
                "available": True,
                "ok": ok,
                "mode": "mobile-qa" if mobile_qa else "sheet",
                "url": target_url,
                "offline_enforced": enforce_offline,
                "external_network_requests": external_requests,
                "console_errors": console_errors,
                "page_errors": page_errors,
                "canvas": primary_canvas,
                "visual": primary_visual,
                "mobile_qa": {
                    "status": "fail" if (err_c > 0 or not touch_ok) else ("warn" if warn_c > 0 else "pass"),
                    "viewports_checked": [v["label"] for v in MOBILE_QA_VIEWPORTS],
                    "viewport_summaries": vp_reports,
                    "error_count": err_c,
                    "warning_count": warn_c,
                    "issues": all_mobile_issues[:80],
                    **({"cdp_touch": cdp_touch_res} if cdp_touch_res is not None else {}),
                },
            }
            if contact_sheet_info:
                out_obj["contact_sheet"] = contact_sheet_info
            print(json.dumps(out_obj))

        else:
            canvas_info = page.evaluate("""() => {
                const c = document.querySelector('canvas');
                if (!c) return { found: false, width: 0, height: 0 };
                const r = c.getBoundingClientRect();
                return { found: true, width: Math.round(r.width), height: Math.round(r.height), attrWidth: c.width, attrHeight: c.height };
            }""")
            shot = page.screenshot(full_page=False)
            px = analyze_png(shot)
            lint_res = run_video_composition_lint(page, shot, init_vp, "live") if init_vp["height"] > init_vp["width"] else None
            ok = (
                len(console_errors) == 0
                and len(page_errors) == 0
                and len(external_requests) == 0
                and canvas_info["found"]
                and canvas_info["width"] > 0
                and canvas_info["height"] > 0
                and px["non_blank"]
            )
            out_obj = {
                "available": True,
                "ok": ok,
                "mode": "url",
                "url": target_url,
                "viewport": init_vp,
                "offline_enforced": enforce_offline,
                "external_network_requests": external_requests,
                "console_errors": console_errors,
                "page_errors": page_errors,
                "canvas": canvas_info,
                "visual": px,
            }
            if lint_res is not None:
                err_c = sum(1 for i in lint_res["issues"] if i["severity"] == "error")
                warn_c = sum(1 for i in lint_res["issues"] if i["severity"] == "warn")
                out_obj["video_lint"] = {
                    "status": "fail" if err_c > 0 else ("warn" if warn_c > 0 else "pass"),
                    "viewport": init_vp,
                    "is_vertical": True,
                    "min_font_px": round(min(init_vp["width"], init_vp["height"]) * 0.019, 2),
                    "error_count": err_c,
                    "warning_count": warn_c,
                    "max_coverage_ratio": lint_res["coverage_ratio"],
                    "issues": lint_res["issues"],
                }
            print(json.dumps(out_obj))

        ctx.close()
        browser.close()
except Exception as e:
    print(json.dumps({
        "available": True,
        "ok": False,
        "mode": "video-skill" if mode == "video" else ("mobile-qa" if mobile_qa else "url"),
        "url": target_url,
        "error": str(e)[:320],
    }))
`;

  const cleanPyCode = pyCode;

  const mode = videoSkillUrl ? "video" : "url";
  const target = videoSkillUrl || url;
  const payload = JSON.stringify({
    mode,
    target_url: target,
    viewport: viewport ? String(viewport) : "",
    mobile_qa: Boolean(mobileQa),
    offline: Boolean(offline),
    sheet_path: sheetPath ? path.resolve(sheetPath) : "",
  });

  const timeoutMs = mobileQa || sheetPath ? 90000 : 30000;

  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timer;
    const finish = (obj) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(obj);
    };

    let proc;
    try {
      proc = spawn("python3", ["-c", cleanPyCode, payload], {
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      finish({ available: false, ok: null, reason: `python3 unavailable: ${err?.message || err}` });
      return;
    }

    timer = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {}
      finish({
        available: true,
        ok: false,
        mode: mode === "video" ? "video-skill" : mobileQa ? "mobile-qa" : "url",
        url: target,
        error: `Headless smoke check timed out after ${Math.round(timeoutMs / 1000)}s`,
      });
    }, timeoutMs);

    proc.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    proc.on("error", (err) => {
      if (err?.code === "ENOENT") {
        finish({ available: false, ok: null, reason: "python3 not installed on PATH" });
      } else {
        finish({
          available: true,
          ok: false,
          mode: mode === "video" ? "video-skill" : mobileQa ? "mobile-qa" : "url",
          url: target,
          error: String(err?.message || err).slice(0, 240),
        });
      }
    });
    proc.on("close", (code) => {
      const trimmed = stdout.trim();
      if (trimmed) {
        try {
          finish(JSON.parse(trimmed.split("\n").pop()));
          return;
        } catch {}
      }
      finish({
        available: true,
        ok: false,
        mode: mode === "video" ? "video-skill" : mobileQa ? "mobile-qa" : "url",
        url: target,
        error: (stderr || `Headless smoke runner exited with code ${code}`).trim().slice(0, 280),
      });
    });
  });
}

const STATIC_MIME = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".glsl": "text/plain; charset=utf-8",
};

async function startTempStaticServer(rootDir) {
  const rootAbs = path.resolve(rootDir);
  const srv = http.createServer((req, res) => {
    let urlPath;
    try {
      urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
    } catch {
      res.writeHead(400);
      res.end("Bad Request");
      return;
    }
    let filePath = path.resolve(rootAbs, urlPath.replace(/^\/+/, ""));
    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, "index.html");
    }
    if ((filePath !== rootAbs && !filePath.startsWith(rootAbs + path.sep)) || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end("Not Found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": STATIC_MIME[ext] || "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
  });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const port = srv.address().port;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => srv.close(resolve)),
  };
}

function resolveAutoHtmlEntry(targetArg) {
  const abs = path.resolve(targetArg);
  if (!fs.existsSync(abs)) return null;
  const st = fs.statSync(abs);
  if (st.isFile() && /\.html?$/i.test(abs)) {
    return { serveRoot: path.dirname(abs), htmlAbs: abs };
  }
  if (st.isDirectory()) {
    const idx = path.join(abs, "index.html");
    if (fs.existsSync(idx)) return { serveRoot: abs, htmlAbs: idx };
  }
  return null;
}

/**
 * CLI: `npx motion3d-mcp verify <target> [--framework <fw>] [--url <http://...>] [--video-skill <htmlPath>] [--mobile-qa] [--sheet <out.png>] [--offline] [--strict] [--json]`
 */
export async function runVerifyCommand(argv = []) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(
      [
        "Usage: npx motion3d-mcp verify [target] [options]",
        "",
        "Options:",
        "  --framework <fw>         nextjs-app-router | vite-react | vue3 | vanilla-html | video-skill",
        "  --url <http://...>       Run headless canvas/page smoke check against a live URL",
        "  --video-skill <htmlPath> Run Video Skill seek(t) determinism (max_diff === 0) + 9:16 visual lint",
        "  --mobile-qa              Run 5-viewport (1440x900..320x568..720x365) overflow/DOM_OVERLAP/canvas/touch>=30px matrix + 390x844 CDP touch + offline gate",
        "  --sheet <out.png>        Emit 1 compact labeled contact sheet (all scene midpoints for video skills; 3x2 6-view matrix for 3D/web pages)",
        "  --offline                Enforce Chromium offline:true + serviceWorkers:block (flags any external network request as EXTERNAL_NETWORK_REQUEST)",
        "  --viewport <WxH>         Optional viewport override for smoke/lint (e.g. 1080x1920 or 390x844)",
        "  --strict                 Treat warnings (e.g. MOBILE_TOUCH_TARGET_SMALL, VIDEO_TEXT_CONTRAST_LOW) as errors",
        "  --json                   Output compact structured JSON report",
        "",
        "Examples:",
        "  npx motion3d-mcp verify ./src --framework nextjs-app-router --json",
        "  npx motion3d-mcp verify ./index.html --mobile-qa --sheet out/sheet.png --json",
        "  npx motion3d-mcp verify ./src --url http://127.0.0.1:3000 --mobile-qa --sheet out/sheet.png --json",
        "  npx motion3d-mcp verify ./my-skill --video-skill references/starter-template.html --offline --sheet out/video-sheet.png --json",
      ].join("\n")
    );
    return 0;
  }

  const jsonOut = argv.includes("--json");
  const strict = argv.includes("--strict");
  const mobileQa = argv.includes("--mobile-qa");
  const offlineFlag = argv.includes("--offline") || mobileQa;
  const fwFlag = getFlagValue(argv, "--framework");
  const urlFlag = getFlagValue(argv, "--url");
  const videoSkillFlag = getFlagValue(argv, "--video-skill");
  const viewportFlag = getFlagValue(argv, "--viewport");
  const sheetFlag = getFlagValue(argv, "--sheet");

  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (
      tok === "--framework" ||
      tok === "--url" ||
      tok === "--video-skill" ||
      tok === "--viewport" ||
      tok === "--sheet"
    ) {
      i += 1;
      continue;
    }
    if (tok.startsWith("-")) continue;
    positional.push(tok);
  }

  const targetArg = positional[0] || ".";
  let files;
  try {
    files = collectTargetFiles(targetArg);
  } catch (err) {
    const fail = { ok: false, error: err.message };
    if (jsonOut) console.log(JSON.stringify(fail, null, 2));
    else console.error(`\n  [Error] ${err.message}\n`);
    return 1;
  }

  const resolvedFw =
    fwFlag && VERIFY_FRAMEWORKS.includes(fwFlag)
      ? fwFlag
      : videoSkillFlag
        ? "video-skill"
        : detectFrameworkFromPackageJson(files);

  const staticResult = analyzeSourceFiles(files, { framework: resolvedFw });

  let smokeResult = null;
  if (urlFlag) {
    smokeResult = await runPythonPlaywrightSmoke({
      url: urlFlag,
      viewport: viewportFlag,
      mobileQa,
      offline: offlineFlag,
      sheetPath: sheetFlag,
    });
  } else if (videoSkillFlag) {
    const targetAbs = path.resolve(targetArg);
    const htmlAbs = path.resolve(targetArg === "." ? videoSkillFlag : path.resolve(targetAbs, videoSkillFlag));
    const actualHtml = fs.existsSync(htmlAbs) ? htmlAbs : path.resolve(videoSkillFlag);
    if (!fs.existsSync(actualHtml)) {
      smokeResult = { available: true, ok: false, mode: "video-skill", error: `HTML file not found: ${actualHtml}` };
    } else {
      const targetIsDir = fs.existsSync(targetAbs) && fs.statSync(targetAbs).isDirectory();
      const relFromTarget = targetIsDir ? path.relative(targetAbs, actualHtml) : null;
      const serveRoot =
        relFromTarget && !relFromTarget.startsWith("..") && !path.isAbsolute(relFromTarget)
          ? targetAbs
          : path.dirname(actualHtml);
      const relUrlPath = path
        .relative(serveRoot, actualHtml)
        .split(path.sep)
        .map((seg) => encodeURIComponent(seg))
        .join("/");
      const srv = await startTempStaticServer(serveRoot);
      try {
        smokeResult = await runPythonPlaywrightSmoke({
          videoSkillUrl: `${srv.origin}/${relUrlPath}`,
          viewport: viewportFlag,
          mobileQa: false,
          offline: offlineFlag,
          sheetPath: sheetFlag,
        });
      } finally {
        await srv.close();
      }
    }
  } else if (mobileQa || sheetFlag || argv.includes("--offline")) {
    const autoEntry = resolveAutoHtmlEntry(targetArg);
    if (!autoEntry) {
      smokeResult = {
        available: true,
        ok: false,
        mode: mobileQa ? "mobile-qa" : "url",
        error: `No HTML entry found at ${path.resolve(targetArg)}; pass --url <http://...>, --video-skill <htmlPath>, or point to an HTML file/directory with index.html.`,
      };
    } else {
      const htmlSrc = fs.readFileSync(autoEntry.htmlAbs, "utf8");
      const isAutoVideo = !mobileQa && /__KINO_RENDER__/.test(htmlSrc);
      const relUrlPath = path
        .relative(autoEntry.serveRoot, autoEntry.htmlAbs)
        .split(path.sep)
        .map((seg) => encodeURIComponent(seg))
        .join("/");
      const srv = await startTempStaticServer(autoEntry.serveRoot);
      try {
        smokeResult = await runPythonPlaywrightSmoke({
          ...(isAutoVideo
            ? { videoSkillUrl: `${srv.origin}/${relUrlPath}` }
            : { url: `${srv.origin}/${relUrlPath}` }),
          viewport: viewportFlag,
          mobileQa,
          offline: offlineFlag,
          sheetPath: sheetFlag,
        });
      } finally {
        await srv.close();
      }
    }
  }

  const staticPass = strict
    ? staticResult.error_count === 0 && staticResult.warning_count === 0
    : staticResult.error_count === 0;
  const smokeLintWarnFail =
    strict && ((smokeResult?.video_lint?.warning_count || 0) > 0 || (smokeResult?.mobile_qa?.warning_count || 0) > 0);
  const smokePass = smokeResult && smokeResult.available ? Boolean(smokeResult.ok) && !smokeLintWarnFail : true;
  const overallOk = staticPass && smokePass;

  const videoLint = smokeResult?.video_lint || staticResult.video_lint || null;

  const report = {
    ok: overallOk,
    target: path.resolve(targetArg),
    static_check: staticResult,
    ...(videoLint ? { video_lint: videoLint } : {}),
    ...(smokeResult ? { runtime_smoke: smokeResult } : {}),
  };

  if (jsonOut) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log("");
    console.log(`  Motion3D Universal Verify — ${report.target}`);
    console.log("  ────────────────────────────────────────────────────────────────────");
    console.log(
      `  Static:   ${staticResult.ok ? "PASS" : "FAIL"} · framework=${staticResult.framework} · files=${staticResult.files_scanned} · errors=${staticResult.error_count} · warnings=${staticResult.warning_count}`
    );
    if (staticResult.passed_checks.length) {
      console.log(`  Passed:   ${staticResult.passed_checks.join(", ")}`);
    }
    for (const f of staticResult.findings) {
      const tag = f.severity.toUpperCase().padEnd(5);
      console.log(`  [${tag}] ${f.file}:${f.line} (${f.rule})`);
      console.log(`          ${f.message}`);
      console.log(`          Fix: ${f.fix}`);
    }
    if (smokeResult) {
      if (!smokeResult.available) {
        console.log(`  Smoke:    SKIPPED (${smokeResult.reason})`);
      } else if (smokeResult.mode === "video-skill") {
        console.log(
          `  Video:    ${smokeResult.ok ? "PASS" : "FAIL"} · deterministic=${smokeResult.deterministic} (max_diff=${smokeResult.max_diff}) · offline=${smokeResult.offline_enforced} · ext_reqs=${(smokeResult.external_network_requests || []).length} · console_errors=${(smokeResult.console_errors || []).length}`
        );
      } else if (smokeResult.mobile_qa) {
        const mq = smokeResult.mobile_qa;
        console.log(
          `  MobileQA: ${smokeResult.ok ? "PASS" : "FAIL"} · viewports=${(mq.viewports_checked || []).length} · errors=${mq.error_count} · warnings=${mq.warning_count} · ext_reqs=${(smokeResult.external_network_requests || []).length} · cdp_touch=${mq.cdp_touch?.ok ?? "n/a"}`
        );
        for (const iss of (mq.issues || []).slice(0, 12)) {
          console.log(`  [${String(iss.severity || "error").toUpperCase().padEnd(5)}] (${iss.rule}) ${iss.message || iss.url || ""}`);
        }
      } else {
        console.log(
          `  Smoke:    ${smokeResult.ok ? "PASS" : "FAIL"} · canvas=${smokeResult.canvas?.width || 0}x${smokeResult.canvas?.height || 0} · non_blank=${smokeResult.visual?.non_blank} · ext_reqs=${(smokeResult.external_network_requests || []).length} · console_errors=${(smokeResult.console_errors || []).length}`
        );
      }
      if (smokeResult.contact_sheet?.path) {
        console.log(
          `  Sheet:    ${smokeResult.contact_sheet.path} (${smokeResult.contact_sheet.grid}, ${smokeResult.contact_sheet.panels} panels, ${smokeResult.contact_sheet.width}x${smokeResult.contact_sheet.height})`
        );
      }
    }
    console.log("");
  }

  return overallOk ? 0 : 1;
}
