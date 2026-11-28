import type { GroupVisibility, PrivateGroupDTO } from '@navimark/shared';
import { Button, Dialog, DialogContent, Input, Select } from '@navimark/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api-client.js';

export function GroupModal({
  open,
  onOpenChange,
  editingGroup,
  topLevelGroups,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingGroup: PrivateGroupDTO | null;
  topLevelGroups: PrivateGroupDTO[];
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<GroupVisibility>('public');
  const [sortOrder, setSortOrder] = useState('0');

  useEffect(() => {
    if (!open) return;
    if (editingGroup) {
      setName(editingGroup.name);
      setParentId(editingGroup.parentId ?? '');
      setDescription(editingGroup.description ?? '');
      setVisibility(editingGroup.visibility);
      setSortOrder(String(editingGroup.sortOrder));
    } else {
      setName('');
      setParentId('');
      setDescription('');
      setVisibility('public');
      setSortOrder(String(topLevelGroups.length));
    }
  }, [open, editingGroup, topLevelGroups.length]);

  const mutation = useMutation({
    mutationFn: () => {
      const parsedOrder = Math.max(0, Math.floor(Number(sortOrder) || 0));
      const payload = {
        name: name.trim(),
        parentId: parentId || null,
        description: description.trim() || null,
        visibility,
        sortOrder: parsedOrder,
      };
      if (editingGroup) {
        return apiRequest(`/api/v1/workspace/groups/${editingGroup.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      }
      return apiRequest('/api/v1/workspace/groups', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workspace-bootstrap'] }),
        queryClient.invalidateQueries({ queryKey: ['public-bootstrap'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-groups'] }),
      ]);
      onOpenChange(false);
    },
  });

  const eligibleParents = topLevelGroups.filter((g) => g.id !== editingGroup?.id);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={editingGroup ? '编辑分组' : '新建分组'}
        description="支持最多 2 级分组层级（一级大类 → 二级子类）与三态可见性"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            mutation.mutate();
          }}
        >
          <div>
            <label htmlFor="grp-name" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
              分组名称
            </label>
            <Input
              id="grp-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：开发工具、Homelab 影音"
              required
            />
          </div>

          <div>
            <label htmlFor="grp-parent" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
              所属父级分组（留空则为一级大类）
            </label>
            <Select id="grp-parent" value={parentId} onChange={(e) => setParentId(e.target.value)}>
              <option value="">无（设为一级大类）</option>
              {eligibleParents.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label htmlFor="grp-desc" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
              分组说明（可选）
            </label>
            <Input
              id="grp-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="展示在专题分享页或分组标题旁"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label htmlFor="grp-vis" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
                可见性模式
              </label>
              <Select
                id="grp-vis"
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as GroupVisibility)}
              >
                <option value="public">公开（访客可见）</option>
                <option value="private">私密（仅管理员可见）</option>
                <option value="unlisted">仅凭链接分享（不在首页公开列表）</option>
              </Select>
            </div>
            <div>
              <label htmlFor="grp-sort" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
                排序权重（越小越前）
              </label>
              <Input
                id="grp-sort"
                type="number"
                min={0}
                step={1}
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value)}
                className="font-mono-num"
              />
            </div>
          </div>

          {mutation.error ? (
            <p className="text-xs text-[var(--nm-negative)]">{mutation.error.message}</p>
          ) : null}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button type="submit" variant="primary" disabled={mutation.isPending}>
              {mutation.isPending ? '正在保存...' : editingGroup ? '保存修改' : '创建分组'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
