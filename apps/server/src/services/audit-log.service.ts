import crypto from 'node:crypto';
import { createMiddleware } from 'hono/factory';
import { db, sqlite } from '../db/index.js';
import { auditLogs } from '../db/schema.js';
import type { AppVariables } from '../middleware/auth.js';
import { resolveClientIp } from '../middleware/security.js';

export type AuditLevel = 'info' | 'warn' | 'error';

export interface WriteAuditLogInput {
  level?: AuditLevel;
  category: string;
  action: string;
  message: string;
  actor?: string;
  method?: string | null;
  path?: string | null;
  statusCode?: number | null;
  durationMs?: number | null;
  ipAddress?: string | null;
  detail?: Record<string, unknown> | null;
}

const MAX_STORED_LOGS = 5000;
let writeCounter = 0;

function serializeAuditDetail(detail: Record<string, unknown> | null | undefined): string | null {
  if (!detail) return null;
  const serialized = JSON.stringify(detail);
  if (serialized.length <= 4000) return serialized;
  const compact: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(detail)) {
    if (typeof value === 'string' && value.length > 600) {
      compact[key] = `${value.slice(0, 600)}…`;
    } else {
      compact[key] = value;
    }
  }
  const compactSerialized = JSON.stringify(compact);
  if (compactSerialized.length <= 4000) return compactSerialized;
  return JSON.stringify({ truncated: true, preview: serialized.slice(0, 3800) });
}

/**
 * 安全写入操作审查/错误日志（绝不因日志落盘异常中断正常业务请求）
 */
export function writeAuditLog(input: WriteAuditLogInput): void {
  try {
    const detailJson = serializeAuditDetail(input.detail);
    db.insert(auditLogs)
      .values({
        id: `log_${crypto.randomUUID()}`,
        level: input.level ?? 'info',
        category: input.category,
        action: input.action,
        message: input.message.slice(0, 400),
        actor: input.actor ?? 'system',
        method: input.method ?? null,
        path: input.path ?? null,
        statusCode: input.statusCode ?? null,
        durationMs: input.durationMs ?? null,
        ipAddress: input.ipAddress ?? null,
        detailJson,
        createdAt: new Date().toISOString(),
      })
      .run();

    writeCounter += 1;
    if (writeCounter % 100 === 0) {
      sqlite
        .prepare(
          `DELETE FROM audit_logs WHERE id IN (
            SELECT id FROM audit_logs ORDER BY created_at DESC LIMIT -1 OFFSET ?
          )`,
        )
        .run(MAX_STORED_LOGS);
    }
  } catch {
    // 忽略日志写入异常（例如测试态内存库未建表时）
  }
}

function inferCategoryAndLabel(
  method: string,
  reqPath: string,
): { category: string; action: string; label: string } {
  const clean = reqPath.replace(/^\/api\/v1/, '');

  if (clean.startsWith('/auth')) {
    if (clean === '/auth/login')
      return { category: 'auth', action: 'auth.login', label: '管理员登录' };
    if (clean === '/auth/logout')
      return { category: 'auth', action: 'auth.logout', label: '退出登录' };
    if (clean.includes('/2fa'))
      return { category: 'auth', action: 'auth.2fa', label: '两步验证 (2FA) 变更' };
    if (clean.includes('/tokens'))
      return { category: 'auth', action: 'auth.token', label: 'API Token 管理' };
    if (clean.includes('/sessions'))
      return { category: 'auth', action: 'auth.session', label: '会话管理' };
    if (clean.includes('/change-password'))
      return { category: 'auth', action: 'auth.password', label: '修改管理员密码' };
    return { category: 'auth', action: 'auth.op', label: '认证与安全操作' };
  }
  if (clean.startsWith('/setup')) {
    return { category: 'system', action: 'setup.init', label: '站点首次初始化' };
  }
  if (clean.startsWith('/workspace/bookmarks')) {
    if (clean.endsWith('/reorder'))
      return { category: 'bookmark', action: 'bookmark.reorder', label: '调整书签排序' };
    if (clean.endsWith('/batch'))
      return { category: 'bookmark', action: 'bookmark.batch', label: '批量操作书签' };
    if (method === 'POST')
      return { category: 'bookmark', action: 'bookmark.create', label: '新增书签' };
    if (method === 'PATCH')
      return { category: 'bookmark', action: 'bookmark.update', label: '更新书签' };
    if (method === 'DELETE')
      return { category: 'bookmark', action: 'bookmark.delete', label: '删除书签' };
    return { category: 'bookmark', action: 'bookmark.query', label: '书签查询' };
  }
  if (clean.startsWith('/workspace/groups')) {
    if (clean.endsWith('/reorder'))
      return { category: 'group', action: 'group.reorder', label: '调整分类排序' };
    if (clean.endsWith('/share'))
      return { category: 'group', action: 'group.share', label: '更新专题分享配置' };
    if (method === 'POST') return { category: 'group', action: 'group.create', label: '新建分类' };
    if (method === 'PATCH') return { category: 'group', action: 'group.update', label: '编辑分类' };
    if (method === 'DELETE')
      return { category: 'group', action: 'group.delete', label: '删除分类' };
    return { category: 'group', action: 'group.query', label: '分类查询' };
  }
  if (clean.startsWith('/workspace/tags')) {
    return { category: 'tag', action: `tag.${method.toLowerCase()}`, label: '标签管理操作' };
  }
  if (clean.startsWith('/ai')) {
    if (clean.includes('batch-organize'))
      return { category: 'ai', action: 'ai.batch_organize', label: 'AI 批量整理书签' };
    if (clean.includes('architect'))
      return { category: 'ai', action: 'ai.architect', label: 'AI 分类体系规划' };
    if (clean.includes('rag-ask'))
      return { category: 'ai', action: 'ai.rag_ask', label: 'AI 语义问答' };
    if (clean.includes('enrich'))
      return { category: 'ai', action: 'ai.enrich', label: 'AI 补全元数据' };
    if (clean.includes('organize-tabs'))
      return { category: 'ai', action: 'ai.organize_tabs', label: 'AI 多标签页收纳' };
    return { category: 'ai', action: 'ai.request', label: 'AI 引擎调用' };
  }
  if (clean.startsWith('/governance')) {
    return { category: 'governance', action: 'governance.op', label: '数据治理操作' };
  }
  if (clean.startsWith('/backups')) {
    if (clean.endsWith('/restore'))
      return { category: 'backup', action: 'backup.restore', label: '从快照恢复数据库' };
    if (clean.endsWith('/config'))
      return { category: 'backup', action: 'backup.config', label: '更新备份保留策略' };
    return { category: 'backup', action: 'backup.op', label: '数据库备份快照' };
  }
  if (clean.startsWith('/transfer') || clean.startsWith('/engines')) {
    return { category: 'settings', action: 'transfer_engine.op', label: '导入导出与搜索引擎' };
  }
  if (
    clean.startsWith('/ops/settings') ||
    clean.startsWith('/widgets') ||
    clean.startsWith('/todos')
  ) {
    return { category: 'settings', action: 'settings.update', label: '系统设置更新' };
  }
  if (clean.startsWith('/ops/upgrade')) {
    return { category: 'ops', action: 'ops.upgrade', label: '触发系统在线升级' };
  }
  if (clean.startsWith('/ops/favicons')) {
    return { category: 'ops', action: 'ops.favicons_backfill', label: '批量补全网站图标' };
  }
  if (clean.startsWith('/ops/sync')) {
    return { category: 'ops', action: 'ops.sync', label: '多端书签增量同步' };
  }
  if (clean.startsWith('/ops/logs')) {
    return { category: 'system', action: 'system.logs', label: '清理审查日志' };
  }
  return {
    category: 'system',
    action: `http.${method.toLowerCase()}`,
    label: `${method} ${clean}`,
  };
}

/**
 * 全局 API 审查与错误日志中间件：
 * - 自动记录所有写操作（POST / PUT / PATCH / DELETE）与错误响应（status >= 400）
 * - 跳过高频点击埋点与日志查询自身，避免噪音刷屏
 */
export const auditTrailMiddleware = createMiddleware<{ Variables: AppVariables }>(
  async (c, next) => {
    const start = performance.now();
    await next();

    const method = c.req.method.toUpperCase();
    const reqPath = c.req.path;
    const status = c.res.status;
    const user = c.get('user');

    // 若已由 globalErrorHandler 记录（SSRF 403 或未捕获 500），避免同一请求重复写入两条日志
    if (c.error && (c.error.message.startsWith('SSRF_BLOCKED:') || status >= 500)) {
      return;
    }

    // 跳过高频低价值埋点、无噪声的匿名初始检测，以及公网扫描器触发的匿名 404 路由探测噪音
    if (reqPath.endsWith('/click')) return;
    if (method === 'GET' && status < 400) return;
    if (method === 'GET' && reqPath === '/api/v1/public/bootstrap' && status === 401) return;
    if (method === 'GET' && reqPath === '/api/v1/ops/logs' && status < 400) return;
    if (!user && status === 404) return;

    const durationMs = Math.round(performance.now() - start);
    const actor =
      user?.username ?? (reqPath.startsWith('/api/v1/auth/login') ? 'login' : 'anonymous');
    const ipAddress = resolveClientIp(c);
    const meta = inferCategoryAndLabel(method, reqPath);

    let level: AuditLevel = 'info';
    if (status >= 500) level = 'error';
    else if (status >= 400) level = 'warn';

    let errorDetail: Record<string, unknown> | null = null;
    let message = `${meta.label}（HTTP ${status}）`;

    if (status >= 400) {
      try {
        const cloned = c.res.clone();
        const contentType = cloned.headers.get('content-type') ?? '';
        if (contentType.includes('application/json')) {
          const body = (await cloned.json()) as {
            error?: { code?: string; message?: string };
          };
          if (body?.error?.message) {
            message = `${meta.label}失败：${body.error.message}`;
            errorDetail = {
              code: body.error.code ?? 'HTTP_ERROR',
              errorMessage: body.error.message,
            };
          }
        }
      } catch {
        // 无法克隆/解析响应体时保持默认摘要
      }
    }

    writeAuditLog({
      level,
      category: meta.category,
      action: meta.action,
      message,
      actor,
      method,
      path: reqPath,
      statusCode: status,
      durationMs,
      ipAddress,
      detail: errorDetail,
    });
  },
);
