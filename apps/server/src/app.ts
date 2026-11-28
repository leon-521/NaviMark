import fs from 'node:fs';
import path from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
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
import { injectSpaMetaTags } from './services/html-meta.service.js';

export function createApp() {
  const app = new Hono<{ Variables: AppVariables }>();

  app.onError(globalErrorHandler);

  if (env.nodeEnv !== 'test') {
    app.use('*', logger());
  }

  app.use(
    '/api/*',
    cors({
      origin: (origin) => origin || '*',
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

  // 本地持久化图标与壁纸静态托管（强缓存 + 允许扩展跨域加载：PRD 7.1）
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
      root: env.dataDir,
    }),
  );

  // 挂载认证上下文与 API v1 路由树
  app.use('/api/v1/*', optionalAuthMiddleware);
  app.route('/api/v1', apiV1Router);

  // 生产环境单容器托管前端 SPA 构建产物 + 公开页动态 OG Meta 注入 (TECH_STACK 4.1)
  const indexHtmlPath = path.join(env.webDistDir, 'index.html');
  if (fs.existsSync(env.webDistDir) && fs.existsSync(indexHtmlPath)) {
    app.use(
      '/static/*',
      serveStatic({
        root: env.webDistDir,
      }),
    );
    app.use(
      '/assets-web/*',
      serveStatic({
        root: env.webDistDir,
      }),
    );

    app.get('*', (c) => {
      const rawHtml = fs.readFileSync(indexHtmlPath, 'utf8');
      const site = readPublicSiteConfig();
      let title = `${site.siteName} — ${site.siteSubtitle}`;
      let description = site.siteSubtitle;

      // 单分组专题分享页动态注入分组标题与简介 OG Meta（严格过滤 private 分组）
      const shareMatch = c.req.path.match(/^\/s\/([^/]+)$/);
      if (shareMatch?.[1]) {
        const shared = db
          .select()
          .from(groups)
          .where(and(eq(groups.shareToken, shareMatch[1]), isNull(groups.deletedAt)))
          .get();
        if (shared && shared.visibility !== 'private') {
          title = `${shared.name} — ${site.siteName}`;
          description = shared.description || `${site.siteName} 精选书签专题分享`;
        }
      }

      const html = injectSpaMetaTags(rawHtml, { title, description });
      return c.html(html);
    });
  }

  return app;
}
