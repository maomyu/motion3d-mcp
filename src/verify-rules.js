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

    // Rule 10: Video Skill seek(t) determinism check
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

  const errorCount = findings.filter((f) => f.severity === "error").length;
  const warningCount = findings.filter((f) => f.severity === "warn").length;
  const infoCount = findings.filter((f) => f.severity === "info").length;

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
          "Confirm non-blank rendered frames (pixel variance > 0, not solid black or solid white) and `0` console/page errors.",
        ]
      : [
          "0 browser `console.error` and 0 uncaught `pageerror` exceptions on initial load and resize.",
          "`<canvas>` exists with bounding box `width > 0` and `height > 0`.",
          "Canvas pixel variance > 0 (confirms real rendered 3D/shader output, not a solid black or solid white blank screen).",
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
      ...(fw === "video-skill"
        ? {
            video_determinism: `npx motion3d-mcp verify . --video-skill references/starter-template.html --json`,
          }
        : {}),
    },
    static_checklist: staticChecks,
    runtime_smoke_checks: runtimeSmokeChecks,
    ...(snippetAnalysis ? { snippet_audit: snippetAnalysis } : {}),
  };
}
