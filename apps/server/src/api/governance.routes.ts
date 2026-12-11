import {
  API_ERROR_CODES,
  ApplyRedirectInputSchema,
  DuplicateMergeInputSchema,
  LinkRotScanInputSchema,
  PrivateBookmarkSchema,
  extractDisplayHost,
  normalizeUrl,
} from '@navimark/shared';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/index.js';
import { bookmarkTags, bookmarks, groups } from '../db/schema.js';
import { type AppVariables, requireOwnerMiddleware } from '../middleware/auth.js';
import { removeBookmarkFts, upsertBookmarkFts } from '../services/fts.service.js';
import {
  readStoredRedirects,
  runLinkRotScan,
  writeStoredRedirects,
} from '../services/link-rot.service.js';
import { loadTagMapForBookmarks } from './bookmarks.routes.js';

export const governanceRoutes = new Hono<{ Variables: AppVariables }>();
governanceRoutes.use('*', requireOwnerMiddleware);

// ============================================================================
// 1. 全库 URL 归一化精确查重 + 同域名相似书签分组 (PRD 3.3.2)
// ============================================================================
governanceRoutes.get('/duplicates', (c) => {
  const all = db.select().from(bookmarks).where(isNull(bookmarks.deletedAt)).all();
  const tagMap = loadTagMapForBookmarks(all.map((b) => b.id));
  const dtoList = all.map((b) =>
    PrivateBookmarkSchema.parse({ ...b, tags: tagMap.get(b.id) ?? [] }),
  );

  const exactMap = new Map<string, typeof dtoList>();
  const domainMap = new Map<string, typeof dtoList>();

  for (const bm of dtoList) {
    const key = bm.normalizedUrl || normalizeUrl(bm.urlWan ?? bm.urlLan ?? '');
    if (key) {
      const list = exactMap.get(key) ?? [];
      list.push(bm);
      exactMap.set(key, list);
    }

    const host = extractDisplayHost(bm.urlWan ?? bm.urlLan);
    if (host) {
      const list = domainMap.get(host) ?? [];
      list.push(bm);
      domainMap.set(host, list);
    }
  }

  const exactClusters = [...exactMap.entries()]
    .filter(([, items]) => items.length > 1)
    .map(([normalizedUrl, items]) => ({ normalizedUrl, items }));

  const exactDuplicateIds = new Set(exactClusters.flatMap((c) => c.items.map((i) => i.id)));

  const sameDomainClusters = [...domainMap.entries()]
    .map(([domain, items]) => ({
      domain,
      items: items.filter((i) => !exactDuplicateIds.has(i.id)),
    }))
    .filter((cluster) => cluster.items.length > 1);

  return c.json({
    ok: true,
    data: {
      exactClusters,
      sameDomainClusters,
    },
  });
});

// 一键合并重复书签：保留主书签、累加点击次数、并集合并标签并软删除冗余条目
governanceRoutes.post('/duplicates/merge', async (c) => {
  const { keepBookmarkId, mergeBookmarkIds } = DuplicateMergeInputSchema.parse(await c.req.json());
  const redundantIds = [...new Set(mergeBookmarkIds.filter((id) => id !== keepBookmarkId))];

  const keep = db.select().from(bookmarks).where(eq(bookmarks.id, keepBookmarkId)).get();
  if (!keep || keep.deletedAt) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.NOT_FOUND, message: '保留的主书签不存在' } },
      404,
    );
  }
  if (redundantIds.length === 0) {
    return c.json({ ok: true, data: { mergedCount: 0 } });
  }

  const redundantRows = db
    .select()
    .from(bookmarks)
    .where(and(inArray(bookmarks.id, redundantIds), isNull(bookmarks.deletedAt)))
    .all();

  const extraClicks = redundantRows.reduce((sum, r) => sum + (r.clickCount ?? 0), 0);
  const now = new Date().toISOString();

  // 合并标签关系到主书签
  const redundantTagLinks = db
    .select()
    .from(bookmarkTags)
    .where(inArray(bookmarkTags.bookmarkId, redundantIds))
    .all();

  for (const link of redundantTagLinks) {
    db.insert(bookmarkTags)
      .values({ bookmarkId: keepBookmarkId, tagId: link.tagId })
      .onConflictDoNothing()
      .run();
  }

  // 累加点击数并补全缺失的 urlLan / description
  const firstLan = redundantRows.find((r) => r.urlLan)?.urlLan ?? null;
  db.update(bookmarks)
    .set({
      clickCount: keep.clickCount + extraClicks,
      urlLan: keep.urlLan ?? firstLan,
      updatedAt: now,
    })
    .where(eq(bookmarks.id, keepBookmarkId))
    .run();

  // 冗余条目走软删除进入 30 天回收站
  db.update(bookmarks)
    .set({ deletedAt: now, updatedAt: now })
    .where(inArray(bookmarks.id, redundantIds))
    .run();

  upsertBookmarkFts(keepBookmarkId);
  for (const id of redundantIds) {
    removeBookmarkFts(id);
  }

  return c.json({
    ok: true,
    data: {
      keepBookmarkId,
      mergedCount: redundantRows.length,
      totalClicks: keep.clickCount + extraClicks,
    },
  });
});

// ============================================================================
// 2. 死链巡检触发、异常清单、301 一键更新与忽略检测 (PRD 3.3.3)
// ============================================================================
governanceRoutes.post('/dead-links/scan', async (c) => {
  const body = LinkRotScanInputSchema.parse(await c.req.json().catch(() => ({})));
  const summary = await runLinkRotScan(body);
  return c.json({ ok: true, data: summary });
});

governanceRoutes.get('/dead-links', (c) => {
  const rows = db
    .select()
    .from(bookmarks)
    .where(isNull(bookmarks.deletedAt))
    .all()
    .filter((b) => b.linkCheckStatus && b.linkCheckStatus !== 'ok');

  const redirects = readStoredRedirects();
  const tagMap = loadTagMapForBookmarks(rows.map((b) => b.id));

  return c.json({
    ok: true,
    data: rows.map((b) => ({
      bookmark: PrivateBookmarkSchema.parse({ ...b, tags: tagMap.get(b.id) ?? [] }),
      redirectTarget: redirects[b.id] ?? null,
    })),
  });
});

governanceRoutes.post('/dead-links/:id/apply-redirect', async (c) => {
  const id = c.req.param('id');
  const { targetUrl } = ApplyRedirectInputSchema.parse(await c.req.json());
  const existing = db.select().from(bookmarks).where(eq(bookmarks.id, id)).get();
  if (!existing) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.NOT_FOUND, message: '书签不存在' } },
      404,
    );
  }

  const now = new Date().toISOString();
  db.update(bookmarks)
    .set({
      urlWan: targetUrl,
      normalizedUrl: normalizeUrl(targetUrl),
      linkCheckStatus: 'ok',
      linkCheckedAt: now,
      updatedAt: now,
    })
    .where(eq(bookmarks.id, id))
    .run();

  const redirects = readStoredRedirects();
  delete redirects[id];
  writeStoredRedirects(redirects);
  upsertBookmarkFts(id);

  return c.json({ ok: true, data: { id, urlWan: targetUrl } });
});

governanceRoutes.post('/dead-links/:id/ignore', (c) => {
  const id = c.req.param('id');
  db.update(bookmarks)
    .set({ linkCheckStatus: 'ok', linkCheckedAt: new Date().toISOString() })
    .where(eq(bookmarks.id, id))
    .run();
  return c.json({ ok: true, data: { id, ignored: true } });
});

// ============================================================================
// 3. 「吃灰书签」长期未访问治理与高频访问统计
// ============================================================================
governanceRoutes.get('/stale', (c) => {
  const rawDays = Number.parseInt(c.req.query('days') ?? '90', 10);
  const cutoffDays = Number.isFinite(rawDays) ? Math.min(730, Math.max(1, rawDays)) : 90;
  const includeNeverVisited = c.req.query('includeNeverVisited') !== 'false';
  const nowMs = Date.now();
  const cutoffMs = nowMs - cutoffDays * 86_400_000;

  const activeRows = db.select().from(bookmarks).where(isNull(bookmarks.deletedAt)).all();
  const groupRows = db.select().from(groups).where(isNull(groups.deletedAt)).all();
  const groupNameMap = new Map(groupRows.map((g) => [g.id, g.name]));
  const tagMap = loadTagMapForBookmarks(activeRows.map((b) => b.id));

  const staleItems: Array<{
    bookmark: ReturnType<typeof PrivateBookmarkSchema.parse>;
    groupName: string;
    idleDays: number;
    neverVisited: boolean;
  }> = [];

  let neverVisitedCount = 0;

  for (const row of activeRows) {
    const visitedMs = row.lastVisitedAt ? Date.parse(row.lastVisitedAt) : Number.NaN;
    const createdMs = Date.parse(row.createdAt);
    const hasVisit = Number.isFinite(visitedMs);
    if (!hasVisit) neverVisitedCount += 1;

    const isStale = hasVisit
      ? visitedMs < cutoffMs
      : includeNeverVisited && Number.isFinite(createdMs) && createdMs < cutoffMs;

    if (isStale) {
      const refMs = hasVisit ? visitedMs : createdMs;
      const idleDays = Math.max(1, Math.floor((nowMs - refMs) / 86_400_000));
      staleItems.push({
        bookmark: PrivateBookmarkSchema.parse({ ...row, tags: tagMap.get(row.id) ?? [] }),
        groupName: row.groupId ? (groupNameMap.get(row.groupId) ?? '杂物箱') : '杂物箱',
        idleDays,
        neverVisited: !hasVisit,
      });
    }
  }

  staleItems.sort((a, b) => b.idleDays - a.idleDays);

  const topVisited = activeRows
    .filter((b) => b.clickCount > 0)
    .sort((a, b) => b.clickCount - a.clickCount)
    .slice(0, 6)
    .map((b) => ({
      bookmark: PrivateBookmarkSchema.parse({ ...b, tags: tagMap.get(b.id) ?? [] }),
      groupName: b.groupId ? (groupNameMap.get(b.groupId) ?? '杂物箱') : '杂物箱',
    }));

  return c.json({
    ok: true,
    data: {
      cutoffDays,
      totalStale: staleItems.length,
      neverVisitedCount,
      items: staleItems,
      topVisited,
    },
  });
});
