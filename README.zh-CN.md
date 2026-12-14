<div align="center">

[English](README.md) · **简体中文**

# Motion3D 官方 MCP Server（`motion3d-mcp` v2.3.1）

**面向自由拆件、跨框架集成与零门槛上手的官方 MCP（12 大工具 · 本地 Stdio + 远程 HTTP `https://mcp.motion3d.dev/mcp`）—— 让 Claude Code、Cursor、Codex、Windsurf、Antigravity 和 ChatGPT 免登录、零 API Key 直接按文件拆读 Three.js / WebGPU / TSL 源码、生成 Next.js / Vite React / Vue 3 / HTML 防坑集成方案、先发 32 套无水印全屏实机预览链接（`?clean=1`）给用户验货、拉取 26 套免费 MIT `@motion3d` Shadcn/TSL 区块、制作 309 套确定性 1080p/4K MP4 视频，并做 10 秒轻量自检。**

[![Remote MCP](https://img.shields.io/badge/Remote_MCP-mcp.motion3d.dev-0ea5e9)](https://mcp.motion3d.dev/)
[![npm version](https://img.shields.io/npm/v/motion3d-mcp?color=7c5cff&label=npm)](https://www.npmjs.com/package/motion3d-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](./LICENSE)
[![Free MIT Ecosystem](https://img.shields.io/badge/Free_MIT-53_套资产%2B26_Shadcn%2B11_工具-f59e0b)](https://motion3d.dev/zh/free/)

[中文官网](https://motion3d.dev/zh/) · [免费 MIT 画廊](https://motion3d.dev/zh/free/) · [108 套 3D 蓝图](https://motion3d.dev/zh/templates/) · [309 套视频技能](https://motion3d.dev/zh/skills/) · [26 套 `@motion3d` Shadcn 组件](https://motion3d.dev/r/registry.json) · [11 款免费在线 3D 工具](https://motion3d.dev/zh/tools/) · [8 套免费设计 Skills](https://motion3d.dev/zh/assets/agent-skills/) · [MCP 文档](https://motion3d.dev/zh/mcp/)

</div>

---

## 浏览器登录与权益查询

运行 `npx motion3d-mcp login`，即可在官网授权。无浏览器的终端使用 `--device`，手动打开链接使用 `--no-open`，脚本可用 `--json`。登录、切换账号或退出后，正在运行的 Stdio 在下一次调用读取凭据。`status` 检查在线权益，`logout --json` 清除本地凭据并按服务端回执报告：授权族已撤销为 `revocation_status: "revoked"`；服务端没有该凭据的活动授权族为 `"not_found"`（`refresh_revoked: false`）；未收到回执时为 `"unknown"`，退出码为 1。已有个人令牌可继续使用 `activate`。

Stdio 的代码校验、组合方案、相机预演和 Shadcn 组件读取在登录前后均可离线运行。所需的公开目录和 MIT 组件随包提供，搜索与账户工具仍查询在线服务。

每端提供 12 个工具。`get_account_entitlements` 显示当前权益、每月试读余额和重置日。搜索支持 `sort="newest"` 和 UTC 时间 `since`，上新资源为 `motion3d://releases/whats-new`。商业预览列出可公开的模块、替换槽和色板。3D 作品单买价为 $7.20 / ¥49.90，付费视频技能通过会员解锁。免费账号每月可试读一次符合条件的教学片段。


## `motion3d-mcp` v2.3.1 核心升级（12 大工具 · OAuth 2.1 + 自由拆件 + 跨框架 + 轻量自检）

- **OAuth 2.1 一键登录与权益查询（`npx motion3d-mcp login` + `get_account_entitlements`）**：浏览器一键授权（无浏览器主机加 `--device`），自动识别已购单品（¥49.90 / $7.20）、Pro/终身权益、免费账号每月 1 次 Pro 试读余额，并支持 `motion3d://releases/whats-new` 订阅上新动态。
- **按需直读源码（`list_asset_files` + `read_asset_file`）**：像拆乐高一样只读你要的单个 3D 场景、GLSL/TSL 着色器、React 区块或 `SKILL.md`，不必整包下载 ZIP；免费资产免 Key 直读，Pro 资产严格鉴权 0 字节泄露。
- **跨框架防坑组合（`compose_motion3d_plan`）**：传入 1–6 个资产 + 目标框架（`nextjs-app-router` / `vite-react` / `vue3` / `vanilla-html`），自动给出 `three@0.187.0` 依赖、安全可替换业务槽位、`'use client'` / `ssr: false` / StrictMode 防坑模板、100% WebGL/WebGPU `dispose()` 清理清单、WebGPU→WebGL2 降级与可选纯 MIT `animejs@^5.0.1`（`animejs/adapters/three`）确定性时钟配方。
- **10 秒轻量自检（`get_verify_checklist` + `npx motion3d-mcp verify <dir>`）**：毫秒级静态扫描漏 `'use client'`、SSR 报错、漏 `dispose()`、移动端未限 DPR、外部 CDN 残留、Compute Shader 缺 WebGL2 降级与非 MIT 包误引，并支持可选无头画布防白屏 / 视频 `seek(t)` 确定性抽检。
- **一行零门槛接入与 OAuth 2.1 / 令牌激活**：
  - `npx motion3d-mcp setup <claude-code|cursor|codex|windsurf|antigravity|cline>`（支持 `--dry-run`，自动备份原配置安全合并）
  - `npx motion3d-mcp login`（OAuth 2.1 浏览器授权，支持 `--device`）或旧版 `npx motion3d-mcp activate <m3d_token>`（安全写入 `~/.motion3d/config.json` `0600` 权限，支持 `status` / `logout`，绝不明文打印完整 Token）
  - 官网 `/studio/?mode=ai` 提供两步复制式「AI 接入」面板，30 秒选好框架、填完产品名直接拷走大白话指令。

---

## 第一步：按你手头的工具选 1 种接法（免登录 · 零 API Key）

| 你正在用的工具 | 推荐接法 | 能不能自动把源码解压到你电脑？ |
|---|---|---|
| **Claude Code / Cursor / Cherry Studio（DeepSeek）/ Trae / Antigravity / Codex / VS Code / Cline** | **本地 Stdio MCP**（`npx -y motion3d-mcp`） | **能** — 直接下载解压进项目文件夹 |
| **网页版 ChatGPT（或不想装 Node）** | **远程 HTTP MCP**（`https://mcp.motion3d.dev/mcp`） | **支持查库、直出 Shadcn TSX 源码、列 12 个 MCP 工具、获取 18 套 ComfyUI 脚本与返回下载链接**（不自动写盘） |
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
<summary>🔓 已拥有 Motion3D 免费 / Pro / 终身账号，想一键登录或解锁全库 417 套资产？（点此展开 OAuth 2.1 登录与 API Key）</summary>

1. **推荐：OAuth 2.1 一键浏览器登录**（解锁已购 ¥49.90 / $7.20 单品、Pro/终身全库，符合条件的免费账号每月还可免费试读 1 次 Pro 教学片段）：
   ```bash
   npx motion3d-mcp login
   # 无浏览器服务器 / SSH 环境：
   npx motion3d-mcp login --device
   ```
2. **兼容个人 API Token（`m3d_...`）**：登录 [https://motion3d.dev/zh/](https://motion3d.dev/zh/) → 左下角头像 → **API Token（MCP / CLI）** → 生成 `m3d_...` 令牌，执行激活（自动安全写入 `0600` 权限 `~/.motion3d/config.json`，支持 `status` / `logout`）：
   ```bash
   npx motion3d-mcp activate m3d_你的真实令牌
   ```
3. 或在上面的 `"motion3d"` 对象内补一行 `"env": { "MOTION3D_API_KEY": "m3d_你的真实令牌" }`，远程 HTTP 传入 `Authorization: Bearer m3d_你的真实令牌`，或在 Claude Code 运行：
   ```bash
   claude mcp add motion3d -e MOTION3D_API_KEY=m3d_你的真实令牌 -- npx -y motion3d-mcp
   ```
</details>

---

## 第二步：60 秒看到第一个效果（内置快捷引导 / 抄作业提示词）

- **内置 5 个双端同步斜杠菜单（Local Stdio 与 Remote HTTP 共享）：** 在 Claude Code / Cursor / Antigravity / Cherry Studio 对话框输入 `/` 即可看到：
  - `/motion3d:quickstart_demo` — 60 秒交互式初体验，从全库最出片的 3 套免费 MIT 方向（`stratum-echo` 3D 首屏、`tsl-liquid-glass-card` / `dither-tide` WebGPU/TSL 模块，或 `code-diff-devtool-launch` / `vertical-velocity-sting` 1080p 发布片）里 3 选 1 立刻出效果。
  - `/motion3d:build_3d_hero` — 填一个产品名与框架，按需拆取免费 3D 首屏并跑 10 秒自检。
  - `/motion3d:make_launch_video` — 填产品名与比例（`16:9` / `9:16`），先出 6 格预览图再按需导出 1080p MP4。
  - `/motion3d:find_3d_website_blueprint` & `/motion3d:find_launch_video_skill` — 按行业与风格匹配 3D 官网蓝图或按产品类型挑选发布视频技能。*（Remote HTTP 另提供 2 个只读 MCP Resources：`motion3d://catalog/summary` 与 `motion3d://catalog/free`。）*
- **一行 CLI 自动配置 & 10 秒自检：**
  - `npx motion3d-mcp setup <claude-code|cursor|codex|windsurf|antigravity|cline>`（支持 `--dry-run` / `--remote` / `--project`，自动备份原配置安全合并）
  - `npx motion3d-mcp login`（OAuth 2.1 浏览器登录，无头主机加 `--device`）或 `npx motion3d-mcp activate <m3d_token>`（安全写入 `~/.motion3d/config.json` `0600` 权限，支持 `status` / `logout`）
  - `npx motion3d-mcp verify ./src --framework nextjs-app-router --json`（毫秒级静态检查 + 可选无头防白屏/视频确定性核验）
  - 可视化两步接入面板：[motion3d.dev/zh/studio/?mode=ai](https://motion3d.dev/zh/studio/?mode=ai)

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

## 第三步：Motion3D v3.3 全生态一览 & 电脑前置环境

### 电脑前置环境
- **只做 3D 网页 / WebGPU+TSL & WebGL2 React 组件**：装好 **Node.js 18+** 即可（Shadcn 组件可直接运行 `npx shadcn@latest add @motion3d/<name>`）。
- **还要本地导出 1080p MP4 视频（免 Python）**：需要 **Chrome / Edge + Node.js 22+ + FFmpeg**（Mac 执行 `brew install ffmpeg`，Windows PowerShell 执行 `winget install Gyan.FFmpeg`）。
- 每个视频技能包内均自带 **`scripts/render_video.mjs`**（零 Python Chrome CDP 渲染器）和 `scripts/render_video.py`。本地默认导出**静音高清母版 MP4**，方便在抖音/小红书/剪映直接配热门音乐。

### Motion3D v3.3 免费 MIT vs 全库透明分布

| 生态板块 | 永久免费 MIT（免登录） | 全库总数 | 核心内容与能力 | 官网入口 |
|---|---:|---:|---|---|
| **3D 网页蓝图** (`websites` / `sections` / `components` / `scenes-shaders`) | **12 套免费** | **108** | 4 大 Web 支柱 · 15 子类 · 8 大行业 · **9 项 Taxonomy v2.1 能力**（新增 `webgpu-tsl`、`soft-body-cloth`、`gaussian-splatting`）· 支持 `renderer`（`webgpu-tsl` \| `webgl2`）筛选 | [3D 整站](https://motion3d.dev/zh/templates/) · [首屏与区块](https://motion3d.dev/zh/sections/) · [交互组件](https://motion3d.dev/zh/components/) · [场景与着色器](https://motion3d.dev/zh/scenes-shaders/) |
| **HTML-to-MP4 视频技能** (`video-skills`) | **41 套免费** | **309** | 商业营销组（发布片 / UI 演示 / 品牌片头 / 竖屏短视频）与内容镜头组（科普解说 / 动效艺术 / 镜头包）· `seek(t)` 确定性 1080p MP4 导出 | [视频技能](https://motion3d.dev/zh/skills/) |
| **官方 `@motion3d` Shadcn Registry 组件块** | **26 套全免费 MIT** | **26** | 含 **14 套免费 MIT WebGPU + TSL 影棚组件块** + 12 套原生 3D 网页组件块，支持 `get_shadcn_tsl_block` 直出 TSX 源码与 `npx shadcn@latest add @motion3d/<name>` | [registry.json](https://motion3d.dev/r/registry.json) |
| **统一工作台 `/zh/studio/` 与免登录浏览器 3D 工具** (`list_motion3d_tools`) | **11 款 + `/zh/studio/` 全免费** | **11** | 统一 **[/zh/studio/](https://motion3d.dev/zh/studio/)** 工作台（3D 官网改站、AI 视频运镜预演、3D 模型压 1MB 与两步 AI 接入 **[/zh/studio/?mode=ai](https://motion3d.dev/zh/studio/?mode=ai)**）+ **WebGPU / AI 视频 / VFX（7 款）**：[AI 视频 3D 精准运镜生成器](https://motion3d.dev/zh/tools/3d-camera-previs/)、[浏览器 4K 电影录制器（默认 H.264 MP4）](https://motion3d.dev/zh/tools/4k-cinema-recorder/)、[神经布料与软体首屏实验室](https://motion3d.dev/zh/tools/neural-cloth-hero-lab/)、[3DGS 气泡传送门首屏构建器](https://motion3d.dev/zh/tools/3dgs-portal-hero-builder/)、WebGL 首屏生成器、3D 展台样机、VFX 序列帧生成器<br>**3D 电商套件（4 款）**：[AI 3D 转 1MB WebGPU 工作室与 GLB 压缩器](https://motion3d.dev/zh/tools/glb-viewer-and-compressor/)、3D 商品配置器、Shopify 3D 嵌入生成器、3D 电商 TCO 计算器 | [统一工作台](https://motion3d.dev/zh/studio/) · [在线工具](https://motion3d.dev/zh/tools/) |
| **设计与 3D 工艺 Agent Skills** | **8 套全免费 MIT** | **8** | 全部 8 套 MIT 工艺与流水线技能：`threejs-60fps-craft` v3.1 · `threejs-dual-cinema` v3.2（一码三端 `--pass`） · `webgpu-tsl-blocks` v3.1 · `ai-glb-to-webgpu` v3.1（含 `.bake`） · `neural-cloth-physics` v3.0 · `extract-design-md` · `web-taste-100-audit` · `image-to-3d-hero` | [设计 Skills](https://motion3d.dev/zh/assets/agent-skills/) |

---

## 新手高频 4 问（FAQ）

1. **双击下载好的 `index.html` 是黑屏？**
   浏览器会拦截本地 `file://` 加载 Three.js 模块，请用本地服务器打开：`npx serve ./hero`（或 `python3 -m http.server 8080 -d ./hero`）。
2. **导出来的 MP4 没有声音？**
   正常现象！默认输出**纯画面静音母版**避免音乐版权冲突，方便在抖音/小红书/剪映直接叠热门音乐；需要定制音效可参考技能内 `SKILL.md` 附带的 SFX 节拍表。
3. **渲染视频提示缺少 FFmpeg 或 WebSocket？**
   在技能目录运行 `node scripts/render_video.mjs --check-env` 查看缺项；确认已安装 **Node.js 22+**、**Chrome/Edge** 与 **FFmpeg**（Mac `brew install ffmpeg` / Windows `winget install Gyan.FFmpeg`）。
4. **为什么某套模板提示需要登录或 `MOTION3D_API_KEY`？**
   该模板属于 Pro 库。执行 `npx motion3d-mcp login`（OAuth 2.1，无浏览器终端加 `--device`）即可解锁已购单品（¥49.90 / $7.20）、Pro/终身权益或免费账号每月 1 次 Pro 试读；或者提问时说明“**只要免费 MIT 模板**”即可免 Key 使用全部 **53 套免费 MIT 网页与视频资产**、**26 套 `@motion3d` Shadcn/TSL 组件块**、**11 款浏览器 3D 工具**、**18 套 ComfyUI 镜头脚本**与 **8 套免费 MIT 设计 Skills**。

---

## 相关链接

- **完整英文技术文档（含 12 大工具参数表与安全架构）**：[README.md](README.md)
- **离线技能包（`npx skills add`）**：[maomyu/motion3d-skills](https://github.com/maomyu/motion3d-skills)（[中文新手指南](https://github.com/maomyu/motion3d-skills/blob/main/README.zh-CN.md)）
- **开源协议**：[MIT](./LICENSE)
