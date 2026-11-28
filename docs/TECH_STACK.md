# NaviMark 智能书签导航系统 — 技术栈与架构设计方案

| 文档属性 | 内容 |
| :--- | :--- |
| **对应产品文档** | [PRD.md](./PRD.md) |
| **文档版本** | v1.0 |
| **编写日期** | 2026-11-24 |
| **核心架构目标** | 单容器轻量自托管（`<150MB` 内存）、Web/PWA/浏览器扩展三端类型共享、公开页与私有数据严格隔离、AI 能力零侵入可插拔 |

---

## 1. 技术路线对比与选型决策

针对本系统 **“个人主用 + 公开分享 + NAS/Homelab 自托管 + Web/PWA/扩展三端 + AI 增强”** 的复合定位，以下对三种主流技术路线进行横向评估：

| 评估维度 | 方案 A：TypeScript 全栈 Monorepo（**推荐主推**） | 方案 B：Go 后端 + React/Vue 前端 | 方案 C：Next.js 全栈 + PostgreSQL |
| :--- | :--- | :--- | :--- |
| **核心组合** | React 19 + Vite + Hono + Drizzle + SQLite + WXT | Go (Chi/Fiber) + SQLC/SQLite + React/Vue + WXT | Next.js (App Router) + Prisma/Drizzle + PG (pgvector) |
| **三端代码共享** | **极佳**（Web/Server/扩展 100% 共享类型、Zod 校验、URL 归一化） | 中等（前端与扩展共享 TS，后端需通过 OpenAPI 生成代码） | 较好（Web 与 Server 一体，但扩展需单独维护构建） |
| **单容器资源占用** | 优秀（镜像 `~160MB`，常态内存 `80~140MB`） | **极致**（镜像 `~35MB`，常态内存 `25~50MB`） | 偏高（Node + PG 双容器内存通常 `>400MB`） |
| **AI 与网页抓取生态** | **极佳**（Vercel AI SDK、Cheerio、Readability 开箱即用） | 良好（需较多胶水代码处理动态 AI 结构化输出与正文提取） | 极佳 |
| **NAS / Homelab 适配** | **极佳**（SQLite 单文件、`node:net` 原生 TCP 拨测、零外部依赖） | **极佳**（高并发协程拨测最强） | 一般（Serverless 托管强，但内网直连与轻量自托管较重） |
| **研发与迭代效率** | **最高**（单语言心智负担最低，AI 辅助编码产出最稳） | 中高（跨语言切换成本存在） | 高 |

### 最终选型结论

- **首选方案 A（TypeScript 全栈 Monorepo）**：在保持单容器低内存（完全满足家用 NAS、树莓派、1C1G VPS 长期驻留）的前提下，获得**最高的研发效率、最佳的 AI 生态与三端代码复用率**。
- **备选说明**：如果团队/个人本身深度精通 Go 且把“极限压缩到 30MB 内存”作为最高优先级，可将后端替换为 Go + `modernc.org/sqlite`，前端与浏览器扩展层保持本方案不变。

---

## 2. 主推技术栈全景清单（方案 A）

### 2.1 工程组织与基础设施

| 类别 | 选型 | 说明与理由 |
| :--- | :--- | :--- |
| **包管理与 Monorepo** | `pnpm 9+` + `Turborepo` | 磁盘占用低、依赖隔离严格，支持增量构建缓存与三端并行开发 |
| **语言与规范** | `TypeScript 5.x`（Strict 模式） | 全链路端到端类型安全 |
| **代码检查与格式化** | `Biome` | 替代 ESLint + Prettier，Rust 编写毫秒级检查，配置极简 |
| **测试框架** | `Vitest` + `Playwright` | Vitest 负责核心算法（URL 归一化、拼音搜索、权限隔离、同步 Diff）单测；Playwright 负责核心 E2E 回归 |

### 2.2 前端 Web & PWA（`apps/web`）

| 类别 | 选型 | 说明与理由 |
| :--- | :--- | :--- |
| **核心框架与构建** | `React 19` + `Vite 6` | SPA 交互丝滑、启动快；构建产物为纯静态文件，直接由 Hono 后端托管，零独立前端容器 |
| **样式与组件体系** | `Tailwind CSS v4` + `shadcn/ui`（Radix UI） | 高度可控的视觉美学（毛玻璃、深浅色、自定义强调色与圆角），无黑盒样式覆盖负担 |
| **图标系统** | `lucide-react` + `@iconify/react` | 系统 UI 用 Lucide 保持精致统一；用户自定义书签/分组图标接入 Iconify 海量库 |
| **路由管理** | `React Router v7`（或 `TanStack Router`） | 支持公开主页 `/`、单分组分享 `/s/:token`、登录与管理台路由清晰分层 |
| **服务端状态** | `@tanstack/react-query v5` | 自动缓存、后台静默刷新、支持拖拽/收藏时的**乐观更新（Optimistic UI）** |
| **本地 UI 状态** | `Zustand` | 轻量管理当前主题、视图模式（卡片/紧凑/列表）、LAN/WAN 切换状态、隐私演示模式 |
| **离线与本地索引** | `Dexie.js`（IndexedDB）+ `vite-plugin-pwa` | PWA 离线只读镜像 + 本地书签全量元数据缓存，打开页面即可零网络延迟渲染与检索 |
| **核心交互组件** | `@dnd-kit/core` & `sortable`<br>`cmdk`<br>`pinyin-pro` + `minisearch`<br>`@tanstack/react-virtual` | 分别负责跨分组/组内拖拽、`Cmd+K` 命令面板、中文全拼/首字母拼音模糊搜索、千级书签虚拟滚动 |

### 2.3 浏览器扩展（`apps/extension`）

| 类别 | 选型 | 说明与理由 |
| :--- | :--- | :--- |
| **扩展构建框架** | `WXT`（Web Extension Tools） | 新一代 MV3 扩展框架，基于 Vite，支持一套源码打包 **Chrome / Edge / Firefox**，原生 HMR，可直接复用 `packages/shared` 与 `packages/ui` |
| **核心入口拆分** | `popup`（一键收藏）<br>`newtab`（可选新标签页）<br>`background`（Service Worker）<br>`options`（连接配置与同步策略） | NewTab 使用本地 `storage.local` / IndexedDB 瞬时首屏渲染（`<200ms`），Background 负责增量同步、浏览器书签双向同步与 Omnibox 搜索 |

### 2.4 后端服务与存储（`apps/server`）

| 类别 | 选型 | 说明与理由 |
| :--- | :--- | :--- |
| **运行时与 Web 框架** | `Node.js 22 LTS` + `Hono` | Hono 极致轻巧、性能优异，内置类型推导与中间件生态，原生适配 `@hono/zod-openapi` |
| **参数校验与契约** | `Zod`（置于 `packages/shared`） | 一份 Schema 同时用于前端表单校验、后端请求校验与 OpenAPI 文档生成 |
| **主数据库与 ORM** | `SQLite`（`better-sqlite3`，WAL 模式）+ `Drizzle ORM` | 零外部数据库部署门槛，单文件备份极简；Drizzle 零运行时开销且保留无缝迁移 **PostgreSQL** 的能力 |
| **全文与语义检索** | `SQLite FTS5` + `sqlite-vec` | 嵌入式原生全文索引 + 轻量向量扩展，**免部署 Qdrant/Milvus 等重型向量库**，完美契合 NAS 自托管 |
| **抓取与正文解析** | `undici` + `cheerio` + `@mozilla/readability` | 抓取网页标题/Meta/高清 Favicon；Readability 提取干净正文喂给 AI 做摘要与分类 |
| **图像本地化处理** | `sharp` | 将抓取的 Favicon 与用户上传的壁纸自动压缩转为 WebP 并持久化至 `/data/assets`，彻底消除第三方防盗链与裂图 |
| **后台调度与拨测** | `croner` + `node:net` + `undici` | 进程内轻量定时任务（免引入 Redis/BullMQ），负责死链巡检、数据库快照备份、Homelab HTTP/TCP 健康监测 |
| **AI 统一适配层** | `Vercel AI SDK`（`ai` + `@ai-sdk/openai-compatible`） | 统一兼容 OpenAI、DeepSeek、Gemini、Ollama、LM Studio 等 OpenAI 协议服务；原生支持 `generateObject`（Zod 强约束输出）与 `embed` |
| **认证与加密** | `@node-rs/argon2` + `otplib` + `node:crypto` | Argon2id 密码哈希、HttpOnly Secure Session Cookie、TOTP 2FA、AES-256-GCM 加密存储 AI Key 与敏感配置 |

---

## 3. Monorepo 工程目录结构

```text
bookmark/
├── apps/
│   ├── web/                          # 独立 Web 应用 & PWA
│   │   ├── src/
│   │   │   ├── app/                  # 路由、全局 Provider、PWA 注册
│   │   │   ├── features/             # 按业务域内聚：bookmarks, search, homelab, widgets, settings, governance
│   │   │   ├── lib/                  # API Client, IndexedDB (Dexie), 拼音索引引擎, LAN 探测逻辑
│   │   │   └── styles/               # Tailwind 主题变量、毛玻璃与暗黑模式样式
│   │   └── vite.config.ts
│   │
│   ├── server/                       # Hono 后端服务 + 静态前端托管 + 后台调度
│   │   ├── src/
│   │   │   ├── api/                  # 路由模块：public, auth, bookmarks, groups, tags, sync, ai, governance, system
│   │   │   ├── db/                   # Drizzle Schema、SQLite 初始化 (WAL/FTS5/sqlite-vec)、Migrations
│   │   │   ├── services/             # 核心领域服务：metadata-fetcher, health-checker, link-rot, ai-engine, importer
│   │   │   ├── middleware/           # Auth、公开脱敏 Guard、RateLimit、错误处理
│   │   │   ├── jobs/                 # Cron 定时任务注册（健康拨测、死链检测、自动备份）
│   │   │   └── index.ts              # 入口（含静态文件服务与公开页 Meta 注入）
│   │   └── drizzle.config.ts
│   │
│   └── extension/                    # WXT 跨浏览器扩展 (Chrome / Edge / Firefox MV3)
│       ├── entrypoints/
│       │   ├── background.ts         # 增量同步、浏览器原生书签双向同步、Omnibox
│       │   ├── popup/                # 一键收藏弹窗（查重 + AI 分类推荐）
│       │   ├── newtab/               # 可选新标签页（本地缓存极速启动台）
│       │   └── options/              # 服务器地址、API Token、同步策略配置
│       └── wxt.config.ts
│
├── packages/
│   ├── shared/                       # 前后端 + 扩展共享代码
│   │   ├── schemas/                  # Zod 校验与共享 DTO 类型（明确区分 PublicBookmarkDTO vs PrivateBookmarkDTO）
│   │   ├── utils/                    # URL 归一化/去重算法、Frecency 排序算法、网络段判断工具
│   │   └── constants/                # 可见性枚举、错误码、默认搜索引擎列表
│   └── ui/                           # Web 与扩展复用的基础组件（基于 shadcn/ui + Tailwind）
│
├── docker/
│   ├── Dockerfile                    # Multi-stage 构建：单镜像打包 server + web 静态产物
│   └── docker-compose.yml            # 生产自托管一键部署配置
├── docs/
│   ├── PRD.md                        # 产品需求文档
│   └── TECH_STACK.md                 # 本文档
├── package.json
├── pnpm-workspace.yaml
└── turbo.json
```

---

## 4. 关键技术难点与工程落地方案

### 4.1 公开页 SEO 与单容器零 SSR 开销平衡

- **痛点**：纯 Vite SPA 在微信、X、Telegram 或搜索引擎抓取公开导航页（`/` 或 `/s/:shareToken`）时，HTML 里没有动态标题与简介，分享卡片体验差。
- **方案（轻量 HTML Meta 注入）**：
  - 生产环境由 Hono 托管 `apps/web/dist/index.html`；
  - 当请求命中 `/` 或 `/s/:shareToken` 且为 HTML 导航请求时，后端直接从内存缓存读取当前公开站点配置（或对应分组的公开标题/描述），用字符串占位符替换 `<title>`、`og:title`、`og:description`、`og:image` 后返回。
  - **收益**：既无需引入 Next.js 重型 SSR 进程（省下 >150MB 内存），又能获得完整的 SEO 与社交分享卡片预览。

### 4.2 内外网双链路智能探测与 Mixed Content 破局

- **痛点**：当用户通过公网 **HTTPS** 域名访问导航页（如 `https://nav.example.com`），浏览器出于安全策略（Mixed Content）会拦截页面向 **HTTP** 内网地址（如 `http://192.168.1.10:8080/ping`）发起的 `fetch` 请求。
- **分层工程解法**：
  1. **零开销 Host 规则直判**：前端首先检测当前 `window.location.hostname`；若本身通过内网 IP（`10.*` / `172.16-31.*` / `192.168.*`）或内网后缀（`.local` / `.lan` / 用户自定义内网域名）访问，直接锁定为 `LAN` 模式。
  2. **HTTPS 内网探针（推荐自托管配置）**：若用户公网域名在局域网内配置了 Split-DNS（内网解析直指局域网反代），探针直接请求同源或指定 HTTPS 内网探针接口（`AbortController` 限时 `800ms`）。
  3. **扩展侧无限制探测（联动加分项）**：若用户安装了浏览器扩展，Extension Background 不受网页 Mixed Content 限制，可探测局域网探针并通过 `postMessage` / Content Script 同步当前真实网络态给导航页。
  4. **优雅兜底**：上述探测均未启用或超时时，自动回退 `WAN` 模式，同时允许用户点击顶栏 `LAN / WAN` 胶囊一键切换（按设备持久化到 `localStorage`）或 `Shift + Click` 单次切备用链路。

### 4.3 混合检索架构（`<50ms` 本地极速 + AI 语义召回）

```mermaid
flowchart TD
    Input["用户输入查询词"] --> Mode{"查询模式与长度"}
    Mode -->|"实时输入 (0ms, 每次按键)"| Local["前端内存引擎 (pinyin-pro + MiniSearch + Frecency)"]
    Local --> InstantUI["< 20ms 瞬时渲染本地匹配 + 外部搜索引擎建议"]

    Mode -->|"开启语义模式 / 防抖 300ms / 本地无结果"| Server["后端 Hybrid Search API"]
    Server --> FTS["SQLite FTS5 关键词召回"]
    Server --> Vec["sqlite-vec 余弦向量召回 (Embedding)"]
    FTS --> RRF["RRF 倒数排名融合去重"]
    Vec --> RRF
    RRF --> MergeUI["无感追加/融合至结果列表 (标注 ✨ 语义匹配)"]
```

- **性能保障**：千级书签的精简搜索索引（`id`, `title`, `pinyin`, `tags`, `domain`, `desc`, `frecency`）体积通常 `< 1MB`，随增量同步缓存在浏览器 IndexedDB，页面初始化时异步加载到内存，确保敲击键盘零网络延迟。

### 4.4 浏览器原生书签双向同步与防误删熔断

- **同步机制**：
  - 仅映射用户指定的浏览器根文件夹（如 `书签栏 / NaviMark`），避免污染用户其他无关书签。
  - 在扩展本地维护映射表 `{ chromeBookmarkId, serverBookmarkId, contentHash, lastSyncedAt }`，基于服务端 `updated_at` 游标做双向三路比对（Three-Way Merge）。
- **安全防线（Circuit Breaker 熔断）**：
  - 若单次同步检测到待删除书签数量 **> 20 条且占总同步书签 > 20%**（常见于浏览器换号登录或清空本地书签目录），同步引擎自动**熔断暂停**，弹出显著提醒让用户选择“从云端全量恢复到本地”还是“确认同步删除”。
  - 所有同步触发的服务端删除操作均走**软删除**（写入 `deleted_at`，进入回收站保留 30 天），彻底杜绝数据灾难。

### 4.5 严格权限隔离与 SSRF 安全边界

1. **双 DTO 物理隔离**：
   - 在 `packages/shared/schemas` 中显式拆分 `PublicBookmarkSchema` 与 `PrivateBookmarkSchema`。
   - 公开路由 `/api/v1/public/*` 与分享路由 `/api/v1/share/:token/*` 必须走 `PublicBookmarkSchema.parse()` 白名单过滤后再输出响应，从类型和运行时双重锁死，**绝对不可能泄露** `url_lan`、`notes`、`health_check_*` 与任何 `private` 记录。
2. **元数据抓取 vs 内网拨测分离**：
   - **元数据抓取器（Metadata Fetcher）** 面向任意用户输入 URL：仅限已登录 Owner 调用，内置安全拦截——禁止访问云厂商 Metadata IP（`169.254.169.254`、`fd00:ec2::254`）、限制重定向 `<= 5` 次、流式读取截断 `<= 2MB`、单次超时 `<= 8s`。
   - **Homelab 健康拨测器（Health Checker）** 面向用户显式开启监控的自托管服务：由后端定时任务独立调度，不返回目标页面 Body，仅记录连通状态与延迟毫秒数；使用独立的 `undici.Agent` 实例支持单条书签级别的 `rejectUnauthorized: false`（适配内网自签 HTTPS 证书），绝不全局设置 `NODE_TLS_REJECT_UNAUTHORIZED=0`。

---

## 5. 核心 REST API 路由规划

所有接口统一前缀 `/api/v1`，响应采用一致的 JSON 包装格式与标准 HTTP 状态码：

| 模块 | 路由前缀 | 鉴权要求 | 核心能力 |
| :--- | :--- | :--- | :--- |
| **首次初始化** | `GET /api/v1/setup/status`<br>`POST /api/v1/setup/init` | 仅未初始化时开放 | 检查是否完成初始化；提交管理员账号、网站名称与访问模式后永久锁定（`403`） |
| **公开访问** | `GET /api/v1/public/bootstrap`<br>`GET /api/v1/public/share/:token` | 匿名公开（受限访问模式） | 若 `site_access_mode = private_only` 返回 `401` 引导登录；否则返回公开站点配置、公开分组与书签（严格脱敏 DTO） |
| **身份与 Token** | `/api/v1/auth/*`<br>`/api/v1/tokens/*` | 登录 / Session | 登录、登出、修改密码、TOTP 2FA 绑定验证；创建与吊销供扩展使用的 API Token |
| **书签与分组** | `/api/v1/groups/*`<br>`/api/v1/bookmarks/*`<br>`/api/v1/bookmarks/batch`<br>`/api/v1/tags/*` | Owner（Cookie / Bearer） | 完整 CRUD、拖拽重排（`PATCH /reorder`）、`/admin` 多维筛选与批量治理（移动/改可见性/加删标签/批量重抓元数据/软删）、标签合并与孤立清理 |
| **采集与治理** | `POST /api/v1/metadata/fetch`<br>`/api/v1/governance/duplicates`<br>`/api/v1/governance/dead-links`<br>`/api/v1/transfer/{import,export}` | Owner | URL 元数据与本地 Favicon 抓取、全库查重合并、死链检测触发与清单处理、Netscape HTML / JSON 导入导出 |
| **Homelab 监控** | `GET /api/v1/health/status`<br>`POST /api/v1/health/check/:id` | Owner | 批量获取各监控书签最新在线状态与延迟、手动触发即时拨测 |
| **增量同步** | `GET /api/v1/sync/pull?since=...`<br>`POST /api/v1/sync/push` | Owner（Bearer） | 专供 PWA 与浏览器扩展使用的增量拉取与推送接口（含软删除墓碑记录 `deleted_ids`） |
| **AI 智能引擎** | `POST /api/v1/ai/classify`<br>`POST /api/v1/ai/summarize`<br>`POST /api/v1/ai/semantic-search`<br>`POST /api/v1/ai/batch-organize`<br>`POST /api/v1/ai/test` | Owner（需配置 BYOK） | 自动分类与打标签、正文抓取与摘要生成、混合语义搜索、存量书签批量整理、BYOK 连通性一键测试 |
| **管理与系统设置** | `/api/v1/widgets/*`<br>`/api/v1/todos/*`<br>`/api/v1/settings/*`<br>`/api/v1/backups/*` | Owner | `/admin` 全量系统设置（站点名称/Logo/根网址/访问模式、外观壁纸、搜索引擎、内外网探针、AI 密钥加密存储）与 SQLite 快照备份下载 |

---

## 6. Docker 自托管部署与运维方案

### 6.1 单容器持久化目录设计

所有有状态数据严格收敛于容器内 `/data` 目录，升级镜像或迁移 NAS 只需拷贝这一个目录：

```text
/data/
├── navimark.db              # SQLite 主数据库 (含 FTS5 与 sqlite-vec 向量表)
├── navimark.db-wal          # SQLite WAL 预写日志
├── assets/
│   ├── favicons/            # 抓取并压缩为 WebP 的站点图标 (按 URL Hash 命名)
│   └── wallpapers/          # 用户上传的自定义壁纸与头像
└── backups/                 # 定时自动生成的 SQLite 一致性快照 (.db.gz, 默认保留近 7 份)
```

### 6.2 推荐 `docker-compose.yml` 模板

```yaml
services:
  navimark:
    image: ghcr.io/yourname/navimark:latest
    container_name: navimark
    restart: unless-stopped
    ports:
      - "3000:3000"
    volumes:
      - ./data:/data
    environment:
      - NODE_ENV=production
      - PORT=3000
      - DATA_DIR=/data
      # 用于加密存储 AI API Key 与 Session 签名（首次启动若未设可自动生成持久化密钥或要求必填）
      - APP_SECRET=change-this-to-a-32-char-random-secret
      - TZ=Asia/Shanghai
      # 可选：配置以下环境变量可跳过 Web 端 /setup 初始化向导，实现静默部署
      # - INIT_ADMIN_USER=admin
      # - INIT_ADMIN_PASS=change-me-strong-password
      # - INIT_SITE_NAME=NaviMark
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://127.0.0.1:3000/api/healthz"]
      interval: 30s
      timeout: 5s
      retries: 3
```

### 6.3 多架构 CI/CD 与发布策略

- **多平台容器镜像**：通过 GitHub Actions + `docker/build-push-action` 自动构建并推送 `linux/amd64`（x86 服务器/群晖/威联通）与 `linux/arm64`（树莓派/ARM NAS/Mac Mini）双架构镜像。
- **浏览器扩展分发**：Tag 发布时自动运行 `wxt zip` 输出 Chrome/Edge `.zip` 与 Firefox `.xpi` 产物附带至 GitHub Releases，后续上架 Chrome Web Store 与 Edge Add-ons。
- **数据库平滑升级**：容器启动时自动执行 Drizzle `migrate()`，先自动备份当前 `navimark.db` 至 `/data/backups/pre-migrate-*.db` 再执行结构迁移，升级失败零风险。

---

## 7. 技术实施顺序（对齐 PRD 里程碑）

1. **脚手架阶段（Day 1～2）**：搭建 `pnpm + Turborepo` Monorepo，配好 Biome、Drizzle + SQLite (WAL)、Hono API 骨架、React + Vite + Tailwind + shadcn/ui、共享 Zod Schema 与 Docker 多阶段构建。
2. **Phase 1（v0.1 MVP）**：跑通认证、双 DTO 权限隔离、分组/书签/标签 CRUD、拖拽排序、元数据与 Favicon 抓取、`Cmd+K` 拼音检索 + 外部引擎、HTML/JSON 导入导出。
3. **Phase 2（v0.2 体验与 Homelab）**：落地双链路 LAN/WAN 智能探测、后台 HTTP/TCP 健康拨测、主题/毛玻璃/壁纸系统、小组件、单分组加密分享、公开页 HTML Meta 注入与 PWA 离线镜像。
4. **Phase 3（v0.3 扩展与治理）**：落地 WXT 浏览器扩展（Popup/NewTab/Omnibox）、双向增量同步与熔断机制、URL 归一化查重与死链定时巡检。
5. **Phase 4（v1.0 AI 智能）**：接入 Vercel AI SDK（BYOK）、`sqlite-vec` 混合语义搜索、AI 自动分类/摘要与批量整理向导、2FA 安全加固。
