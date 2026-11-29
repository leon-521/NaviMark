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
import type { PrivateGroupDTO } from '@navimark/shared';
import { Badge, Button, Dialog, DialogContent, Input, Switch } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  Copy,
  Folder,
  FolderPlus,
  GripVertical,
  Loader2,
  Lock,
  Pencil,
  Share2,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest } from '../../../lib/api-client.js';
import { GroupModal } from '../../bookmarks/group-modal.js';

function sortGroupsList(list: PrivateGroupDTO[]): PrivateGroupDTO[] {
  return [...list].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'zh-CN'),
  );
}

export function GroupsPanel() {
  const queryClient = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<PrivateGroupDTO | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  // 加密分享配置弹窗状态
  const [shareTarget, setShareTarget] = useState<PrivateGroupDTO | null>(null);
  const [shareEnabled, setShareEnabled] = useState(true);
  const [sharePassword, setSharePassword] = useState('');
  const [clearPassword, setClearPassword] = useState(false);
  const [resetToken, setResetToken] = useState(false);
  const [expiresAt, setExpiresAt] = useState('');

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 5 },
    }),
  );

  const groupsQuery = useQuery({
    queryKey: ['admin-groups'],
    queryFn: () => apiRequest<PrivateGroupDTO[]>('/api/v1/workspace/groups'),
  });

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-groups'] }),
      queryClient.invalidateQueries({ queryKey: ['workspace-bootstrap'] }),
      queryClient.invalidateQueries({ queryKey: ['public-bootstrap'] }),
    ]);
  };

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/v1/workspace/groups/${id}`, { method: 'DELETE' }),
    onSuccess: refresh,
  });

  const reorderMutation = useMutation({
    mutationFn: (items: Array<{ id: string; parentId: string | null; sortOrder: number }>) =>
      apiRequest('/api/v1/workspace/groups/reorder', {
        method: 'PATCH',
        body: JSON.stringify({ items }),
      }),
    onSuccess: refresh,
  });

  const updateOrderMutation = useMutation({
    mutationFn: ({ id, sortOrder }: { id: string; sortOrder: number }) =>
      apiRequest(`/api/v1/workspace/groups/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ sortOrder }),
      }),
    onSuccess: refresh,
  });

  const shareMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/workspace/groups/${shareTarget!.id}/share`, {
        method: 'POST',
        body: JSON.stringify({
          enabled: shareEnabled,
          resetToken,
          password: sharePassword.trim() || undefined,
          clearPassword,
          expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
        }),
      }),
    onSuccess: async () => {
      setShareTarget(null);
      await refresh();
    },
  });

  const openShareDialog = (g: PrivateGroupDTO) => {
    setShareTarget(g);
    setShareEnabled(Boolean(g.shareToken) || g.visibility === 'unlisted');
    setSharePassword('');
    setClearPassword(false);
    setResetToken(false);
    if (g.shareExpiresAt) {
      const d = new Date(g.shareExpiresAt);
      if (!Number.isNaN(d.getTime())) {
        const pad = (n: number) => String(n).padStart(2, '0');
        setExpiresAt(
          `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`,
        );
      } else {
        setExpiresAt('');
      }
    } else {
      setExpiresAt('');
    }
  };

  const allGroups = groupsQuery.data ?? [];
  const topGroups = useMemo(
    () => sortGroupsList(allGroups.filter((g) => g.parentId === null)),
    [allGroups],
  );
  const childrenByParent = useMemo(() => {
    const map = new Map<string, PrivateGroupDTO[]>();
    for (const top of topGroups) {
      map.set(top.id, sortGroupsList(allGroups.filter((c) => c.parentId === top.id)));
    }
    return map;
  }, [allGroups, topGroups]);

  const commitSiblingOrder = (siblings: PrivateGroupDTO[]) => {
    reorderMutation.mutate(
      siblings.map((g, idx) => ({ id: g.id, parentId: g.parentId, sortOrder: idx })),
    );
  };

  const moveSibling = (siblings: PrivateGroupDTO[], index: number, delta: -1 | 1) => {
    const swapIdx = index + delta;
    if (swapIdx < 0 || swapIdx >= siblings.length) return;
    commitSiblingOrder(arrayMove(siblings, index, swapIdx));
  };

  const moveSiblingToTop = (siblings: PrivateGroupDTO[], index: number) => {
    if (index <= 0) return;
    commitSiblingOrder(arrayMove(siblings, index, 0));
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const activeGroup = allGroups.find((g) => g.id === active.id);
    const overGroup = allGroups.find((g) => g.id === over.id);
    if (!activeGroup || !overGroup) return;
    // 仅允许同级内拖拽排序（一级大类之间，或同一父级下的二级子分类之间）
    if (activeGroup.parentId !== overGroup.parentId) return;

    const siblings =
      activeGroup.parentId === null
        ? topGroups
        : (childrenByParent.get(activeGroup.parentId) ?? []);
    const oldIndex = siblings.findIndex((g) => g.id === active.id);
    const newIndex = siblings.findIndex((g) => g.id === over.id);
    if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) return;
    commitSiblingOrder(arrayMove(siblings, oldIndex, newIndex));
  };

  const handleNormalizeAll = () => {
    const items: Array<{ id: string; parentId: string | null; sortOrder: number }> = [];
    topGroups.forEach((top, idx) => {
      items.push({ id: top.id, parentId: null, sortOrder: idx });
      const children = childrenByParent.get(top.id) ?? [];
      children.forEach((child, cIdx) => {
        items.push({ id: child.id, parentId: top.id, sortOrder: cIdx });
      });
    });
    if (items.length > 0) {
      reorderMutation.mutate(items);
    }
  };

  const isSavingOrder = reorderMutation.isPending || updateOrderMutation.isPending;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-base font-semibold text-[var(--nm-text)]">
            <span>分组与加密分享管理</span>
            {isSavingOrder ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-normal text-[var(--nm-accent-ink)]">
                <Loader2 className="h-3 w-3 animate-spin" />
                正在同步顺序...
              </span>
            ) : null}
          </h1>
          <p className="text-xs text-[var(--nm-text-3)]">
            支持 2 级分组结构、拖拽排序、手动输入排序权重（越小越靠前）及专题链接加密分享
          </p>
        </div>
        <div className="flex items-center gap-2">
          {topGroups.length > 1 ? (
            <Button
              variant="secondary"
              disabled={isSavingOrder}
              onClick={handleNormalizeAll}
              title="按当前显示顺序重新编排连续序号（0, 1, 2...）"
            >
              整理序号
            </Button>
          ) : null}
          <Button
            variant="primary"
            onClick={() => {
              setEditing(null);
              setModalOpen(true);
            }}
          >
            <FolderPlus className="h-3.5 w-3.5 stroke-[1.5]" />
            新建分组
          </Button>
        </div>
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <div className="nm-panel divide-y divide-[var(--nm-border)] rounded-xl">
          {topGroups.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-[var(--nm-text-3)]">
              暂无分组，点击右上角「新建分组」开始规划导航分类
            </div>
          ) : (
            <SortableContext
              items={topGroups.map((g) => g.id)}
              strategy={verticalListSortingStrategy}
            >
              {topGroups.map((top, idx) => {
                const children = childrenByParent.get(top.id) ?? [];
                return (
                  <SortableTopGroupBlock
                    key={top.id}
                    top={top}
                    topIndex={idx}
                    topCount={topGroups.length}
                    childrenGroups={children}
                    copiedToken={copiedToken}
                    isSavingOrder={isSavingOrder}
                    onCopyShare={(token) => {
                      const link = `${window.location.origin}/s/${token}`;
                      navigator.clipboard?.writeText(link);
                      setCopiedToken(token);
                      setTimeout(() => setCopiedToken(null), 1500);
                    }}
                    onConfigureShare={openShareDialog}
                    onMoveTopToFirst={() => moveSiblingToTop(topGroups, idx)}
                    onMoveTopUp={() => moveSibling(topGroups, idx, -1)}
                    onMoveTopDown={() => moveSibling(topGroups, idx, 1)}
                    onMoveChildToFirst={(cIdx) => moveSiblingToTop(children, cIdx)}
                    onMoveChildUp={(cIdx) => moveSibling(children, cIdx, -1)}
                    onMoveChildDown={(cIdx) => moveSibling(children, cIdx, 1)}
                    onCommitSortOrder={(id, sortOrder) =>
                      updateOrderMutation.mutate({ id, sortOrder })
                    }
                    onEdit={(g) => {
                      setEditing(g);
                      setModalOpen(true);
                    }}
                    onDelete={(id) => deleteMutation.mutate(id)}
                  />
                );
              })}
            </SortableContext>
          )}
        </div>
      </DndContext>

      <GroupModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        editingGroup={editing}
        topLevelGroups={topGroups}
      />

      <Dialog open={Boolean(shareTarget)} onOpenChange={(open) => !open && setShareTarget(null)}>
        <DialogContent
          title={`专题加密分享：${shareTarget?.name ?? ''}`}
          description="可生成专属链接、设置 Argon2id 访问密码与自动过期时间"
        >
          <form
            className="space-y-4 text-xs"
            onSubmit={(e) => {
              e.preventDefault();
              shareMutation.mutate();
            }}
          >
            <div className="flex items-center justify-between">
              <span className="text-[var(--nm-text-2)]">开启链接分享</span>
              <Switch checked={shareEnabled} onCheckedChange={setShareEnabled} />
            </div>

            {shareEnabled ? (
              <>
                <div>
                  <label htmlFor="sh-pwd" className="mb-1 block text-[var(--nm-text-2)]">
                    访问密码（留空保持不变，至少 4 位）
                  </label>
                  <Input
                    id="sh-pwd"
                    type="password"
                    value={sharePassword}
                    onChange={(e) => setSharePassword(e.target.value)}
                    placeholder={shareTarget?.hasSharePassword ? '已设置密码，输入以覆盖' : '可选'}
                  />
                </div>

                {shareTarget?.hasSharePassword ? (
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--nm-text-2)]">移除现有访问密码</span>
                    <Switch checked={clearPassword} onCheckedChange={setClearPassword} />
                  </div>
                ) : null}

                <div>
                  <label htmlFor="sh-exp" className="mb-1 block text-[var(--nm-text-2)]">
                    过期时间（留空永不过期）
                  </label>
                  <Input
                    id="sh-exp"
                    type="datetime-local"
                    value={expiresAt}
                    onChange={(e) => setExpiresAt(e.target.value)}
                    className="font-mono-num"
                  />
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-[var(--nm-text-2)]">重置分享 Token（旧链接将失效）</span>
                  <Switch checked={resetToken} onCheckedChange={setResetToken} />
                </div>
              </>
            ) : null}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setShareTarget(null)}>
                取消
              </Button>
              <Button type="submit" variant="primary" disabled={shareMutation.isPending}>
                保存分享配置
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SortableTopGroupBlock({
  top,
  topIndex,
  topCount,
  childrenGroups,
  copiedToken,
  isSavingOrder,
  onCopyShare,
  onConfigureShare,
  onMoveTopToFirst,
  onMoveTopUp,
  onMoveTopDown,
  onMoveChildToFirst,
  onMoveChildUp,
  onMoveChildDown,
  onCommitSortOrder,
  onEdit,
  onDelete,
}: {
  top: PrivateGroupDTO;
  topIndex: number;
  topCount: number;
  childrenGroups: PrivateGroupDTO[];
  copiedToken: string | null;
  isSavingOrder: boolean;
  onCopyShare: (token: string) => void;
  onConfigureShare: (group: PrivateGroupDTO) => void;
  onMoveTopToFirst: () => void;
  onMoveTopUp: () => void;
  onMoveTopDown: () => void;
  onMoveChildToFirst: (childIdx: number) => void;
  onMoveChildUp: (childIdx: number) => void;
  onMoveChildDown: (childIdx: number) => void;
  onCommitSortOrder: (id: string, sortOrder: number) => void;
  onEdit: (group: PrivateGroupDTO) => void;
  onDelete: (id: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: top.id,
  });

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.6 : 1,
      }}
      className={isDragging ? 'relative z-20 bg-[var(--nm-surface)] shadow-md' : ''}
    >
      <GroupRow
        group={top}
        isChild={false}
        canUp={topIndex > 0}
        canDown={topIndex < topCount - 1}
        copiedToken={copiedToken}
        isSavingOrder={isSavingOrder}
        dragHandleProps={{ ...attributes, ...listeners }}
        onCopyShare={onCopyShare}
        onConfigureShare={() => onConfigureShare(top)}
        onMoveToTop={onMoveTopToFirst}
        onMoveUp={onMoveTopUp}
        onMoveDown={onMoveTopDown}
        onCommitSortOrder={(val) => onCommitSortOrder(top.id, val)}
        onEdit={() => onEdit(top)}
        onDelete={() => onDelete(top.id)}
      />

      {childrenGroups.length > 0 ? (
        <SortableContext
          items={childrenGroups.map((c) => c.id)}
          strategy={verticalListSortingStrategy}
        >
          <div className="divide-y divide-[var(--nm-border)]/70 border-t border-[var(--nm-border)]/70">
            {childrenGroups.map((child, cIdx) => (
              <SortableChildGroupRow
                key={child.id}
                group={child}
                canUp={cIdx > 0}
                canDown={cIdx < childrenGroups.length - 1}
                copiedToken={copiedToken}
                isSavingOrder={isSavingOrder}
                onCopyShare={onCopyShare}
                onConfigureShare={() => onConfigureShare(child)}
                onMoveToTop={() => onMoveChildToFirst(cIdx)}
                onMoveUp={() => onMoveChildUp(cIdx)}
                onMoveDown={() => onMoveChildDown(cIdx)}
                onCommitSortOrder={(val) => onCommitSortOrder(child.id, val)}
                onEdit={() => onEdit(child)}
                onDelete={() => onDelete(child.id)}
              />
            ))}
          </div>
        </SortableContext>
      ) : null}
    </div>
  );
}

function SortableChildGroupRow({
  group,
  canUp,
  canDown,
  copiedToken,
  isSavingOrder,
  onCopyShare,
  onConfigureShare,
  onMoveToTop,
  onMoveUp,
  onMoveDown,
  onCommitSortOrder,
  onEdit,
  onDelete,
}: {
  group: PrivateGroupDTO;
  canUp: boolean;
  canDown: boolean;
  copiedToken: string | null;
  isSavingOrder: boolean;
  onCopyShare: (token: string) => void;
  onConfigureShare: () => void;
  onMoveToTop: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onCommitSortOrder: (val: number) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: group.id,
  });

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.6 : 1,
      }}
      className={isDragging ? 'relative z-20 bg-[var(--nm-surface)] shadow-sm' : ''}
    >
      <GroupRow
        group={group}
        isChild
        canUp={canUp}
        canDown={canDown}
        copiedToken={copiedToken}
        isSavingOrder={isSavingOrder}
        dragHandleProps={{ ...attributes, ...listeners }}
        onCopyShare={onCopyShare}
        onConfigureShare={onConfigureShare}
        onMoveToTop={onMoveToTop}
        onMoveUp={onMoveUp}
        onMoveDown={onMoveDown}
        onCommitSortOrder={onCommitSortOrder}
        onEdit={onEdit}
        onDelete={onDelete}
      />
    </div>
  );
}

function SortOrderInput({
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
      className="h-7 w-14 rounded-md border border-[var(--nm-border)] bg-[var(--nm-bg)] px-1.5 text-center text-xs text-[var(--nm-text)] font-mono-num focus:border-[var(--nm-accent)] focus:outline-none disabled:opacity-50"
    />
  );
}

function GroupRow({
  group,
  isChild,
  canUp,
  canDown,
  copiedToken,
  isSavingOrder,
  dragHandleProps,
  onCopyShare,
  onConfigureShare,
  onMoveToTop,
  onMoveUp,
  onMoveDown,
  onCommitSortOrder,
  onEdit,
  onDelete,
}: {
  group: PrivateGroupDTO;
  isChild: boolean;
  canUp: boolean;
  canDown: boolean;
  copiedToken: string | null;
  isSavingOrder: boolean;
  dragHandleProps: Record<string, unknown>;
  onCopyShare: (token: string) => void;
  onConfigureShare: () => void;
  onMoveToTop: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onCommitSortOrder: (val: number) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-[var(--nm-hover)] ${
        isChild ? 'bg-[var(--nm-raised)]/25 pl-10' : ''
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          {...dragHandleProps}
          title={isChild ? '拖拽调整同级子分类顺序' : '拖拽调整一级分类顺序（子分类将跟随移动）'}
          aria-label={`拖拽排序 ${group.name}`}
          className="inline-flex h-6 w-6 cursor-grab items-center justify-center rounded text-[var(--nm-text-3)] hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)] active:cursor-grabbing"
        >
          <GripVertical className="h-3.5 w-3.5 stroke-[1.5]" />
        </button>

        <span className="inline-flex items-center gap-1.5 font-medium text-[var(--nm-text)]">
          {isChild ? <span className="text-[var(--nm-text-3)]">└</span> : null}
          {group.icon ? (
            <Icon icon={group.icon} className="h-3.5 w-3.5 shrink-0 text-[var(--nm-text-2)]" />
          ) : (
            <Folder className="h-3.5 w-3.5 shrink-0 stroke-[1.5] text-[var(--nm-text-3)]" />
          )}
          <span>{group.name}</span>
        </span>
        <Badge active={group.visibility === 'private'}>{group.visibility}</Badge>
        {group.hasSharePassword ? (
          <Badge className="gap-1">
            <Lock className="h-2.5 w-2.5 stroke-[1.5]" />
            加密
          </Badge>
        ) : null}
        {group.shareToken ? (
          <button
            type="button"
            onClick={() => onCopyShare(group.shareToken!)}
            className="inline-flex cursor-pointer items-center gap-1 rounded border border-[var(--nm-border)] px-1.5 py-0.5 text-[11px] text-[var(--nm-accent-ink)] font-mono-num hover:border-[var(--nm-accent)]"
          >
            <Copy className="h-3 w-3 stroke-[1.5]" />
            {copiedToken === group.shareToken ? '已复制分享链接' : `/s/${group.shareToken}`}
          </button>
        ) : null}
      </div>

      <div className="flex items-center gap-1">
        <div className="mr-1.5 flex items-center gap-1">
          <span className="text-[11px] text-[var(--nm-text-3)]">排序</span>
          <SortOrderInput
            value={group.sortOrder}
            disabled={isSavingOrder}
            ariaLabel={`${group.name} 排序权重`}
            onCommit={onCommitSortOrder}
          />
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="nm-tip"
          data-tip="移至同级首位"
          data-tip-pos="top"
          disabled={!canUp || isSavingOrder}
          onClick={onMoveToTop}
          aria-label="移至同级首位"
        >
          <ArrowUpToLine className="h-3.5 w-3.5 stroke-[1.5]" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="nm-tip"
          data-tip="上移"
          data-tip-pos="top"
          disabled={!canUp || isSavingOrder}
          onClick={onMoveUp}
          aria-label="上移"
        >
          <ArrowUp className="h-3.5 w-3.5 stroke-[1.5]" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="nm-tip"
          data-tip="下移"
          data-tip-pos="top"
          disabled={!canDown || isSavingOrder}
          onClick={onMoveDown}
          aria-label="下移"
        >
          <ArrowDown className="h-3.5 w-3.5 stroke-[1.5]" />
        </Button>
        <span className="mx-0.5 h-3.5 w-px bg-[var(--nm-border)]" aria-hidden="true" />
        <Button
          variant="ghost"
          size="icon"
          className="nm-tip"
          data-tip="配置加密分享链接"
          data-tip-pos="top"
          onClick={onConfigureShare}
          aria-label="配置加密分享链接"
        >
          <Share2 className="h-3.5 w-3.5 stroke-[1.5]" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="nm-tip"
          data-tip="编辑分组与图标"
          data-tip-pos="top"
          onClick={onEdit}
          aria-label="编辑分组与图标"
        >
          <Pencil className="h-3.5 w-3.5 stroke-[1.5]" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="nm-tip"
          data-tip="删除分组（子书签移至杂物箱）"
          data-tip-pos="top"
          data-tip-align="end"
          onClick={onDelete}
          aria-label="删除分组"
        >
          <Trash2 className="h-3.5 w-3.5 stroke-[1.5]" />
        </Button>
      </div>
    </div>
  );
}
