import {
  DndContext,
  type DragEndEvent,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Icon } from '@iconify/react';
import type { PrivateBookmarkDTO, PrivateGroupDTO } from '@navimark/shared';
import { Badge, Button, Input, Select } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  Bot,
  Check,
  Globe,
  GripVertical,
  ImageDown,
  Loader2,
  Pencil,
  Pin,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest } from '../../../lib/api-client.js';
import { BookmarkDrawer } from '../../bookmarks/bookmark-drawer.js';

type BookmarkSortMode = 'custom' | 'category' | 'clicks' | 'title';

export function BookmarksPanel() {
  const queryClient = useQueryClient();
  const [q, setQ] = useState('');
  const [groupId, setGroupId] = useState('all');
  const [visibility, setVisibility] = useState('all');
  const [hasLan, setHasLan] = useState('all');
  const [sortMode, setSortMode] = useState<BookmarkSortMode>('custom');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchGroupId, setBatchGroupId] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<PrivateBookmarkDTO | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 5 },
    }),
  );

  const groupsQuery = useQuery({
    queryKey: ['admin-groups'],
    queryFn: () => apiRequest<PrivateGroupDTO[]>('/api/v1/workspace/groups'),
  });

  const tagsQuery = useQuery({
    queryKey: ['admin-tags'],
    queryFn: () => apiRequest<Array<{ id: string; name: string }>>('/api/v1/workspace/tags'),
  });

  const params = new URLSearchParams();
  if (q.trim()) params.set('q', q.trim());
  if (groupId !== 'all') params.set('groupId', groupId);
  if (visibility !== 'all') params.set('visibility', visibility);
  if (hasLan !== 'all') params.set('hasLan', hasLan);

  const bookmarksQuery = useQuery({
    queryKey: ['admin-bookmarks', q, groupId, visibility, hasLan],
    queryFn: () =>
      apiRequest<PrivateBookmarkDTO[]>(`/api/v1/workspace/bookmarks?${params.toString()}`),
  });

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-bookmarks'] }),
      queryClient.invalidateQueries({ queryKey: ['workspace-bootstrap'] }),
      queryClient.invalidateQueries({ queryKey: ['public-bootstrap'] }),
    ]);
  };

  const patchMutation = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      apiRequest(`/api/v1/workspace/bookmarks/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    onSuccess: refresh,
  });

  const reorderMutation = useMutation({
    mutationFn: (
      items: Array<{ id: string; groupId: string | null; sortOrder: number; isPinned?: boolean }>,
    ) =>
      apiRequest('/api/v1/workspace/bookmarks/reorder', {
        method: 'PATCH',
        body: JSON.stringify({ items }),
      }),
    onSuccess: refresh,
  });

  const batchMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiRequest('/api/v1/workspace/bookmarks/batch', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: async () => {
      setSelectedIds([]);
      await refresh();
    },
  });

  const aiStatusQuery = useQuery({
    queryKey: ['ai-status'],
    queryFn: () => apiRequest<{ configured: boolean }>('/api/v1/ai/status'),
    staleTime: 60_000,
  });

  const batchAiEnrichMutation = useMutation({
    mutationFn: (payload: { bookmarkIds?: string[]; limit?: number }) =>
      apiRequest<{ totalCandidates: number; updated: number; failed: number }>(
        '/api/v1/ai/batch-enrich',
        {
          method: 'POST',
          body: JSON.stringify({ ...payload, applyIconify: true }),
        },
      ),
    onSuccess: async (res) => {
      if (res.totalCandidates === 0) {
        setNotice('当前所有书签元数据均已完整规范，无需 AI 补全。');
      } else {
        setNotice(
          `AI 元数据补全完成：处理 ${res.totalCandidates} 条，成功清洗补全 ${res.updated} 条${res.failed > 0 ? `，失败 ${res.failed} 条` : ''}。`,
        );
      }
      await refresh();
    },
    onError: (err) => {
      setNotice(err instanceof Error ? `AI 元数据补全失败：${err.message}` : 'AI 元数据补全失败');
    },
  });

  const backfillIconsMutation = useMutation({
    mutationFn: (payload: { bookmarkIds?: string[]; force?: boolean }) =>
      apiRequest<{
        totalCandidates: number;
        processed: number;
        updated: number;
        skipped: number;
        failed: number;
      }>('/api/v1/ops/favicons/backfill', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: async (res) => {
      if (res.totalCandidates === 0) {
        setNotice('当前所有书签均已有网站图标，无需补全。');
      } else {
        setNotice(
          `图标补全完成：共处理 ${res.processed} 条，成功补全 ${res.updated} 条${res.failed > 0 ? `，未能获取 ${res.failed} 条` : ''}。`,
        );
      }
      await refresh();
    },
    onError: (err) => {
      setNotice(err instanceof Error ? `图标补全失败：${err.message}` : '图标补全失败');
    },
  });

  // 按分类目录的层级顺序（一级大类 sortOrder -> 二级子类 sortOrder）展开分组列表
  const orderedGroups = useMemo(() => {
    const raw = groupsQuery.data ?? [];
    const byOrder = (a: PrivateGroupDTO, b: PrivateGroupDTO) =>
      a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'zh-CN');
    const tops = raw.filter((g) => g.parentId === null).sort(byOrder);
    const result: PrivateGroupDTO[] = [];
    for (const top of tops) {
      result.push(top);
      const children = raw.filter((g) => g.parentId === top.id).sort(byOrder);
      result.push(...children);
    }
    return result;
  }, [groupsQuery.data]);

  const groupNameMap = useMemo(
    () => new Map(orderedGroups.map((g) => [g.id, g.name])),
    [orderedGroups],
  );

  const groupRankMap = useMemo(() => {
    const map = new Map<string, number>();
    orderedGroups.forEach((g, idx) => {
      map.set(g.id, idx);
    });
    return map;
  }, [orderedGroups]);

  const rawRows = bookmarksQuery.data ?? [];
  const displayRows = useMemo(() => {
    const list = [...rawRows];
    if (sortMode === 'category') {
      return list.sort((a, b) => {
        const ra = a.groupId
          ? (groupRankMap.get(a.groupId) ?? Number.MAX_SAFE_INTEGER)
          : Number.MAX_SAFE_INTEGER;
        const rb = b.groupId
          ? (groupRankMap.get(b.groupId) ?? Number.MAX_SAFE_INTEGER)
          : Number.MAX_SAFE_INTEGER;
        return ra - rb || a.sortOrder - b.sortOrder || a.title.localeCompare(b.title, 'zh-CN');
      });
    }
    if (sortMode === 'clicks') {
      return list.sort((a, b) => b.clickCount - a.clickCount || a.sortOrder - b.sortOrder);
    }
    if (sortMode === 'title') {
      return list.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
    }
    return list.sort((a, b) => a.sortOrder - b.sortOrder);
  }, [rawRows, sortMode, groupRankMap]);

  const visibleRowIds = useMemo(() => new Set(displayRows.map((r) => r.id)), [displayRows]);
  const activeSelectedIds = useMemo(
    () => selectedIds.filter((id) => visibleRowIds.has(id)),
    [selectedIds, visibleRowIds],
  );
  const allSelected = displayRows.length > 0 && activeSelectedIds.length === displayRows.length;
  const missingIconCount = useMemo(
    () =>
      displayRows.filter(
        (bm) =>
          bm.iconType !== 'upload' &&
          !(bm.iconType === 'fetched' && bm.iconValue?.startsWith('/assets/favicons/')),
      ).length,
    [displayRows],
  );

  const isSavingOrder = reorderMutation.isPending || patchMutation.isPending;
  const canDragReorder = sortMode === 'custom';

  const commitBookmarkOrder = (nextList: PrivateBookmarkDTO[], successMessage?: string) => {
    if (nextList.length === 0) return;
    reorderMutation.mutate(
      nextList.map((bm, idx) => ({
        id: bm.id,
        groupId: bm.groupId,
        sortOrder: idx,
      })),
      {
        onSuccess: () => {
          if (successMessage) setNotice(successMessage);
        },
      },
    );
  };

  const moveRow = (index: number, delta: -1 | 1) => {
    const swapIdx = index + delta;
    if (swapIdx < 0 || swapIdx >= displayRows.length) return;
    commitBookmarkOrder(arrayMove(displayRows, index, swapIdx));
  };

  const moveRowToTop = (index: number) => {
    if (index <= 0) return;
    commitBookmarkOrder(arrayMove(displayRows, index, 0));
  };

  const handleDragEnd = (event: DragEndEvent) => {
    if (!canDragReorder) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = displayRows.findIndex((r) => r.id === active.id);
    const newIndex = displayRows.findIndex((r) => r.id === over.id);
    if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) return;
    commitBookmarkOrder(arrayMove(displayRows, oldIndex, newIndex));
  };

  const handlePersistCurrentViewOrder = () => {
    const labelMap: Record<Exclude<BookmarkSortMode, 'custom'>, string> = {
      category: '分类目录顺序',
      clicks: '点击量降序',
      title: '标题 A-Z 顺序',
    };
    const modeLabel = sortMode === 'custom' ? '当前顺序' : labelMap[sortMode];
    commitBookmarkOrder(
      displayRows,
      `已按「${modeLabel}」固化保存 ${displayRows.length} 条书签排序，首页与扩展将同步生效。`,
    );
    setSortMode('custom');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-base font-semibold text-[var(--nm-text)]">
            <span>
              书签管理表{' '}
              <span className="text-xs font-normal text-[var(--nm-text-3)] font-mono-num">
                ({displayRows.length})
              </span>
            </span>
            {reorderMutation.isPending ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-normal text-[var(--nm-accent-ink)]">
                <Loader2 className="h-3 w-3 animate-spin" />
                正在保存排序...
              </span>
            ) : null}
          </h1>
          <p className="text-xs text-[var(--nm-text-3)]">
            多维筛选、拖拽排序与批量治理：支持行内拖拽/权重调序、按分类顺序一键固化、补全图标与批量操作
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {aiStatusQuery.data?.configured ? (
            <Button
              variant="secondary"
              disabled={batchAiEnrichMutation.isPending}
              onClick={() => batchAiEnrichMutation.mutate({ limit: 15 })}
            >
              {batchAiEnrichMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin stroke-[1.5]" />
              ) : (
                <Bot className="h-3.5 w-3.5 stroke-[1.5]" />
              )}
              <span>{batchAiEnrichMutation.isPending ? 'AI 清洗补全中...' : 'AI 补全元数据'}</span>
            </Button>
          ) : null}
          <Button
            variant="secondary"
            disabled={backfillIconsMutation.isPending}
            onClick={() => backfillIconsMutation.mutate({ force: false })}
          >
            {backfillIconsMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin stroke-[1.5]" />
            ) : (
              <ImageDown className="h-3.5 w-3.5 stroke-[1.5]" />
            )}
            <span>
              {backfillIconsMutation.isPending
                ? '正在补全图标...'
                : missingIconCount > 0
                  ? `一键补全图标 (${missingIconCount})`
                  : '一键补全图标'}
            </span>
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              setEditing(null);
              setDrawerOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5 stroke-[1.5]" />
            新增书签
          </Button>
        </div>
      </div>

      {notice ? (
        <div className="nm-panel flex items-center justify-between gap-3 rounded-xl border-[var(--nm-accent)]/35 px-4 py-2.5 text-xs text-[var(--nm-text-2)]">
          <span>{notice}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setNotice(null)}
            className="cursor-pointer rounded p-1 text-[var(--nm-text-3)] hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)]"
          >
            <X className="h-3.5 w-3.5 stroke-[1.5]" />
          </button>
        </div>
      ) : null}

      {/* 多维筛选与排序视图条 */}
      <div className="nm-panel grid grid-cols-1 gap-2.5 rounded-xl p-3 sm:grid-cols-2 lg:grid-cols-5">
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="搜索标题、URL 或简介..."
          className="h-8 text-xs"
        />
        <Select
          value={groupId}
          onChange={(e) => setGroupId(e.target.value)}
          className="h-8 text-xs"
        >
          <option value="all">分组：全部</option>
          <option value="inbox">杂物箱（未分类）</option>
          {orderedGroups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.parentId ? `└ ${g.name}` : g.name}
            </option>
          ))}
        </Select>
        <Select
          value={visibility}
          onChange={(e) => setVisibility(e.target.value)}
          className="h-8 text-xs"
        >
          <option value="all">可见性：全部</option>
          <option value="inherit">跟随分组</option>
          <option value="public">公开</option>
          <option value="private">私密</option>
        </Select>
        <Select value={hasLan} onChange={(e) => setHasLan(e.target.value)} className="h-8 text-xs">
          <option value="all">双链路：全部</option>
          <option value="true">仅含内网地址</option>
          <option value="false">仅外网地址</option>
        </Select>
        <Select
          value={sortMode}
          onChange={(e) => setSortMode(e.target.value as BookmarkSortMode)}
          className="h-8 text-xs"
        >
          <option value="custom">排序：自定义顺序（可拖拽）</option>
          <option value="category">排序：按分类目录顺序</option>
          <option value="clicks">排序：按点击量降序</option>
          <option value="title">排序：按标题 A-Z</option>
        </Select>
      </div>

      {/* 非自定义排序模式时，提供一键固化保存当前排序的操作提示条 */}
      {sortMode !== 'custom' && displayRows.length > 0 ? (
        <div className="nm-panel flex flex-wrap items-center justify-between gap-2 rounded-xl border-[var(--nm-accent)]/35 px-4 py-2.5 text-xs">
          <span className="text-[var(--nm-text-2)]">
            当前为排序预览视图，可一键将此顺序写入书签排序权重，或切回「自定义顺序」进行拖拽微调
          </span>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => setSortMode('custom')}>
              返回自定义排序
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={reorderMutation.isPending}
              onClick={handlePersistCurrentViewOrder}
            >
              <Check className="h-3.5 w-3.5 stroke-[1.5]" />
              按当前顺序固化保存
            </Button>
          </div>
        </div>
      ) : null}

      {/* 批量操作条 */}
      {activeSelectedIds.length > 0 ? (
        <div className="nm-panel flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2.5 text-xs">
          <span className="font-medium text-[var(--nm-accent-ink)]">
            已选 {activeSelectedIds.length} 条
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={batchGroupId}
              onChange={(e) => setBatchGroupId(e.target.value)}
              className="h-7 w-36 text-xs"
            >
              <option value="">移至杂物箱</option>
              {orderedGroups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.parentId ? `└ ${g.name}` : g.name}
                </option>
              ))}
            </Select>
            <Button
              size="sm"
              onClick={() =>
                batchMutation.mutate({
                  bookmarkIds: activeSelectedIds,
                  action: 'move_group',
                  groupId: batchGroupId || null,
                })
              }
            >
              移动分组
            </Button>
            <Button
              size="sm"
              onClick={() =>
                batchMutation.mutate({
                  bookmarkIds: activeSelectedIds,
                  action: 'set_visibility',
                  visibility: 'public',
                })
              }
            >
              设为公开
            </Button>
            <Button
              size="sm"
              onClick={() =>
                batchMutation.mutate({
                  bookmarkIds: activeSelectedIds,
                  action: 'set_visibility',
                  visibility: 'private',
                })
              }
            >
              设为私密
            </Button>
            {aiStatusQuery.data?.configured ? (
              <Button
                size="sm"
                disabled={batchAiEnrichMutation.isPending}
                onClick={() =>
                  batchAiEnrichMutation.mutate({
                    bookmarkIds: activeSelectedIds,
                  })
                }
              >
                <Bot className="h-3 w-3 stroke-[1.5]" />
                AI 补全所选
              </Button>
            ) : null}
            <Button
              size="sm"
              disabled={backfillIconsMutation.isPending}
              onClick={() =>
                backfillIconsMutation.mutate({
                  bookmarkIds: activeSelectedIds,
                  force: true,
                })
              }
            >
              <ImageDown className="h-3 w-3 stroke-[1.5]" />
              重抓所选图标
            </Button>
            <Button
              size="sm"
              onClick={() =>
                batchMutation.mutate({
                  bookmarkIds: activeSelectedIds,
                  action: 'soft_delete',
                })
              }
            >
              <Trash2 className="h-3 w-3 stroke-[1.5]" />
              移入回收站
            </Button>
          </div>
        </div>
      ) : null}

      {/* 专业数据表（含拖拽排序与行内权重控制） */}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <div className="nm-panel overflow-x-auto rounded-xl">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead className="border-b border-[var(--nm-border)] text-[var(--nm-text-3)]">
              <tr>
                <th className="w-10 px-4 py-2.5">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={(e) =>
                      setSelectedIds(e.target.checked ? displayRows.map((r) => r.id) : [])
                    }
                    className="accent-[var(--nm-accent)]"
                    aria-label="全选书签"
                  />
                </th>
                <th className="w-44 px-2 py-2.5 font-medium">排序</th>
                <th className="px-3 py-2.5 font-medium">书签与双链路地址</th>
                <th className="px-3 py-2.5 font-medium">分组</th>
                <th className="px-3 py-2.5 font-medium">可见性</th>
                <th className="px-3 py-2.5 font-medium">点击</th>
                <th className="px-3 py-2.5 font-medium text-right">操作</th>
              </tr>
            </thead>
            <SortableContext
              items={displayRows.map((r) => r.id)}
              strategy={verticalListSortingStrategy}
            >
              <tbody className="divide-y divide-[var(--nm-border)]">
                {displayRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-[var(--nm-text-3)]">
                      当前筛选条件下暂无书签
                    </td>
                  </tr>
                ) : (
                  displayRows.map((bm, idx) => (
                    <SortableBookmarkRow
                      key={bm.id}
                      bm={bm}
                      index={idx}
                      total={displayRows.length}
                      groupName={bm.groupId ? (groupNameMap.get(bm.groupId) ?? '—') : '杂物箱'}
                      selected={selectedIds.includes(bm.id)}
                      canDragReorder={canDragReorder}
                      isSavingOrder={isSavingOrder}
                      onToggleSelect={(checked) =>
                        setSelectedIds((prev) =>
                          checked ? [...prev, bm.id] : prev.filter((x) => x !== bm.id),
                        )
                      }
                      onCommitSortOrder={(sortOrder) =>
                        patchMutation.mutate({ id: bm.id, body: { sortOrder } })
                      }
                      onMoveToTop={() => moveRowToTop(idx)}
                      onMoveUp={() => moveRow(idx, -1)}
                      onMoveDown={() => moveRow(idx, 1)}
                      onToggleVisibility={() =>
                        patchMutation.mutate({
                          id: bm.id,
                          body: {
                            visibility: bm.visibility === 'private' ? 'public' : 'private',
                          },
                        })
                      }
                      onTogglePin={() =>
                        patchMutation.mutate({
                          id: bm.id,
                          body: { isPinned: !bm.isPinned },
                        })
                      }
                      onEdit={() => {
                        setEditing(bm);
                        setDrawerOpen(true);
                      }}
                      onDelete={() =>
                        batchMutation.mutate({
                          bookmarkIds: [bm.id],
                          action: 'soft_delete',
                        })
                      }
                    />
                  ))
                )}
              </tbody>
            </SortableContext>
          </table>
        </div>
      </DndContext>

      <BookmarkDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        editingBookmark={editing}
        groups={orderedGroups}
        existingTags={tagsQuery.data ?? []}
      />
    </div>
  );
}

function BookmarkSortOrderInput({
  value,
  disabled,
  ariaLabel,
  onCommit,
}: {
  value: number;
  disabled?: boolean;
  ariaLabel: string;
  onCommit: (nextValue: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const skipBlurCommitRef = useRef(false);

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = () => {
    if (skipBlurCommitRef.current) {
      skipBlurCommitRef.current = false;
      setDraft(String(value));
      return;
    }
    const trimmed = draft.trim();
    if (!trimmed) {
      setDraft(String(value));
      return;
    }
    const parsed = Math.max(0, Math.floor(Number(trimmed)));
    if (Number.isNaN(parsed)) {
      setDraft(String(value));
      return;
    }
    setDraft(String(parsed));
    if (parsed !== value) {
      onCommit(parsed);
    }
  };

  return (
    <input
      type="number"
      min={0}
      step={1}
      value={draft}
      disabled={disabled}
      aria-label={ariaLabel}
      title="排序权重（数字越小越靠前，回车或失焦保存）"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          skipBlurCommitRef.current = true;
          setDraft(String(value));
          e.currentTarget.blur();
        }
      }}
      className="h-7 w-12 rounded-md border border-[var(--nm-border)] bg-[var(--nm-bg)] px-1 text-center text-xs text-[var(--nm-text)] font-mono-num focus:border-[var(--nm-accent)] focus:outline-none disabled:opacity-50"
    />
  );
}

function SortableBookmarkRow({
  bm,
  index,
  total,
  groupName,
  selected,
  canDragReorder,
  isSavingOrder,
  onToggleSelect,
  onCommitSortOrder,
  onMoveToTop,
  onMoveUp,
  onMoveDown,
  onToggleVisibility,
  onTogglePin,
  onEdit,
  onDelete,
}: {
  bm: PrivateBookmarkDTO;
  index: number;
  total: number;
  groupName: string;
  selected: boolean;
  canDragReorder: boolean;
  isSavingOrder: boolean;
  onToggleSelect: (checked: boolean) => void;
  onCommitSortOrder: (sortOrder: number) => void;
  onMoveToTop: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onToggleVisibility: () => void;
  onTogglePin: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: bm.id,
    disabled: !canDragReorder,
  });

  return (
    <tr
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.55 : 1,
      }}
      className={
        isDragging ? 'relative z-20 bg-[var(--nm-surface)] shadow-sm' : 'hover:bg-[var(--nm-hover)]'
      }
    >
      <td className="px-4 py-3">
        <input
          type="checkbox"
          checked={selected}
          onChange={(e) => onToggleSelect(e.target.checked)}
          className="accent-[var(--nm-accent)]"
          aria-label={`选择 ${bm.title}`}
        />
      </td>
      <td className="px-2 py-3">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!canDragReorder}
            {...(canDragReorder ? { ...attributes, ...listeners } : {})}
            title={canDragReorder ? '拖拽调整书签顺序' : '请切回「自定义顺序」后拖拽'}
            aria-label={`拖拽排序 ${bm.title}`}
            className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--nm-text-3)] hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)] disabled:cursor-not-allowed disabled:opacity-35 enabled:cursor-grab enabled:active:cursor-grabbing"
          >
            <GripVertical className="h-3.5 w-3.5 stroke-[1.5]" />
          </button>
          <BookmarkSortOrderInput
            value={bm.sortOrder}
            disabled={isSavingOrder}
            ariaLabel={`${bm.title} 排序权重`}
            onCommit={onCommitSortOrder}
          />
          <button
            type="button"
            disabled={!canDragReorder || index <= 0 || isSavingOrder}
            onClick={onMoveToTop}
            title="移至首位"
            aria-label={`将 ${bm.title} 移至首位`}
            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded text-[var(--nm-text-3)] hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)] disabled:cursor-not-allowed disabled:opacity-30"
          >
            <ArrowUpToLine className="h-3 w-3 stroke-[1.5]" />
          </button>
          <button
            type="button"
            disabled={!canDragReorder || index <= 0 || isSavingOrder}
            onClick={onMoveUp}
            title="上移"
            aria-label={`上移 ${bm.title}`}
            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded text-[var(--nm-text-3)] hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)] disabled:cursor-not-allowed disabled:opacity-30"
          >
            <ArrowUp className="h-3 w-3 stroke-[1.5]" />
          </button>
          <button
            type="button"
            disabled={!canDragReorder || index >= total - 1 || isSavingOrder}
            onClick={onMoveDown}
            title="下移"
            aria-label={`下移 ${bm.title}`}
            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded text-[var(--nm-text-3)] hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)] disabled:cursor-not-allowed disabled:opacity-30"
          >
            <ArrowDown className="h-3 w-3 stroke-[1.5]" />
          </button>
        </div>
      </td>
      <td className="px-3 py-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] text-xs font-medium text-[var(--nm-text-2)]">
            {(bm.iconType === 'fetched' || bm.iconType === 'upload') && bm.iconValue ? (
              <span className="nm-icon-mask flex h-6 w-6 items-center justify-center rounded-[6px] bg-[var(--nm-surface)]">
                <img
                  src={bm.iconValue}
                  alt=""
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              </span>
            ) : bm.iconType === 'iconify' && bm.iconValue ? (
              <Icon icon={bm.iconValue} className="h-4 w-4" />
            ) : bm.iconValue ? (
              <span className="font-mono-num">{bm.iconValue.slice(0, 1).toUpperCase()}</span>
            ) : (
              <Globe className="h-4 w-4 stroke-[1.5]" />
            )}
          </span>
          <div className="min-w-0">
            <div className="font-medium text-[var(--nm-text)]">{bm.title}</div>
            <div className="mt-0.5 text-[11px] text-[var(--nm-text-3)] font-mono-num">
              {bm.urlWan ?? '—'}
            </div>
            {bm.urlLan ? (
              <div className="text-[11px] text-[var(--nm-accent-ink)] font-mono-num">
                LAN: {bm.urlLan}
              </div>
            ) : null}
          </div>
        </div>
      </td>
      <td className="px-3 py-3 text-[var(--nm-text-2)]">{groupName}</td>
      <td className="px-3 py-3">
        <button type="button" className="cursor-pointer" onClick={onToggleVisibility}>
          <Badge active={bm.visibility === 'private'}>{bm.visibility}</Badge>
        </button>
      </td>
      <td className="px-3 py-3 text-[var(--nm-text-3)] font-mono-num">{bm.clickCount}</td>
      <td className="px-3 py-3 text-right">
        <div className="inline-flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="nm-tip"
            data-tip={bm.isPinned ? '取消置顶' : '置顶至启动台'}
            data-tip-pos="top"
            aria-label={bm.isPinned ? '取消置顶' : '置顶'}
            onClick={onTogglePin}
          >
            <Pin
              className={`h-3.5 w-3.5 stroke-[1.5] ${bm.isPinned ? 'text-[var(--nm-accent)]' : ''}`}
            />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="nm-tip"
            data-tip="编辑书签"
            data-tip-pos="top"
            aria-label="编辑书签"
            onClick={onEdit}
          >
            <Pencil className="h-3.5 w-3.5 stroke-[1.5]" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="nm-tip"
            data-tip="移入回收站"
            data-tip-pos="top"
            data-tip-align="end"
            aria-label="移入回收站"
            onClick={onDelete}
          >
            <Trash2 className="h-3.5 w-3.5 stroke-[1.5]" />
          </Button>
        </div>
      </td>
    </tr>
  );
}
