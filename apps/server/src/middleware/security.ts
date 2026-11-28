import { API_ERROR_CODES } from '@navimark/shared';
import type { ErrorHandler } from 'hono';
import { createMiddleware } from 'hono/factory';
import { ZodError } from 'zod';

const buckets = new Map<string, { count: number; resetAt: number }>();

/**
 * 轻量内存滑动窗口限流器（保护 /auth/login 与 /setup/init 防暴力破解）
 */
export function rateLimitMiddleware(options: { max: number; windowMs: number }) {
  return createMiddleware(async (c, next) => {
    const ip =
      c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
      c.req.header('x-real-ip') ||
      'local';
    const key = `${c.req.path}:${ip}`;
    const now = Date.now();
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
