import crypto from 'node:crypto';
import {
  API_ERROR_CODES,
  PublicBookmarkSchema,
  PublicGroupSchema,
  PublicSiteConfigSchema,
  SharePasswordVerifyInputSchema,
} from '@navimark/shared';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { env } from '../config/env.js';
import { db } from '../db/index.js';
import {
  bookmarkTags,
  bookmarks,
  groups,
  searchEngines,
  systemSettings,
  tags,
} from '../db/schema.js';
import type { AppVariables } from '../middleware/auth.js';
import { rateLimitMiddleware, shouldUseSecureCookie } from '../middleware/security.js';
import { verifyPassword } from '../services/crypto.service.js';
import { readAppearanceConfig } from './widgets.routes.js';

export const publicRoutes = new Hono<{ Variables: AppVariables }>();

export function readPublicSiteConfig() {
  const setting = db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, 'site_config'))
    .get();
  if (!setting) {
    return PublicSiteConfigSchema.parse({});
  }
  try {
    return PublicSiteConfigSchema.parse(JSON.parse(setting.valueJson));
  } catch {
    return PublicSiteConfigSchema.parse({});
  }
}

function attachPublicTags(bookmarkIds: string[]) {
  if (bookmarkIds.length === 0)
    return new Map<string, Array<{ id: string; name: string; color: string | null }>>();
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

  const map = new Map<string, Array<{ id: string; name: string; color: string | null }>>();
  for (const row of rows) {
    const arr = map.get(row.bookmarkId) ?? [];
    arr.push({ id: row.id, name: row.name, color: row.color });
    map.set(row.bookmarkId, arr);
  }
  return map;
}

publicRoutes.get('/bootstrap', (c) => {
  const siteConfig = readPublicSiteConfig();
  const user = c.get('user');

  // 若站点开启「全站仅登录后可见」且当前未登录，直接拦截返回 401 (TECH_STACK 5)
  if (siteConfig.accessMode === 'private_only' && !user) {
    return c.json(
      {
        ok: false,
        error: {
          code: API_ERROR_CODES.UNAUTHORIZED,
          message: '当前站点设为私密访问模式，请先登录',
        },
      },
      401,
    );
  }

  // SQL 层强制过滤仅查询 public 且未软删除的分组
  const rawPublicGroups = db
    .select()
    .from(groups)
    .where(and(eq(groups.visibility, 'public'), isNull(groups.deletedAt)))
    .orderBy(asc(groups.sortOrder))
    .all();

  const publicGroupIds = new Set(rawPublicGroups.map((g) => g.id));
  // 父级约束子级：若一级父分组不是 public，则子分组同样排除 (PRD 2.2)
  const visibleGroups = rawPublicGroups.filter(
    (g) => g.parentId === null || publicGroupIds.has(g.parentId),
  );
  const visibleGroupIdList = visibleGroups.map((g) => g.id);

  const rawBookmarks =
    visibleGroupIdList.length === 0
      ? []
      : db
          .select()
          .from(bookmarks)
          .where(and(inArray(bookmarks.groupId, visibleGroupIdList), isNull(bookmarks.deletedAt)))
          .orderBy(asc(bookmarks.sortOrder))
          .all()
          .filter((bm) => bm.visibility !== 'private');

  const tagMap = attachPublicTags(rawBookmarks.map((b) => b.id));

  // 运行时白名单物理脱敏：PublicBookmarkSchema.parse 确保绝无 urlLan / notes 泄漏
  const safeGroups = visibleGroups.map((g) => PublicGroupSchema.parse(g));
  const safeBookmarks = rawBookmarks.map((bm) =>
    PublicBookmarkSchema.parse({
      ...bm,
      tags: tagMap.get(bm.id) ?? [],
    }),
  );

  const engines = db
    .select()
    .from(searchEngines)
    .where(eq(searchEngines.enabled, true))
    .orderBy(asc(searchEngines.sortOrder))
    .all();

  return c.json({
    ok: true,
    data: {
      site: siteConfig,
      appearance: readAppearanceConfig(),
      groups: safeGroups,
      bookmarks: safeBookmarks,
      searchEngines: engines,
    },
  });
});

function signShareUnlockCookie(token: string, passwordHash: string): string {
  return crypto
    .createHmac('sha256', env.appSecret)
    .update(`share-unlock:${token}:${passwordHash}`)
    .digest('hex');
}

function getShareCookieName(token: string): string {
  return `nm_share_${token.slice(0, 12)}`;
}

function isSafeTimingEqual(a: string | undefined, b: string): boolean {
  if (!a) return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isParentGroupAccessible(parentId: string | null): boolean {
  if (!parentId) return true;
  const parent = db.select().from(groups).where(eq(groups.id, parentId)).get();
  return Boolean(parent && !parent.deletedAt && parent.visibility !== 'private');
}

publicRoutes.post(
  '/share/:token/verify',
  rateLimitMiddleware({ max: 15, windowMs: 60_000 }),
  async (c) => {
    const siteConfig = readPublicSiteConfig();
    if (siteConfig.accessMode === 'private_only' && !c.get('user')) {
      return c.json(
        {
          ok: false,
          error: {
            code: API_ERROR_CODES.FORBIDDEN,
            message: '当前站点为纯私有模式，未开放专题分享',
          },
        },
        403,
      );
    }

    const token = c.req.param('token');
    const nowIso = new Date().toISOString();
    const sharedGroup = db
      .select()
      .from(groups)
      .where(and(eq(groups.shareToken, token), isNull(groups.deletedAt)))
      .get();

    if (
      !sharedGroup ||
      sharedGroup.visibility === 'private' ||
      !isParentGroupAccessible(sharedGroup.parentId) ||
      (sharedGroup.shareExpiresAt && sharedGroup.shareExpiresAt < nowIso)
    ) {
      return c.json(
        {
          ok: false,
          error: {
            code: API_ERROR_CODES.NOT_FOUND,
            message: '分享链接不存在或已过期',
          },
        },
        404,
      );
    }

    const { password } = SharePasswordVerifyInputSchema.parse(await c.req.json());
    if (
      sharedGroup.sharePasswordHash &&
      !(await verifyPassword(sharedGroup.sharePasswordHash, password))
    ) {
      return c.json(
        {
          ok: false,
          error: {
            code: API_ERROR_CODES.FORBIDDEN,
            message: '访问密码不正确',
          },
        },
        403,
      );
    }

    if (sharedGroup.sharePasswordHash) {
      const sig = signShareUnlockCookie(token, sharedGroup.sharePasswordHash);
      setCookie(c, getShareCookieName(token), sig, {
        httpOnly: true,
        sameSite: 'Lax',
        secure: shouldUseSecureCookie(c),
        path: '/',
        maxAge: 24 * 60 * 60,
      });
    }

    return c.json({ ok: true, data: { unlocked: true } });
  },
);

publicRoutes.get('/share/:token', (c) => {
  const siteConfig = readPublicSiteConfig();
  const isOwner = Boolean(c.get('user'));
  if (siteConfig.accessMode === 'private_only' && !isOwner) {
    return c.json(
      {
        ok: false,
        error: {
          code: API_ERROR_CODES.FORBIDDEN,
          message: '当前站点为纯私有模式，未开放专题分享',
        },
      },
      403,
    );
  }

  const token = c.req.param('token');
  const nowIso = new Date().toISOString();

  const sharedGroup = db
    .select()
    .from(groups)
    .where(and(eq(groups.shareToken, token), isNull(groups.deletedAt)))
    .get();

  if (
    !sharedGroup ||
    sharedGroup.visibility === 'private' ||
    !isParentGroupAccessible(sharedGroup.parentId) ||
    (sharedGroup.shareExpiresAt && sharedGroup.shareExpiresAt < nowIso)
  ) {
    return c.json(
      {
        ok: false,
        error: {
          code: API_ERROR_CODES.NOT_FOUND,
          message: '分享链接不存在或已过期',
        },
      },
      404,
    );
  }

  // 若分享分组设有访问密码，使用恒定时间比对校验 HttpOnly 签名解锁凭证（管理员本人免密）
  if (sharedGroup.sharePasswordHash && !isOwner) {
    const providedSig = getCookie(c, getShareCookieName(token));
    const expectedSig = signShareUnlockCookie(token, sharedGroup.sharePasswordHash);
    if (!isSafeTimingEqual(providedSig, expectedSig)) {
      return c.json(
        {
          ok: false,
          error: {
            code: 'SHARE_PASSWORD_REQUIRED',
            message: '该专题分享已加密，请输入访问密码',
            details: { groupName: sharedGroup.name },
          },
        },
        403,
      );
    }
  }

  const groupBookmarks = db
    .select()
    .from(bookmarks)
    .where(and(eq(bookmarks.groupId, sharedGroup.id), isNull(bookmarks.deletedAt)))
    .orderBy(asc(bookmarks.sortOrder))
    .all()
    .filter((bm) => bm.visibility !== 'private');

  const tagMap = attachPublicTags(groupBookmarks.map((b) => b.id));

  return c.json({
    ok: true,
    data: {
      group: PublicGroupSchema.parse(sharedGroup),
      bookmarks: groupBookmarks.map((bm) =>
        PublicBookmarkSchema.parse({
          ...bm,
          tags: tagMap.get(bm.id) ?? [],
        }),
      ),
    },
  });
});
