import crypto from 'node:crypto';
import {
  API_ERROR_CODES,
  AiBatchOrganizeCommitInputSchema,
  AiBatchOrganizePreviewInputSchema,
  AiSemanticSearchInputSchema,
  PrivateBookmarkSchema,
  isSafeHttpUrl,
  normalizeUrl,
} from '@navimark/shared';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../db/index.js';
import { bookmarks, groups, systemSettings, tags, todos } from '../db/schema.js';
import { type AppVariables, requireOwnerMiddleware } from '../middleware/auth.js';
import {
  analyzeTaxonomyWithAi,
  answerBookmarkQuestionWithAi,
  classifyBookmarkWithAi,
  classifyBookmarksBatchWithAi,
  decomposeTodoWithAi,
  diagnoseDeadLinkWithAi,
  enrichBookmarkMetadataWithAi,
  extractPagePlainText,
  fetchAiProviderModels,
  identifyHomelabService,
  mergeBookmarkSummaryWithAi,
  organizeBrowserTabsWithAi,
  readStoredAiConfig,
  rebuildAllEmbeddings,
  runHybridSemanticSearch,
  summarizeBookmarkWithAi,
  testAiProviderConnection,
} from '../services/ai-engine.service.js';
import { removeBookmarkFts, upsertBookmarkFts } from '../services/fts.service.js';
import { loadTagMapForBookmarks, syncBookmarkTagNames } from './bookmarks.routes.js';

export const aiRoutes = new Hono<{ Variables: AppVariables }>();
aiRoutes.use('*', requireOwnerMiddleware);

interface BatchRollbackEntry {
  bookmarkId: string;
  previousGroupId: string | null;
  previousAiSummary: string | null;
  previousTags: string[];
}

// 1. 零侵入状态探测（未配置 AI 时返回 configured: false，前端据此完全隐藏 AI 入口）
aiRoutes.get('/status', (c) => {
  const cfg = readStoredAiConfig();
  const rollbackRow = db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, 'ai_last_batch_rollback'))
    .get();

  return c.json({
    ok: true,
    data: {
      configured: Boolean(cfg),
      autoClassifyMode: cfg?.autoClassifyMode ?? 'suggest',
      hasEmbeddingModel: Boolean(cfg?.embeddingModel),
      canRollbackLastBatch: Boolean(rollbackRow),
    },
  });
});

// 2. 一键连通性测试
aiRoutes.post('/test', async (c) => {
  const cfg = readStoredAiConfig();
  if (!cfg) {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.AI_NOT_CONFIGURED, message: '尚未配置 AI 引擎' },
      },
      400,
    );
  }
  const result = await testAiProviderConnection(cfg);
  return c.json({ ok: true, data: result });
});

// 拉取兼容接口提供的模型列表（允许在保存前直接使用表单输入的 Base URL 与 Key 拉取）
aiRoutes.post('/models', async (c) => {
  const input = z
    .object({
      baseUrl: z.string().trim().url('请输入合法的 Base URL').optional(),
      apiKey: z.string().trim().optional(),
    })
    .parse(await c.req.json().catch(() => ({})));

  const stored = readStoredAiConfig();
  const baseUrl = input.baseUrl || stored?.baseUrl;
  const normalizedInputBase = input.baseUrl?.replace(/\/+$/, '');
  const normalizedStoredBase = stored?.baseUrl.replace(/\/+$/, '');
  const canReuseStoredKey =
    Boolean(stored?.apiKey) &&
    (!normalizedInputBase || normalizedInputBase === normalizedStoredBase);
  const apiKey =
    input.apiKey !== undefined && input.apiKey.length > 0
      ? input.apiKey
      : canReuseStoredKey
        ? stored?.apiKey
        : undefined;

  if (!baseUrl) {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.VALIDATION_ERROR, message: '请先填写 OpenAI 兼容 Base URL' },
      },
      400,
    );
  }

  try {
    const models = await fetchAiProviderModels({ baseUrl, apiKey });
    return c.json({ ok: true, data: { models } });
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('SSRF_BLOCKED:')) {
      throw err;
    }
    if (err instanceof Error && err.message.includes('http:// 或 https://')) {
      return c.json(
        {
          ok: false,
          error: { code: API_ERROR_CODES.VALIDATION_ERROR, message: err.message },
        },
        400,
      );
    }
    return c.json(
      {
        ok: false,
        error: {
          code: 'AI_MODELS_FETCH_FAILED',
          message: err instanceof Error ? err.message : '无法拉取模型列表',
        },
      },
      502,
    );
  }
});

// 3. 单条智能分类、打标签与摘要推荐
aiRoutes.post('/classify', async (c) => {
  const cfg = readStoredAiConfig();
  if (!cfg) {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.AI_NOT_CONFIGURED, message: '尚未配置 AI 引擎' },
      },
      400,
    );
  }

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

  const excerpt = await extractPagePlainText(input.url, 1000);
  const suggestion = await classifyBookmarkWithAi(cfg, {
    ...input,
    excerpt,
    existingGroups,
    existingTags,
  });

  return c.json({ ok: true, data: suggestion });
});

// 4. 一键生成并落库单条书签 AI 摘要
aiRoutes.post('/summarize', async (c) => {
  const cfg = readStoredAiConfig();
  if (!cfg) {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.AI_NOT_CONFIGURED, message: '尚未配置 AI 引擎' },
      },
      400,
    );
  }

  const { bookmarkId } = z.object({ bookmarkId: z.string().min(1) }).parse(await c.req.json());
  const bm = db.select().from(bookmarks).where(eq(bookmarks.id, bookmarkId)).get();
  if (!bm) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.NOT_FOUND, message: '书签不存在' } },
      404,
    );
  }

  const targetUrl = bm.urlWan ?? bm.urlLan ?? '';
  const excerpt = targetUrl ? await extractPagePlainText(targetUrl, 1000) : '';
  const summary = await summarizeBookmarkWithAi(cfg, {
    url: targetUrl,
    title: bm.title,
    description: bm.description,
    excerpt,
  });

  db.update(bookmarks)
    .set({ aiSummary: summary, updatedAt: new Date().toISOString() })
    .where(eq(bookmarks.id, bookmarkId))
    .run();
  upsertBookmarkFts(bookmarkId);

  return c.json({ ok: true, data: { bookmarkId, aiSummary: summary } });
});

// 5. FTS5 + Embedding RRF 混合语义检索 (TECH_STACK 4.3)
aiRoutes.post('/semantic-search', async (c) => {
  const { query, limit } = AiSemanticSearchInputSchema.parse(await c.req.json());
  const ranked = await runHybridSemanticSearch(query, limit);
  if (ranked.length === 0) {
    return c.json({ ok: true, data: [] });
  }

  const ids = ranked.map((r) => r.bookmarkId);
  const rows = db
    .select()
    .from(bookmarks)
    .where(and(inArray(bookmarks.id, ids), isNull(bookmarks.deletedAt)))
    .all();

  const rowMap = new Map(rows.map((r) => [r.id, r]));
  const tagMap = loadTagMapForBookmarks(ids);

  const results = ranked
    .map((hit) => {
      const bm = rowMap.get(hit.bookmarkId);
      if (!bm) return null;
      return {
        bookmark: PrivateBookmarkSchema.parse({ ...bm, tags: tagMap.get(bm.id) ?? [] }),
        score: hit.score,
        matchedBy: hit.matchedBy,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  return c.json({ ok: true, data: results });
});

// 6. 手动重建全库向量索引
aiRoutes.post('/rebuild-vectors', async (c) => {
  const cfg = readStoredAiConfig();
  if (!cfg || !cfg.embeddingModel) {
    return c.json(
      {
        ok: false,
        error: {
          code: API_ERROR_CODES.AI_NOT_CONFIGURED,
          message: '请先在 AI 设置中配置 Embedding 模型',
        },
      },
      400,
    );
  }
  const indexed = await rebuildAllEmbeddings(cfg);
  return c.json({ ok: true, data: { indexed } });
});

// 7. 存量杂乱书签 AI 批量整理：预览 -> 勾选提交 -> 单次操作回滚 (PRD 3.4.4)
aiRoutes.post('/batch-organize/preview', async (c) => {
  const cfg = readStoredAiConfig();
  if (!cfg) {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.AI_NOT_CONFIGURED, message: '尚未配置 AI 引擎' },
      },
      400,
    );
  }

  const input = AiBatchOrganizePreviewInputSchema.parse(await c.req.json().catch(() => ({})));
  const candidates = input.bookmarkIds?.length
    ? db
        .select()
        .from(bookmarks)
        .where(and(inArray(bookmarks.id, input.bookmarkIds), isNull(bookmarks.deletedAt)))
        .all()
    : db
        .select()
        .from(bookmarks)
        .where(and(isNull(bookmarks.groupId), isNull(bookmarks.deletedAt)))
        .all()
        .slice(0, input.limit);

  const allGroups = db.select().from(groups).where(isNull(groups.deletedAt)).all();
  const groupNameMap = new Map(allGroups.map((g) => [g.id, g.name]));
  const existingGroupNames = allGroups.map((g) => g.name);
  const existingTags = db
    .select({ name: tags.name })
    .from(tags)
    .all()
    .map((t) => t.name);

  const validCandidates = candidates.filter((bm) => Boolean(bm.urlWan ?? bm.urlLan));
  if (validCandidates.length === 0) {
    return c.json({ ok: true, data: [] });
  }

  // 按每批 8 条并发批量 Prompt 分类，彻底解决串行调用 LLM 导致的 HTTP 504 网关超时
  const CHUNK_SIZE = 8;
  const chunks: Array<typeof validCandidates> = [];
  for (let i = 0; i < validCandidates.length; i += CHUNK_SIZE) {
    chunks.push(validCandidates.slice(i, i + CHUNK_SIZE));
  }

  const mergedMap = new Map<
    string,
    { suggestedGroup: string; suggestedTags: string[]; summary: string }
  >();
  await Promise.all(
    chunks.map(async (chunk) => {
      const batchResult = await classifyBookmarksBatchWithAi(cfg, {
        items: chunk.map((bm) => ({
          id: bm.id,
          url: bm.urlWan ?? bm.urlLan ?? '',
          title: bm.title,
          description: bm.description,
        })),
        existingGroups: existingGroupNames,
        existingTags,
      });
      for (const [k, v] of batchResult.entries()) {
        mergedMap.set(k, v);
      }
    }),
  );

  const suggestions = validCandidates
    .map((bm) => {
      const suggestion = mergedMap.get(bm.id);
      if (!suggestion) return null;
      return {
        bookmarkId: bm.id,
        title: bm.title,
        currentGroupName: bm.groupId ? (groupNameMap.get(bm.groupId) ?? '杂物箱') : '杂物箱',
        suggestedGroup: suggestion.suggestedGroup,
        suggestedTags: suggestion.suggestedTags,
        summary: suggestion.summary,
      };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null);

  if (suggestions.length === 0 && validCandidates.length > 0) {
    return c.json(
      {
        ok: false,
        error: {
          code: 'AI_BATCH_TIMEOUT',
          message: 'AI 模型响应超时或未能返回结构化结果，请调小单批数量或检查模型连通性',
        },
      },
      502,
    );
  }

  return c.json({ ok: true, data: suggestions });
});

aiRoutes.post('/batch-organize/commit', async (c) => {
  const { changes } = AiBatchOrganizeCommitInputSchema.parse(await c.req.json());
  const now = new Date().toISOString();

  const existingGroups = db.select().from(groups).where(isNull(groups.deletedAt)).all();
  const groupByName = new Map(existingGroups.map((g) => [g.name, g.id]));
  const targetIds = changes.map((ch) => ch.bookmarkId);
  const currentRows = db.select().from(bookmarks).where(inArray(bookmarks.id, targetIds)).all();
  const currentRowMap = new Map(currentRows.map((r) => [r.id, r]));
  const currentTagMap = loadTagMapForBookmarks(targetIds);

  const rollbackEntries: BatchRollbackEntry[] = [];
  let appliedCount = 0;

  for (const ch of changes) {
    const row = currentRowMap.get(ch.bookmarkId);
    if (!row || row.deletedAt) continue;

    const prevTags = (currentTagMap.get(row.id) ?? []).map((t) => t.name);
    rollbackEntries.push({
      bookmarkId: row.id,
      previousGroupId: row.groupId,
      previousAiSummary: row.aiSummary,
      previousTags: prevTags,
    });

    let targetGroupId = groupByName.get(ch.targetGroupName);
    if (!targetGroupId) {
      targetGroupId = `grp_${crypto.randomUUID()}`;
      db.insert(groups)
        .values({
          id: targetGroupId,
          parentId: null,
          name: ch.targetGroupName,
          sortOrder: groupByName.size,
          visibility: 'private',
          createdAt: now,
          updatedAt: now,
        })
        .run();
      groupByName.set(ch.targetGroupName, targetGroupId);
    }

    db.update(bookmarks)
      .set({
        groupId: targetGroupId,
        ...(ch.summary ? { aiSummary: ch.summary } : {}),
        updatedAt: now,
      })
      .where(eq(bookmarks.id, row.id))
      .run();

    if (ch.addTags.length > 0) {
      syncBookmarkTagNames(row.id, [...new Set([...prevTags, ...ch.addTags])]);
    }
    upsertBookmarkFts(row.id);
    appliedCount += 1;
  }

  // 仅当实际有改动时落盘回滚快照，避免 0 条提交覆盖上一次有效回滚状态
  if (rollbackEntries.length > 0) {
    db.insert(systemSettings)
      .values({
        key: 'ai_last_batch_rollback',
        valueJson: JSON.stringify({ savedAt: now, entries: rollbackEntries }),
        isEncrypted: false,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: systemSettings.key,
        set: {
          valueJson: JSON.stringify({ savedAt: now, entries: rollbackEntries }),
          updatedAt: now,
        },
      })
      .run();
  }

  return c.json({ ok: true, data: { appliedCount } });
});

aiRoutes.post('/batch-organize/rollback', (c) => {
  const row = db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, 'ai_last_batch_rollback'))
    .get();

  if (!row) {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.NOT_FOUND, message: '暂无可回滚的批量整理记录' },
      },
      404,
    );
  }

  const snapshot = JSON.parse(row.valueJson) as { entries: BatchRollbackEntry[] };
  const now = new Date().toISOString();
  let restoredCount = 0;

  for (const entry of snapshot.entries) {
    const bmExists = db
      .select({ id: bookmarks.id })
      .from(bookmarks)
      .where(eq(bookmarks.id, entry.bookmarkId))
      .get();
    if (!bmExists) continue;
    let targetGroupId = entry.previousGroupId;
    if (targetGroupId) {
      const grpExists = db
        .select({ id: groups.id })
        .from(groups)
        .where(and(eq(groups.id, targetGroupId), isNull(groups.deletedAt)))
        .get();
      if (!grpExists) targetGroupId = null;
    }
    db.update(bookmarks)
      .set({
        groupId: targetGroupId,
        aiSummary: entry.previousAiSummary,
        updatedAt: now,
      })
      .where(eq(bookmarks.id, entry.bookmarkId))
      .run();
    syncBookmarkTagNames(entry.bookmarkId, entry.previousTags);
    upsertBookmarkFts(entry.bookmarkId);
    restoredCount += 1;
  }

  db.delete(systemSettings).where(eq(systemSettings.key, 'ai_last_batch_rollback')).run();

  return c.json({ ok: true, data: { restoredCount } });
});

// ============================================================================
// 8. 书签元数据智能补全（单条 + 批量：标题清洗 + 规范简介 + Iconify 图标）
// ============================================================================
aiRoutes.post('/enrich-metadata', async (c) => {
  const cfg = readStoredAiConfig();
  if (!cfg) {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.AI_NOT_CONFIGURED, message: '尚未配置 AI 引擎' },
      },
      400,
    );
  }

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

  const excerpt = await extractPagePlainText(input.url, 1000);
  const enriched = await enrichBookmarkMetadataWithAi(cfg, {
    ...input,
    excerpt,
    existingGroups,
    existingTags,
  });

  return c.json({ ok: true, data: enriched });
});

aiRoutes.post('/batch-enrich', async (c) => {
  const cfg = readStoredAiConfig();
  if (!cfg) {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.AI_NOT_CONFIGURED, message: '尚未配置 AI 引擎' },
      },
      400,
    );
  }

  const input = z
    .object({
      bookmarkIds: z.array(z.string().min(1)).max(100).optional(),
      limit: z.number().int().min(1).max(40).default(15),
      applyIconify: z.boolean().default(true),
    })
    .parse(await c.req.json().catch(() => ({})));

  const allActive = db
    .select()
    .from(bookmarks)
    .where(
      input.bookmarkIds?.length
        ? and(inArray(bookmarks.id, input.bookmarkIds), isNull(bookmarks.deletedAt))
        : isNull(bookmarks.deletedAt),
    )
    .all();

  const targets = (
    input.bookmarkIds?.length
      ? allActive
      : allActive.filter(
          (b) =>
            !b.aiSummary ||
            !b.description ||
            b.title.length > 26 ||
            b.title.includes(' - ') ||
            b.title.includes(' | ') ||
            b.iconType === 'letter',
        )
  ).slice(0, input.limit);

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
  const existingTagMap = loadTagMapForBookmarks(targets.map((t) => t.id));

  let updated = 0;
  let failed = 0;
  const now = new Date().toISOString();

  for (const bm of targets) {
    const url = bm.urlWan ?? bm.urlLan;
    if (!url) {
      failed += 1;
      continue;
    }
    try {
      const enriched = await enrichBookmarkMetadataWithAi(cfg, {
        url,
        title: bm.title,
        description: bm.description,
        existingGroups,
        existingTags,
      });

      const shouldApplyIconify = input.applyIconify && bm.iconType === 'letter';
      db.update(bookmarks)
        .set({
          title: enriched.cleanedTitle || bm.title,
          description: bm.description || enriched.description,
          aiSummary: enriched.description,
          ...(shouldApplyIconify
            ? { iconType: 'iconify' as const, iconValue: enriched.suggestedIconify }
            : {}),
          updatedAt: now,
        })
        .where(eq(bookmarks.id, bm.id))
        .run();

      if (enriched.suggestedTags.length > 0) {
        const prevTags = (existingTagMap.get(bm.id) ?? []).map((t) => t.name);
        syncBookmarkTagNames(bm.id, [...new Set([...prevTags, ...enriched.suggestedTags])]);
      }
      upsertBookmarkFts(bm.id);
      updated += 1;
    } catch {
      failed += 1;
    }
  }

  return c.json({
    ok: true,
    data: {
      totalCandidates: targets.length,
      updated,
      failed,
    },
  });
});

// ============================================================================
// 9. 分类体系规划（AI Architect：标签语义合并 + 臃肿分组拆分）
// ============================================================================
aiRoutes.post('/architect/analyze', async (c) => {
  const cfg = readStoredAiConfig();
  if (!cfg) {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.AI_NOT_CONFIGURED, message: '尚未配置 AI 引擎' },
      },
      400,
    );
  }

  const allGroups = db.select().from(groups).where(isNull(groups.deletedAt)).all();
  const allBookmarks = db.select().from(bookmarks).where(isNull(bookmarks.deletedAt)).all();
  const allTags = db.select().from(tags).all();
  const tagMap = loadTagMapForBookmarks(allBookmarks.map((b) => b.id));

  const groupCounts = new Map<string, number>();
  const tagCounts = new Map<string, number>();
  for (const bm of allBookmarks) {
    if (bm.groupId) groupCounts.set(bm.groupId, (groupCounts.get(bm.groupId) ?? 0) + 1);
    for (const t of tagMap.get(bm.id) ?? []) {
      tagCounts.set(t.id, (tagCounts.get(t.id) ?? 0) + 1);
    }
  }
  const groupNameMap = new Map(allGroups.map((g) => [g.id, g.name]));

  const analysis = await analyzeTaxonomyWithAi(cfg, {
    groups: allGroups.map((g) => ({
      id: g.id,
      name: g.name,
      parentId: g.parentId,
      bookmarkCount: groupCounts.get(g.id) ?? 0,
    })),
    tags: allTags.map((t) => ({
      id: t.id,
      name: t.name,
      bookmarkCount: tagCounts.get(t.id) ?? 0,
    })),
    bookmarks: allBookmarks.map((b) => ({
      id: b.id,
      title: b.title,
      groupName: b.groupId ? (groupNameMap.get(b.groupId) ?? '杂物箱') : '杂物箱',
      tags: (tagMap.get(b.id) ?? []).map((t) => t.name),
    })),
  });

  // 附带现有标签名称 -> ID 映射方便前端一键调用 /workspace/tags/merge
  const tagIdByName = Object.fromEntries(allTags.map((t) => [t.name, t.id]));

  return c.json({ ok: true, data: { ...analysis, tagIdByName } });
});

aiRoutes.post('/architect/apply-group-split', async (c) => {
  const input = z
    .object({
      parentGroupName: z.string().min(1),
      subgroups: z
        .array(
          z.object({
            name: z.string().min(1).max(40),
            bookmarkIds: z.array(z.string().min(1)),
          }),
        )
        .min(1),
    })
    .parse(await c.req.json());

  const parent = db
    .select()
    .from(groups)
    .where(and(eq(groups.name, input.parentGroupName), isNull(groups.deletedAt)))
    .get();

  if (!parent) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.NOT_FOUND, message: '未找到目标父分组' } },
      404,
    );
  }
  if (parent.parentId !== null) {
    return c.json(
      {
        ok: false,
        error: {
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: '分组最多支持 2 级层级，无法对二级子分组继续拆分子类',
        },
      },
      400,
    );
  }

  const now = new Date().toISOString();
  let createdGroups = 0;
  let movedBookmarks = 0;

  for (let i = 0; i < input.subgroups.length; i += 1) {
    const sub = input.subgroups[i]!;
    let existingSub = db
      .select()
      .from(groups)
      .where(
        and(eq(groups.parentId, parent.id), eq(groups.name, sub.name), isNull(groups.deletedAt)),
      )
      .get();

    if (!existingSub) {
      const subId = `grp_${crypto.randomUUID()}`;
      db.insert(groups)
        .values({
          id: subId,
          parentId: parent.id,
          name: sub.name,
          sortOrder: i,
          visibility: parent.visibility,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      existingSub = db.select().from(groups).where(eq(groups.id, subId)).get()!;
      createdGroups += 1;
    }

    if (sub.bookmarkIds.length > 0) {
      const res = db
        .update(bookmarks)
        .set({ groupId: existingSub.id, updatedAt: now })
        .where(
          and(
            eq(bookmarks.groupId, parent.id),
            inArray(bookmarks.id, sub.bookmarkIds),
            isNull(bookmarks.deletedAt),
          ),
        )
        .run();
      movedBookmarks += res.changes;
    }
  }

  return c.json({ ok: true, data: { createdGroups, movedBookmarks } });
});

// ============================================================================
// 10. 语义问答与收藏推荐（RAG：问我的书签库）
// ============================================================================
aiRoutes.post('/rag-ask', async (c) => {
  const cfg = readStoredAiConfig();
  if (!cfg) {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.AI_NOT_CONFIGURED, message: '尚未配置 AI 引擎' },
      },
      400,
    );
  }

  const { question, limit } = z
    .object({
      question: z.string().min(2).max(400),
      limit: z.number().int().min(4).max(20).default(12),
    })
    .parse(await c.req.json());

  const ranked = await runHybridSemanticSearch(question, limit);
  const allGroups = db.select().from(groups).where(isNull(groups.deletedAt)).all();
  const groupNameMap = new Map(allGroups.map((g) => [g.id, g.name]));

  const candidateRows =
    ranked.length > 0
      ? db
          .select()
          .from(bookmarks)
          .where(
            and(
              inArray(
                bookmarks.id,
                ranked.map((r) => r.bookmarkId),
              ),
              isNull(bookmarks.deletedAt),
            ),
          )
          .all()
      : [];

  // 若 FTS/向量召回不足（如尚未构建向量），降级扫描最近/最常用书签保证问答可用
  if (candidateRows.length < 4) {
    const fallbackRows = db
      .select()
      .from(bookmarks)
      .where(isNull(bookmarks.deletedAt))
      .all()
      .slice(0, 30);
    const seen = new Set(candidateRows.map((r) => r.id));
    for (const r of fallbackRows) {
      if (!seen.has(r.id)) {
        candidateRows.push(r);
        seen.add(r.id);
      }
      if (candidateRows.length >= 24) break;
    }
  }

  const tagMap = loadTagMapForBookmarks(candidateRows.map((b) => b.id));
  const ragOutput = await answerBookmarkQuestionWithAi(
    cfg,
    question,
    candidateRows.map((bm) => ({
      id: bm.id,
      title: bm.title,
      url: bm.urlWan ?? bm.urlLan ?? '',
      description: bm.description,
      aiSummary: bm.aiSummary,
      notes: bm.notes,
      groupName: bm.groupId ? (groupNameMap.get(bm.groupId) ?? '杂物箱') : '杂物箱',
      tags: (tagMap.get(bm.id) ?? []).map((t) => t.name),
    })),
  );

  const rowMap = new Map(candidateRows.map((r) => [r.id, r]));
  const citations = ragOutput.citations
    .map((cit) => {
      const bm = rowMap.get(cit.bookmarkId);
      if (!bm) return null;
      return {
        bookmark: PrivateBookmarkSchema.parse({ ...bm, tags: tagMap.get(bm.id) ?? [] }),
        reason: cit.reason,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  return c.json({
    ok: true,
    data: {
      answer: ragOutput.answer,
      citations,
    },
  });
});

// ============================================================================
// 11. 数据治理与死链自愈（AI 诊断新址/平替 + 重复书签智能融合合并）
// ============================================================================
aiRoutes.post('/governance/heal-dead-link', async (c) => {
  const cfg = readStoredAiConfig();
  if (!cfg) {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.AI_NOT_CONFIGURED, message: '尚未配置 AI 引擎' },
      },
      400,
    );
  }

  const { bookmarkId } = z.object({ bookmarkId: z.string().min(1) }).parse(await c.req.json());
  const bm = db.select().from(bookmarks).where(eq(bookmarks.id, bookmarkId)).get();
  if (!bm) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.NOT_FOUND, message: '书签不存在' } },
      404,
    );
  }

  const tagMap = loadTagMapForBookmarks([bm.id]);
  const heal = await diagnoseDeadLinkWithAi(cfg, {
    title: bm.title,
    url: bm.urlWan ?? bm.urlLan ?? '',
    description: bm.aiSummary ?? bm.description,
    tags: (tagMap.get(bm.id) ?? []).map((t) => t.name),
  });

  return c.json({ ok: true, data: heal });
});

aiRoutes.post('/governance/smart-merge', async (c) => {
  const cfg = readStoredAiConfig();
  if (!cfg) {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.AI_NOT_CONFIGURED, message: '尚未配置 AI 引擎' },
      },
      400,
    );
  }

  const { keepBookmarkId, mergeBookmarkIds } = z
    .object({
      keepBookmarkId: z.string().min(1),
      mergeBookmarkIds: z.array(z.string().min(1)).min(1),
    })
    .parse(await c.req.json());

  const redundantIds = [...new Set(mergeBookmarkIds.filter((id) => id !== keepBookmarkId))];
  const allIds = [keepBookmarkId, ...redundantIds];
  const rows = db
    .select()
    .from(bookmarks)
    .where(and(inArray(bookmarks.id, allIds), isNull(bookmarks.deletedAt)))
    .all();
  const keepRow = rows.find((r) => r.id === keepBookmarkId);
  const toMerge = rows.filter((r) => r.id !== keepBookmarkId && redundantIds.includes(r.id));
  if (!keepRow || toMerge.length === 0) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.NOT_FOUND, message: '待合并书签不存在' } },
      404,
    );
  }

  const mergedSummary = await mergeBookmarkSummaryWithAi(cfg, [keepRow, ...toMerge]);
  const tagMap = loadTagMapForBookmarks(allIds);
  const unionTags = new Set<string>();
  let totalClicks = keepRow.clickCount;
  for (const row of [keepRow, ...toMerge]) {
    for (const t of tagMap.get(row.id) ?? []) unionTags.add(t.name);
    if (row.id !== keepRow.id) totalClicks += row.clickCount;
  }

  const now = new Date().toISOString();
  db.update(bookmarks)
    .set({
      aiSummary: mergedSummary,
      description: keepRow.description || mergedSummary,
      clickCount: totalClicks,
      updatedAt: now,
    })
    .where(eq(bookmarks.id, keepRow.id))
    .run();

  syncBookmarkTagNames(keepRow.id, [...unionTags]);
  upsertBookmarkFts(keepRow.id);

  for (const row of toMerge) {
    db.update(bookmarks)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(bookmarks.id, row.id))
      .run();
    removeBookmarkFts(row.id);
  }

  return c.json({
    ok: true,
    data: { keepBookmarkId: keepRow.id, mergedCount: toMerge.length, mergedSummary },
  });
});

// ============================================================================
// 12. 浏览器插件多标签页一键收纳（Session 整理 + 可选生成分享合集）
// ============================================================================
aiRoutes.post('/organize-tabs', async (c) => {
  const cfg = readStoredAiConfig();
  if (!cfg) {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.AI_NOT_CONFIGURED, message: '尚未配置 AI 引擎' },
      },
      400,
    );
  }

  const input = z
    .object({
      tabs: z
        .array(
          z.object({
            url: z.string().url(),
            title: z.string().min(1),
          }),
        )
        .min(1)
        .max(30),
      autoSave: z.boolean().default(true),
      createShareGroup: z.boolean().default(false),
    })
    .parse(await c.req.json());

  const existingGroups = db.select().from(groups).where(isNull(groups.deletedAt)).all();
  const groupByName = new Map(existingGroups.map((g) => [g.name, g.id]));
  const existingTags = db
    .select({ name: tags.name })
    .from(tags)
    .all()
    .map((t) => t.name);

  // 自动跳过已存在的归一化 URL，避免重复入库
  const activeUrls = new Set(
    db
      .select({ normalizedUrl: bookmarks.normalizedUrl })
      .from(bookmarks)
      .where(isNull(bookmarks.deletedAt))
      .all()
      .map((b) => b.normalizedUrl),
  );

  const uniqueTabs = input.tabs.filter((t) => !activeUrls.has(normalizeUrl(t.url)));
  if (uniqueTabs.length === 0) {
    return c.json({
      ok: true,
      data: {
        collectionName: '全部已存在',
        savedCount: 0,
        skippedDuplicates: input.tabs.length,
        shareUrl: null,
        items: [],
      },
    });
  }

  const organized = await organizeBrowserTabsWithAi(cfg, {
    tabs: uniqueTabs,
    existingGroups: existingGroups.map((g) => g.name),
    existingTags,
  });

  if (!input.autoSave) {
    return c.json({
      ok: true,
      data: {
        ...organized,
        savedCount: 0,
        skippedDuplicates: input.tabs.length - uniqueTabs.length,
        shareUrl: null,
      },
    });
  }

  const now = new Date().toISOString();
  let collectionGroupId: string | null = null;
  let shareToken: string | null = null;

  if (input.createShareGroup) {
    collectionGroupId = `grp_${crypto.randomUUID()}`;
    shareToken = `s-${crypto.randomBytes(6).toString('hex')}`;
    db.insert(groups)
      .values({
        id: collectionGroupId,
        parentId: null,
        name: organized.collectionName,
        sortOrder: existingGroups.length,
        visibility: 'unlisted',
        shareToken,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }

  let savedCount = 0;
  for (const item of organized.items) {
    if (!isSafeHttpUrl(item.url)) continue;
    const norm = normalizeUrl(item.url);
    if (activeUrls.has(norm)) continue;

    let targetGroupId = collectionGroupId;
    if (!targetGroupId) {
      const cleanGroupName = item.suggestedGroup.trim();
      targetGroupId = cleanGroupName ? (groupByName.get(cleanGroupName) ?? null) : null;
      if (!targetGroupId && cleanGroupName) {
        const gid = `grp_${crypto.randomUUID()}`;
        db.insert(groups)
          .values({
            id: gid,
            parentId: null,
            name: cleanGroupName,
            sortOrder: groupByName.size,
            visibility: 'private',
            createdAt: now,
            updatedAt: now,
          })
          .run();
        groupByName.set(cleanGroupName, gid);
        targetGroupId = gid;
      }
    }

    const bmId = `bm_${crypto.randomUUID()}`;
    db.insert(bookmarks)
      .values({
        id: bmId,
        groupId: targetGroupId,
        title: item.cleanedTitle,
        urlWan: item.url,
        normalizedUrl: norm,
        description: item.summary,
        aiSummary: item.summary,
        iconType: 'letter',
        iconValue: item.cleanedTitle.slice(0, 1).toUpperCase(),
        visibility: 'inherit',
        sortOrder: savedCount,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    if (item.suggestedTags.length > 0) {
      syncBookmarkTagNames(bmId, item.suggestedTags);
    }
    upsertBookmarkFts(bmId);
    activeUrls.add(norm);
    savedCount += 1;
  }

  return c.json({
    ok: true,
    data: {
      collectionName: organized.collectionName,
      savedCount,
      skippedDuplicates: input.tabs.length - uniqueTabs.length,
      shareUrl: shareToken ? `/s/${shareToken}` : null,
      items: organized.items,
    },
  });
});

// ============================================================================
// 13. Homelab 内网服务识别 & 自然语言拆解今日待办
// ============================================================================
aiRoutes.post('/homelab/identify', async (c) => {
  const input = z
    .object({
      url: z.string().min(3),
      title: z.string().optional(),
    })
    .parse(await c.req.json());

  const cfg = readStoredAiConfig();
  const existingGroups = db
    .select({ name: groups.name })
    .from(groups)
    .where(isNull(groups.deletedAt))
    .all()
    .map((g) => g.name);

  const result = await identifyHomelabService(cfg, { ...input, existingGroups });
  return c.json({ ok: true, data: result });
});

aiRoutes.post('/todos/decompose', async (c) => {
  const cfg = readStoredAiConfig();
  if (!cfg) {
    return c.json(
      {
        ok: false,
        error: { code: API_ERROR_CODES.AI_NOT_CONFIGURED, message: '尚未配置 AI 引擎' },
      },
      400,
    );
  }

  const input = z
    .object({
      prompt: z.string().min(2).max(300),
      autoCreate: z.boolean().default(true),
    })
    .parse(await c.req.json());

  const decomposed = await decomposeTodoWithAi(cfg, input.prompt);
  const created: Array<{ id: string; content: string }> = [];

  if (input.autoCreate) {
    const now = new Date().toISOString();
    const existingCount = db.select().from(todos).all().length;
    decomposed.tasks.forEach((content, idx) => {
      const id = `todo_${crypto.randomUUID()}`;
      db.insert(todos)
        .values({
          id,
          content,
          isCompleted: false,
          sortOrder: existingCount + idx,
          createdAt: now,
        })
        .run();
      created.push({ id, content });
    });
  }

  return c.json({
    ok: true,
    data: {
      tasks: decomposed.tasks,
      created,
    },
  });
});
