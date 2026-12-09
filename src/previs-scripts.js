/**
 * Shared zero-key ComfyUI & AI-Video 3D Camera Pre-vis Shot Script Library
 * Runtime-agnostic (zero Node-only APIs) — shared by BOTH stdio MCP (src/index.js)
 * and Cloudflare Worker Remote MCP (worker/src/worker.js).
 *
 * Math & scene geometry are kept 100% in lockstep (0.0000m drift) with the live browser
 * engine at /tools/3d-camera-previs/ (`3d-camera-previs-engine.js`).
 */

export const PREVIS_PASSES = ["clay", "depth", "normal", "wireframe"];
export const PREVIS_GROUPS = ["all", "aerial", "product", "narrative", "optical"];
export const PREVIS_EASINGS = ["cinema-smooth", "expo-impact", "speed-ramp", "linear"];
export const PREVIS_FORMATS = ["comfyui-node", "esm"];
export const PREVIS_SCENES = [
  { id: "shibuya-crossing", name_en: "Urban Crossing Plaza", name_zh: "都市十字路口街景", heroTargetY: 1.15, depthRange: [1.0, 26.0] },
  { id: "ecommerce-plinth", name_en: "Product Studio Pedestal", name_zh: "电商产品展台", heroTargetY: 1.18, depthRange: [1.1, 13.5] },
  { id: "minimal-studio", name_en: "Brutalist Gallery Loft", name_zh: "极简室内影棚", heroTargetY: 1.12, depthRange: [1.0, 18.0] },
  { id: "canyon-monolith", name_en: "Basalt Canyon & Arch", name_zh: "峡谷建筑漫游", heroTargetY: 1.35, depthRange: [1.0, 38.0] },
];

export const PREVIS_CAMERA_PRESETS = [
  { id: "low-drone-flythrough", group: "aerial", name_en: "Low Drone Fly-Through + Arc", name_zh: "低空无人机穿楼拉弧", default_focal_mm: 24, tags: ["drone", "city", "flythrough", "aerial", "arc", "comfyui", "seedance", "穿楼", "无人机"], prompt_en: "low-altitude cinema drone gliding swiftly down the corridor, banking gently into a sweeping heroic arc around the subject" },
  { id: "fpv-dive-pullup", group: "aerial", name_en: "High-Speed FPV Dive & Pull-Up", name_zh: "极速俯冲 FPV 拉起", default_focal_mm: 24, tags: ["fpv", "dive", "fast", "aerial", "canyon", "俯冲", "穿越机"], prompt_en: "dynamic FPV cinema drone diving rapidly from high altitude toward the subject, banking through the apex and soaring upward" },
  { id: "drone-topdown-spiral", group: "aerial", name_en: "Top-Down God's-Eye Spiral", name_zh: "上帝视角螺旋升空", default_focal_mm: 24, tags: ["topdown", "overhead", "spiral", "birdseye", "俯拍", "上帝视角"], prompt_en: "overhead bird's-eye camera ascending vertically while executing a smooth 165-degree spiral rotation revealing the environment" },
  { id: "crane-jib-reveal", group: "aerial", name_en: "Cinema Crane / Jib Boom Rise", name_zh: "重型摇臂低升宏大揭示", default_focal_mm: 35, tags: ["crane", "jib", "boom", "reveal", "摇臂"], prompt_en: "smooth Hollywood Technocrane boom rising continuously from ground-level low angle to an elevated commanding three-quarter vista" },
  { id: "product-360-macro", group: "product", name_en: "Product 360° Macro Orbit", name_zh: "产品 360° 微距环绕", default_focal_mm: 50, tags: ["product", "360", "orbit", "macro", "turntable", "ecommerce", "glb", "产品", "环绕"], prompt_en: "silky 360-degree commercial studio macro orbit smoothly circling the hero product with subtle vertical breathing" },
  { id: "hero-low-angle-push", group: "product", name_en: "Hero Low-Angle Power Push", name_zh: "英雄低机位缓慢推进", default_focal_mm: 35, tags: ["hero", "low-angle", "push", "dolly", "product", "低机位", "推进"], prompt_en: "monumental low-angle dolly push-in moving smoothly closer to the centered hero subject, emphasizing heroic scale" },
  { id: "macro-slider-glide", group: "product", name_en: "Macro Linear Slider Glide", name_zh: "微距轨道横向滑移", default_focal_mm: 85, tags: ["macro", "slider", "lateral", "telephoto", "85mm", "滑轨", "微距"], prompt_en: "precision motorized camera slider gliding laterally across the subject with strong foreground-to-background telephoto parallax" },
  { id: "silhouette-rim-sweep", group: "product", name_en: "180° Silhouette Rim Sweep", name_zh: "180° 轮廓光半圆扫镜", default_focal_mm: 50, tags: ["silhouette", "180", "sweep", "profile", "轮廓"], prompt_en: "graceful 180-degree front semicircular sweep from left profile across hero center to right profile with delicate push-pull parallax" },
  { id: "tabletop-tilt-drop", group: "product", name_en: "Overhead-to-Eye Tabletop Drop", name_zh: "俯拍降落至平视特写", default_focal_mm: 50, tags: ["tabletop", "drop", "tilt", "product", "俯拍"], prompt_en: "fluid vertical arc descending from high tabletop angle down to an intimate eye-level hero close-up" },
  { id: "shoulder-reveal", group: "narrative", name_en: "Over-the-Shoulder Reveal", name_zh: "肩部环绕揭示", default_focal_mm: 35, tags: ["shoulder", "reveal", "character", "narrative", "comfyui", "seedance", "肩部"], prompt_en: "intimate over-the-shoulder camera orbiting smoothly from behind the subject around to a dramatic front three-quarter reveal of the world" },
  { id: "oner-dolly-track-arc", group: "narrative", name_en: "One-Take Push-Orbit-Pull (Oner)", name_zh: "一镜到底推拉摇移", default_focal_mm: 35, tags: ["oner", "one-take", "dolly", "orbit", "pullback", "一镜到底"], prompt_en: "continuous single-take cinema oner pushing in toward the hero, wrapping tightly around the flank, and gliding out into a grand pull-back" },
  { id: "dutch-tension-creep", group: "narrative", name_en: "Dutch-Angle Tension Creep", name_zh: "荷兰倾斜张力逼近", default_focal_mm: 35, tags: ["dutch", "tilt", "roll", "suspense", "cyberpunk", "noir", "荷兰角"], prompt_en: "unsettling slow diagonal creep forward with subtle Dutch horizon roll shifting from +8.5 to -4.5 degrees for suspenseful drama" },
  { id: "pullback-world-reveal", group: "narrative", name_en: "Intimate-to-Epic Pull-Back", name_zh: "特写急拉全景大揭示", default_focal_mm: 35, tags: ["pullback", "reveal", "wide", "epic", "拉远", "全景"], prompt_en: "starts tight on the hero subject then accelerates smoothly backward and upward to unveil the expansive architectural world" },
  { id: "whip-orbit-cut", group: "narrative", name_en: "Speed-Ramp Dynamic Orbit", name_zh: "变速电影甩镜环绕", default_focal_mm: 35, tags: ["whip", "speed-ramp", "orbit", "dynamic", "甩镜", "变速"], prompt_en: "cinematic speed-ramped 210-degree orbit starting slow, whipping swiftly through mid-arc, and settling into buttery slow-motion hero framing" },
  { id: "hitchcock-dolly-zoom", group: "optical", name_en: "Hitchcock Vertigo Dolly Zoom", name_zh: "希区柯克变焦 (Vertigo)", default_focal_mm: 35, tags: ["hitchcock", "vertigo", "dolly-zoom", "zoom", "optical", "希区柯克", "变焦"], prompt_en: "iconic Hitchcock Vertigo dolly-zoom smoothly pulling back while zooming from 24mm wide to 85mm telephoto, locking subject size while warping background perspective" },
  { id: "pendulum-arc-sway", group: "optical", name_en: "Steadicam Pendulum Arc", name_zh: "斯坦尼康钟摆弧线", default_focal_mm: 50, tags: ["steadicam", "pendulum", "handheld", "arc", "斯坦尼康"], prompt_en: "organic Steadicam weighted pendulum arc swinging smoothly across the hero with subtle figure-8 operator cadence" },
  { id: "spiral-ascent-showcase", group: "optical", name_en: "Helical Corkscrew Ascent", name_zh: "螺旋上升展映运镜", default_focal_mm: 35, tags: ["spiral", "helix", "corkscrew", "ascent", "螺旋"], prompt_en: "graceful 270-degree corkscrew helical ascent spiraling from ankle level up to a dramatic elevated gallery vantage" },
  { id: "establishing-pan-tilt", group: "optical", name_en: "Wide Establishing Horizon Track", name_zh: "广角定场全景横移", default_focal_mm: 24, tags: ["establishing", "pan", "wide", "horizon", "track", "定场", "广角"], prompt_en: "wide architectural establishing dolly track gliding steadily along the horizon while panning smoothly onto the focal landmark" },
];

function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
function lerp(a, b, t) { return a + (b - a) * t; }
function smootherstep(t) { const c = clamp01(t); return c * c * c * (c * (c * 6 - 15) + 10); }
function focalMmToFovDeg(mm) { return (2 * Math.atan(24 / (2 * Math.max(14, Math.min(135, Number(mm) || 35)))) * 180) / Math.PI; }

function applyEasing(uRaw, mode) {
  const u = clamp01(uRaw);
  if (mode === "linear") return u;
  if (mode === "expo-impact") return u >= 1 ? 1 : 1 - Math.pow(2, -7.2 * u);
  if (mode === "speed-ramp") { const s = smootherstep(u); return clamp01(0.18 * u + 0.82 * (s * s * (3 - 2 * s))); }
  return clamp01(0.24 * u + 0.76 * smootherstep(u));
}

function evalCatmullRom3(pts, uRaw) {
  const n = pts.length;
  if (n < 2) return pts[0] ? [...pts[0]] : [0, 1, 4];
  const u = clamp01(uRaw);
  const segs = n - 1;
  const f = u * segs;
  const i = Math.min(segs - 1, Math.floor(f));
  const t = f - i;
  const t2 = t * t;
  const t3 = t2 * t;
  const p0 = pts[Math.max(0, i - 1)];
  const p1 = pts[i];
  const p2 = pts[Math.min(n - 1, i + 1)];
  const p3 = pts[Math.min(n - 1, i + 2)];
  const out = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    out[c] =
      0.5 *
      (2 * p1[c] +
        (-p0[c] + p2[c]) * t +
        (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 +
        (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3);
  }
  return out;
}

export function evaluatePose(presetId, uRaw, { focalMm = 35, easing = "cinema-smooth", targetY = 1.18, aspect = 16 / 9 } = {}) {
  const uLin = clamp01(uRaw);
  const e = applyEasing(uLin, easing);
  const portraitPad = aspect < 0.85 ? 1.24 : aspect < 1.15 ? 1.1 : 1.0;
  const aerialPad = aspect < 0.85 ? 1.14 : aspect < 1.15 ? 1.06 : 1.0;
  const orbitPad = aspect < 0.85 ? 1.18 : aspect < 1.15 ? 1.08 : 1.0;

  let px = 0, py = targetY + 0.4, pz = 4.6;
  let tx = 0, ty = targetY, tz = 0;
  let fovDeg = focalMmToFovDeg(focalMm);
  let rollRad = 0;

  switch (presetId) {
    case "low-drone-flythrough": {
      const wp = [
        [0.0, 2.95, 11.2],
        [1.05, 2.08, 7.65],
        [0.45, 1.52, 4.15 * aerialPad],
        [3.35 * aerialPad, 2.08, 2.75 * aerialPad],
        [4.55 * aerialPad, 3.18, 0.72 * aerialPad],
      ];
      [px, py, pz] = evalCatmullRom3(wp, e);
      tx = lerp(0.0, 0.08, Math.sin(e * Math.PI));
      ty = lerp(targetY + 0.28, targetY + 0.08, e);
      tz = lerp(-0.9, 0.0, clamp01(e * 1.45));
      rollRad = -Math.sin(e * Math.PI * 2) * 0.075;
      break;
    }
    case "fpv-dive-pullup": {
      const dive = clamp01(0.24 * uLin + 0.76 * smootherstep(uLin));
      const wp = [
        [-1.35, 5.65, 10.6],
        [-0.75, 3.55, 6.7],
        [1.15 * aerialPad, 1.38, 3.3 * aerialPad],
        [2.75 * aerialPad, 2.75, 2.85 * aerialPad],
        [2.35 * aerialPad, 4.95, 4.15 * aerialPad],
      ];
      [px, py, pz] = evalCatmullRom3(wp, dive);
      const lift = clamp01((dive - 0.56) / 0.44);
      tx = lerp(0.0, -0.15, dive);
      ty = targetY + 0.16 + lift * 0.68;
      tz = lerp(-1.2, -2.4, lift);
      rollRad = -Math.sin(dive * Math.PI) * 0.21;
      break;
    }
    case "drone-topdown-spiral": {
      const az = lerp(0.1, Math.PI * 0.92, e), r = lerp(1.5, 3.05, e) * aerialPad;
      px = Math.sin(az) * r; py = lerp(3.25, 10.8, e); pz = Math.cos(az) * r; ty = targetY * 0.82;
      break;
    }
    case "crane-jib-reveal": {
      const az = lerp(-0.42, 0.56, e), r = lerp(4.85, 4.45, e) * aerialPad;
      px = Math.sin(az) * r; py = lerp(0.66, 4.78, e); pz = Math.cos(az) * r;
      ty = lerp(targetY + 0.12, targetY - 0.04, e);
      break;
    }
    case "product-360-macro": {
      const az = e * Math.PI * 2, r = 4.85 * orbitPad + Math.sin(az * 2) * 0.14;
      px = Math.sin(az) * r; py = targetY + 0.34 + Math.sin(az) * 0.26; pz = Math.cos(az) * r;
      ty = targetY - 0.12;
      break;
    }
    case "hero-low-angle-push": {
      const r = lerp(6.15, 3.05, e) * portraitPad, az = lerp(-0.14, 0.12, e);
      px = Math.sin(az) * r; py = lerp(0.68, 0.96, e); pz = Math.cos(az) * r; ty = targetY + 0.12;
      break;
    }
    case "macro-slider-glide": {
      const span = 2.6 * aerialPad;
      px = lerp(-span, span, e);
      py = targetY + 0.16 + Math.sin(e * Math.PI) * 0.12;
      pz = 3.95 * portraitPad;
      tx = lerp(-0.16, 0.16, e);
      break;
    }
    case "silhouette-rim-sweep": {
      const az = lerp(-Math.PI * 0.48, Math.PI * 0.48, e), r = (3.95 - Math.sin(e * Math.PI) * 0.5) * orbitPad;
      px = Math.sin(az) * r; py = targetY + 0.14 + Math.sin(e * Math.PI) * 0.3; pz = Math.cos(az) * r;
      break;
    }
    case "tabletop-tilt-drop": {
      const pitch = lerp(1.1, 0.12, e), az = lerp(-0.36, 0.24, e), r = lerp(5.15, 3.55, e) * orbitPad;
      px = Math.sin(az) * Math.cos(pitch) * r; py = targetY + Math.sin(pitch) * r; pz = Math.cos(az) * Math.cos(pitch) * r;
      break;
    }
    case "shoulder-reveal": {
      const az = lerp(-2.42, 0.44, e), r = lerp(3.15, 4.35, e) * orbitPad;
      px = Math.sin(az) * r; py = lerp(targetY + 0.36, targetY + 0.22, e); pz = Math.cos(az) * r;
      tx = lerp(0.56, 0.0, e); ty = lerp(targetY + 0.14, targetY + 0.02, e); tz = lerp(-0.22, 0.0, e);
      break;
    }
    case "oner-dolly-track-arc": {
      const wp = [
        [-0.45, 1.78, 6.8 * aerialPad],
        [0.0, targetY + 0.16, 3.15 * orbitPad],
        [3.25 * orbitPad, targetY + 0.48, 1.35 * orbitPad],
        [3.65 * orbitPad, targetY + 0.92, 3.55 * orbitPad],
        [2.65 * aerialPad, 3.45, 7.65 * aerialPad],
      ];
      [px, py, pz] = evalCatmullRom3(wp, e);
      rollRad = Math.sin(e * Math.PI * 2) * 0.035;
      break;
    }
    case "dutch-tension-creep": {
      const r = lerp(5.35, 2.95, e) * orbitPad, az = lerp(-0.52, -0.18, e);
      px = Math.sin(az) * r; py = lerp(targetY - 0.14, targetY + 0.26, e); pz = Math.cos(az) * r;
      ty = targetY + 0.06;
      rollRad = lerp(0.148, -0.078, e);
      break;
    }
    case "pullback-world-reveal": {
      const r = lerp(2.85, 8.85, e) * aerialPad, az = lerp(0.15, -0.18, e);
      px = Math.sin(az) * r; py = lerp(targetY + 0.15, 4.35, e); pz = Math.cos(az) * r;
      ty = lerp(targetY, targetY + 0.34, e);
      break;
    }
    case "whip-orbit-cut": {
      const ramp = clamp01(0.08 * uLin + 0.92 * smootherstep(smootherstep(uLin)));
      const az = lerp(-1.55, 2.1, ramp), r = (3.95 - Math.sin(ramp * Math.PI) * 0.62) * orbitPad;
      px = Math.sin(az) * r; py = targetY + 0.25 + Math.sin(ramp * Math.PI) * 0.65; pz = Math.cos(az) * r;
      rollRad = Math.sin(ramp * Math.PI) * 0.075;
      break;
    }
    case "hitchcock-dolly-zoom": {
      const zc = clamp01(0.15 * uLin + 0.85 * smootherstep(uLin));
      fovDeg = focalMmToFovDeg(lerp(24, 85, zc));
      const exactDist = Math.min(11.6, (1.38 * aerialPad) / Math.tan(((fovDeg * Math.PI) / 180) * 0.5));
      const az = lerp(-0.08, 0.08, zc);
      px = Math.sin(az) * exactDist; py = targetY + lerp(0.18, 0.36, zc); pz = Math.cos(az) * exactDist;
      break;
    }
    case "pendulum-arc-sway": {
      const swing = Math.sin((e - 0.5) * Math.PI), az = swing * 0.84;
      const r = (3.85 + Math.cos(e * Math.PI * 2) * 0.22) * orbitPad;
      px = Math.sin(az) * r; py = targetY + 0.22 + Math.sin(e * Math.PI * 2) * 0.24; pz = Math.cos(az) * r;
      rollRad = -swing * 0.032;
      break;
    }
    case "spiral-ascent-showcase": {
      const az = lerp(-0.4, Math.PI * 1.5 - 0.4, e), r = lerp(4.35, 3.65, e) * orbitPad;
      px = Math.sin(az) * r; py = lerp(0.58, 4.85, e); pz = Math.cos(az) * r;
      ty = lerp(targetY + 0.05, targetY - 0.05, e);
      break;
    }
    default:
      px = lerp(-4.0, 4.0, e); py = lerp(2.45, 2.85, e); pz = lerp(7.2, 6.6, e) * aerialPad;
      tx = lerp(-0.42, 0.42, e); ty = targetY + 0.15;
      break;
  }

  if (py < 0.44) py = 0.44;
  const dist = Math.hypot(px - tx, py - ty, pz - tz);
  if (dist < 2.05 && dist > 1e-4) {
    const s = 2.05 / dist;
    px = tx + (px - tx) * s;
    py = Math.max(0.44, ty + (py - ty) * s);
    pz = tz + (pz - tz) * s;
  }
  return [
    Number(px.toFixed(4)),
    Number(py.toFixed(4)),
    Number(pz.toFixed(4)),
    Number(tx.toFixed(4)),
    Number(ty.toFixed(4)),
    Number(tz.toFixed(4)),
    Number(fovDeg.toFixed(3)),
    Number(rollRad.toFixed(4)),
  ];
}

function computeAutoDepthRange({ sceneMeta, presetId, focalMm, easing, aspect }) {
  let dMin = Infinity;
  let dMax = 0;
  for (let i = 0; i <= 24; i++) {
    const p = evaluatePose(presetId, i / 24, { focalMm, easing, targetY: sceneMeta.heroTargetY, aspect });
    const d = Math.hypot(p[0] - p[3], p[1] - p[4], p[2] - p[5]);
    if (d < dMin) dMin = d;
    if (d > dMax) dMax = d;
  }
  const near = Math.max(0.5, Number(Math.min(dMin - 1.35, sceneMeta.depthRange[0] + 1.5).toFixed(1)));
  const bgSpan =
    sceneMeta.id === "canyon-monolith"
      ? 24.5
      : sceneMeta.id === "shibuya-crossing"
        ? 18.5
        : sceneMeta.id === "minimal-studio"
          ? 12.0
          : 8.5;
  const far = Math.max(near + 6.0, Number(Math.min(44.0, dMax + bgSpan).toFixed(1)));
  return [near, far];
}

function buildSceneCode(sceneId) {
  if (sceneId === "ecommerce-plinth") {
    return `  // Scene: Product Studio Pedestal (ecommerce-plinth) — grounded hero at Y=0.24
  add(new THREE.CylinderGeometry(1.55, 1.72, 0.14, 48), 0, 0.07, 0);
  add(new THREE.CylinderGeometry(1.22, 1.32, 0.10, 48), 0, 0.19, 0);
  for (let i = -3; i <= 3; i++) {
    const ang = (i / 3) * 0.62 + Math.PI;
    const h = 5.4 + (3 - Math.abs(i)) * 0.7;
    add(new THREE.BoxGeometry(1.6, h, 0.36), Math.sin(ang) * 11.8, h * 0.5, Math.cos(ang) * 11.8, 0, ang, 0);
  }
  add(new THREE.BoxGeometry(0.45, 4.6, 3.4), -8.8, 2.3, -4.6, 0, 0.42, 0);
  add(new THREE.BoxGeometry(0.45, 4.6, 3.4), 8.8, 2.3, -4.6, 0, -0.42, 0);
  const hero = add(new THREE.CapsuleGeometry(0.38, 0.88, 12, 24), 0, 0.24 + 0.82, 0);`;
  }
  if (sceneId === "minimal-studio") {
    return `  // Scene: Brutalist Gallery Loft (minimal-studio) — skylight beams y=14.2, clear arena |x|<=6.8
  add(new THREE.BoxGeometry(22, 14.5, 0.6), 0, 7.25, -9.8);
  add(new THREE.BoxGeometry(7.2, 6.2, 0.9), -7.4, 3.1, -9.2);
  add(new THREE.BoxGeometry(7.2, 6.2, 0.9), 7.4, 3.1, -9.2);
  for (let z = -8.5; z <= -2.5; z += 3.0) add(new THREE.BoxGeometry(21, 0.55, 0.45), 0, 14.2, z);
  for (const s of [-1, 1]) {
    for (const z of [-6.8, -2.4, 2.2, 6.8]) {
      add(new THREE.CylinderGeometry(0.46, 0.5, 14.2, 20), s * 7.8, 7.1, z);
      add(new THREE.BoxGeometry(1.25, 0.28, 1.25), s * 7.8, 0.14, z);
    }
  }
  add(new THREE.BoxGeometry(2.6, 0.16, 2.6), 0, 0.08, 0);
  add(new THREE.BoxGeometry(2.8, 0.44, 0.78), -4.6, 0.22, -6.4, 0, 0.25, 0);
  const hero = add(new THREE.CapsuleGeometry(0.38, 0.88, 12, 24), 0, 0.16 + 0.82, 0);`;
  }
  if (sceneId === "canyon-monolith") {
    return `  // Scene: Basalt Canyon & Arch (canyon-monolith) — clear canyon corridor |x|<=6.4
  const strata = [
    [-9.8, 1.4, -10, 6.0, 2.8, 28], [-12.4, 3.8, -8, 6.2, 7.6, 30], [-15.2, 6.5, -5, 6.4, 13.0, 32], [-9.6, 1.1, 10.5, 5.2, 2.2, 11],
    [9.8, 1.5, -10, 6.0, 3.0, 28],  [12.4, 4.2, -8, 6.2, 8.4, 30],  [15.2, 7.0, -5, 6.4, 14.0, 32],  [9.6, 1.2, 10.5, 5.2, 2.4, 11],
  ];
  for (const [x, y, z, w, h, d] of strata) add(new THREE.BoxGeometry(w, h, d), x, y, z);
  add(new THREE.BoxGeometry(1.8, 8.8, 2.2), -5.8, 4.4, -7.2);
  add(new THREE.BoxGeometry(1.8, 8.8, 2.2), 5.8, 4.4, -7.2);
  add(new THREE.BoxGeometry(13.6, 1.5, 2.5), 0, 8.4, -7.2);
  add(new THREE.BoxGeometry(9.5, 11.0, 4.5), -6.5, 5.5, -19.5);
  add(new THREE.BoxGeometry(11.0, 14.5, 4.5), 5.8, 7.25, -22.0);
  add(new THREE.BoxGeometry(7.2, 8.5, 3.8), 0.2, 4.25, -24.5);
  add(new THREE.CylinderGeometry(1.65, 2.05, 0.18, 8), 0, 0.09, 0);
  const hero = add(new THREE.CapsuleGeometry(0.38, 0.92, 12, 24), 0, 0.18 + 0.84, 0);`;
  }
  return `  // Scene: Urban Crossing Plaza (shibuya-crossing) — zero painted zebra stripes, clear avenues
  for (const [sx, sz] of [[-12.6, -12.6], [12.6, -12.6], [-12.6, 12.6], [12.6, 12.6]]) {
    add(new THREE.BoxGeometry(13.6, 0.16, 13.6), sx, 0.08, sz);
  }
  const towers = [
    [-8.4, -8.4, 3.8, 12.5, 3.8], [8.4, -8.4, 4.0, 15.2, 3.8],
    [-8.4, 8.4, 3.8, 11.2, 4.0],  [8.4, 8.4, 4.0, 13.8, 3.8],
    [-13.8, -8.4, 4.0, 18.5, 4.0], [13.8, -8.4, 4.0, 20.5, 4.0],
    [-8.4, -13.8, 4.0, 16.5, 4.0], [8.4, -13.8, 4.0, 17.8, 4.0],
  ];
  for (const [bx, bz, bw, bh, bd] of towers) {
    add(new THREE.BoxGeometry(bw, bh, bd), bx, bh * 0.5, bz);
    add(new THREE.BoxGeometry(bw + 0.24, 0.24, bd + 0.24), bx, 3.2, bz);
  }
  add(new THREE.BoxGeometry(14.4, 0.72, 2.2), 0, 7.8, -12.8);
  const hero = add(new THREE.CapsuleGeometry(0.38, 0.88, 12, 24), 0, 0.82, 0);`;
}

function generateComfyUIScript({ preset, sceneMeta, pass, duration, fps, focalMm, easing, width, height, normalSpace = "view", format = "comfyui-node" }) {
  const [dNear, dFar] = computeAutoDepthRange({ sceneMeta, presetId: preset.id, focalMm, easing, aspect: width / height });
  const samples = Array.from({ length: 61 }, (_, i) =>
    evaluatePose(preset.id, i / 60, { focalMm, easing, targetY: sceneMeta.heroTargetY, aspect: width / height })
  );
  const nSpace = normalSpace === "world" ? "world" : "view";
  const isEsm = format === "esm";
  const sceneCode = buildSceneCode(sceneMeta.id);

  const factoryBody = `function createMotion3DPrevis({ THREE, renderer, scene: hostScene, camera: hostCamera, width = ${width}, height = ${height}, pass = "${pass}" }) {
  const DURATION = ${duration};
  const FPS = ${fps};
  const scene = hostScene || new THREE.Scene();
  const camera = hostCamera || new THREE.PerspectiveCamera(38, width / height, 0.1, 160);
  camera.aspect = width / height;

  const clayMat = new THREE.MeshStandardMaterial({ color: 0xdcdfe5, roughness: 0.92, metalness: 0.0 });
  const depthMat = new THREE.ShaderMaterial({
    uniforms: { uDepthNear: { value: ${dNear} }, uDepthFar: { value: ${dFar} } },
    vertexShader: "varying float vD; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vD = -mv.z; gl_Position = projectionMatrix * mv; }",
    fragmentShader: "uniform float uDepthNear; uniform float uDepthFar; varying float vD; void main(){ float d = clamp((vD - uDepthNear)/max(0.05, uDepthFar - uDepthNear), 0.0, 1.0); gl_FragColor = vec4(vec3(1.0 - d), 1.0); }",
  });
  const normalMat = new THREE.ShaderMaterial({
    uniforms: { uWorld: { value: ${nSpace === "world" ? "1.0" : "0.0"} } },
    vertexShader: "varying vec3 vVN; varying vec3 vWN; void main(){ vVN = normalize(normalMatrix * normal); vWN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
    fragmentShader: "uniform float uWorld; varying vec3 vVN; varying vec3 vWN; void main(){ vec3 n = mix(normalize(vVN), normalize(vWN), uWorld); gl_FragColor = vec4(n * 0.5 + 0.5, 1.0); }",
  });
  const wireMat = new THREE.MeshBasicMaterial({ color: 0x7dd3fc, wireframe: true });

  const hemi = new THREE.HemisphereLight(0xf6f8fc, 0x8d95a4, 1.25);
  const key = new THREE.DirectionalLight(0xffffff, 1.45);
  key.position.set(8.5, 16.5, 9.5);
  const rim = new THREE.DirectionalLight(0xdce6f5, 0.62);
  rim.position.set(-9.5, 7.5, -8.5);
  scene.add(hemi, key, rim);

  const worldGroup = new THREE.Group();
  const add = (geo, x, y, z, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, clayMat);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    worldGroup.add(m);
    return m;
  };
  add(new THREE.PlaneGeometry(120, 120), 0, 0, 0, -Math.PI / 2, 0, 0);
${sceneCode}
  scene.add(worldGroup);

  const gridHelper = new THREE.GridHelper(32, 32, 0xd8f86b, 0x2a3548);
  gridHelper.position.y = 0.01;
  gridHelper.visible = false;
  scene.add(gridHelper);

  let activePass = pass;
  function setPass(mode) {
    activePass = mode || "clay";
    gridHelper.visible = activePass === "wireframe";
    if (activePass === "depth") {
      renderer.toneMapping = THREE.NoToneMapping;
      scene.background = new THREE.Color(0x000000);
      scene.fog = null;
      scene.overrideMaterial = depthMat;
    } else if (activePass === "normal") {
      renderer.toneMapping = THREE.NoToneMapping;
      scene.background = new THREE.Color(${nSpace === "world" ? "0x808080" : "0x8080ff"});
      scene.fog = null;
      scene.overrideMaterial = normalMat;
    } else if (activePass === "wireframe") {
      renderer.toneMapping = THREE.NoToneMapping;
      scene.background = new THREE.Color(0x0a0e16);
      scene.fog = null;
      scene.overrideMaterial = wireMat;
    } else {
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.02;
      scene.background = new THREE.Color(0xcfd4dc);
      scene.fog = new THREE.Fog(0xcfd4dc, 16, 56);
      scene.overrideMaterial = clayMat;
    }
  }
  setPass(pass);

  // 61 collision-free keyframes for "${preset.id}" (${sceneMeta.id})
  const SAMPLES = ${JSON.stringify(samples)};
  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const lerp = (a, b, t) => a + (b - a) * t;

  function seek(tSec) {
    const u = clamp01((Number(tSec) || 0) / DURATION);
    const idxF = u * (SAMPLES.length - 1);
    const i0 = Math.min(SAMPLES.length - 2, Math.floor(idxF));
    const f = idxF - i0;
    const a = SAMPLES[i0], b = SAMPLES[i0 + 1];
    camera.position.set(lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f));
    camera.fov = lerp(a[6], b[6], f);
    camera.updateProjectionMatrix();
    camera.lookAt(lerp(a[3], b[3], f), lerp(a[4], b[4], f), lerp(a[5], b[5], f));
    const roll = lerp(a[7], b[7], f);
    if (Math.abs(roll) > 1e-4) camera.rotateZ(roll);
    if (activePass === "wireframe") {
      gridHelper.visible = false;
      renderer.render(scene, camera);
      const prevBg = scene.background;
      const prevAuto = renderer.autoClear;
      scene.background = null;
      scene.overrideMaterial = null;
      worldGroup.visible = false;
      gridHelper.visible = true;
      renderer.autoClear = false;
      renderer.render(scene, camera);
      renderer.autoClear = prevAuto;
      scene.background = prevBg;
      worldGroup.visible = true;
      scene.overrideMaterial = wireMat;
    } else {
      renderer.render(scene, camera);
    }
  }

  if (typeof window !== "undefined") {
    window.__KINO_RENDER__ = { width, height, fps: FPS, duration: DURATION, seek, setPass };
  }
  return { scene, camera, hero, duration: DURATION, fps: FPS, seek, setPass };
}`;

  const header = `// Motion3D ComfyUI-Compatible Pure Three.js r180+ Camera Script (MIT License, Zero CDN)
// Format: ${isEsm ? "ESM Module (export)" : "ComfyUI Three.js Node Snippet (paste-ready, zero top-level export)"}
// Preset: ${preset.name_en} (${preset.id}) | Scene: ${sceneMeta.name_en} (${sceneMeta.id})
// Pass: ${pass.toUpperCase()} | Spec: ${width}x${height} @ ${fps}fps | Duration: ${duration}s | Lens: ${focalMm}mm | Depth: [${dNear}m, ${dFar}m]
// Browser Studio: https://motion3d.dev/tools/3d-camera-previs/`;

  if (isEsm) {
    return `${header}\n\nexport ${factoryBody}\n`;
  }

  return `${header}\n\n${factoryBody}

// Auto-bind when pasted directly into a ComfyUI Three.js Node providing THREE & renderer globals
if (typeof globalThis !== "undefined") {
  globalThis.createMotion3DPrevis = createMotion3DPrevis;
}
if (typeof THREE !== "undefined" && typeof renderer !== "undefined") {
  const __m3d = createMotion3DPrevis({
    THREE,
    renderer,
    scene: typeof scene !== "undefined" ? scene : undefined,
    camera: typeof camera !== "undefined" ? camera : undefined,
  });
  __m3d.seek(0);
}
`;
}

export function getCameraPrevisScript({
  preset,
  query,
  group = "all",
  scene = "shibuya-crossing",
  pass = "clay",
  duration = 8,
  fps = 24,
  focal_mm,
  easing = "cinema-smooth",
  aspect = "16:9",
  format = "comfyui-node",
  normal_space = "view",
  origin = "https://motion3d.dev",
  withUtm = (u) => u,
} = {}) {
  const baseOrigin = String(origin || "https://motion3d.dev").replace(/\/+$/, "");
  const toolUrl = withUtm(`${baseOrigin}/tools/3d-camera-previs/`, "camera_previs");
  const normalizedPass = PREVIS_PASSES.includes(String(pass || "").toLowerCase()) ? String(pass).toLowerCase() : "clay";
  const normalizedGroup = PREVIS_GROUPS.includes(String(group || "").toLowerCase()) ? String(group).toLowerCase() : "all";
  const normalizedEasing = PREVIS_EASINGS.includes(String(easing || "").toLowerCase()) ? String(easing).toLowerCase() : "cinema-smooth";
  const normalizedFormat = PREVIS_FORMATS.includes(String(format || "").toLowerCase()) ? String(format).toLowerCase() : "comfyui-node";
  const sceneMeta = PREVIS_SCENES.find((s) => s.id === String(scene || "").toLowerCase()) || PREVIS_SCENES[0];
  const dur = [5, 8, 11].includes(Number(duration)) ? Number(duration) : Math.max(2, Math.min(20, Number(duration) || 8));
  const targetFps = Number(fps) === 30 ? 30 : 24;
  const [width, height] =
    aspect === "9:16" ? [720, 1280] : aspect === "1:1" ? [1024, 1024] : aspect === "1080p" ? [1920, 1080] : [1280, 720];

  if (preset && String(preset).trim()) {
    const cleanId = String(preset).trim().toLowerCase();
    const found = PREVIS_CAMERA_PRESETS.find((p) => p.id === cleanId);
    if (!found) {
      return {
        isError: true,
        text: `Unknown camera preset "${preset}". Valid presets (${PREVIS_CAMERA_PRESETS.length}): ${PREVIS_CAMERA_PRESETS.map((p) => p.id).join(", ")}`,
      };
    }
    const focalMm = Number.isFinite(Number(focal_mm)) && Number(focal_mm) > 0 ? Number(focal_mm) : found.default_focal_mm;
    const script = generateComfyUIScript({
      preset: found,
      sceneMeta,
      pass: normalizedPass,
      duration: dur,
      fps: targetFps,
      focalMm,
      easing: normalizedEasing,
      width,
      height,
      normalSpace: normal_space,
      format: normalizedFormat,
    });
    return {
      isError: false,
      payload: {
        mode: "script",
        format: normalizedFormat,
        license: "MIT",
        auth_required: false,
        threejs_compat: "r180+ / r187",
        tool_url: toolUrl,
        preset: {
          id: found.id,
          group: found.group,
          name_en: found.name_en,
          name_zh: found.name_zh,
          default_focal_mm: found.default_focal_mm,
        },
        config: {
          scene: sceneMeta.id,
          pass: normalizedPass,
          normal_space: normal_space === "world" ? "world" : "view",
          duration_s: dur,
          fps: targetFps,
          focal_mm: focalMm,
          easing: normalizedEasing,
          resolution: `${width}x${height}`,
          anti_bleed: true,
        },
        seedance_prompt: `Use the clean matte ${normalizedPass} 3D reference video ONLY for exact camera trajectory and spatial perspective. Camera motion: ${found.prompt_en}, ${focalMm}mm cinema lens, ${targetFps}fps. Redraw every surface with rich materials. Negative: no painted crosswalk stripes, no flat gray clay bleed-through.`,
        cli_tri_delivery_command: `node render-4k-mp4.mjs scene.html --width ${width} --height ${height} --fps ${targetFps} --pass ${normalizedPass} --out out/${found.id}_${normalizedPass}.mp4`,
        comfyui_threejs_script: script,
      },
    };
  }

  let list = normalizedGroup === "all"
    ? PREVIS_CAMERA_PRESETS
    : PREVIS_CAMERA_PRESETS.filter((p) => p.group === normalizedGroup);

  const q = String(query || "").trim().toLowerCase();
  if (q) {
    const tokens = q.split(/[\s,+/]+/).filter(Boolean);
    const scored = list
      .map((p) => {
        const hay = `${p.id} ${p.group} ${p.name_en} ${p.name_zh} ${p.prompt_en} ${p.tags.join(" ")}`.toLowerCase();
        let score = 0;
        for (const tok of tokens) {
          if (hay.includes(tok)) score += p.id.includes(tok) ? 4 : 2;
        }
        return { p, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);
    if (scored.length > 0) list = scored.map((x) => x.p);
  }

  return {
    isError: false,
    payload: {
      mode: "list",
      license: "MIT",
      auth_required: false,
      total_presets: PREVIS_CAMERA_PRESETS.length,
      returned_count: list.length,
      supported_passes: PREVIS_PASSES,
      supported_formats: PREVIS_FORMATS,
      supported_scenes: PREVIS_SCENES.map((s) => ({ id: s.id, name_en: s.name_en, name_zh: s.name_zh })),
      browser_tool_url: toolUrl,
      next_step_hint:
        "Call get_camera_previs_script with { preset: '<id>', pass: 'clay' | 'depth' | 'normal' | 'wireframe', scene: 'shibuya-crossing' | 'ecommerce-plinth' | 'minimal-studio' | 'canyon-monolith', format: 'comfyui-node' | 'esm', duration: 8, fps: 24 } to retrieve a runnable ComfyUI Three.js r180+ camera script.",
      presets: list.map((p) => ({
        id: p.id,
        group: p.group,
        name_en: p.name_en,
        name_zh: p.name_zh,
        default_focal_mm: p.default_focal_mm,
        motion_summary: p.prompt_en,
        tags: p.tags,
      })),
    },
  };
}
