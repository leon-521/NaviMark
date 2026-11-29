# syntax=docker/dockerfile:1.7
# ==============================================================================
# NaviMark Multi-Stage Single-Container Dockerfile (TECH_STACK 6.1 & 6.2)
# 打包 Hono 后端 + React/Vite 前端静态产物 + SQLite WAL 原生绑定，常态内存 < 150MB
# ==============================================================================
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PNPM_STORE_DIR="/pnpm/store"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@10.6.5 --activate
WORKDIR /workspace

# 1. 构建期依赖层（仅安装 web 与 server 及其共享依赖，跳过浏览器扩展 wxt prepare 与 @parcel/watcher）
FROM base AS deps
ARG TARGETARCH
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ wget ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml turbo.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY packages/ui/package.json ./packages/ui/package.json
COPY apps/server/package.json ./apps/server/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY apps/extension/package.json ./apps/extension/package.json
RUN --mount=type=cache,id=pnpm-${TARGETARCH},target=/pnpm/store \
    pnpm install --frozen-lockfile --filter @navimark/web... --filter @navimark/server...

# 2. 构建前端静态资源与后端 ESM 产物
FROM deps AS builder
COPY . .
RUN pnpm --filter @navimark/web build && pnpm --filter @navimark/server build

# 3. 精简生产运行时依赖层（避开 pnpm 10 deploy catalog 兼容问题，仅安装 server 生产依赖）
FROM base AS prod-deps
ARG TARGETARCH
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ wget ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY packages/ui/package.json ./packages/ui/package.json
COPY apps/server/package.json ./apps/server/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY apps/extension/package.json ./apps/extension/package.json
RUN --mount=type=cache,id=pnpm-${TARGETARCH},target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter @navimark/server...

# 4. 极简生产运行镜像
FROM node:22-bookworm-slim AS runner
RUN apt-get update && apt-get install -y --no-install-recommends wget ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV DATA_DIR=/data
ENV WEB_DIST_DIR=/app/web-dist
ENV COOKIE_SECURE=auto
ENV TRUST_PROXY=false

COPY --from=prod-deps /workspace/package.json /workspace/pnpm-workspace.yaml ./
COPY --from=prod-deps /workspace/node_modules ./node_modules
COPY --from=prod-deps /workspace/apps/server/package.json ./apps/server/package.json
COPY --from=prod-deps /workspace/apps/server/node_modules ./apps/server/node_modules
COPY --from=builder /workspace/apps/server/dist ./apps/server/dist
COPY --from=builder /workspace/apps/server/drizzle ./apps/server/drizzle
COPY --from=builder /workspace/apps/web/dist ./web-dist

WORKDIR /app/apps/server
RUN mkdir -p /data/assets/favicons /data/assets/wallpapers /data/backups
VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/healthz || exit 1

CMD ["node", "dist/index.js"]
