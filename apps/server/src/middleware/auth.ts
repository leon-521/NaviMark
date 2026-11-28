import { API_ERROR_CODES } from '@navimark/shared';
import { eq } from 'drizzle-orm';
import { getCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import { db } from '../db/index.js';
import { apiTokens, sessions, users } from '../db/schema.js';
import { sha256Hex } from '../services/crypto.service.js';

export interface AuthUser {
  id: string;
  username: string;
  authVia: 'session' | 'api_token';
}

export interface AppVariables {
  user: AuthUser | null;
}

export const SESSION_COOKIE_NAME = 'nm_session';

/**
 * 解析可选登录态（用于统一导航主页：访客与管理员自适应鉴权）
 * 同时支持 HttpOnly Session Cookie 与浏览器扩展 Bearer API Token
 */
export const optionalAuthMiddleware = createMiddleware<{ Variables: AppVariables }>(
  async (c, next) => {
    c.set('user', null);
    const nowIso = new Date().toISOString();

    // 1. Bearer API Token 鉴权（供浏览器扩展与自动化脚本调用）
    const authHeader = c.req.header('authorization');
    if (authHeader?.startsWith('Bearer ')) {
      const rawToken = authHeader.slice(7).trim();
      if (rawToken) {
        const tokenHash = sha256Hex(rawToken);
        const tokenRow = db
          .select()
          .from(apiTokens)
          .where(eq(apiTokens.tokenHash, tokenHash))
          .get();

        if (tokenRow && (!tokenRow.expiresAt || tokenRow.expiresAt > nowIso)) {
          const owner = db.select().from(users).where(eq(users.id, tokenRow.userId)).get();
          if (owner) {
            db.update(apiTokens)
              .set({ lastUsedAt: nowIso })
              .where(eq(apiTokens.id, tokenRow.id))
              .run();
            c.set('user', { id: owner.id, username: owner.username, authVia: 'api_token' });
            await next();
            return;
          }
        }
      }
    }

    // 2. HttpOnly Session Cookie 鉴权（供 Web 与 /admin 控制台调用）
    const sessionToken = getCookie(c, SESSION_COOKIE_NAME);
    if (sessionToken) {
      const tokenHash = sha256Hex(sessionToken);
      const sessionRow = db.select().from(sessions).where(eq(sessions.tokenHash, tokenHash)).get();

      if (sessionRow && sessionRow.expiresAt > nowIso) {
        const owner = db.select().from(users).where(eq(users.id, sessionRow.userId)).get();
        if (owner) {
          c.set('user', { id: owner.id, username: owner.username, authVia: 'session' });
        }
      }
    }

    await next();
  },
);

/**
 * 强制管理员鉴权守卫（所有私有读写、抓取与管理接口必须挂载）
 */
export const requireOwnerMiddleware = createMiddleware<{ Variables: AppVariables }>(
  async (c, next) => {
    const user = c.get('user');
    if (!user) {
      return c.json(
        {
          ok: false,
          error: {
            code: API_ERROR_CODES.UNAUTHORIZED,
            message: '请先登录管理员账号或提供有效的 API Token',
          },
        },
        401,
      );
    }
    await next();
  },
);
