<p align="center">
  <img src=".github/assets/navimark-hero.png" alt="NaviMark（星标导航）：面向个人、开发者与 Homelab 玩家的自托管智能书签导航工作台" width="100%">
</p>

<h1 align="center">NaviMark（星标导航）</h1>

<p align="center">
  <strong>收藏灵感，也收藏可能——你的互联网，有自己的秩序。</strong><br>
  <span>公开/私有双态隔离 · 内外网双链路切换 · 12 套主题 · BYOK AI 智能整理 · 一键在线升级</span><br>
  <span>Web + PWA + Chrome / Edge / Firefox 扩展 · Self-hosted</span>
</p>

<p align="center">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white">
  <img alt="Hono 4.7" src="https://img.shields.io/badge/Hono-4.7-E36002?logo=hono&logoColor=white">
  <img alt="SQLite WAL + FTS5" src="https://img.shields.io/badge/SQLite-WAL_%2B_FTS5-003B57?logo=sqlite&logoColor=white">
  <img alt="TypeScript 5.8" src="https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white">
  <a href="https://github.com/leon-521/NaviMark/pkgs/container/navimark"><img alt="Docker GHCR" src="https://img.shields.io/badge/Docker-GHCR_Multi--Arch-2496ED?logo=docker&logoColor=white"></a>
  <a href="https://github.com/leon-521/NaviMark/releases"><img alt="Releases" src="https://img.shields.io/github/v/release/leon-521/NaviMark?color=0969DA"></a>
  <a href="./LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-2EA44F"></a>
</p>

<p align="center">
  <a href="#-快速开始">快速开始</a> ·
  <a href="#-最简使用闭环">使用闭环</a> ·
  <a href="#-核心功能">核心功能</a> ·
  <a href="#-产品截图">产品截图</a> ·
  <a href="#-技术架构">技术架构</a> ·
  <a href="#-开发与检查">开发与检查</a>
</p>

> **NaviMark 解决什么问题？** 浏览器自带书签越存越乱、跨设备难同步，普通导航页又无法兼顾内网 NAS 服务与私密收藏。NaviMark 将「高密度启动台」「Homelab 双链路监控」「BYOK AI 治理后台」与「浏览器新标签页扩展」融为一体，单容器即可自托管运行——无论是：
> - 打造一套公开展示、私密自留的双态个人导航主页
> - 在公司外网与家中局域网之间无感切换 Homelab / NAS 服务地址
> - 用 AI 自动清洗杂乱标题、整理分类体系、语义检索历史收藏
> - 从 Chrome、Raindrop、Sun-Panel、Pintree 一键迁移全部书签并长期维护

### 🧭 最简使用闭环

1. **一键部署、秒级初始化**：单容器启动即可访问 `/setup` 初始化向导，内置 SQLite（WAL + FTS5），零外部数据库依赖，所有书签、本地图标缓存、壁纸与快照均落盘在单一 `data/` 目录。
2. **随时随地收集入库**：通过 Web 首页快捷添加、Chrome / Edge / Firefox 扩展弹窗（支持右键收藏、划词摘录、多标签页 AI 收纳）或手机 PWA 系统分享目标，自动抓取元信息并本地化缓存 Favicon。
3. **高效直达与智能治理**：`⌘K / Ctrl+K` 支持中文拼音首字母检索、分组筛选（`@分组`）、聚合搜索与收藏库 AI 语义问答（RAG）；后台提供 3 态查重合并、死链/301 扫描、陈旧书签清理与 30 天回收站。
4. **安心运维、持续演进**：内置 HTTP/TCP 健康拨测与 6 通道异常告警（飞书 / 钉钉 / 企业微信 / Telegram / Bark / Webhook）；自动定时 SQLite 热备份与一键快照还原；接入 Watchtower 后可在后台一键自动备份并在线升级容器。

> [!NOTE]
> 核心导航、双链路切换、多格式导入、本地图标缓存与定时备份**完全开箱即用，不依赖任何 AI API Key**。AI 引擎（兼容 OpenAI / DeepSeek / OpenRouter / 本地 Ollama）、浏览器扩展、多通道通知与后台一键升级均为按需可选配置。

---

## 🚀 快速开始

### Docker Compose（推荐）

安装 [Docker](https://www.docker.com/) 后，直接拉取官方多架构镜像（`linux/amd64` / `linux/arm64`）启动：

```bash
git clone https://github.com/leon-521/NaviMark.git
cd NaviMark
cp .env.example .env
docker compose -f docker/docker-compose.yml up -d
```

启动后访问 **http://127.0.0.1:3000**，按页面引导完成 `/setup` 管理员初始化即可使用。

| 地址 | 用途 |
| :--- | :--- |
| `http://127.0.0.1:3000` | 前台导航工作台 |
| `http://127.0.0.1:3000/admin` | 后台管理与数据治理控制台 |
| `http://127.0.0.1:3000/api/healthz` | 服务健康检查接口 |

> 生产环境若部署在 Nginx / OpenResty / Caddy / Traefik 等反向代理后，建议在 `.env` 中设置 `TRUST_PROXY=true` 与 32 位以上随机 `APP_SECRET`（留空时服务端也会自动在 `/data/.app_secret` 生成并持久化）。如需无人值守静默部署，可配置 `INIT_ADMIN_USER`、`INIT_ADMIN_PASS` 与 `INIT_SITE_NAME`。

如需在管理后台启用 **「一键在线升级」**（点击后自动备份 SQLite 并拉取最新镜像重建容器），在 `.env` 中追加内网令牌并附带 `--profile auto-upgrade` 启动：

```bash
# 在 .env 中追加（令牌请替换为强随机字符串）：
# UPGRADE_WEBHOOK_URL=http://watchtower:8080/v1/update
# UPGRADE_WEBHOOK_TOKEN=replace-with-strong-random-token
docker compose -f docker/docker-compose.yml --profile auto-upgrade up -d
```

### 源码开发

需要 Node.js `>= 22.0.0` 与 `pnpm >= 9.0.0`（推荐 `pnpm 10.6.5`）：

```bash
git clone https://github.com/leon-521/NaviMark.git
cd NaviMark
cp .env.example .env
pnpm install
pnpm dev              # 同时启动后端 (3000) 与前端 (5173)
```

开发态前台默认地址为 `http://localhost:5173`，后端 API 为 `http://localhost:3000`（Vite 已自动代理 `/api` 与 `/assets`）。

### 浏览器扩展（Chrome / Edge / Firefox）

- **直接下载（推荐）**：前往 [GitHub Releases](https://github.com/leon-521/NaviMark/releases) 下载对应浏览器的 `.zip` 扩展包，解压后在 `chrome://extensions`（或 `edge://extensions`）开启「开发者模式」→「加载已解压的扩展程序」。
- **本地构建**：执行 `pnpm --filter @navimark/extension zip`（Firefox 使用 `zip:firefox`），产物输出在 `apps/extension/.output/`。
- 安装后在扩展 **选项页（Options）** 填写你的 NaviMark 服务地址并登录即可同步书签、分类排序与当前主题。

---

## ⚡ 核心功能

| 功能 | 能做什么 |
| :--- | :--- |
| 🛡 **物理级双态隔离** | 支持「公开 / 私有双态」「纯公开」「纯私有」三种访问模式；公开接口强制剥离内网地址、私人备注与拨测配置，支持加密专题分享链接（`/s/:token` + Argon2id 密码 + 过期时间）。 |
| 🌐 **Homelab 双链路 & 拨测** | 同一书签同时维护外网（WAN）与内网（LAN）地址，支持自动探测或一键切换链路；内置 HTTP HEAD / TCP 端口定时健康拨测与主机遥测状态条。 |
| 🎨 **12 套主题 & 品牌定制** | 内置 6 套浅色 + 6 套深色主题及跟随系统，Web、后台与浏览器扩展全端统一；支持自定义站点名称、Logo/Favicon 上传、Bing 每日壁纸/本地壁纸、社交链接与页脚。 |
| 🔎 **⌘K 全局命令面板** | 支持中文拼音与首字母毫秒级检索、`@分组` 快捷过滤、自定义聚合搜索引擎（快捷前缀）、新标签/当前页快捷键（`↵` / `⌘↵`），以及收藏库 AI 语义问答（RAG）。 |
| 🤖 **BYOK AI 智能引擎** | 兼容所有 OpenAI 协议接口（OpenAI / DeepSeek / OpenRouter / Ollama），密钥 `AES-256-GCM` 加密落盘；提供元数据清洗、自动归类、分类架构诊断、RAG 问答、死链诊断、多标签页收纳与待办拆解。 |
| 📊 **右侧概览栏与小组件** | 首页集成对称时间与实时天气卡片、今日待办清单、书签统计、最近收藏与可折叠热门标签；支持卡片 / 紧凑列表 / 大图标视图与分组渐进懒加载。 |
| 🧹 **数据治理 & 多格式迁移** | 支持 3 态精确/同域查重合并、死链与 301 重定向批量扫描修复、陈旧书签清理与 30 天回收站；支持浏览器 HTML、Raindrop CSV、Sun-Panel JSON、Pintree JSON 与全量 JSON 导入导出。 |
| 🔔 **6 通道运维告警** | 支持飞书、钉钉、企业微信、Telegram、Bark 与通用 Webhook，自动推送服务宕机恢复、死链巡检摘要、新版本发布与定时备份结果。 |
| 💾 **热备份恢复 & 一键升级** | 内置 SQLite 定时热备份与可配置保留份数，支持后台原子级快照一键还原；接入 Watchtower 后支持后台一键“自动备份 → 拉取镜像 → 无缝重启”。 |
| 🧩 **MV3 扩展 & PWA 分享** | 浏览器扩展复刻新标签页启动台，支持右键快速收藏、划词转笔记、弹窗 AI 补全与多标签页批量收纳；Web 支持 PWA 安装与移动端系统分享直达（`/share-target`）。 |

---

## 🖼 产品截图

<table>
  <tr>
    <th width="50%">深色主题工作台（12 套内置主题）</th>
    <th width="50%">⌘K 全局命令面板与分组直达</th>
  </tr>
  <tr>
    <td><img src=".github/assets/product-home-dark.png" alt="NaviMark 深色主题工作台"></td>
    <td><img src=".github/assets/product-command-palette.png" alt="NaviMark 全局命令面板"></td>
  </tr>
  <tr>
    <th width="50%">管理后台控制台概览与一键升级</th>
    <th width="50%">书签管理表、双链路标识与拖拽排序</th>
  </tr>
  <tr>
    <td><img src=".github/assets/product-admin-overview.png" alt="NaviMark 管理后台控制台概览"></td>
    <td><img src=".github/assets/product-admin-bookmarks.png" alt="NaviMark 书签管理表与排序"></td>
  </tr>
  <tr>
    <th width="50%">外观美学、壁纸与桌面小组件配置</th>
    <th width="50%">移动端响应式首页适配</th>
  </tr>
  <tr>
    <td><img src=".github/assets/product-admin-appearance.png" alt="NaviMark 外观与壁纸配置"></td>
    <td align="center"><img src=".github/assets/product-mobile-home.png" alt="NaviMark 移动端响应式首页" width="220"></td>
  </tr>
</table>

### 可选配置：AI 引擎、一键升级与异常告警

- **BYOK AI 引擎**：进入 **后台 → AI 引擎 (BYOK)**，填入任意 OpenAI 兼容 `Base URL`、`API Key` 与模型名（支持本地 Ollama），测试连通后即可在新增书签、扩展弹窗、命令面板与数据治理中使用全部 AI 能力。
- **管理后台一键升级**：通过 `docker-compose.yml` 中的 `watchtower` sidecar（仅内网通信、不暴露公网端口、仅接管带 `watchtower.enable=true` 标签的容器）实现后台一键触发，升级前会自动生成一份 SQLite 快照防回滚风险，并支持长达 10 分钟的慢速镜像拉取后台等待。
- **异常告警通知**：进入 **后台 → 安全与告警**，按需勾选飞书、钉钉、企业微信、Telegram、Bark 或自定义 Webhook，保存前可一键发送测试消息校验通道可用性。

---

## 🏗 技术架构

```text
Web 工作台 & 管理后台 (React 19 + Vite 6 + Tailwind v4 + PWA + Dexie)
浏览器扩展 (WXT MV3 · Chrome / Edge / Firefox · NewTab / Popup / Options)
                                │
                    REST API (/api/v1/*)
                                ▼
               Hono 4.7 单体服务端 (@navimark/server)
      ┌─────────────────────────┼─────────────────────────┐
  认证与安全               书签 / 治理 / 迁移          AI / 拨测 / 运维
 (Argon2id + 2FA)       (双链路 / FTS5 / 回收站)    (Vercel AI SDK + Croner)
      └─────────────────────────┴─────────────────────────┘
             Drizzle ORM + better-sqlite3 (WAL + FTS5)
     data/navimark.db · data/assets/* · data/backups/*.db
```

全系统采用 TypeScript Monorepo 架构，业务数据、本地化图标缓存、自定义壁纸与定时数据库快照统一保存在单一 `DATA_DIR` 目录中，迁移与灾难恢复只需打包备份该目录。

| 目录 | 内容 |
| :--- | :--- |
| [`apps/web/`](./apps/web) | React 19 Web 工作台、管理控制台（`/admin`）、加密专题页（`/s/:token`）与 PWA 分享页 |
| [`apps/server/`](./apps/server) | Hono 后端 API、Drizzle/SQLite 数据库、定时拨测/备份调度器、AI 引擎与多通道告警服务 |
| [`apps/extension/`](./apps/extension) | WXT 跨浏览器 MV3 扩展（NewTab 启动台、Popup 快捷收藏、右键菜单与增量同步） |
| [`packages/shared/`](./packages/shared) | 前后端与扩展共享的 Zod 契约、URL 归一化、双态脱敏 Schema 与内网识别工具 |
| [`packages/ui/`](./packages/ui) | 12 套主题 CSS Token 与通用基础 UI 组件库 |
| [`docker/`](./docker) | 多阶段单容器 `Dockerfile` 与含一键升级 sidecar 的 `docker-compose.yml` |
| [`docs/`](./docs) | 产品需求文档（[`PRD.md`](./docs/PRD.md)）与技术架构文档（[`TECH_STACK.md`](./docs/TECH_STACK.md)） |

### 常用环境变量

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `NODE_ENV` | `development` | 运行模式（`development` / `production`） |
| `PORT` | `3000` | 后端 HTTP 服务监听端口 |
| `DATA_DIR` | `./data` | 持久化数据目录（数据库、本地图标、壁纸、快照备份） |
| `APP_SECRET` | 自动持久化 | 32 位以上随机密钥，用于会话签名与 AI/TOTP/告警密钥加密 |
| `COOKIE_SECURE` | `auto` | Cookie 安全策略（`auto` 兼容内网 HTTP 与公网 HTTPS） |
| `TRUST_PROXY` | `false` | 部署在反代（Nginx/OpenResty/Caddy）后时设为 `true` |
| `UPGRADE_WEBHOOK_URL` | — | 可选，Watchtower 内网升级触发地址（如 `http://watchtower:8080/v1/update`） |
| `UPGRADE_WEBHOOK_TOKEN` | — | 可选，与 Watchtower 共享的 Bearer 鉴权令牌 |
| `INIT_ADMIN_USER` / `PASS` | — | 可选，首次启动静默创建管理员并跳过 `/setup` 向导 |

---

## 🧪 开发与检查

| 命令 | 作用 |
| :--- | :--- |
| `pnpm dev` | 同时启动前后端开发环境 |
| `pnpm dev:server` | 仅启动 Hono 后端服务（默认端口 `3000`） |
| `pnpm dev:web` | 仅启动 Vite 前端工作台（默认端口 `5173`） |
| `pnpm lint` | 运行 Biome 全仓代码规范与格式检查 |
| `pnpm typecheck` | 运行全仓 TypeScript 类型检查 |
| `pnpm test` | 运行 Vitest 单元测试与服务端集成安全测试 |
| `pnpm build` | 构建全仓生产产物 |
| `pnpm --filter @navimark/extension zip` | 打包 Chrome / Edge MV3 扩展压缩包（Firefox 使用 `zip:firefox`） |

---

## 🤝 参与贡献

欢迎提交 [Issue](https://github.com/leon-521/NaviMark/issues) 反馈问题或建议，也欢迎提交 Pull Request 共同完善 NaviMark。提 PR 前请确保本地通过 `pnpm lint`、`pnpm typecheck` 与 `pnpm test`。

## 📄 License

NaviMark 基于 [MIT License](./LICENSE) 开源许可协议发布。

## ⭐ Star History

[![Star History Chart](https://api.star-history.com/svg?repos=leon-521/NaviMark&type=Date)](https://www.star-history.com/#leon-521/NaviMark&Date)

## 🔗 友情链接

- 新的理想型技术社区：[Linux DO](https://linux.do/)
