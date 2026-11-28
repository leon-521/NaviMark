import { beforeAll, describe, expect, it } from 'vitest';
import { classifyHttpLinkStatus } from '../services/link-rot.service.js';

process.env.NODE_ENV = 'test';
process.env.APP_SECRET = 'test-only-32-bytes-secret-key-navimark-phase3';

describe('@navimark/server — Phase 3 数据治理（查重合并/死链分级）与双向同步熔断测试', () => {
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
        password: 'Phase3Password123!',
        siteName: 'NaviMark Governance',
      }),
    });

    const loginRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'Phase3Password123!' }),
    });
    cookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  });

  it('死链 4 级分类精准区分正常/301重定向/反爬受限/明确失效，不误判 403/429', () => {
    expect(classifyHttpLinkStatus(200).status).toBe('ok');
    expect(classifyHttpLinkStatus(302).status).toBe('ok');

    const redir = classifyHttpLinkStatus(301, '/new-docs', 'https://example.com/old');
    expect(redir.status).toBe('redirect');
    expect(redir.redirectTarget).toBe('https://example.com/new-docs');

    expect(classifyHttpLinkStatus(403).status).toBe('restricted');
    expect(classifyHttpLinkStatus(429).status).toBe('restricted');
    expect(classifyHttpLinkStatus(404).status).toBe('dead');
    expect(classifyHttpLinkStatus(410).status).toBe('dead');
  });

  it('全库 URL 归一化查重合并：累加点击数、并集合并标签并软删除冗余项', async () => {
    const r1 = await app.request('/api/v1/workspace/bookmarks?force=true', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        title: 'Cloudflare Docs',
        urlWan: 'https://developers.cloudflare.com/workers/?utm_source=a',
        tagNames: ['云原生'],
      }),
    });
    const bm1 = ((await r1.json()) as { data: { id: string } }).data;

    const r2 = await app.request('/api/v1/workspace/bookmarks?force=true', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        title: 'CF Workers 重复收藏',
        urlWan: 'https://developers.cloudflare.com/workers/',
        urlLan: 'http://192.168.1.99:8787',
        tagNames: ['边缘计算'],
      }),
    });
    const bm2 = ((await r2.json()) as { data: { id: string } }).data;

    // 分别记录点击
    await app.request(`/api/v1/workspace/bookmarks/${bm1.id}/click`, {
      method: 'POST',
      headers: { cookie },
    });
    await app.request(`/api/v1/workspace/bookmarks/${bm2.id}/click`, {
      method: 'POST',
      headers: { cookie },
    });

    const dupRes = await app.request('/api/v1/governance/duplicates', { headers: { cookie } });
    expect(dupRes.status).toBe(200);
    const dupData = (await dupRes.json()) as {
      data: { exactClusters: Array<{ items: Array<{ id: string }> }> };
    };
    expect(dupData.data.exactClusters.length).toBeGreaterThanOrEqual(1);

    const mergeRes = await app.request('/api/v1/governance/duplicates/merge', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ keepBookmarkId: bm1.id, mergeBookmarkIds: [bm2.id] }),
    });
    expect(mergeRes.status).toBe(200);
    const merged = (
      (await mergeRes.json()) as { data: { totalClicks: number; mergedCount: number } }
    ).data;
    expect(merged.mergedCount).toBe(1);
    expect(merged.totalClicks).toBe(2);

    // 验证合并后主书签同时拥有两个标签并补全了 urlLan
    const listRes = await app.request('/api/v1/workspace/bookmarks?q=Cloudflare', {
      headers: { cookie },
    });
    const active = (
      (await listRes.json()) as {
        data: Array<{ id: string; urlLan: string | null; tags: Array<{ name: string }> }>;
      }
    ).data;
    const kept = active.find((b) => b.id === bm1.id);
    expect(kept?.urlLan).toBe('http://192.168.1.99:8787');
    expect(kept?.tags.map((t) => t.name).sort()).toEqual(['云原生', '边缘计算']);
  });

  it('POST /ops/sync/push 支持增量写入、软删除并在大批量异常删除时触发 409 熔断', async () => {
    const now = new Date().toISOString();
    const bulkUpserts = Array.from({ length: 25 }, (_, i) => ({
      title: `Sync Item ${i + 1}`,
      urlWan: `https://sync-test-${i + 1}.example.com`,
      visibility: 'private' as const,
      updatedAt: now,
    }));

    const pushOk = await app.request('/api/v1/ops/sync/push', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        clientId: 'ext_test_1',
        clientType: 'extension',
        upserts: bulkUpserts,
        deleteIds: [],
      }),
    });
    expect(pushOk.status).toBe(200);
    const pushData = (
      (await pushOk.json()) as {
        data: { appliedIds: Array<{ serverId: string }> };
      }
    ).data;
    const allIds = pushData.appliedIds.map((a) => a.serverId);

    // 尝试删除 22 条（>20 且占比 >20%），未带 forceDeletes 必须触发 409 SYNC_CIRCUIT_OPEN
    const tripped = await app.request('/api/v1/ops/sync/push', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        clientId: 'ext_test_1',
        clientType: 'extension',
        upserts: [],
        deleteIds: allIds.slice(0, 22),
        forceDeletes: false,
      }),
    });
    expect(tripped.status).toBe(409);
    const errBody = (await tripped.json()) as { error: { code: string } };
    expect(errBody.error.code).toBe('SYNC_CIRCUIT_OPEN');
  });
});
