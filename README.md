<div align="center">

**English** · [简体中文](README.zh-CN.md)

# Motion3D MCP Server (`motion3d-mcp`)

**Let Claude Code, Cursor, ChatGPT, Codex, Antigravity & DeepSeek search and install 49 permanently free MIT 3D web templates & 1080p MP4 video skills + 4 MIT design skills (plus 395 total studio blueprints) from plain English or Chinese — zero login and zero API key needed to start.**

[![Remote MCP](https://img.shields.io/badge/Remote_MCP-mcp.motion3d.dev-0ea5e9)](https://mcp.motion3d.dev/)
[![npm version](https://img.shields.io/npm/v/motion3d-mcp?color=7c5cff&label=npm)](https://www.npmjs.com/package/motion3d-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](./LICENSE)
[![Official MCP Registry](https://img.shields.io/badge/MCP%20Registry-active-0ea5e9)](https://registry.modelcontextprotocol.io/v0/servers?search=motion3d)
[![Free MIT Assets](https://img.shields.io/badge/Free%20MIT%20Assets-49%20(Zero%20Key)-f59e0b)](https://motion3d.dev/free/)
[![maomyu/motion3d-mcp MCP server](https://glama.ai/mcp/servers/maomyu/motion3d-mcp/badges/score.svg)](https://glama.ai/mcp/servers/maomyu/motion3d-mcp)

[简体中文新手指南](README.zh-CN.md) · [Remote MCP](https://mcp.motion3d.dev/) · [Website](https://motion3d.dev) · [49 Free MIT Gallery](https://motion3d.dev/free/) · [3D E-Commerce Hub](https://motion3d.dev/ecommerce/) · [2026 Benchmark](https://motion3d.dev/benchmarks/3d-ecommerce-performance-2026/) · [304 Video Skills](https://motion3d.dev/skills/) · [4 MIT Design Skills](https://motion3d.dev/assets/agent-skills/) · [7 Free Browser 3D Tools](https://motion3d.dev/tools/) · [MCP Docs](https://motion3d.dev/mcp/)

</div>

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
| **ChatGPT Web (or zero-install quick browsing)** | **Remote HTTP MCP** (`https://mcp.motion3d.dev/mcp`) | **Browse & download links only** (cannot write to your disk) |
| **DeepSeek Harness (`dsh`) or agents without MCP** | Install [motion3d-skills](https://github.com/maomyu/motion3d-skills) (`npx skills add maomyu/motion3d-skills`) | **Yes** — uses bundled zero-MCP CLI |

> **All configs below work immediately with ZERO API key** to search all **395 live assets** and install all **49 permanently free MIT assets**.

### 1. Claude Code (1-Line Setup)

```bash
# Recommended — Local Stdio (auto-extracts ZIPs straight into your project folder)
claude mcp add motion3d -- npx -y motion3d-mcp

# Or Remote HTTP (zero local Node command; browse + get download links)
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

- **3D Hero Section (Free MIT):**
  > *"Use motion3d to find a free dark 3D hero section for my AI product 'NebulaGrid', install it into `./hero`, customize the title and copy, and tell me how to preview it locally."*
- **9:16 Vertical Promo Video (Free MIT):**
  > *"Use motion3d to find a free 9:16 neon dark video skill for my productivity app 'LightYear', install it, generate a 6-frame QA preview `./out/qa.png`, and render `./out/promo.mp4`."*
- **React / Next.js Fluid Shader (Free MIT):**
  > *"Use motion3d to install the free `dither-tide` WebGL2 fluid shader and integrate it into my Next.js homepage."*
- **16:9 Hardware Cutaway / Science Explainer (Free MIT):**
  > *"Use motion3d to find a free 16:9 3D hardware cutaway video skill for 'AeroCore X1', install it into `./aerocore-skill`, customize it, and render `./out/qa.png`."*

---

## Step 3 — Prerequisites & What's Free vs Pro

### Prerequisites (Only What You Need)
- **3D websites / React shaders:** **Node.js 18+** (zero extra installs).
- **Local 1080p MP4 video export (zero Python required):** **Chrome/Edge + Node.js 22+ + FFmpeg** (`brew install ffmpeg` on macOS, `winget install Gyan.FFmpeg` on Windows PowerShell).
- Every Video Skill ships with both **`scripts/render_video.mjs`** (zero-Python Node 22+ Chrome CDP) and **`scripts/render_video.py`** (Python Playwright fallback). Local exports are **silent visual masters by default** (ideal for adding platform music in Reels/TikTok/CapCut without copyright issues).

### Transparent Catalog Breakdown (`5+1` Pillars — 395 Live Assets + 7 Free Browser Tools + 4 MIT Design Skills)

| Pillar | Free (MIT · Zero Key) | Full Live Catalog | Subcategories / Groups | Canonical Hub |
|---|---:|---:|---|---|
| **`websites`** (3D Websites) | **0** *(Pro only)* | **27** | `full-website` (7), `ecommerce-store` (11), `portfolio-studio` (3), `scroll-film` (6) — *tip: combine free hero + shaders for `$0` builds* | [motion3d.dev/templates/](https://motion3d.dev/templates/) · [E-Commerce Hub](https://motion3d.dev/ecommerce/) |
| **`sections`** (Sections) | **1** | **29** | `hero-section` (16), `scroll-section` (4), `product-stage` (7), `interactive-footer` (2) | [motion3d.dev/sections/](https://motion3d.dev/sections/) |
| **`components`** (Components) | **3** | **15** | `3d-ui` (4), `micro-interaction` (3), `navigation-layout` (2), `data-hud` (6) | [motion3d.dev/components/](https://motion3d.dev/components/) |
| **`scenes-shaders`** (Scenes & Shaders) | **5** | **20** | `3d-scene` (7), `webgl-shader` (8), `ambient-background` (5) | [motion3d.dev/scenes-shaders/](https://motion3d.dev/scenes-shaders/) |
| **`video-skills`** (Video Skills) | **40** *(13.16%)* | **304** | `commercial` (203: `launch-film` 61, `ui-demo` 61, `brand-ident` 38, `social-short` 43) · `editorial-craft` (101: `explainer` 46, `motion-craft` 37, `shot-pack` 18) | [motion3d.dev/skills/](https://motion3d.dev/skills/) |
| **`assets-tools`** (Browser Tools & MIT Design Skills) | **7 Tools + 4 Skills** *(100% Free)* | **11** | [GLB Viewer & Compressor](https://motion3d.dev/tools/glb-viewer-and-compressor/) · [3D Configurator Builder](https://motion3d.dev/tools/3d-product-configurator-builder/) · [Shopify & Next.js 3D Embed Generator](https://motion3d.dev/tools/shopify-3d-embed-generator/) · [3-Year TCO Calculator](https://motion3d.dev/tools/3d-ecommerce-tco-calculator/) · [WebGL Hero Generator](https://motion3d.dev/tools/webgl-hero-generator/) · [3D Showcase Mockup](https://motion3d.dev/tools/3d-showcase-mockup/) · [VFX Flipbook Generator](https://motion3d.dev/tools/vfx-flipbook-generator/) + 4 MIT Design Skills | [motion3d.dev/tools/](https://motion3d.dev/tools/) · [Agent Skills](https://motion3d.dev/assets/agent-skills/) |

**Totals:** **49 permanently free MIT assets** (`9` 3D works + `40` Video Skills) + **4 free MIT design skills** + **7 free browser 3D tools** out of **395 live assets** queried dynamically from `https://motion3d.dev/api/*` (zero hardcoded lists). Also available via the official **`@motion3d`** Shadcn Registry (`npx shadcn@latest add @motion3d/<slug>`).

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

That asset is in the Pro catalog (all 27 full multi-section 3D websites are Pro). Ask your agent for **"free MIT assets only"** to browse and install all 49 free MIT templates anonymously.
</details>

---

## Technical Reference (For Developers)

### Architecture & Security Hardening
- **Live Dynamic Catalog (Taxonomy v2):** Queries `https://motion3d.dev/api/*` live at runtime with bilingual English & Chinese ranked search + synonym expansion and automatic legacy v1 filter mapping.
- **Deterministic Local Video Skills:** Every Video Skill installs `SKILL.md`, `shot-grammar.md`, `design-tokens.json`, `starter-template.html`, `scripts/render_video.mjs` (zero-Python Node 22+ Chrome CDP), and `scripts/render_video.py`.
- **Hardened Security by Design:**
  - Pure-Node ZIP extractor with strict **zip-slip path-traversal, absolute-path, and symlink rejection** and zero external shell/binary dependencies.
  - **Same-origin `Authorization` isolation:** `MOTION3D_API_KEY` is only sent to same-origin Motion3D API requests and stripped across any cross-origin redirect.
  - Verified with `node --test` unit tests and published via secretless **npm Trusted Publishing (OIDC)** with provenance attestation.

```text
AI Agent (Claude Code / Cursor / Codex / Antigravity / Cherry Studio / ChatGPT)
   │  stdio JSON-RPC or Streamable HTTP (4 tools · Taxonomy v2)
   ▼
motion3d-mcp ──▶ https://motion3d.dev/api/* (live catalog + same-origin auth)
   │  safe pure-Node ZIP extraction (zip-slip / abs-path / symlink blocked)
   ▼
./your-project/ or .agents/skills/<slug>/  (ready-to-run Three.js / GLSL / MP4 Skill)
```

### Available MCP Tools (4 Local Stdio · 4 Remote HTTP)

| Tool | Transport | Purpose & Taxonomy v2 Parameters | Auth Required |
|---|---|---|---|
| `search_motion3d_works` | Stdio + HTTP | Search live 3D web assets by `query` (EN/ZH), `pillar` (`websites` \| `sections` \| `components` \| `scenes-shaders`), `category` (15 v2 subcategories + legacy auto-mapping), `industry` (8 verticals), `capability` (6 tags), `theme` (`dark` \| `light` \| `editorial-color`), `delivery`, `difficulty`, or `tier` (`all` \| `free` \| `featured` \| `standard`). | Optional (anonymous allowed) |
| `search_motion3d_skills` | Stdio + HTTP | Search live Visual Video Agent Skills (`pillar: "video-skills"`) by `query` (EN/ZH), `skill_group` (`commercial` \| `editorial-craft`), `category` (`launch-film`, `ui-demo`, `brand-ident`, `social-short`, `explainer`, `motion-craft`, `shot-pack`), `difficulty` (`beginner` \| `intermediate` \| `advanced`), `access` (`all` \| `free` \| `pro`), `delivery`, or `aspect_ratio` (`16:9` \| `9:16` \| `1:1`). | Optional (anonymous allowed) |
| `get_motion3d_asset_detail` | Stdio + HTTP | Inspect a single 3D work or Video Skill's full Taxonomy v2 metadata, tech stack, palettes, file list, canonical page & pillar URLs, and entitlement. | Optional |
| `install_motion3d_asset` | Local Stdio | Download and extract the official standalone ZIP (`SKILL.md`, references, `render_video.mjs` & `render_video.py`, or runnable 3D HTML/GLSL/Three.js source) straight into `target_dir`. | Free for all 49 free MIT assets; `MOTION3D_API_KEY` for Pro |
| `get_motion3d_install_package` | Remote HTTP (`mcp.motion3d.dev/mcp`) | Remote-safe equivalent of `install_motion3d_asset`: returns signed 120s ZIP download URLs, `npx shadcn@latest add @motion3d/<slug>` & `npx skills add` install commands, and file manifest without writing local disk. | Free for all 49 free MIT assets; `Authorization: Bearer m3d_...` for Pro |

<details>
<summary>Taxonomy v2 Filter Values Reference</summary>

- **Web Pillars (`pillar`)**: `websites`, `sections`, `components`, `scenes-shaders`
- **15 Web Categories (`category`)**:
  - `websites`: `full-website`, `ecommerce-store`, `portfolio-studio`, `scroll-film`
  - `sections`: `hero-section`, `scroll-section`, `product-stage`, `interactive-footer`
  - `components`: `3d-ui`, `micro-interaction`, `navigation-layout`, `data-hud`
  - `scenes-shaders`: `3d-scene`, `webgl-shader`, `ambient-background`
- **8 Business Industries (`industry`)**: `ai-tech`, `saas-fintech`, `ecommerce-dtc`, `luxury-fashion`, `studio-portfolio`, `architecture-travel`, `automotive-hardware`, `culture-food-media`
- **6 Capabilities (`capability`)**: `3d-object`, `scroll-choreography`, `cursor-physics`, `configurator-cart`, `live-controller`, `audio-reactive`
- **Video Skill Groups (`skill_group`)**: `commercial`, `editorial-craft`
- **Normalized Difficulty (`difficulty`)**: `beginner`, `intermediate`, `advanced` (legacy `starter`/`standard`/`pro` accepted)
</details>

### Environment Variables

| Variable | Default | Description |
|---|---|---|
| `MOTION3D_API_KEY` | *(empty)* | Optional `m3d_...` personal API token. Omit to use all 49 free MIT assets anonymously. |
| `MOTION3D_BASE_URL` | `https://motion3d.dev` | Custom API origin for local development or staging. Also accepts `MOTION3D_API_URL`. |

### Local Development & Testing

```bash
git clone https://github.com/maomyu/motion3d-mcp.git
cd motion3d-mcp
npm install
npm run check
npm test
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
- **Official Shadcn Component Registry (`@motion3d`, Free 3D Blocks)**: `npx shadcn@latest add @motion3d/<slug>` ([ui.shadcn.com/r/registries.json](https://ui.shadcn.com/r/registries.json) · [motion3d.dev/r/registry.json](https://motion3d.dev/r/registry.json))
- **3D E-Commerce Hub & 2026 Performance Benchmark**: [motion3d.dev/ecommerce/](https://motion3d.dev/ecommerce/) · [motion3d.dev/benchmarks/3d-ecommerce-performance-2026/](https://motion3d.dev/benchmarks/3d-ecommerce-performance-2026/)
- **License**: [MIT](./LICENSE)
