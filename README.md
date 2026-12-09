<div align="center">

**English** · [简体中文](README.zh-CN.md)

# Motion3D MCP Server (`motion3d-mcp` v2.1)

**Official MCP v2.1 server for Motion3D v3.2 — let Claude Code, Cursor, ChatGPT, Codex, Antigravity & DeepSeek search and install 108 WebGPU/TSL & WebGL2 3D web blueprints (12 free MIT), 309 deterministic HTML-to-MP4 Video Skills (41 free), 26 official `@motion3d` Shadcn Registry blocks (incl. 14 Free MIT WebGPU + TSL blocks), 11 zero-login browser 3D tools (incl. 3D Camera Pre-vis for Seedance/ComfyUI/Kling & 4K Cinema Recorder), 18 ComfyUI Three.js r180+ camera shot scripts, and 8 Free MIT Design & 3D Craft Agent Skills — zero login and zero API key needed to start.**

[![Remote MCP](https://img.shields.io/badge/Remote_MCP-mcp.motion3d.dev-0ea5e9)](https://mcp.motion3d.dev/)
[![npm version](https://img.shields.io/npm/v/motion3d-mcp?color=7c5cff&label=npm)](https://www.npmjs.com/package/motion3d-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](./LICENSE)
[![Official MCP Registry](https://img.shields.io/badge/MCP%20Registry-active-0ea5e9)](https://registry.modelcontextprotocol.io/v0/servers?search=motion3d)
[![Free MIT Ecosystem](https://img.shields.io/badge/Free%20MIT-53%20Assets%20%2B%2026%20Shadcn%20%2B%2011%20Tools-f59e0b)](https://motion3d.dev/free/)
[![Glama Grade](https://img.shields.io/badge/Glama-Listed-6366f1)](https://glama.ai/mcp/servers/maomyu/motion3d-mcp)

[简体中文新手指南](README.zh-CN.md) · [Remote MCP](https://mcp.motion3d.dev/) · [Website](https://motion3d.dev) · [Free MIT Gallery](https://motion3d.dev/free/) · [108 3D Blueprints](https://motion3d.dev/templates/) · [309 Video Skills](https://motion3d.dev/skills/) · [26 `@motion3d` Shadcn Blocks](https://motion3d.dev/r/registry.json) · [11 Free Browser 3D Tools](https://motion3d.dev/tools/) · [8 MIT Design Skills](https://motion3d.dev/assets/agent-skills/) · [MCP Docs](https://motion3d.dev/mcp/)

</div>

---

## What's New in `motion3d-mcp` v2.1 (Motion3D v3.2)

- **7 MCP Tools (both Local Stdio & Remote Cloudflare Worker `https://mcp.motion3d.dev/mcp`):**
  - **NEW `get_camera_previs_script`** — Zero-key search across **18 collision-free cinema camera pre-vis trajectories** (Low Drone Fly-Through, Over-the-Shoulder Reveal, Product 360° Macro, Hitchcock Dolly Zoom, FPV Dive, One-Take Oner) returning runnable **ComfyUI-compatible pure Three.js r180+ scripts** with anti-bleed `Clean Clay`, `Linear Depth`, and `View Normal` `scene.overrideMaterial` passes + Seedance/Kling prompts.
  - **`list_motion3d_tools`** — Zero-key discovery of all **11 zero-login, 100% browser-local Motion3D 3D tools**, filterable by `suite` (`all` | `ecommerce` | `webgpu-vfx`), including **3D Camera Pre-vis Generator**, **4K Cinema Recorder**, **Neural Cloth & Soft-Body Hero Lab**, **3DGS Bubble Portal Hero Builder**, and **AI 3D to 1MB WebGPU Studio & GLB Compressor**.
  - **`get_shadcn_tsl_block`** — Zero-key live query against `https://motion3d.dev/r/registry.json` and `/r/<name>.json` for all **26 official `@motion3d` Shadcn Registry blocks** (including **14 Free MIT WebGPU + TSL blocks**), returning exact `npx shadcn@latest add @motion3d/<name>` CLI commands, tech stack, WebGPU/WebGL2 fallback notes, and drop-in React TSX component source.
- **Taxonomy v2.1 & WebGPU/TSL Filtering:**
  - `search_motion3d_works` now supports **9 capabilities** (adding `webgpu-tsl`, `soft-body-cloth`, and `gaussian-splatting` alongside all 6 existing capabilities and 100% backwards-compatible legacy v1 aliases) plus a new `renderer` filter (`webgpu-tsl` | `webgl2`).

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
| **ChatGPT Web (or zero-install quick browsing)** | **Remote HTTP MCP** (`https://mcp.motion3d.dev/mcp`) | **Browse, Shadcn TSX code, 11 tools, 18 ComfyUI scripts & download links** (cannot write to your disk) |
| **DeepSeek Harness (`dsh`) or agents without MCP** | Install [motion3d-skills](https://github.com/maomyu/motion3d-skills) (`npx skills add maomyu/motion3d-skills`) | **Yes** — uses bundled zero-MCP CLI |

> **All configs below work immediately with ZERO API key** to search all **417 live assets** (`108` 3D web blueprints + `309` Video Skills), install **53 permanently free MIT assets** (`12` 3D web blueprints + `41` Video Skills), pull all **26 official `@motion3d` Shadcn Registry blocks** (including **14 Free MIT WebGPU + TSL blocks**), open all **11 free browser 3D tools** (including `3D Camera Pre-vis Generator`), fetch **18 ComfyUI Three.js r180+ camera scripts**, and use **8 Free MIT Design & 3D Craft Agent Skills**.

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
<summary>🔓 Have a Motion3D Pro / Lifetime account? Click to add your personal API Token (<code>m3d_...</code>)</summary>

1. Sign in at **[https://motion3d.dev](https://motion3d.dev)** (Email or Google Sign-In).
2. Click your **Account avatar** (bottom-left rail) → **API Token (MCP / CLI)** → **Generate API Token**.
3. Add `"env": { "MOTION3D_API_KEY": "m3d_your_token_here" }` inside your `"motion3d"` JSON block, or for Remote HTTP pass header `Authorization: Bearer m3d_your_token_here`, or in Claude Code run:
   ```bash
   claude mcp add motion3d -e MOTION3D_API_KEY=m3d_your_token_here -- npx -y motion3d-mcp
   ```
</details>

---

## Step 2 — See Your First Visual Result in 60 Seconds

- **Slash-Menu Guided Prompts (Zero Typing):** In Claude Code, Cursor, Antigravity, or Cherry Studio, type `/` and pick:
  - `/motion3d:quickstart_demo` — interactive 3-option visual tour of our top 3 free MIT showcases (`stratum-echo`, `turbine-cutaway-exploded-view`, `voxel-terrain-galaxy-reel`).
  - `/motion3d:build_3d_hero` — install & customize a free 3D website hero for your product with a 1-line local preview command.
  - `/motion3d:make_launch_video` — generate a fast 6-frame QA storyboard (`./out/qa.png`) and optional 1080p MP4 launch video.
- **Terminal Connectivity Check:** Running `npx -y motion3d-mcp --check` (or just `npx -y motion3d-mcp` interactively in a terminal) prints a live connectivity & onboarding summary instead of hanging.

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

## Step 3 — Motion3D v3.2 Ecosystem & Prerequisites

### Prerequisites (Only What You Need)
- **3D websites / WebGPU + TSL & WebGL2 React blocks:** **Node.js 18+** (zero extra installs; Shadcn blocks install with `npx shadcn@latest add @motion3d/<name>`).
- **Local 1080p MP4 video export (zero Python required):** **Chrome/Edge + Node.js 22+ + FFmpeg** (`brew install ffmpeg` on macOS, `winget install Gyan.FFmpeg` on Windows PowerShell).
- Every Video Skill ships with both **`scripts/render_video.mjs`** (zero-Python Node 22+ Chrome CDP) and **`scripts/render_video.py`** (Python Playwright fallback). Local exports are **silent visual masters by default** (ideal for adding platform music in Reels/TikTok/CapCut without copyright issues).

### Motion3D v3.2 Live Catalog Breakdown (Zero Hardcoded Asset Lists)

| Ecosystem Pillar / Surface | Free (MIT · Zero Key) | Total Live | Highlights & Capabilities | Canonical Hub |
|---|---:|---:|---|---|
| **3D Web Blueprints** (`websites`, `sections`, `components`, `scenes-shaders`) | **12** | **108** | 4 web pillars · 15 subcategories · 8 industries · **9 Taxonomy v2.1 capabilities** (incl. `webgpu-tsl`, `soft-body-cloth`, `gaussian-splatting`) · `renderer` (`webgpu-tsl` \| `webgl2`) | [Templates](https://motion3d.dev/templates/) · [Sections](https://motion3d.dev/sections/) · [Components](https://motion3d.dev/components/) · [Scenes & Shaders](https://motion3d.dev/scenes-shaders/) |
| **HTML-to-MP4 Video Skills** (`video-skills`) | **41** | **309** | `commercial` (`launch-film`, `ui-demo`, `brand-ident`, `social-short`) & `editorial-craft` (`explainer`, `motion-craft`, `shot-pack`) · deterministic `seek(t)` + local 1080p MP4 | [motion3d.dev/skills/](https://motion3d.dev/skills/) |
| **`@motion3d` Shadcn Registry Blocks** | **20** *(100% Free MIT)* | **20** | **8 new Free MIT WebGPU + TSL blocks** + 12 native 3D work blocks (`npx shadcn@latest add @motion3d/<name>`) queried live from `/r/registry.json` | [motion3d.dev/r/registry.json](https://motion3d.dev/r/registry.json) |
| **Zero-Login Browser 3D Tools** (`list_motion3d_tools`) | **9** *(100% Free)* | **9** | **WebGPU & VFX (5):** [Neural Cloth & Soft-Body Hero Lab](https://motion3d.dev/tools/neural-cloth-hero-lab/) (26KB NeDO WebGPU + WebGL2 XPBD), [3DGS Bubble Portal Hero Builder](https://motion3d.dev/tools/3dgs-portal-hero-builder/), [WebGL Hero Generator](https://motion3d.dev/tools/webgl-hero-generator/), [3D Showcase Mockup](https://motion3d.dev/tools/3d-showcase-mockup/), [VFX Flipbook Generator](https://motion3d.dev/tools/vfx-flipbook-generator/)<br>**3D E-Commerce (4):** [AI 3D to 1MB WebGPU Studio & GLB Compressor](https://motion3d.dev/tools/glb-viewer-and-compressor/), [3D Product Configurator Builder](https://motion3d.dev/tools/3d-product-configurator-builder/), [Shopify 3D Embed Generator](https://motion3d.dev/tools/shopify-3d-embed-generator/), [3D E-Commerce TCO Calculator](https://motion3d.dev/tools/3d-ecommerce-tco-calculator/) | [motion3d.dev/tools/](https://motion3d.dev/tools/) |
| **Design & 3D Craft Agent Skills** | **8** *(100% Free MIT)* | **8** | Reusable AI agent guardrails & craft workflows (incl. `extract-design-md`, `threejs-60fps-craft`, `web-taste-100-audit`, `image-to-3d-hero`, plus 4 new v3.0 WebGPU/3D craft skills) | [motion3d.dev/assets/agent-skills/](https://motion3d.dev/assets/agent-skills/) |

**Totals:** **417 live studio blueprints & video skills** (`108` 3D web blueprints + `309` Video Skills; **53 permanently free MIT**), **26 official `@motion3d` Shadcn Registry blocks** (including **14 Free MIT WebGPU + TSL blocks**), **11 zero-login free browser 3D tools** (including `3D Camera Pre-vis Generator` & `4K Cinema Recorder`), **18 ComfyUI Three.js r180+ camera scripts**, and **8 Free MIT Design & 3D Craft Agent Skills** — queried live at runtime from `https://motion3d.dev/api/*` and `https://motion3d.dev/r/*`.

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
<summary><b>4. Why did an asset say it requires <code>MOTION3D_API_KEY</code>?</b></summary>

That asset is in the Pro catalog. Ask your agent for **"free MIT assets only"** to browse and install all **53 free MIT works & Video Skills**, all **26 `@motion3d` Shadcn/TSL blocks**, all **11 browser 3D tools**, all **18 ComfyUI camera pre-vis scripts**, and all **8 MIT Design & 3D Craft Skills** anonymously with zero API key.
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
AI Agent (Claude Code / Cursor / Codex / Antigravity / Cherry Studio / ChatGPT)
   │  stdio JSON-RPC or Streamable HTTP (7 tools · Taxonomy v2.1 · Motion3D v3.2)
   ▼
motion3d-mcp v2.1 ──▶ https://motion3d.dev/api/* & /r/* (live catalog, Shadcn/TSL registry + same-origin auth)
   │  safe pure-Node ZIP extraction (zip-slip / abs-path / symlink blocked)
   ▼
./your-project/ or .agents/skills/<slug>/  (WebGPU/TSL, Three.js, Shadcn TSX, or 1080p MP4 Skill)
```

### Available MCP Tools (7)

| Tool | Purpose & Taxonomy v2.1 Parameters | Auth Required |
|---|---|---|
| `search_motion3d_works` | Search **108** live 3D web blueprints by `query` (EN/ZH), `pillar` (`websites` \| `sections` \| `components` \| `scenes-shaders`), `category` (15 subcategories + legacy auto-mapping), `industry` (8 verticals), `capability` (**9** tags incl. `webgpu-tsl`, `soft-body-cloth`, `gaussian-splatting`), `renderer` (`webgpu-tsl` \| `webgl2`), `theme`, `delivery`, `difficulty`, or `tier`. | Optional (anonymous allowed) |
| `search_motion3d_skills` | Search **309** live HTML-to-MP4 Visual Video Agent Skills (`pillar: "video-skills"`) by `query` (EN/ZH), `skill_group` (`commercial` \| `editorial-craft`), `category`, `difficulty`, `access` (`all` \| `free` \| `pro`), `delivery`, or `aspect_ratio` (`16:9` \| `9:16` \| `1:1`). | Optional (anonymous allowed) |
| `get_motion3d_asset_detail` | Inspect a single 3D work or Video Skill's full Taxonomy v2.1 metadata, `renderer`, tech stack, palettes, file list, canonical page & pillar URLs, and entitlement. | Optional |
| `install_motion3d_asset` *(Local)* / `get_motion3d_install_package` *(Remote)* | Local: download & extract standalone ZIP into `target_dir`. Remote: return signed 120s ZIP URL + CLI commands (`npx shadcn`, `npx skills add`, `curl`/`unzip`). | Free for all 53 free MIT assets; `MOTION3D_API_KEY` for Pro |
| `list_motion3d_tools` | List all **11 zero-login, 100% browser-local Motion3D 3D tools** with descriptions, formats, capabilities, and direct URLs. Filter by `suite`: `all` (11) \| `ecommerce` (4) \| `webgpu-vfx` (7). | **Zero API key (100% Free)** |
| `get_shadcn_tsl_block` | List live **26 `@motion3d` Shadcn Registry blocks** (incl. **14 Free MIT WebGPU + TSL blocks**) from `/r/registry.json` (`filter`: `all` \| `tsl` \| `works`), or pass `name` to fetch `/r/<name>.json` with exact `npx shadcn@latest add @motion3d/<name>` CLI command, WebGPU/WebGL2 fallback notes, and drop-in React TSX source. | **Zero API key (100% Free MIT)** |
| `get_camera_previs_script` | Search **18 collision-free cinema camera pre-vis trajectories** or generate a runnable **ComfyUI-compatible pure Three.js r180+ script** with anti-bleed `clay` / `depth` / `normal` passes + Seedance/Kling prompts. | **Zero API key (100% Free MIT)** |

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
- **9 Free Browser 3D Tools**: [motion3d.dev/tools/](https://motion3d.dev/tools/)
- **License**: [MIT](./LICENSE)
