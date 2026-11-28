import { Badge, Button, Input, Select } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { GitMerge, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { apiRequest } from '../../../lib/api-client.js';

interface TagWithCount {
  id: string;
  name: string;
  color: string | null;
  bookmarkCount: number;
}

export function TagsPanel() {
  const queryClient = useQueryClient();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetTagId, setTargetTagId] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [newTagName, setNewTagName] = useState('');

  const tagsQuery = useQuery({
    queryKey: ['admin-tags'],
    queryFn: () => apiRequest<TagWithCount[]>('/api/v1/workspace/tags'),
  });

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-tags'] }),
      queryClient.invalidateQueries({ queryKey: ['workspace-bootstrap'] }),
    ]);
  };

  const renameMutation = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      apiRequest(`/api/v1/workspace/tags/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name }),
      }),
    onSuccess: async () => {
      setEditingId(null);
      await refresh();
    },
  });

  const mergeMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/workspace/tags/merge', {
        method: 'POST',
        body: JSON.stringify({ sourceTagIds: selectedIds, targetTagId }),
      }),
    onSuccess: async () => {
      setSelectedIds([]);
      setTargetTagId('');
      await refresh();
    },
  });

  const cleanOrphansMutation = useMutation({
    mutationFn: () => apiRequest('/api/v1/workspace/tags/orphans', { method: 'DELETE' }),
    onSuccess: refresh,
  });

  const createMutation = useMutation({
    mutationFn: (name: string) =>
      apiRequest('/api/v1/workspace/tags', {
        method: 'POST',
        body: JSON.stringify({ name }),
      }),
    onSuccess: async () => {
      setNewTagName('');
      await refresh();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/v1/workspace/tags/${id}`, { method: 'DELETE' }),
    onSuccess: refresh,
  });

  const list = tagsQuery.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold text-[var(--nm-text)]">标签管理</h1>
          <p className="text-xs text-[var(--nm-text-3)]">
            支持新建、重命名、多标签合并与一键清理 0 引用孤立标签
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const clean = newTagName.trim().replace(/^#/, '');
              if (clean) createMutation.mutate(clean);
            }}
          >
            <Input
              value={newTagName}
              onChange={(e) => setNewTagName(e.target.value)}
              placeholder="输入新标签名..."
              className="h-8 w-40 text-xs"
            />
            <Button
              type="submit"
              variant="primary"
              disabled={!newTagName.trim() || createMutation.isPending}
            >
              <Plus className="h-3.5 w-3.5 stroke-[1.5]" />
              新建标签
            </Button>
          </form>
          <Button
            variant="secondary"
            onClick={() => cleanOrphansMutation.mutate()}
            disabled={cleanOrphansMutation.isPending}
          >
            <Sparkles className="h-3.5 w-3.5 stroke-[1.5]" />
            清理 0 引用孤立标签
          </Button>
        </div>
      </div>

      {selectedIds.length > 0 ? (
        <div className="nm-panel flex flex-wrap items-center gap-2.5 rounded-xl px-4 py-2.5 text-xs">
          <span>将已选 {selectedIds.length} 个标签合并至：</span>
          <Select
            value={targetTagId}
            onChange={(e) => setTargetTagId(e.target.value)}
            className="h-7 w-44 text-xs"
          >
            <option value="">选择保留的目标标签</option>
            {list.map((t) => (
              <option key={t.id} value={t.id}>
                #{t.name}
              </option>
            ))}
          </Select>
          <Button
            variant="primary"
            size="sm"
            disabled={!targetTagId || mergeMutation.isPending}
            onClick={() => mergeMutation.mutate()}
          >
            <GitMerge className="h-3.5 w-3.5 stroke-[1.5]" />
            确认合并
          </Button>
        </div>
      ) : null}

      <div className="nm-panel divide-y divide-[var(--nm-border)] rounded-xl">
        {list.length === 0 ? (
          <div className="p-8 text-center text-xs text-[var(--nm-text-3)]">暂无标签数据</div>
        ) : (
          list.map((tag) => (
            <div
              key={tag.id}
              className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-[var(--nm-hover)]"
            >
              <div className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={selectedIds.includes(tag.id)}
                  onChange={(e) =>
                    setSelectedIds((prev) =>
                      e.target.checked ? [...prev, tag.id] : prev.filter((x) => x !== tag.id),
                    )
                  }
                  className="accent-[var(--nm-accent)]"
                  aria-label={`选择标签 ${tag.name}`}
                />
                {editingId === tag.id ? (
                  <div className="flex items-center gap-2">
                    <Input
                      value={editingName}
                      onChange={(e) => setEditingName(e.target.value)}
                      className="h-7 w-40 text-xs"
                    />
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => renameMutation.mutate({ id: tag.id, name: editingName })}
                    >
                      保存
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>
                      取消
                    </Button>
                  </div>
                ) : (
                  <Badge>#{tag.name}</Badge>
                )}
                <span className="text-[11px] text-[var(--nm-text-3)] font-mono-num">
                  {tag.bookmarkCount} 条书签
                </span>
              </div>

              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setEditingId(tag.id);
                    setEditingName(tag.name);
                  }}
                >
                  重命名
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  title="删除标签"
                  onClick={() => deleteMutation.mutate(tag.id)}
                >
                  <Trash2 className="h-3.5 w-3.5 stroke-[1.5]" />
                </Button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
