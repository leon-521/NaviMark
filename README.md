# NaviMark（星标导航）

<p align="center">
  <strong>面向个人、开发者与 Homelab 玩家的下一代自托管智能书签导航工作台</strong>
</p>

<p align="center">
  单容器开箱即用 · 公开/私有双态隔离 · 内外网双链路自动切换 · 12 套精致主题 · BYOK AI 智能整理 · 跨浏览器 MV3 扩展
</p>

---

## 目录

1. [项目介绍](#1-项目介绍)
2. [技术栈架构](#2-技术栈架构)
3. [目录结构](#3-目录结构)
4. [安装部署步骤](#4-安装部署步骤)
5. [详细功能介绍](#5-详细功能介绍)
6. [项目许可](#6-项目许可)

---

## 1. 项目介绍

**NaviMark（星标导航）** 是一款集「高密度书签启动台」「Homelab 内外网监控面板」「数据治理后台」与「浏览器新标签页扩展」于一体的自托管导航系统。

### 为什么选择 NaviMark？

- **零外部数据库依赖，单容器即可运行**：内置 SQLite（WAL 模式 + FTS5 全文检索），所有书签、本地缓存网站图标、壁纸与数据库快照均持久化在单一 `data/` 目录中，备份迁移仅需打包目录即可。
- **物理级公开 / 私有双态隔离**：支持**双态模式（Dual）**、**纯公开模式**与**纯私有模式**；通过 `@navimark/shared` 的 `PublicSchema.strip()` 强制剥离内网地址（`urlLan`）、私人备注、拨测配置等敏感字段，杜绝公开接口越权泄露。
- **内外网双链路无感切换**：同一书签可同时配置外网地址（WAN）与内网地址（LAN），前端根据网络环境自动探测或一键切换「自动 / 外网 / 内网」链路，专为 NAS / Homelab 场景优化。
- **可插拔 BYOK AI 引擎**：兼容所有 OpenAI 协议接口（OpenAI、DeepSeek、OpenRouter、Ollama 本地模型等），密钥使用 `AES-256-GCM` 落盘加密；提供元数据清洗、分类体系诊断、收藏语义问答（RAG）、死链修复、浏览器多标签页收纳与 Homelab 服务识别 6 大能力。
- **全端统一视觉体验**：Web 首页、管理后台与 Chrome/Edge/Firefox 浏览器扩展（NewTab / Popup / Options）共享 12 套精选主题（6 浅色 + 6 深色 + 跟随系统），支持暗色/亮色平滑切换与离线缓存。

---

## 2. 技术栈架构

### 整体系统架构

```text
┌──────────────────────────────────────────────────────────────────────┐
│                         客户端与多端入口                              │
├─────────────────────────────┬────────────────────────────────────────┤
│  Web 工作台 & 后台 (/admin)  │  浏览器扩展 (Chrome / Edge / Firefox)  │
│  React 19 · Vite 6 · PWA    │  WXT MV3 · NewTab · Popup · Options    │
│  Tailwind v4 · Dexie 离线库  │  自动图标/简介抓取 · 增量同步游标      │
└──────────────┬──────────────┴──────────────────┬─────────────────────┘
               │  REST API (/api/v1/*)           │
               ▼                                 ▼
┌──────────────────────────────────────────────────────────────────────┐
│                   Hono 单体服务端 (@navimark/server)                  │
│  Auth (Argon2id + TOTP 2FA) · Workspace CRUD · Governance · Ops      │
│  AI Engine (Vercel AI SDK)  · Croner 拨测与备份 · Favicon 抓取缓存    │
├──────────────────────────────────────────────────────────────────────┤
│              Drizzle ORM + better-sqlite3 (WAL + FTS5)               │
│   data/navimark.db · data/assets/favicons · data/backups/*.db        │
└──────────────────────────────────────────────────────────────────────┘
```

### 分层技术选型

| 层次 | 核心技术 | 说明 |
| :--- | :--- | :--- |
| **工程化 & Monorepo** | `pnpm 10` · `Turborepo 2.5` · `TypeScript 5.8` · `Biome 1.9` · `Vitest 3` | Workspace 依赖复用、统一 Lint/格式化、多包并发构建与测试 |
| **Web 前端 (`@navimark/web`)** | `React 19` · `Vite 6` · `React Router 7` · `Tailwind CSS v4` · `TanStack Query v5` · `Zustand` | 高性能 SPA + `vite-plugin-pwa` 离线能力 |
| **交互与检索** | `@dnd-kit` · `cmdk` · `MiniSearch` · `pinyin-pro` · `Dexie (IndexedDB)` · `Lucide / Iconify` | 拖拽排序、`Ctrl/Cmd+K` 全局命令面板、中文拼音模糊检索与本地索引 |
| **后端服务 (`@navimark/server`)** | `Hono 4.7` · `Drizzle ORM` · `better-sqlite3` · `Zod` · `Croner` · `Sharp` · `Cheerio` | 轻量高性能 API、定时拨测/自动快照备份、元数据与网站图标本地化抓取 |
| **安全与加密** | `@node-rs/argon2` · `otplib` · Node `crypto (AES-256-GCM)` | Argon2id 密码哈希、TOTP 两步验证（2FA）、加密专题分享、API Key 落盘加密 |
| **AI 引擎** | `Vercel AI SDK (ai)` · `@ai-sdk/openai-compatible` | 结构化 JSON 输出校验，支持任意 OpenAI 兼容服务商与本地 Ollama |
| **浏览器扩展 (`@navimark/extension`)** | `WXT 0.20` · `React 19` · `Tailwind CSS v4` · `Manifest V3` | 支持 Chrome / Edge / Firefox，提供新标签页启动台、快捷收藏弹窗与主题同步 |
| **共享契约 (`packages/*`)** | `@navimark/shared` · `@navimark/ui` | 前后端共享 Zod Schema、URL 归一化、Frecency 排序算法、12 主题设计 Token 与基础组件 |

---

## 3. 目录结构

```text
navimark/
├── apps/
│   ├── web/                          # 前端主应用（首页工作台 + /admin 管理控制台 + 专题分享页）
│   │   ├── src/
│   │   │   ├── app/                  # 路由 (router.tsx) 与全局 Provider
│   │   │   ├── components/           # 通用动效组件（如左侧导航滑块 GlidingNavGroup）
│   │   │   ├── features/
│   │   │   │   ├── admin/            # 后台管理控制台及各业务面板
│   │   │   │   │   ├── admin-console-page.tsx
│   │   │   │   │   └── panels/       # 概览、书签管理、分组排序、标签、数据治理、AI、Homelab、外观、安全等
│   │   │   │   ├── bookmarks/        # 首页工作台、书签卡片、新增/编辑抽屉与分组弹窗
│   │   │   │   ├── homelab/          # 内外网切换条与硬件遥测条
│   │   │   │   ├── search/           # 全局搜索与 AI 语义问答命令面板 (Cmd+K)
│   │   │   │   ├── share/            # 加密专题链接公开浏览页 (/s/:token)
│   │   │   │   ├── theme/            # 12 套主题切换器
│   │   │   │   ├── widgets/          # 天气与待办小组件
│   │   │   │   ├── auth/             # 登录与 2FA 校验页
│   │   │   │   └── setup/            # 首次运行初始化向导 (/setup)
│   │   │   └── lib/                  # API 客户端、Dexie 离线库、增量同步、拼音检索、内网探测
│   │   └── vite.config.ts
│   ├── server/                       # Hono 后端 API 与后台定时任务
│   │   ├── drizzle/                  # SQLite Drizzle 迁移 SQL 与元信息
│   │   └── src/
│   │       ├── api/                  # 路由模块：auth / bookmarks / public / governance / ai / ops / backups / transfer / widgets
│   │       ├── config/               # 环境变量解析与运行时路径配置
│   │       ├── db/                   # 数据库连接、表结构 Schema、FTS5 索引初始化
│   │       ├── jobs/                 # 定时健康拨测与每日 SQLite 快照备份调度器
│   │       ├── middleware/           # 鉴权、CORS、安全头与错误处理中间件
│   │       ├── services/             # AI 引擎、加密、Favicon/元数据抓取、死链扫描、健康探测、遥测服务
│   │       └── __tests__/            # Vitest 服务端集成与安全测试套件
│   └── extension/                    # WXT 跨浏览器扩展 (Chrome / Edge / Firefox MV3)
│       ├── entrypoints/
│       │   ├── background.ts         # 定时增量同步、断路器保护与离线全量回填
│       │   ├── content.ts            # 页面元信息（标题/简介/图标）提取脚本
│       │   ├── newtab/               # 浏览器新标签页启动台（与 Web 首页布局/主题同步）
│       │   ├── popup/                # 一键收藏弹窗（双链路自动识别 + AI 多标签页收纳）
│       │   └── options/              # 扩展配置页（服务端连接、12 主题与同步策略）
│       └── lib/                      # 本地缓存存储、主题应用与书签同步逻辑
├── packages/
│   ├── shared/                       # 前后端与扩展共享的常量、Zod 契约、URL 归一化与内网识别工具
│   └── ui/                           # 精密仪表台设计系统（12 主题 CSS Token、Dialog/Drawer/Button/Input 等组件）
├── docker/
│   ├── Dockerfile                    # 多阶段构建单容器镜像
│   └── docker-compose.yml            # 生产环境一键编排配置
├── design-system/                    # UI 设计规范 (MASTER.md) 与静态高保真原型
├── docs/                             # 产品需求文档 (PRD.md) 与技术架构文档 (TECH_STACK.md)
├── .env.example                      # 环境变量模板
├── biome.json                        # 代码规范与格式化配置
├── turbo.json                        # Turborepo 任务流水线配置
└── LICENSE                           # MIT 开源许可证
```

---

## 4. 安装部署步骤

### 环境要求

- **Docker 部署**：Docker 24+ 与 Docker Compose v2+
- **源码部署 / 开发**：Node.js `>= 22.0.0`、`pnpm >= 9.0.0`（推荐 `pnpm 10.6.5`）

---

### 方式一：Docker Compose 单容器部署（推荐）

1. **克隆仓库并准备环境变量**

```bash
git clone https://github.com/leon-521/navimark.git
cd navimark
cp .env.example .env
```

2. **修改 `docker/docker-compose.yml` 中的 `APP_SECRET`**

将 `APP_SECRET` 替换为至少 32 位的随机密钥（例如通过 `openssl rand -hex 32` 生成）：

```yaml
environment:
  - NODE_ENV=production
  - PORT=3000
  - DATA_DIR=/data
  - APP_SECRET=请替换为你的32位以上随机密钥
  - TZ=Asia/Shanghai
```

> 可选：如需无人值守静默部署，可取消注释 `INIT_ADMIN_USER`、`INIT_ADMIN_PASS`、`INIT_SITE_NAME`，容器首次启动时将自动创建管理员账号，跳过前端 `/setup` 向导。

3. **构建并后台启动**

```bash
docker compose -f docker/docker-compose.yml up -d --build
```

4. **访问与初始化**

- 浏览器打开 `http://<你的服务器IP>:3000`
- 首次启动会自动引导至 `/setup` 初始化向导，设置管理员账号、站点名称与访问模式即可开始使用。
- 健康检查接口：`GET http://<你的服务器IP>:3000/api/healthz`

5. **可选：开启管理后台「一键在线升级」**

在 `.env` 中配置内网 Watchtower 升级令牌后，附带 `--profile auto-upgrade` 启动即可在管理后台「总览 → 系统状态」中直接点击 **「立即升级」**（自动先备份 SQLite 数据库，再拉取 `ghcr.io/leon-521/navimark:latest` 并无缝重启容器）：

```bash
# 在 .env 中追加：
# UPGRADE_WEBHOOK_URL=http://watchtower:8080/v1/update
# UPGRADE_WEBHOOK_TOKEN=请替换为随机强令牌
docker compose -f docker/docker-compose.yml --profile auto-upgrade up -d
```

---

### 方式二：源码本地开发与生产构建

1. **克隆仓库并安装依赖**

```bash
git clone https://github.com/leon-521/navimark.git
cd navimark
cp .env.example .env
pnpm install
```

2. **数据库初始化（可选）**

服务端启动时会自动完成幂等建表与 FTS5 索引初始化，也可手动执行迁移：

```bash
pnpm db:migrate
```

3. **启动本地开发环境**

分别启动后端与前端开发服务（或直接运行 `pnpm dev`）：

```bash
# 启动 Hono 后端服务（默认端口 3000）
pnpm dev:server

# 启动 Vite 前端工作台（默认端口 5173，自动代理 /api 与 /assets 到 3000）
pnpm dev:web
```

启动后访问：
- 前台导航工作台：`http://localhost:5173`
- 后台管理控制台：`http://localhost:5173/admin`

4. **代码校验、单测与生产构建**

```bash
pnpm lint          # Biome 代码规范与格式检查
pnpm typecheck     # 全仓 TypeScript 类型检查
pnpm test          # 运行 Vitest 单元测试与服务端集成测试
pnpm build         # 生产环境全量构建
```

---

### 方式三：浏览器扩展构建与安装（Chrome / Edge / Firefox）

1. **打包浏览器扩展**

```bash
# 构建 Chromium (Chrome / Edge) 扩展目录与 .zip 压缩包
pnpm --filter @navimark/extension build
pnpm --filter @navimark/extension zip

# 如需 Firefox 版本
pnpm --filter @navimark/extension build:firefox
```

构建产物位于：
- 解压目录：`apps/extension/.output/chrome-mv3/`
- 压缩包：`apps/extension/.output/navimarkextension-0.1.0-chrome.zip`

2. **在浏览器中加载**

1. 打开 `chrome://extensions`（Edge 为 `edge://extensions`）。
2. 打开右上角**开发者模式**。
3. 点击**加载已解压的扩展程序**，选择 `apps/extension/.output/chrome-mv3` 目录（或直接将 `.zip` 解压后加载）。
4. 打开扩展**选项页（Options）**，填写你的 NaviMark 服务地址（例如 `http://localhost:3000`）并登录/同步即可。

---

### 常用环境变量说明

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `NODE_ENV` | `development` | 运行模式（`development` / `production`） |
| `PORT` | `3000` | 后端 HTTP 监听端口 |
| `HOST` | `0.0.0.0` | 后端监听网卡地址 |
| `DATA_DIR` | `./data` | 持久化数据目录（数据库、图标缓存、壁纸、快照备份） |
| `APP_SECRET` | — | **生产必填**，32 位以上随机密钥，用于会话签名及敏感密钥加密 |
| `INIT_ADMIN_USER` | — | 可选，静默初始化管理员用户名 |
| `INIT_ADMIN_PASS` | — | 可选，静默初始化管理员密码（至少 8 位） |
| `INIT_SITE_NAME` | `NaviMark` | 可选，静默初始化站点标题 |

---

## 5. 详细功能介绍

### 5.1 首页导航工作台
- **三段式固定左侧栏**：顶部固定展示站点 Logo、快速添加书签按钮及主导航（全部书签 / 置顶常用 / 杂物箱）；中部支持独立滚动的 2 级分组目录（二级分类默认折叠，带描边数量徽章）与标签索引；底部固定提供扩展下载与后台入口。
- **高效书签浏览与交互**：
  - 置顶常用区支持紧凑瓷砖展示；全部书签按分类聚合展示，支持自定义单组展示上限与「查看更多」展开。
  - 统一规整的书签卡片（内置本地化缓存的 Favicon 图标遮罩），悬停展示完整简介与双链路信息。
  - 支持卡片视图、紧凑列表视图与大图标视图切换，并支持直接在工作台拖拽重排。
- **全局命令面板（`Ctrl/Cmd + K`）**：集成中文拼音/首字母模糊检索、多搜索引擎快速切换（自定义快捷前缀），以及基于收藏库的 **AI 语义问答（RAG）**。
- **桌面小组件**：支持天气展示与轻量待办清单（可配合 AI 一键拆解复杂任务）。

### 5.2 分类与书签多维排序
- **后台分类排序（分组与加密分享）**：
  - 支持一级大类拖拽排序（其下二级子分类整体跟随移动）与同父级下二级子分类拖拽排序。
  - 支持行内直接编辑**排序权重数字**（回车/失焦即时保存）、**移至同级首位 / 上移 / 下移**以及**一键整理连续序号**。
- **后台书签排序（书签管理表）**：
  - 支持自定义顺序模式下的行内**拖拽排序**、**排序权重直输**与**移至首位 / 上移 / 下移**（支持全局或按单分类筛选后微调）。
  - 提供**「按分类目录顺序」「按点击量降序」「按标题 A-Z」**预览视图，并支持**「按当前顺序固化保存」**一键写入所有书签的持久化排序权重，实时同步至首页与扩展。

### 5.3 管理后台（`/admin`）
- **控制台概览（默认首页）**：集中展示书签总数、分类结构、累计点击量、双链路与拨测状态 4 项核心 KPI；提供分类书签分布占比条、高频访问 / 最近新增 / 拨测监控排行切换、数据治理待办体检（杂物箱数量、缺失图标一键补全、死链提醒、回收站统计）、AI 与备份状态及常用快捷入口。
- **书签管理表**：支持关键词、分组、可见性、双链路多维筛选，批量移动分组、批量修改可见性、批量一键补全本地图标、批量 AI 清洗元数据与批量移入回收站。
- **分组与加密专题分享**：严格约束 2 级目录层级，支持 `public` / `private` / `unlisted` 三态可见性；可为专题分组生成专属分享链接（`/s/:token`），支持配置 Argon2id 访问密码、过期时间与 Token 重置。
- **标签管理**：支持标签重命名、多标签一键合并与数量统计。
- **站点、外观与搜索引擎**：自定义站点名称、副标题、Logo、页脚文案与备案号；配置默认主题、壁纸（支持 Bing 每日壁纸与自定义上传）及自定义聚合搜索引擎。

### 5.4 Homelab 双链路与运维监控
- **公网 / 内网双链路切换**：支持按内网探测规则自动判断环境，也可在顶栏手动锁定「自动 / 外网 / 内网」模式。
- **服务健康拨测**：支持为书签配置 HTTP HEAD 或 TCP 端口探测（可选忽略内网自签名 SSL 证书），通过定时任务自动检测在线状态与响应延迟（`ms`）。
- **主机遥测条**：支持接入自托管服务器状态接口，在顶栏实时展示基础运行遥测信息。

### 5.5 BYOK AI 智能引擎（6 大模块）
在「后台 → AI 引擎 (BYOK)」配置任意 OpenAI 兼容接口后即可启用：
1. **书签元数据清洗与补全**：自动清洗杂乱网页标题、生成精炼中文简介、匹配 Iconify 图标并推荐分组与标签（支持单条与批量补全）。
2. **分类体系智能规划（AI Architect）**：评估书签库结构健康度，自动给出语义相近标签的合并建议与臃肿分组的二级拆分方案，支持一键应用。
3. **收藏库语义问答（RAG）**：在命令面板中用自然语言提问，结合已有书签与笔记检索并附带引用卡片直达。
4. **死链智能诊断与替代推荐**：分析失效链接原因，尝试给出迁移新地址或同类替代工具推荐。
5. **浏览器多标签页一键收纳**：在扩展弹窗中一键读取当前窗口所有标签页，AI 自动归类清洗并生成专题收藏。
6. **Homelab 内网服务识别 & 待办拆解**：根据内网地址/端口自动识别常见自托管服务并推荐拨测路径；将一句话目标拆解为可执行待办列表。

### 5.6 12 套主题与跨端同步
- 内置 **6 套浅色主题**（默认浅色 `light`、青瓷 `porcelain`、暖沙 `sand`、鼠尾草 `sage`、晴空 `sky`、樱粉 `blossom`）与 **6 套深色主题**（默认深色 `dark`、雾灰 `mist`、北欧蓝 `nord`、松林 `forest`、浓缩咖啡 `espresso`、深海 `ocean`），同时支持 `system` 跟随系统外观。
- 所有主题通过 `@navimark/ui` 的 CSS 变量统一定义，Web 首页、管理后台与浏览器扩展保持一致的视觉呈现与自定义滚动条细节。

### 5.7 浏览器扩展（MV3）
- **NewTab 启动台**：完整复刻主站左侧固定分组导航、搜索栏、置顶常用与分类书签展示，自动跟随服务端分类顺序与当前选定主题，离线可秒开。
- **Popup 快捷收藏**：自动提取当前网页标题、简介描述与网站图标，自动识别内网（LAN）或外网（WAN）地址并填入对应双链路输入框；内置一键多标签页 AI 收纳。
- **增量同步与断路器**：后台基于同步游标增量拉取最新书签、分组与标签数据，异常时自动触发断路器保护并支持全量自愈回填。

### 5.8 数据治理、安全与备份迁移
- **数据治理与 30 天回收站**：支持全库 URL 归一化精确查重与同域名相似书签一键合并（自动累加点击与合并标签）；支持死链与 301 重定向批量扫描与一键更新；误删书签保留在 30 天回收站，支持随时还原或彻底清除。
- **多格式导入导出**：兼容浏览器标准 Netscape HTML 书签导入与全量 JSON 备份导出。
- **账号安全与快照备份**：支持 Argon2id 密码修改、TOTP 两步验证（2FA）绑定与恢复码、活跃会话查看与踢出；内置 SQLite 热备份（自动保留最近 7 份快照，支持后台一键手动备份与下载）。

---

## 6. 项目许可

本项目基于 [MIT License](./LICENSE) 开源许可协议发布。

```text
Copyright (c) 2026 leon-521
```

你可以自由地使用、复制、修改、合并、发布、分发本软件，只需保留原始版权声明与许可声明即可。

## 7. LinuxDO[https://linux.do/]
