/**
 * Motion3D Pillar 2 — Composable Multi-Framework Integration Contract (`compose_motion3d_plan`)
 * ----------------------------------------------------------------------------
 * Runtime-agnostic (shared by Local Stdio MCP and Cloudflare Worker).
 *
 * Accepts 1..6 Motion3D asset slugs (3D works, Shadcn/TSL blocks, Video Skills,
 * or MIT Craft Skills) + target framework (`nextjs-app-router` | `vite-react` |
 * `vue3` | `vanilla-html`) and returns an actionable, pitfall-proof integration
 * plan with exact pinned dependencies (`three@0.187.0`, `three-advanced-techniques`
 * when needed), editable business slots, Next.js 15/16-safe client wrapper scaffolds,
 * inline fallback dimensions (zero Tailwind-missing resize loop), WebGPU->WebGL2
 * TSL-safe fallback (`WebGPURenderer({ forceWebGL: true })`), 100% resource disposal,
 * and optional pure-MIT `animejs@5` (`animejs/adapters/three`) deterministic clock.
 */

import { getOpenPreviewInfo } from "./open-previews.js";
import { deriveWorkV2Fields } from "./taxonomy.js";
import { normalizeRegistryBlockName, isTslRegistryBlock } from "./tools-registry.js";
import { PREVIS_CAMERA_PRESETS, getCameraPrevisScript } from "./previs-scripts.js";

export const COMPOSER_FRAMEWORKS = [
  "nextjs-app-router",
  "vite-react",
  "vue3",
  "vanilla-html",
];

// Zone B: Compute/Storage WebGPU-exclusive TSL blocks that MUST guard on isWebGPUBackend
const COMPUTE_TSL_SLUGS = new Set([
  "tsl-softbox-shadow",
  "tsl-motion-blur",
  "tsl-curl-fluid-compute",
  "tsl-strand-physics",
  "tsl-reaction-diffusion",
]);

// Official v3.1 TSL blocks that import MIT `three-advanced-techniques`
const TSL_ADVANCED_TECHNIQUES_SLUGS = new Set([
  "tsl-chromatic-bloom-hero",
  "tsl-curl-fluid-compute",
  "tsl-fast-gtao-stage",
  "tsl-motion-blur",
  "tsl-newton-ssr",
  "tsl-reaction-diffusion",
  "tsl-softbox-shadow",
  "tsl-strand-physics",
  "tsl-taau-upscaler",
]);

async function fetchAgentSkillsList(client, cat) {
  if (Array.isArray(cat?.agent_skills) && cat.agent_skills.length > 0) {
    return cat.agent_skills;
  }
  if (typeof client.getAgentSkills === "function") {
    try {
      const data = await client.getAgentSkills();
      if (Array.isArray(data)) return data;
      if (Array.isArray(data?.items)) return data.items;
      if (Array.isArray(data?.skills)) return data.skills;
    } catch {}
  }
  return [];
}

function buildDisposalHelperSnippet() {
  return `// 100% WebGL / WebGPU leak-free resource disposal (prevents "Too many active WebGL contexts")
export function disposeMotion3DResources({
  scene,
  renderer,
  rafId = null,
  observers = [],
  listeners = [],
  renderTargets = [],
  postProcessing = null,
} = {}) {
  if (rafId !== null) cancelAnimationFrame(rafId);
  if (renderer && typeof renderer.setAnimationLoop === "function") {
    renderer.setAnimationLoop(null);
  }
  for (const obs of observers) {
    try { obs?.disconnect?.(); } catch {}
  }
  for (const [target, event, handler, opts] of listeners) {
    try { target?.removeEventListener?.(event, handler, opts); } catch {}
  }
  if (scene && typeof scene.traverse === "function") {
    const textureProps = ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap", "aoMap", "alphaMap", "envMap", "bumpMap", "displacementMap"];
    scene.traverse((obj) => {
      if (obj.geometry && typeof obj.geometry.dispose === "function") {
        obj.geometry.dispose();
      }
      const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
      for (const mat of mats) {
        for (const prop of textureProps) {
          if (mat?.[prop] && typeof mat[prop].dispose === "function") {
            mat[prop].dispose();
          }
        }
        if (typeof mat?.dispose === "function") mat.dispose();
      }
    });
  }
  for (const rt of renderTargets) {
    try { rt?.dispose?.(); } catch {}
  }
  try { postProcessing?.dispose?.(); } catch {}
  try { renderer?.dispose?.(); } catch {}
}`;
}

function buildWebGpuFallbackContract(hasWebGpu, hasComputeZone) {
  return {
    requires_webgpu_renderer: hasWebGpu,
    has_compute_storage_zone: hasComputeZone,
    zone_rules: {
      zone_a_fragment_safe:
        "0-Compute Fragment-Safe TSL blocks auto-compile to WebGL2 via WebGPURenderer({ forceWebGL: !hasWebGPU }) with zero TSL NodeMaterial crashes.",
      zone_b_compute_exclusive:
        "Compute/Storage TSL blocks (tsl-softbox-shadow, tsl-motion-blur, tsl-curl-fluid-compute, tsl-strand-physics, tsl-reaction-diffusion) MUST branch on `Boolean(renderer.backend?.isWebGPUBackend)` before calling `renderer.compute()` and provide a WebGL2 fallback.",
    },
    boot_snippet: `'use client';
import * as THREE from "three";

/**
 * Adaptive renderer factory:
 * - For TSL / NodeMaterial scenes (useTsl: true), boots WebGPURenderer({ forceWebGL: !hasWebGPU })
 *   so TSL NodeMaterials compile seamlessly to WebGL2 when navigator.gpu is absent.
 * - Caller MUST call renderer.dispose() on unmount.
 */
export async function createAdaptiveRenderer(canvas, { useTsl = ${hasWebGpu ? "true" : "false"} } = {}) {
  const hasWebGPU = typeof navigator !== "undefined" && Boolean(navigator.gpu);
  if (useTsl || hasWebGPU) {
    try {
      const { WebGPURenderer } = await import("three/webgpu");
      const renderer = new WebGPURenderer({ canvas, antialias: true, alpha: true, forceWebGL: !hasWebGPU });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      await renderer.init();
      const isWebGPU = Boolean(renderer.backend?.isWebGPUBackend);
      return { renderer, isWebGPU, mode: isWebGPU ? "webgpu" : "webgl2-via-webgpurenderer" };
    } catch {
      // Fall through cleanly to universal WebGL2 for standard Mesh/ShaderMaterial scenes
    }
  }
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  return { renderer, isWebGPU: false, mode: "webgl2" };
}`,
  };
}

function buildRendererInitLines({ hasWebGpu, hasComputeZone, ts = true }) {
  const computeBranch = hasComputeZone
    ? `\n      const isWebGPU = Boolean(renderer.backend?.isWebGPUBackend);\n      if (isWebGPU) {\n        // Zone B: safe to dispatch WebGPU compute/storage TSL passes here\n      } else {\n        // WebGL2 fallback path (never call renderer.compute() without isWebGPUBackend)\n      }`
    : "";

  if (hasWebGpu) {
    const gpuCheck = ts
      ? 'typeof navigator !== "undefined" && Boolean((navigator as { gpu?: unknown }).gpu)'
      : 'typeof navigator !== "undefined" && Boolean(navigator.gpu)';
    return `      const hasWebGPU = ${gpuCheck};
      try {
        const { WebGPURenderer } = await import("three/webgpu");
        if (disposed) return;
        const gpuRenderer = new WebGPURenderer({ canvas, antialias: true, alpha: true, forceWebGL: !hasWebGPU });
        gpuRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        await gpuRenderer.init();
        if (disposed) { gpuRenderer.dispose(); return; }
        renderer = gpuRenderer;
      } catch {
        if (disposed) return;
        renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
      }${computeBranch}`;
  }

  return `      if (disposed) return;
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.toneMapping = THREE.ACESFilmicToneMapping;${computeBranch}`;
}

const TEXTURE_DISPOSE_JS = `      scene.traverse((obj) => {
        obj.geometry?.dispose?.();
        const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
        mats.forEach((m) => {
          ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap", "aoMap", "alphaMap", "envMap"].forEach((k) => m?.[k]?.dispose?.());
          m?.dispose?.();
        });
      });`;

const TEXTURE_DISPOSE_TS = `      scene.traverse((obj: any) => {
        obj.geometry?.dispose?.();
        const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
        mats.forEach((m: any) => {
          ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap", "aoMap", "alphaMap", "envMap"].forEach((k) => m?.[k]?.dispose?.());
          m?.dispose?.();
        });
      });`;

function buildVideoSkillOnlyContract({ brandName, accentColor, primarySlug }) {
  const safeBrand = String(brandName || "YourBrand").replace(/["`\\]/g, "");
  const safeAccent = /^#[0-9a-f]{3,8}$/i.test(String(accentColor || "")) ? accentColor : "#f5f89b";
  return {
    framework: "video-skill",
    pitfall_guards: [
      "Video Skills are standalone deterministic HTML-to-MP4 pipelines — customize via `brand.json` (`--config brand.json`) before editing render math.",
      "Preserve `window.__KINO_RENDER__.seek(t)` purity (`max_diff === 0`; zero `Date.now()` or `Math.random()` inside `seek`).",
      "Always render a fast (~4s) 6-frame `--qa-sheet` first and verify determinism with `npx motion3d-mcp verify . --video-skill references/starter-template.html --json`.",
    ],
    files: [
      {
        path: "brand.json",
        role: "Clean brand override config passed to scripts/render_video.mjs --config brand.json",
        code: JSON.stringify(
          {
            brand: safeBrand,
            headline: `${safeBrand} — Ship Faster.`,
            subline: "Deterministic 1080p/4K MP4 product film rendered locally at $0/render.",
            accentHex: safeAccent,
            url: `${safeBrand.toLowerCase().replace(/[^a-z0-9]+/g, "") || "yourbrand"}.com`,
          },
          null,
          2
        ),
      },
      {
        path: "render-commands.sh",
        role: "Local QA storyboard, determinism check & 1080p MP4 export commands",
        code: `#!/usr/bin/env bash
set -euo pipefail
# 1. Verify Chrome/Playwright + FFmpeg
node scripts/render_video.mjs --check-env
# 2. Fast 6-frame storyboard QA sheet (~4s)
node scripts/render_video.mjs references/starter-template.html --config brand.json --qa-sheet out/qa_${primarySlug}.png
# 3. Verify frame-exact determinism (max_diff === 0)
npx motion3d-mcp verify . --video-skill references/starter-template.html --json
# 4. Render deterministic 1080p MP4 ($0/render)
node scripts/render_video.mjs references/starter-template.html --config brand.json --out out/${primarySlug}.mp4
`,
      },
    ],
  };
}

function buildFrameworkContract(framework, { brandName, accentColor, background, ink, hasWebGpu, hasComputeZone, usesTslAdvanced, primarySlug }) {
  const safeBrand = String(brandName || "YourBrand").replace(/["`\\]/g, "");
  const safeAccent = /^#[0-9a-f]{3,8}$/i.test(String(accentColor || "")) ? accentColor : "#f5f89b";
  const initLines = buildRendererInitLines({ hasWebGpu, hasComputeZone, ts: framework !== "vanilla-html" });

  const tsAmbientFile = usesTslAdvanced
    ? [
        {
          path: "src/types/three-advanced-techniques.d.ts",
          role: "Strict TypeScript ambient module declaration (eliminates TS7016 for three-advanced-techniques subpaths)",
          code: `declare module "three-advanced-techniques/*" {\n  const mod: any;\n  export default mod;\n}\n`,
        },
      ]
    : [];

  if (framework === "nextjs-app-router") {
    return {
      framework: "nextjs-app-router",
      pitfall_guards: [
        "Next.js 15/16 App Router FORBIDS `dynamic(..., { ssr: false })` inside Server Components — isolate it in a thin `'use client'` wrapper (`components/Motion3DStageClient.tsx`) imported from `app/page.tsx`.",
        "Always include inline layout dimensions on the stage `<section>` and `display: block; width: 100%; height: 100%` on `<canvas>` so apps without Tailwind never hit a +4px/frame ResizeObserver loop.",
        "Check `if (disposed) return;` immediately after `await import(...)` and after `await renderer.init()` so React 18/19 StrictMode creates only 1 active GPU context.",
        "Track `isIntersecting` independently from `document.hidden`, clamp DPR `<= 2`, and dispose geometries, textures, materials, and renderer on unmount.",
      ],
      files: [
        {
          path: "app/page.tsx",
          role: "Server Component (Next.js 14/15/16 compatible — imports Client wrapper, never calls ssr:false directly)",
          code: `import Motion3DStageClient from "@/components/Motion3DStageClient";

export default function Page() {
  return (
    <main style={{ position: "relative", minHeight: "100vh", background: "${background}", color: "${ink}" }}>
      <Motion3DStageClient brandName="${safeBrand}" accentHex="${safeAccent}" />
    </main>
  );
}`,
        },
        {
          path: "components/Motion3DStageClient.tsx",
          role: "Thin 'use client' wrapper hosting next/dynamic({ ssr: false }) cleanly for Next.js 15/16 Turbopack",
          code: `'use client';

import dynamic from "next/dynamic";
import type { Motion3DStageProps } from "./Motion3DStage";

const Motion3DStage = dynamic(() => import("./Motion3DStage"), {
  ssr: false,
  loading: () => (
    <div
      style={{ width: "100%", height: "72vh", background: "${background}" }}
      aria-label="Loading 3D scene"
    />
  ),
});

export default function Motion3DStageClient(props: Motion3DStageProps) {
  return <Motion3DStage {...props} />;
}`,
        },
        {
          path: "components/Motion3DStage.tsx",
          role: "Client 3D host with inline fallback sizing, StrictMode guard, WebGPU/TSL->WebGL2 fallback & full dispose",
          code: `'use client';

import { useEffect, useRef } from "react";
import * as THREE from "three";

export interface Motion3DStageProps {
  brandName?: string;
  accentHex?: string;
  className?: string;
}

export default function Motion3DStage({
  brandName = "${safeBrand}",
  accentHex = "${safeAccent}",
  className = "",
}: Motion3DStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let disposed = false;
    let rafId: number | null = null;
    let isIntersecting = true;
    let renderer: any = null;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(0, 0.4, 4.2);

    // Mount extracted Motion3D scene / shader modules here (e.g. from ${primarySlug})
    const geo = new THREE.IcosahedronGeometry(1.15, 2);
    const mat = new THREE.MeshStandardMaterial({ color: accentHex, metalness: 0.65, roughness: 0.25 });
    const heroMesh = new THREE.Mesh(geo, mat);
    scene.add(heroMesh);
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.4);
    keyLight.position.set(2.5, 4.0, 3.0);
    scene.add(keyLight, new THREE.AmbientLight(0xffffff, 0.45));

    const resize = () => {
      if (!renderer || !container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };

    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const io = new IntersectionObserver(
      (entries) => { isIntersecting = Boolean(entries[0]?.isIntersecting); },
      { threshold: 0.05 }
    );
    io.observe(container);

    const onVisibility = () => { /* paused via document.hidden check without clobbering isIntersecting */ };
    document.addEventListener("visibilitychange", onVisibility);

    (async () => {
${initLines}
      if (disposed) { renderer?.dispose?.(); return; }
      resize();

      const tick = (now: number) => {
        if (disposed) return;
        rafId = requestAnimationFrame(tick);
        if (!isIntersecting || document.hidden) return;
        heroMesh.rotation.y = now * 0.0005;
        heroMesh.rotation.x = Math.sin(now * 0.0003) * 0.25;
        renderer.render(scene, camera);
      };
      rafId = requestAnimationFrame(tick);
    })();

    return () => {
      disposed = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
${TEXTURE_DISPOSE_TS}
      renderer?.setAnimationLoop?.(null);
      renderer?.dispose?.();
    };
  }, [accentHex]);

  return (
    <section
      ref={containerRef}
      className={className}
      style={{ position: "relative", width: "100%", height: "72vh", overflow: "hidden", background: "${background}" }}
      data-brand={brandName}
    >
      <canvas
        ref={canvasRef}
        style={{ display: "block", width: "100%", height: "100%" }}
        aria-label={brandName}
      />
    </section>
  );
}`,
        },
        ...tsAmbientFile,
      ],
    };
  }

  if (framework === "vite-react") {
    return {
      framework: "vite-react",
      pitfall_guards: [
        "Guard async WebGPU/TSL initialization with `if (disposed) return;` both after `await import(...)` and after `await renderer.init()` for React StrictMode safety.",
        "Use `WebGPURenderer({ forceWebGL: !hasWebGPU })` when composing TSL `NodeMaterial` blocks so WebGL2 fallback works with 0 crashes.",
        "Track `isIntersecting` independently from `document.hidden`, clamp DPR `<= 2`, and dispose geometries, textures, materials, and renderer on unmount.",
      ],
      files: [
        {
          path: "src/components/Motion3DStage.tsx",
          role: "Vite + React client 3D host component with WebGPU/TSL->WebGL2 fallback & HMR-safe full dispose",
          code: `import { useEffect, useRef } from "react";
import * as THREE from "three";

export function Motion3DStage({ brandName = "${safeBrand}", accentHex = "${safeAccent}" }: { brandName?: string; accentHex?: string }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;

    let disposed = false;
    let rafId: number | null = null;
    let isIntersecting = true;
    let renderer: any = null;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(0, 0.3, 4.0);

    // Mount extracted Motion3D modules here (e.g. from ${primarySlug})
    const mesh = new THREE.Mesh(
      new THREE.TorusKnotGeometry(0.9, 0.28, 128, 24),
      new THREE.MeshStandardMaterial({ color: accentHex, metalness: 0.7, roughness: 0.22 })
    );
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(2.5, 4.0, 3.0);
    scene.add(mesh, key, new THREE.AmbientLight(0xffffff, 0.5));

    const resize = () => {
      if (!renderer || !host) return;
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };

    const ro = new ResizeObserver(resize);
    ro.observe(host);
    const io = new IntersectionObserver((e) => { isIntersecting = Boolean(e[0]?.isIntersecting); }, { threshold: 0.05 });
    io.observe(host);
    const onVis = () => {};
    document.addEventListener("visibilitychange", onVis);

    (async () => {
${initLines}
      if (disposed) { renderer?.dispose?.(); return; }
      resize();

      const loop = (t: number) => {
        if (disposed) return;
        rafId = requestAnimationFrame(loop);
        if (!isIntersecting || document.hidden) return;
        mesh.rotation.y = t * 0.0006;
        renderer.render(scene, camera);
      };
      rafId = requestAnimationFrame(loop);
    })();

    return () => {
      disposed = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
${TEXTURE_DISPOSE_TS}
      renderer?.setAnimationLoop?.(null);
      renderer?.dispose?.();
    };
  }, [accentHex]);

  return (
    <section ref={hostRef} style={{ position: "relative", width: "100%", height: "72vh", overflow: "hidden", background: "${background}" }} data-brand={brandName}>
      <canvas ref={canvasRef} style={{ display: "block", width: "100%", height: "100%" }} aria-label={brandName} />
    </section>
  );
}`,
        },
        ...tsAmbientFile,
      ],
    };
  }

  if (framework === "vue3") {
    return {
      framework: "vue3",
      pitfall_guards: [
        "NEVER store Three.js `Scene`, `Mesh`, or `Renderer` inside Vue `ref()` / `reactive()` (Vue Proxy breaks Three.js internal typed arrays & WebGL uniforms) — keep them in plain closure variables or `shallowRef`.",
        "Initialize asynchronously inside `onMounted` with `let disposed = false` guard and release every geometry, texture, material, and renderer in `onBeforeUnmount`.",
        "Use `WebGPURenderer({ forceWebGL: !hasWebGPU })` when composing TSL blocks and guard Zone B compute passes on `renderer.backend?.isWebGPUBackend`.",
      ],
      files: [
        {
          path: "src/components/Motion3DStage.vue",
          role: "Vue 3 Composition API 3D stage (Proxy-safe non-reactive Three.js instances + WebGPU/TSL fallback + full dispose)",
          code: `<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import * as THREE from "three";

const props = withDefaults(defineProps<{ brandName?: string; accentHex?: string }>(), {
  brandName: "${safeBrand}",
  accentHex: "${safeAccent}",
});

const hostEl = ref<HTMLElement | null>(null);
const canvasEl = ref<HTMLCanvasElement | null>(null);

let disposed = false;
let rafId: number | null = null;
let ro: ResizeObserver | null = null;
let io: IntersectionObserver | null = null;
let renderer: any = null;
let scene: THREE.Scene | null = null;
let onVis: (() => void) | null = null;

onMounted(async () => {
  const host = hostEl.value;
  const canvas = canvasEl.value;
  if (!host || !canvas) return;

  disposed = false;
  let isIntersecting = true;
  scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.set(0, 0.3, 4.0);

  // Mount extracted Motion3D modules here (e.g. from ${primarySlug})
  const mesh = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1.1, 2),
    new THREE.MeshStandardMaterial({ color: props.accentHex, metalness: 0.65, roughness: 0.25 })
  );
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(2.5, 4.0, 3.0);
  scene.add(mesh, key, new THREE.AmbientLight(0xffffff, 0.5));

  const resize = () => {
    if (!renderer || !host) return;
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  };

  ro = new ResizeObserver(resize);
  ro.observe(host);
  io = new IntersectionObserver((entries) => { isIntersecting = Boolean(entries[0]?.isIntersecting); }, { threshold: 0.05 });
  io.observe(host);
  onVis = () => {};
  document.addEventListener("visibilitychange", onVis);

${initLines}
  if (disposed) { renderer?.dispose?.(); return; }
  resize();

  const tick = (t: number) => {
    if (disposed || !renderer || !scene) return;
    rafId = requestAnimationFrame(tick);
    if (!isIntersecting || document.hidden) return;
    mesh.rotation.y = t * 0.0005;
    renderer.render(scene, camera);
  };
  rafId = requestAnimationFrame(tick);
});

onBeforeUnmount(() => {
  disposed = true;
  if (rafId !== null) cancelAnimationFrame(rafId);
  ro?.disconnect();
  io?.disconnect();
  if (onVis) document.removeEventListener("visibilitychange", onVis);
  scene?.traverse((o: any) => {
    o.geometry?.dispose?.();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    mats.forEach((m: any) => {
      ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap", "aoMap", "alphaMap", "envMap"].forEach((k) => m?.[k]?.dispose?.());
      m?.dispose?.();
    });
  });
  renderer?.setAnimationLoop?.(null);
  renderer?.dispose?.();
  renderer = null;
  scene = null;
});
</script>

<template>
  <section ref="hostEl" class="m3d-stage" :data-brand="brandName">
    <canvas ref="canvasEl" class="m3d-canvas" :aria-label="brandName" />
  </section>
</template>

<style scoped>
.m3d-stage { position: relative; width: 100%; height: 72vh; overflow: hidden; background: ${background}; }
.m3d-canvas { display: block; width: 100%; height: 100%; }
</style>`,
        },
        ...tsAmbientFile,
      ],
    };
  }

  // vanilla-html
  return {
    framework: "vanilla-html",
    pitfall_guards: [
      "Always serve over HTTP (`npx serve .` or `python3 -m http.server 8080`) — NEVER double-click via `file://` (ES modules and shaders fail CORS on `file://`).",
      "Return a clean `destroy()` handle from `mountMotion3DStage(container)` disposing geometries, textures, materials, observers, and renderer.",
      "Track `isIntersecting` independently from `document.hidden` and clamp DPR `Math.min(window.devicePixelRatio || 1, 2)`.",
    ],
    files: [
      {
        path: "src/mountMotion3DStage.js",
        role: "Self-contained Vanilla ES module with WebGPU/TSL->WebGL2 fallback & full mount/destroy lifecycle",
        code: `import * as THREE from "three";

export function mountMotion3DStage(container, { brandName = "${safeBrand}", accentHex = "${safeAccent}" } = {}) {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "display:block;width:100%;height:100%;";
  canvas.setAttribute("aria-label", brandName);
  container.appendChild(canvas);

  let disposed = false;
  let rafId = null;
  let isIntersecting = true;
  let renderer = null;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.set(0, 0.3, 4.0);

  // Mount extracted Motion3D modules here (e.g. from ${primarySlug})
  const mesh = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1.1, 2),
    new THREE.MeshStandardMaterial({ color: accentHex, metalness: 0.65, roughness: 0.25 })
  );
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(2.5, 4.0, 3.0);
  scene.add(mesh, key, new THREE.AmbientLight(0xffffff, 0.5));

  const resize = () => {
    if (!renderer) return;
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  };

  const ro = new ResizeObserver(resize);
  ro.observe(container);
  const io = new IntersectionObserver((entries) => { isIntersecting = Boolean(entries[0]?.isIntersecting); }, { threshold: 0.05 });
  io.observe(container);
  const onVis = () => {};
  document.addEventListener("visibilitychange", onVis);

  (async () => {
${initLines}
    if (disposed) { renderer?.dispose?.(); return; }
    resize();

    const tick = (t) => {
      if (disposed || !renderer) return;
      rafId = requestAnimationFrame(tick);
      if (!isIntersecting || document.hidden) return;
      mesh.rotation.y = t * 0.0005;
      renderer.render(scene, camera);
    };
    rafId = requestAnimationFrame(tick);
  })();

  return {
    destroy() {
      disposed = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
${TEXTURE_DISPOSE_JS}
      renderer?.setAnimationLoop?.(null);
      renderer?.dispose?.();
      canvas.remove();
    },
  };
}`,
      },
    ],
  };
}

function buildAnimeJsV5Recipe() {
  return {
    package: "animejs@^5.0.1",
    license: "MIT (100% open-source core engine + official animejs/adapters/three adapter)",
    compliance_warning:
      "ONLY use pure MIT `animejs` (^5.0.1) and `animejs/adapters/three`. NEVER install, bundle, or reverse-engineer `@animatorkit/editor` (commercial non-MIT license).",
    capabilities: [
      "Direct Three.js Object3D, Camera, Light & Material animation (`import 'animejs/adapters/three'`)",
      "Zero-allocation InstancedMesh / BatchedMesh staggered transforms via `getInstances(mesh)` + `commitChanges(mesh)`",
      "WebGPU TSL `UniformNode` animation (`animate(uGlow, { value: [0, 1] })`)",
      "Deterministic external clock handoff (`engine.useDefaultMainLoop = false` + `timeline.seek(t * 1000)` + `engine.update(t * 1000)`) wired to `window.__KINO_RENDER__.seek(t)` (`max_diff === 0`)",
    ],
    code: `import * as THREE from "three";
import { createTimeline, stagger, engine } from "animejs";
import { getInstances, commitChanges } from "animejs/adapters/three";

/**
 * Pure MIT animejs@5 + Three.js InstancedMesh + WebGPU TSL UniformNode deterministic rig.
 * Plugs straight into Motion3D Dual Cinema's window.__KINO_RENDER__.seek(t) contract (max_diff === 0).
 */
export function createDeterministicAnimeThreeRig({ heroMesh, instancedMesh, tslUniform = null, durationSec = 8 }) {
  engine.useDefaultMainLoop = false;

  const timeline = createTimeline({
    autoplay: false,
    defaults: { ease: "outExpo" },
  });

  if (heroMesh) {
    timeline.add(heroMesh, { y: [-0.4, 0.35], rotateY: [0, 120], duration: durationSec * 1000 }, 0);
  }
  if (instancedMesh) {
    timeline.add(
      getInstances(instancedMesh),
      { y: [0, 1.4], scale: [0.4, 1.15], delay: stagger(28), duration: Math.round(durationSec * 650) },
      120
    );
  }
  if (tslUniform) {
    // Works natively on Three.js WebGPU TSL uniform(0) nodes
    timeline.add(tslUniform, { value: [0, 1], duration: Math.round(durationSec * 800) }, 0);
  }

  return {
    seek(tSec) {
      const clampedMs = Math.max(0, Math.min(durationSec * 1000, Number(tSec || 0) * 1000));
      timeline.seek(clampedMs);
      engine.update(clampedMs);
      if (instancedMesh) commitChanges(instancedMesh);
    },
    dispose() {
      timeline.revert();
    },
  };
}`,
  };
}

/**
 * Tool handler: `compose_motion3d_plan`
 */
// Extractor output is untrusted. Keep design tokens and public copy only.
const brandText = (v,limit=120) => typeof v === "string"
  ? v.replace(/[\u0000-\u001f\u007f<>]/g," ").replace(/\s+/g," ").trim().slice(0,limit) : "";
const brandHex = v => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : null;
export function composerBrand(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw.ok === false) return null;
  const dna = raw.brand_dna ?? raw;
  const p = dna.palette || {};
  const t = dna.typography || {};
  const tone = raw.theme_tone || p.theme_tone;
  const list = (arr,fn,max) => Array.isArray(arr) ? arr.slice(0,max).map(x=>fn(x)).filter(Boolean) : [];
  return {
    brand_name:brandText(raw.brand_name), tagline:brandText(raw.tagline,240),
    highlights:list(raw.highlights,brandText,3), colors:list(raw.colors,brandHex,4),
    theme_color_hex:brandHex(raw.theme_color_hex),
    theme_tone:["dark","light","warm-light"].includes(tone) ? tone : null,
    measured:dna.measured===true || p.measured===true,
    palette:Object.fromEntries(["canvas_bg","surface_bg","ink_primary","accent_primary","accent_secondary"].map(k=>[k,brandHex(p[k])])),
    typography:{heading_font:brandText(t.heading_font,64),body_font:brandText(t.body_font,64),
      style_archetype:brandText(t.style_archetype,40),external_cdn_blocked:true},
    radius_style:["pill","rounded","subtle","sharp"].includes(dna.radius_style) ? dna.radius_style : null,
    logo_hint:brandText(dna.logo_hint,140),
  };
}

export async function composeMotion3DPlan({
  client,
  slugs = [],
  framework = "nextjs-app-router",
  brand_dna,
  brand_name: suppliedName,
  accent_color: suppliedAccent,
  include_animejs = false,
  camera_preset = "",
  origin = "https://motion3d.dev",
  withUtm = (u) => u,
}) {
  const baseOrigin = String(origin || client?.baseUrl || "https://motion3d.dev").replace(/\/+$/, "");
  const brand = composerBrand(brand_dna);
  const brand_name = (brandText(suppliedName) || brand?.brand_name || "YourBrand").replace(/["'\x60\\{}$]/g,"") || "YourBrand";
  const accent_color = typeof suppliedAccent === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(suppliedAccent)
    ? suppliedAccent : brand?.palette.accent_primary || brand?.colors[0] || brand?.theme_color_hex || "#f5f89b";
  const light = ["light","warm-light"].includes(brand?.theme_tone);
  const background = brand?.palette.canvas_bg || (light ? "#faf9f6" : "#06070b");
  const ink = brand?.palette.ink_primary || (light ? "#181818" : "#f4f5f8");
  if (brand) {
    brand.brand_name = brand_name;
    brand.palette.accent_primary = accent_color;
  }
  const cleanSlugs = [
    ...new Set(
      (Array.isArray(slugs) ? slugs : [slugs])
        .map((s) => normalizeRegistryBlockName(s).toLowerCase())
        .filter((s) => /^[a-z0-9][a-z0-9-_]{0,120}$/i.test(s))
    ),
  ].slice(0, 6);

  if (cleanSlugs.length === 0) {
    return {
      isError: true,
      text: JSON.stringify(
        {
          ok: false,
          error_code: "INVALID_SLUGS",
          message: "Provide 1 to 6 valid Motion3D asset slugs in `slugs` (e.g. `[\"stratum-echo\", \"tsl-liquid-glass-card\"]`).",
        },
        null,
        2
      ),
    };
  }

  const fw = COMPOSER_FRAMEWORKS.includes(String(framework || "").toLowerCase())
    ? String(framework).toLowerCase()
    : "nextjs-app-router";

  const [cat, registry] = await Promise.all([
    client.getCatalog(),
    client.getShadcnRegistry().catch(() => ({ items: [] })),
  ]);
  const agentSkillsList = await fetchAgentSkillsList(client, cat);

  const workMap = new Map((cat.items || []).map((w) => [String(w.slug || "").toLowerCase(), w]));
  const skillMap = new Map((cat.skills || []).map((s) => [String(s.slug || "").toLowerCase(), s]));
  const agentSkillMap = new Map(agentSkillsList.map((a) => [String(a.slug || "").toLowerCase(), a]));
  const blockMap = new Map((registry?.items || []).map((b) => [String(b.name || "").toLowerCase(), b]));

  const resolvedAssets = [];
  const unresolvedSlugs = [];
  let hasWebGpu = false;
  let hasComputeZone = false;
  let hasVideoSkill = false;
  let hasWebAsset = false;
  let usesThree = false;
  let usesTslAdvanced = false;
  let hasProAsset = false;

  for (const slug of cleanSlugs) {
    const block = blockMap.get(slug);
    const work = workMap.get(slug);
    const skill = skillMap.get(slug);
    const agentSkill = agentSkillMap.get(slug);

    if (block && (/^tsl-/i.test(slug) || !work)) {
      hasWebAsset = true;
      const isTsl = isTslRegistryBlock(block);
      const isCompute = COMPUTE_TSL_SLUGS.has(slug);
      const blockDeps = Array.isArray(block.dependencies) ? block.dependencies : [];
      if (isTsl) {
        hasWebGpu = true;
        usesThree = true;
      }
      if (TSL_ADVANCED_TECHNIQUES_SLUGS.has(slug) || blockDeps.includes("three-advanced-techniques")) {
        usesTslAdvanced = true;
      }
      if (isCompute) hasComputeZone = true;
      const previewInfo = getOpenPreviewInfo(slug, baseOrigin, withUtm, "compose", {
        tier: "free",
        previewAvailable: block?.meta?.preview_available,
      });
      resolvedAssets.push({
        slug: block.name || slug,
        type: "block",
        title: block.title || slug,
        is_free: true,
        license: "MIT",
        renderer: isTsl ? "webgpu-tsl" : "webgl2",
        execution_zone: isCompute ? "compute-storage-webgpu-only" : isTsl ? "0-compute-fragment-safe" : "webgl2-universal",
        extract_via: `list_asset_files({ slug: "${slug}", type: "block" }) -> read_asset_file(...) or npx shadcn@latest add @motion3d/${slug}`,
        ...(previewInfo.has_open_live_preview
          ? { live_preview_url: previewInfo.live_preview_url, clean_preview_url: previewInfo.clean_preview_url }
          : { live_preview_url: withUtm(`${baseOrigin}/tech/webgpu-tsl/`, "compose"), clean_preview_url: null }),
      });
    } else if (work) {
      hasWebAsset = true;
      const d = deriveWorkV2Fields(work);
      const isFree = work.tier === "free";
      if (!isFree) hasProAsset = true;
      if (d.renderer === "webgpu-tsl") hasWebGpu = true;
      if ((work.tech_stack || []).some((t) => /three/i.test(t)) || d.renderer === "webgpu-tsl" || d.capabilities.includes("3d-object")) {
        usesThree = true;
      }
      const previewInfo = getOpenPreviewInfo(work.slug, baseOrigin, withUtm, "compose", {
        tier: work.tier,
        previewAvailable: work.preview_available,
      });
      resolvedAssets.push({
        slug: work.slug,
        type: "work",
        title: work.title_en || work.slug,
        is_free: isFree,
        license: isFree ? "MIT" : "Commercial Pro",
        pillar: d.pillar,
        renderer: d.renderer || "webgl2",
        execution_zone: d.renderer === "webgpu-tsl" ? "0-compute-fragment-safe" : "webgl2-universal",
        has_open_live_preview: previewInfo.has_open_live_preview,
        live_preview_url: previewInfo.live_preview_url,
        clean_preview_url: previewInfo.clean_preview_url,
        extract_via: isFree
          ? `list_asset_files({ slug: "${work.slug}", type: "work" }) -> read_asset_file(...)`
          : `Call list_asset_files or read_asset_file for the public outline, purchase and trial options.`,
      });
    } else if (skill) {
      const isFree = skill.access_level === "free" || skill.tier === "free";
      if (!isFree) hasProAsset = true;
      hasVideoSkill = true;
      resolvedAssets.push({
        slug: skill.slug,
        type: "skill",
        title: skill.name_en || skill.slug,
        is_free: isFree,
        license: isFree ? "MIT" : "Commercial Pro",
        renderer: "deterministic-html-mp4",
        aspect_ratio: skill.aspect_ratio || "16:9",
        page_url: withUtm(`${baseOrigin}/skills/${skill.slug}/`, "compose"),
        extract_via: isFree
          ? `list_asset_files({ slug: "${skill.slug}", type: "skill" }) -> read_asset_file(path="SKILL.md" / "references/design-tokens.json")`
          : `Call list_asset_files or read_asset_file for the public outline and membership options.`,
      });
    } else if (agentSkill) {
      resolvedAssets.push({
        slug: agentSkill.slug,
        type: "skill",
        skill_domain: "craft-mit",
        title: agentSkill.name_en || agentSkill.slug,
        is_free: true,
        license: "MIT",
        renderer: "guide-skill",
        page_url: withUtm(`${baseOrigin}/assets/agent-skills/`, "compose"),
        extract_via: `list_asset_files({ slug: "${agentSkill.slug}", type: "skill" }) -> read_asset_file(path="SKILL.md")`,
      });
    } else {
      unresolvedSlugs.push(slug);
    }
  }

  if (resolvedAssets.length === 0) {
    return {
      isError: true,
      text: JSON.stringify(
        {
          ok: false,
          error_code: "NO_ASSETS_RESOLVED",
          unresolved_slugs: unresolvedSlugs,
          message: `None of the requested slugs (${unresolvedSlugs.join(", ")}) matched live Motion3D works, Shadcn/TSL blocks, Video Skills, or MIT craft skills.`,
        },
        null,
        2
      ),
    };
  }

  const isVideoSkillOnly = !hasWebAsset && hasVideoSkill;
  if (!isVideoSkillOnly) usesThree = true;

  const useAnimeJs = Boolean(include_animejs);
  const packages = [];
  if (usesThree) {
    packages.push({
      name: "three",
      version: "0.187.0",
      license: "MIT",
      purpose: "WebGPU/TSL + WebGL2 3D engine (offline-ready r187 baseline)",
    });
  }
  if (usesTslAdvanced) {
    packages.push({
      name: "three-advanced-techniques",
      version: "^0.3.0",
      license: "MIT",
      purpose: "MIT WebGPU/TSL studio lighting, XeGTAO, 8-Pass Bloom, SSR, TAAU & physics nodes used by v3.1 TSL blocks",
    });
  }
  if (useAnimeJs) {
    packages.push({
      name: "animejs",
      version: "^5.0.1",
      license: "MIT",
      purpose: "Optional pure-MIT 3D/InstancedMesh/UniformNode timeline + deterministic external clock (`animejs/adapters/three`)",
    });
  }

  const devPackages = [];
  if (usesThree && (fw === "nextjs-app-router" || fw === "vite-react" || fw === "vue3")) {
    devPackages.push({ name: "@types/three", version: "^0.187.0", license: "MIT", purpose: "TypeScript definitions for Three.js" });
  }

  let cameraPrevis = null;
  let cameraPresetWarning = null;
  const requestedCameraPreset = String(camera_preset || "").trim();
  if (requestedCameraPreset) {
    const previsRes = getCameraPrevisScript({
      preset: requestedCameraPreset,
      format: "esm",
      origin: baseOrigin,
      withUtm,
    });
    if (!previsRes.isError) {
      cameraPrevis = {
        preset: previsRes.payload.preset,
        focal_mm: previsRes.payload.config?.focal_mm ?? previsRes.payload.focal_mm,
        duration_s: previsRes.payload.config?.duration_s ?? previsRes.payload.duration_s,
        fps: previsRes.payload.config?.fps ?? previsRes.payload.fps,
        script_preview: String(previsRes.payload.comfyui_threejs_script || "").slice(0, 1200),
      };
    } else {
      cameraPresetWarning = `Unknown camera_preset "${requestedCameraPreset}". Valid presets: ${PREVIS_CAMERA_PRESETS.map((p) => p.id).join(", ")}.`;
    }
  }

  const installCmdParts = packages.map((p) => `${p.name}@${p.version}`);
  const devCmdParts = devPackages.map((p) => `${p.name}@${p.version}`);

  const frameworkContract = isVideoSkillOnly
    ? buildVideoSkillOnlyContract({
        brandName: brand_name,
        accentColor: accent_color,
        primarySlug: resolvedAssets[0].slug,
      })
    : buildFrameworkContract(fw, {
        brandName: brand_name,
        accentColor: accent_color, background, ink,
        hasWebGpu,
        hasComputeZone,
        usesTslAdvanced,
        primarySlug: resolvedAssets[0].slug,
      });

  const effectiveVerifyFw = isVideoSkillOnly ? "video-skill" : fw;

  const payload = {
    ok: true,
    framework: effectiveVerifyFw,
    brand_name: String(brand_name || "YourBrand"),
    accent_color: String(accent_color || "#f5f89b"),
    ...(brand ? {brand_dna:brand} : {}),
    resolved_assets: resolvedAssets,
    ...(unresolvedSlugs.length > 0 ? { unresolved_slugs: unresolvedSlugs } : {}),
    ...(cameraPresetWarning ? { camera_preset_warning: cameraPresetWarning } : {}),
    ...(hasProAsset
      ? {
          pro_auth_note:
            "Call list_asset_files or read_asset_file without a token for a public preview card. Sign in to read entitled source.",
        }
      : {}),
    dependencies_and_budget: {
      runtime: packages,
      dev: devPackages,
      install_command: installCmdParts.length ? `npm install ${installCmdParts.join(" ")}` : "No extra npm runtime packages required",
      ...(devCmdParts.length ? { dev_install_command: `npm install -D ${devCmdParts.join(" ")}` } : {}),
      bundle_budget: "Keep initial above-the-fold JS <= 220 KB gzip; code-split 3D canvas dynamically and clamp mobile DPR <= 2.",
      attributions: [
        ...(usesThree ? ["Three.js (0.187.0) — MIT License"] : []),
        ...(usesTslAdvanced ? ["three-advanced-techniques (^0.3.0) — MIT License (for XeGTAO / 8-Pass Bloom / Softbox / SSR / TAAU TSL nodes)"] : []),
        ...(useAnimeJs ? ["animejs (^5.0.1) & animejs/adapters/three — MIT License (DO NOT bundle commercial @animatorkit/editor)"] : []),
        "Motion3D Free Assets & @motion3d Shadcn Blocks — MIT License",
      ],
    },
    editable_slots: [
      {
        slot: "brand_copy",
        safe_values: { brandName: brand_name, headline: brand?.tagline || "Your headline", ...(brand ? { highlights:brand.highlights } : {}), ctaLabel: "Get Started" },
        rule: "Swap text inside HTML/JSX/brand.json freely without altering canvas mount IDs or container sizing.",
      },
      {
        slot: "theme_tokens",
        safe_values: { accentHex: accent_color, backgroundHex: background, inkHex: ink,
          ...(brand ? {surfaceHex:brand.palette.surface_bg,secondaryHex:brand.palette.accent_secondary,
            typography:brand.typography,radiusStyle:brand.radius_style,themeTone:brand.theme_tone} : {}) },
        rule: "Pass accentHex into CSS custom properties and THREE.Color uniforms; avoid rewriting tone-mapping math.",
      },
      {
        slot: "media_and_3d_models",
        safe_values: { glbPath: "/models/product.glb (< 1MB via Motion3D 1MB Optimizer)", posterPath: "/images/poster.webp" },
        rule: "Always self-host .glb, textures, and fonts locally (0 external CDNs).",
      },
      {
        slot: "motion_and_camera",
        safe_values: {
          dprMax: 2,
          reducedMotionFallback: "static pose when prefers-reduced-motion: reduce",
          cameraPreset: cameraPrevis ? cameraPrevis.preset.id : "default",
        },
        rule: "Use framerate-independent delta or deterministic seek(t); never leak requestAnimationFrame on unmount.",
      },
    ],
    do_not_touch_skeleton: [
      "Keep `renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))` intact.",
      "Keep `disposed` async guard, `ResizeObserver`, `IntersectionObserver`, `document.hidden` check, and `dispose()` traversal intact.",
      "Never call `renderer.compute()` without checking `renderer.backend?.isWebGPUBackend`.",
      ...(hasVideoSkill ? ["Inside Video Skills, keep `window.__KINO_RENDER__.seek(t)` 100% pure in `t` (`max_diff === 0`)."] : []),
    ],
    framework_contract: frameworkContract,
    disposal_contract: {
      purpose: "Prevents GPU memory leaks and 'Too many active WebGL contexts' across SPA route transitions & HMR.",
      helper_code: buildDisposalHelperSnippet(),
    },
    webgpu_fallback_contract: buildWebGpuFallbackContract(hasWebGpu, hasComputeZone),
    ...(useAnimeJs
      ? { animejs_v5_recipe: buildAnimeJsV5Recipe() }
      : {
          animejs_v5_optional_recipe: {
            enabled: false,
            hint: "Pass `include_animejs: true` to inject the verified pure-MIT `animejs@^5.0.1` + `animejs/adapters/three` (`getInstances`, `UniformNode`, `engine.useDefaultMainLoop = false` deterministic clock) recipe.",
          },
        }),
    ...(cameraPrevis ? { camera_previs: cameraPrevis } : {}),
    verification_step: {
      mcp_tool: `get_verify_checklist({ framework: "${effectiveVerifyFw}", renderer: "${hasWebGpu ? "webgpu-tsl" : "webgl2"}" })`,
      cli_command: isVideoSkillOnly
        ? `npx motion3d-mcp verify . --video-skill references/starter-template.html --json`
        : `npx motion3d-mcp verify ./src --framework ${effectiveVerifyFw} --json`,
    },
  };

  return { isError: false, payload };
}
