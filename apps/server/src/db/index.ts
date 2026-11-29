import crypto from 'node:crypto';
import { DEFAULT_SEARCH_ENGINES } from '@navimark/shared';
import Database from 'better-sqlite3';
import { count } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { env } from '../config/env.js';
import { hashPassword } from '../services/crypto.service.js';
import * as schema from './schema.js';

export function createDatabase(dbPath = env.dbPath) {
  const sqlite = new Database(dbPath);

  // 开启 WAL 模式、外键约束与并发忙等待超时 (TECH_STACK 2.4)
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');

  const db = drizzle(sqlite, { schema });
  return { sqlite, db };
}

export const { sqlite, db } = createDatabase();

/**
 * 尝试按需加载 sqlite-vec 向量检索扩展（可插拔，缺失时不影响核心服务启动）
 */
export async function tryLoadSqliteVec(rawDb: Database.Database = sqlite): Promise<boolean> {
  try {
    const sqliteVec = await import('sqlite-vec');
    sqliteVec.load(rawDb);
    return true;
  } catch {
    return false;
  }
}

/**
 * 初始化核心表结构、FTS5 全文检索虚拟表与默认种子数据
 */
export async function bootstrapDatabase(target = { sqlite, db }) {
  target.sqlite.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      totp_secret TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      user_agent TEXT,
      ip_address TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS api_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      scopes TEXT NOT NULL DEFAULT 'read,write,sync',
      last_used_at TEXT,
      expires_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_api_tokens_user_id ON api_tokens(user_id);

    CREATE TABLE IF NOT EXISTS groups (
      id TEXT PRIMARY KEY,
      parent_id TEXT,
      name TEXT NOT NULL,
      icon TEXT,
      description TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      visibility TEXT NOT NULL DEFAULT 'public',
      share_token TEXT UNIQUE,
      share_password_hash TEXT,
      share_expires_at TEXT,
      deleted_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_groups_parent_id ON groups(parent_id);
    CREATE INDEX IF NOT EXISTS idx_groups_visibility ON groups(visibility);

    CREATE TABLE IF NOT EXISTS bookmarks (
      id TEXT PRIMARY KEY,
      group_id TEXT REFERENCES groups(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      url_wan TEXT,
      url_lan TEXT,
      normalized_url TEXT,
      description TEXT,
      ai_summary TEXT,
      notes TEXT,
      icon_type TEXT NOT NULL DEFAULT 'letter',
      icon_value TEXT,
      visibility TEXT NOT NULL DEFAULT 'inherit',
      is_pinned INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      click_count INTEGER NOT NULL DEFAULT 0,
      last_visited_at TEXT,
      health_check_enabled INTEGER NOT NULL DEFAULT 0,
      health_check_type TEXT NOT NULL DEFAULT 'http',
      health_ignore_ssl INTEGER NOT NULL DEFAULT 0,
      health_status TEXT NOT NULL DEFAULT 'unknown',
      health_latency_ms INTEGER,
      health_checked_at TEXT,
      link_check_status TEXT,
      link_checked_at TEXT,
      deleted_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_bookmarks_group_id ON bookmarks(group_id);
    CREATE INDEX IF NOT EXISTS idx_bookmarks_normalized_url ON bookmarks(normalized_url);
    CREATE INDEX IF NOT EXISTS idx_bookmarks_visibility ON bookmarks(visibility);
    CREATE INDEX IF NOT EXISTS idx_bookmarks_updated_at ON bookmarks(updated_at);

    CREATE TABLE IF NOT EXISTS tags (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      color TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bookmark_tags (
      bookmark_id TEXT NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
      tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      PRIMARY KEY (bookmark_id, tag_id)
    );

    CREATE TABLE IF NOT EXISTS bookmark_embeddings (
      bookmark_id TEXT PRIMARY KEY REFERENCES bookmarks(id) ON DELETE CASCADE,
      model_name TEXT NOT NULL,
      vector TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS search_engines (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      shortcut TEXT NOT NULL UNIQUE,
      url_template TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT 'search',
      is_default INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS widgets (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      config_json TEXT NOT NULL DEFAULT '{}',
      visibility TEXT NOT NULL DEFAULT 'private',
      sort_order INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS todos (
      id TEXT PRIMARY KEY,
      content TEXT NOT NULL,
      is_completed INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      is_encrypted INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_cursors (
      client_id TEXT PRIMARY KEY,
      client_type TEXT NOT NULL,
      last_sync_at TEXT NOT NULL,
      meta_json TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      level TEXT NOT NULL DEFAULT 'info',
      category TEXT NOT NULL DEFAULT 'system',
      action TEXT NOT NULL,
      message TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT 'system',
      method TEXT,
      path TEXT,
      status_code INTEGER,
      duration_ms INTEGER,
      ip_address TEXT,
      detail_json TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_level ON audit_logs(level);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_category ON audit_logs(category);

    -- SQLite FTS5 全文检索虚拟表 (TECH_STACK 4.3)
    CREATE VIRTUAL TABLE IF NOT EXISTS bookmarks_fts USING fts5(
      bookmark_id UNINDEXED,
      title,
      description,
      ai_summary,
      url_wan,
      tags_text
    );
  `);

  // 预置默认聚合外部搜索引擎
  const engineCount = target.db.select({ value: count() }).from(schema.searchEngines).get();
  if ((engineCount?.value ?? 0) === 0) {
    for (const preset of DEFAULT_SEARCH_ENGINES) {
      target.db.insert(schema.searchEngines).values(preset).run();
    }
  }

  // 支持通过环境变量静默完成首次管理员初始化 (PRD 3.6.1)
  const userCount = target.db.select({ value: count() }).from(schema.users).get();
  if ((userCount?.value ?? 0) === 0 && env.initAdminUser && env.initAdminPass) {
    const now = new Date().toISOString();
    const passwordHash = await hashPassword(env.initAdminPass);
    target.db
      .insert(schema.users)
      .values({
        id: `usr_${crypto.randomUUID()}`,
        username: env.initAdminUser,
        passwordHash,
        createdAt: now,
      })
      .run();

    target.db
      .insert(schema.systemSettings)
      .values({
        key: 'site_config',
        valueJson: JSON.stringify({
          siteName: env.initSiteName ?? 'NaviMark',
          siteSubtitle: '精密书签启动台与自托管导航',
          accessMode: 'dual',
          defaultTheme: 'dark',
          defaultViewMode: 'card',
        }),
        isEncrypted: false,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .run();
  }
}
