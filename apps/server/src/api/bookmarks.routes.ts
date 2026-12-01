import crypto from 'node:crypto';
import {
  API_ERROR_CODES,
  BatchBookmarkActionSchema,
  CreateBookmarkInputSchema,
  CreateGroupInputSchema,
  GroupShareConfigInputSchema,
  MergeTagsInputSchema,
  PrivateBookmarkSchema,
  PrivateGroupSchema,
  RenameTagInputSchema,
  ReorderBookmarksInputSchema,
  ReorderGroupsInputSchema,
  UpdateBookmarkInputSchema,
  UpdateGroupInputSchema,
  normalizeUrl,
} from '@navimark/shared';
import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { env } from '../config/env.js';
import { db } from '../db/index.js';
import { bookmarkTags, bookmarks, groups, tags } from '../db/schema.js';
import { type AppVariables, requireOwnerMiddleware } from '../middleware/auth.js';
import { hashPassword } from '../services/crypto.service.js';
import { removeBookmarkFts, upsertBookmarkFts } from '../services/fts.service.js';
import { fetchFaviconForUrl } from '../services/metadata-fetcher.service.js';

export const workspaceRoutes = new Hono<{ Variables: AppVariables }>();
workspaceRoutes.use('*', requireOwnerMiddleware);

export function loadTagMapForBookmarks(bookmarkIds: string[]) {
  const map = new Map<string, Array<{ id: string; name: string; color: string | null }>>();
  if (bookmarkIds.length === 0) return map;

  const rows = db
    .select({
      bookmarkId: bookmarkTags.bookmarkId,
      id: tags.id,
      name: tags.name,
      color: tags.color,
    })
    .from(bookmarkTags)
    .innerJoin(tags, eq(bookmarkTags.tagId, tags.id))
    .where(inArray(bookmarkTags.bookmarkId, bookmarkIds))
    .all();

  for (const r of rows) {
    const list = map.get(r.bookmarkId) ?? [];
    list.push({ id: r.id, name: r.name, color: r.color });
    map.set(r.bookmarkId, list);
  }
  return map;
}

export function ensureTagByName(name: string): { id: string; name: string } {
  const clean = name.trim();
  const existing = db.select().from(tags).where(eq(tags.name, clean)).get();
  if (existing) return existing;
  const newId = `tag_${crypto.randomUUID()}`;
  db.insert(tags)
    .values({ id: newId, name: clean, color: null, createdAt: new Date().toISOString() })
    .run();
  return { id: newId, name: clean };
}

export function syncBookmarkTagNames(bookmarkId: string, tagNames: string[]) {
  db.delete(bookmarkTags).where(eq(bookmarkTags.bookmarkId, bookmarkId)).run();
  const uniqueNames = [...new Set(tagNames.map((n) => n.trim()).filter(Boolean))];
  for (const name of uniqueNames) {
    const tagRow = ensureTagByName(name);
    db.insert(bookmarkTags).values({ bookmarkId, tagId: tagRow.id }).onConflictDoNothing().run();
  }
}

// ============================================================================
// 已登录工作台 Bootstrap
// ============================================================================
workspaceRoutes.get('/bootstrap', (c) => {
  const allGroups = db
    .select()
    .from(groups)
    .where(isNull(groups.deletedAt))
    .orderBy(asc(groups.sortOrder))
    .all();

  const allBookmarks = db
    .select()
    .from(bookmarks)
    .where(isNull(bookmarks.deletedAt))
    .orderBy(asc(bookmarks.sortOrder))
    .all();

  const tagMap = loadTagMapForBookmarks(allBookmarks.map((b) => b.id));
  const allTags = db.select().from(tags).orderBy(asc(tags.name)).all();

  return c.json({
    ok: true,
    data: {
      groups: allGroups.map((g) =>
        PrivateGroupSchema.parse({
          ...g,
          hasSharePassword: Boolean(g.sharePasswordHash),
        }),
      ),
      bookmarks: allBookmarks.map((b) =>
        PrivateBookmarkSchema.parse({
          ...b,
          tags: tagMap.get(b.id) ?? [],
        }),
      ),
      tags: allTags,
    },
  });
});

// ============================================================================
// 分组 CRUD 与拖拽重排（严格校验最多 2 级层级：PRD 2.1）
// ============================================================================
workspaceRoutes.get('/groups', (c) => {
  const includeDeleted = c.req.query('trash') === 'true';
  const rows = db
    .select()
    .from(groups)
    .where(includeDeleted ? isNotNull(groups.deletedAt) : isNull(groups.deletedAt))
    .orderBy(asc(groups.sortOrder))
    .all();
  return c.json({
    ok: true,
    data: rows.map((g) =>
      PrivateGroupSchema.parse({
        ...g,
        hasSharePassword: Boolean(g.sharePasswordHash),
      }),
    ),
  });
});

workspaceRoutes.post('/groups', async (c) => {
  const input = CreateGroupInputSchema.parse(await c.req.json());
  if (input.parentId) {
    const parent = db.select().from(groups).where(eq(groups.id, input.parentId)).get();
    if (!parent || parent.deletedAt) {
      return c.json(
        { ok: false, error: { code: API_ERROR_CODES.NOT_FOUND, message: '父级分组不存在' } },
        404,
      );
    }
    if (parent.parentId !== null) {
      return c.json(
        {
          ok: false,
          error: {
            code: API_ERROR_CODES.VALIDATION_ERROR,
            message: '分组最多支持 2 级层级，无法在二级子分组下继续嵌套',
          },
        },
        400,
      );
    }
  }

  const now = new Date().toISOString();
  const id = `grp_${crypto.randomUUID()}`;
  const shareToken =
    input.visibility === 'unlisted' ? crypto.randomBytes(12).toString('base64url') : null;

  db.insert(groups)
    .values({
      id,
      parentId: input.parentId,
      name: input.name,
      icon: input.icon,
      description: input.description,
      sortOrder: input.sortOrder,
      visibility: input.visibility,
      shareToken,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const created = db.select().from(groups).where(eq(groups.id, id)).get()!;
  return c.json(
    {
      ok: true,
      data: PrivateGroupSchema.parse({
        ...created,
        hasSharePassword: false,
      }),
    },
    201,
  );
});

workspaceRoutes.patch('/groups/reorder', async (c) => {
  const { items } = ReorderGroupsInputSchema.parse(await c.req.json());
  const now = new Date().toISOString();

  // 校验重排后的父子层级不超过 2 级
  const parentMap = new Map(items.map((item) => [item.id, item.parentId]));
  for (const item of items) {
    if (item.parentId) {
      if (item.parentId === item.id) {
        return c.json(
          {
            ok: false,
            error: { code: API_ERROR_CODES.VALIDATION_ERROR, message: '分组不能以自身为父级' },
          },
          400,
        );
      }
      const grandParent = parentMap.get(item.parentId);
      if (grandParent) {
        return c.json(
          {
            ok: false,
            error: { code: API_ERROR_CODES.VALIDATION_ERROR, message: '分组层级不能超过 2 级' },
          },
          400,
        );
      }
    }
  }

  for (const item of items) {
    db.update(groups)
      .set({ parentId: item.parentId, sortOrder: item.sortOrder, updatedAt: now })
      .where(eq(groups.id, item.id))
      .run();
  }

  return c.json({ ok: true, data: { updated: items.length } });
});

workspaceRoutes.patch('/groups/:id', async (c) => {
  const id = c.req.param('id');
  const existing = db.select().from(groups).where(eq(groups.id, id)).get();
  if (!existing) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.NOT_FOUND, message: '分组不存在' } },
      404,
    );
  }

  const input = UpdateGroupInputSchema.parse(await c.req.json());
  if (input.parentId !== undefined && input.parentId !== null) {
    if (input.parentId === id) {
      return c.json(
        {
          ok: false,
          error: { code: API_ERROR_CODES.VALIDATION_ERROR, message: '不能将分组自身设为父分组' },
        },
        400,
      );
    }
    const targetParent = db.select().from(groups).where(eq(groups.id, input.parentId)).get();
    if (!targetParent || targetParent.parentId !== null) {
      return c.json(
        {
          ok: false,
          error: {
            code: API_ERROR_CODES.VALIDATION_ERROR,
            message: '目标父分组不合法或已为二级子分组',
          },
        },
        400,
      );
    }
    const hasChildren = db.select().from(groups).where(eq(groups.parentId, id)).get();
    if (hasChildren) {
      return c.json(
        {
          ok: false,
          error: {
            code: API_ERROR_CODES.VALIDATION_ERROR,
            message: '包含子分组的一级分组不能降级为二级分组',
          },
        },
        400,
      );
    }
  }

  const now = new Date().toISOString();
  const nextShareToken =
    input.visibility === 'unlisted' && !existing.shareToken
      ? crypto.randomBytes(12).toString('base64url')
      : existing.shareToken;

  db.update(groups)
    .set({
      ...input,
      shareToken: nextShareToken,
      updatedAt: now,
    })
    .where(eq(groups.id, id))
    .run();

  const updated = db.select().from(groups).where(eq(groups.id, id)).get()!;
  return c.json({
    ok: true,
    data: PrivateGroupSchema.parse({
      ...updated,
      hasSharePassword: Boolean(updated.sharePasswordHash),
    }),
  });
});

workspaceRoutes.delete('/groups/:id', (c) => {
  const id = c.req.param('id');
  const permanent = c.req.query('permanent') === 'true';
  const now = new Date().toISOString();

  if (permanent) {
    db.update(groups).set({ parentId: null }).where(eq(groups.parentId, id)).run();
    db.delete(groups).where(eq(groups.id, id)).run();
  } else {
    // 软删除分组时，其下子书签保留移至杂物箱（groupId = null），避免连带丢失
    db.update(bookmarks)
      .set({ groupId: null, updatedAt: now })
      .where(eq(bookmarks.groupId, id))
      .run();
    db.update(groups).set({ parentId: null, updatedAt: now }).where(eq(groups.parentId, id)).run();
    db.update(groups).set({ deletedAt: now, updatedAt: now }).where(eq(groups.id, id)).run();
  }

  return c.json({ ok: true, data: { id, permanent } });
});

// 单分组加密分享链接配置（生成/重置 Token、设置/清除 Argon2id 访问密码、配置过期时间）
workspaceRoutes.post('/groups/:id/share', async (c) => {
  const id = c.req.param('id');
  const existing = db.select().from(groups).where(eq(groups.id, id)).get();
  if (!existing) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.NOT_FOUND, message: '分组不存在' } },
      404,
    );
  }

  const input = GroupShareConfigInputSchema.parse(await c.req.json());
  const now = new Date().toISOString();

  let nextToken = existing.shareToken;
  if (!input.enabled) {
    nextToken = null;
  } else if (input.resetToken || !nextToken) {
    nextToken = crypto.randomBytes(12).toString('base64url');
  }

  let nextPasswordHash = existing.sharePasswordHash;
  if (input.clearPassword || !input.enabled) {
    nextPasswordHash = null;
  } else if (input.password) {
    nextPasswordHash = await hashPassword(input.password);
  }

  const nextVisibility = input.enabled
    ? existing.visibility === 'private'
      ? 'unlisted'
      : existing.visibility
    : existing.visibility === 'unlisted'
      ? 'private'
      : existing.visibility;

  db.update(groups)
    .set({
      visibility: nextVisibility,
      shareToken: nextToken,
      sharePasswordHash: nextPasswordHash,
      shareExpiresAt: input.enabled
        ? input.expiresAt !== undefined
          ? input.expiresAt
          : existing.shareExpiresAt
        : null,
      updatedAt: now,
    })
    .where(eq(groups.id, id))
    .run();

  const updated = db.select().from(groups).where(eq(groups.id, id)).get()!;
  return c.json({
    ok: true,
    data: PrivateGroupSchema.parse({
      ...updated,
      hasSharePassword: Boolean(updated.sharePasswordHash),
    }),
  });
});

// ============================================================================
// 书签多维查询、CRUD、拖拽重排、点击计数与批量治理
// ============================================================================
workspaceRoutes.get('/bookmarks', (c) => {
  const trash = c.req.query('trash') === 'true';
  const q = c.req.query('q')?.trim().toLowerCase() ?? '';
  const groupId = c.req.query('groupId');
  const visibility = c.req.query('visibility');
  const tagName = c.req.query('tag')?.trim();
  const hasLan = c.req.query('hasLan');
  const healthStatus = c.req.query('healthStatus');
  const linkStatus = c.req.query('linkStatus');

  const rows = db
    .select()
    .from(bookmarks)
    .where(trash ? isNotNull(bookmarks.deletedAt) : isNull(bookmarks.deletedAt))
    .orderBy(asc(bookmarks.sortOrder))
    .all();

  const tagMap = loadTagMapForBookmarks(rows.map((b) => b.id));

  const filtered = rows.filter((b) => {
    if (groupId === 'inbox' && b.groupId !== null) return false;
    if (groupId && groupId !== 'all' && groupId !== 'inbox' && b.groupId !== groupId) return false;
    if (visibility && visibility !== 'all' && b.visibility !== visibility) return false;
    if (hasLan === 'true' && !b.urlLan) return false;
    if (hasLan === 'false' && b.urlLan) return false;
    if (healthStatus && healthStatus !== 'all' && b.healthStatus !== healthStatus) return false;
    if (linkStatus && linkStatus !== 'all' && b.linkCheckStatus !== linkStatus) return false;
    if (tagName) {
      const bmTags = tagMap.get(b.id) ?? [];
      if (!bmTags.some((t) => t.name === tagName)) return false;
    }
    if (q) {
      const hay =
        `${b.title} ${b.urlWan ?? ''} ${b.urlLan ?? ''} ${b.description ?? ''} ${b.aiSummary ?? ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return c.json({
    ok: true,
    data: filtered.map((b) => PrivateBookmarkSchema.parse({ ...b, tags: tagMap.get(b.id) ?? [] })),
  });
});

workspaceRoutes.post('/bookmarks', async (c) => {
  const input = CreateBookmarkInputSchema.parse(await c.req.json());
  const forceCreate = c.req.query('force') === 'true';
  const canonicalUrl = normalizeUrl(input.urlWan ?? input.urlLan ?? '');

  if (canonicalUrl && !forceCreate) {
    const existing = db
      .select()
      .from(bookmarks)
      .where(and(eq(bookmarks.normalizedUrl, canonicalUrl), isNull(bookmarks.deletedAt)))
      .get();

    if (existing) {
      return c.json(
        {
          ok: false,
          error: {
            code: API_ERROR_CODES.DUPLICATE_BOOKMARK,
            message: `该网址已存在于书签「${existing.title}」中`,
            details: { existingBookmarkId: existing.id, groupId: existing.groupId },
          },
        },
        409,
      );
    }
  }

  const now = new Date().toISOString();
  const id = `bm_${crypto.randomUUID()}`;

  db.insert(bookmarks)
    .values({
      id,
      groupId: input.groupId,
      title: input.title,
      urlWan: input.urlWan,
      urlLan: input.urlLan,
      normalizedUrl: canonicalUrl || null,
      description: input.description,
      notes: input.notes,
      iconType: input.iconType,
      iconValue: input.iconValue ?? input.title.slice(0, 1).toUpperCase(),
      visibility: input.visibility,
      isPinned: input.isPinned,
      sortOrder: input.sortOrder,
      healthCheckEnabled: input.healthCheckEnabled,
      healthCheckType: input.healthCheckType,
      healthIgnoreSsl: input.healthIgnoreSsl,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  if (input.tagNames.length > 0) {
    syncBookmarkTagNames(id, input.tagNames);
  }
  upsertBookmarkFts(id);

  // 非阻断后台本地化抓取图标：当创建时仍为首字徽章或外部图片链接时，自动优先直连本地化并带多源兜底
  const primaryUrl = input.urlWan ?? input.urlLan;
  const needsBackgroundFavicon =
    env.nodeEnv !== 'test' &&
    Boolean(primaryUrl) &&
    (input.iconType === 'letter' ||
      (input.iconType === 'fetched' &&
        Boolean(input.iconValue && /^https?:\/\//i.test(input.iconValue))));
  if (needsBackgroundFavicon && primaryUrl) {
    void fetchFaviconForUrl(primaryUrl)
      .then((localIcon) => {
        if (!localIcon) return;
        const latest = db
          .select({
            iconType: bookmarks.iconType,
            iconValue: bookmarks.iconValue,
            deletedAt: bookmarks.deletedAt,
          })
          .from(bookmarks)
          .where(eq(bookmarks.id, id))
          .get();
        if (!latest || latest.deletedAt) return;
        if (latest.iconType === 'upload' || latest.iconType === 'iconify') return;
        if (latest.iconType === 'fetched' && latest.iconValue?.startsWith('/assets/')) return;
        db.update(bookmarks)
          .set({
            iconType: 'fetched',
            iconValue: localIcon,
            updatedAt: new Date().toISOString(),
          })
          .where(eq(bookmarks.id, id))
          .run();
      })
      .catch(() => {});
  }

  const created = db.select().from(bookmarks).where(eq(bookmarks.id, id)).get()!;
  const tagMap = loadTagMapForBookmarks([id]);

  return c.json(
    {
      ok: true,
      data: PrivateBookmarkSchema.parse({
        ...created,
        tags: tagMap.get(id) ?? [],
      }),
    },
    201,
  );
});

workspaceRoutes.patch('/bookmarks/reorder', async (c) => {
  const { items } = ReorderBookmarksInputSchema.parse(await c.req.json());
  const now = new Date().toISOString();

  for (const item of items) {
    db.update(bookmarks)
      .set({
        groupId: item.groupId,
        sortOrder: item.sortOrder,
        ...(item.isPinned !== undefined ? { isPinned: item.isPinned } : {}),
        updatedAt: now,
      })
      .where(eq(bookmarks.id, item.id))
      .run();
  }

  return c.json({ ok: true, data: { updated: items.length } });
});

workspaceRoutes.post('/bookmarks/:id/click', (c) => {
  const id = c.req.param('id');
  const now = new Date().toISOString();
  db.update(bookmarks)
    .set({
      clickCount: sql`${bookmarks.clickCount} + 1`,
      lastVisitedAt: now,
    })
    .where(eq(bookmarks.id, id))
    .run();

  return c.json({ ok: true, data: { id, recordedAt: now } });
});

workspaceRoutes.patch('/bookmarks/:id', async (c) => {
  const id = c.req.param('id');
  const input = UpdateBookmarkInputSchema.parse(await c.req.json());
  const existing = db.select().from(bookmarks).where(eq(bookmarks.id, id)).get();
  if (!existing) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.NOT_FOUND, message: '书签不存在' } },
      404,
    );
  }

  const nextUrlWan = input.urlWan !== undefined ? input.urlWan : existing.urlWan;
  const nextUrlLan = input.urlLan !== undefined ? input.urlLan : existing.urlLan;
  if (!nextUrlWan && !nextUrlLan) {
    return c.json(
      {
        ok: false,
        error: {
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: '外网地址与内网地址至少保留一项',
        },
      },
      400,
    );
  }
  const normalized = normalizeUrl(nextUrlWan ?? nextUrlLan ?? '');
  const now = new Date().toISOString();

  const { tagNames, ...columns } = input;
  db.update(bookmarks)
    .set({
      ...columns,
      normalizedUrl: normalized || null,
      updatedAt: now,
    })
    .where(eq(bookmarks.id, id))
    .run();

  if (tagNames !== undefined) {
    syncBookmarkTagNames(id, tagNames);
  }
  upsertBookmarkFts(id);

  const updated = db.select().from(bookmarks).where(eq(bookmarks.id, id)).get()!;
  const tagMap = loadTagMapForBookmarks([id]);
  return c.json({
    ok: true,
    data: PrivateBookmarkSchema.parse({ ...updated, tags: tagMap.get(id) ?? [] }),
  });
});

workspaceRoutes.delete('/bookmarks/:id', (c) => {
  const id = c.req.param('id');
  const permanent = c.req.query('permanent') === 'true';
  const now = new Date().toISOString();

  if (permanent) {
    db.delete(bookmarks).where(eq(bookmarks.id, id)).run();
  } else {
    db.update(bookmarks).set({ deletedAt: now, updatedAt: now }).where(eq(bookmarks.id, id)).run();
  }
  removeBookmarkFts(id);
  return c.json({ ok: true, data: { id, permanent } });
});

workspaceRoutes.post('/bookmarks/batch', async (c) => {
  const input = BatchBookmarkActionSchema.parse(await c.req.json());
  const now = new Date().toISOString();

  if (input.action === 'move_group') {
    db.update(bookmarks)
      .set({ groupId: input.groupId ?? null, updatedAt: now })
      .where(inArray(bookmarks.id, input.bookmarkIds))
      .run();
  } else if (input.action === 'set_visibility' && input.visibility) {
    db.update(bookmarks)
      .set({ visibility: input.visibility, updatedAt: now })
      .where(inArray(bookmarks.id, input.bookmarkIds))
      .run();
  } else if (input.action === 'add_tags' && input.tagNames?.length) {
    const resolvedTags = input.tagNames.map((n) => ensureTagByName(n));
    for (const bmId of input.bookmarkIds) {
      for (const t of resolvedTags) {
        db.insert(bookmarkTags)
          .values({ bookmarkId: bmId, tagId: t.id })
          .onConflictDoNothing()
          .run();
      }
      upsertBookmarkFts(bmId);
    }
  } else if (input.action === 'remove_tags' && input.tagNames?.length) {
    const targetTags = db.select().from(tags).where(inArray(tags.name, input.tagNames)).all();
    if (targetTags.length > 0) {
      const targetIds = targetTags.map((t) => t.id);
      db.delete(bookmarkTags)
        .where(
          and(
            inArray(bookmarkTags.bookmarkId, input.bookmarkIds),
            inArray(bookmarkTags.tagId, targetIds),
          ),
        )
        .run();
      for (const bmId of input.bookmarkIds) {
        upsertBookmarkFts(bmId);
      }
    }
  } else if (input.action === 'soft_delete') {
    db.update(bookmarks)
      .set({ deletedAt: now, updatedAt: now })
      .where(inArray(bookmarks.id, input.bookmarkIds))
      .run();
    for (const bmId of input.bookmarkIds) {
      removeBookmarkFts(bmId);
    }
  } else if (input.action === 'restore') {
    db.update(bookmarks)
      .set({ deletedAt: null, updatedAt: now })
      .where(inArray(bookmarks.id, input.bookmarkIds))
      .run();
    for (const bmId of input.bookmarkIds) {
      upsertBookmarkFts(bmId);
    }
  }

  return c.json({ ok: true, data: { affected: input.bookmarkIds.length } });
});

// ============================================================================
// 标签管理（含关联计数、重命名、多标签合并与孤立标签清理）
// ============================================================================
workspaceRoutes.get('/tags', (c) => {
  const allTags = db.select().from(tags).orderBy(asc(tags.name)).all();
  const relations = db
    .select({ tagId: bookmarkTags.tagId })
    .from(bookmarkTags)
    .innerJoin(bookmarks, eq(bookmarkTags.bookmarkId, bookmarks.id))
    .where(isNull(bookmarks.deletedAt))
    .all();

  const countMap = new Map<string, number>();
  for (const rel of relations) {
    countMap.set(rel.tagId, (countMap.get(rel.tagId) ?? 0) + 1);
  }

  return c.json({
    ok: true,
    data: allTags.map((t) => ({
      ...t,
      bookmarkCount: countMap.get(t.id) ?? 0,
    })),
  });
});

workspaceRoutes.post('/tags', async (c) => {
  const input = RenameTagInputSchema.parse(await c.req.json());
  const normalizedName = input.name.trim();
  const existing = db.select().from(tags).where(eq(tags.name, normalizedName)).get();
  if (existing) {
    return c.json({ ok: true, data: existing });
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.insert(tags)
    .values({
      id,
      name: normalizedName,
      color: input.color ?? null,
      createdAt: now,
    })
    .run();

  const created = db.select().from(tags).where(eq(tags.id, id)).get()!;
  return c.json({ ok: true, data: created }, 201);
});

workspaceRoutes.patch('/tags/:id', async (c) => {
  const id = c.req.param('id');
  const input = RenameTagInputSchema.parse(await c.req.json());
  const existing = db.select().from(tags).where(eq(tags.id, id)).get();
  if (!existing) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.NOT_FOUND, message: '标签不存在' } },
      404,
    );
  }

  db.update(tags)
    .set({
      name: input.name,
      ...(input.color !== undefined ? { color: input.color } : {}),
    })
    .where(eq(tags.id, id))
    .run();

  const updated = db.select().from(tags).where(eq(tags.id, id)).get()!;
  return c.json({ ok: true, data: updated });
});

workspaceRoutes.post('/tags/merge', async (c) => {
  const { sourceTagIds, targetTagId } = MergeTagsInputSchema.parse(await c.req.json());
  const target = db.select().from(tags).where(eq(tags.id, targetTagId)).get();
  if (!target) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.NOT_FOUND, message: '目标标签不存在' } },
      404,
    );
  }

  const validSourceIds = sourceTagIds.filter((id) => id !== targetTagId);
  if (validSourceIds.length === 0) {
    return c.json({ ok: true, data: { mergedCount: 0 } });
  }

  const affectedLinks = db
    .select()
    .from(bookmarkTags)
    .where(inArray(bookmarkTags.tagId, validSourceIds))
    .all();

  for (const link of affectedLinks) {
    db.insert(bookmarkTags)
      .values({ bookmarkId: link.bookmarkId, tagId: targetTagId })
      .onConflictDoNothing()
      .run();
  }

  db.delete(tags).where(inArray(tags.id, validSourceIds)).run();
  for (const link of affectedLinks) {
    upsertBookmarkFts(link.bookmarkId);
  }

  return c.json({ ok: true, data: { mergedCount: validSourceIds.length } });
});

workspaceRoutes.delete('/tags/orphans', (c) => {
  const usedTagIds = new Set(
    db
      .select({ tagId: bookmarkTags.tagId })
      .from(bookmarkTags)
      .all()
      .map((r) => r.tagId),
  );
  const allTags = db.select({ id: tags.id }).from(tags).all();
  const orphanIds = allTags.filter((t) => !usedTagIds.has(t.id)).map((t) => t.id);

  if (orphanIds.length > 0) {
    db.delete(tags).where(inArray(tags.id, orphanIds)).run();
  }
  return c.json({ ok: true, data: { deletedCount: orphanIds.length } });
});

workspaceRoutes.delete('/tags/:id', (c) => {
  const id = c.req.param('id');
  db.delete(tags).where(eq(tags.id, id)).run();
  return c.json({ ok: true, data: { deletedId: id } });
});

// ============================================================================
// 回收站一键清空
// ============================================================================
workspaceRoutes.delete('/trash/empty', (c) => {
  const deletedBms = db
    .select({ id: bookmarks.id })
    .from(bookmarks)
    .where(isNotNull(bookmarks.deletedAt))
    .all();
  const deletedGrps = db
    .select({ id: groups.id })
    .from(groups)
    .where(isNotNull(groups.deletedAt))
    .all();

  if (deletedBms.length > 0) {
    db.delete(bookmarks).where(isNotNull(bookmarks.deletedAt)).run();
  }
  if (deletedGrps.length > 0) {
    db.delete(groups).where(isNotNull(groups.deletedAt)).run();
  }

  return c.json({
    ok: true,
    data: {
      purgedBookmarks: deletedBms.length,
      purgedGroups: deletedGrps.length,
    },
  });
});
