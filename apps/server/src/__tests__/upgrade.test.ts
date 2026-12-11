import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.APP_SECRET = 'test-only-32-bytes-secret-key-navimark';

describe('@navimark/server — 管理后台一键升级接口集成测试', () => {
  let app: ReturnType<typeof import('../app.js')['createApp']>;
  let sessionCookie = '';
  let mockServer: http.Server;
  let mockBaseUrl = '';
  let receivedAuthHeader: string | undefined;
  let mockNextStatus = 200;

  beforeAll(async () => {
    mockServer = http.createServer((req, res) => {
      receivedAuthHeader = req.headers.authorization;
      res.statusCode = mockNextStatus;
      res.setHeader('content-type', 'application/json');
      res.end(
        mockNextStatus === 200
          ? JSON.stringify({ updated: true })
          : JSON.stringify({ error: 'invalid token' }),
      );
    });
    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = mockServer.address() as AddressInfo;
    mockBaseUrl = `http://127.0.0.1:${addr.port}/v1/update`;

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
        siteName: 'Upgrade Test',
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
    process.env.UPGRADE_WEBHOOK_URL = '';
    process.env.UPGRADE_WEBHOOK_TOKEN = '';
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
  });

  it('未配置 UPGRADE_WEBHOOK_URL 时返回 400 UPGRADE_NOT_CONFIGURED', async () => {
    process.env.UPGRADE_WEBHOOK_URL = '';
    process.env.UPGRADE_WEBHOOK_TOKEN = '';

    const res = await app.request('/api/v1/ops/upgrade', {
      method: 'POST',
      headers: { cookie: sessionCookie },
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: { code: string } };
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('UPGRADE_NOT_CONFIGURED');
  });

  it('执行器拒绝令牌返回 502 后立即释放锁，校验通过时携带 Bearer Token 返回 202 并防重复触发', async () => {
    process.env.UPGRADE_WEBHOOK_URL = mockBaseUrl;
    process.env.UPGRADE_WEBHOOK_TOKEN = 'secret-upgrade-token';

    // 1. 模拟执行器 401 拒绝，应快速返回 502 且不锁定后续重试
    mockNextStatus = 401;
    const rejectRes = await app.request('/api/v1/ops/upgrade', {
      method: 'POST',
      headers: { cookie: sessionCookie },
    });
    expect(rejectRes.status).toBe(502);
    expect(receivedAuthHeader).toBe('Bearer secret-upgrade-token');

    // 2. 模拟执行器 200 接受，返回 202
    mockNextStatus = 200;
    const okRes = await app.request('/api/v1/ops/upgrade', {
      method: 'POST',
      headers: { cookie: sessionCookie },
    });
    expect(okRes.status).toBe(202);
    const okBody = (await okRes.json()) as {
      ok: boolean;
      data: { status: string; currentVersion: string; bootId?: string };
    };
    expect(okBody.ok).toBe(true);
    expect(okBody.data.status).toBe('triggered');
    expect(typeof okBody.data.bootId).toBe('string');
    expect(okBody.data.bootId?.length).toBeGreaterThan(8);

    // 3. localOnly 版本接口应直接返回本地版本、bootId 与升级状态而不触发远端请求
    const verRes = await app.request('/api/v1/ops/version?localOnly=1', {
      method: 'GET',
      headers: { cookie: sessionCookie },
    });
    expect(verRes.status).toBe(200);
    const verBody = (await verRes.json()) as {
      ok: boolean;
      data: {
        currentVersion: string;
        bootId: string;
        upgradeConfigured: boolean;
        upgradeState: { status: string };
      };
    };
    expect(verBody.ok).toBe(true);
    expect(verBody.data.bootId).toBe(okBody.data.bootId);
    expect(verBody.data.upgradeConfigured).toBe(true);
    expect(verBody.data.upgradeState.status).toBe('running');

    // 4. 短时间内重复点击应被 409 拦截
    const dupRes = await app.request('/api/v1/ops/upgrade', {
      method: 'POST',
      headers: { cookie: sessionCookie },
    });
    expect(dupRes.status).toBe(409);
  });
});
