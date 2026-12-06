<div align="center">

# Motion3D MCP Server (`motion3d-mcp`)

**Give ChatGPT, Claude Code, Cursor, Codex, Antigravity & OpenClaw instant access to 86 live Three.js/WebGL2 3D websites, sections, components & shaders plus 296 HTML-to-MP4 Visual Video Agent Skills — via Zero-Install Remote MCP (`https://mcp.motion3d.dev/mcp`) or local stdio (`npx -y motion3d-mcp`).**

[![Remote MCP](https://img.shields.io/badge/Remote_MCP-mcp.motion3d.dev-0ea5e9)](https://mcp.motion3d.dev/)
[![npm version](https://img.shields.io/npm/v/motion3d-mcp?color=7c5cff&label=npm)](https://www.npmjs.com/package/motion3d-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](./LICENSE)
[![Official MCP Registry](https://img.shields.io/badge/MCP%20Registry-active-0ea5e9)](https://registry.modelcontextprotocol.io/v0/servers?search=motion3d)
[![Free MIT Assets](https://img.shields.io/badge/Free%20MIT%20Assets-46%20(Zero%20Key)-f59e0b)](https://motion3d.dev/free/)
[![Glama Grade](https://img.shields.io/badge/Glama-Listed-6366f1)](https://glama.ai/mcp/servers/maomyu/motion3d-mcp)

[Remote MCP Endpoint](https://mcp.motion3d.dev/) · [Website](https://motion3d.dev) · [Free MIT Gallery](https://motion3d.dev/free/) · [296 Video Skills](https://motion3d.dev/skills/) · [Browser 3D Tools](https://motion3d.dev/tools/) · [MCP Docs](https://motion3d.dev/mcp/) · [中文速览](#-中文速览)

</div>

---

## Visual Preview — What Your Agent Can Search & Install in One Prompt

<table>
  <tr>
    <td align="center" width="25%">
      <a href="https://motion3d.dev/works/dither-tide/">
        <img src="https://motion3d.dev/media/dither-tide/cover.webp" width="220" alt="Dither Tide — Free WebGL2 Ordered Dither Shader" />
      </a><br />
      <b>Dither Tide</b><br />
      <sub>Free MIT · Scenes &amp; Shaders</sub>
    </td>
    <td align="center" width="25%">
      <a href="https://motion3d.dev/works/stratum-echo/">
        <img src="https://motion3d.dev/media/stratum-echo/cover.webp" width="220" alt="Stratum Echo — Free Three.js Bathymetric 3D Hero" />
      </a><br />
      <b>Stratum Echo</b><br />
      <sub>Free MIT · Sections (Hero)</sub>
    </td>
    <td align="center" width="25%">
      <a href="https://motion3d.dev/skills/code-diff-devtool-launch/">
        <img src="https://motion3d.dev/media/skills/code-diff-devtool-launch/cover.webp" width="220" alt="Code Diff Devtool Launch — Free 16:9 Video Skill" />
      </a><br />
      <b>Code Diff Devtool Launch</b><br />
      <sub>Free MIT · Video Skill (Commercial)</sub>
    </td>
    <td align="center" width="25%">
      <a href="https://motion3d.dev/skills/vertical-velocity-sting/">
        <img src="https://motion3d.dev/media/skills/vertical-velocity-sting/cover.webp" width="220" alt="Vertical Velocity Sting — Free 9:16 Video Skill" />
      </a><br />
      <b>Vertical Velocity Sting</b><br />
      <sub>Free MIT · Video Skill (9:16 Short)</sub>
    </td>
  </tr>
</table>

> **Live Dynamic Catalog (Taxonomy v2):** `motion3d-mcp` queries `https://motion3d.dev/api/*` live at runtime with zero hardcoded asset lists. Every newly shipped 3D blueprint or Visual Video Skill is immediately discoverable and installable without updating this package.

---

## Taxonomy v2 (`5+1` Pillars — 382 Assets + 2 Browser Tools)

| Pillar | Live Count | Subcategories / Groups | Canonical Hub |
|---|---:|---|---|
| **`websites`** (3D Websites) | **26** | `full-website`, `ecommerce-store`, `portfolio-studio`, `scroll-film` | [motion3d.dev/templates/](https://motion3d.dev/templates/) |
| **`sections`** (Sections) | **27** | `hero-section`, `scroll-section`, `product-stage`, `interactive-footer` | [motion3d.dev/sections/](https://motion3d.dev/sections/) |
| **`components`** (Components) | **15** | `3d-ui`, `micro-interaction`, `navigation-layout`, `data-hud` | [motion3d.dev/components/](https://motion3d.dev/components/) |
| **`scenes-shaders`** (Scenes & Shaders) | **18** | `3d-scene`, `webgl-shader`, `ambient-background` | [motion3d.dev/scenes-shaders/](https://motion3d.dev/scenes-shaders/) |
| **`video-skills`** (Video Skills) | **296** | `commercial` (195: `launch-film` 61, `ui-demo` 61, `brand-ident` 37, `social-short` 36) · `editorial-craft` (101: `explainer` 46, `motion-craft` 37, `shot-pack` 18) | [motion3d.dev/skills/](https://motion3d.dev/skills/) |
| **`assets-tools`** (Assets & Tools) | **2** | Zero-login browser 3D tools (`webgl-hero-generator`, `3d-showcase-mockup`) + Official MCP | [motion3d.dev/tools/](https://motion3d.dev/tools/) |

**Totals:** **86 3D web works (9 free MIT)** + **296 Visual Video Skills (37 free MIT, 12.50%)** = **382 live assets (46 free MIT)** + **2 zero-login browser 3D tools**.

---

## Why Developers Install `motion3d-mcp`

- **Zero-Friction Free Tier (No Login / No API Key):** Browse all **382 live assets** and install **46 permanently free MIT commercial assets** (9 Free 3D Web Blueprints + 37 Free Visual Video Skills) right out of the box—no credit card, no trial countdown.
- **Precision Taxonomy v2 Filtering + Full Legacy Compatibility:** Filter across `pillar`, 15 web `category` values, 8 business `industry` verticals, 6 interaction `capability` tags, `theme`, `delivery`, `difficulty`, and `skill_group`. Legacy v1 filters (`hero-landing`, `interactive-ui`, `creative-ui`, `tech-ai`, `3d-scene`, `pro`/`standard`/`starter`) are transparently auto-mapped so existing agent prompts never break.
- **Deterministic Local 1080p MP4 Video Skills:** Every Video Skill installs a clean bundle (`SKILL.md`, `shot-grammar.md`, `design-tokens.json`, `starter-template.html`, `render_video.py`) so your agent renders frame-exact 60fps MP4s locally without cloud render bills.
- **Hardened Security by Design:**
  - Pure-Node ZIP extractor with strict **zip-slip path-traversal, absolute-path, and symlink rejection** and zero external shell/binary dependencies.
  - **Same-origin `Authorization` isolation:** `MOTION3D_API_KEY` is only attached to same-origin Motion3D API requests and automatically stripped across any cross-origin redirect.
  - Verified with automated `node --test` unit tests and published via secretless **npm Trusted Publishing (OIDC)** with provenance attestation.
- **Seamless Pro Unlock:** Optionally set `MOTION3D_API_KEY=m3d_...` to unlock all **86 3D web blueprints** and **296 Visual Video Skills**.

```text
AI Agent (Claude Code / Cursor / Codex / Antigravity / OpenClaw)
   │  stdio JSON-RPC (4 tools · Taxonomy v2)
   ▼
motion3d-mcp ──▶ https://motion3d.dev/api/* (live catalog + same-origin auth)
   │  safe pure-Node ZIP extraction (zip-slip / abs-path / symlink blocked)
   ▼
./your-project/ or .agents/skills/<slug>/  (ready-to-run Three.js / GLSL / MP4 Skill)
```

---

## Quick Start

### 0. Zero-Install Remote Streamable HTTP MCP (Recommended for ChatGPT, Claude Code, Cursor & Codex)

No Node package or API key needed to search all **382 live assets** and get signed download packages + CLI commands for all **46 free MIT assets**:

- **Remote MCP Endpoint**: `https://mcp.motion3d.dev/mcp`
- **Discovery Server Card**: `https://mcp.motion3d.dev/.well-known/mcp/server-card.json`
- **Optional Pro Header**: `Authorization: Bearer m3d_your_token_here`

```bash
# Claude Code (Remote HTTP — 1 command, zero local install)
claude mcp add --transport http motion3d https://mcp.motion3d.dev/mcp
```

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

> Need automatic local ZIP extraction straight into `./your-project/` or `.agents/skills/`? Use the local stdio transport below.

### 1. Claude Code (Local Stdio — Auto-Extract to Disk)

**Free Tier (no token needed — browse all 382 assets & install 46 free MIT assets):**

```bash
claude mcp add motion3d -- npx -y motion3d-mcp
```

**Pro / Lifetime Members (unlock all 86 3D blueprints & 296 Video Skills):**

```bash
claude mcp add motion3d -e MOTION3D_API_KEY=m3d_your_token_here -- npx -y motion3d-mcp
```

### 2. Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "motion3d": {
      "command": "npx",
      "args": ["-y", "motion3d-mcp"],
      "env": {
        "MOTION3D_API_KEY": "m3d_your_token_here"
      }
    }
  }
}
```

*(Omit the `"env"` block if you only want to browse the catalog and install all 46 free MIT assets.)*

### 3. OpenAI Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.motion3d]
command = "npx"
args = ["-y", "motion3d-mcp"]

[mcp_servers.motion3d.env]
MOTION3D_API_KEY = "m3d_your_token_here"
```

### 4. DeepSeek (Cherry Studio / Chatbox) / Antigravity / OpenClaw / Windsurf / Trae (`mcp_config.json`)

*(For **DeepSeek V3/R1** in Cherry Studio or Chatbox: **Settings → MCP Servers → Import JSON** and paste below.)*

```json
{
  "mcpServers": {
    "motion3d": {
      "command": "npx",
      "args": ["-y", "motion3d-mcp"],
      "env": {
        "MOTION3D_API_KEY": "m3d_your_token_here"
      }
    }
  }
}
```

### 5. VS Code / GitHub Copilot (`.vscode/mcp.json`)

```json
{
  "servers": {
    "motion3d": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "motion3d-mcp"],
      "env": {
        "MOTION3D_API_KEY": "m3d_your_token_here"
      }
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
      "env": {
        "MOTION3D_API_KEY": "m3d_your_token_here"
      },
      "disabled": false
    }
  }
}
```

---

## Available MCP Tools (4)

| Tool | Purpose & Taxonomy v2 Parameters | Auth Required |
|---|---|---|
| `search_motion3d_works` | Search live 3D web assets by `query`, `pillar` (`websites` \| `sections` \| `components` \| `scenes-shaders`), `category` (15 v2 subcategories + legacy `hero-landing`/`interactive-ui` auto-mapping), `industry` (8 business industries + legacy `tech-ai`/`fintech-saas`/`ecommerce`/`architecture`/`editorial`/`creative-ui`), `capability` (6 capabilities: `3d-object`, `scroll-choreography`, `cursor-physics`, `configurator-cart`, `live-controller`, `audio-reactive`, plus legacy `interaction`), `theme` (`dark` \| `light` \| `editorial-color`), `delivery` (`free-mit` \| `pro` \| `single-buy` \| `mcp` \| `shadcn`), `difficulty` (`beginner` \| `intermediate` \| `advanced`), or `tier` (`all` \| `free` \| `featured` \| `standard`). | Optional (anonymous allowed) |
| `search_motion3d_skills` | Search live Visual Video Agent Skills (`pillar: "video-skills"`, `skill_domain: "video"`) by `query`, `skill_group` (`commercial` \| `editorial-craft`), `category` (`launch-film`, `ui-demo`, `brand-ident`, `social-short`, `explainer`, `motion-craft`, `shot-pack`), `difficulty` (`beginner` \| `intermediate` \| `advanced`, auto-mapping `starter`/`standard`/`pro`), `access` (`all` \| `free` \| `pro`), `delivery` (`free-mit` \| `pro` \| `mcp` \| `npx-skills`), or `aspect_ratio` (`16:9` \| `9:16` \| `1:1`). | Optional (anonymous allowed) |
| `get_motion3d_asset_detail` | Inspect a single 3D work or Video Skill's full Taxonomy v2 metadata (`pillar`, `category`, `industry`, `capabilities`, `delivery`, `difficulty`, `has_controller`, `skill_domain`, `skill_group`), tech stack, palettes, file list, canonical page & pillar URLs, and current entitlement. | Optional (token reveals entitlement) |
| `install_motion3d_asset` | Download and extract the official standalone ZIP (`SKILL.md`, references, `render_video.mjs` & `render_video.py`, or runnable 3D HTML/GLSL/Three.js source) into `target_dir`. | Free for all 46 free MIT assets (9 3D Blueprints + 37 Video Skills); `MOTION3D_API_KEY` for Pro assets |

### Taxonomy v2 Filter Values Reference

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

---

## Example Prompts for Your AI Coding Agent

- *"Search Motion3D `pillar="sections"` for free WebGL hero sections and install `stratum-echo` into `./hero-demo`."*
- *"Find Motion3D `pillar="scenes-shaders"` works with `capability="live-controller"` and install `dither-tide` into `./shader-demo`."*
- *"Search Motion3D Video Skills with `skill_group="commercial"` and `aspect_ratio="16:9"`, inspect `code-diff-devtool-launch`, and install it into `.agents/skills/`."*
- *"Install the free `acoustic-waveform-reveal` Motion3D video skill, customize the headline for my app, and render a 1080p MP4 locally."*

---

## Getting Your Personal API Token (`m3d_...`)

1. Sign in at **[https://motion3d.dev](https://motion3d.dev)** (Email or Google Sign-In).
2. Click your **Account avatar** (bottom-left rail) → **API Token (MCP / CLI)**.
3. Click **Generate API Token** and copy your `m3d_...` key (shown once; stored server-side as a keyed HMAC-SHA256 hash—rotate or revoke anytime).

---

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `MOTION3D_API_KEY` | *(empty)* | Optional `m3d_...` personal API token. Omit to use all 46 free MIT assets anonymously. |
| `MOTION3D_BASE_URL` | `https://motion3d.dev` | Custom API origin (useful for local development or staging, e.g. `http://127.0.0.1:8091`). Also accepts `MOTION3D_API_URL` as an alias. |

---

## Local Development & Testing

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

## 中文速览

**Motion3D 官方 MCP Server（Taxonomy v2 `5+1` 支柱架构）** 让 **Claude Code、Cursor、Codex、DeepSeek（Cherry Studio / Chatbox）、Antigravity、OpenClaw** 直接在对话中检索、预览并一键安装：

- **86 款原创 Three.js / WebGL2 3D 网页源码**（其中 **9 款永久免费 MIT 商用**），按四大网页支柱精准检索：
  - **3D 整站（`websites`: 26）**：品牌整站、3D 电商、工作室作品集、滚屏叙事大片
  - **首屏与区块（`sections`: 27）**：3D/WebGL 首屏、滚屏章节、3D 产品展台、交互页脚
  - **交互组件（`components`: 15）**：3D 空间卡片、微交互控件、导航与 Bento、数据仪表盘 HUD
  - **场景与着色器（`scenes-shaders`: 18）**：独立 3D 场景、WebGL2/GLSL 着色器、无缝循环背景
- **296 款 HTML-to-MP4 视觉视频 Agent Skills（`video-skills`: 296）**（其中 **37 款永久免费 MIT 商用，免费率 12.50%**），分为 **商业营销组（`commercial`: 195：`launch-film` 61 / `ui-demo` 61 / `brand-ident` 37 / `social-short` 36）** 与 **内容与镜头组（`editorial-craft`: 101：`explainer` 46 / `motion-craft` 37 / `shot-pack` 18）**，本地确定性渲染 1080p MP4，零云端渲染费
- **2 款免登录浏览器 3D 工具（`assets-tools`: 2）**：WebGL 首屏生成器 & 3D 展台样机工具
- **全量向后兼容**：老版筛选词（`hero-landing`、`interactive-ui`、`creative-ui`、`tech-ai`、`3d-scene`、`pro`/`standard`/`starter`）自动映射到 Taxonomy v2 字段，无需修改已有提示词
- **零门槛即装即用**：无需登录、无需 API Key 即可搜索全部 **382 项实时资产**并安装全部 **46 款免费 MIT 商用资产**；一句话接入：

```bash
claude mcp add motion3d -- npx -y motion3d-mcp
```

中文官网：[https://motion3d.dev/zh/](https://motion3d.dev/zh/) · MCP 文档：[https://motion3d.dev/zh/mcp/](https://motion3d.dev/zh/mcp/)

---

## Related Open-Source Repositories & Links

- **Agent Skills Pack (`npx skills add`)**: [maomyu/motion3d-skills](https://github.com/maomyu/motion3d-skills)
- **Curated 3D & AI Web Showcase**: [maomyu/awesome-3d-ai-websites](https://github.com/maomyu/awesome-3d-ai-websites)
- **Official Website (EN / 中文)**: [motion3d.dev](https://motion3d.dev) · [motion3d.dev/zh/](https://motion3d.dev/zh/)
- **Open Shadcn Component Registry (Free 3D Blocks)**: [motion3d.dev/r/registry.json](https://motion3d.dev/r/registry.json)
- **License**: [MIT](./LICENSE)
