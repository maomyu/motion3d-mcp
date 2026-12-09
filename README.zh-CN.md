<div align="center">

[English](README.md) · **简体中文**

# Motion3D 官方 MCP Server（`motion3d-mcp` v2.1）

**面向 Motion3D v3.2 生态的官方 MCP（7 大工具 · 支持本地 Stdio 与远程 HTTP）—— 让 Claude Code、Cursor、ChatGPT、Codex、Antigravity 和 DeepSeek（Cherry Studio / Chatbox）免登录、零 API Key 直接检索 108 套 WebGPU/TSL & WebGL2 3D 网页蓝图（12 套免费 MIT）、309 套 HTML-to-MP4 视频技能（41 套免费）、26 套官方 `@motion3d` Shadcn Registry 组件块（含 14 套免费 MIT WebGPU + TSL 组件块）、11 款免登录浏览器本地 3D 工具（含 AI 视频 3D 运镜生成器）、18 套 ComfyUI r180+ 镜头脚本与 8 套免费 MIT 设计与 3D 工艺 Agent Skills。**

[![Remote MCP](https://img.shields.io/badge/Remote_MCP-mcp.motion3d.dev-0ea5e9)](https://mcp.motion3d.dev/)
[![npm version](https://img.shields.io/npm/v/motion3d-mcp?color=7c5cff&label=npm)](https://www.npmjs.com/package/motion3d-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](./LICENSE)
[![Free MIT Ecosystem](https://img.shields.io/badge/Free_MIT-53_套资产%2B26_Shadcn%2B11_工具-f59e0b)](https://motion3d.dev/zh/free/)

[中文官网](https://motion3d.dev/zh/) · [免费 MIT 画廊](https://motion3d.dev/zh/free/) · [108 套 3D 蓝图](https://motion3d.dev/zh/templates/) · [309 套视频技能](https://motion3d.dev/zh/skills/) · [26 套 `@motion3d` Shadcn 组件](https://motion3d.dev/r/registry.json) · [11 款免费在线 3D 工具](https://motion3d.dev/zh/tools/) · [8 套免费设计 Skills](https://motion3d.dev/zh/assets/agent-skills/) · [MCP 文档](https://motion3d.dev/zh/mcp/)

</div>

---

## `motion3d-mcp` 核心能力（Motion3D v3.2 · 7 大工具）

- **零 Key 核心 MCP 工具（本地 Stdio 与远程 Cloudflare Worker `https://mcp.motion3d.dev/mcp` 同步上线，共 7 大工具）：**
  - **`list_motion3d_tools`** — 按套件（`all` / `ecommerce` / `webgpu-vfx`）一键列出全部 **11 款免登录、100% 浏览器本地运行的 3D 工具**，包含 **3D Camera Pre-vis Generator**（AI 视频 3D 精准运镜生成器）、**4K Cinema Recorder**、**Neural Cloth & Soft-Body Hero Lab**、**3DGS Bubble Portal Hero Builder** 以及 **AI 3D to 1MB WebGPU Studio & GLB Compressor**。
  - **`get_camera_previs_script`** — 检索 18 套防穿模电影运镜并直出可粘贴进 ComfyUI 节点的纯 Three.js r180+ 脚本（支持 `clay` / `depth` / `normal` / `wireframe` 通道）与 Seedance / 可灵提示词。
  - **`get_shadcn_tsl_block`** — 实时拉取 `https://motion3d.dev/r/registry.json` 与 `/r/<name>.json`，浏览全部 **26 套官方免费 MIT `@motion3d` Shadcn Registry 组件块**（含 **14 套免费 WebGPU + TSL 影棚组件块**），支持按 `filter`（`all` / `tsl` / `works`）筛选，并直接返回 `npx shadcn@latest add @motion3d/<name>` 命令、技术栈、WebGPU/WebGL2 降级说明及完整 React TSX 组件源码。
- **Taxonomy v2.1 与 WebGPU/TSL 渲染器筛选：**
  - `search_motion3d_works` 扩展至 **9 项能力标签**（新增 `webgpu-tsl`、`soft-body-cloth`、`gaussian-splatting`，100% 兼容原有 6 项能力与全部 v1 别名），并新增 `renderer` 参数（`webgpu-tsl` | `webgl2`）。

---

## 第一步：按你手头的工具选 1 种接法（免登录 · 零 API Key）

| 你正在用的工具 | 推荐接法 | 能不能自动把源码解压到你电脑？ |
|---|---|---|
| **Claude Code / Cursor / Cherry Studio（DeepSeek）/ Trae / Antigravity / Codex / VS Code / Cline** | **本地 Stdio MCP**（`npx -y motion3d-mcp`） | **能** — 直接下载解压进项目文件夹 |
| **网页版 ChatGPT（或不想装 Node）** | **远程 HTTP MCP**（`https://mcp.motion3d.dev/mcp`） | **支持查库、直出 Shadcn TSX 源码、列 11 款工具、获取 18 套 ComfyUI 脚本与返回下载链接**（不自动写盘） |
| **DeepSeek Harness (`dsh`) 或无 MCP 工具** | 安装 [motion3d-skills](https://github.com/maomyu/motion3d-skills/blob/main/README.zh-CN.md)（`npx skills add maomyu/motion3d-skills`） | **能** — 自带免 MCP 命令行工具 |

> **下方所有配置默认零 API Key 可用**：直接检索全部 **417 套核心资产**（`108` 套 3D 网页蓝图 + `309` 套视频技能），免费安装 **53 套永久免费 MIT 模板与视频技能**（`12` 套 3D 蓝图 + `41` 套视频技能），免 Key 获取全部 **26 套 `@motion3d` Shadcn 组件块**（含 **14 套 WebGPU + TSL**）、**11 款浏览器 3D 工具**、**18 套 ComfyUI Three.js r180+ 镜头脚本**与 **8 套 MIT 设计与 3D 工艺 Skills**。

### 1. Claude Code（一行命令）

```bash
# 推荐：本地 Stdio（可自动解压源码到你的项目文件夹）
claude mcp add motion3d -- npx -y motion3d-mcp

# 或远程 HTTP（零本地进程；支持查库、Shadcn TSX 源码与获取下载链接）
claude mcp add --transport http motion3d https://mcp.motion3d.dev/mcp
```

### 2. Cursor / Cherry Studio（DeepSeek）/ Trae / Antigravity / Windsurf

打开软件 **设置 → MCP 服务器 → 添加 / 导入 JSON**（或编辑 `.cursor/mcp.json`），原样粘贴下面 **7 行** 即可：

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

### 3. 网页版 ChatGPT / 远程 HTTP 客户端

- **远程 MCP 地址**：`https://mcp.motion3d.dev/mcp`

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

### 4. OpenAI Codex（`~/.codex/config.toml`）

```toml
[mcp_servers.motion3d]
command = "npx"
args = ["-y", "motion3d-mcp"]
```

### 5. VS Code / GitHub Copilot（`.vscode/mcp.json`）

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

<details>
<summary>🔓 已购买 Motion3D Pro / 终身版，想解锁全库 417 套资产？（点此展开填 API Key）</summary>

1. 登录 [https://motion3d.dev/zh/](https://motion3d.dev/zh/) → 左下角头像 → **API Token（MCP / CLI）** → 生成 `m3d_...` 令牌。
2. 在上面的 `"motion3d"` 对象内补一行 `"env": { "MOTION3D_API_KEY": "m3d_你的真实令牌" }`，或在 Claude Code 运行：
   ```bash
   claude mcp add motion3d -e MOTION3D_API_KEY=m3d_你的真实令牌 -- npx -y motion3d-mcp
   ```
</details>

---

## 第二步：60 秒看到第一个效果（内置快捷引导 / 抄作业提示词）

- **内置 3 个新手斜杠菜单（装完直接点）：** 在 Claude Code / Cursor / Antigravity / Cherry Studio 对话框输入 `/` 即可看到：
  - `/motion3d:quickstart_demo` — 60 秒交互式初体验，从全库最出片的 3 套永久免费王牌（`stratum-echo`、`turbine-cutaway-exploded-view`、`voxel-terrain-galaxy-reel`）里 3 选 1 立刻出图/出效果。
  - `/motion3d:build_3d_hero` — 填一个产品名，1 分钟装好免费 3D 官网首屏并给出本地预览命令。
  - `/motion3d:make_launch_video` — 填产品名与比例（`16:9` / `9:16`），先出 6 格预览图再按需导出 1080p MP4。
- **终端防卡死一键自检：** 在终端直接运行 `npx -y motion3d-mcp --check`（或直接敲 `npx -y motion3d-mcp`），会立刻打印连通状态、最新目录数与接入指引，不再白屏卡死。

也可以直接复制下面的人话中文提示词发给 AI（把产品名换成你自己的）：

- **拉取免费 WebGPU + TSL Shadcn React 组件：**
  > 「帮我调用 motion3d 的 `get_shadcn_tsl_block` 列出所有 `filter: "tsl"` 的免费 MIT WebGPU + TSL 组件，选一个适合暗黑 AI 官网的首屏组件，给我 `npx shadcn@latest add @motion3d/...` 安装命令和完整 TSX 源码。」
- **打开免费浏览器 3D 工具（神经布料 / 3DGS 传送门 / 1MB GLB 压缩）：**
  > 「帮我用 motion3d 的 `list_motion3d_tools` 列出所有免登录浏览器 3D 工具，帮我挑出神经布料首屏、3DGS 气泡传送门和 AI 3D 压缩工具链接。」
- **做 3D 官网首屏：**
  > 「帮我用 motion3d 给我的产品【星穹算力】选一套免费可商用的暗黑 3D 官网首屏，安装到 `./hero`，把标题和文案改成中文并验证本地无报错。」
- **做 9:16 抖音 / 小红书短视频：**
  > 「帮我用 motion3d 给我的效率 App【光年笔记】做一条 9:16 暗黑荧光黄绿短视频，先出 `./out/qa.png` 六格预览图给我看，再导出 1080×1920 的 `./out/promo.mp4`。」

---

## 第三步：Motion3D v3.2 全生态一览 & 电脑前置环境

### 电脑前置环境
- **只做 3D 网页 / WebGPU+TSL & WebGL2 React 组件**：装好 **Node.js 18+** 即可（Shadcn 组件可直接运行 `npx shadcn@latest add @motion3d/<name>`）。
- **还要本地导出 1080p MP4 视频（免 Python）**：需要 **Chrome / Edge + Node.js 22+ + FFmpeg**（Mac 执行 `brew install ffmpeg`，Windows PowerShell 执行 `winget install Gyan.FFmpeg`）。
- 每个视频技能包内均自带 **`scripts/render_video.mjs`**（零 Python Chrome CDP 渲染器）和 `scripts/render_video.py`。本地默认导出**静音高清母版 MP4**，方便在抖音/小红书/剪映直接配热门音乐。

### Motion3D v3.2 免费 MIT vs 全库透明分布

| 生态板块 | 永久免费 MIT（免登录） | 全库总数 | 核心内容与能力 | 官网入口 |
|---|---:|---:|---|---|
| **3D 网页蓝图** (`websites` / `sections` / `components` / `scenes-shaders`) | **12 套免费** | **108** | 4 大 Web 支柱 · 15 子类 · 8 大行业 · **9 项 Taxonomy v2.1 能力**（新增 `webgpu-tsl`、`soft-body-cloth`、`gaussian-splatting`）· 支持 `renderer`（`webgpu-tsl` \| `webgl2`）筛选 | [3D 整站](https://motion3d.dev/zh/templates/) · [首屏与区块](https://motion3d.dev/zh/sections/) · [交互组件](https://motion3d.dev/zh/components/) · [场景与着色器](https://motion3d.dev/zh/scenes-shaders/) |
| **HTML-to-MP4 视频技能** (`video-skills`) | **41 套免费** | **309** | 商业营销组（发布片 / UI 演示 / 品牌片头 / 竖屏短视频）与内容镜头组（科普解说 / 动效艺术 / 镜头包）· `seek(t)` 确定性 1080p MP4 导出 | [视频技能](https://motion3d.dev/zh/skills/) |
| **官方 `@motion3d` Shadcn Registry 组件块** | **26 套全免费 MIT** | **26** | 含 **14 套免费 MIT WebGPU + TSL 影棚组件块** + 12 套原生 3D 网页组件块，支持 `get_shadcn_tsl_block` 直出 TSX 源码与 `npx shadcn@latest add @motion3d/<name>` | [registry.json](https://motion3d.dev/r/registry.json) |
| **免登录浏览器 3D 工具** (`list_motion3d_tools`) | **11 款全免费** | **11** | **WebGPU / AI 视频 / VFX（7 款）**：[AI 视频 3D 精准运镜生成器](https://motion3d.dev/zh/tools/3d-camera-previs/)、[浏览器 4K 电影录制器](https://motion3d.dev/zh/tools/4k-cinema-recorder/)、[神经布料与软体首屏实验室](https://motion3d.dev/zh/tools/neural-cloth-hero-lab/)、[3DGS 气泡传送门首屏构建器](https://motion3d.dev/zh/tools/3dgs-portal-hero-builder/)、WebGL 首屏生成器、3D 展台样机、VFX 序列帧生成器<br>**3D 电商套件（4 款）**：[AI 3D 转 1MB WebGPU 工作室与 GLB 压缩器](https://motion3d.dev/zh/tools/glb-viewer-and-compressor/)、3D 商品配置器、Shopify 3D 嵌入生成器、3D 电商 TCO 计算器 | [在线工具](https://motion3d.dev/zh/tools/) |
| **设计与 3D 工艺 Agent Skills** | **8 套全免费 MIT** | **8** | 可复用 AI 工程规范与 3D 工艺技能（含 `extract-design-md`、`threejs-60fps-craft`、`web-taste-100-audit`、`image-to-3d-hero` 及 4 套 v3.0 新技能） | [设计 Skills](https://motion3d.dev/zh/assets/agent-skills/) |

---

## 新手高频 4 问（FAQ）

1. **双击下载好的 `index.html` 是黑屏？**
   浏览器会拦截本地 `file://` 加载 Three.js 模块，请用本地服务器打开：`npx serve ./hero`（或 `python3 -m http.server 8080 -d ./hero`）。
2. **导出来的 MP4 没有声音？**
   正常现象！默认输出**纯画面静音母版**避免音乐版权冲突，方便在抖音/小红书/剪映直接叠热门音乐；需要定制音效可参考技能内 `SKILL.md` 附带的 SFX 节拍表。
3. **渲染视频提示缺少 FFmpeg 或 WebSocket？**
   在技能目录运行 `node scripts/render_video.mjs --check-env` 查看缺项；确认已安装 **Node.js 22+**、**Chrome/Edge** 与 **FFmpeg**（Mac `brew install ffmpeg` / Windows `winget install Gyan.FFmpeg`）。
4. **为什么某套模板提示需要 `MOTION3D_API_KEY`？**
   该模板属于 Pro 库。提问时说明“**只要免费 MIT 模板**”即可免 Key 使用全部 **53 套免费 MIT 网页与视频资产**、**26 套 `@motion3d` Shadcn/TSL 组件块**、**11 款浏览器 3D 工具**、**18 套 ComfyUI 镜头脚本**与 **8 套免费 MIT 设计 Skills**。

---

## 相关链接

- **完整英文技术文档（含 7 工具参数表与安全架构）**：[README.md](README.md)
- **离线技能包（`npx skills add`）**：[maomyu/motion3d-skills](https://github.com/maomyu/motion3d-skills)（[中文新手指南](https://github.com/maomyu/motion3d-skills/blob/main/README.zh-CN.md)）
- **开源协议**：[MIT](./LICENSE)
