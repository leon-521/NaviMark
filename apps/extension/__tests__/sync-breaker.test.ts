import type { PrivateBookmarkDTO } from '@navimark/shared';
import { describe, expect, it } from 'vitest';
import { computeBookmarkHash, computeThreeWaySyncDiff } from '../lib/bookmark-sync.js';

function makeRemote(id: string, title: string, urlWan: string): PrivateBookmarkDTO {
  const now = '2026-11-27T10:00:00.000Z';
  return {
    id,
    groupId: null,
    title,
    urlWan,
    urlLan: null,
    normalizedUrl: urlWan,
    description: null,
    aiSummary: null,
    notes: null,
    iconType: 'letter',
    iconValue: title.slice(0, 1),
    visibility: 'private',
    isPinned: false,
    sortOrder: 0,
    clickCount: 0,
    lastVisitedAt: null,
    healthCheckEnabled: false,
    healthCheckType: 'http',
    healthIgnoreSsl: false,
    healthStatus: 'unknown',
    healthLatencyMs: null,
    healthCheckedAt: null,
    linkCheckStatus: null,
    linkCheckedAt: null,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
    tags: [],
  };
}

describe('@navimark/extension — 浏览器原生书签三路同步 Diff 与防误删熔断单测', () => {
  it('双向模式下精准区分本地新增、远端新增与本地修改', () => {
    const r1 = makeRemote('bm_1', 'GitHub', 'https://github.com');
    const r2 = makeRemote('bm_2', 'Cloud Only', 'https://cloud.example.com');

    const plan = computeThreeWaySyncDiff({
      localLeaves: [
        { chromeBookmarkId: 'ch_1', title: 'GitHub Renamed Locally', url: 'https://github.com' },
        { chromeBookmarkId: 'ch_new', title: 'Local New', url: 'https://local.example.com' },
      ],
      remoteBookmarks: [r1, r2],
      mappings: [
        {
          chromeBookmarkId: 'ch_1',
          serverBookmarkId: 'bm_1',
          contentHash: computeBookmarkHash('GitHub', 'https://github.com'),
          lastSyncedAt: '2026-11-27T09:00:00.000Z',
        },
      ],
      direction: 'two-way',
    });

    expect(plan.circuitBreakerTripped).toBe(false);
    expect(plan.pushUpserts.length).toBe(2);
    expect(plan.localCreations.map((c) => c.serverBookmarkId)).toEqual(['bm_2']);
  });

  it('当单次本地清空导致待删数量 > 20 且占比 > 20% 时立即触发熔断保护', () => {
    const remotes = Array.from({ length: 30 }, (_, i) =>
      makeRemote(`bm_${i}`, `Site ${i}`, `https://site-${i}.example.com`),
    );
    const mappings = remotes.map((r, i) => ({
      chromeBookmarkId: `ch_${i}`,
      serverBookmarkId: r.id,
      contentHash: computeBookmarkHash(r.title, r.urlWan!),
      lastSyncedAt: '2026-11-27T09:00:00.000Z',
    }));

    // 模拟用户误清空本地 NaviMark 文件夹（仅剩 5 条，待删 25 条）
    const remainingLocal = remotes.slice(0, 5).map((r, i) => ({
      chromeBookmarkId: `ch_${i}`,
      title: r.title,
      url: r.urlWan!,
    }));

    const plan = computeThreeWaySyncDiff({
      localLeaves: remainingLocal,
      remoteBookmarks: remotes,
      mappings,
      direction: 'two-way',
    });

    expect(plan.pushDeleteIds.length).toBe(25);
    expect(plan.circuitBreakerTripped).toBe(true);
  });
});
