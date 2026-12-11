import { beforeAll, describe, expect, it } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.APP_SECRET = 'test-only-32-bytes-secret-key-navimark';

describe('@navimark/server — 审查日志匿名 404 扫描降噪与清理测试', () => {
  let app: ReturnType<typeof import('../app.js')['createApp']>;
  let sessionCookie = '';

  beforeAll(async () => {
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
        siteName: 'Audit Test',
        accessMode: 'dual',
      }),
    });

    const loginRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'StrongPassword123!' }),
    });
    sessionCookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0] ?? '';

    await app.request('/api/v1/ops/logs', {
      method: 'DELETE',
      headers: { 'content-type': 'application/json', cookie: sessionCookie },
      body: JSON.stringify({ mode: 'all' }),
    });
  });

  it('忽略未登录匿名请求的 404 路由探测，但保留已登录 404 与未授权 401 告警', async () => {
    // 1. 公网扫描器常见 404 探测（GET 与 POST）不应写入审查日志
    const scanGet = await app.request('/api/v1/pods');
    expect(scanGet.status).toBe(404);
    const scanPost = await app.request('/api/v1/chat/completions', { method: 'POST' });
    expect(scanPost.status).toBe(404);

    // 2. 匿名未授权访问受保护路由（401）必须保留审计告警
    const unauthRes = await app.request('/api/v1/workspace/bootstrap');
    expect(unauthRes.status).toBe(401);

    // 3. 已登录用户误触不存在的接口（404）仍需记录便于排查
    const authed404 = await app.request('/api/v1/nonexistent-debug-route', {
      headers: { cookie: sessionCookie },
    });
    expect(authed404.status).toBe(404);

    const logsRes = await app.request('/api/v1/ops/logs?limit=50', {
      headers: { cookie: sessionCookie },
    });
    expect(logsRes.status).toBe(200);
    const body = (await logsRes.json()) as {
      data: { items: Array<{ path: string; statusCode: number; actor: string }> };
    };
    const paths = body.data.items.map((item) => item.path);

    expect(paths).not.toContain('/api/v1/pods');
    expect(paths).not.toContain('/api/v1/chat/completions');
    expect(paths).toContain('/api/v1/workspace/bootstrap');
    expect(paths).toContain('/api/v1/nonexistent-debug-route');
  });

  it('支持通过 scanner_404 模式一键清理历史匿名 404 扫描日志且不影响其他日志', async () => {
    const { writeAuditLog } = await import('../services/audit-log.service.js');
    writeAuditLog({
      level: 'warn',
      category: 'system',
      action: 'http.get',
      message: 'GET /env失败：API 路由不存在',
      actor: 'anonymous',
      method: 'GET',
      path: '/api/v1/env',
      statusCode: 404,
    });

    const delRes = await app.request('/api/v1/ops/logs', {
      method: 'DELETE',
      headers: { 'content-type': 'application/json', cookie: sessionCookie },
      body: JSON.stringify({ mode: 'scanner_404' }),
    });
    expect(delRes.status).toBe(200);

    const logsRes = await app.request('/api/v1/ops/logs?limit=50', {
      headers: { cookie: sessionCookie },
    });
    const body = (await logsRes.json()) as {
      data: { items: Array<{ path: string; statusCode: number; actor: string }> };
    };

    expect(body.data.items.some((i) => i.path === '/api/v1/env')).toBe(false);
    expect(body.data.items.some((i) => i.path === '/api/v1/workspace/bootstrap')).toBe(true);
    expect(body.data.items.some((i) => i.path === '/api/v1/nonexistent-debug-route')).toBe(true);
  });
});
