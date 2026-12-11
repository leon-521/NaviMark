import crypto from 'node:crypto';
import { API_ERROR_CODES, SetupInitInputSchema, normalizeUrl } from '@navimark/shared';
import { count } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/index.js';
import { bookmarks, groups, systemSettings, users } from '../db/schema.js';
import type { AppVariables } from '../middleware/auth.js';
import { rateLimitMiddleware } from '../middleware/security.js';
import { hashPassword } from '../services/crypto.service.js';
import { readPublicSiteConfig } from './public.routes.js';

export const setupRoutes = new Hono<{ Variables: AppVariables }>();

function isInitialized(): boolean {
  const row = db.select({ value: count() }).from(users).get();
  return (row?.value ?? 0) > 0;
}

setupRoutes.get('/status', (c) => {
  const site = readPublicSiteConfig();
  return c.json({
    ok: true,
    data: {
      initialized: isInitialized(),
      siteName: site.siteName,
      siteSubtitle: site.siteSubtitle,
      logoUrl: site.logoUrl,
      faviconUrl: site.faviconUrl,
    },
  });
});

setupRoutes.post('/init', rateLimitMiddleware({ max: 10, windowMs: 60_000 }), async (c) => {
  // 安全锁定：一旦存在管理员账号，永久返回 403 (PRD 3.6.1)
  if (isInitialized()) {
    return c.json(
      {
        ok: false,
        error: {
          code: API_ERROR_CODES.SETUP_LOCKED,
          message: '系统已完成初始化，初始化接口已永久锁定',
        },
      },
      403,
    );
  }

  const body = SetupInitInputSchema.parse(await c.req.json());
  const now = new Date().toISOString();
  const passwordHash = await hashPassword(body.password);
  const adminId = `usr_${crypto.randomUUID()}`;

  db.insert(users)
    .values({
      id: adminId,
      username: body.username,
      passwordHash,
      createdAt: now,
    })
    .run();

  db.insert(systemSettings)
    .values({
      key: 'site_config',
      valueJson: JSON.stringify({
        siteName: body.siteName,
        siteSubtitle: body.siteSubtitle,
        siteUrl: body.siteUrl,
        accessMode: body.accessMode,
        defaultTheme: 'dark',
        defaultViewMode: 'card',
      }),
      isEncrypted: false,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: {
        valueJson: JSON.stringify({
          siteName: body.siteName,
          siteSubtitle: body.siteSubtitle,
          siteUrl: body.siteUrl,
          accessMode: body.accessMode,
          defaultTheme: 'dark',
          defaultViewMode: 'card',
        }),
        updatedAt: now,
      },
    })
    .run();

  // 初始化默认示例分组（1 个公开分组 + 1 个私有 Homelab 分组），开箱即可体验双态架构
  const devGroupId = `grp_${crypto.randomUUID()}`;
  const labGroupId = `grp_${crypto.randomUUID()}`;

  db.insert(groups)
    .values([
      {
        id: devGroupId,
        parentId: null,
        name: '开发效率',
        icon: 'terminal',
        description: '高频工程文档与开源工具',
        sortOrder: 0,
        visibility: 'public',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: labGroupId,
        parentId: null,
        name: 'Homelab 核心',
        icon: 'server',
        description: '家庭实验室与内网自托管服务',
        sortOrder: 1,
        visibility: 'private',
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  db.insert(bookmarks)
    .values([
      {
        id: `bm_${crypto.randomUUID()}`,
        groupId: devGroupId,
        title: 'GitHub',
        urlWan: 'https://github.com',
        urlLan: null,
        normalizedUrl: normalizeUrl('https://github.com'),
        description: '全球开源代码托管与协作平台',
        iconType: 'letter',
        iconValue: 'G',
        visibility: 'inherit',
        isPinned: true,
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: `bm_${crypto.randomUUID()}`,
        groupId: labGroupId,
        title: 'Proxmox VE',
        urlWan: 'https://pve.example.com',
        urlLan: 'https://192.168.1.10:8006',
        normalizedUrl: normalizeUrl('https://pve.example.com'),
        description: '虚拟化宿主机集群控制台',
        notes: '内网直连延迟最低',
        iconType: 'letter',
        iconValue: 'P',
        visibility: 'private',
        isPinned: true,
        sortOrder: 1,
        healthCheckEnabled: true,
        healthCheckType: 'http',
        healthIgnoreSsl: true,
        healthStatus: 'up',
        healthLatencyMs: 8,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  return c.json({
    ok: true,
    data: { userId: adminId, username: body.username },
  });
});
