import { Icon } from '@iconify/react';
import type { GroupVisibility, PrivateGroupDTO } from '@navimark/shared';
import { Button, Dialog, DialogContent, Input, Select } from '@navimark/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Folder, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../../lib/api-client.js';

const GROUP_ICON_PRESETS: Array<{ id: string; label: string }> = [
  { id: 'lucide:folder', label: '默认文件夹' },
  { id: 'lucide:code-2', label: '开发编程' },
  { id: 'lucide:terminal', label: '终端运维' },
  { id: 'lucide:server', label: '服务器 / NAS' },
  { id: 'lucide:bot', label: 'AI 智能' },
  { id: 'lucide:cloud', label: '云服务' },
  { id: 'lucide:database', label: '数据库' },
  { id: 'lucide:network', label: '网络路由' },
  { id: 'lucide:shield', label: '安全隐私' },
  { id: 'lucide:wrench', label: '实用工具' },
  { id: 'lucide:palette', label: '设计创意' },
  { id: 'lucide:film', label: '影音视频' },
  { id: 'lucide:music', label: '音乐音频' },
  { id: 'lucide:gamepad-2', label: '游戏娱乐' },
  { id: 'lucide:book-open', label: '文档阅读' },
  { id: 'lucide:newspaper', label: '资讯社区' },
  { id: 'lucide:graduation-cap', label: '学习教程' },
  { id: 'lucide:briefcase', label: '办公效率' },
  { id: 'lucide:shopping-bag', label: '购物消费' },
  { id: 'lucide:wallet', label: '金融财务' },
  { id: 'lucide:download', label: '下载资源' },
  { id: 'lucide:globe', label: '常用网站' },
  { id: 'lucide:rocket', label: '效率启动' },
  { id: 'lucide:star', label: '精选收藏' },
];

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
  const [icon, setIcon] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<GroupVisibility>('public');
  const [sortOrder, setSortOrder] = useState('0');
  const topCountRef = useRef(topLevelGroups.length);
  topCountRef.current = topLevelGroups.length;

  useEffect(() => {
    if (!open) return;
    if (editingGroup) {
      setName(editingGroup.name);
      setParentId(editingGroup.parentId ?? '');
      setIcon(editingGroup.icon ?? '');
      setDescription(editingGroup.description ?? '');
      setVisibility(editingGroup.visibility);
      setSortOrder(String(editingGroup.sortOrder));
    } else {
      setName('');
      setParentId('');
      setIcon('');
      setDescription('');
      setVisibility('public');
      setSortOrder(String(topCountRef.current));
    }
  }, [open, editingGroup]);

  const mutation = useMutation({
    mutationFn: () => {
      const parsedOrder = Math.max(0, Math.floor(Number(sortOrder) || 0));
      const payload = {
        name: name.trim(),
        parentId: parentId || null,
        icon: icon.trim() || null,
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
        description="支持最多 2 级分组层级、自定义分类图标、排序权重与三态可见性"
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

          {/* 分类图标选择与自定义 Iconify ID */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="grp-icon" className="text-xs text-[var(--nm-text-2)]">
                分类图标（展示在左侧分组目录）
              </label>
              {icon ? (
                <button
                  type="button"
                  onClick={() => setIcon('')}
                  className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-[var(--nm-text-3)] hover:text-[var(--nm-text)]"
                >
                  <RotateCcw className="h-3 w-3 stroke-[1.5]" />
                  恢复默认
                </button>
              ) : null}
            </div>
            <div className="mb-2 flex items-center gap-2">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] text-[var(--nm-text)]">
                {icon.trim() ? (
                  <Icon icon={icon.trim()} className="h-4 w-4" />
                ) : (
                  <Folder className="h-4 w-4 stroke-[1.5] text-[var(--nm-text-3)]" />
                )}
              </span>
              <Input
                id="grp-icon"
                value={icon}
                onChange={(e) => setIcon(e.target.value)}
                placeholder="输入 Iconify 图标名（如 lucide:code-2）或点击下方预设"
                className="text-xs font-mono-num"
              />
            </div>
            <div className="grid grid-cols-8 gap-1.5 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)]/35 p-2">
              {GROUP_ICON_PRESETS.map((preset) => {
                const selected = icon.trim() === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    title={`${preset.label} (${preset.id})`}
                    aria-label={preset.label}
                    onClick={() => setIcon(preset.id)}
                    className={`flex h-7 w-full cursor-pointer items-center justify-center rounded-md border transition-colors ${
                      selected
                        ? 'border-[var(--nm-accent)] bg-[var(--nm-accent-soft)] text-[var(--nm-accent-ink)]'
                        : 'border-transparent text-[var(--nm-text-2)] hover:border-[var(--nm-border)] hover:bg-[var(--nm-surface)] hover:text-[var(--nm-text)]'
                    }`}
                  >
                    <Icon icon={preset.id} className="h-3.5 w-3.5" />
                  </button>
                );
              })}
            </div>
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
