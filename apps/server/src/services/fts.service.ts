import { eq, isNull } from 'drizzle-orm';
import { db, sqlite } from '../db/index.js';
import { bookmarkTags, bookmarks, tags } from '../db/schema.js';

/**
 * 同步单条书签到 SQLite FTS5 全文检索虚拟表（Phase 1）
 */
export function upsertBookmarkFts(bookmarkId: string): void {
  const row = db.select().from(bookmarks).where(eq(bookmarks.id, bookmarkId)).get();
  sqlite.prepare('DELETE FROM bookmarks_fts WHERE bookmark_id = ?').run(bookmarkId);

  if (!row || row.deletedAt) return;

  const tagNames = db
    .select({ name: tags.name })
    .from(bookmarkTags)
    .innerJoin(tags, eq(bookmarkTags.tagId, tags.id))
    .where(eq(bookmarkTags.bookmarkId, bookmarkId))
    .all()
    .map((t) => t.name)
    .join(' ');

  sqlite
    .prepare(
      'INSERT INTO bookmarks_fts (bookmark_id, title, description, ai_summary, url_wan, tags_text) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(row.id, row.title, row.description ?? '', row.aiSummary ?? '', row.urlWan ?? '', tagNames);
}

export function removeBookmarkFts(bookmarkId: string): void {
  sqlite.prepare('DELETE FROM bookmarks_fts WHERE bookmark_id = ?').run(bookmarkId);
}

export function rebuildAllFts(): number {
  sqlite.exec('DELETE FROM bookmarks_fts;');
  const active = db
    .select({ id: bookmarks.id })
    .from(bookmarks)
    .where(isNull(bookmarks.deletedAt))
    .all();
  for (const row of active) {
    upsertBookmarkFts(row.id);
  }
  return active.length;
}
