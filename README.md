<div align="center">

**English** · [简体中文](README.zh-CN.md)

# Motion3D MCP Server (`motion3d-mcp` v2.5.0)

**Build interactive 3D product websites, render 60fps launch videos with mastered audio, and preview all 119+ live 3D scenes straight from Claude Desktop, Claude Code, Cursor, Codex, Windsurf, Antigravity, or ChatGPT — zero API key required to start.**

<p><sub>Under the hood: <code>motion3d-mcp@2.5.0</code> (16 Local Stdio tools + 12 Remote HTTP tools at <code>https://mcp.motion3d.dev/mcp</code> + 1-click <code>.mcpb</code> Desktop Extension) powered by Three.js <code>0.187.0</code>, WebGPU/TSL, 26 free MIT <code>@motion3d</code> Shadcn blocks, 309 deterministic 1080p/4K MP4 Video Skills, blind acoustic QA, and 9:16 composition lint.</sub></p>

[![Remote MCP](https://img.shields.io/badge/Remote_MCP-mcp.motion3d.dev-0ea5e9)](https://mcp.motion3d.dev/)
[![npm version](https://img.shields.io/npm/v/motion3d-mcp?color=7c5cff&label=npm)](https://www.npmjs.com/package/motion3d-mcp)
[![Claude Desktop .mcpb](https://img.shields.io/badge/Claude_Desktop-.mcpb_1--Click-16a34a)](https://github.com/maomyu/motion3d-mcp/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](./LICENSE)
[![Official MCP Registry](https://img.shields.io/badge/MCP%20Registry-active-0ea5e9)](https://registry.modelcontextprotocol.io/v0/servers?search=motion3d)
[![Free MIT Ecosystem](https://img.shields.io/badge/Free%20MIT-53%20Assets%20%2B%2026%20Shadcn%20%2B%2011%20Tools-f59e0b)](https://motion3d.dev/free/)
[![Glama Grade](https://img.shields.io/badge/Glama-Grade_A-16a34a)](https://glama.ai/mcp/servers/@maomyu/motion3d-mcp)

[Create 3D Site Online (`/create/`)](https://motion3d.dev/create/) · [Download `.mcpb` for Claude Desktop](https://github.com/maomyu/motion3d-mcp/releases/latest) · [简体中文新手指南](README.zh-CN.md) · [Remote MCP](https://mcp.motion3d.dev/) · [Video MCP](https://motion3d.dev/video-mcp/) · [Free MIT Gallery](https://motion3d.dev/free/) · [119+ 3D Blueprints](https://motion3d.dev/templates/) · [309 Video Skills](https://motion3d.dev/skills/) · [26 `@motion3d` Shadcn Blocks](https://motion3d.dev/r/registry.json) · [11 Free Browser 3D Tools](https://motion3d.dev/tools/)

</div>

---

## Quick Install — Pick Your Path (Zero API Key Needed)

- **No terminal? (Claude Desktop 1-Click `.mcpb`):** Download **`motion3d-mcp-v2.5.0.mcpb`** from [GitHub Releases](https://github.com/maomyu/motion3d-mcp/releases/latest) and **double-click** it to install directly into Claude Desktop — no command line or JSON editing needed.
- **Developer? (1-Line CLI Setup):** Run `npx motion3d-mcp setup claude-code` *(or `cursor` | `codex` | `windsurf` | `antigravity` | `cline`)* for all **16 local tools** (including local 1080p launch video rendering), or connect Remote HTTP `https://mcp.motion3d.dev/mcp` (**12 zero-install hosted tools**).
- **Prefer pure browser (zero local setup)?** Open **[Motion3D Create](https://motion3d.dev/create/)** (500 free signup credits; prompt to a live `*.motion3d.site` 3D website or 1080p MP4 in ~40s).

---

## Browser sign-in and account access

Run `npx motion3d-mcp login` to sign in on motion3d.dev. Use `--device` on a headless machine, `--no-open` to copy the URL, or `--json` for machine-readable status. The running stdio server picks up sign-in, account changes and logout on the next call. `status` checks online entitlements. `logout --json` removes local credentials and reports the server receipt: `revocation_status: "revoked"` when the sign-in family was revoked, `"not_found"` (with `refresh_revoked: false`) when the server had no active family for the credential, and `"unknown"` with exit code 1 when no receipt arrived. Existing personal tokens still work with `activate`.

In Stdio, verification, integration plans, camera scripts and Shadcn blocks run offline, including after sign-in. The package includes the public catalog metadata and MIT components used for these calls. Live catalog search and account tools continue to query Motion3D.

Local Stdio exposes 16 tools (12 core 3D/Shadcn/verification tools + 4 local BT.709 Video MCP tools); Remote HTTP exposes 12 hosted tools. `get_account_entitlements` shows current ownership and the monthly trial reset date. Search with `sort="newest"` or a UTC `since`. Read `motion3d://releases/whats-new` for the release feed. Locked previews include approved modules, slots and color swatches, with a $7.20 / ¥49.90 purchase link for individual 3D works. Paid video skills use membership. Eligible free accounts can preview one approved lesson per month.

The hosted remote endpoint (`https://mcp.motion3d.dev/mcp`) runs on Cloudflare Workers with OAuth 2.1 verification and signed session receipts. Self-hosters deploying the Worker via the `cf` CLI can follow the environment template in `worker/wrangler.toml` (keep all signing secrets outside version control).

## What's New in `motion3d-mcp` v2.5.0

- **All 119+ Public 3D Works Open for Watermark-Free Live Preview:** Every public 3D website, hero section, component, and shader now returns a live fullscreen preview (`live_preview_url` + `clean_preview_url` with `?clean=1`), while commercial Pro source archives (`/_pkg/pro/*`) remain strictly auth-protected.
- **Claude Desktop 1-Click `.mcpb` Extension:** Download `motion3d-mcp-v2.5.0.mcpb` and double-click to install all 16 tools into Claude Desktop with zero CLI setup (build locally via `npm run build:mcpb && npm run verify:mcpb`).
- **Pure-MIT Blind Acoustic QA (`audio_report`):** `pipeline/audio_master.py` automatically audits every rendered audio mix (and runs standalone via `--analyze-only`, pure `numpy` + stdlib fallback when `scipy` is absent) for voice masking (`MASKED` when Speech-vs-Bed SNR `< 6 dB`), clicks/digital clipping, dead-air holes (`> 1.8s`), 2–5 kHz harshness warnings, and abrupt tail cutoffs (`tail_clip`), embedding structured `audio_report` + agent repair recommendations into `_render_report.json`.
- **Pure-MIT 9:16 Video Composition & Safe-Zone Visual Lint:** `npx motion3d-mcp verify --video-skill` and `get_verify_checklist` now check 9:16 platform safe zones (top 8%, bottom 10%, right 14% interaction rail), minimum readable font size (`>= 1.9%` short edge), foreground text occlusion cap (`<= 35%`), and real local WCAG contrast (`>= 4.5:1` / `>= 3.0:1` large) across static CSS and live Playwright DOM/screenshot pixels.
- **Non-Destructive Video Output Guard:** `video_render_short` never silently overwrites an existing MP4 unless `overwrite: true` is explicitly passed — automatically incrementing `_2.mp4`, `_3.mp4` alongside synced `_render_report.json` and returning `requested_output_path`, `actual_output_path`, and `auto_renamed`.
- **16 Local Stdio / 12 Remote HTTP Composable MCP Tools & Locked `three@0.187.0`:** Full parity across `package.json`, `composer.js`, `server.json`, `worker`, and `motion3d-skills` (`428+` live assets: `119` works + `309` Video Skills; `26` free MIT Shadcn/TSL blocks; `18` cinema camera previs scripts; `11` browser tools).

---

## Visual Preview — What Your Agent Can Build in One Prompt

<table>
  <tr>
    <td align="center" width="25%">
      <a href="https://motion3d.dev/works/dither-tide/">
        <img src="https://motion3d.dev/media/dither-tide/cover.webp" width="220" alt="Dither Tide — Free WebGL2 Ordered Dither Shader" />
      </a><br />
      <b>Dither Tide</b><br />
      <sub>Free MIT · Native React / WebGL2</sub>
    </td>
    <td align="center" width="25%">
      <a href="https://motion3d.dev/works/stratum-echo/">
        <img src="https://motion3d.dev/media/stratum-echo/cover.webp" width="220" alt="Stratum Echo — Free Three.js Bathymetric 3D Hero" />
      </a><br />
      <b>Stratum Echo</b><br />
      <sub>Free MIT · 3D Hero Section</sub>
    </td>
    <td align="center" width="25%">
      <a href="https://motion3d.dev/skills/code-diff-devtool-launch/">
        <img src="https://motion3d.dev/media/skills/code-diff-devtool-launch/cover.webp" width="220" alt="Code Diff Devtool Launch — Free 16:9 Video Skill" />
      </a><br />
      <b>Code Diff Devtool Launch</b><br />
      <sub>Free MIT · 16:9 1080p MP4 Skill</sub>
    </td>
    <td align="center" width="25%">
      <a href="https://motion3d.dev/skills/vertical-velocity-sting/">
        <img src="https://motion3d.dev/media/skills/vertical-velocity-sting/cover.webp" width="220" alt="Vertical Velocity Sting — Free 9:16 Video Skill" />
      </a><br />
      <b>Vertical Velocity Sting</b><br />
      <sub>Free MIT · 9:16 Reels/TikTok Skill</sub>
    </td>
  </tr>
</table>

---

## Step 1 — Pick the Right Connection for Your AI Tool (Zero API Key Needed)

| Your AI Tool | Which Mode to Pick | Auto-Extracts Files Into Your Project Folder? |
|---|---|---|
| **Claude Code / Cursor / Codex / Antigravity / Cherry Studio (DeepSeek) / Trae / VS Code / Cline** | **Local Stdio MCP** (`npx -y motion3d-mcp`) | **Yes** — downloads & unzips straight into `./your-folder/` |
| **ChatGPT Web (or zero-install quick browsing)** | **Remote HTTP MCP** (`https://mcp.motion3d.dev/mcp`) | **Browse, Shadcn TSX code, 12 MCP tools, 18 ComfyUI scripts & download links** (cannot write to your disk) |
| **DeepSeek Harness (`dsh`) or agents without MCP** | Install [motion3d-skills](https://github.com/maomyu/motion3d-skills) (`npx skills add maomyu/motion3d-skills`) | **Yes** — uses bundled zero-MCP CLI |

> **All configs below work immediately with ZERO API key** to search all **428+ live assets** (`119+` 3D web blueprints + `309` Video Skills), install **53 permanently free MIT assets** (`12` 3D web blueprints + `41` Video Skills), pull all **26 official `@motion3d` Shadcn Registry blocks** (including **14 Free MIT WebGPU + TSL blocks**), open all **11 free browser 3D tools** (including `3D Camera Pre-vis Generator`), fetch **18 ComfyUI Three.js r180+ camera scripts**, and use **8 Free MIT Design & 3D Craft Agent Skills**.

### 1. Claude Code (1-Line Setup)

```bash
# Recommended — Local Stdio (auto-extracts ZIPs straight into your project folder)
claude mcp add motion3d -- npx -y motion3d-mcp

# Or Remote HTTP (zero local Node command; browse + Shadcn TSX blocks + download links)
claude mcp add --transport http motion3d https://mcp.motion3d.dev/mcp
```

### 2. Cursor / Cherry Studio (DeepSeek) / Trae / Antigravity / Windsurf

Open **Settings → MCP Servers → Add / Import JSON** (or edit `.cursor/mcp.json`) and paste these 7 lines as-is:

```json
{
  "mcpServers": {
    "motion3d": {
      "command": "npx",
      "args": ["-y", "motion3d-mcp"]
    }
  }
}
```

### 3. ChatGPT Web / Remote HTTP Clients

- **Remote MCP Endpoint**: `https://mcp.motion3d.dev/mcp`
- **Discovery Server Card**: `https://mcp.motion3d.dev/.well-known/mcp/server-card.json`

```json
{
  "mcpServers": {
    "motion3d": {
      "type": "http",
      "url": "https://mcp.motion3d.dev/mcp"
    }
  }
}
```

### 4. OpenAI Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.motion3d]
command = "npx"
args = ["-y", "motion3d-mcp"]
```

### 5. VS Code / GitHub Copilot (`.vscode/mcp.json`)

```json
{
  "servers": {
    "motion3d": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "motion3d-mcp"]
    }
  }
}
```

### 6. Cline / Roo Code (`cline_mcp_settings.json`)

```json
{
  "mcpServers": {
    "motion3d": {
      "command": "npx",
      "args": ["-y", "motion3d-mcp"],
      "disabled": false
    }
  }
}
```

<details>
<summary>🔓 Have a Motion3D Free, Pro, or Lifetime account? Click to sign in via OAuth 2.1 (<code>login</code>) or API Token</summary>

1. **Recommended OAuth 2.1 Browser Sign-In** (unlocks owned works, Pro/Lifetime library, and 1 free Pro trial read/month on eligible free accounts):
   ```bash
   npx motion3d-mcp login
   # Headless / SSH hosts:
   npx motion3d-mcp login --device
   ```
2. **Legacy Personal API Token (`m3d_...`)**: Sign in at **[https://motion3d.dev](https://motion3d.dev)** → **Account avatar** → **API Token (MCP / CLI)** → **Generate API Token**, then activate (stores in `~/.motion3d/config.json` with mode `0600`; check with `status` or clear with `logout`):
   ```bash
   npx motion3d-mcp activate m3d_your_token_here
   ```
3. Or pass `"env": { "MOTION3D_API_KEY": "m3d_your_token_here" }` inside your `"motion3d"` JSON block, pass header `Authorization: Bearer m3d_your_token_here` for Remote HTTP, or in Claude Code run:
   ```bash
   claude mcp add motion3d -e MOTION3D_API_KEY=m3d_your_token_here -- npx -y motion3d-mcp
   ```
</details>

---

## Step 2 — See Your First Visual Result in 60 Seconds

- **Slash-Menu Guided Prompts (5 Shared Prompts across Local Stdio & Remote HTTP):** In Claude Code, Cursor, Antigravity, or Cherry Studio, type `/` and pick:
  - `/motion3d:quickstart_demo` — interactive 3-option visual tour of our top 3 free MIT experiences (`stratum-echo` 3D hero, `tsl-liquid-glass-card` / `dither-tide` WebGPU/TSL block, or `code-diff-devtool-launch` / `vertical-velocity-sting` HD launch video).
  - `/motion3d:build_3d_hero` — inspect, extract & integrate a free MIT 3D hero into Next.js, Vite React, Vue 3, or HTML and verify in 10 seconds.
  - `/motion3d:make_launch_video` — generate a fast 6-frame QA storyboard (`./out/qa.png`) and optional 1080p MP4 launch video.
  - `/motion3d:find_3d_website_blueprint` & `/motion3d:find_launch_video_skill` — industry/style 3D website matching & launch video skill discovery. *(Remote HTTP additionally exposes 2 read-only MCP Resources: `motion3d://catalog/summary` and `motion3d://catalog/free`.)*
- **1-Line CLI Setup & Verify:**
  - `npx motion3d-mcp setup <claude-code|cursor|codex|windsurf|antigravity|cline> [--dry-run] [--remote] [--project]` — safely merges config with automatic `.bak` backup.
  - `npx motion3d-mcp login` (OAuth 2.1 browser PKCE; add `--device` on headless servers) or `npx motion3d-mcp activate <m3d_token>` — saves credentials to `~/.motion3d/config.json` (`0600`); check with `status` or remove with `logout`.
  - `npx motion3d-mcp verify ./src --framework nextjs-app-router --json` — 10-second static + optional headless canvas / video determinism verify.
  - Interactive 2-step **AI Connect** panel at [motion3d.dev/studio/?mode=ai](https://motion3d.dev/studio/?mode=ai).

Or simply paste a plain-language prompt (no parameters to memorize):

- **WebGPU + TSL Shadcn Block (Free MIT · Zero Key):**
  > *"Use motion3d `get_shadcn_tsl_block` to list all Free MIT WebGPU + TSL blocks (`filter: 'tsl'`), pick the best neural cloth or fluid block for my Next.js hero, and return the `npx shadcn@latest add @motion3d/...` command and TSX code."*
- **Free Browser 3D Tools (Zero Login):**
  > *"Use motion3d `list_motion3d_tools` to show me the browser-local WebGPU & VFX tools for Neural Cloth, 3DGS Bubble Portals, and compressing AI 3D models to 1MB."*
- **3D Hero Section (Free MIT):**
  > *"Use motion3d to find a free dark 3D hero section for my AI product 'NebulaGrid', install it into `./hero`, customize the title and copy, and tell me how to preview it locally."*
- **9:16 Vertical Promo Video (Free MIT):**
  > *"Use motion3d to find a free 9:16 neon dark video skill for my productivity app 'LightYear', install it, generate a 6-frame QA preview `./out/qa.png`, and render `./out/promo.mp4`."*

---

## Step 3 — Motion3D v3.3 Ecosystem & Prerequisites

### Prerequisites (Only What You Need)
- **3D websites / WebGPU + TSL & WebGL2 React blocks:** **Node.js 18+** (zero extra installs; Shadcn blocks install with `npx shadcn@latest add @motion3d/<name>`).
- **Local 1080p MP4 video export (zero Python required):** **Chrome/Edge + Node.js 22+ + FFmpeg** (`brew install ffmpeg` on macOS, `winget install Gyan.FFmpeg` on Windows PowerShell).
- Every Video Skill ships with both **`scripts/render_video.mjs`** (zero-Python Node 22+ Chrome CDP) and **`scripts/render_video.py`** (Python Playwright fallback). Local exports are **silent visual masters by default** (ideal for adding platform music in Reels/TikTok/CapCut without copyright issues).

### Motion3D v3.3 Live Catalog Breakdown (Zero Hardcoded Asset Lists)

| Ecosystem Pillar / Surface | Free (MIT · Zero Key) | Total Live | Highlights & Capabilities | Canonical Hub |
|---|---:|---:|---|---|
| **3D Web Blueprints** (`websites`, `sections`, `components`, `scenes-shaders`) | **12** | **119+** | 4 web pillars · 15 subcategories · 8 industries · **9 Taxonomy v2.1 capabilities** (incl. `webgpu-tsl`, `soft-body-cloth`, `gaussian-splatting`) · `renderer` (`webgpu-tsl` \| `webgl2`) | [Templates](https://motion3d.dev/templates/) · [Sections](https://motion3d.dev/sections/) · [Components](https://motion3d.dev/components/) · [Scenes & Shaders](https://motion3d.dev/scenes-shaders/) |
| **HTML-to-MP4 Video Skills** (`video-skills`) | **41** | **309** | `commercial` (`launch-film`, `ui-demo`, `brand-ident`, `social-short`) & `editorial-craft` (`explainer`, `motion-craft`, `shot-pack`) · deterministic `seek(t)` + local 1080p MP4 | [motion3d.dev/skills/](https://motion3d.dev/skills/) |
| **`@motion3d` Shadcn Registry Blocks** | **26** *(100% Free MIT)* | **26** | **14 Free MIT WebGPU + TSL studio blocks** + 12 native 3D work blocks (`npx shadcn@latest add @motion3d/<name>`) from the public registry, bundled for offline Stdio use | [motion3d.dev/r/registry.json](https://motion3d.dev/r/registry.json) |
| **Zero-Login Browser 3D Tools & `/studio/`** (`list_motion3d_tools`) | **11** *(100% Free)* | **11** | Unified **[/studio/](https://motion3d.dev/studio/)** workbench (3D Site Remix, AI Video Camera Pre-vis, 3D 1MB Optimizer, 2-step AI Connect) + **7 WebGPU / AI Video / VFX tools** (`3D Camera Pre-vis Generator`, `4K Cinema Recorder`, `Neural Cloth Hero Lab`, `3DGS Bubble Portal`, `WebGL Hero Generator`, `3D Showcase Mockup`, `VFX Flipbook Generator`) & **4 E-Commerce tools** (`GLB 1MB Compressor`, `3D Product Configurator`, `Shopify 3D Embed`, `3D TCO Calculator`) | [motion3d.dev/studio/](https://motion3d.dev/studio/) · [motion3d.dev/tools/](https://motion3d.dev/tools/) |
| **Design & 3D Craft Agent Skills** | **8** *(100% Free MIT)* | **8** | All 8 MIT craft & pipeline skills: `threejs-60fps-craft` v3.1 · `threejs-dual-cinema` v3.2 · `webgpu-tsl-blocks` v3.1 · `ai-glb-to-webgpu` v3.1 (`.bake`) · `neural-cloth-physics` v3.0 · `extract-design-md` · `web-taste-100-audit` · `image-to-3d-hero` | [motion3d.dev/assets/agent-skills/](https://motion3d.dev/assets/agent-skills/) |

**Totals:** **428+ live studio blueprints & video skills** (`119+` 3D web blueprints + `309` Video Skills; **53 permanently free MIT**), **26 official `@motion3d` Shadcn Registry blocks** (including **14 Free MIT WebGPU + TSL blocks**), **11 zero-login free browser 3D tools** (including `3D Camera Pre-vis Generator` & `4K Cinema Recorder`), **18 ComfyUI Three.js r180+ camera scripts**, and **8 Free MIT Design & 3D Craft Agent Skills** — queried live at runtime from `https://motion3d.dev/api/*` and `https://motion3d.dev/r/*`.

---

## Troubleshooting FAQ (4 Quick Fixes)

<details open>
<summary><b>1. Double-clicking the downloaded <code>index.html</code> shows a blank screen?</b></summary>

Browsers block Three.js ES Modules over `file://`. Start a local server in the installed folder instead:
```bash
npx serve ./hero
# or: python3 -m http.server 8080 -d ./hero
```
</details>

<details>
<summary><b>2. My exported MP4 video has no sound?</b></summary>

Expected! Local renders output a **silent high-bitrate visual master** so you can add trending music in TikTok / Reels / CapCut with zero copyright strikes. Each skill's `SKILL.md` also includes a timestamped SFX cue sheet.
</details>

<details>
<summary><b>3. Video rendering says FFmpeg or WebSocket is missing?</b></summary>

Run `node scripts/render_video.mjs --check-env` inside the installed video skill folder. Zero-Python MP4 export needs **Node.js 22+**, **Chrome/Edge**, and **FFmpeg** (`brew install ffmpeg` on macOS, `winget install Gyan.FFmpeg` on Windows).
</details>

<details>
<summary><b>4. Why did an asset say it requires sign-in or <code>MOTION3D_API_KEY</code>?</b></summary>

That asset is in the Pro catalog. Run `npx motion3d-mcp login` (OAuth 2.1; `--device` on headless hosts) to access owned single-buy blueprints ($7.20 / ¥49.90), your Pro/Lifetime membership, or 1 free Pro trial read per month on eligible free accounts. Or ask your agent for **"free MIT assets only"** to browse and install all **53 free MIT works & Video Skills**, all **26 `@motion3d` Shadcn/TSL blocks**, all **11 browser 3D tools**, all **18 ComfyUI camera pre-vis scripts**, and all **8 MIT Design & 3D Craft Skills** anonymously with zero API key.
</details>

---

## Technical Reference (For Developers)

### Architecture & Security Hardening
- **Live Dynamic Catalog (Taxonomy v2.1):** Queries `https://motion3d.dev/api/*` and `https://motion3d.dev/r/*` live at runtime with bilingual English & Chinese ranked search, synonym expansion, WebGPU/TSL renderer filtering, and 100% backwards-compatible legacy v1 filter mapping.
- **Deterministic Local Video Skills:** Every Video Skill installs `SKILL.md`, `shot-grammar.md`, `design-tokens.json`, `starter-template.html`, `scripts/render_video.mjs` (zero-Python Node 22+ Chrome CDP), and `scripts/render_video.py`.
- **Hardened Security by Design:**
  - Pure-Node ZIP extractor with strict **zip-slip path-traversal, absolute-path, and symlink rejection** and zero external shell/binary dependencies.
  - **Same-origin `Authorization` isolation:** `MOTION3D_API_KEY` is only sent to same-origin Motion3D API requests and stripped across any cross-origin redirect.
  - Verified with `node --test` unit & E2E suites (Local Stdio + Remote Worker) and published via secretless **npm Trusted Publishing (OIDC)** with provenance attestation.

```text
AI Agent (Claude Code / Cursor / Codex / Windsurf / Antigravity / Cline / ChatGPT)
   │  stdio JSON-RPC (16 tools) or Streamable HTTP (12 hosted tools · v2.5.0)
   ▼
motion3d-mcp v2.5.0 ──▶ https://motion3d.dev/api/*, /r/* & /agent-skills-public.json
   │  granular source read + cross-framework plan + safe pure-Node ZIP + 10s verify
   ▼
./your-project/ (Next.js / Vite React / Vue 3 / HTML) or .agents/skills/<slug>/
```

### Available MCP Tools (16 Local Stdio / 12 Remote HTTP)

| Tool | Purpose & Flat Parameters | Auth Required |
|---|---|---|
| `search_motion3d_works` | Search **119+** live 3D web blueprints (with **119+ open live previews** `/preview/<slug>/?clean=1`) by `query` (EN/ZH), `pillar`, `category`, `industry`, `capability`, `renderer` (`webgpu-tsl` \| `webgl2`), `theme`, `delivery`, `difficulty`, or `tier`. | Optional (anonymous allowed) |
| `search_motion3d_skills` | Search **309** live HTML-to-MP4 Video Skills (41 free MIT) by `query` (EN/ZH), `skill_group`, `category`, `difficulty`, `access`, `delivery`, or `aspect_ratio` (`16:9` \| `9:16` \| `1:1`). | Optional (anonymous allowed) |
| `get_motion3d_asset_detail` | Inspect a single 3D work or Video Skill's full metadata, `renderer`, tech stack, palettes, open preview URLs (`?clean=1`), and entitlement. | Optional |
| `list_asset_files` | List file tree, byte sizes, module tags (`scene` / `shader` / `tsl` / `motion` / `skill-doc` / `tokens` / `render-script`), and editable brand slots for any 3D work, Video Skill, Shadcn/TSL block, or MIT Craft Skill without downloading a full ZIP. | Free MIT: zero key; Pro: valid Pro token (0-byte leak) |
| `read_asset_file` | Read exact source lines (`start_line` / `end_line`, bounded <=300 lines / 48KB) for individual JS/TS/TSX/GLSL/TSL/`SKILL.md` files with strict path-traversal defense and fail-closed Pro auth. | Free MIT: zero key; Pro: valid Pro token (0-byte leak) |
| `compose_motion3d_plan` | Combine 1–6 Motion3D assets into **Next.js App Router, Vite React, Vue 3, or Vanilla HTML** with pinned `three@0.187.0`, editable brand slots, SSR/`'use client'`/StrictMode/Vue-Proxy guards, 100% WebGL/WebGPU `dispose()`, WebGPU→WebGL2 fallback, and optional pure-MIT `animejs@^5.0.1` (`animejs/adapters/three`) deterministic clock recipe. | Optional |
| `get_verify_checklist` | Get the 10-second verification checklist & CLI command (`npx motion3d-mcp verify`) and optionally audit a `code_snippet` statically right inside the MCP call. | **Zero API key (100% Free)** |
| `install_motion3d_asset` *(Local)* / `get_motion3d_install_package` *(Remote)* | Local: download & extract standalone ZIP into `target_dir`. Remote: return signed 120s ZIP URL + CLI commands (`npx shadcn`, `npx skills add`, `curl`/`unzip`). | Free for all 53 free MIT assets; `MOTION3D_API_KEY` or `activate` for Pro |
| `get_account_entitlements` | Read plan, owned works, trial balance, release summaries and project links. Optional `type` and `slug` must be supplied together. | `mcp:entitlements` |
| `list_motion3d_tools` | List Motion3D's unified **`/studio/`** workspace plus all **11 zero-login, browser-local 3D tools** (`suite`: `all` \| `ecommerce` \| `webgpu-vfx`). | **Zero API key (100% Free)** |
| `get_shadcn_tsl_block` | List live **26 `@motion3d` Shadcn Registry blocks** (**14 Free MIT WebGPU + TSL blocks** + 12 free 3D blocks) or fetch a specific block's CLI command & drop-in React TSX source. | **Zero API key (100% Free MIT)** |
| `get_camera_previs_script` | Search **18 collision-free cinema camera pre-vis trajectories** or generate a runnable **ComfyUI-compatible Three.js r180+ script** with `clay` / `depth` / `normal` passes + Seedance/Kling prompts. | **Zero API key (100% Free MIT)** |
| `video_list_styles` *(Local Stdio)* | List all **4 local short-video styles** (`billboard`, `layercut`, `vox-collage`, `variety-collage`), remaining free trials, and local GPU/CPU readiness. | Optional (3 free trials) |
| `video_setup_runtime` *(Local Stdio)* | Check local Chrome/FFmpeg/Python/ONNXRuntime readiness and verify locked SHA-256 matting weights. | **Zero API key** |
| `video_render_short` *(Local Stdio)* | Render a local 1080p BT.709 -14 LUFS short video (0 bytes of media uploaded) with blind acoustic QA (`audio_report`) and non-destructive output naming (`overwrite` defaults `false`). | Free trial (3) or Pro/Lifetime |
| `video_check_job` *(Local Stdio)* | Poll async render progress, final MP4 path (`requested_output_path` / `actual_output_path`), 4-frame QA sheet, and `audio_report`. | Local job state |

<details>
<summary>Taxonomy v2.1 Filter Values Reference</summary>

- **Web Pillars (`pillar`)**: `websites`, `sections`, `components`, `scenes-shaders`
- **15 Web Categories (`category`)**:
  - `websites`: `full-website`, `ecommerce-store`, `portfolio-studio`, `scroll-film`
  - `sections`: `hero-section`, `scroll-section`, `product-stage`, `interactive-footer`
  - `components`: `3d-ui`, `micro-interaction`, `navigation-layout`, `data-hud`
  - `scenes-shaders`: `3d-scene`, `webgl-shader`, `ambient-background`
- **8 Business Industries (`industry`)**: `ai-tech`, `saas-fintech`, `ecommerce-dtc`, `luxury-fashion`, `studio-portfolio`, `architecture-travel`, `automotive-hardware`, `culture-food-media`
- **9 Capabilities (`capability`)**: `3d-object`, `scroll-choreography`, `cursor-physics`, `configurator-cart`, `live-controller`, `audio-reactive`, `webgpu-tsl`, `soft-body-cloth`, `gaussian-splatting`
- **Renderers (`renderer`)**: `webgpu-tsl`, `webgl2`
- **Video Skill Groups (`skill_group`)**: `commercial`, `editorial-craft`
- **Normalized Difficulty (`difficulty`)**: `beginner`, `intermediate`, `advanced` (legacy `starter`/`standard`/`pro` accepted)
- **Browser Tool Suites (`suite`)**: `all`, `ecommerce`, `webgpu-vfx`
- **Shadcn Registry Filters (`filter`)**: `all`, `tsl`, `works`
</details>

### Environment Variables

| Variable | Default | Description |
|---|---|---|
| `MOTION3D_API_KEY` | *(empty)* | Optional `m3d_...` personal API token. Omit to use all 53 free MIT assets, 26 `@motion3d` Shadcn/TSL blocks, 11 browser 3D tools, 18 ComfyUI camera scripts, and 8 MIT design skills anonymously. |
| `MOTION3D_BASE_URL` | `https://motion3d.dev` | Custom API origin for local development or staging. Also accepts `MOTION3D_API_URL`. |

### Local Development & Testing

```bash
git clone https://github.com/maomyu/motion3d-mcp.git
cd motion3d-mcp
npm install
npm run check
npm test
(cd worker && npm test)
MOTION3D_BASE_URL=http://127.0.0.1:8091 node ./src/index.js
```

---

## Try Online on Glama

<a href="https://glama.ai/mcp/servers/maomyu/motion3d-mcp">
  <img width="380" height="200" src="https://glama.ai/mcp/servers/maomyu/motion3d-mcp/badge" alt="Motion3D MCP Server on Glama" />
</a>

---

## Related Open-Source Repositories & Links

- **Agent Skills Pack (`npx skills add`)**: [maomyu/motion3d-skills](https://github.com/maomyu/motion3d-skills)
- **Curated 3D & AI Web Showcase**: [maomyu/awesome-3d-ai-websites](https://github.com/maomyu/awesome-3d-ai-websites)
- **Official Website (EN / 中文)**: [motion3d.dev](https://motion3d.dev) · [motion3d.dev/zh/](https://motion3d.dev/zh/)
- **Open `@motion3d` Shadcn Registry (26 Free 3D & WebGPU/TSL Blocks)**: [motion3d.dev/r/registry.json](https://motion3d.dev/r/registry.json)
- **Unified `/studio/` & 11 Free Browser 3D Tools**: [motion3d.dev/studio/](https://motion3d.dev/studio/) · [motion3d.dev/tools/](https://motion3d.dev/tools/)
- **License**: [MIT](./LICENSE)
