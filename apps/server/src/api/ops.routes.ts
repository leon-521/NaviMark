import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  API_ERROR_CODES,
  AiProviderConfigInputSchema,
  AppearanceConfigSchema,
  HomelabNetworkConfigSchema,
  HomelabTelemetryConfigSchema,
  PrivateGroupSchema,
  PublicSiteConfigSchema,
  SyncPushInputSchema,
  isBlockedCloudMetadataHost,
  isSyncCircuitBreakerTripped,
  normalizeUrl,
} from '@navimark/shared';
import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, lt } from 'drizzle-orm';
import { Hono } from 'hono';
import { EnvHttpProxyAgent, request } from 'undici';
import { z } from 'zod';
import { env } from '../config/env.js';
import { db, sqlite } from '../db/index.js';
import { auditLogs, bookmarks, groups, syncCursors, systemSettings, tags } from '../db/schema.js';
import { reloadHealthCheckSchedule } from '../jobs/scheduler.js';
import { type AppVariables, requireOwnerMiddleware } from '../middleware/auth.js';
import { classifyBookmarkWithAi, validateAiBaseUrl } from '../services/ai-engine.service.js';
import { decryptSecret, encryptSecret, maskSecret } from '../services/crypto.service.js';
import { removeBookmarkFts, upsertBookmarkFts } from '../services/fts.service.js';
import { probeBookmarkHealth } from '../services/health-checker.service.js';
import {
  clearTelemetryCache,
  fetchHomelabTelemetry,
  readTelemetryConfig,
  validateTelemetryEndpointUrl,
} from '../services/homelab-telemetry.service.js';
import { fetchFaviconForUrl, fetchUrlMetadata } from '../services/metadata-fetcher.service.js';
import {
  dispatchNotification,
  notifyEventBackground,
  readMaskedNotificationConfig,
  saveNotificationConfig,
} from '../services/notification.service.js';
import { createSqliteBackupSnapshot } from './backups.routes.js';
import { loadTagMapForBookmarks } from './bookmarks.routes.js';
import {
  fetchBingDailyWallpaper,
  fetchCityWeather,
  readAppearanceConfig,
  readHomelabConfig,
  saveUploadedImageAsset,
} from './widgets.routes.js';

export const opsRoutes = new Hono<{ Variables: AppVariables }>();
opsRoutes.use('*', requireOwnerMiddleware);

// 1. URL 元数据与本地 Favicon 抓取
opsRoutes.post('/metadata/fetch', async (c) => {
  const { url } = z.object({ url: z.string().url() }).parse(await c.req.json());
  const metadata = await fetchUrlMetadata(url);
  return c.json({ ok: true, data: metadata });
});

// 1.5 管理后台一键批量补全网站图标（支持仅补全缺失项、指定 ID 列表或强制刷新）
opsRoutes.post('/favicons/backfill', async (c) => {
  const rawBody = await c.req.json().catch(() => ({}));
  const input = z
    .object({
      bookmarkIds: z.array(z.string().min(1)).max(500).optional(),
      force: z.boolean().default(false),
      limit: z.number().int().min(1).max(300).default(150),
    })
    .parse(rawBody);

  const allActive = db
    .select({
      id: bookmarks.id,
      urlWan: bookmarks.urlWan,
      urlLan: bookmarks.urlLan,
      iconType: bookmarks.iconType,
      iconValue: bookmarks.iconValue,
    })
    .from(bookmarks)
    .where(
      input.bookmarkIds && input.bookmarkIds.length > 0
        ? and(inArray(bookmarks.id, input.bookmarkIds), isNull(bookmarks.deletedAt))
        : isNull(bookmarks.deletedAt),
    )
    .all();

  const needsBackfill = (bm: (typeof allActive)[number]) => {
    if (input.force) return true;
    if (bm.iconType === 'upload') return false;
    if (bm.iconType === 'fetched' && bm.iconValue && bm.iconValue.startsWith('/assets/favicons/')) {
      return false;
    }
    return true;
  };

  const candidates = allActive.filter(needsBackfill).slice(0, input.limit);
  const skipped = allActive.length - candidates.length;

  let updated = 0;
  let failed = 0;
  const hostCache = new Map<string, Promise<string | null>>();

  const getCachedIcon = (targetUrl: string): Promise<string | null> => {
    let cacheKey = targetUrl;
    try {
      cacheKey = new URL(targetUrl).origin;
    } catch {
      cacheKey = targetUrl;
    }
    const existing = hostCache.get(cacheKey);
    if (existing) return existing;
    const job = fetchFaviconForUrl(targetUrl);
    hostCache.set(cacheKey, job);
    return job;
  };

  const concurrency = 6;
  let cursor = 0;

  const worker = async () => {
    while (cursor < candidates.length) {
      const idx = cursor;
      cursor += 1;
      const bm = candidates[idx];
      if (!bm) continue;

      const targetUrl = bm.urlWan || bm.urlLan;
      if (!targetUrl) {
        failed += 1;
        continue;
      }

      const localIconUrl = await getCachedIcon(targetUrl);
      if (localIconUrl) {
        db.update(bookmarks)
          .set({
            iconType: 'fetched',
            iconValue: localIconUrl,
            updatedAt: new Date().toISOString(),
          })
          .where(eq(bookmarks.id, bm.id))
          .run();
        updated += 1;
      } else {
        failed += 1;
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, candidates.length) }, () => worker()),
  );

  return c.json({
    ok: true,
    data: {
      totalCandidates: candidates.length,
      processed: candidates.length,
      updated,
      skipped,
      failed,
    },
  });
});

// 2. Homelab 健康状态查询与即时拨测
opsRoutes.get('/health/status', (c) => {
  const monitored = db
    .select({
      id: bookmarks.id,
      title: bookmarks.title,
      healthStatus: bookmarks.healthStatus,
      healthLatencyMs: bookmarks.healthLatencyMs,
      healthCheckedAt: bookmarks.healthCheckedAt,
    })
    .from(bookmarks)
    .where(and(eq(bookmarks.healthCheckEnabled, true), isNull(bookmarks.deletedAt)))
    .all();

  return c.json({ ok: true, data: monitored });
});

opsRoutes.post('/health/check/:id', async (c) => {
  const id = c.req.param('id');
  const bm = db.select().from(bookmarks).where(eq(bookmarks.id, id)).get();
  if (!bm) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.NOT_FOUND, message: '书签不存在' } },
      404,
    );
  }

  const targetUrl = bm.urlLan || bm.urlWan;
  if (!targetUrl) {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.VALIDATION_ERROR, message: '书签无有效探测地址' },
      },
      400,
    );
  }

  const result = await probeBookmarkHealth({
    targetUrl,
    checkType: bm.healthCheckType,
    ignoreSsl: bm.healthIgnoreSsl,
  });

  const checkedAt = new Date().toISOString();
  db.update(bookmarks)
    .set({
      healthStatus: result.status,
      healthLatencyMs: result.latencyMs,
      healthCheckedAt: checkedAt,
    })
    .where(eq(bookmarks.id, id))
    .run();

  return c.json({ ok: true, data: { id, ...result, checkedAt } });
});

// 3. PWA 与浏览器扩展增量同步游标接口 (TECH_STACK 4.4 & 5)
opsRoutes.get('/sync/pull', (c) => {
  const since = c.req.query('since') ?? '1970-01-01T00:00:00.000Z';
  const cursor = new Date().toISOString();

  const updatedGroups = db
    .select()
    .from(groups)
    .where(and(gt(groups.updatedAt, since), isNull(groups.deletedAt)))
    .all()
    .map((g) =>
      PrivateGroupSchema.parse({
        ...g,
        hasSharePassword: Boolean(g.sharePasswordHash),
      }),
    );

  const updatedBookmarksRaw = db
    .select()
    .from(bookmarks)
    .where(and(gt(bookmarks.updatedAt, since), isNull(bookmarks.deletedAt)))
    .all();

  const tagMap = loadTagMapForBookmarks(updatedBookmarksRaw.map((b) => b.id));
  const updatedBookmarks = updatedBookmarksRaw.map((b) => ({
    ...b,
    tags: tagMap.get(b.id) ?? [],
  }));

  const deletedBookmarks = db
    .select({ id: bookmarks.id })
    .from(bookmarks)
    .where(and(gt(bookmarks.updatedAt, since), isNotNull(bookmarks.deletedAt)))
    .all();

  const deletedGroups = db
    .select({ id: groups.id })
    .from(groups)
    .where(and(gt(groups.updatedAt, since), isNotNull(groups.deletedAt)))
    .all();

  return c.json({
    ok: true,
    data: {
      cursor,
      groups: updatedGroups,
      bookmarks: updatedBookmarks,
      deletedBookmarkIds: deletedBookmarks.map((r) => r.id),
      deletedGroupIds: deletedGroups.map((r) => r.id),
    },
  });
});

// 双向增量推送（Last-Write-Wins 元数据合并 + 软删除 + 防误删熔断保护：TECH_STACK 4.4）
opsRoutes.post('/sync/push', async (c) => {
  const input = SyncPushInputSchema.parse(await c.req.json());
  const activeCount = db
    .select({ id: bookmarks.id })
    .from(bookmarks)
    .where(isNull(bookmarks.deletedAt))
    .all().length;

  if (!input.forceDeletes && isSyncCircuitBreakerTripped(input.deleteIds.length, activeCount)) {
    return c.json(
      {
        ok: false,
        error: {
          code: API_ERROR_CODES.SYNC_CIRCUIT_OPEN,
          message: `检测到单次待删除 ${input.deleteIds.length} 条书签（占全库 ${Math.round((input.deleteIds.length / Math.max(1, activeCount)) * 100)}%），同步已自动熔断暂停以防误删`,
          details: { pendingDeletes: input.deleteIds.length, totalBookmarks: activeCount },
        },
      },
      409,
    );
  }

  const now = new Date().toISOString();
  const appliedIds: Array<{ localIndex: number; serverId: string }> = [];

  const existingGroupIds = new Set(
    db
      .select({ id: groups.id })
      .from(groups)
      .where(isNull(groups.deletedAt))
      .all()
      .map((g) => g.id),
  );
  const resolveSafeGroupId = (gid: string | null | undefined): string | null => {
    if (!gid) return null;
    return existingGroupIds.has(gid) ? gid : null;
  };

  const runSyncTx = sqlite.transaction(() => {
    for (let i = 0; i < input.upserts.length; i += 1) {
      const item = input.upserts[i]!;
      const canonical = normalizeUrl(item.urlWan ?? item.urlLan ?? '');

      const existing = item.id
        ? db.select().from(bookmarks).where(eq(bookmarks.id, item.id)).get()
        : canonical
          ? db
              .select()
              .from(bookmarks)
              .where(and(eq(bookmarks.normalizedUrl, canonical), isNull(bookmarks.deletedAt)))
              .get()
          : undefined;

      if (existing) {
        // Last-Write-Wins：仅当客户端修改时间较新时覆盖；校验 groupId 存在防止外键 500；updatedAt 写入服务端时间保证其它客户端增量拉取不漏数据
        const incomingMs = Date.parse(item.updatedAt);
        const existingMs = Date.parse(existing.updatedAt);
        const isNewer =
          !Number.isNaN(incomingMs) && !Number.isNaN(existingMs)
            ? incomingMs >= existingMs
            : item.updatedAt >= existing.updatedAt;
        if (isNewer) {
          const nextUrlWan = item.urlWan !== undefined ? item.urlWan : existing.urlWan;
          const nextUrlLan = item.urlLan !== undefined ? item.urlLan : existing.urlLan;
          const nextGroupId =
            item.groupId !== undefined ? resolveSafeGroupId(item.groupId) : existing.groupId;
          db.update(bookmarks)
            .set({
              title: item.title,
              urlWan: nextUrlWan,
              urlLan: nextUrlLan,
              normalizedUrl: normalizeUrl(nextUrlWan ?? nextUrlLan ?? '') || existing.normalizedUrl,
              description: item.description ?? existing.description,
              notes: item.notes ?? existing.notes,
              groupId: nextGroupId,
              deletedAt: null,
              updatedAt: now,
            })
            .where(eq(bookmarks.id, existing.id))
            .run();
          upsertBookmarkFts(existing.id);
        }
        appliedIds.push({ localIndex: i, serverId: existing.id });
      } else {
        const id = `bm_${crypto.randomUUID()}`;
        db.insert(bookmarks)
          .values({
            id,
            groupId: resolveSafeGroupId(item.groupId),
            title: item.title,
            urlWan: item.urlWan ?? null,
            urlLan: item.urlLan ?? null,
            normalizedUrl: canonical || null,
            description: item.description ?? null,
            notes: item.notes ?? null,
            iconType: 'letter',
            iconValue: item.title.slice(0, 1).toUpperCase(),
            visibility: item.visibility,
            createdAt: now,
            updatedAt: now,
          })
          .run();
        upsertBookmarkFts(id);
        appliedIds.push({ localIndex: i, serverId: id });
      }
    }

    // 所有同步触发的删除均走软删除（30 天回收站）
    if (input.deleteIds.length > 0) {
      db.update(bookmarks)
        .set({ deletedAt: now, updatedAt: now })
        .where(inArray(bookmarks.id, input.deleteIds))
        .run();
      for (const delId of input.deleteIds) {
        removeBookmarkFts(delId);
      }
    }
  });
  runSyncTx();

  db.insert(syncCursors)
    .values({
      clientId: input.clientId,
      clientType: input.clientType,
      lastSyncAt: now,
      metaJson: JSON.stringify({ upserts: appliedIds.length, deletes: input.deleteIds.length }),
    })
    .onConflictDoUpdate({
      target: syncCursors.clientId,
      set: {
        lastSyncAt: now,
        metaJson: JSON.stringify({ upserts: appliedIds.length, deletes: input.deleteIds.length }),
      },
    })
    .run();

  return c.json({
    ok: true,
    data: {
      cursor: now,
      appliedIds,
      softDeletedCount: input.deleteIds.length,
    },
  });
});

// 4. BYOK AI 自动分类推荐与配置脱敏管理
opsRoutes.post('/ai/classify', async (c) => {
  const aiSetting = db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, 'ai_provider'))
    .get();

  if (!aiSetting) {
    return c.json(
      {
        ok: false,
        error: {
          code: API_ERROR_CODES.AI_NOT_CONFIGURED,
          message: '尚未在管理台配置 BYOK AI 模型密钥',
        },
      },
      400,
    );
  }

  const parsed = JSON.parse(aiSetting.valueJson) as {
    baseUrl: string;
    encryptedApiKey: string;
    chatModel: string;
  };
  const apiKey = decryptSecret(parsed.encryptedApiKey);

  const input = z
    .object({
      url: z.string().url(),
      title: z.string().min(1),
      description: z.string().nullable().optional(),
    })
    .parse(await c.req.json());

  const existingGroups = db
    .select({ name: groups.name })
    .from(groups)
    .where(isNull(groups.deletedAt))
    .all()
    .map((g) => g.name);
  const existingTags = db
    .select({ name: tags.name })
    .from(tags)
    .all()
    .map((t) => t.name);

  const suggestion = await classifyBookmarkWithAi(
    {
      baseUrl: parsed.baseUrl,
      apiKey,
      chatModel: parsed.chatModel,
      autoClassifyMode: 'suggest',
    },
    {
      ...input,
      existingGroups,
      existingTags,
    },
  );

  return c.json({ ok: true, data: suggestion });
});

// 5. 系统设置读写（含 AI Key AES-256-GCM 加密落盘与脱敏回显）
opsRoutes.get('/settings', (c) => {
  const siteRow = db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, 'site_config'))
    .get();
  const aiRow = db.select().from(systemSettings).where(eq(systemSettings.key, 'ai_provider')).get();

  let aiPublicView: {
    baseUrl: string;
    chatModel: string;
    embeddingModel: string;
    autoClassifyMode: string;
    maskedApiKey: string;
  } | null = null;
  if (aiRow) {
    const raw = JSON.parse(aiRow.valueJson) as {
      baseUrl: string;
      encryptedApiKey: string;
      chatModel: string;
      embeddingModel?: string;
      autoClassifyMode?: string;
    };
    let maskedApiKey = '密钥失效，请重新填写';
    try {
      const decrypted = decryptSecret(raw.encryptedApiKey);
      maskedApiKey = maskSecret(decrypted);
    } catch {
      // APP_SECRET 变更导致旧密文无法解密时，仍允许打开设置页重新配置
    }
    aiPublicView = {
      baseUrl: raw.baseUrl,
      chatModel: raw.chatModel,
      embeddingModel: raw.embeddingModel ?? '',
      autoClassifyMode: raw.autoClassifyMode ?? 'suggest',
      maskedApiKey,
    };
  }

  const telemetryCfg = readTelemetryConfig();
  return c.json({
    ok: true,
    data: {
      site: siteRow ? JSON.parse(siteRow.valueJson) : PublicSiteConfigSchema.parse({}),
      appearance: readAppearanceConfig(),
      homelab: readHomelabConfig(),
      telemetry: {
        enabled: telemetryCfg.enabled,
        provider: telemetryCfg.provider,
        endpointUrl: telemetryCfg.endpointUrl,
        hasToken: Boolean(telemetryCfg.apiToken),
      },
      aiProvider: aiPublicView,
    },
  });
});

opsRoutes.put('/settings/telemetry', async (c) => {
  const input = HomelabTelemetryConfigSchema.parse(await c.req.json());
  if (input.endpointUrl) {
    try {
      validateTelemetryEndpointUrl(input.endpointUrl);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('SSRF_BLOCKED:')) {
        throw err;
      }
      return c.json(
        {
          ok: false,
          error: {
            code: API_ERROR_CODES.VALIDATION_ERROR,
            message: err instanceof Error ? err.message : '遥测端点 URL 不合法',
          },
        },
        400,
      );
    }
  }
  const prev = readTelemetryConfig();
  const tokenToSave = input.apiToken !== undefined ? input.apiToken : prev.apiToken;
  const now = new Date().toISOString();

  db.insert(systemSettings)
    .values({
      key: 'telemetry_config',
      valueJson: JSON.stringify({
        enabled: input.enabled,
        provider: input.provider,
        endpointUrl: input.endpointUrl,
        encryptedApiToken: tokenToSave ? encryptSecret(tokenToSave) : null,
      }),
      isEncrypted: Boolean(tokenToSave),
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: {
        valueJson: JSON.stringify({
          enabled: input.enabled,
          provider: input.provider,
          endpointUrl: input.endpointUrl,
          encryptedApiToken: tokenToSave ? encryptSecret(tokenToSave) : null,
        }),
        isEncrypted: Boolean(tokenToSave),
        updatedAt: now,
      },
    })
    .run();

  clearTelemetryCache();
  return c.json({ ok: true, data: { saved: true } });
});

opsRoutes.get('/homelab/telemetry', async (c) => {
  const snapshot = await fetchHomelabTelemetry();
  return c.json({ ok: true, data: snapshot });
});

opsRoutes.put('/settings/appearance', async (c) => {
  const config = AppearanceConfigSchema.parse(await c.req.json());
  const now = new Date().toISOString();
  db.insert(systemSettings)
    .values({
      key: 'appearance_config',
      valueJson: JSON.stringify(config),
      isEncrypted: false,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: { valueJson: JSON.stringify(config), updatedAt: now },
    })
    .run();
  return c.json({ ok: true, data: config });
});

opsRoutes.put('/settings/homelab', async (c) => {
  const config = HomelabNetworkConfigSchema.parse(await c.req.json());
  const now = new Date().toISOString();
  db.insert(systemSettings)
    .values({
      key: 'homelab_config',
      valueJson: JSON.stringify(config),
      isEncrypted: false,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: { valueJson: JSON.stringify(config), updatedAt: now },
    })
    .run();

  reloadHealthCheckSchedule(config.healthCheckIntervalMin);
  return c.json({ ok: true, data: config });
});

opsRoutes.get('/weather', async (c) => {
  const city = c.req.query('city') || readAppearanceConfig().weatherCity || 'Shanghai';
  const data = await fetchCityWeather(city);
  return c.json({ ok: true, data });
});

opsRoutes.get('/wallpaper/bing', async (c) => {
  const data = await fetchBingDailyWallpaper();
  return c.json({ ok: true, data });
});

opsRoutes.post('/upload/asset', async (c) => {
  const kind = c.req.query('kind') === 'favicons' ? 'favicons' : 'wallpapers';
  const form = await c.req.formData();
  const file = form.get('file');
  if (!(file instanceof File)) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.VALIDATION_ERROR, message: '请上传图片文件' } },
      400,
    );
  }
  if (file.size > 10 * 1024 * 1024) {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.VALIDATION_ERROR, message: '上传图片不能超过 10MB' },
      },
      400,
    );
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.length > 10 * 1024 * 1024) {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.VALIDATION_ERROR, message: '上传图片不能超过 10MB' },
      },
      400,
    );
  }
  try {
    const url = await saveUploadedImageAsset(buffer, kind);
    return c.json({ ok: true, data: { url } }, 201);
  } catch {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.VALIDATION_ERROR, message: '图片格式不受支持或文件已损坏' },
      },
      400,
    );
  }
});

opsRoutes.put('/settings/site', async (c) => {
  const config = PublicSiteConfigSchema.parse(await c.req.json());
  const now = new Date().toISOString();
  db.insert(systemSettings)
    .values({
      key: 'site_config',
      valueJson: JSON.stringify(config),
      isEncrypted: false,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: { valueJson: JSON.stringify(config), updatedAt: now },
    })
    .run();

  return c.json({ ok: true, data: config });
});

opsRoutes.put('/settings/ai', async (c) => {
  const body = AiProviderConfigInputSchema.parse(await c.req.json());
  try {
    validateAiBaseUrl(body.baseUrl);
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('SSRF_BLOCKED:')) {
      throw err;
    }
    return c.json(
      {
        ok: false,
        error: {
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: err instanceof Error ? err.message : 'Base URL 不合法',
        },
      },
      400,
    );
  }
  const prevRow = db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, 'ai_provider'))
    .get();

  let encryptedApiKey = '';
  let plainKeyForMask = '';
  if (body.apiKey && body.apiKey.length > 0) {
    encryptedApiKey = encryptSecret(body.apiKey);
    plainKeyForMask = body.apiKey;
  } else if (prevRow) {
    try {
      const prev = JSON.parse(prevRow.valueJson) as { encryptedApiKey: string };
      encryptedApiKey = prev.encryptedApiKey;
      plainKeyForMask = decryptSecret(prev.encryptedApiKey);
    } catch {
      return c.json(
        {
          ok: false,
          error: {
            code: API_ERROR_CODES.VALIDATION_ERROR,
            message: '已保存的 API Key 解密失败（APP_SECRET 可能已变更），请重新填写 API Key',
          },
        },
        400,
      );
    }
  } else {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.VALIDATION_ERROR, message: '首次配置请填写 API Key' },
      },
      400,
    );
  }

  const now = new Date().toISOString();
  const payload = JSON.stringify({
    baseUrl: body.baseUrl,
    encryptedApiKey,
    chatModel: body.chatModel,
    embeddingModel: body.embeddingModel ?? '',
    autoClassifyMode: body.autoClassifyMode,
  });

  db.insert(systemSettings)
    .values({
      key: 'ai_provider',
      valueJson: payload,
      isEncrypted: true,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: { valueJson: payload, isEncrypted: true, updatedAt: now },
    })
    .run();

  return c.json({
    ok: true,
    data: {
      baseUrl: body.baseUrl,
      chatModel: body.chatModel,
      embeddingModel: body.embeddingModel ?? '',
      autoClassifyMode: body.autoClassifyMode,
      maskedApiKey: maskSecret(plainKeyForMask),
    },
  });
});

opsRoutes.delete('/settings/ai', (c) => {
  db.delete(systemSettings).where(eq(systemSettings.key, 'ai_provider')).run();
  return c.json({ ok: true, data: { cleared: true } });
});

// ============================================================================
// 7. 管理后台操作审查与系统错误日志查询 / 清理
// ============================================================================
opsRoutes.get('/logs', (c) => {
  const level = c.req.query('level') ?? 'all';
  const category = c.req.query('category') ?? 'all';
  const q = c.req.query('q')?.trim().toLowerCase() ?? '';
  const limit = Math.min(200, Math.max(1, Number(c.req.query('limit') ?? 50) || 50));
  const offset = Math.max(0, Number(c.req.query('offset') ?? 0) || 0);

  const conditions = [];
  if (level === 'info' || level === 'warn' || level === 'error') {
    conditions.push(eq(auditLogs.level, level));
  }
  if (category && category !== 'all') {
    conditions.push(eq(auditLogs.category, category));
  }

  const allMatched = db
    .select()
    .from(auditLogs)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(auditLogs.createdAt))
    .all();

  const filtered = q
    ? allMatched.filter((row) =>
        `${row.message} ${row.action} ${row.path ?? ''} ${row.actor} ${row.detailJson ?? ''}`
          .toLowerCase()
          .includes(q),
      )
    : allMatched;

  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const recent24h = db
    .select({ level: auditLogs.level })
    .from(auditLogs)
    .where(gte(auditLogs.createdAt, since24h))
    .all();

  let errors24h = 0;
  let warns24h = 0;
  for (const r of recent24h) {
    if (r.level === 'error') errors24h += 1;
    else if (r.level === 'warn') warns24h += 1;
  }
  const totalAll = db.select({ id: auditLogs.id }).from(auditLogs).all().length;

  return c.json({
    ok: true,
    data: {
      items: filtered.slice(offset, offset + limit),
      total: filtered.length,
      summary: {
        total: totalAll,
        actions24h: recent24h.length,
        warns24h,
        errors24h,
      },
    },
  });
});

opsRoutes.delete('/logs', async (c) => {
  const body = z
    .object({
      mode: z
        .enum(['older_than_30d', 'scanner_404', 'errors_only', 'all'])
        .default('older_than_30d'),
    })
    .parse(await c.req.json().catch(() => ({})));

  if (body.mode === 'all') {
    db.delete(auditLogs).run();
  } else if (body.mode === 'scanner_404') {
    db.delete(auditLogs)
      .where(and(eq(auditLogs.actor, 'anonymous'), eq(auditLogs.statusCode, 404)))
      .run();
  } else if (body.mode === 'errors_only') {
    db.delete(auditLogs).where(eq(auditLogs.level, 'error')).run();
  } else {
    const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    db.delete(auditLogs).where(lt(auditLogs.createdAt, cutoff)).run();
  }

  return c.json({ ok: true, data: { mode: body.mode } });
});

// ============================================================================
// 8. 项目版本信息与 GitHub 最新版本在线对照（30 分钟缓存，支持手动刷新）
// ============================================================================
const PROJECT_NAME = 'NaviMark';
const PROJECT_REPO_SLUG = 'leon-521/NaviMark';
const PROJECT_REPO_URL = 'https://github.com/leon-521/NaviMark';

function readLocalAppVersion(): string {
  const candidates = [
    path.resolve(process.cwd(), 'package.json'),
    path.resolve(process.cwd(), '../../package.json'),
    path.resolve(import.meta.dirname ?? '.', '../../package.json'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as { version?: string };
        if (parsed.version) return parsed.version;
      }
    } catch {
      // try next
    }
  }
  return '0.2.1';
}

function compareSemver(remote: string, local: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split('-')[0]!
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const r = parse(remote);
  const l = parse(local);
  const len = Math.max(r.length, l.length, 3);
  for (let i = 0; i < len; i += 1) {
    const rv = r[i] ?? 0;
    const lv = l[i] ?? 0;
    if (rv !== lv) return rv > lv ? 1 : -1;
  }
  return 0;
}

let versionCheckCache: {
  expiresAt: number;
  latestVersion: string | null;
  releaseUrl: string | null;
  checkedAt: string;
  checkError: string | null;
} | null = null;

function readUpgradeWebhookConfig(): {
  url: string;
  token: string;
  method: 'GET' | 'POST';
} | null {
  const rawUrl = (process.env.UPGRADE_WEBHOOK_URL ?? env.upgradeWebhookUrl ?? '').trim();
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    if (isBlockedCloudMetadataHost(parsed.hostname)) return null;
    const rawMethod = (process.env.UPGRADE_WEBHOOK_METHOD ?? 'POST').trim().toUpperCase();
    const method: 'GET' | 'POST' = rawMethod === 'GET' ? 'GET' : 'POST';
    const token = (process.env.UPGRADE_WEBHOOK_TOKEN ?? env.upgradeWebhookToken ?? '').trim();
    return { url: parsed.toString(), token, method };
  } catch {
    return null;
  }
}

const SERVER_BOOT_ID = crypto.randomUUID();

type UpgradeJobStatus = 'idle' | 'running' | 'unchanged' | 'failed';

interface UpgradeRuntimeState {
  status: UpgradeJobStatus;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
}

let upgradeLockUntil = 0;
let upgradeRuntimeState: UpgradeRuntimeState = {
  status: 'idle',
  startedAt: null,
  finishedAt: null,
  error: null,
};

opsRoutes.get('/version', async (c) => {
  const forceRefresh = c.req.query('refresh') === '1' || c.req.query('refresh') === 'true';
  const localOnly = c.req.query('localOnly') === '1' || c.req.query('localOnly') === 'true';
  const currentVersion = readLocalAppVersion();
  const upgradeConfigured = Boolean(readUpgradeWebhookConfig());
  const now = Date.now();

  if (localOnly) {
    const cachedLatest = versionCheckCache?.latestVersion ?? null;
    const hasUpdate = Boolean(cachedLatest && compareSemver(cachedLatest, currentVersion) > 0);
    return c.json({
      ok: true,
      data: {
        projectName: PROJECT_NAME,
        repoSlug: PROJECT_REPO_SLUG,
        repoUrl: PROJECT_REPO_URL,
        currentVersion,
        latestVersion: cachedLatest,
        hasUpdate,
        releaseUrl: versionCheckCache?.releaseUrl ?? `${PROJECT_REPO_URL}/releases`,
        checkedAt: versionCheckCache?.checkedAt ?? new Date(now).toISOString(),
        checkError: versionCheckCache?.checkError ?? null,
        upgradeConfigured,
        bootId: SERVER_BOOT_ID,
        upgradeState: upgradeRuntimeState,
      },
    });
  }

  if (!forceRefresh && versionCheckCache && versionCheckCache.expiresAt > now) {
    const hasUpdate = Boolean(
      versionCheckCache.latestVersion &&
        compareSemver(versionCheckCache.latestVersion, currentVersion) > 0,
    );
    return c.json({
      ok: true,
      data: {
        projectName: PROJECT_NAME,
        repoSlug: PROJECT_REPO_SLUG,
        repoUrl: PROJECT_REPO_URL,
        currentVersion,
        latestVersion: versionCheckCache.latestVersion,
        hasUpdate,
        releaseUrl: versionCheckCache.releaseUrl,
        checkedAt: versionCheckCache.checkedAt,
        checkError: versionCheckCache.checkError,
        upgradeConfigured,
        bootId: SERVER_BOOT_ID,
        upgradeState: upgradeRuntimeState,
      },
    });
  }

  const hasProxy = Boolean(
    process.env.HTTPS_PROXY ||
      process.env.https_proxy ||
      process.env.HTTP_PROXY ||
      process.env.http_proxy,
  );
  const dispatcher = hasProxy ? new EnvHttpProxyAgent({ connect: { timeout: 5000 } }) : undefined;

  let latestVersion: string | null = null;
  let releaseUrl: string | null = `${PROJECT_REPO_URL}/releases`;
  let checkError: string | null = null;

  try {
    const headers = {
      'user-agent': `NaviMark/${currentVersion}`,
      accept: 'application/vnd.github+json',
    };
    const relRes = await request(
      `https://api.github.com/repos/${PROJECT_REPO_SLUG}/releases/latest`,
      { dispatcher, headers, headersTimeout: 5000, bodyTimeout: 5000 },
    );

    if (relRes.statusCode === 200) {
      const rel = (await relRes.body.json()) as { tag_name?: string; html_url?: string };
      latestVersion = rel.tag_name?.replace(/^v/i, '') ?? null;
      releaseUrl = rel.html_url ?? releaseUrl;
    } else {
      await relRes.body.dump().catch(() => {});
      // 尚未发布正式 Release 时回退读取最新 Git Tag
      const tagRes = await request(
        `https://api.github.com/repos/${PROJECT_REPO_SLUG}/tags?per_page=1`,
        { dispatcher, headers, headersTimeout: 5000, bodyTimeout: 5000 },
      );
      if (tagRes.statusCode === 200) {
        const tagsList = (await tagRes.body.json()) as Array<{ name?: string }>;
        latestVersion = tagsList[0]?.name?.replace(/^v/i, '') ?? null;
      } else {
        await tagRes.body.dump().catch(() => {});
        checkError = `GitHub API HTTP ${tagRes.statusCode}`;
      }
    }
  } catch (err) {
    checkError = err instanceof Error ? err.message : '无法连接 GitHub 检查版本';
  } finally {
    await dispatcher?.close().catch(() => {});
  }

  const checkedAt = new Date().toISOString();
  versionCheckCache = {
    expiresAt: now + (checkError ? 5 * 60_000 : 30 * 60_000),
    latestVersion,
    releaseUrl,
    checkedAt,
    checkError,
  };

  const hasUpdate = Boolean(latestVersion && compareSemver(latestVersion, currentVersion) > 0);
  if (hasUpdate && latestVersion) {
    notifyEventBackground(
      'newVersion',
      {
        title: `发现新版本 v${latestVersion}`,
        body: `当前本地运行 v${currentVersion}，GitHub 已发布 v${latestVersion}。\n可在管理后台一键升级或查看更新日志：${releaseUrl ?? PROJECT_REPO_URL}`,
        severity: 'info',
      },
      `v${latestVersion}`,
    );
  }
  return c.json({
    ok: true,
    data: {
      projectName: PROJECT_NAME,
      repoSlug: PROJECT_REPO_SLUG,
      repoUrl: PROJECT_REPO_URL,
      currentVersion,
      latestVersion,
      hasUpdate,
      releaseUrl,
      checkedAt,
      checkError,
      upgradeConfigured,
      bootId: SERVER_BOOT_ID,
      upgradeState: upgradeRuntimeState,
    },
  });
});

// ============================================================================
// 9. 管理后台一键在线升级（先自动备份 SQLite，再调用内网 Watchtower / Webhook）
// ============================================================================
opsRoutes.post('/upgrade', async (c) => {
  const config = readUpgradeWebhookConfig();
  if (!config) {
    return c.json(
      {
        ok: false,
        error: {
          code: 'UPGRADE_NOT_CONFIGURED',
          message:
            '未配置自动升级执行器（UPGRADE_WEBHOOK_URL），请在 docker-compose.yml 中启用 Watchtower 升级服务。',
        },
      },
      400,
    );
  }

  const now = Date.now();
  if (now < upgradeLockUntil) {
    return c.json(
      {
        ok: false,
        error: {
          code: 'UPGRADE_IN_PROGRESS',
          message: '系统升级任务正在执行中，请稍候等待容器重建完成。',
        },
      },
      409,
    );
  }

  upgradeLockUntil = now + 300_000;
  const startedAtIso = new Date(now).toISOString();
  upgradeRuntimeState = {
    status: 'running',
    startedAt: startedAtIso,
    finishedAt: null,
    error: null,
  };
  const currentVersion = readLocalAppVersion();

  // 1. 升级前自动创建一次 SQLite 热备份快照，防止升级异常导致数据风险
  let backup: { filename: string; sizeBytes: number; createdAt: string } | null = null;
  if (env.nodeEnv !== 'test') {
    try {
      backup = await createSqliteBackupSnapshot();
    } catch (err) {
      upgradeLockUntil = 0;
      const errMsg = `升级前自动备份失败，已中止升级：${err instanceof Error ? err.message : String(err)}`;
      upgradeRuntimeState = {
        status: 'failed',
        startedAt: startedAtIso,
        finishedAt: new Date().toISOString(),
        error: errMsg,
      };
      return c.json(
        {
          ok: false,
          error: {
            code: 'BACKUP_FAILED',
            message: errMsg,
          },
        },
        500,
      );
    }
  }

  // 2. 触发内网 Watchtower HTTP API 或自定义升级 Webhook
  // 注意：Watchtower /v1/update 在拉取并重建当前容器前会保持连接打开，因此采用 2.5s 快速校验窗口：
  // - 若 2.5s 内返回 4xx/5xx 或连接拒绝，立即把错误反馈给管理员；
  // - 若 2.5s 内返回 2xx 或仍处于拉取镜像挂起状态，立即返回 202 让前端进入等待重启轮询。
  const headers: Record<string, string> = {
    'user-agent': `NaviMark/${currentVersion}`,
  };
  if (config.token) {
    headers.authorization = `Bearer ${config.token}`;
  }
  const payload =
    config.method === 'POST'
      ? JSON.stringify({
          event: 'navimark.upgrade',
          currentVersion,
          triggeredBy: c.get('user')?.username ?? 'admin',
          triggeredAt: new Date().toISOString(),
        })
      : undefined;
  if (payload) {
    headers['content-type'] = 'application/json';
  }

  const webhookPromise = request(config.url, {
    method: config.method,
    headers,
    body: payload,
    headersTimeout: 600_000,
    bodyTimeout: 600_000,
  })
    .then(async (res) => {
      const text = await res.body.text().catch(() => '');
      return { kind: 'response' as const, statusCode: res.statusCode, text };
    })
    .catch((err: unknown) => ({
      kind: 'error' as const,
      message: err instanceof Error ? err.message : String(err),
    }));

  const settleWindow = new Promise<{ kind: 'pending' }>((resolve) => {
    setTimeout(() => resolve({ kind: 'pending' }), 2500);
  });

  const outcome = await Promise.race([webhookPromise, settleWindow]);

  if (outcome.kind === 'error') {
    upgradeLockUntil = 0;
    const errMsg = `无法连接升级执行器：${outcome.message}`;
    upgradeRuntimeState = {
      status: 'failed',
      startedAt: startedAtIso,
      finishedAt: new Date().toISOString(),
      error: errMsg,
    };
    return c.json(
      {
        ok: false,
        error: {
          code: 'UPGRADE_WEBHOOK_FAILED',
          message: errMsg,
        },
      },
      502,
    );
  }

  if (outcome.kind === 'response' && outcome.statusCode >= 400) {
    upgradeLockUntil = 0;
    const hint = outcome.text.trim().slice(0, 160);
    const errMsg = `升级执行器返回 HTTP ${outcome.statusCode}${hint ? `：${hint}` : '（请检查 UPGRADE_WEBHOOK_TOKEN 配置）'}`;
    upgradeRuntimeState = {
      status: 'failed',
      startedAt: startedAtIso,
      finishedAt: new Date().toISOString(),
      error: errMsg,
    };
    return c.json(
      {
        ok: false,
        error: {
          code: 'UPGRADE_WEBHOOK_REJECTED',
          message: errMsg,
        },
      },
      502,
    );
  }

  // 若处于后台拉取中，跟踪 Watchtower 最终响应以便在未触发重建或出错时立即反馈给前端并释放锁
  if (outcome.kind === 'pending') {
    void webhookPromise
      .then((res) => {
        if (res.kind === 'error') {
          upgradeLockUntil = 0;
          upgradeRuntimeState = {
            status: 'failed',
            startedAt: startedAtIso,
            finishedAt: new Date().toISOString(),
            error: `升级执行器连接中断：${res.message}`,
          };
          return;
        }
        if (res.statusCode >= 400) {
          upgradeLockUntil = 0;
          const hint = res.text.trim().slice(0, 160);
          upgradeRuntimeState = {
            status: 'failed',
            startedAt: startedAtIso,
            finishedAt: new Date().toISOString(),
            error: `升级执行器返回 HTTP ${res.statusCode}${hint ? `：${hint}` : ''}`,
          };
          return;
        }
        // Watchtower 在重建当前容器前会先停止旧进程；若 5 秒后仍存活说明本次未检测到可更新镜像
        setTimeout(() => {
          upgradeLockUntil = 0;
          upgradeRuntimeState = {
            status: 'unchanged',
            startedAt: startedAtIso,
            finishedAt: new Date().toISOString(),
            error:
              '升级执行器已完成镜像检查，但容器未发生重启（可能远端新镜像仍在构建推送中，或当前已是最新镜像）。',
          };
        }, 5000).unref();
      })
      .catch(() => {
        upgradeLockUntil = 0;
      });
  } else {
    // 自定义异步 Webhook 快速返回 2xx 时保留 30 秒防重入锁
    upgradeLockUntil = Date.now() + 30_000;
  }

  return c.json(
    {
      ok: true,
      data: {
        status: outcome.kind === 'pending' ? 'upgrading' : 'triggered',
        currentVersion,
        bootId: SERVER_BOOT_ID,
        backup,
      },
    },
    202,
  );
});

// ============================================================================
// 10. 异常告警与消息推送通道配置（飞书 / 钉钉 / 企业微信 / Telegram / Bark / Webhook）
// ============================================================================
opsRoutes.get('/settings/notifications', (c) => {
  return c.json({ ok: true, data: readMaskedNotificationConfig() });
});

opsRoutes.put('/settings/notifications', async (c) => {
  try {
    const updated = saveNotificationConfig(await c.req.json());
    return c.json({ ok: true, data: updated });
  } catch (err) {
    if (err instanceof z.ZodError) throw err;
    const message = err instanceof Error ? err.message : '通知配置校验失败';
    if (message.startsWith('SSRF_BLOCKED:')) throw err;
    return c.json({ ok: false, error: { code: API_ERROR_CODES.VALIDATION_ERROR, message } }, 400);
  }
});

opsRoutes.post('/notifications/test', async (c) => {
  try {
    const result = await dispatchNotification(
      'test',
      {
        title: '通知推送测试成功',
        body: `来自 NaviMark v${readLocalAppVersion()} 的测试消息，当前告警通道已连通。`,
        severity: 'info',
      },
      { forceTest: true },
    );
    return c.json({ ok: true, data: result });
  } catch (err) {
    const message = err instanceof Error ? err.message : '测试消息发送失败';
    const isConfigErr =
      message.includes('请填写') || message.includes('需要配置') || message.includes('格式非法');
    return c.json(
      {
        ok: false,
        error: {
          code: isConfigErr ? API_ERROR_CODES.VALIDATION_ERROR : 'NOTIFICATION_FAILED',
          message,
        },
      },
      isConfigErr ? 400 : 502,
    );
  }
});
