import type { AiClassifyMode } from '@navimark/shared';
import { Badge, Button, Input, Select } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Database,
  Info,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { apiRequest } from '../../../lib/api-client.js';

const PROVIDER_PRESETS = [
  {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    chatModel: 'gpt-4o-mini',
    emb: 'text-embedding-3-small',
  },
  {
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    chatModel: 'deepseek-chat',
    emb: '',
  },
  {
    label: '本地 Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    chatModel: 'qwen2.5:7b',
    emb: 'bge-m3',
  },
];

export function AiPanel() {
  const queryClient = useQueryClient();
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [apiKey, setApiKey] = useState('');
  const [maskedKey, setMaskedKey] = useState('');
  const [chatModel, setChatModel] = useState('gpt-4o-mini');
  const [embeddingModel, setEmbeddingModel] = useState('text-embedding-3-small');
  const [autoClassifyMode, setAutoClassifyMode] = useState<AiClassifyMode>('suggest');
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const settingsQuery = useQuery({
    queryKey: ['admin-settings'],
    queryFn: () =>
      apiRequest<{
        aiProvider: {
          baseUrl: string;
          chatModel: string;
          embeddingModel: string;
          autoClassifyMode: AiClassifyMode;
          maskedApiKey: string;
        } | null;
      }>('/api/v1/ops/settings'),
  });

  const aiStatusQuery = useQuery({
    queryKey: ['ai-status'],
    queryFn: () =>
      apiRequest<{
        configured: boolean;
        hasEmbeddingModel: boolean;
        canRollbackLastBatch: boolean;
      }>('/api/v1/ai/status'),
  });

  useEffect(() => {
    const ai = settingsQuery.data?.aiProvider;
    if (ai) {
      setBaseUrl(ai.baseUrl);
      setChatModel(ai.chatModel);
      setEmbeddingModel(ai.embeddingModel);
      setAutoClassifyMode(ai.autoClassifyMode);
      setMaskedKey(ai.maskedApiKey);
    }
  }, [settingsQuery.data]);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-settings'] }),
      queryClient.invalidateQueries({ queryKey: ['ai-status'] }),
      queryClient.invalidateQueries({ queryKey: ['workspace-bootstrap'] }),
    ]);
  };

  const fetchModelsMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ models: string[] }>('/api/v1/ai/models', {
        method: 'POST',
        body: JSON.stringify({
          baseUrl: baseUrl.trim(),
          apiKey: apiKey.trim() || undefined,
        }),
      }),
    onSuccess: (res) => {
      setFetchedModels(res.models);
      if (res.models.length === 0) {
        setStatusMsg('接口已连通，但未返回任何可用模型，请手动填写模型名称。');
      } else {
        setStatusMsg(`已成功拉取 ${res.models.length} 个可用模型，可在下方下拉框直接选择。`);
      }
    },
    onError: (e) => setStatusMsg(e instanceof Error ? e.message : '拉取模型列表失败'),
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/ops/settings/ai', {
        method: 'PUT',
        body: JSON.stringify({
          baseUrl,
          apiKey: apiKey.trim() || undefined,
          chatModel,
          embeddingModel,
          autoClassifyMode,
        }),
      }),
    onSuccess: async () => {
      setApiKey('');
      setStatusMsg('AI 引擎配置已加密保存（AES-256-GCM）。');
      await refresh();
    },
    onError: (e) => setStatusMsg(e instanceof Error ? e.message : '保存失败'),
  });

  const clearMutation = useMutation({
    mutationFn: () => apiRequest('/api/v1/ops/settings/ai', { method: 'DELETE' }),
    onSuccess: async () => {
      setMaskedKey('');
      setFetchedModels([]);
      setStatusMsg('已停用 AI 引擎并彻底清除密钥，前台恢复零侵入模式。');
      await refresh();
    },
  });

  const testMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ latencyMs: number; reply: string }>('/api/v1/ai/test', { method: 'POST' }),
    onSuccess: (res) =>
      setStatusMsg(`连通性测试成功：模型响应 "${res.reply}" (${res.latencyMs}ms)`),
    onError: (e) => setStatusMsg(e instanceof Error ? `测试失败：${e.message}` : '测试失败'),
  });

  const rebuildVecMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ indexed: number }>('/api/v1/ai/rebuild-vectors', { method: 'POST' }),
    onSuccess: (res) => setStatusMsg(`向量索引重建完成，共索引 ${res.indexed} 条书签。`),
    onError: (e) => setStatusMsg(e instanceof Error ? e.message : '向量重建失败'),
  });

  // 将疑似 Embedding 模型排在 Embedding 下拉列表前面，方便快速选择
  const sortedEmbeddingOptions = useMemo(() => {
    const isEmb = (m: string) => /embed|bge|m3e|e5-|jina|nomic/i.test(m);
    return [...fetchedModels].sort((a, b) => {
      const ae = isEmb(a) ? 0 : 1;
      const be = isEmb(b) ? 0 : 1;
      return ae - be || a.localeCompare(b);
    });
  }, [fetchedModels]);

  return (
    <div className="w-full space-y-6">
      {/* 1. BYOK 引擎密钥与模型配置 */}
      <div className="nm-panel space-y-5 rounded-xl p-5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="flex items-center gap-2 text-sm font-semibold text-[var(--nm-text)]">
              <Bot className="h-4 w-4 stroke-[1.5] text-[var(--nm-accent)]" />
              AI 引擎配置（BYOK · 零侵入）
            </h1>
            <p className="mt-0.5 text-xs text-[var(--nm-text-3)]">
              支持 OpenAI、DeepSeek、OpenRouter、本地 Ollama
              等任意兼容接口；未配置时系统保持纯净，不渲染 AI 入口
            </p>
          </div>
          <Badge active={aiStatusQuery.data?.configured}>
            {aiStatusQuery.data?.configured ? '已启用' : '未启用'}
          </Badge>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            {PROVIDER_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                data-tip={`一键填入 ${p.label} 默认接口与模型`}
                onClick={() => {
                  setBaseUrl(p.baseUrl);
                  setChatModel(p.chatModel);
                  setEmbeddingModel(p.emb);
                  setFetchedModels([]);
                }}
                className="nm-tip cursor-pointer rounded-md border border-[var(--nm-border)] bg-[var(--nm-raised)] px-2.5 py-1 text-[11px] text-[var(--nm-text-2)] hover:text-[var(--nm-text)]"
              >
                预设：{p.label}
              </button>
            ))}
          </div>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="nm-tip"
            data-tip="向当前 Base URL 的 /models 接口请求可用模型列表"
            data-tip-align="end"
            disabled={!baseUrl.trim() || fetchModelsMutation.isPending}
            onClick={() => fetchModelsMutation.mutate()}
          >
            {fetchModelsMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin stroke-[1.5]" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 stroke-[1.5]" />
            )}
            <span>
              {fetchModelsMutation.isPending
                ? '拉取模型中...'
                : fetchedModels.length > 0
                  ? `重新拉取模型 (${fetchedModels.length})`
                  : '拉取模型列表'}
            </span>
          </Button>
        </div>

        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
        >
          <div>
            <label htmlFor="ai-base" className="mb-1 block text-xs text-[var(--nm-text-2)]">
              OpenAI 兼容 Base URL
            </label>
            <Input
              id="ai-base"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              className="font-mono-num"
              required
            />
          </div>

          <div>
            <label htmlFor="ai-key" className="mb-1 block text-xs text-[var(--nm-text-2)]">
              API Key（AES-256-GCM 加密落盘，当前：{maskedKey || '未设置'}）
            </label>
            <Input
              id="ai-key"
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={maskedKey ? '留空保持原有加密密钥不变' : 'sk-... 或 ollama'}
              className="font-mono-num"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="ai-chat" className="block text-xs text-[var(--nm-text-2)]">
                Chat 模型
              </label>
              {fetchedModels.length > 0 ? (
                <Select
                  aria-label="从已拉取列表选择 Chat 模型"
                  value={fetchedModels.includes(chatModel) ? chatModel : ''}
                  onChange={(e) => {
                    if (e.target.value) setChatModel(e.target.value);
                  }}
                  className="text-xs font-mono-num"
                >
                  <option value="">— 从已拉取模型中选择 ({fetchedModels.length}) —</option>
                  {fetchedModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </Select>
              ) : null}
              <Input
                id="ai-chat"
                value={chatModel}
                onChange={(e) => setChatModel(e.target.value)}
                placeholder="手动输入或点击上方拉取选择"
                className="font-mono-num"
                required
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ai-emb" className="block text-xs text-[var(--nm-text-2)]">
                Embedding 模型（可选）
              </label>
              {sortedEmbeddingOptions.length > 0 ? (
                <Select
                  aria-label="从已拉取列表选择 Embedding 模型"
                  value={sortedEmbeddingOptions.includes(embeddingModel) ? embeddingModel : ''}
                  onChange={(e) => setEmbeddingModel(e.target.value)}
                  className="text-xs font-mono-num"
                >
                  <option value="">不启用向量模型（仅使用全文与拼音检索）</option>
                  {sortedEmbeddingOptions.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </Select>
              ) : null}
              <Input
                id="ai-emb"
                value={embeddingModel}
                onChange={(e) => setEmbeddingModel(e.target.value)}
                placeholder="text-embedding-3-small / bge-m3（可留空）"
                className="font-mono-num"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ai-mode" className="block text-xs text-[var(--nm-text-2)]">
                收藏分类策略
              </label>
              <Select
                id="ai-mode"
                value={autoClassifyMode}
                onChange={(e) => setAutoClassifyMode(e.target.value as AiClassifyMode)}
              >
                <option value="suggest">建议模式（人工确认）</option>
                <option value="auto">自动归档模式</option>
              </Select>
            </div>
          </div>

          {/* Embedding 模型作用说明 */}
          <div className="flex items-start gap-2 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)]/40 px-3 py-2.5 text-[11px] leading-relaxed text-[var(--nm-text-3)]">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 stroke-[1.5] text-[var(--nm-accent-ink)]" />
            <div>
              <span className="font-medium text-[var(--nm-text-2)]">
                Embedding（向量嵌入）模型的作用：
              </span>
              将书签的标题、简介、标签与笔记转换为语义向量存入本地 SQLite。配置后可在{' '}
              <code className="font-mono-num text-[var(--nm-text-2)]">⌘K</code> 搜索中启用
              <strong>语义搜索</strong>（例如搜“家庭影院”也能命中 Jellyfin/Emby
              等未包含字面关键词的书签）并提升 <strong>AI 问答（RAG）</strong>{' '}
              召回精度；若服务商不提供向量接口，留空即可，系统会自动退回 SQLite FTS5
              全文索引与拼音搜索，不影响其他 AI 功能。
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" disabled={saveMutation.isPending}>
              保存配置
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={!aiStatusQuery.data?.configured || testMutation.isPending}
              onClick={() => testMutation.mutate()}
            >
              <CheckCircle2 className="h-3.5 w-3.5 stroke-[1.5]" />
              测试连通性
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="nm-tip"
              data-tip="使用当前 Embedding 模型为全部书签重新生成语义向量"
              disabled={!aiStatusQuery.data?.hasEmbeddingModel || rebuildVecMutation.isPending}
              onClick={() => rebuildVecMutation.mutate()}
            >
              <Database className="h-3.5 w-3.5 stroke-[1.5]" />
              重建语义向量索引
            </Button>
            {aiStatusQuery.data?.configured ? (
              <Button type="button" variant="ghost" onClick={() => clearMutation.mutate()}>
                <Trash2 className="h-3.5 w-3.5 stroke-[1.5]" />
                停用并清除密钥
              </Button>
            ) : null}
          </div>
        </form>

        {statusMsg ? <p className="text-xs text-[var(--nm-accent-ink)]">{statusMsg}</p> : null}
      </div>

      {/* 2. 数据治理快捷入口（AI 批量整理与分类体系规划已归入数据治理中心） */}
      <div className="nm-panel flex flex-wrap items-center justify-between gap-3 rounded-xl px-5 py-4 text-xs">
        <div className="space-y-0.5">
          <div className="font-medium text-[var(--nm-text)]">
            存量书签批量整理与分类体系规划（AI Architect）
          </div>
          <p className="text-[var(--nm-text-3)]">
            已归口至「数据治理与回收站 → AI 整理与规划」，与查重合并、死链巡检统一管理
          </p>
        </div>
        <Link
          to="/admin?tab=governance&sub=ai-organize"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] px-3 font-medium text-[var(--nm-text)] transition-colors hover:border-[var(--nm-border-strong)]"
        >
          <span>前往数据治理中心</span>
          <ArrowRight className="h-3.5 w-3.5 stroke-[1.5]" />
        </Link>
      </div>
    </div>
  );
}
