import { beforeAll, describe, expect, it } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.APP_SECRET = 'test-only-32-bytes-secret-key-navimark';

describe('@navimark/server — 初始化锁定与公开/私有严格隔离集成测试', () => {
  let app: ReturnType<typeof import('../app.js')['createApp']>;

  beforeAll(async () => {
    const { bootstrapDatabase } = await import('../db/index.js');
    const { createApp } = await import('../app.js');
    await bootstrapDatabase();
    app = createApp();
  });

  it('未初始化时 /setup/status 返回 false，完成 /setup/init 后再次调用永久返回 403', async () => {
    const statusBefore = await app.request('/api/v1/setup/status');
    expect(statusBefore.status).toBe(200);
    expect(await statusBefore.json()).toEqual({
      ok: true,
      data: expect.objectContaining({ initialized: false, siteName: 'NaviMark' }),
    });

    const initRes = await app.request('/api/v1/setup/init', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'StrongPassword123!',
        siteName: 'NaviMark Lab',
        siteSubtitle: '自托管测试导航',
        siteUrl: 'https://nav.example.com',
        accessMode: 'dual',
      }),
    });
    expect(initRes.status).toBe(200);

    const statusAfter = await app.request('/api/v1/setup/status');
    expect(statusAfter.status).toBe(200);
    expect(await statusAfter.json()).toEqual({
      ok: true,
      data: {
        initialized: true,
        siteName: 'NaviMark Lab',
        siteSubtitle: '自托管测试导航',
        logoUrl: null,
        faviconUrl: null,
      },
    });

    // 二次初始化必须被 403 锁定
    const secondInit = await app.request('/api/v1/setup/init', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'attacker',
        password: 'StrongPassword123!',
      }),
    });
    expect(secondInit.status).toBe(403);
  });

  it('匿名访问 /public/bootstrap 仅返回公开分组书签，且物理剥离 urlLan 与私有 Homelab 数据', async () => {
    const res = await app.request('/api/v1/public/bootstrap');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      data: {
        groups: Array<{ name: string }>;
        bookmarks: Array<Record<string, unknown>>;
      };
    };

    expect(body.ok).toBe(true);
    // 私有分组 Homelab 核心 绝不能出现在匿名响应中
    expect(body.data.groups.map((g) => g.name)).toEqual(['开发效率']);
    expect(body.data.bookmarks.length).toBe(1);
    expect(body.data.bookmarks[0]?.title).toBe('GitHub');
    expect('urlLan' in (body.data.bookmarks[0] ?? {})).toBe(false);
    expect('notes' in (body.data.bookmarks[0] ?? {})).toBe(false);
  });

  it('登录后签发 API Token，携带 Bearer Token 访问 /workspace/bootstrap 可获取完整双链路数据', async () => {
    const loginRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'StrongPassword123!' }),
    });
    expect(loginRes.status).toBe(200);
    const setCookieHeader = loginRes.headers.get('set-cookie') ?? '';
    const sessionCookie = setCookieHeader.split(';')[0] ?? '';

    const tokenRes = await app.request('/api/v1/auth/tokens', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: sessionCookie,
      },
      body: JSON.stringify({ name: 'Chrome Extension Dev' }),
    });
    expect(tokenRes.status).toBe(200);
    const tokenJson = (await tokenRes.json()) as { data: { token: string } };
    expect(tokenJson.data.token.startsWith('nmt_')).toBe(true);

    const wsRes = await app.request('/api/v1/workspace/bootstrap', {
      headers: {
        authorization: `Bearer ${tokenJson.data.token}`,
      },
    });
    expect(wsRes.status).toBe(200);
    const wsJson = (await wsRes.json()) as {
      data: {
        groups: Array<{ name: string }>;
        bookmarks: Array<{ title: string; urlLan: string | null }>;
      };
    };
    expect(wsJson.data.groups.length).toBe(2);
    const pve = wsJson.data.bookmarks.find((b) => b.title === 'Proxmox VE');
    expect(pve?.urlLan).toBe('https://192.168.1.10:8006');
  });
});
