import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseImportContent } from '../services/importer.service.js';

process.env.NODE_ENV = 'test';
process.env.APP_SECRET = 'test-only-32-bytes-secret-key-navimark';

describe('@navimark/server — 竞品导入、备份恢复与站点品牌配置集成测试', () => {
  let app: ReturnType<typeof import('../app.js')['createApp']>;
  let sessionCookie = '';
  let tmpBackupDir = '';
  let originalBackupsDir = '';

  beforeAll(async () => {
    const { env } = await import('../config/env.js');
    tmpBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'navimark-backup-test-'));
    originalBackupsDir = env.backupsDir;
    env.backupsDir = tmpBackupDir;

    const { bootstrapDatabase } = await import('../db/index.js');
    const { createApp } = await import('../app.js');
    await bootstrapDatabase();
    app = createApp();

    await app.request('/api/v1/setup/init', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'StrongPassword123!',
        siteName: 'Brand Lab',
        accessMode: 'dual',
      }),
    });

    const loginRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'StrongPassword123!' }),
    });
    sessionCookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  });

  afterAll(async () => {
    const { env } = await import('../config/env.js');
    env.backupsDir = originalBackupsDir;
    if (tmpBackupDir && fs.existsSync(tmpBackupDir)) {
      fs.rmSync(tmpBackupDir, { recursive: true, force: true });
    }
  });

  it('自动识别并解析 Raindrop CSV、Sun-Panel JSON（含双链路）与 Pintree JSON', () => {
    const raindropCsv = [
      'id,title,note,excerpt,url,tags,created,cover,highlights,folder',
      '1,"React, Docs <a href=x>","私有笔记","官方文档",https://react.dev,"前端, UI",2026-01-01,,,"开发/前端"',
    ].join('\n');
    const rd = parseImportContent(raindropCsv, 'auto');
    expect(rd.detectedFormat).toBe('raindrop_csv');
    expect(rd.bookmarks).toHaveLength(1);
    expect(rd.bookmarks[0]?.title).toBe('React, Docs <a href=x>');
    expect(rd.bookmarks[0]?.parentGroupName).toBe('开发');
    expect(rd.bookmarks[0]?.groupName).toBe('前端');
    expect(rd.bookmarks[0]?.tags).toEqual(['前端', 'UI']);

    const sunPanelJson = JSON.stringify({
      icons: [
        {
          title: 'NAS 核心',
          children: [
            {
              title: '群晖 DSM',
              url: 'https://nas.example.com',
              lanUrl: 'http://192.168.1.10:5000',
              description: '家庭存储',
            },
          ],
        },
      ],
    });
    const sp = parseImportContent(sunPanelJson, 'auto');
    expect(sp.detectedFormat).toBe('sunpanel_json');
    expect(sp.bookmarks[0]?.urlWan).toBe('https://nas.example.com');
    expect(sp.bookmarks[0]?.urlLan).toBe('http://192.168.1.10:5000');

    const pintreeJson = JSON.stringify([
      {
        type: 'folder',
        title: 'AI 工具',
        children: [
          {
            type: 'folder',
            title: '对话',
            children: [
              {
                type: 'link',
                title: 'Claude',
                url: 'https://claude.ai',
              },
            ],
          },
        ],
      },
    ]);
    const pt = parseImportContent(pintreeJson, 'auto');
    expect(pt.detectedFormat).toBe('pintree_json');
    expect(pt.bookmarks[0]?.parentGroupName).toBe('AI 工具');
    expect(pt.bookmarks[0]?.groupName).toBe('对话');
  });

  it('支持保存站点 Logo、Favicon 与含 mailto 的社交链接并在公开启动态同步返回', async () => {
    const putRes = await app.request('/api/v1/ops/settings/site', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: sessionCookie },
      body: JSON.stringify({
        siteName: 'StarMark',
        siteSubtitle: '极简导航',
        siteUrl: 'https://nav.example.com',
        logoUrl: '/assets/favicons/custom-logo.webp',
        faviconUrl: '/assets/favicons/custom-favicon.webp',
        accessMode: 'dual',
        defaultTheme: 'dark',
        defaultViewMode: 'card',
        footerText: '© 2026 StarMark',
        icpNumber: '',
        extensionDownloadUrl: '',
        socialLinks: [
          { label: 'GitHub', url: 'https://github.com/leon-521/NaviMark' },
          { label: 'Email', url: 'mailto:hello@example.com' },
        ],
      }),
    });
    expect(putRes.status).toBe(200);

    const statusRes = await app.request('/api/v1/setup/status');
    const statusJson = (await statusRes.json()) as {
      data: { logoUrl: string | null; faviconUrl: string | null };
    };
    expect(statusJson.data.logoUrl).toBe('/assets/favicons/custom-logo.webp');
    expect(statusJson.data.faviconUrl).toBe('/assets/favicons/custom-favicon.webp');
  });

  it('支持配置备份保留份数并从 SQLite 快照原子恢复数据', async () => {
    const cfgRes = await app.request('/api/v1/backups/config', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: sessionCookie },
      body: JSON.stringify({ retentionCount: 12 }),
    });
    expect(cfgRes.status).toBe(200);

    const getCfgRes = await app.request('/api/v1/backups/config', {
      headers: { cookie: sessionCookie },
    });
    const cfgBody = (await getCfgRes.json()) as { data: { retentionCount: number } };
    expect(cfgBody.data.retentionCount).toBe(12);

    // 1. 先创建一条待验证书签并生成快照
    const createRes = await app.request('/api/v1/workspace/bookmarks', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: sessionCookie },
      body: JSON.stringify({
        title: 'Before Restore Bookmark',
        urlWan: 'https://before-restore.example.com',
      }),
    });
    expect(createRes.status).toBe(201);
    const createdBm = ((await createRes.json()) as { data: { id: string } }).data;

    const snapRes = await app.request('/api/v1/backups/trigger', {
      method: 'POST',
      headers: { cookie: sessionCookie },
    });
    expect(snapRes.status).toBe(201);
    const snap = ((await snapRes.json()) as { data: { filename: string } }).data;

    // 2. 彻底删除该书签
    const delRes = await app.request(`/api/v1/workspace/bookmarks/${createdBm.id}?permanent=true`, {
      method: 'DELETE',
      headers: { cookie: sessionCookie },
    });
    expect(delRes.status).toBe(200);

    // 3. 从快照一键恢复，书签应完整回归
    const restoreRes = await app.request(
      `/api/v1/backups/${encodeURIComponent(snap.filename)}/restore`,
      {
        method: 'POST',
        headers: { cookie: sessionCookie },
      },
    );
    expect(restoreRes.status).toBe(200);

    const wsRes = await app.request('/api/v1/workspace/bootstrap', {
      headers: { cookie: sessionCookie },
    });
    const wsBody = (await wsRes.json()) as { data: { bookmarks: Array<{ title: string }> } };
    expect(wsBody.data.bookmarks.some((b) => b.title === 'Before Restore Bookmark')).toBe(true);
  });

  it('支持配置异常告警通道并通过本地 Mock Webhook 验证测试推送', async () => {
    let receivedAuth = '';
    let receivedBody = '';
    const server = http.createServer((req, res) => {
      receivedAuth = req.headers.authorization ?? '';
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        receivedBody = Buffer.concat(chunks).toString('utf8');
        res.statusCode = 200;
        res.end('ok');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;

    try {
      const saveRes = await app.request('/api/v1/ops/settings/notifications', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: sessionCookie },
        body: JSON.stringify({
          enabled: true,
          channel: 'webhook',
          webhookUrl: `http://127.0.0.1:${addr.port}/notify`,
          secretOrToken: 'notify-secret-token-999',
          events: {
            healthDown: true,
            authFailure: true,
            newVersion: false,
            backupFailure: true,
          },
        }),
      });
      expect(saveRes.status).toBe(200);
      const savedJson = (await saveRes.json()) as {
        data: { hasSecretOrToken: boolean; secretPreview: string };
      };
      expect(savedJson.data.hasSecretOrToken).toBe(true);
      expect(savedJson.data.secretPreview).not.toContain('notify-secret-token-999');

      const testRes = await app.request('/api/v1/ops/notifications/test', {
        method: 'POST',
        headers: { cookie: sessionCookie },
      });
      expect(testRes.status).toBe(200);
      expect(receivedAuth).toBe('Bearer notify-secret-token-999');
      expect(receivedBody).toContain('通知推送测试成功');

      // 切换通道且未传新密钥时必须自动清除旧通道密钥，防止跨通道泄漏
      const switchRes = await app.request('/api/v1/ops/settings/notifications', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: sessionCookie },
        body: JSON.stringify({
          enabled: true,
          channel: 'feishu',
          webhookUrl: `http://127.0.0.1:${addr.port}/notify`,
          events: {
            healthDown: true,
            authFailure: true,
            newVersion: false,
            backupFailure: true,
          },
        }),
      });
      expect(switchRes.status).toBe(200);
      const switched = (await switchRes.json()) as { data: { hasSecretOrToken: boolean } };
      expect(switched.data.hasSecretOrToken).toBe(false);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('吃灰书签接口精准筛选长期未访问书签并输出高频访问排行', async () => {
    const { db } = await import('../db/index.js');
    const { bookmarks } = await import('../db/schema.js');

    const createRes = await app.request('/api/v1/workspace/bookmarks', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: sessionCookie },
      body: JSON.stringify({
        title: 'Old Dusty Docs',
        urlWan: 'https://dusty-old-docs.example.com',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = ((await createRes.json()) as { data: { id: string } }).data;

    // 模拟 200 天前创建且从未访问
    const oldIso = new Date(Date.now() - 200 * 86_400_000).toISOString();
    db.update(bookmarks).set({ createdAt: oldIso }).where(eq(bookmarks.id, created.id)).run();

    const staleRes = await app.request('/api/v1/governance/stale?days=90', {
      headers: { cookie: sessionCookie },
    });
    expect(staleRes.status).toBe(200);
    const staleBody = (await staleRes.json()) as {
      data: {
        totalStale: number;
        items: Array<{
          bookmark: { id: string; title: string };
          idleDays: number;
          neverVisited: boolean;
        }>;
      };
    };
    const match = staleBody.data.items.find((i) => i.bookmark.id === created.id);
    expect(match).toBeDefined();
    expect(match?.neverVisited).toBe(true);
    expect(match?.idleDays).toBeGreaterThanOrEqual(199);
  });
});
