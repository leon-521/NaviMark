import fs from 'node:fs';
import path from 'node:path';
import { API_ERROR_CODES } from '@navimark/shared';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { env } from '../config/env.js';
import { db, sqlite } from '../db/index.js';
import { systemSettings } from '../db/schema.js';
import { type AppVariables, requireOwnerMiddleware } from '../middleware/auth.js';
import { rebuildAllFts } from '../services/fts.service.js';

export const backupsRoutes = new Hono<{ Variables: AppVariables }>();
backupsRoutes.use('*', requireOwnerMiddleware);

const BACKUP_CONFIG_KEY = 'backup_config';
const DEFAULT_RETENTION_COUNT = 7;

export function readBackupRetentionCount(): number {
  try {
    const row = db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, BACKUP_CONFIG_KEY))
      .get();
    if (!row) return DEFAULT_RETENTION_COUNT;
    const parsed = JSON.parse(row.valueJson) as { retentionCount?: number };
    const n = Number(parsed.retentionCount);
    if (Number.isInteger(n) && n >= 1 && n <= 30) return n;
    return DEFAULT_RETENTION_COUNT;
  } catch {
    return DEFAULT_RETENTION_COUNT;
  }
}

export async function createSqliteBackupSnapshot(options?: {
  skipPrune?: boolean;
  excludeFromPrune?: string;
}): Promise<{
  filename: string;
  sizeBytes: number;
  createdAt: string;
}> {
  fs.mkdirSync(env.backupsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `navimark-${stamp}.db`;
  const dest = path.join(env.backupsDir, filename);

  await sqlite.backup(dest);
  const stat = fs.statSync(dest);

  // 按后台配置的保留份数自动清理旧快照（默认 7 份，支持 1~30 份：PRD 3.6.2 & 7.2.5）
  if (!options?.skipPrune) {
    const retentionCount = readBackupRetentionCount();
    const files = fs
      .readdirSync(env.backupsDir)
      .filter((f) => f.startsWith('navimark-') && f.endsWith('.db'))
      .sort()
      .reverse();

    for (const stale of files.slice(retentionCount)) {
      if (options?.excludeFromPrune && stale === options.excludeFromPrune) continue;
      fs.unlinkSync(path.join(env.backupsDir, stale));
    }
  }

  return {
    filename,
    sizeBytes: stat.size,
    createdAt: stat.mtime.toISOString(),
  };
}

backupsRoutes.get('/config', (c) => {
  return c.json({ ok: true, data: { retentionCount: readBackupRetentionCount() } });
});

backupsRoutes.put('/config', async (c) => {
  const input = z
    .object({
      retentionCount: z.number().int().min(1).max(30),
    })
    .parse(await c.req.json());

  const now = new Date().toISOString();
  db.insert(systemSettings)
    .values({
      key: BACKUP_CONFIG_KEY,
      valueJson: JSON.stringify({ retentionCount: input.retentionCount }),
      isEncrypted: false,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: {
        valueJson: JSON.stringify({ retentionCount: input.retentionCount }),
        updatedAt: now,
      },
    })
    .run();

  return c.json({ ok: true, data: { retentionCount: input.retentionCount } });
});

backupsRoutes.get('/', (c) => {
  if (!fs.existsSync(env.backupsDir)) {
    return c.json({ ok: true, data: [] });
  }
  const files = fs
    .readdirSync(env.backupsDir)
    .filter((f) => f.endsWith('.db'))
    .map((filename) => {
      const stat = fs.statSync(path.join(env.backupsDir, filename));
      return {
        filename,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return c.json({ ok: true, data: files });
});

backupsRoutes.post('/trigger', async (c) => {
  const snapshot = await createSqliteBackupSnapshot();
  return c.json({ ok: true, data: snapshot }, 201);
});

const RESTORE_TABLES = [
  'users',
  'groups',
  'bookmarks',
  'tags',
  'bookmark_tags',
  'bookmark_embeddings',
  'api_tokens',
  'search_engines',
  'widgets',
  'todos',
  'system_settings',
  'sync_cursors',
] as const;

backupsRoutes.post('/:filename/restore', async (c) => {
  const rawName = c.req.param('filename');
  const safeName = path.basename(rawName);
  if (safeName !== rawName || !safeName.endsWith('.db')) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.VALIDATION_ERROR, message: '非法备份文件名' } },
      400,
    );
  }
  const fullPath = path.join(env.backupsDir, safeName);
  if (!fs.existsSync(fullPath)) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.NOT_FOUND, message: '备份快照不存在' } },
      404,
    );
  }

  // 校验 SQLite 3 文件头魔数
  const headerBuf = Buffer.alloc(16);
  const fd = fs.openSync(fullPath, 'r');
  try {
    fs.readSync(fd, headerBuf, 0, 16, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (headerBuf.toString('utf8') !== 'SQLite format 3\0') {
    return c.json(
      {
        ok: false,
        error: {
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: '快照文件不是有效的 SQLite 数据库',
        },
      },
      400,
    );
  }

  // 恢复前先自动保留一份当前数据库的安全快照（skipPrune 防止误删正在恢复的目标快照！）
  const preRestoreBackup =
    env.nodeEnv !== 'test'
      ? await createSqliteBackupSnapshot({ skipPrune: true, excludeFromPrune: safeName }).catch(
          () => null,
        )
      : null;

  if (!fs.existsSync(fullPath)) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.NOT_FOUND, message: '备份快照已不存在' } },
      404,
    );
  }

  sqlite.pragma('foreign_keys = OFF');
  let attached = false;
  try {
    sqlite.prepare('ATTACH DATABASE ? AS restore_src').run(fullPath);
    attached = true;

    const srcTables = new Set(
      (
        sqlite
          .prepare("SELECT name FROM restore_src.sqlite_master WHERE type = 'table'")
          .all() as Array<{ name: string }>
      ).map((r) => r.name),
    );
    const mainTables = new Set(
      (
        sqlite.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table'").all() as Array<{
          name: string;
        }>
      ).map((r) => r.name),
    );

    if (!srcTables.has('users') || !srcTables.has('groups') || !srcTables.has('bookmarks')) {
      return c.json(
        {
          ok: false,
          error: {
            code: API_ERROR_CODES.VALIDATION_ERROR,
            message: '快照缺少核心表结构（users/groups/bookmarks），已中止恢复',
          },
        },
        400,
      );
    }

    const runRestoreTx = sqlite.transaction(() => {
      for (const table of RESTORE_TABLES) {
        if (!mainTables.has(table)) continue;
        if (!srcTables.has(table)) {
          if (table !== 'users') {
            sqlite.exec(`DELETE FROM main."${table}";`);
          }
          continue;
        }
        const srcCols = (
          sqlite.prepare(`PRAGMA restore_src.table_info("${table}")`).all() as Array<{
            name: string;
          }>
        ).map((col) => col.name);
        const mainCols = new Set(
          (
            sqlite.prepare(`PRAGMA main.table_info("${table}")`).all() as Array<{ name: string }>
          ).map((col) => col.name),
        );
        const commonCols = srcCols.filter((col) => mainCols.has(col));
        if (commonCols.length === 0) continue;

        const quotedCols = commonCols.map((col) => `"${col}"`).join(', ');
        sqlite.exec(`DELETE FROM main."${table}";`);
        sqlite.exec(
          `INSERT INTO main."${table}" (${quotedCols}) SELECT ${quotedCols} FROM restore_src."${table}";`,
        );
      }

      if (mainTables.has('sessions')) {
        sqlite.exec(
          'DELETE FROM main."sessions" WHERE user_id NOT IN (SELECT id FROM main."users");',
        );
      }
    });

    runRestoreTx();
  } finally {
    if (attached) {
      try {
        sqlite.exec('DETACH DATABASE restore_src;');
      } catch {
        // ignore detach errors
      }
    }
    sqlite.pragma('foreign_keys = ON');
  }

  const rebuiltFtsCount = rebuildAllFts();

  return c.json({
    ok: true,
    data: {
      restoredFrom: safeName,
      preRestoreBackup,
      rebuiltFtsCount,
    },
  });
});

backupsRoutes.get('/:filename/download', (c) => {
  const rawName = c.req.param('filename');
  const safeName = path.basename(rawName);
  if (safeName !== rawName || !safeName.endsWith('.db')) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.VALIDATION_ERROR, message: '非法备份文件名' } },
      400,
    );
  }
  const fullPath = path.join(env.backupsDir, safeName);
  if (!fs.existsSync(fullPath)) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.NOT_FOUND, message: '备份快照不存在' } },
      404,
    );
  }
  const buffer = fs.readFileSync(fullPath);
  return c.body(buffer, 200, {
    'content-type': 'application/octet-stream',
    'content-disposition': `attachment; filename="${safeName}"`,
  });
});
