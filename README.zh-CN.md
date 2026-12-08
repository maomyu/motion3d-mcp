<div align="center">

[English](README.md) · **简体中文**

# Motion3D 官方 MCP Server（`motion3d-mcp`）

**让 Claude Code、Cursor、ChatGPT、Codex、Antigravity 和 DeepSeek（Cherry Studio / Chatbox）直接听懂你的中文需求，免登录一键检索全部 395 套资产、免费安装 49 套 MIT 可商用 3D 网页源码与 1080p 产品视频技能 + 4 套免费 MIT 设计 Skills。**

[![Remote MCP](https://img.shields.io/badge/Remote_MCP-mcp.motion3d.dev-0ea5e9)](https://mcp.motion3d.dev/)
[![npm version](https://img.shields.io/npm/v/motion3d-mcp?color=7c5cff&label=npm)](https://www.npmjs.com/package/motion3d-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](./LICENSE)
[![Free MIT Assets](https://img.shields.io/badge/Free_MIT-49_套免_Key_商用-f59e0b)](https://motion3d.dev/zh/free/)
[![maomyu/motion3d-mcp MCP server](https://glama.ai/mcp/servers/maomyu/motion3d-mcp/badges/score.svg)](https://glama.ai/mcp/servers/maomyu/motion3d-mcp)

[中文官网](https://motion3d.dev/zh/) · [49 套免费画廊](https://motion3d.dev/zh/free/) · [3D 电商方案库](https://motion3d.dev/zh/ecommerce/) · [2026 性能基准](https://motion3d.dev/zh/benchmarks/3d-ecommerce-performance-2026/) · [304 套视频技能](https://motion3d.dev/zh/skills/) · [4 套免费设计 Skills](https://motion3d.dev/zh/assets/agent-skills/) · [7 款免费在线 3D 工具](https://motion3d.dev/zh/tools/) · [MCP 文档](https://motion3d.dev/zh/mcp/)

</div>

---

## 第一步：按你手头的工具选 1 种接法（免登录 · 零 API Key）

| 你正在用的工具 | 推荐接法 | 能不能自动把源码解压到你电脑？ |
|---|---|---|
| **Claude Code / Cursor / Cherry Studio（DeepSeek）/ Trae / Antigravity / Codex / VS Code / Cline** | **本地 Stdio MCP**（`npx -y motion3d-mcp`） | **能** — 直接下载解压进项目文件夹 |
| **网页版 ChatGPT（或不想装 Node）** | **远程 HTTP MCP**（`https://mcp.motion3d.dev/mcp`，含远程专用工具 `get_motion3d_install_package` 返回签名直链与 `npx shadcn` / `npx skills` 安装命令） | **仅检索与返回安装包元数据/直链**（不能自动写盘） |
| **DeepSeek Harness (`dsh`) 或无 MCP 工具** | 安装 [motion3d-skills](https://github.com/maomyu/motion3d-skills/blob/main/README.zh-CN.md)（`npx skills add maomyu/motion3d-skills`） | **能** — 自带免 MCP 命令行工具 |

> **下方所有配置都默认零 Key 可用**，直接原样复制粘贴即可浏览全部 395 套资产并免费安装 49 套 MIT 商用模板与 4 套免费 MIT 设计 Skills。

### 1. Claude Code（一行命令）

```bash
# 推荐：本地 Stdio（可自动解压源码到你的项目文件夹）
claude mcp add motion3d -- npx -y motion3d-mcp

# 或远程 HTTP（零本地进程；支持查库与获取下载链接）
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
<summary>🔓 已购买 Motion3D Pro / 终身版，想解锁全库 395 套资产？（点此展开填 API Key）</summary>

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

- **做 3D 官网首屏：**
  > 「帮我用 motion3d 给我的产品【星穹算力】选一套免费可商用的暗黑 3D 官网首屏，安装到 `./hero`，把标题和文案改成中文并验证本地无报错。」
- **做 9:16 抖音 / 小红书短视频：**
  > 「帮我用 motion3d 给我的效率 App【光年笔记】做一条 9:16 暗黑荧光黄绿短视频，先出 `./out/qa.png` 六格预览图给我看，再导出 1080×1920 的 `./out/promo.mp4`。」
- **给 Next.js / React 加流体背景：**
  > 「帮我用 motion3d 装一套免费可导入 React 的 WebGL2 流体着色器（`dither-tide`），直接写进我的 Next.js 首页。」
- **找 16:9 硬件剖面 / 科普视频：**
  > 「帮我用 motion3d 找一套免费的 16:9 3D 硬件剖面或科普视频技能，装到 `./aerocore-skill`，按我们的产品【AeroCore X1】定制并渲染 6 格预览图。」

---

## 第三步：免费 vs 全库一览 & 环境清单

### 电脑前置环境
- **只做 3D 网页 / React 背景**：装好 **Node.js 18+** 即可。
- **还要本地导出 1080p MP4 视频（免 Python）**：需要 **Chrome / Edge + Node.js 22+ + FFmpeg**（Mac 执行 `brew install ffmpeg`，Windows PowerShell 执行 `winget install Gyan.FFmpeg`）。
- 每个视频技能包内均自带 **`scripts/render_video.mjs`**（零 Python Chrome CDP 渲染器）和 `scripts/render_video.py`。本地默认导出**静音高清母版 MP4**，方便在抖音/小红书/剪映直接配热门音乐。

### 免费 MIT vs 全库 395 套透明分布

| 分类 | 永久免费 MIT（免登录） | 全库总数 | 说明 | 官网入口 |
|---|---:|---:|---|---|
| **3D 整站** (`websites`) | **0** *(全 Pro)* | **27** | 品牌整站 7 / 3D 电商 11 / 作品集 3 / 滚屏大片 6（含 3D 路演与手机遥控器） | [3D 整站](https://motion3d.dev/zh/templates/) |
| **首屏与区块** (`sections`) | **1 套免费** | **29** | 首屏 16（含免费 `stratum-echo` 及 62K 粒子手掌 / 钴蓝半调飞鸟）/ 滚屏 4 / 产品展台 7 / 页脚 2 | [首屏与区块](https://motion3d.dev/zh/sections/) |
| **交互组件** (`components`) | **3 套免费** | **15** | 3D 控件 4 / 微交互 3 / 导航 2 / 数据看板 6 | [交互组件](https://motion3d.dev/zh/components/) |
| **着色器与背景** (`scenes-shaders`) | **5 套免费** | **20** | 3D 场景 7 / WebGL 着色器 8 / 循环背景 5（含免费 React 原生组件 `dither-tide`） | [场景与着色器](https://motion3d.dev/zh/scenes-shaders/) |
| **视频技能** (`video-skills`) | **40 套免费** *(13.16%)* | **304** | **商业营销 203**（发布片 61 / UI 演示 61 / 品牌片头 38 / 竖屏短视频 43）<br>**内容与镜头 101**（科普解说 46 / 动效艺术 37 / 镜头包 18） | [视频技能](https://motion3d.dev/zh/skills/) |
| **在线工具 & MIT 设计 Skills** (`assets-tools`) | **7 款工具 + 4 套设计 Skills 全免费** | **11** | GLB 质检压缩 / 3D 商品定制器 / Shopify & Next.js 嵌入 / 3 年 TCO 计算器 + WebGL 首屏 / 3D 展台 / VFX 序列帧 + 4 套 MIT 设计 Skills | [在线工具](https://motion3d.dev/zh/tools/) · [设计 Skills](https://motion3d.dev/zh/assets/agent-skills/) |

---

## 新手高频 4 问（FAQ）

1. **双击下载好的 `index.html` 是黑屏？**
   浏览器会拦截本地 `file://` 加载 Three.js 模块，请用本地服务器打开：`npx serve ./hero`（或 `python3 -m http.server 8080 -d ./hero`）。
2. **导出来的 MP4 没有声音？**
   正常现象！默认输出**纯画面静音母版**避免音乐版权冲突，方便在抖音/小红书/剪映直接叠热门音乐；需要定制音效可参考技能内 `SKILL.md` 附带的 SFX 节拍表。
3. **渲染视频提示缺少 FFmpeg 或 WebSocket？**
   在技能目录运行 `node scripts/render_video.mjs --check-env` 查看缺项；确认已安装 **Node.js 22+**、**Chrome/Edge** 与 **FFmpeg**（Mac `brew install ffmpeg` / Windows `winget install Gyan.FFmpeg`）。
4. **为什么某套模板提示需要 `MOTION3D_API_KEY`？**
   该模板属于 Pro 库（全部 27 套多区块 3D 整站均为 Pro）。提问时说明“**只要免费 MIT 模板**”即可免 Key 使用全部 49 套免费资产、4 套免费 MIT 设计 Skills 与 7 款在线工具。

---

## 相关链接

- **完整英文技术文档（含本地 4 工具 + 远程 HTTP `get_motion3d_install_package` 参数表与安全架构）**：[README.md](README.md)
- **离线技能包（`npx skills add`）**：[maomyu/motion3d-skills](https://github.com/maomyu/motion3d-skills)（[中文新手指南](https://github.com/maomyu/motion3d-skills/blob/main/README.zh-CN.md)）
- **开源协议**：[MIT](./LICENSE)
