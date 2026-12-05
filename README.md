<div align="center">

# Motion3D MCP Server (`motion3d-mcp`)

**Give Claude Code, Cursor, Codex, Antigravity & OpenClaw instant access to 86+ live Three.js/WebGL2 3D website blueprints and 195+ HTML-to-MP4 Visual Video Agent Skills.**

[![npm version](https://img.shields.io/npm/v/motion3d-mcp?color=7c5cff&label=npm)](https://www.npmjs.com/package/motion3d-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](./LICENSE)
[![Official MCP Registry](https://img.shields.io/badge/MCP%20Registry-active-0ea5e9)](https://registry.modelcontextprotocol.io/v0/servers?search=motion3d)
[![Free MIT Assets](https://img.shields.io/badge/Free%20MIT%20Assets-35%20(Zero%20Key)-f59e0b)](https://motion3d.dev/free/)
[![Glama Grade](https://img.shields.io/badge/Glama-Listed-6366f1)](https://glama.ai/mcp/servers/maomyu/motion3d-mcp)

[Website](https://motion3d.dev) · [Live 3D Gallery](https://motion3d.dev/free/) · [195 Video Skills](https://motion3d.dev/skills/) · [MCP Docs](https://motion3d.dev/mcp/) · [中文速览](#-中文速览)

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
      <sub>Free MIT · WebGL2 Bayer Shader</sub>
    </td>
    <td align="center" width="25%">
      <a href="https://motion3d.dev/works/stratum-echo/">
        <img src="https://motion3d.dev/media/stratum-echo/cover.webp" width="220" alt="Stratum Echo — Free Three.js Bathymetric 3D Hero" />
      </a><br />
      <b>Stratum Echo</b><br />
      <sub>Free MIT · Three.js 3D Hero</sub>
    </td>
    <td align="center" width="25%">
      <a href="https://motion3d.dev/skills/code-diff-devtool-launch/">
        <img src="https://motion3d.dev/media/skills/code-diff-devtool-launch/cover.webp" width="220" alt="Code Diff Devtool Launch — Free 16:9 Video Skill" />
      </a><br />
      <b>Code Diff Devtool Launch</b><br />
      <sub>Free MIT · 16:9 Launch Video Skill</sub>
    </td>
    <td align="center" width="25%">
      <a href="https://motion3d.dev/skills/vertical-velocity-sting/">
        <img src="https://motion3d.dev/media/skills/vertical-velocity-sting/cover.webp" width="220" alt="Vertical Velocity Sting — Free 9:16 Video Skill" />
      </a><br />
      <b>Vertical Velocity Sting</b><br />
      <sub>Free MIT · 9:16 Social Video Skill</sub>
    </td>
  </tr>
</table>

> **Live Dynamic Catalog:** `motion3d-mcp` queries `https://motion3d.dev/api/*` live at runtime with zero hardcoded asset lists. Every newly shipped 3D blueprint or Visual Video Skill is immediately discoverable and installable without updating this package.

---

## Why Developers Install `motion3d-mcp`

- **Zero-Friction Free Tier (No Login / No API Key):** Browse all **281 live assets** and install **35 permanently free MIT commercial assets** (9 Free 3D Web Blueprints + 26 Free Visual Video Skills) right out of the box—no credit card, no trial countdown.
- **Deterministic Local 1080p MP4 Video Skills:** Every Video Skill installs a clean bundle (`SKILL.md`, `shot-grammar.md`, `design-tokens.json`, `starter-template.html`, `render_video.py`) so your agent renders frame-exact 60fps MP4s locally without cloud render bills.
- **Hardened Security by Design:**
  - Pure-Node ZIP extractor with strict **zip-slip path-traversal rejection** and zero external shell/binary dependencies.
  - **Same-origin `Authorization` isolation:** `MOTION3D_API_KEY` is only attached to same-origin Motion3D API requests and automatically stripped across any cross-origin redirect.
  - Verified with automated `node --test` unit tests and published via secretless **npm Trusted Publishing (OIDC)** with provenance attestation.
- **Seamless Pro Unlock:** Optionally set `MOTION3D_API_KEY=m3d_...` to unlock all **86+ 3D blueprints** and **195+ Visual Video Skills**.

```text
AI Agent (Claude Code / Cursor / Codex / Antigravity / OpenClaw)
   │  stdio JSON-RPC (4 tools)
   ▼
motion3d-mcp ──▶ https://motion3d.dev/api/* (live catalog + same-origin auth)
   │  safe pure-Node ZIP extraction (zip-slip blocked)
   ▼
./your-project/ or .agents/skills/<slug>/  (ready-to-run Three.js / GLSL / MP4 Skill)
```

---

## Quick Start

### 1. Claude Code (1-Line Install)

**Free Tier (no token needed — browse all 281 assets & install 35 free MIT assets):**

```bash
claude mcp add motion3d -- npx -y motion3d-mcp
```

**Pro / Lifetime Members (unlock all 86+ 3D blueprints & 195+ Video Skills):**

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

*(Omit the `"env"` block if you only want to browse the catalog and install all 35 free MIT assets.)*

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

| Tool | Purpose | Auth Required |
|---|---|---|
| `search_motion3d_works` | Search live 3D interactive web blueprints by `query`, `industry`, `interaction`, `category`, or `tier` (`free` / `featured` / `standard`). Returns live preview URLs, tech stack, and descriptions. | Optional (anonymous allowed) |
| `search_motion3d_skills` | Search live Visual Video Agent Skills by `query`, `category`, `access` (`free` / `pro`), or `aspect_ratio` (`16:9` / `9:16` / `1:1`). | Optional (anonymous allowed) |
| `get_motion3d_asset_detail` | Inspect a single 3D blueprint or Video Skill's full tech stack, palettes, file list, resolution/duration specs, and access tier. | Optional (token reveals entitlement) |
| `install_motion3d_asset` | Download and extract the official standalone ZIP (`SKILL.md`, references, `render_video.py`, or runnable 3D HTML/GLSL/Three.js source) into `target_dir`. | Free for all 35 free MIT assets (9 3D Blueprints + 26 Video Skills); `MOTION3D_API_KEY` for Pro assets |

---

## Example Prompts for Your AI Coding Agent

- *"Search Motion3D for free WebGL shader hero templates and install `dither-tide` into `./hero-demo`."*
- *"Find a 16:9 Motion3D Visual Video Skill for a developer tool launch video, inspect its color palettes, and install `code-diff-devtool-launch` into `.agents/skills/`."*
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
| `MOTION3D_API_KEY` | *(empty)* | Optional `m3d_...` personal API token. Omit to use all 35 free MIT assets anonymously. |
| `MOTION3D_BASE_URL` | `https://motion3d.dev` | Custom API origin (useful for local development, e.g. `http://127.0.0.1:8091`). |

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

**Motion3D 官方 MCP Server** 让 **Claude Code、Cursor、Codex、DeepSeek（Cherry Studio / Chatbox）、Antigravity、OpenClaw** 直接在对话中检索、预览并一键安装：

- **86+ 原创 Three.js / WebGL2 3D 交互网站源码**（其中 **9 款永久免费 MIT 商用**）
- **195+ HTML-to-MP4 视觉视频 Agent Skills**（其中 **26 款永久免费 MIT 商用**，本地确定性渲染 1080p MP4，零云端渲染费）
- **零门槛即装即用**：无需登录、无需 API Key 即可搜索全部 281 项实时目录并安装全部 **35 款免费 MIT 资产**；一句话接入：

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
