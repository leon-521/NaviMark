import { authenticator } from 'otplib';
import { beforeAll, describe, expect, it } from 'vitest';
import { computeRrfFusion, cosineSimilarity } from '../services/ai-engine.service.js';
import { parseTelemetryPayload } from '../services/homelab-telemetry.service.js';

process.env.NODE_ENV = 'test';
process.env.APP_SECRET = 'test-only-32-bytes-secret-key-navimark-phase4';

describe('@navimark/server — Phase 4 BYOK AI 降级/RRF/批量回滚、遥测、TOTP 2FA 与 OpenAPI 测试', () => {
  let app: ReturnType<typeof import('../app.js')['createApp']>;
  let cookie = '';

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
        password: 'Phase4Password123!',
        siteName: 'NaviMark v1.0',
      }),
    });

    const loginRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'Phase4Password123!' }),
    });
    cookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  });

  it('未配置 BYOK API Key 时零报错隐藏：/ai/status 返回 configured=false 且 /ai/classify 返回 400', async () => {
    const statusRes = await app.request('/api/v1/ai/status', { headers: { cookie } });
    expect(statusRes.status).toBe(200);
    const statusData = ((await statusRes.json()) as { data: { configured: boolean } }).data;
    expect(statusData.configured).toBe(false);

    const classifyRes = await app.request('/api/v1/ai/classify', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ url: 'https://lucide.dev', title: 'Lucide' }),
    });
    expect(classifyRes.status).toBe(400);
    const err = (await classifyRes.json()) as { error: { code: string } };
    expect(err.error.code).toBe('AI_NOT_CONFIGURED');
  });

  it('RRF 倒数排名融合与余弦相似度精准融合 FTS5 与语义召回结果', () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 5);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 5);

    const fused = computeRrfFusion(['bm_a', 'bm_b', 'bm_c'], ['bm_b', 'bm_d', 'bm_a']);
    // bm_b 同时在 FTS 第 2 与 向量第 1 命中，应排首位且标记 hybrid
    expect(fused[0]?.bookmarkId).toBe('bm_b');
    expect(fused[0]?.matchedBy).toBe('hybrid');
    expect(fused.find((f) => f.bookmarkId === 'bm_d')?.matchedBy).toBe('semantic');
  });

  it('存量书签 AI 批量整理提交后支持一键单次回滚，精确恢复原分组、原标签与摘要', async () => {
    const createRes = await app.request('/api/v1/workspace/bookmarks', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        groupId: null,
        title: 'qBittorrent WebUI',
        urlWan: 'https://qb.example.com',
        tagNames: ['原始标签'],
      }),
    });
    const bm = ((await createRes.json()) as { data: { id: string } }).data;

    // 提交批量整理
    const commitRes = await app.request('/api/v1/ai/batch-organize/commit', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        changes: [
          {
            bookmarkId: bm.id,
            targetGroupName: 'AI推荐下载工具',
            addTags: ['BT下载', '自托管'],
            summary: '开源高效的家庭 BT 下载管理客户端',
          },
        ],
      }),
    });
    expect(commitRes.status).toBe(200);

    const afterCommitRes = await app.request('/api/v1/workspace/bookmarks?q=qBittorrent', {
      headers: { cookie },
    });
    const afterCommit = (
      (await afterCommitRes.json()) as {
        data: Array<{
          groupId: string | null;
          aiSummary: string | null;
          tags: Array<{ name: string }>;
        }>;
      }
    ).data[0]!;
    expect(afterCommit.groupId).not.toBeNull();
    expect(afterCommit.aiSummary).toContain('BT 下载');
    expect(afterCommit.tags.map((t) => t.name)).toContain('BT下载');

    // 执行一键回滚
    const rollbackRes = await app.request('/api/v1/ai/batch-organize/rollback', {
      method: 'POST',
      headers: { cookie },
    });
    expect(rollbackRes.status).toBe(200);

    const afterRollbackRes = await app.request('/api/v1/workspace/bookmarks?q=qBittorrent', {
      headers: { cookie },
    });
    const restored = (
      (await afterRollbackRes.json()) as {
        data: Array<{
          groupId: string | null;
          aiSummary: string | null;
          tags: Array<{ name: string }>;
        }>;
      }
    ).data[0]!;
    expect(restored.groupId).toBeNull();
    expect(restored.aiSummary).toBeNull();
    expect(restored.tags.map((t) => t.name)).toEqual(['原始标签']);
  });

  it('Homelab 主机遥测适配器兼容 Glances、Beszel 与标准 JSON', () => {
    const glances = parseTelemetryPayload('glances', { cpu: 24.6, mem: 61.2, disk: 48 });
    expect(glances.cpuPercent).toBe(25);
    expect(glances.memPercent).toBe(61);

    const beszel = parseTelemetryPayload('beszel', {
      name: 'pve-node-1',
      info: { cpu: 12, mp: 44, dp: 73 },
    });
    expect(beszel.hostname).toBe('pve-node-1');
    expect(beszel.diskPercent).toBe(73);
  });

  it('TOTP 2FA 全流程：生成密钥 -> 验证开启 -> 无验证码登录返回 TOTP_REQUIRED -> 携带有效验证码登录成功 -> 关闭 2FA', async () => {
    const setupRes = await app.request('/api/v1/auth/2fa/setup', {
      method: 'POST',
      headers: { cookie },
    });
    expect(setupRes.status).toBe(200);
    const { secret, otpauthUrl } = (
      (await setupRes.json()) as {
        data: { secret: string; otpauthUrl: string };
      }
    ).data;
    expect(otpauthUrl.startsWith('otpauth://totp/')).toBe(true);

    const validCode = authenticator.generate(secret);
    const enableRes = await app.request('/api/v1/auth/2fa/enable', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ code: validCode }),
    });
    expect(enableRes.status).toBe(200);

    // 未提供 totpCode 登录应返回 401 TOTP_REQUIRED
    const loginNoCode = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'Phase4Password123!' }),
    });
    expect(loginNoCode.status).toBe(401);
    expect(((await loginNoCode.json()) as { error: { code: string } }).error.code).toBe(
      'TOTP_REQUIRED',
    );

    // 携带有效 6 位动态码登录成功
    const loginWithCode = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'Phase4Password123!',
        totpCode: authenticator.generate(secret),
      }),
    });
    expect(loginWithCode.status).toBe(200);

    // 关闭 2FA
    const disableRes = await app.request('/api/v1/auth/2fa/disable', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        password: 'Phase4Password123!',
        code: authenticator.generate(secret),
      }),
    });
    expect(disableRes.status).toBe(200);
  });

  it('开放 REST API 文档端点 /api/v1/openapi.json 返回合法 OpenAPI 3.1.0 规范', async () => {
    const res = await app.request('/api/v1/openapi.json');
    expect(res.status).toBe(200);
    const spec = (await res.json()) as { openapi: string; paths: Record<string, unknown> };
    expect(spec.openapi).toBe('3.1.0');
    expect('/ai/semantic-search' in spec.paths).toBe(true);
    expect('/auth/2fa/enable' in spec.paths).toBe(true);
  });
});
