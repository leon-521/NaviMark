import { beforeAll, describe, expect, it } from 'vitest';
import {
  evaluateHealthWithDebounce,
  resetHealthFailureStreaks,
} from '../services/health-checker.service.js';
import { injectSpaMetaTags } from '../services/html-meta.service.js';

process.env.NODE_ENV = 'test';
process.env.APP_SECRET = 'test-only-32-bytes-secret-key-navimark-phase2';

describe('@navimark/server — Phase 2 Homelab 拨测防抖、加密分享、Meta 注入与备份测试', () => {
  let app: ReturnType<typeof import('../app.js')['createApp']>;
  let ownerCookie = '';

  beforeAll(async () => {
    const dbMod = await import('../db/index.js');
    const appMod = await import('../app.js');
    await dbMod.bootstrapDatabase();
    app = appMod.createApp();

    await app.request('/api/v1/setup/init', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'Phase2Password123!',
        siteName: 'NaviMark Homelab',
      }),
    });

    const loginRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'Phase2Password123!' }),
    });
    ownerCookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  });

  it('健康拨测防抖：单次失败降级为 degraded，连续失败 2 次才标红 down，恢复 up 后清零计数', () => {
    resetHealthFailureStreaks();
    const first = evaluateHealthWithDebounce(
      'bm_nas',
      { status: 'down', latencyMs: null },
      'up',
      2,
    );
    expect(first.status).toBe('degraded');

    const second = evaluateHealthWithDebounce(
      'bm_nas',
      { status: 'down', latencyMs: null },
      'degraded',
      2,
    );
    expect(second.status).toBe('down');

    const recovered = evaluateHealthWithDebounce(
      'bm_nas',
      { status: 'up', latencyMs: 12 },
      'down',
      2,
    );
    expect(recovered.status).toBe('up');
    expect(recovered.latencyMs).toBe(12);

    const nextSingleFail = evaluateHealthWithDebounce(
      'bm_nas',
      { status: 'down', latencyMs: null },
      'up',
      2,
    );
    expect(nextSingleFail.status).toBe('degraded');
  });

  it('公开页轻量 HTML Meta 注入正确转义并写入 title 与 og:* 标签', () => {
    const template = '<html><head><title>Default</title></head><body></body></html>';
    const injected = injectSpaMetaTags(template, {
      title: '设计工具 <精选>',
      description: '自托管 "NaviMark" 专题',
    });
    expect(injected).toContain('<title>设计工具 &lt;精选&gt;</title>');
    expect(injected).toContain('property="og:title" content="设计工具 &lt;精选&gt;"');
    expect(injected).toContain(
      'property="og:description" content="自托管 &quot;NaviMark&quot; 专题"',
    );
  });

  it('单分组加密分享：未解锁返回 403 -> 错误密码拒绝 -> 正确密码解锁后返回脱敏书签且无 urlLan', async () => {
    const grpRes = await app.request('/api/v1/workspace/groups', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: ownerCookie },
      body: JSON.stringify({ name: '团队内部资料', visibility: 'unlisted' }),
    });
    const grp = ((await grpRes.json()) as { data: { id: string } }).data;

    await app.request('/api/v1/workspace/bookmarks', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: ownerCookie },
      body: JSON.stringify({
        groupId: grp.id,
        title: '内部 Wiki',
        urlWan: 'https://wiki.example.com',
        urlLan: 'http://192.168.10.20:3000',
        visibility: 'inherit',
      }),
    });

    const shareCfgRes = await app.request(`/api/v1/workspace/groups/${grp.id}/share`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: ownerCookie },
      body: JSON.stringify({
        enabled: true,
        password: 'team-secret-2026',
      }),
    });
    expect(shareCfgRes.status).toBe(200);
    const sharedGroup = (
      (await shareCfgRes.json()) as { data: { shareToken: string; hasSharePassword: boolean } }
    ).data;
    expect(sharedGroup.hasSharePassword).toBe(true);

    // 匿名未解锁访问应返回 403 SHARE_PASSWORD_REQUIRED
    const lockedRes = await app.request(`/api/v1/public/share/${sharedGroup.shareToken}`);
    expect(lockedRes.status).toBe(403);
    const lockedBody = (await lockedRes.json()) as { error: { code: string } };
    expect(lockedBody.error.code).toBe('SHARE_PASSWORD_REQUIRED');

    // 错误密码被拒
    const wrongRes = await app.request(`/api/v1/public/share/${sharedGroup.shareToken}/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'wrong-password' }),
    });
    expect(wrongRes.status).toBe(403);

    // 正确密码签发解锁 Cookie
    const unlockRes = await app.request(`/api/v1/public/share/${sharedGroup.shareToken}/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'team-secret-2026' }),
    });
    expect(unlockRes.status).toBe(200);
    const unlockCookie = (unlockRes.headers.get('set-cookie') ?? '').split(';')[0] ?? '';

    const okRes = await app.request(`/api/v1/public/share/${sharedGroup.shareToken}`, {
      headers: { cookie: unlockCookie },
    });
    expect(okRes.status).toBe(200);
    const okData = (await okRes.json()) as {
      data: { bookmarks: Array<Record<string, unknown>> };
    };
    expect(okData.data.bookmarks.length).toBe(1);
    expect('urlLan' in (okData.data.bookmarks[0] ?? {})).toBe(false);

    // 设置过去时间为过期时间后应返回 404
    await app.request(`/api/v1/workspace/groups/${grp.id}/share`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: ownerCookie },
      body: JSON.stringify({
        enabled: true,
        expiresAt: '2020-01-01T00:00:00.000Z',
      }),
    });
    const expiredRes = await app.request(`/api/v1/public/share/${sharedGroup.shareToken}`, {
      headers: { cookie: unlockCookie },
    });
    expect(expiredRes.status).toBe(404);
  });

  it('待办小组件 CRUD、外观与 Homelab 网络设置持久化正常', async () => {
    const createTodo = await app.request('/api/v1/todos', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: ownerCookie },
      body: JSON.stringify({ content: '检查 NAS UPS 电量' }),
    });
    expect(createTodo.status).toBe(201);
    const todo = ((await createTodo.json()) as { data: { id: string } }).data;

    const patchTodo = await app.request(`/api/v1/todos/${todo.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: ownerCookie },
      body: JSON.stringify({ isCompleted: true }),
    });
    expect(patchTodo.status).toBe(200);

    const apRes = await app.request('/api/v1/ops/settings/appearance', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: ownerCookie },
      body: JSON.stringify({
        wallpaperType: 'mesh',
        accentColor: '#3b82f6',
        glassBlurPx: 20,
        cardRadiusPx: 14,
        weatherCity: 'Beijing',
      }),
    });
    expect(apRes.status).toBe(200);

    const hlRes = await app.request('/api/v1/ops/settings/homelab', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: ownerCookie },
      body: JSON.stringify({
        probeUrl: 'https://lan.home.arpa/api/healthz',
        probeTimeoutMs: 600,
        healthCheckIntervalMin: 1,
        failureThreshold: 3,
      }),
    });
    expect(hlRes.status).toBe(200);

    const pubBootstrap = await app.request('/api/v1/public/bootstrap');
    const pubJson = (await pubBootstrap.json()) as {
      data: { appearance: { accentColor: string; weatherCity: string } };
    };
    expect(pubJson.data.appearance.accentColor).toBe('#3b82f6');
    expect(pubJson.data.appearance.weatherCity).toBe('Beijing');
  });
});
