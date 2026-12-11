import fs from 'node:fs';
import path from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { API_ERROR_CODES } from '@navimark/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { apiV1Router } from './api/index.js';
import { readPublicSiteConfig } from './api/public.routes.js';
import { env } from './config/env.js';
import { db } from './db/index.js';
import { groups } from './db/schema.js';
import { type AppVariables, optionalAuthMiddleware } from './middleware/auth.js';
import { globalErrorHandler } from './middleware/security.js';
import { auditTrailMiddleware } from './services/audit-log.service.js';
import { injectSpaMetaTags } from './services/html-meta.service.js';

function isAllowedCorsOrigin(
  origin: string | undefined,
  requestHost: string | undefined,
): string | null {
  if (!origin) return null;
  // 允许浏览器扩展（Chrome/Edge/Firefox）跨域携带 Bearer Token 访问
  if (origin.startsWith('chrome-extension://') || origin.startsWith('moz-extension://')) {
    return origin;
  }
  if (env.corsOrigins.includes(origin)) {
    return origin;
  }
  try {
    const parsedOrigin = new URL(origin);
    // 允许同源请求与开发态 localhost/127.0.0.1
    if (requestHost && parsedOrigin.host === requestHost) {
      return origin;
    }
    if (
      env.nodeEnv !== 'production' &&
      (parsedOrigin.hostname === 'localhost' || parsedOrigin.hostname === '127.0.0.1')
    ) {
      return origin;
    }
    const siteUrl = readPublicSiteConfig().siteUrl;
    if (siteUrl) {
      const parsedSite = new URL(siteUrl);
      if (parsedSite.origin === parsedOrigin.origin) {
        return origin;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function createApp() {
  const app = new Hono<{ Variables: AppVariables }>();

  app.onError(globalErrorHandler);

  if (env.nodeEnv !== 'test') {
    app.use('*', logger());
  }

  app.use(
    '/api/*',
    cors({
      origin: (origin, c) => isAllowedCorsOrigin(origin, c.req.header('host')) ?? '',
      credentials: true,
    }),
  );

  // 容器健康探针路由 (TECH_STACK 6.2)
  app.get('/api/healthz', (c) =>
    c.json({
      ok: true,
      service: 'navimark-server',
      timestamp: new Date().toISOString(),
    }),
  );

  // 本地持久化图标与壁纸静态托管（仅暴露 data/assets 子目录，不暴露 DATA_DIR 根路径中的数据库与备份）
  const assetsRoot = path.join(env.dataDir, 'assets');
  app.use('/assets/*', async (c, next) => {
    await next();
    c.header('Access-Control-Allow-Origin', '*');
    c.header('Cross-Origin-Resource-Policy', 'cross-origin');
    if (c.res.status === 200) {
      c.header('Cache-Control', 'public, max-age=2592000, immutable');
    }
  });
  app.use(
    '/assets/*',
    serveStatic({
      root: assetsRoot,
      rewriteRequestPath: (p) => p.replace(/^\/assets/, ''),
    }),
  );
  // 未命中的 /assets/* 直接返回 404，防止落入下方 SPA 兜底返回 HTML
  app.all('/assets/*', (c) => c.text('Asset Not Found', 404));

  // 挂载认证上下文、操作审查/错误日志中间件与 API v1 路由树
  app.use('/api/v1/*', optionalAuthMiddleware);
  app.use('/api/v1/*', auditTrailMiddleware);
  app.route('/api/v1', apiV1Router);
  // 未命中的 /api/* 返回 JSON 404，防止落入 SPA 兜底返回 200 HTML
  app.all('/api/*', (c) =>
    c.json(
      { ok: false, error: { code: API_ERROR_CODES.NOT_FOUND, message: 'API 路由不存在' } },
      404,
    ),
  );

  // 生产环境单容器托管前端 SPA 构建产物 + 公开页动态 OG Meta 注入 (TECH_STACK 4.1)
  const indexHtmlPath = path.join(env.webDistDir, 'index.html');
  if (fs.existsSync(env.webDistDir) && fs.existsSync(indexHtmlPath)) {
    const cachedIndexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
    const webStatic = serveStatic({
      root: env.webDistDir,
    });

    // 静态托管全部前端构建产物（包括 /assets-web/* 与 VitePWA 根目录文件 /sw.js, /registerSW.js, /manifest.webmanifest, /workbox-*.js）
    // 跳过 `/` 与 `/index.html`，交由下方 SPA 兜底路由统一注入动态站名与专题 OG Meta
    app.use('*', async (c, next) => {
      if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
        return next();
      }
      const reqPath = c.req.path;
      if (
        reqPath === '/' ||
        reqPath === '/index.html' ||
        reqPath.startsWith('/api/') ||
        reqPath.startsWith('/assets/')
      ) {
        return next();
      }
      return webStatic(c, next);
    });

    app.get('*', (c) => {
      const site = readPublicSiteConfig();
      let title = `${site.siteName} — ${site.siteSubtitle}`;
      let description = site.siteSubtitle;

      // 单分组专题分享页动态注入分组标题与简介 OG Meta（严格过滤 private、已过期、纯私有站点及加密分享）
      const shareMatch = c.req.path.match(/^\/s\/([^/]+)$/);
      if (shareMatch?.[1] && site.accessMode !== 'private_only') {
        const nowIso = new Date().toISOString();
        const shared = db
          .select()
          .from(groups)
          .where(and(eq(groups.shareToken, shareMatch[1]), isNull(groups.deletedAt)))
          .get();
        const isExpired = Boolean(shared?.shareExpiresAt && shared.shareExpiresAt < nowIso);
        const parentAccessible = (() => {
          if (!shared?.parentId) return true;
          const parent = db
            .select({ visibility: groups.visibility })
            .from(groups)
            .where(and(eq(groups.id, shared.parentId), isNull(groups.deletedAt)))
            .get();
          return Boolean(parent && parent.visibility !== 'private');
        })();
        if (
          shared &&
          shared.visibility !== 'private' &&
          parentAccessible &&
          !isExpired &&
          !shared.sharePasswordHash
        ) {
          title = `${shared.name} — ${site.siteName}`;
          description = shared.description || `${site.siteName} 精选书签专题分享`;
        }
      }

      const html = injectSpaMetaTags(cachedIndexHtml, {
        title,
        description,
        faviconUrl: site.faviconUrl ?? site.logoUrl,
      });
      return c.html(html);
    });
  }

  return app;
}
