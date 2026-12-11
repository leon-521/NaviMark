import type { AiDeadLinkHealOutput, PrivateBookmarkDTO } from '@navimark/shared';
import { Badge, Button } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  Clock,
  CopyCheck,
  Link2Off,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { apiRequest } from '../../../lib/api-client.js';
import { AiGovernancePanel } from './ai-governance-panel.js';
import { TransferTrashPanel } from './transfer-trash-panel.js';

type SubTab = 'duplicates' | 'dead-links' | 'stale' | 'ai-organize' | 'transfer-trash';

interface DuplicateCluster {
  normalizedUrl: string;
  items: PrivateBookmarkDTO[];
}

interface DeadLinkItem {
  bookmark: PrivateBookmarkDTO;
  redirectTarget: string | null;
}

interface StaleBookmarkItem {
  bookmark: PrivateBookmarkDTO;
  groupName: string;
  idleDays: number;
  neverVisited: boolean;
}

interface StaleGovernanceResponse {
  cutoffDays: number;
  totalStale: number;
  neverVisitedCount: number;
  items: StaleBookmarkItem[];
  topVisited: Array<{ bookmark: PrivateBookmarkDTO; groupName: string }>;
}

const VALID_SUB_TABS = new Set<SubTab>([
  'duplicates',
  'dead-links',
  'stale',
  'ai-organize',
  'transfer-trash',
]);

export function GovernancePanel() {
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const subParam = searchParams.get('sub') as SubTab | null;
  const [subTab, setSubTab] = useState<SubTab>(
    subParam && VALID_SUB_TABS.has(subParam) ? subParam : 'duplicates',
  );
  const [keepSelections, setKeepSelections] = useState<Record<string, string>>({});
  const [scanSummary, setScanSummary] = useState<string | null>(null);
  const [healResults, setHealResults] = useState<Record<string, AiDeadLinkHealOutput>>({});
  const [healingId, setHealingId] = useState<string | null>(null);
  const [staleDays, setStaleDays] = useState<90 | 180 | 365>(90);
  const [includeNeverVisited, setIncludeNeverVisited] = useState(true);
  const [selectedStaleIds, setSelectedStaleIds] = useState<string[]>([]);

  useEffect(() => {
    if (subParam && VALID_SUB_TABS.has(subParam)) {
      setSubTab(subParam);
    }
  }, [subParam]);

  const aiStatusQuery = useQuery({
    queryKey: ['ai-status'],
    queryFn: () => apiRequest<{ configured: boolean }>('/api/v1/ai/status'),
    staleTime: 60_000,
  });

  const dupQuery = useQuery({
    queryKey: ['admin-duplicates'],
    queryFn: () =>
      apiRequest<{
        exactClusters: DuplicateCluster[];
        sameDomainClusters: Array<{ domain: string; items: PrivateBookmarkDTO[] }>;
      }>('/api/v1/governance/duplicates'),
  });

  const deadQuery = useQuery({
    queryKey: ['admin-dead-links'],
    queryFn: () => apiRequest<DeadLinkItem[]>('/api/v1/governance/dead-links'),
  });

  const staleQuery = useQuery({
    queryKey: ['admin-stale-bookmarks', staleDays, includeNeverVisited],
    queryFn: () =>
      apiRequest<StaleGovernanceResponse>(
        `/api/v1/governance/stale?days=${staleDays}&includeNeverVisited=${includeNeverVisited}`,
      ),
  });

  const refreshAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-duplicates'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-dead-links'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-stale-bookmarks'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-bookmarks'] }),
      queryClient.invalidateQueries({ queryKey: ['workspace-bootstrap'] }),
    ]);
  };

  const batchTrashStaleMutation = useMutation({
    mutationFn: (bookmarkIds: string[]) =>
      apiRequest('/api/v1/workspace/bookmarks/batch', {
        method: 'POST',
        body: JSON.stringify({ bookmarkIds, action: 'soft_delete' }),
      }),
    onSuccess: async (_, ids) => {
      setSelectedStaleIds([]);
      setScanSummary(`已将 ${ids.length} 条吃灰书签移入 30 天回收站。`);
      await refreshAll();
    },
  });

  const markActiveMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/v1/workspace/bookmarks/${id}/click`, { method: 'POST' }),
    onSuccess: async (_, id) => {
      setSelectedStaleIds((prev) => prev.filter((itemId) => itemId !== id));
      setScanSummary('已更新访问时间，该书签将从吃灰清单移除。');
      await refreshAll();
    },
  });

  const mergeMutation = useMutation({
    mutationFn: ({
      keepBookmarkId,
      mergeBookmarkIds,
    }: { keepBookmarkId: string; mergeBookmarkIds: string[] }) =>
      apiRequest('/api/v1/governance/duplicates/merge', {
        method: 'POST',
        body: JSON.stringify({ keepBookmarkId, mergeBookmarkIds }),
      }),
    onSuccess: refreshAll,
  });

  const scanMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ scanned: number; dead: number; redirect: number; restricted: number }>(
        '/api/v1/governance/dead-links/scan',
        { method: 'POST', body: JSON.stringify({ limit: 150 }) },
      ),
    onSuccess: async (res) => {
      setScanSummary(
        `巡检完成：共检测 ${res.scanned} 条（失效 ${res.dead} · 301 重定向 ${res.redirect} · 受限/反爬 ${res.restricted}）`,
      );
      await refreshAll();
    },
  });

  const applyRedirectMutation = useMutation({
    mutationFn: ({ id, targetUrl }: { id: string; targetUrl: string }) =>
      apiRequest(`/api/v1/governance/dead-links/${id}/apply-redirect`, {
        method: 'POST',
        body: JSON.stringify({ targetUrl }),
      }),
    onSuccess: refreshAll,
  });

  const ignoreDeadMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/v1/governance/dead-links/${id}/ignore`, { method: 'POST' }),
    onSuccess: refreshAll,
  });

  const trashDeadMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/v1/workspace/bookmarks/${id}`, { method: 'DELETE' }),
    onSuccess: refreshAll,
  });

  const smartMergeMutation = useMutation({
    mutationFn: ({
      keepBookmarkId,
      mergeBookmarkIds,
    }: { keepBookmarkId: string; mergeBookmarkIds: string[] }) =>
      apiRequest<{ mergedCount: number }>('/api/v1/ai/governance/smart-merge', {
        method: 'POST',
        body: JSON.stringify({ keepBookmarkId, mergeBookmarkIds }),
      }),
    onSuccess: async (res) => {
      setScanSummary(`AI 智能融合完成：已合并 ${res.mergedCount} 条重复书签的简介与标签。`);
      await refreshAll();
    },
  });

  const healDeadLinkMutation = useMutation({
    mutationFn: async (bookmarkId: string) => {
      setHealingId(bookmarkId);
      const data = await apiRequest<AiDeadLinkHealOutput>('/api/v1/ai/governance/heal-dead-link', {
        method: 'POST',
        body: JSON.stringify({ bookmarkId }),
      });
      return { bookmarkId, data };
    },
    onSuccess: ({ bookmarkId, data }) => {
      setHealResults((prev) => ({ ...prev, [bookmarkId]: data }));
      setHealingId(null);
    },
    onError: () => setHealingId(null),
  });

  const addAlternativeMutation = useMutation({
    mutationFn: (alt: { name: string; url: string; reason: string; groupId: string | null }) =>
      apiRequest('/api/v1/workspace/bookmarks?force=true', {
        method: 'POST',
        body: JSON.stringify({
          title: alt.name,
          urlWan: alt.url,
          description: alt.reason,
          groupId: alt.groupId,
          visibility: 'inherit',
        }),
      }),
    onSuccess: async () => {
      setScanSummary('已将 AI 推荐的替代站点添加至书签库。');
      await refreshAll();
    },
  });

  const exactClusters = dupQuery.data?.exactClusters ?? [];
  const deadItems = deadQuery.data ?? [];
  const staleItems = staleQuery.data?.items ?? [];
  const topVisited = staleQuery.data?.topVisited ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold text-[var(--nm-text)]">数据治理与回收站中心</h1>
          <p className="text-xs text-[var(--nm-text-3)]">
            查重合并、死链巡检与自愈、吃灰书签清理、AI 批量整理与规划、导入导出与 30 天回收站
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] p-0.5 text-xs">
          {(
            [
              ['duplicates', `查重合并 (${exactClusters.length})`],
              ['dead-links', `死链巡检 (${deadItems.length})`],
              ['stale', `吃灰书签 (${staleItems.length})`],
              ['ai-organize', 'AI 整理与规划'],
              ['transfer-trash', '导入导出与回收站'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`cursor-pointer rounded-md px-3 py-1.5 transition-colors ${
                subTab === id
                  ? 'bg-[var(--nm-surface)] font-medium text-[var(--nm-text)]'
                  : 'text-[var(--nm-text-3)] hover:text-[var(--nm-text)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {subTab === 'duplicates' ? (
        <div className="space-y-4">
          {exactClusters.length === 0 ? (
            <div className="nm-panel flex flex-col items-center gap-2 rounded-xl p-10 text-xs text-[var(--nm-text-3)]">
              <CopyCheck className="h-5 w-5 stroke-[1.5] text-[var(--nm-positive)]" />
              <span>当前书签库非常干净，未发现完全重复的归一化网址。</span>
            </div>
          ) : (
            exactClusters.map((cluster) => {
              const keepId = keepSelections[cluster.normalizedUrl] ?? cluster.items[0]!.id;
              const mergeIds = cluster.items.filter((i) => i.id !== keepId).map((i) => i.id);
              return (
                <div key={cluster.normalizedUrl} className="nm-panel space-y-3 rounded-xl p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--nm-border)] pb-2.5">
                    <span className="text-xs font-medium text-[var(--nm-accent-ink)] font-mono-num">
                      {cluster.normalizedUrl}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {aiStatusQuery.data?.configured ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={smartMergeMutation.isPending}
                          onClick={() =>
                            smartMergeMutation.mutate({
                              keepBookmarkId: keepId,
                              mergeBookmarkIds: mergeIds,
                            })
                          }
                        >
                          <Bot className="h-3.5 w-3.5 stroke-[1.5]" />
                          AI 智能融合合并
                        </Button>
                      ) : null}
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={mergeMutation.isPending}
                        onClick={() =>
                          mergeMutation.mutate({
                            keepBookmarkId: keepId,
                            mergeBookmarkIds: mergeIds,
                          })
                        }
                      >
                        一键合并（累加点击并合并标签）
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {cluster.items.map((item) => (
                      <label
                        key={item.id}
                        className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--nm-border)] px-3 py-2 text-xs hover:bg-[var(--nm-hover)]"
                      >
                        <div className="flex items-center gap-2.5">
                          <input
                            type="radio"
                            name={`dup-${cluster.normalizedUrl}`}
                            checked={keepId === item.id}
                            onChange={() =>
                              setKeepSelections((prev) => ({
                                ...prev,
                                [cluster.normalizedUrl]: item.id,
                              }))
                            }
                            className="accent-[var(--nm-accent)]"
                          />
                          <div>
                            <div className="font-medium text-[var(--nm-text)]">{item.title}</div>
                            <div className="text-[11px] text-[var(--nm-text-3)] font-mono-num">
                              点击 {item.clickCount} · 标签{' '}
                              {item.tags.map((t) => `#${t.name}`).join(' ') || '无'}
                            </div>
                          </div>
                        </div>
                        {keepId === item.id ? (
                          <Badge active>保留此条</Badge>
                        ) : (
                          <Badge>合并后软删</Badge>
                        )}
                      </label>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : subTab === 'dead-links' ? (
        <div className="space-y-4">
          <div className="nm-panel flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3 text-xs">
            <div className="flex items-center gap-2 text-[var(--nm-text-2)]">
              <AlertTriangle className="h-4 w-4 stroke-[1.5] text-[var(--nm-warning)]" />
              <span>系统绝不自动删除失效书签，反爬 403/429 站点自动标为「受限」防止误判。</span>
            </div>
            <Button
              variant="primary"
              size="sm"
              onClick={() => scanMutation.mutate()}
              disabled={scanMutation.isPending}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 stroke-[1.5] ${scanMutation.isPending ? 'animate-spin' : ''}`}
              />
              {scanMutation.isPending ? '正在并发巡检...' : '立即巡检全库链接'}
            </Button>
          </div>

          {scanSummary ? (
            <p className="text-xs text-[var(--nm-accent-ink)]">{scanSummary}</p>
          ) : null}

          {deadItems.length === 0 ? (
            <div className="nm-panel flex flex-col items-center gap-2 rounded-xl p-10 text-xs text-[var(--nm-text-3)]">
              <Link2Off className="h-5 w-5 stroke-[1.5]" />
              <span>暂无异常或失效书签记录</span>
            </div>
          ) : (
            <div className="nm-panel divide-y divide-[var(--nm-border)] rounded-xl">
              {deadItems.map(({ bookmark, redirectTarget }) => {
                const heal = healResults[bookmark.id];
                const isHealing = healingId === bookmark.id && healDeadLinkMutation.isPending;
                return (
                  <div key={bookmark.id} className="space-y-2.5 px-4 py-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-[var(--nm-text)]">
                            {bookmark.title}
                          </span>
                          <Badge active={bookmark.linkCheckStatus === 'dead'}>
                            {bookmark.linkCheckStatus === 'dead'
                              ? '明确失效'
                              : bookmark.linkCheckStatus === 'redirect'
                                ? '301 永久重定向'
                                : '疑似反爬/受限'}
                          </Badge>
                        </div>
                        <div className="truncate text-[11px] text-[var(--nm-text-3)] font-mono-num">
                          {bookmark.urlWan}
                        </div>
                        {redirectTarget ? (
                          <div className="flex items-center gap-1 text-[11px] text-[var(--nm-accent-ink)] font-mono-num">
                            <ArrowRight className="h-3 w-3" />
                            <span>建议更新为：{redirectTarget}</span>
                          </div>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {redirectTarget ? (
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() =>
                              applyRedirectMutation.mutate({
                                id: bookmark.id,
                                targetUrl: redirectTarget,
                              })
                            }
                          >
                            更新为新地址
                          </Button>
                        ) : null}
                        {aiStatusQuery.data?.configured ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={isHealing}
                            onClick={() => healDeadLinkMutation.mutate(bookmark.id)}
                          >
                            {isHealing ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin stroke-[1.5]" />
                            ) : (
                              <Bot className="h-3.5 w-3.5 stroke-[1.5]" />
                            )}
                            AI 诊断替补
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => ignoreDeadMutation.mutate(bookmark.id)}
                        >
                          忽略检测
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          title="移入回收站"
                          onClick={() => trashDeadMutation.mutate(bookmark.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5 stroke-[1.5]" />
                        </Button>
                      </div>
                    </div>

                    {heal ? (
                      <div className="space-y-2 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)]/50 p-3">
                        <div className="text-[var(--nm-text-2)]">
                          <strong className="text-[var(--nm-text)]">AI 诊断：</strong>
                          {heal.diagnosis}
                        </div>
                        {heal.suggestedNewUrl ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--nm-accent)]/35 bg-[var(--nm-accent-soft)] px-2.5 py-1.5">
                            <span className="truncate text-[11px] text-[var(--nm-accent-ink)] font-mono-num">
                              推荐迁移地址：{heal.suggestedNewUrl}
                            </span>
                            <Button
                              size="sm"
                              variant="primary"
                              onClick={() =>
                                applyRedirectMutation.mutate({
                                  id: bookmark.id,
                                  targetUrl: heal.suggestedNewUrl!,
                                })
                              }
                            >
                              应用新地址
                            </Button>
                          </div>
                        ) : null}
                        {heal.alternatives.length > 0 ? (
                          <div className="space-y-1.5">
                            <div className="text-[11px] font-medium text-[var(--nm-text-3)]">
                              同类平替推荐
                            </div>
                            {heal.alternatives.map((alt) => (
                              <div
                                key={alt.url}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--nm-border)] bg-[var(--nm-surface)] px-2.5 py-1.5"
                              >
                                <div className="min-w-0">
                                  <div className="font-medium text-[var(--nm-text)]">
                                    {alt.name}
                                  </div>
                                  <div className="truncate text-[11px] text-[var(--nm-text-3)]">
                                    {alt.reason} · <span className="font-mono-num">{alt.url}</span>
                                  </div>
                                </div>
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  disabled={addAlternativeMutation.isPending}
                                  onClick={() =>
                                    addAlternativeMutation.mutate({
                                      ...alt,
                                      groupId: bookmark.groupId,
                                    })
                                  }
                                >
                                  <Plus className="h-3 w-3 stroke-[1.5]" />
                                  新增为书签
                                </Button>
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : subTab === 'stale' ? (
        <div className="space-y-4">
          {topVisited.length > 0 ? (
            <div className="nm-panel space-y-2.5 rounded-xl p-4">
              <div className="text-xs font-medium text-[var(--nm-text-2)]">最常访问 TOP 排行</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {topVisited.map(({ bookmark, groupName }) => (
                  <a
                    key={bookmark.id}
                    href={bookmark.urlWan || bookmark.urlLan || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)]/40 px-3 py-2 text-xs transition-colors hover:border-[var(--nm-border-strong)]"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[var(--nm-text)]">
                        {bookmark.title}
                      </div>
                      <div className="truncate text-[11px] text-[var(--nm-text-3)]">
                        {groupName}
                      </div>
                    </div>
                    <Badge active>{bookmark.clickCount} 次</Badge>
                  </a>
                ))}
              </div>
            </div>
          ) : null}

          <div className="nm-panel flex flex-wrap items-center justify-between gap-3 rounded-xl p-4 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[var(--nm-text-3)]">未访问阈值：</span>
              {([90, 180, 365] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => {
                    setStaleDays(d);
                    setSelectedStaleIds([]);
                  }}
                  className={`cursor-pointer rounded-md border px-2.5 py-1 ${
                    staleDays === d
                      ? 'border-[var(--nm-accent)] bg-[var(--nm-accent-soft)] font-medium text-[var(--nm-accent-ink)]'
                      : 'border-[var(--nm-border)] text-[var(--nm-text-2)] hover:text-[var(--nm-text)]'
                  }`}
                >
                  超过 {d} 天
                </button>
              ))}
              <label className="ml-1 inline-flex cursor-pointer items-center gap-1.5 text-[var(--nm-text-2)]">
                <input
                  type="checkbox"
                  checked={includeNeverVisited}
                  onChange={(e) => {
                    setIncludeNeverVisited(e.target.checked);
                    setSelectedStaleIds([]);
                  }}
                  className="accent-[var(--nm-accent)]"
                />
                <span>包含从未访问（共 {staleQuery.data?.neverVisitedCount ?? 0} 条）</span>
              </label>
            </div>

            {selectedStaleIds.length > 0 ? (
              <Button
                variant="secondary"
                size="sm"
                className="border-[var(--nm-negative)]/40 text-[var(--nm-negative)] hover:border-[var(--nm-negative)]"
                disabled={batchTrashStaleMutation.isPending}
                onClick={() => batchTrashStaleMutation.mutate(selectedStaleIds)}
              >
                <Trash2 className="h-3.5 w-3.5 stroke-[1.5]" />
                批量移入回收站 ({selectedStaleIds.length})
              </Button>
            ) : null}
          </div>

          {scanSummary ? (
            <p className="text-xs text-[var(--nm-accent-ink)]">{scanSummary}</p>
          ) : null}

          {staleItems.length === 0 ? (
            <div className="nm-panel flex flex-col items-center gap-2 rounded-xl p-10 text-xs text-[var(--nm-text-3)]">
              <Clock className="h-5 w-5 stroke-[1.5] text-[var(--nm-positive)]" />
              <span>太棒了！当前没有超过 {staleDays} 天未访问的吃灰书签。</span>
            </div>
          ) : (
            <div className="nm-panel divide-y divide-[var(--nm-border)] rounded-xl">
              <div className="flex items-center justify-between px-4 py-2.5 text-xs text-[var(--nm-text-3)]">
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={staleItems.length > 0 && selectedStaleIds.length === staleItems.length}
                    onChange={(e) =>
                      setSelectedStaleIds(
                        e.target.checked ? staleItems.map((i) => i.bookmark.id) : [],
                      )
                    }
                    className="accent-[var(--nm-accent)]"
                  />
                  <span>全选当前清单（{staleItems.length} 条）</span>
                </label>
                <span>按闲置天数倒序排列</span>
              </div>
              {staleItems.map(({ bookmark, groupName, idleDays, neverVisited }) => {
                const checked = selectedStaleIds.includes(bookmark.id);
                return (
                  <div
                    key={bookmark.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedStaleIds((prev) =>
                            e.target.checked
                              ? [...prev, bookmark.id]
                              : prev.filter((id) => id !== bookmark.id),
                          )
                        }
                        className="accent-[var(--nm-accent)]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-medium text-[var(--nm-text)]">
                            {bookmark.title}
                          </span>
                          <Badge>{groupName}</Badge>
                          <span className="text-[11px] text-[var(--nm-text-3)] font-mono-num">
                            {neverVisited
                              ? `从未访问 · 已闲置 ${idleDays} 天`
                              : `点击 ${bookmark.clickCount} 次 · ${idleDays} 天未访问`}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-[var(--nm-text-3)] font-mono-num">
                          {bookmark.urlWan || bookmark.urlLan}
                        </div>
                      </div>
                    </label>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={markActiveMutation.isPending}
                        onClick={() => markActiveMutation.mutate(bookmark.id)}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 stroke-[1.5]" />
                        保留活跃
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={batchTrashStaleMutation.isPending}
                        onClick={() => batchTrashStaleMutation.mutate([bookmark.id])}
                      >
                        <Trash2 className="h-3.5 w-3.5 stroke-[1.5] text-[var(--nm-negative)]" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : subTab === 'ai-organize' ? (
        <AiGovernancePanel />
      ) : (
        <TransferTrashPanel />
      )}
    </div>
  );
}
