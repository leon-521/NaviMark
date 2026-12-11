import crypto from 'node:crypto';
import {
  API_ERROR_CODES,
  ChangePasswordInputSchema,
  LoginInputSchema,
  TotpConfirmInputSchema,
  TotpDisableInputSchema,
} from '@navimark/shared';
import { and, eq, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { authenticator } from 'otplib';
import { z } from 'zod';
import { db } from '../db/index.js';
import { apiTokens, sessions, systemSettings, users } from '../db/schema.js';
import {
  type AppVariables,
  SESSION_COOKIE_NAME,
  requireOwnerMiddleware,
} from '../middleware/auth.js';
import {
  rateLimitMiddleware,
  resolveClientIp,
  shouldUseSecureCookie,
} from '../middleware/security.js';
import {
  decryptSecret,
  encryptSecret,
  generateOpaqueToken,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from '../services/crypto.service.js';
import { notifyEventBackground } from '../services/notification.service.js';

const MAX_LOGIN_FAILURE_IPS = 10_000;
const loginFailureWindow = new Map<string, number[]>();

function recordLoginFailureAndAlert(ip: string, username: string) {
  const now = Date.now();
  if (loginFailureWindow.size >= MAX_LOGIN_FAILURE_IPS) {
    for (const [k, list] of loginFailureWindow.entries()) {
      const alive = list.filter((ts) => now - ts < 10 * 60_000);
      if (alive.length === 0) loginFailureWindow.delete(k);
      else loginFailureWindow.set(k, alive);
    }
    while (loginFailureWindow.size >= MAX_LOGIN_FAILURE_IPS) {
      const oldest = loginFailureWindow.keys().next().value;
      if (!oldest) break;
      loginFailureWindow.delete(oldest);
    }
  }
  const recent = (loginFailureWindow.get(ip) ?? []).filter((ts) => now - ts < 10 * 60_000);
  recent.push(now);
  loginFailureWindow.set(ip, recent);
  if (recent.length >= 3) {
    notifyEventBackground(
      'authFailure',
      {
        title: '管理员登录异常告警',
        body: `来源 IP ${ip} 在 10 分钟内连续尝试登录账号「${username}」失败 ${recent.length} 次，请留意是否遭遇密码试探。`,
        severity: 'warn',
      },
      ip,
    );
  }
}

export const authRoutes = new Hono<{ Variables: AppVariables }>();

authRoutes.post('/login', rateLimitMiddleware({ max: 10, windowMs: 60_000 }), async (c) => {
  const input = LoginInputSchema.parse(await c.req.json());
  const user = db.select().from(users).where(eq(users.username, input.username)).get();

  if (!user || !(await verifyPassword(user.passwordHash, input.password))) {
    recordLoginFailureAndAlert(resolveClientIp(c), input.username);
    return c.json(
      {
        ok: false,
        error: {
          code: API_ERROR_CODES.UNAUTHORIZED,
          message: '用户名或密码错误',
        },
      },
      401,
    );
  }

  // 若管理员已开启 TOTP 二步验证 (2FA)，必须校验 6 位动态验证码 (PRD 7.2.4)
  if (user.totpSecret) {
    if (!input.totpCode) {
      return c.json(
        {
          ok: false,
          error: {
            code: 'TOTP_REQUIRED',
            message: '已开启二步验证，请输入 6 位 TOTP 动态验证码',
          },
        },
        401,
      );
    }
    const plainSecret = decryptSecret(user.totpSecret);
    if (!authenticator.check(input.totpCode, plainSecret)) {
      recordLoginFailureAndAlert(resolveClientIp(c), input.username);
      return c.json(
        {
          ok: false,
          error: {
            code: API_ERROR_CODES.UNAUTHORIZED,
            message: '二步验证码错误或已过期',
          },
        },
        401,
      );
    }
  }

  const clientIp = resolveClientIp(c);
  loginFailureWindow.delete(clientIp);
  const { plainToken, tokenHash } = generateOpaqueToken('nms');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000); // 30 天有效期

  db.insert(sessions)
    .values({
      id: `ses_${crypto.randomUUID()}`,
      userId: user.id,
      tokenHash,
      userAgent: c.req.header('user-agent') ?? null,
      ipAddress: resolveClientIp(c),
      expiresAt: expiresAt.toISOString(),
      createdAt: now.toISOString(),
    })
    .run();

  setCookie(c, SESSION_COOKIE_NAME, plainToken, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: shouldUseSecureCookie(c),
    path: '/',
    expires: expiresAt,
  });

  return c.json({
    ok: true,
    data: {
      id: user.id,
      username: user.username,
    },
  });
});

authRoutes.post('/logout', (c) => {
  const raw = getCookie(c, SESSION_COOKIE_NAME);
  if (raw) {
    db.delete(sessions)
      .where(eq(sessions.tokenHash, sha256Hex(raw)))
      .run();
  }
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
  return c.json({ ok: true, data: { loggedOut: true } });
});

authRoutes.get('/me', (c) => {
  const user = c.get('user');
  return c.json({
    ok: true,
    data: {
      authenticated: Boolean(user),
      user,
    },
  });
});

// 浏览器扩展与自动化 API Token 签发与吊销 (PRD 3.6.2 & 7.2.4)
authRoutes.get('/tokens', requireOwnerMiddleware, (c) => {
  const user = c.get('user')!;
  const rows = db
    .select({
      id: apiTokens.id,
      name: apiTokens.name,
      scopes: apiTokens.scopes,
      lastUsedAt: apiTokens.lastUsedAt,
      expiresAt: apiTokens.expiresAt,
      createdAt: apiTokens.createdAt,
    })
    .from(apiTokens)
    .where(eq(apiTokens.userId, user.id))
    .all();

  return c.json({ ok: true, data: rows });
});

authRoutes.post('/tokens', requireOwnerMiddleware, async (c) => {
  const user = c.get('user')!;
  const schema = z.object({
    name: z.string().trim().min(1).max(60),
    scopes: z.string().default('read,write,sync'),
  });
  const body = schema.parse(await c.req.json());

  const { plainToken, tokenHash } = generateOpaqueToken('nmt');
  const id = `tok_${crypto.randomUUID()}`;
  const createdAt = new Date().toISOString();

  db.insert(apiTokens)
    .values({
      id,
      userId: user.id,
      name: body.name,
      tokenHash,
      scopes: body.scopes,
      createdAt,
    })
    .run();

  // 明文 Token 仅在创建时返回一次，数据库仅存 SHA-256 哈希
  return c.json({
    ok: true,
    data: {
      id,
      name: body.name,
      token: plainToken,
      scopes: body.scopes,
      createdAt,
    },
  });
});

authRoutes.delete('/tokens/:id', requireOwnerMiddleware, (c) => {
  const id = c.req.param('id');
  db.delete(apiTokens).where(eq(apiTokens.id, id)).run();
  return c.json({ ok: true, data: { deletedId: id } });
});

// 修改管理员密码（Argon2id 核验旧密 + 可选吊销其他在线会话）
authRoutes.post('/change-password', requireOwnerMiddleware, async (c) => {
  const authUser = c.get('user')!;
  const input = ChangePasswordInputSchema.parse(await c.req.json());
  const dbUser = db.select().from(users).where(eq(users.id, authUser.id)).get();

  if (!dbUser || !(await verifyPassword(dbUser.passwordHash, input.currentPassword))) {
    return c.json(
      {
        ok: false,
        error: {
          code: API_ERROR_CODES.UNAUTHORIZED,
          message: '当前密码验证失败',
        },
      },
      401,
    );
  }

  const nextHash = await hashPassword(input.newPassword);
  db.update(users).set({ passwordHash: nextHash }).where(eq(users.id, dbUser.id)).run();

  if (input.revokeOtherSessions) {
    const rawCookie = getCookie(c, SESSION_COOKIE_NAME);
    if (rawCookie) {
      db.delete(sessions)
        .where(and(eq(sessions.userId, dbUser.id), ne(sessions.tokenHash, sha256Hex(rawCookie))))
        .run();
    } else {
      db.delete(sessions).where(eq(sessions.userId, dbUser.id)).run();
    }
  }

  return c.json({ ok: true, data: { updated: true } });
});

// 在线会话查看与远程下线
authRoutes.get('/sessions', requireOwnerMiddleware, (c) => {
  const authUser = c.get('user')!;
  const rawCookie = getCookie(c, SESSION_COOKIE_NAME);
  const currentHash = rawCookie ? sha256Hex(rawCookie) : null;

  const list = db
    .select({
      id: sessions.id,
      userAgent: sessions.userAgent,
      ipAddress: sessions.ipAddress,
      expiresAt: sessions.expiresAt,
      createdAt: sessions.createdAt,
      tokenHash: sessions.tokenHash,
    })
    .from(sessions)
    .where(eq(sessions.userId, authUser.id))
    .all()
    .map(({ tokenHash, ...rest }) => ({
      ...rest,
      isCurrent: currentHash !== null && tokenHash === currentHash,
    }));

  return c.json({ ok: true, data: list });
});

authRoutes.delete('/sessions/:id', requireOwnerMiddleware, (c) => {
  const id = c.req.param('id');
  db.delete(sessions).where(eq(sessions.id, id)).run();
  return c.json({ ok: true, data: { revokedId: id } });
});

// ============================================================================
// TOTP 2FA 二步验证管理（otplib + AES-256-GCM 加密落盘）
// ============================================================================
authRoutes.get('/2fa/status', requireOwnerMiddleware, (c) => {
  const authUser = c.get('user')!;
  const row = db.select().from(users).where(eq(users.id, authUser.id)).get();
  return c.json({ ok: true, data: { enabled: Boolean(row?.totpSecret) } });
});

authRoutes.post('/2fa/setup', requireOwnerMiddleware, (c) => {
  const authUser = c.get('user')!;
  const secret = authenticator.generateSecret();
  const otpauthUrl = authenticator.keyuri(authUser.username, 'NaviMark', secret);
  const now = new Date().toISOString();

  db.insert(systemSettings)
    .values({
      key: `totp_pending_${authUser.id}`,
      valueJson: JSON.stringify({ encryptedSecret: encryptSecret(secret) }),
      isEncrypted: true,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: {
        valueJson: JSON.stringify({ encryptedSecret: encryptSecret(secret) }),
        updatedAt: now,
      },
    })
    .run();

  return c.json({
    ok: true,
    data: { secret, otpauthUrl },
  });
});

authRoutes.post('/2fa/enable', requireOwnerMiddleware, async (c) => {
  const authUser = c.get('user')!;
  const { code } = TotpConfirmInputSchema.parse(await c.req.json());
  const pendingKey = `totp_pending_${authUser.id}`;
  const pendingRow = db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, pendingKey))
    .get();

  if (!pendingRow) {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.VALIDATION_ERROR, message: '请先初始化 2FA 密钥' },
      },
      400,
    );
  }

  const { encryptedSecret } = JSON.parse(pendingRow.valueJson) as { encryptedSecret: string };
  const secret = decryptSecret(encryptedSecret);
  if (!authenticator.check(code, secret)) {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.VALIDATION_ERROR, message: '验证码校验失败，请重试' },
      },
      400,
    );
  }

  db.update(users).set({ totpSecret: encryptedSecret }).where(eq(users.id, authUser.id)).run();
  db.delete(systemSettings).where(eq(systemSettings.key, pendingKey)).run();

  return c.json({ ok: true, data: { enabled: true } });
});

authRoutes.post('/2fa/disable', requireOwnerMiddleware, async (c) => {
  const authUser = c.get('user')!;
  const { password, code } = TotpDisableInputSchema.parse(await c.req.json());
  const userRow = db.select().from(users).where(eq(users.id, authUser.id)).get();

  if (!userRow || !(await verifyPassword(userRow.passwordHash, password))) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.UNAUTHORIZED, message: '密码验证失败' } },
      401,
    );
  }

  if (userRow.totpSecret) {
    const plainSecret = decryptSecret(userRow.totpSecret);
    if (!authenticator.check(code, plainSecret)) {
      return c.json(
        { ok: false, error: { code: API_ERROR_CODES.VALIDATION_ERROR, message: '动态验证码错误' } },
        400,
      );
    }
  }

  db.update(users).set({ totpSecret: null }).where(eq(users.id, authUser.id)).run();
  return c.json({ ok: true, data: { enabled: false } });
});
