import type { AiArchitectOutput } from '@navimark/shared';
import { Badge, Button, Select } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Bot, FolderTree, GitMerge, Loader2, RotateCcw, Wand2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { apiRequest } from '../../../lib/api-client.js';

interface OrganizePreviewRow {
  bookmarkId: string;
  title: string;
  currentGroupName: string;
  suggestedGroup: string;
  suggestedTags: string[];
  summary: string;
}

interface ArchitectAnalysis extends AiArchitectOutput {
  tagIdByName: Record<string, string>;
}

export function AiGovernancePanel() {
  const queryClient = useQueryClient();
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [batchLimit, setBatchLimit] = useState(8);
  const [previewRows, setPreviewRows] = useState<OrganizePreviewRow[]>([]);
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [architectResult, setArchitectResult] = useState<ArchitectAnalysis | null>(null);
  const [architectMsg, setArchitectMsg] = useState<string | null>(null);

  const aiStatusQuery = useQuery({
    queryKey: ['ai-status'],
    queryFn: () =>
      apiRequest<{
        configured: boolean;
        hasEmbeddingModel: boolean;
        canRollbackLastBatch: boolean;
      }>('/api/v1/ai/status'),
  });

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['ai-status'] }),
      queryClient.invalidateQueries({ queryKey: ['workspace-bootstrap'] }),
      queryClient.invalidateQueries({ queryKey: ['public-bootstrap'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-bookmarks'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-groups'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-tags'] }),
    ]);
  };

  const previewBatchMutation = useMutation({
    mutationFn: () =>
      apiRequest<OrganizePreviewRow[]>('/api/v1/ai/batch-organize/preview', {
        method: 'POST',
        body: JSON.stringify({ limit: batchLimit }),
      }),
    onSuccess: (rows) => {
      setPreviewRows(rows);
      setCheckedIds(rows.map((r) => r.bookmarkId));
      setStatusMsg(
        rows.length === 0
          ? '杂物箱中暂无未分类书签需要整理。'
          : `已生成 ${rows.length} 条整理建议。`,
      );
    },
    onError: (e) => setStatusMsg(e instanceof Error ? e.message : '生成整理预览失败'),
  });

  const commitBatchMutation = useMutation({
    mutationFn: () => {
      const selected = previewRows.filter((r) => checkedIds.includes(r.bookmarkId));
      return apiRequest<{ appliedCount: number }>('/api/v1/ai/batch-organize/commit', {
        method: 'POST',
        body: JSON.stringify({
          changes: selected.map((r) => ({
            bookmarkId: r.bookmarkId,
            targetGroupName: r.suggestedGroup,
            addTags: r.suggestedTags,
            summary: r.summary,
          })),
        }),
      });
    },
    onSuccess: async (res) => {
      setStatusMsg(`已提交 ${res.appliedCount} 条 AI 整理变更（支持一键回滚）。`);
      setPreviewRows([]);
      setCheckedIds([]);
      await refresh();
    },
  });

  const rollbackMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ restoredCount: number }>('/api/v1/ai/batch-organize/rollback', {
        method: 'POST',
      }),
    onSuccess: async (res) => {
      setStatusMsg(`已成功回滚上次批量整理（恢复 ${res.restoredCount} 条书签）。`);
      await refresh();
    },
  });

  const architectAnalyzeMutation = useMutation({
    mutationFn: () =>
      apiRequest<ArchitectAnalysis>('/api/v1/ai/architect/analyze', { method: 'POST' }),
    onSuccess: (res) => {
      setArchitectResult(res);
      setArchitectMsg(null);
    },
    onError: (e) =>
      setArchitectMsg(e instanceof Error ? `体系分析失败：${e.message}` : '体系分析失败'),
  });

  const applyTagMergeMutation = useMutation({
    mutationFn: ({ targetTagId, sourceTagIds }: { targetTagId: string; sourceTagIds: string[] }) =>
      apiRequest('/api/v1/workspace/tags/merge', {
        method: 'POST',
        body: JSON.stringify({ targetTagId, sourceTagIds }),
      }),
    onSuccess: async (_, vars) => {
      setArchitectMsg('已一键完成同义标签合并。');
      setArchitectResult((prev) =>
        prev
          ? {
              ...prev,
              tagMergeSuggestions: prev.tagMergeSuggestions.filter(
                (s) => prev.tagIdByName[s.targetTag] !== vars.targetTagId,
              ),
            }
          : null,
      );
      await refresh();
    },
  });

  const applyGroupSplitMutation = useMutation({
    mutationFn: (payload: {
      parentGroupName: string;
      subgroups: Array<{ name: string; bookmarkIds: string[] }>;
    }) =>
      apiRequest<{ createdGroups: number; movedBookmarks: number }>(
        '/api/v1/ai/architect/apply-group-split',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
      ),
    onSuccess: async (res, vars) => {
      setArchitectMsg(
        `已拆分「${vars.parentGroupName}」：新建 ${res.createdGroups} 个子分组并迁移 ${res.movedBookmarks} 条书签。`,
      );
      setArchitectResult((prev) =>
        prev
          ? {
              ...prev,
              groupSplitSuggestions: prev.groupSplitSuggestions.filter(
                (g) => g.parentGroup !== vars.parentGroupName,
              ),
            }
          : null,
      );
      await refresh();
    },
  });

  const configured = Boolean(aiStatusQuery.data?.configured);

  return (
    <div className="space-y-5">
      {!configured ? (
        <div className="nm-panel flex flex-wrap items-center justify-between gap-3 rounded-xl border-[var(--nm-accent)]/35 px-4 py-3 text-xs">
          <div className="flex items-center gap-2 text-[var(--nm-text-2)]">
            <Bot className="h-4 w-4 stroke-[1.5] text-[var(--nm-accent)]" />
            <span>
              尚未配置 BYOK AI 引擎。配置 OpenAI / DeepSeek / Ollama
              后即可使用批量整理与分类体系规划。
            </span>
          </div>
          <Link
            to="/admin?tab=ai"
            className="inline-flex h-7 items-center gap-1 rounded-md bg-[var(--nm-cta-bg)] px-2.5 text-xs font-medium text-[var(--nm-cta-text)] hover:bg-[var(--nm-cta-hover)]"
          >
            <span>前往配置 AI 引擎</span>
            <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
      ) : null}

      {/* 1. 存量未分类书签 AI 批量整理向导 */}
      <div className="nm-panel space-y-4 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[var(--nm-text)]">
              存量书签 AI 批量整理向导
            </h2>
            <p className="text-xs text-[var(--nm-text-3)]">
              分批分析杂物箱未分类书签，生成变更预览表供勾选提交，支持一键回滚上次批量操作
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={String(batchLimit)}
              onChange={(e) => setBatchLimit(Number(e.target.value) || 8)}
              className="h-8 w-28 text-xs"
              aria-label="单批分析数量"
            >
              <option value="5">每次 5 条</option>
              <option value="8">每次 8 条</option>
              <option value="12">每次 12 条</option>
              <option value="16">每次 16 条</option>
            </Select>
            {aiStatusQuery.data?.canRollbackLastBatch ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => rollbackMutation.mutate()}
                disabled={rollbackMutation.isPending}
              >
                <RotateCcw className="h-3.5 w-3.5 stroke-[1.5]" />
                回滚上次整理
              </Button>
            ) : null}
            <Button
              variant="primary"
              size="sm"
              disabled={!configured || previewBatchMutation.isPending}
              onClick={() => previewBatchMutation.mutate()}
            >
              {previewBatchMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin stroke-[1.5]" />
              ) : (
                <Wand2 className="h-3.5 w-3.5 stroke-[1.5]" />
              )}
              {previewBatchMutation.isPending ? '正在分析杂物箱...' : '生成整理预览'}
            </Button>
          </div>
        </div>

        {statusMsg ? <p className="text-xs text-[var(--nm-accent-ink)]">{statusMsg}</p> : null}

        {previewRows.length > 0 ? (
          <div className="space-y-3">
            <div className="divide-y divide-[var(--nm-border)] rounded-lg border border-[var(--nm-border)]">
              {previewRows.map((row) => (
                <label
                  key={row.bookmarkId}
                  className="flex cursor-pointer items-start gap-3 px-3.5 py-2.5 text-xs hover:bg-[var(--nm-hover)]"
                >
                  <input
                    type="checkbox"
                    checked={checkedIds.includes(row.bookmarkId)}
                    onChange={(e) =>
                      setCheckedIds((prev) =>
                        e.target.checked
                          ? [...prev, row.bookmarkId]
                          : prev.filter((id) => id !== row.bookmarkId),
                      )
                    }
                    className="mt-1 accent-[var(--nm-accent)]"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-[var(--nm-text)]">{row.title}</span>
                      <span className="text-[11px] text-[var(--nm-text-3)]">
                        {row.currentGroupName} →{' '}
                        <strong className="text-[var(--nm-accent-ink)]">
                          {row.suggestedGroup}
                        </strong>
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--nm-text-2)]">{row.summary}</p>
                    <div className="flex flex-wrap gap-1">
                      {row.suggestedTags.map((t) => (
                        <Badge key={t}>#{t}</Badge>
                      ))}
                    </div>
                  </div>
                </label>
              ))}
            </div>
            <Button
              variant="primary"
              disabled={checkedIds.length === 0 || commitBatchMutation.isPending}
              onClick={() => commitBatchMutation.mutate()}
            >
              提交已勾选的 {checkedIds.length} 条变更
            </Button>
          </div>
        ) : null}
      </div>

      {/* 2. 分类体系规划 (AI Architect) */}
      <div className="nm-panel space-y-4 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[var(--nm-text)]">
              分类体系规划（AI Architect）
            </h2>
            <p className="text-xs text-[var(--nm-text-3)]">
              全局诊断重复语义标签（如 #AI / #人工智能）与臃肿大分组，一键合并或拆分为二级子目录
            </p>
          </div>
          <Button
            variant="primary"
            size="sm"
            disabled={!configured || architectAnalyzeMutation.isPending}
            onClick={() => architectAnalyzeMutation.mutate()}
          >
            {architectAnalyzeMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin stroke-[1.5]" />
            ) : (
              <FolderTree className="h-3.5 w-3.5 stroke-[1.5]" />
            )}
            {architectAnalyzeMutation.isPending ? '正在扫描体系...' : '扫描全库分类体系'}
          </Button>
        </div>

        {architectMsg ? (
          <p className="text-xs text-[var(--nm-accent-ink)]">{architectMsg}</p>
        ) : null}

        {architectResult ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)]/50 px-3.5 py-2.5 text-xs">
              <span className="text-[var(--nm-text-2)]">{architectResult.overview}</span>
              <Badge active>体系健康分 {architectResult.healthScore} / 100</Badge>
            </div>

            {architectResult.tagMergeSuggestions.length > 0 ? (
              <div className="space-y-2">
                <div className="text-xs font-medium text-[var(--nm-text-2)]">
                  同义标签合并建议（{architectResult.tagMergeSuggestions.length}）
                </div>
                <div className="divide-y divide-[var(--nm-border)] rounded-lg border border-[var(--nm-border)]">
                  {architectResult.tagMergeSuggestions.map((sug) => {
                    const targetId = architectResult.tagIdByName[sug.targetTag];
                    const sourceIds = sug.sourceTags
                      .map((name) => architectResult.tagIdByName[name])
                      .filter((id): id is string => Boolean(id) && id !== targetId);
                    return (
                      <div
                        key={`${sug.targetTag}-${sug.sourceTags.join(',')}`}
                        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {sug.sourceTags.map((st) => (
                              <Badge key={st}>#{st}</Badge>
                            ))}
                            <span className="text-[var(--nm-text-3)]">→ 合并保留</span>
                            <Badge active>#{sug.targetTag}</Badge>
                          </div>
                          <p className="text-[11px] text-[var(--nm-text-3)]">{sug.reason}</p>
                        </div>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={
                            !targetId || sourceIds.length === 0 || applyTagMergeMutation.isPending
                          }
                          onClick={() => {
                            if (targetId && sourceIds.length > 0) {
                              applyTagMergeMutation.mutate({
                                targetTagId: targetId,
                                sourceTagIds: sourceIds,
                              });
                            }
                          }}
                        >
                          <GitMerge className="h-3.5 w-3.5 stroke-[1.5]" />
                          一键合并
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {architectResult.groupSplitSuggestions.length > 0 ? (
              <div className="space-y-2">
                <div className="text-xs font-medium text-[var(--nm-text-2)]">
                  分组二级拆分建议（{architectResult.groupSplitSuggestions.length}）
                </div>
                <div className="space-y-2.5">
                  {architectResult.groupSplitSuggestions.map((gs) => (
                    <div
                      key={gs.parentGroup}
                      className="space-y-2 rounded-lg border border-[var(--nm-border)] p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-[var(--nm-text)]">
                          父分组：{gs.parentGroup}
                        </span>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={applyGroupSplitMutation.isPending}
                          onClick={() =>
                            applyGroupSplitMutation.mutate({
                              parentGroupName: gs.parentGroup,
                              subgroups: gs.suggestedSubgroups.map((s) => ({
                                name: s.name,
                                bookmarkIds: s.bookmarkIds,
                              })),
                            })
                          }
                        >
                          <FolderTree className="h-3.5 w-3.5 stroke-[1.5]" />
                          一键应用拆分
                        </Button>
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {gs.suggestedSubgroups.map((sub) => (
                          <div
                            key={sub.name}
                            className="rounded-md bg-[var(--nm-raised)]/60 px-2.5 py-2"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-medium text-[var(--nm-accent-ink)]">
                                └ {sub.name}
                              </span>
                              <span className="text-[10px] text-[var(--nm-text-3)] font-mono-num">
                                {sub.bookmarkIds.length} 条
                              </span>
                            </div>
                            <p className="mt-0.5 text-[11px] text-[var(--nm-text-3)]">
                              {sub.reason}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {architectResult.tagMergeSuggestions.length === 0 &&
            architectResult.groupSplitSuggestions.length === 0 ? (
              <p className="text-xs text-[var(--nm-positive)]">
                当前分类与标签结构清晰合理，暂无需合并或拆分。
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
