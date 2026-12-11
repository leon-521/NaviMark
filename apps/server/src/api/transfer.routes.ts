import crypto from 'node:crypto';
import {
  API_ERROR_CODES,
  type ImportPreviewResult,
  ImportRequestInputSchema,
  SearchEngineInputSchema,
  UpdateSearchEngineInputSchema,
  normalizeUrl,
} from '@navimark/shared';
import { asc, eq, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/index.js';
import { bookmarks, groups, searchEngines } from '../db/schema.js';
import { type AppVariables, requireOwnerMiddleware } from '../middleware/auth.js';
import { upsertBookmarkFts } from '../services/fts.service.js';
import { parseImportContent, serializeNetscapeHtml } from '../services/importer.service.js';
import { loadTagMapForBookmarks, syncBookmarkTagNames } from './bookmarks.routes.js';

export const transferRoutes = new Hono<{ Variables: AppVariables }>();
transferRoutes.use('*', requireOwnerMiddleware);

function loadExistingNormalizedSet(): Set<string> {
  const rows = db
    .select({ normalizedUrl: bookmarks.normalizedUrl })
    .from(bookmarks)
    .where(isNull(bookmarks.deletedAt))
    .all();
  return new Set(rows.map((r) => r.normalizedUrl).filter((u): u is string => Boolean(u)));
}

transferRoutes.post('/import/preview', async (c) => {
  const input = ImportRequestInputSchema.parse(await c.req.json());
  let bundle: ReturnType<typeof parseImportContent>;
  try {
    bundle = parseImportContent(input.content, input.format);
  } catch (err) {
    return c.json(
      {
        ok: false,
        error: {
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message:
            err instanceof Error ? `导入文件解析失败：${err.message}` : '导入文件格式无法解析',
        },
      },
      400,
    );
  }

  const existingUrls = loadExistingNormalizedSet();
  const seenInBatch = new Set<string>();
  let duplicateCount = 0;
  const groupCounter = new Map<
    string,
    { name: string; parentName: string | null; count: number }
  >();

  for (const g of bundle.groups) {
    const key = `${g.parentName ?? ''}::${g.name}`;
    groupCounter.set(key, { name: g.name, parentName: g.parentName, count: 0 });
  }

  const sampleBookmarks: ImportPreviewResult['sampleBookmarks'] = [];

  for (const bm of bundle.bookmarks) {
    const rawUrl = bm.urlWan ?? bm.urlLan ?? '';
    const canonical = normalizeUrl(rawUrl);
    const isDuplicate = Boolean(
      canonical && (existingUrls.has(canonical) || seenInBatch.has(canonical)),
    );
    if (isDuplicate) {
      duplicateCount += 1;
    } else if (canonical) {
      seenInBatch.add(canonical);
    }

    if (bm.groupName) {
      const key = `${bm.parentGroupName ?? ''}::${bm.groupName}`;
      const stat = groupCounter.get(key) ?? {
        name: bm.groupName,
        parentName: bm.parentGroupName,
        count: 0,
      };
      stat.count += 1;
      groupCounter.set(key, stat);
    }

    if (sampleBookmarks.length < 15) {
      sampleBookmarks.push({
        title: bm.title,
        url: rawUrl,
        groupName: bm.groupName,
        isDuplicate,
      });
    }
  }

  const result: ImportPreviewResult = {
    format: bundle.detectedFormat ?? input.format,
    detectedFormat: bundle.detectedFormat ?? input.format,
    groupCount: groupCounter.size,
    totalBookmarks: bundle.bookmarks.length,
    duplicateCount,
    newBookmarkCount: bundle.bookmarks.length - duplicateCount,
    groups: [...groupCounter.values()],
    sampleBookmarks,
  };

  return c.json({ ok: true, data: result });
});

transferRoutes.post('/import/commit', async (c) => {
  const input = ImportRequestInputSchema.parse(await c.req.json());
  let bundle: ReturnType<typeof parseImportContent>;
  try {
    bundle = parseImportContent(input.content, input.format);
  } catch (err) {
    return c.json(
      {
        ok: false,
        error: {
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message:
            err instanceof Error ? `导入文件解析失败：${err.message}` : '导入文件格式无法解析',
        },
      },
      400,
    );
  }

  const now = new Date().toISOString();
  const existingGroups = db.select().from(groups).where(isNull(groups.deletedAt)).all();
  const topGroupMap = new Map<string, string>();
  const childGroupMap = new Map<string, string>();

  for (const g of existingGroups) {
    if (g.parentId === null) {
      topGroupMap.set(g.name, g.id);
    }
  }
  for (const g of existingGroups) {
    if (g.parentId !== null) {
      const parentName = existingGroups.find((p) => p.id === g.parentId)?.name ?? '';
      childGroupMap.set(`${parentName}::${g.name}`, g.id);
    }
  }

  let createdGroups = 0;
  let nextGroupOrder = existingGroups.length;

  const ensureGroup = (name: string | null, parentName: string | null): string | null => {
    if (!name) return null;
    if (parentName) {
      const parentId = ensureGroup(parentName, null);
      const key = `${parentName}::${name}`;
      const found = childGroupMap.get(key);
      if (found) return found;

      const id = `grp_${crypto.randomUUID()}`;
      db.insert(groups)
        .values({
          id,
          parentId,
          name,
          sortOrder: nextGroupOrder++,
          visibility: 'private',
          createdAt: now,
          updatedAt: now,
        })
        .run();
      childGroupMap.set(key, id);
      createdGroups += 1;
      return id;
    }

    const existingTop = topGroupMap.get(name);
    if (existingTop) return existingTop;
    const id = `grp_${crypto.randomUUID()}`;
    db.insert(groups)
      .values({
        id,
        parentId: null,
        name,
        sortOrder: nextGroupOrder++,
        visibility: 'private',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    topGroupMap.set(name, id);
    createdGroups += 1;
    return id;
  };

  for (const g of bundle.groups) {
    ensureGroup(g.name, g.parentName);
  }

  const existingUrls = loadExistingNormalizedSet();
  let importedBookmarks = 0;
  let skippedDuplicates = 0;
  let sortOrder = db.select({ id: bookmarks.id }).from(bookmarks).all().length;

  for (const bm of bundle.bookmarks) {
    const rawUrl = bm.urlWan ?? bm.urlLan ?? '';
    const canonical = normalizeUrl(rawUrl);
    if (input.deduplicate && canonical && existingUrls.has(canonical)) {
      skippedDuplicates += 1;
      continue;
    }
    if (canonical) existingUrls.add(canonical);

    const groupId = ensureGroup(bm.groupName, bm.parentGroupName);
    const id = `bm_${crypto.randomUUID()}`;
    db.insert(bookmarks)
      .values({
        id,
        groupId,
        title: bm.title,
        urlWan: bm.urlWan,
        urlLan: bm.urlLan ?? null,
        normalizedUrl: canonical || null,
        description: bm.description ?? null,
        notes: bm.notes ?? null,
        iconType: 'letter',
        iconValue: bm.title.slice(0, 1).toUpperCase(),
        visibility: bm.visibility ?? input.defaultVisibility,
        isPinned: Boolean(bm.isPinned),
        sortOrder: sortOrder++,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    if (bm.tags && bm.tags.length > 0) {
      syncBookmarkTagNames(id, bm.tags);
    }
    upsertBookmarkFts(id);
    importedBookmarks += 1;
  }

  return c.json({
    ok: true,
    data: {
      createdGroups,
      importedBookmarks,
      skippedDuplicates,
    },
  });
});

transferRoutes.get('/export', (c) => {
  const format = c.req.query('format') === 'html' ? 'html' : 'json';
  const activeGroups = db
    .select()
    .from(groups)
    .where(isNull(groups.deletedAt))
    .orderBy(asc(groups.sortOrder))
    .all();

  const activeBookmarks = db
    .select()
    .from(bookmarks)
    .where(isNull(bookmarks.deletedAt))
    .orderBy(asc(bookmarks.sortOrder))
    .all();

  const tagMap = loadTagMapForBookmarks(activeBookmarks.map((b) => b.id));

  if (format === 'html') {
    const html = serializeNetscapeHtml(
      activeGroups,
      activeBookmarks.map((b) => ({
        groupId: b.groupId,
        title: b.title,
        urlWan: b.urlWan,
        urlLan: b.urlLan,
        tags: (tagMap.get(b.id) ?? []).map((t) => t.name),
      })),
    );
    return c.body(html, 200, {
      'content-type': 'text/html; charset=utf-8',
      'content-disposition': 'attachment; filename="navimark-bookmarks.html"',
    });
  }

  const engines = db.select().from(searchEngines).orderBy(asc(searchEngines.sortOrder)).all();
  const payload = {
    exportedAt: new Date().toISOString(),
    version: '1.0',
    groups: activeGroups.map(({ sharePasswordHash: _omitted, ...safeGroup }) => ({
      ...safeGroup,
      hasSharePassword: Boolean(_omitted),
    })),
    bookmarks: activeBookmarks.map((b) => ({
      ...b,
      tags: (tagMap.get(b.id) ?? []).map((t) => t.name),
    })),
    searchEngines: engines,
  };

  return c.body(JSON.stringify(payload, null, 2), 200, {
    'content-type': 'application/json; charset=utf-8',
    'content-disposition': 'attachment; filename="navimark-backup.json"',
  });
});

// ============================================================================
// 聚合外部搜索引擎管理 (/api/v1/engines)
// ============================================================================
export const engineRoutes = new Hono<{ Variables: AppVariables }>();
engineRoutes.use('*', requireOwnerMiddleware);

engineRoutes.get('/', (c) => {
  const list = db.select().from(searchEngines).orderBy(asc(searchEngines.sortOrder)).all();
  return c.json({ ok: true, data: list });
});

engineRoutes.post('/', async (c) => {
  const input = SearchEngineInputSchema.parse(await c.req.json());
  const shortcut = input.shortcut.toLowerCase();
  const dup = db.select().from(searchEngines).where(eq(searchEngines.shortcut, shortcut)).get();
  if (dup) {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.VALIDATION_ERROR, message: `快捷前缀 ${shortcut} 已存在` },
      },
      409,
    );
  }

  if (input.isDefault) {
    db.update(searchEngines).set({ isDefault: false }).run();
  }

  const id = `se_${crypto.randomUUID().slice(0, 8)}`;
  db.insert(searchEngines)
    .values({
      id,
      name: input.name,
      shortcut,
      urlTemplate: input.urlTemplate,
      icon: input.icon,
      isDefault: input.isDefault,
      enabled: input.enabled,
      sortOrder: input.sortOrder,
    })
    .run();

  const created = db.select().from(searchEngines).where(eq(searchEngines.id, id)).get()!;
  return c.json({ ok: true, data: created }, 201);
});

engineRoutes.patch('/:id', async (c) => {
  const id = c.req.param('id');
  const existing = db.select().from(searchEngines).where(eq(searchEngines.id, id)).get();
  if (!existing) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.NOT_FOUND, message: '搜索引擎不存在' } },
      404,
    );
  }

  const input = UpdateSearchEngineInputSchema.parse(await c.req.json());
  if (input.isDefault) {
    db.update(searchEngines).set({ isDefault: false }).run();
  }

  db.update(searchEngines)
    .set({
      ...input,
      ...(input.shortcut ? { shortcut: input.shortcut.toLowerCase() } : {}),
    })
    .where(eq(searchEngines.id, id))
    .run();

  const updated = db.select().from(searchEngines).where(eq(searchEngines.id, id)).get()!;
  return c.json({ ok: true, data: updated });
});

engineRoutes.delete('/:id', (c) => {
  const id = c.req.param('id');
  db.delete(searchEngines).where(eq(searchEngines.id, id)).run();
  return c.json({ ok: true, data: { deletedId: id } });
});
