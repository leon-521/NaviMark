import fs from 'node:fs';
import path from 'node:path';
import { API_ERROR_CODES } from '@navimark/shared';
import { Hono } from 'hono';
import { env } from '../config/env.js';
import { sqlite } from '../db/index.js';
import { type AppVariables, requireOwnerMiddleware } from '../middleware/auth.js';

export const backupsRoutes = new Hono<{ Variables: AppVariables }>();
backupsRoutes.use('*', requireOwnerMiddleware);

export async function createSqliteBackupSnapshot(): Promise<{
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

  // 仅保留最近 7 份快照 (PRD 7.2.5)
  const files = fs
    .readdirSync(env.backupsDir)
    .filter((f) => f.startsWith('navimark-') && f.endsWith('.db'))
    .sort()
    .reverse();

  for (const stale of files.slice(7)) {
    fs.unlinkSync(path.join(env.backupsDir, stale));
  }

  return {
    filename,
    sizeBytes: stat.size,
    createdAt: stat.mtime.toISOString(),
  };
}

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
