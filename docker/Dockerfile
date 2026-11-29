# ==============================================================================
# NaviMark Multi-Stage Single-Container Dockerfile (TECH_STACK 6.1 & 6.2)
# 打包 Hono 后端 + React/Vite 前端静态产物 + SQLite WAL 原生绑定，常态内存 < 150MB
# ==============================================================================
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@10.6.5 --activate
WORKDIR /workspace

# 1. 安装依赖层（充分利用 Docker Layer 缓存；仅复制服务端与前端构建所需清单）
FROM base AS deps
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ wget ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml turbo.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY packages/ui/package.json ./packages/ui/package.json
COPY apps/server/package.json ./apps/server/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY apps/extension/package.json ./apps/extension/package.json
COPY apps/extension/wxt.config.ts ./apps/extension/wxt.config.ts
RUN pnpm install --frozen-lockfile --ignore-scripts=false

# 2. 构建前端静态资源与后端 ESM 产物
FROM deps AS builder
COPY . .
RUN pnpm --filter @navimark/web build && pnpm --filter @navimark/server build
RUN pnpm --filter @navimark/server --prod --legacy deploy /prod/server

# 3. 极简生产运行镜像
FROM node:22-bookworm-slim AS runner
RUN apt-get update && apt-get install -y --no-install-recommends wget ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app/server

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV DATA_DIR=/data
ENV WEB_DIST_DIR=/app/web-dist
ENV COOKIE_SECURE=auto
ENV TRUST_PROXY=false

COPY --from=builder /prod/server /app/server
COPY --from=builder /workspace/apps/server/dist /app/server/dist
COPY --from=builder /workspace/apps/server/drizzle /app/server/drizzle
COPY --from=builder /workspace/apps/web/dist /app/web-dist

RUN mkdir -p /data/assets/favicons /data/assets/wallpapers /data/backups
VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/healthz || exit 1

CMD ["node", "dist/index.js"]
