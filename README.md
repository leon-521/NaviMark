# NaviMark（星标导航）

面向个人、开发者与 Homelab 玩家的下一代智能书签导航工作台（自托管单容器、公开/私有双态、内外网双链路切换、BYOK AI 可插拔）。

## 工程目录结构

```text
bookmark/
├── apps/
│   ├── web/            # React 19 + Vite 6 + Tailwind v4 + Dexie PWA 前端与管理台
│   ├── server/         # Hono + Drizzle ORM + SQLite (WAL + FTS5) 后端与定时拨测服务
│   └── extension/      # WXT (Chrome / Edge / Firefox MV3) 跨浏览器扩展
├── packages/
│   ├── shared/         # 共享 Zod 契约（Public/Private 双 DTO 脱敏）、URL 归一化、Frecency 与内网判定
│   └── ui/             # Unslop v2.0 精密仪表台三主题设计系统 Token 与通用组件
├── docker/             # 单容器多阶段构建 Dockerfile 与 docker-compose.yml
├── design-system/      # 前端 UI 设计规范与高保真交互原型
└── docs/               # 产品需求文档 (PRD.md) 与技术栈设计方案 (TECH_STACK.md)
```

## 本地快速启动

```bash
# 1. 安装全仓依赖
pnpm install

# 2. 初始化本地 SQLite 数据库（可选，server 启动时亦会自动幂等初始化）
pnpm db:migrate

# 3. 并行启动开发环境（Server :3000 / Web :5173 / Extension HMR）
pnpm dev:server
pnpm dev:web

# 4. 代码检查、类型校验、单测与生产构建
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

## Docker 单容器自托管部署

```bash
docker compose -f docker/docker-compose.yml up -d --build
```
