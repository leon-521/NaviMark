import { API_ERROR_CODES } from '@navimark/shared';
import type { Context, ErrorHandler } from 'hono';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { ZodError } from 'zod';
import { env } from '../config/env.js';
import { writeAuditLog } from '../services/audit-log.service.js';

const MAX_RATE_LIMIT_BUCKETS = 10_000;
const buckets = new Map<string, { count: number; resetAt: number }>();

function pruneExpiredBuckets(now: number): void {
  if (buckets.size < MAX_RATE_LIMIT_BUCKETS) return;
  for (const [k, v] of buckets) {
    if (v.resetAt <= now) {
      buckets.delete(k);
    }
  }
  // 极端突发流量下按 FIFO 驱逐最早条目标记，防止内存无限增长
  while (buckets.size >= MAX_RATE_LIMIT_BUCKETS) {
    const oldest = buckets.keys().next().value;
    if (!oldest) break;
    buckets.delete(oldest);
  }
}

export function resolveClientIp(c: Context): string {
  if (env.trustProxy) {
    const realIp = c.req.header('x-real-ip')?.trim();
    if (realIp) return realIp;
    const xffHeader = c.req.header('x-forwarded-for');
    if (xffHeader) {
      const parts = xffHeader
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const rightmost = parts[parts.length - 1];
      if (rightmost) return rightmost;
    }
  }
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)
    ?.incoming;
  return incoming?.socket?.remoteAddress || 'local';
}

/**
 * 判断当前请求是否应下发 Secure Cookie：
 * - COOKIE_SECURE=true  -> 始终开启
 * - COOKIE_SECURE=false -> 始终关闭
 * - COOKIE_SECURE=auto  -> 仅在 HTTPS 请求或受信任反代透传 https 时开启（兼容局域网 HTTP 自托管 Docker 部署）
 */
export function shouldUseSecureCookie(c: Context): boolean {
  if (env.cookieSecure === 'true') return true;
  if (env.cookieSecure === 'false') return false;
  if (c.req.url.startsWith('https://')) return true;
  if (env.trustProxy) {
    const proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
    if (proto === 'https') return true;
  }
  return false;
}

/**
 * 轻量内存滑动窗口限流器（保护 /auth/login、/setup/init 与加密分享验证防暴力破解）
 */
export function rateLimitMiddleware(options: { max: number; windowMs: number }) {
  return createMiddleware(async (c, next) => {
    const ip = resolveClientIp(c);
    const key = `${c.req.path}:${ip}`;
    const now = Date.now();
    pruneExpiredBuckets(now);

    const current = buckets.get(key);
    if (!current || current.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      await next();
      return;
    }

    if (current.count >= options.max) {
      return c.json(
        {
          ok: false,
          error: {
            code: API_ERROR_CODES.RATE_LIMITED,
            message: '请求过于频繁，请稍后再试',
          },
        },
        429,
      );
    }

    current.count += 1;
    await next();
  });
}

export const globalErrorHandler: ErrorHandler = (err, c) => {
  if (err instanceof HTTPException) {
    return err.getResponse();
  }

  if (err instanceof SyntaxError && err.message.toLowerCase().includes('json')) {
    return c.json(
      {
        ok: false,
        error: {
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: '请求体 JSON 格式错误',
        },
      },
      400,
    );
  }

  if (err instanceof ZodError) {
    return c.json(
      {
        ok: false,
        error: {
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: err.issues[0]?.message ?? '请求参数校验失败',
          details: err.flatten(),
        },
      },
      400,
    );
  }

  if (err.message.startsWith('SSRF_BLOCKED:')) {
    writeAuditLog({
      level: 'warn',
      category: 'security',
      action: 'security.ssrf_blocked',
      message: err.message,
      method: c.req.method,
      path: c.req.path,
      statusCode: 403,
      ipAddress: resolveClientIp(c),
    });
    return c.json(
      {
        ok: false,
        error: {
          code: API_ERROR_CODES.SSRF_BLOCKED,
          message: err.message,
        },
      },
      403,
    );
  }

  console.error('[navimark:server] Unhandled error:', err);
  writeAuditLog({
    level: 'error',
    category: 'system',
    action: 'system.unhandled_error',
    message: err.message || '服务器内部错误',
    method: c.req.method,
    path: c.req.path,
    statusCode: 500,
    ipAddress: resolveClientIp(c),
    detail: {
      name: err.name,
      stack: err.stack?.split('\n').slice(0, 8).join('\n'),
    },
  });
  return c.json(
    {
      ok: false,
      error: {
        code: API_ERROR_CODES.INTERNAL_ERROR,
        message: '服务器内部错误',
      },
    },
    500,
  );
};
