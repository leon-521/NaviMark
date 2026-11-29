import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

// ============================================================================
// 1. 用户、会话与 API Token (PRD 5.1)
// ============================================================================
export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  totpSecret: text('totp_secret'),
  createdAt: text('created_at').notNull(),
});

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    userAgent: text('user_agent'),
    ipAddress: text('ip_address'),
    expiresAt: text('expires_at').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('idx_sessions_user_id').on(table.userId)],
);

export const apiTokens = sqliteTable(
  'api_tokens',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    scopes: text('scopes').notNull().default('read,write,sync'),
    lastUsedAt: text('last_used_at'),
    expiresAt: text('expires_at'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('idx_api_tokens_user_id').on(table.userId)],
);

// ============================================================================
// 2. 分组体系（最多支持 2 级层级 + 三态可见性 + 单分组加密分享）
// ============================================================================
export const groups = sqliteTable(
  'groups',
  {
    id: text('id').primaryKey(),
    parentId: text('parent_id'),
    name: text('name').notNull(),
    icon: text('icon'),
    description: text('description'),
    sortOrder: integer('sort_order').notNull().default(0),
    visibility: text('visibility', { enum: ['public', 'private', 'unlisted'] })
      .notNull()
      .default('public'),
    shareToken: text('share_token').unique(),
    sharePasswordHash: text('share_password_hash'),
    shareExpiresAt: text('share_expires_at'),
    deletedAt: text('deleted_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_groups_parent_id').on(table.parentId),
    index('idx_groups_visibility').on(table.visibility),
  ],
);

// ============================================================================
// 3. 书签主表（双链路 URL + 本地化图标 + Homelab 健康拨测 + 死链巡检）
// ============================================================================
export const bookmarks = sqliteTable(
  'bookmarks',
  {
    id: text('id').primaryKey(),
    groupId: text('group_id').references(() => groups.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    urlWan: text('url_wan'),
    urlLan: text('url_lan'),
    normalizedUrl: text('normalized_url'),
    description: text('description'),
    aiSummary: text('ai_summary'),
    notes: text('notes'),
    iconType: text('icon_type', { enum: ['fetched', 'upload', 'iconify', 'letter'] })
      .notNull()
      .default('letter'),
    iconValue: text('icon_value'),
    visibility: text('visibility', { enum: ['inherit', 'public', 'private'] })
      .notNull()
      .default('inherit'),
    isPinned: integer('is_pinned', { mode: 'boolean' }).notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    clickCount: integer('click_count').notNull().default(0),
    lastVisitedAt: text('last_visited_at'),
    healthCheckEnabled: integer('health_check_enabled', { mode: 'boolean' })
      .notNull()
      .default(false),
    healthCheckType: text('health_check_type', { enum: ['http', 'tcp'] })
      .notNull()
      .default('http'),
    healthIgnoreSsl: integer('health_ignore_ssl', { mode: 'boolean' }).notNull().default(false),
    healthStatus: text('health_status', { enum: ['unknown', 'up', 'degraded', 'down'] })
      .notNull()
      .default('unknown'),
    healthLatencyMs: integer('health_latency_ms'),
    healthCheckedAt: text('health_checked_at'),
    linkCheckStatus: text('link_check_status', {
      enum: ['ok', 'redirect', 'restricted', 'dead'],
    }),
    linkCheckedAt: text('link_checked_at'),
    deletedAt: text('deleted_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_bookmarks_group_id').on(table.groupId),
    index('idx_bookmarks_normalized_url').on(table.normalizedUrl),
    index('idx_bookmarks_visibility').on(table.visibility),
    index('idx_bookmarks_updated_at').on(table.updatedAt),
  ],
);

// ============================================================================
// 4. 标签与向量嵌入表
// ============================================================================
export const tags = sqliteTable('tags', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  color: text('color'),
  createdAt: text('created_at').notNull(),
});

export const bookmarkTags = sqliteTable(
  'bookmark_tags',
  {
    bookmarkId: text('bookmark_id')
      .notNull()
      .references(() => bookmarks.id, { onDelete: 'cascade' }),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.bookmarkId, table.tagId] })],
);

export const bookmarkEmbeddings = sqliteTable('bookmark_embeddings', {
  bookmarkId: text('bookmark_id')
    .primaryKey()
    .references(() => bookmarks.id, { onDelete: 'cascade' }),
  modelName: text('model_name').notNull(),
  vector: text('vector').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// ============================================================================
// 5. 辅助系统与桌面小组件配置表 (PRD 5.2)
// ============================================================================
export const searchEngines = sqliteTable('search_engines', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  shortcut: text('shortcut').notNull().unique(),
  urlTemplate: text('url_template').notNull(),
  icon: text('icon').notNull().default('search'),
  isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
});

export const widgets = sqliteTable('widgets', {
  id: text('id').primaryKey(),
  type: text('type', { enum: ['clock', 'weather', 'todo', 'homelab_stats'] }).notNull(),
  configJson: text('config_json').notNull().default('{}'),
  visibility: text('visibility', { enum: ['public', 'private'] })
    .notNull()
    .default('private'),
  sortOrder: integer('sort_order').notNull().default(0),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
});

export const todos = sqliteTable('todos', {
  id: text('id').primaryKey(),
  content: text('content').notNull(),
  isCompleted: integer('is_completed', { mode: 'boolean' }).notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: text('created_at').notNull(),
});

export const systemSettings = sqliteTable('system_settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  isEncrypted: integer('is_encrypted', { mode: 'boolean' }).notNull().default(false),
  updatedAt: text('updated_at').notNull(),
});

export const syncCursors = sqliteTable('sync_cursors', {
  clientId: text('client_id').primaryKey(),
  clientType: text('client_type', { enum: ['extension', 'pwa'] }).notNull(),
  lastSyncAt: text('last_sync_at').notNull(),
  metaJson: text('meta_json').notNull().default('{}'),
});

// ============================================================================
// 6. 操作审查与系统错误日志表
// ============================================================================
export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    level: text('level', { enum: ['info', 'warn', 'error'] })
      .notNull()
      .default('info'),
    category: text('category').notNull().default('system'),
    action: text('action').notNull(),
    message: text('message').notNull(),
    actor: text('actor').notNull().default('system'),
    method: text('method'),
    path: text('path'),
    statusCode: integer('status_code'),
    durationMs: integer('duration_ms'),
    ipAddress: text('ip_address'),
    detailJson: text('detail_json'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_audit_logs_created_at').on(table.createdAt),
    index('idx_audit_logs_level').on(table.level),
    index('idx_audit_logs_category').on(table.category),
  ],
);
