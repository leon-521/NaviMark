import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import {
  type AiArchitectOutput,
  AiArchitectOutputSchema,
  type AiClassifyMode,
  type AiClassifyOutput,
  AiClassifyOutputSchema,
  type AiDeadLinkHealOutput,
  AiDeadLinkHealOutputSchema,
  type AiDecomposeTodoOutput,
  AiDecomposeTodoOutputSchema,
  type AiEnrichMetadataOutput,
  AiEnrichMetadataOutputSchema,
  type AiHomelabIdentifyOutput,
  AiHomelabIdentifyOutputSchema,
  type AiOrganizeTabsOutput,
  AiOrganizeTabsOutputSchema,
  type AiRagAnswerOutput,
  AiRagAnswerOutputSchema,
  isBlockedCloudMetadataHost,
} from '@navimark/shared';
import { embed, generateObject, generateText } from 'ai';
import * as cheerio from 'cheerio';
import { eq, isNull } from 'drizzle-orm';
import { EnvHttpProxyAgent, request } from 'undici';
import { z } from 'zod';
import { db, sqlite } from '../db/index.js';
import { bookmarkEmbeddings, bookmarks, systemSettings } from '../db/schema.js';
import { decryptSecret } from './crypto.service.js';

export interface ByokProviderConfig {
  baseUrl: string;
  apiKey: string;
  chatModel: string;
  embeddingModel?: string;
  autoClassifyMode: AiClassifyMode;
}

export function readStoredAiConfig(): ByokProviderConfig | null {
  const row = db.select().from(systemSettings).where(eq(systemSettings.key, 'ai_provider')).get();
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.valueJson) as {
      baseUrl: string;
      encryptedApiKey: string;
      chatModel: string;
      embeddingModel?: string;
      autoClassifyMode?: AiClassifyMode;
    };
    return {
      baseUrl: parsed.baseUrl,
      apiKey: decryptSecret(parsed.encryptedApiKey),
      chatModel: parsed.chatModel,
      embeddingModel: parsed.embeddingModel || undefined,
      autoClassifyMode: parsed.autoClassifyMode ?? 'suggest',
    };
  } catch {
    return null;
  }
}

/**
 * 提取目标网页正文前 1,000 字纯文本（SSRF 拦截 + 大小截断：PRD 3.4 & 7.2）
 */
export async function extractPagePlainText(rawUrl: string, maxChars = 1000): Promise<string> {
  try {
    const target = new URL(rawUrl);
    if (!['http:', 'https:'].includes(target.protocol)) return '';
    if (isBlockedCloudMetadataHost(target.hostname)) return '';

    const res = await request(target.toString(), {
      method: 'GET',
      headers: { 'user-agent': 'NaviMarkReader/1.0 (+https://github.com/navimark)' },
      headersTimeout: 6000,
      bodyTimeout: 6000,
    });

    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of res.body) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buf.length;
      if (bytes > 512 * 1024) break;
      chunks.push(buf);
    }

    const html = Buffer.concat(chunks).toString('utf8');
    const $ = cheerio.load(html);
    $('script, style, nav, footer, header, noscript, iframe, svg').remove();
    const mainText = ($('article').text() || $('main').text() || $('body').text())
      .replace(/\s+/g, ' ')
      .trim();

    return mainText.slice(0, maxChars);
  } catch {
    return '';
  }
}

export function validateAiBaseUrl(rawUrl: string): string {
  const cleanBase = rawUrl.trim().replace(/\/+$/, '');
  const parsed = new URL(cleanBase);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Base URL 必须以 http:// 或 https:// 开头');
  }
  if (isBlockedCloudMetadataHost(parsed.hostname)) {
    throw new Error('SSRF_BLOCKED: 禁止访问云元数据地址');
  }
  return cleanBase;
}

export async function testAiProviderConnection(
  config: ByokProviderConfig,
): Promise<{ latencyMs: number; reply: string }> {
  const provider = createByokProvider(config);

  const start = performance.now();
  const { text } = await generateText({
    model: provider(config.chatModel),
    prompt: 'Reply with OK only.',
    maxTokens: 12,
    abortSignal: AbortSignal.timeout(20_000),
  });

  return {
    latencyMs: Math.round(performance.now() - start),
    reply: text.trim().slice(0, 40) || 'OK',
  };
}

/**
 * 从任意 OpenAI 兼容服务端拉取可用模型列表（支持 /v1/models 与 Ollama 兼容格式）
 */
export async function fetchAiProviderModels(input: {
  baseUrl: string;
  apiKey?: string;
}): Promise<string[]> {
  const cleanBase = validateAiBaseUrl(input.baseUrl);

  const headers: Record<string, string> = { accept: 'application/json' };
  if (input.apiKey?.trim()) {
    headers.authorization = `Bearer ${input.apiKey.trim()}`;
  }

  const hasProxy = Boolean(
    process.env.HTTPS_PROXY ||
      process.env.https_proxy ||
      process.env.HTTP_PROXY ||
      process.env.http_proxy,
  );
  const dispatcher = hasProxy ? new EnvHttpProxyAgent() : undefined;

  try {
    const res = await request(`${cleanBase}/models`, {
      method: 'GET',
      dispatcher,
      headers,
      headersTimeout: 10_000,
      bodyTimeout: 10_000,
    });

    if (res.statusCode < 200 || res.statusCode >= 300) {
      const errText = await res.body.text().catch(() => '');
      throw new Error(
        `拉取模型列表失败 (HTTP ${res.statusCode})${errText ? `: ${errText.slice(0, 120)}` : ''}`,
      );
    }

    const json = (await res.body.json()) as {
      data?: Array<{ id?: string; name?: string }>;
      models?: Array<{ id?: string; name?: string }>;
    };

    const rawList = Array.isArray(json.data)
      ? json.data
      : Array.isArray(json.models)
        ? json.models
        : [];

    const ids = rawList.map((m) => (m.id ?? m.name ?? '').trim()).filter((id) => id.length > 0);

    return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
  } finally {
    if (dispatcher) {
      await dispatcher.destroy().catch(() => {});
    }
  }
}

export async function classifyBookmarkWithAi(
  config: ByokProviderConfig,
  input: {
    url: string;
    title: string;
    description?: string | null;
    excerpt?: string;
    existingGroups: string[];
    existingTags: string[];
  },
): Promise<AiClassifyOutput> {
  const provider = createOpenAICompatible({
    name: 'navimark-byok',
    baseURL: config.baseUrl,
    apiKey: config.apiKey,
  });

  const { object } = await generateObject({
    model: provider(config.chatModel),
    schema: AiClassifyOutputSchema,
    abortSignal: AbortSignal.timeout(25_000),
    prompt: [
      '你是 NaviMark 智能书签整理助手。请根据网页信息推荐最匹配的分组、2~4个精炼标签以及40~80字中文摘要。',
      `可选分组列表: ${input.existingGroups.join(', ') || '开发效率'}`,
      `常用标签参考: ${input.existingTags.slice(0, 30).join(', ') || '无'}`,
      `网址: ${input.url}`,
      `标题: ${input.title}`,
      `简介: ${input.description ?? ''}`,
      input.excerpt ? `正文节选: ${input.excerpt.slice(0, 800)}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  });

  return object;
}

const BatchClassifySchema = z.object({
  items: z.array(
    z.object({
      bookmarkId: z.string(),
      suggestedGroup: z.string().min(1).max(60),
      suggestedTags: z.array(z.string().max(40)).max(5),
      summary: z.string().max(160),
    }),
  ),
});

/**
 * 单次批量 Prompt 分类（一次 LLM 请求同时处理多条存量书签，彻底消除串行调用导致的 HTTP 504 网关超时）
 * 若模型漏项或批量格式不兼容，自动以 3 并发单条补齐，并隔离单条异常
 */
export async function classifyBookmarksBatchWithAi(
  config: ByokProviderConfig,
  input: {
    items: Array<{ id: string; url: string; title: string; description?: string | null }>;
    existingGroups: string[];
    existingTags: string[];
  },
): Promise<Map<string, AiClassifyOutput>> {
  const resultMap = new Map<string, AiClassifyOutput>();
  if (input.items.length === 0) return resultMap;

  const provider = createOpenAICompatible({
    name: 'navimark-byok',
    baseURL: config.baseUrl,
    apiKey: config.apiKey,
  });

  // 1. 优先单次批量结构化生成（通常 3~8 秒内即可完成 8~10 条）
  try {
    const compactList = input.items.map((bm) => ({
      bookmarkId: bm.id,
      title: bm.title.slice(0, 80),
      url: bm.url.slice(0, 140),
      description: (bm.description ?? '').slice(0, 100),
    }));

    const { object } = await generateObject({
      model: provider(config.chatModel),
      schema: BatchClassifySchema,
      abortSignal: AbortSignal.timeout(40_000),
      prompt: [
        '你是 NaviMark 书签批量整理助手。请为下面每一条书签返回最匹配的分类名、2~4 个精炼标签以及 30~60 字中文简介。',
        '严格要求：items 数组中必须保留每条输入对应的原始 bookmarkId，优先复用已有分类名称。',
        `已有分类列表: ${input.existingGroups.join(', ') || '开发效率, 实用工具, 影音娱乐'}`,
        `已有常用标签: ${input.existingTags.slice(0, 30).join(', ') || '无'}`,
        `待整理书签 JSON:\n${JSON.stringify(compactList)}`,
      ].join('\n'),
    });

    const validIds = new Set(input.items.map((i) => i.id));
    for (const row of object.items) {
      if (!validIds.has(row.bookmarkId)) continue;
      resultMap.set(row.bookmarkId, {
        suggestedGroup: row.suggestedGroup.trim() || input.existingGroups[0] || '未分类',
        suggestedTags: row.suggestedTags
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 5),
        summary: row.summary.trim().slice(0, 160),
      });
    }
  } catch {
    // 批量模式不被模型支持或偶发超时，降级走下方有界并发逐条补齐
  }

  // 2. 对未命中的少量条目以并发度 3 补齐，避免串行超时
  const missing = input.items.filter((bm) => !resultMap.has(bm.id));
  if (missing.length > 0) {
    let cursor = 0;
    const worker = async () => {
      while (cursor < missing.length) {
        const idx = cursor;
        cursor += 1;
        const bm = missing[idx];
        if (!bm) continue;
        try {
          const single = await classifyBookmarkWithAi(config, {
            url: bm.url,
            title: bm.title,
            description: bm.description,
            existingGroups: input.existingGroups,
            existingTags: input.existingTags,
          });
          resultMap.set(bm.id, single);
        } catch {
          // 单条失败隔离，不影响同批其它书签返回
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, missing.length) }, () => worker()));
  }

  return resultMap;
}

export async function summarizeBookmarkWithAi(
  config: ByokProviderConfig,
  input: { url: string; title: string; description?: string | null; excerpt?: string },
): Promise<string> {
  const provider = createOpenAICompatible({
    name: 'navimark-byok',
    baseURL: config.baseUrl,
    apiKey: config.apiKey,
  });

  const { text } = await generateText({
    model: provider(config.chatModel),
    prompt: [
      '请用 40～80 字简明中文总结该网页的核心价值，只输出摘要正文，不要带引号或前缀：',
      `标题: ${input.title}`,
      `网址: ${input.url}`,
      `描述: ${input.description ?? ''}`,
      input.excerpt ? `正文节选: ${input.excerpt.slice(0, 1000)}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    maxTokens: 160,
  });

  return text.trim().slice(0, 200);
}

// ============================================================================
// 向量嵌入生成、余弦相似度计算与 RRF 混合排序融合 (TECH_STACK 4.3)
// ============================================================================
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i]!;
    const vb = b[i]!;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

/**
 * RRF（Reciprocal Rank Fusion 倒数排名融合）
 * 将 SQLite FTS5 关键词召回序与向量语义召回序无量纲融合去重
 */
export function computeRrfFusion(
  ftsOrderedIds: string[],
  vectorOrderedIds: string[],
  k = 60,
): Array<{ bookmarkId: string; score: number; matchedBy: 'hybrid' | 'fts' | 'semantic' }> {
  const scoreMap = new Map<string, { score: number; inFts: boolean; inVec: boolean }>();

  ftsOrderedIds.forEach((id, rank) => {
    const cur = scoreMap.get(id) ?? { score: 0, inFts: false, inVec: false };
    cur.score += 1 / (k + rank + 1);
    cur.inFts = true;
    scoreMap.set(id, cur);
  });

  vectorOrderedIds.forEach((id, rank) => {
    const cur = scoreMap.get(id) ?? { score: 0, inFts: false, inVec: false };
    cur.score += 1 / (k + rank + 1);
    cur.inVec = true;
    scoreMap.set(id, cur);
  });

  return [...scoreMap.entries()]
    .map(([bookmarkId, info]) => ({
      bookmarkId,
      score: Number(info.score.toFixed(6)),
      matchedBy: (info.inFts && info.inVec ? 'hybrid' : info.inVec ? 'semantic' : 'fts') as
        | 'hybrid'
        | 'fts'
        | 'semantic',
    }))
    .sort((a, b) => b.score - a.score);
}

export async function generateEmbeddingVector(
  config: ByokProviderConfig,
  text: string,
): Promise<number[] | null> {
  if (!config.embeddingModel) return null;
  const provider = createOpenAICompatible({
    name: 'navimark-byok',
    baseURL: config.baseUrl,
    apiKey: config.apiKey,
  });
  const { embedding } = await embed({
    model: provider.textEmbeddingModel(config.embeddingModel),
    value: text.slice(0, 2000),
  });
  return embedding;
}

export async function rebuildAllEmbeddings(config: ByokProviderConfig): Promise<number> {
  if (!config.embeddingModel) return 0;
  const active = db.select().from(bookmarks).where(isNull(bookmarks.deletedAt)).all();
  let count = 0;

  for (const bm of active) {
    const composite = [bm.title, bm.description, bm.aiSummary, bm.urlWan].filter(Boolean).join(' ');
    const vec = await generateEmbeddingVector(config, composite);
    if (!vec) continue;
    const now = new Date().toISOString();
    db.insert(bookmarkEmbeddings)
      .values({
        bookmarkId: bm.id,
        modelName: config.embeddingModel,
        vector: JSON.stringify(vec),
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: bookmarkEmbeddings.bookmarkId,
        set: {
          modelName: config.embeddingModel,
          vector: JSON.stringify(vec),
          updatedAt: now,
        },
      })
      .run();
    count += 1;
  }

  return count;
}

export async function runHybridSemanticSearch(
  query: string,
  limit = 15,
): Promise<Array<{ bookmarkId: string; score: number; matchedBy: 'hybrid' | 'fts' | 'semantic' }>> {
  // 1. SQLite FTS5 关键词召回（对输入做安全分词避免 FTS5 语法报错）
  const safeFtsTerms = query
    .replace(/["'*:^()\-]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => `"${t}"*`)
    .join(' OR ');

  let ftsIds: string[] = [];
  if (safeFtsTerms) {
    try {
      const hits = sqlite
        .prepare('SELECT bookmark_id FROM bookmarks_fts WHERE bookmarks_fts MATCH ? LIMIT ?')
        .all(safeFtsTerms, limit * 2) as Array<{ bookmark_id: string }>;
      ftsIds = hits.map((h) => h.bookmark_id);
    } catch {
      ftsIds = [];
    }
  }

  // 2. 向量语义召回（若配置了 Embedding 模型且库中有未删除书签的向量）
  let vectorIds: string[] = [];
  const aiConfig = readStoredAiConfig();
  if (aiConfig?.embeddingModel) {
    const storedVecs = db
      .select({
        bookmarkId: bookmarkEmbeddings.bookmarkId,
        vector: bookmarkEmbeddings.vector,
      })
      .from(bookmarkEmbeddings)
      .innerJoin(bookmarks, eq(bookmarkEmbeddings.bookmarkId, bookmarks.id))
      .where(isNull(bookmarks.deletedAt))
      .all();
    if (storedVecs.length > 0) {
      try {
        const queryVec = await generateEmbeddingVector(aiConfig, query);
        if (queryVec) {
          const scored: Array<{ bookmarkId: string; sim: number }> = [];
          for (const row of storedVecs) {
            try {
              const parsedVec = JSON.parse(row.vector) as number[];
              const sim = cosineSimilarity(queryVec, parsedVec);
              if (sim > 0.25) scored.push({ bookmarkId: row.bookmarkId, sim });
            } catch {
              // 跳过损坏的单条向量记录，避免影响其余语义召回
            }
          }
          vectorIds = scored
            .sort((a, b) => b.sim - a.sim)
            .slice(0, limit * 2)
            .map((r) => r.bookmarkId);
        }
      } catch {
        vectorIds = [];
      }
    }
  }

  return computeRrfFusion(ftsIds, vectorIds).slice(0, limit);
}

// ============================================================================
// 扩展 AI 能力套件（1~6）：元数据清洗补全、分类体系规划、RAG 问答、死链自愈、
// 多标签页收纳、Homelab 服务指纹识别与自然语言待办拆解
// ============================================================================
function createByokProvider(config: ByokProviderConfig) {
  const safeBaseUrl = validateAiBaseUrl(config.baseUrl);
  return createOpenAICompatible({
    name: 'navimark-byok',
    baseURL: safeBaseUrl,
    apiKey: config.apiKey,
  });
}

// 1. 书签元数据智能补全（清洗冗余标题后缀 + 规范中文简介 + 推荐 Lucide Iconify 图标）
export async function enrichBookmarkMetadataWithAi(
  config: ByokProviderConfig,
  input: {
    url: string;
    title: string;
    description?: string | null;
    excerpt?: string;
    existingGroups: string[];
    existingTags: string[];
  },
): Promise<AiEnrichMetadataOutput> {
  const provider = createByokProvider(config);
  const { object } = await generateObject({
    model: provider(config.chatModel),
    schema: AiEnrichMetadataOutputSchema,
    abortSignal: AbortSignal.timeout(25_000),
    prompt: [
      '你是 NaviMark 书签元数据清洗与补全专家。请完成：',
      '1) cleanedTitle：去除网页标题中冗余后缀（如 "- 哔哩哔哩"、"| Home"、" - Official Docs"），保留简洁清晰的核心名称（尽量不超过 24 字）。',
      '2) description：输出 30~70 字精炼中文简介，突出核心用途。',
      '3) suggestedIconify：推荐 1 个最贴切的 lucide 图标名，格式必须为 lucide:<name>（如 lucide:code-2、lucide:database、lucide:server、lucide:book-open、lucide:palette、lucide:film、lucide:terminal、lucide:cloud、lucide:shield、lucide:sparkles、lucide:globe）。',
      '4) suggestedGroup：必须优先从下方「已有分组」列表中原样选择一个最贴切的分组名（不要改写、不要加前缀符号）；仅当所有已有分组都完全不相关时，才给出 1 个精炼新分组名。',
      '5) suggestedTags：推荐 2~4 个简洁中文或英文标签。',
      `已有分组: ${input.existingGroups.join(', ') || '开发效率'}`,
      `已有标签: ${input.existingTags.slice(0, 40).join(', ') || '无'}`,
      `网址: ${input.url}`,
      `原标题: ${input.title}`,
      `原描述: ${input.description ?? ''}`,
      input.excerpt ? `页面正文节选: ${input.excerpt.slice(0, 800)}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  });

  return {
    ...object,
    suggestedIconify: object.suggestedIconify.startsWith('lucide:')
      ? object.suggestedIconify
      : 'lucide:globe',
  };
}

// 2. 分类体系规划（AI Architect）
export async function analyzeTaxonomyWithAi(
  config: ByokProviderConfig,
  input: {
    groups: Array<{ id: string; name: string; parentId: string | null; bookmarkCount: number }>;
    tags: Array<{ id: string; name: string; bookmarkCount: number }>;
    bookmarks: Array<{ id: string; title: string; groupName: string; tags: string[] }>;
  },
): Promise<AiArchitectOutput> {
  const provider = createByokProvider(config);
  const groupLines = input.groups
    .map((g) => `- ${g.name} (${g.parentId ? '二级' : '一级'}, ${g.bookmarkCount} 条)`)
    .join('\n');
  const tagLines = input.tags.map((t) => `#${t.name}(${t.bookmarkCount})`).join(', ');
  const bmLines = input.bookmarks
    .slice(0, 140)
    .map((b) => `[${b.id}] ${b.title} | 分组:${b.groupName} | 标签:${b.tags.join(',') || '无'}`)
    .join('\n');

  const { object } = await generateObject({
    model: provider(config.chatModel),
    schema: AiArchitectOutputSchema,
    prompt: [
      '你是 NaviMark 信息架构师（Taxonomy Architect）。请审查用户书签库的分组与标签体系：',
      '1) healthScore：给出 0~100 的体系健康分，overview 用 2 句话总结现状与核心优化建议。',
      '2) tagMergeSuggestions：找出同义、大小写重复、中英文重复的标签组（如 #AI / #人工智能 / #LLM），给出保留目标标签 targetTag 与待合并 sourceTags（必须严格来自现有标签名，不含 #）。',
      '3) groupSplitSuggestions：找出条目较多（建议 >= 6 条）且主题混杂的一级分组，提出 2~4 个清晰的二级子分组拆分方案，bookmarkIds 必须严格引用下方列表中的 [id]。若暂无需要拆分的分组则返回空数组。',
      `当前分组：\n${groupLines || '无'}`,
      `当前标签：${tagLines || '无'}`,
      `书签样本：\n${bmLines || '无'}`,
    ].join('\n\n'),
  });

  return object;
}

// 3. 语义问答与收藏推荐（RAG）
export async function answerBookmarkQuestionWithAi(
  config: ByokProviderConfig,
  question: string,
  candidates: Array<{
    id: string;
    title: string;
    url: string;
    description: string | null;
    aiSummary: string | null;
    notes: string | null;
    groupName: string;
    tags: string[];
  }>,
): Promise<AiRagAnswerOutput> {
  const provider = createByokProvider(config);
  const contextText = candidates
    .map(
      (c) =>
        `[ID:${c.id}] 标题:${c.title} | 网址:${c.url} | 分组:${c.groupName} | 标签:${c.tags.join(',') || '无'} | 简介:${c.aiSummary || c.description || '无'}${c.notes ? ` | 笔记:${c.notes}` : ''}`,
    )
    .join('\n');

  const { object } = await generateObject({
    model: provider(config.chatModel),
    schema: AiRagAnswerOutputSchema,
    prompt: [
      '你是用户的个人书签知识库问答助手（RAG）。请**严格基于下方召回的书签收藏**回答用户问题，给出清晰对比或推荐，禁止编造未收藏的站点。',
      'citations 中仅引用真正回答该问题的书签 ID（严格来自 [ID:xxx]）并写明简短推荐理由。若库中没有相关收藏，请如实告知。',
      `用户问题：${question}`,
      `已召回书签：\n${contextText || '（暂无匹配书签）'}`,
    ].join('\n\n'),
  });

  return object;
}

// 4. 死链智能诊断与替代推荐 + 重复书签内容智能融合
export async function diagnoseDeadLinkWithAi(
  config: ByokProviderConfig,
  input: { title: string; url: string; description?: string | null; tags: string[] },
): Promise<AiDeadLinkHealOutput> {
  const provider = createByokProvider(config);
  const { object } = await generateObject({
    model: provider(config.chatModel),
    schema: AiDeadLinkHealOutputSchema,
    prompt: [
      '你是书签死链修复顾问。以下书签链接已失效或无法访问，请：',
      '1) diagnosis：简明分析可能原因（如品牌改名、域名迁移、项目停更归档等）。',
      '2) suggestedNewUrl：如果你明确知道该站点已迁移到的最新官方网址，请给出完整 https:// 链接；不确定则必须填 null，不要瞎编。',
      '3) alternatives：推荐 2~3 个当前活跃、可靠的同类替代工具或官网（必须提供真实常见的 https:// 链接与推荐理由）。',
      `原书签标题：${input.title}`,
      `失效地址：${input.url}`,
      `原简介：${input.description ?? '无'}`,
      `标签：${input.tags.join(', ') || '无'}`,
    ].join('\n'),
  });

  return object;
}

export async function mergeBookmarkSummaryWithAi(
  config: ByokProviderConfig,
  items: Array<{
    title: string;
    description: string | null;
    aiSummary: string | null;
    notes: string | null;
  }>,
): Promise<string> {
  const provider = createByokProvider(config);
  const { text } = await generateText({
    model: provider(config.chatModel),
    prompt: [
      '以下是多条指向同一网址的重复书签，请将它们的有效信息去重融合为 1 段 40~80 字的精炼中文简介（只输出正文，不带引号）：',
      ...items.map(
        (it, i) =>
          `${i + 1}. 标题:${it.title} | 简介:${it.aiSummary || it.description || '无'} | 笔记:${it.notes || '无'}`,
      ),
    ].join('\n'),
    maxTokens: 160,
  });

  return text.trim().slice(0, 200);
}

// 5. 浏览器多标签页一键收纳（Session 整理）
export async function organizeBrowserTabsWithAi(
  config: ByokProviderConfig,
  input: {
    tabs: Array<{ url: string; title: string }>;
    existingGroups: string[];
    existingTags: string[];
  },
): Promise<AiOrganizeTabsOutput> {
  const provider = createByokProvider(config);
  const tabLines = input.tabs.map((t, i) => `${i + 1}. ${t.title} => ${t.url}`).join('\n');

  const { object } = await generateObject({
    model: provider(config.chatModel),
    schema: AiOrganizeTabsOutputSchema,
    prompt: [
      '你是浏览器会话收纳助手。用户打开了一批标签页，请：',
      '1) collectionName：提炼一个简洁的调研合集名称（如「前端动效与图标调研」，<= 18 字）。',
      '2) items：为每条标签页保留原始 url，清洗 cleanedTitle，推荐最匹配的分组（优先复用已有分组）、1~3 个标签与 20~50 字中文摘要。',
      `已有分组: ${input.existingGroups.join(', ') || '开发效率'}`,
      `常用标签: ${input.existingTags.slice(0, 30).join(', ') || '无'}`,
      `待收纳标签页：\n${tabLines}`,
    ].join('\n\n'),
  });

  return object;
}

// 6. Homelab 内网自托管服务指纹识别（本地指纹库秒级识别 + 可选 AI 增强）
interface HomelabSignature {
  ports?: number[];
  keywords: RegExp;
  result: AiHomelabIdentifyOutput;
}

const HOMELAB_SIGNATURES: HomelabSignature[] = [
  {
    ports: [8006],
    keywords: /proxmox|pve/i,
    result: {
      serviceName: 'Proxmox VE',
      chineseTitle: 'Proxmox VE 虚拟化控制台',
      description: '开源企业级 KVM 虚拟机与 LXC 容器管理平台',
      suggestedIconify: 'lucide:server',
      recommendedHealthPath: '/api2/json/version',
      suggestedGroup: 'Homelab',
      suggestedTags: ['Homelab', '虚拟化', 'PVE'],
    },
  },
  {
    ports: [9000, 9443],
    keywords: /portainer/i,
    result: {
      serviceName: 'Portainer',
      chineseTitle: 'Portainer 容器管理',
      description: '轻量级 Docker 与 Kubernetes 可视化编排管理面板',
      suggestedIconify: 'lucide:container',
      recommendedHealthPath: '/api/status',
      suggestedGroup: 'Homelab',
      suggestedTags: ['Homelab', 'Docker', '容器'],
    },
  },
  {
    ports: [2283],
    keywords: /immich/i,
    result: {
      serviceName: 'Immich',
      chineseTitle: 'Immich 自托管相册',
      description: '高性能自托管照片与视频备份管理服务，支持 AI 识图检索',
      suggestedIconify: 'lucide:image',
      recommendedHealthPath: '/api/server/ping',
      suggestedGroup: 'Homelab',
      suggestedTags: ['Homelab', '相册', 'NAS'],
    },
  },
  {
    ports: [8096, 8920],
    keywords: /jellyfin/i,
    result: {
      serviceName: 'Jellyfin',
      chineseTitle: 'Jellyfin 影音媒体库',
      description: '开源免费的家庭影院与个人媒体流媒体服务器',
      suggestedIconify: 'lucide:film',
      recommendedHealthPath: '/health',
      suggestedGroup: 'Homelab',
      suggestedTags: ['Homelab', '影音', '流媒体'],
    },
  },
  {
    ports: [32400],
    keywords: /plex/i,
    result: {
      serviceName: 'Plex',
      chineseTitle: 'Plex 媒体服务器',
      description: '跨设备个人影音整理与转码播放服务',
      suggestedIconify: 'lucide:clapperboard',
      recommendedHealthPath: '/identity',
      suggestedGroup: 'Homelab',
      suggestedTags: ['Homelab', '影音', 'Plex'],
    },
  },
  {
    ports: [5000, 5001],
    keywords: /synology|dsm|nas/i,
    result: {
      serviceName: 'Synology DSM',
      chineseTitle: '群晖 NAS 控制台',
      description: 'Synology DiskStation Manager 网络存储与家庭服务器管理界面',
      suggestedIconify: 'lucide:hard-drive',
      recommendedHealthPath: '/',
      suggestedGroup: 'Homelab',
      suggestedTags: ['Homelab', 'NAS', '群晖'],
    },
  },
  {
    ports: [8123],
    keywords: /home\s*assistant|hass/i,
    result: {
      serviceName: 'Home Assistant',
      chineseTitle: 'Home Assistant 智能家居',
      description: '本地优先的开源全屋智能家居自动化中枢',
      suggestedIconify: 'lucide:home',
      recommendedHealthPath: '/api/',
      suggestedGroup: 'Homelab',
      suggestedTags: ['Homelab', '智能家居', 'IoT'],
    },
  },
  {
    ports: [3001],
    keywords: /uptime\s*kuma|kuma/i,
    result: {
      serviceName: 'Uptime Kuma',
      chineseTitle: 'Uptime Kuma 服务监控',
      description: '自托管服务可用性拨测与告警状态页监控面板',
      suggestedIconify: 'lucide:activity',
      recommendedHealthPath: '/metrics',
      suggestedGroup: 'Homelab',
      suggestedTags: ['Homelab', '监控', '运维'],
    },
  },
  {
    ports: [5244],
    keywords: /alist/i,
    result: {
      serviceName: 'AList',
      chineseTitle: 'AList 网盘聚合',
      description: '支持多网盘与本地存储挂载的轻量级文件列表服务',
      suggestedIconify: 'lucide:folder-cloud',
      recommendedHealthPath: '/ping',
      suggestedGroup: 'Homelab',
      suggestedTags: ['Homelab', '网盘', '文件'],
    },
  },
  {
    ports: [8080],
    keywords: /qbittorrent|qbit/i,
    result: {
      serviceName: 'qBittorrent',
      chineseTitle: 'qBittorrent 下载器',
      description: '轻量高性能 BT/PT 种子与磁力链接远程下载面板',
      suggestedIconify: 'lucide:download',
      recommendedHealthPath: '/api/v2/app/version',
      suggestedGroup: 'Homelab',
      suggestedTags: ['Homelab', '下载', 'PT'],
    },
  },
  {
    ports: [81],
    keywords: /nginx\s*proxy|npm/i,
    result: {
      serviceName: 'Nginx Proxy Manager',
      chineseTitle: 'Nginx 反向代理管理',
      description: '可视化反向代理、域名转发与 Let’s Encrypt SSL 证书管理面板',
      suggestedIconify: 'lucide:shield',
      recommendedHealthPath: '/api/',
      suggestedGroup: 'Homelab',
      suggestedTags: ['Homelab', '反代', '网络'],
    },
  },
  {
    ports: [4533],
    keywords: /navidrome/i,
    result: {
      serviceName: 'Navidrome',
      chineseTitle: 'Navidrome 私有音乐库',
      description: '兼容 Subsonic 协议的轻量级自托管音乐流媒体服务',
      suggestedIconify: 'lucide:music',
      recommendedHealthPath: '/ping',
      suggestedGroup: 'Homelab',
      suggestedTags: ['Homelab', '音乐'],
    },
  },
  {
    ports: [3000],
    keywords: /grafana/i,
    result: {
      serviceName: 'Grafana',
      chineseTitle: 'Grafana 监控大盘',
      description: '多数据源指标可视化、日志分析与实时运维告警平台',
      suggestedIconify: 'lucide:bar-chart-3',
      recommendedHealthPath: '/api/health',
      suggestedGroup: 'Homelab',
      suggestedTags: ['Homelab', '监控', '可视化'],
    },
  },
  {
    ports: [8000],
    keywords: /paperless/i,
    result: {
      serviceName: 'Paperless-ngx',
      chineseTitle: 'Paperless 文档归档',
      description: '支持 OCR 全文检索的自托管个人电子文档归档系统',
      suggestedIconify: 'lucide:file-text',
      recommendedHealthPath: '/',
      suggestedGroup: 'Homelab',
      suggestedTags: ['Homelab', '文档', 'OCR'],
    },
  },
];

export async function identifyHomelabService(
  config: ByokProviderConfig | null,
  input: { url: string; title?: string; existingGroups?: string[] },
): Promise<{ matchedBy: 'fingerprint' | 'ai'; data: AiHomelabIdentifyOutput }> {
  let portNum: number | null = null;
  let hostname = '';
  try {
    const parsed = new URL(input.url);
    hostname = parsed.hostname;
    portNum = parsed.port ? Number(parsed.port) : null;
  } catch {
    // ignore malformed
  }

  const probeText = `${input.url} ${input.title ?? ''}`;
  const byKeyword = HOMELAB_SIGNATURES.find((sig) => sig.keywords.test(probeText));
  if (byKeyword) {
    return { matchedBy: 'fingerprint', data: byKeyword.result };
  }
  if (portNum) {
    const byPort = HOMELAB_SIGNATURES.find((sig) => sig.ports?.includes(portNum));
    if (byPort) {
      return { matchedBy: 'fingerprint', data: byPort.result };
    }
  }

  if (config) {
    const provider = createByokProvider(config);
    const { object } = await generateObject({
      model: provider(config.chatModel),
      schema: AiHomelabIdentifyOutputSchema,
      prompt: [
        '你是 Homelab 自托管运维专家。请根据内网地址、端口与标题推断该自托管服务，输出规范中文名称、简介、lucide 图标名（格式 lucide:<name>）、推荐健康探测路径（如 /health 或 /）、分组与标签：',
        `地址: ${input.url}`,
        `标题: ${input.title ?? '未知'}`,
        `可选分组: ${(input.existingGroups ?? []).join(', ') || 'Homelab'}`,
      ].join('\n'),
    });
    return {
      matchedBy: 'ai',
      data: {
        ...object,
        suggestedIconify: object.suggestedIconify.startsWith('lucide:')
          ? object.suggestedIconify
          : 'lucide:server',
      },
    };
  }

  return {
    matchedBy: 'fingerprint',
    data: {
      serviceName: hostname || '自托管服务',
      chineseTitle: input.title?.trim() || `${hostname}${portNum ? `:${portNum}` : ''} 内网服务`,
      description: '局域网自托管 Web 服务节点（可开启定时健康监控）',
      suggestedIconify: 'lucide:server',
      recommendedHealthPath: '/',
      suggestedGroup: 'Homelab',
      suggestedTags: ['Homelab', '内网服务'],
    },
  };
}

// 6b. 自然语言目标拆解为可执行今日待办清单
export async function decomposeTodoWithAi(
  config: ByokProviderConfig,
  goalText: string,
): Promise<AiDecomposeTodoOutput> {
  const provider = createByokProvider(config);
  const { object } = await generateObject({
    model: provider(config.chatModel),
    schema: AiDecomposeTodoOutputSchema,
    prompt: [
      '你是高效个人行动规划助手。请把用户的一句话目标拆解为 3~5 条具体、简短、可直接勾选执行的中文今日待办事项（每条 8~28 字，不要带序号前缀）：',
      `用户目标：${goalText}`,
    ].join('\n'),
  });

  return object;
}
