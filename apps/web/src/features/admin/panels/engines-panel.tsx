import type { SearchEnginePreset } from '@navimark/shared';
import { Badge, Button, Input, Keycap, Switch } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Star, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { apiRequest } from '../../../lib/api-client.js';

export function EnginesPanel() {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [shortcut, setShortcut] = useState('');
  const [urlTemplate, setUrlTemplate] = useState('');

  const enginesQuery = useQuery({
    queryKey: ['admin-engines'],
    queryFn: () => apiRequest<SearchEnginePreset[]>('/api/v1/engines'),
  });

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-engines'] }),
      queryClient.invalidateQueries({ queryKey: ['public-bootstrap'] }),
    ]);
  };

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/engines', {
        method: 'POST',
        body: JSON.stringify({ name, shortcut, urlTemplate }),
      }),
    onSuccess: async () => {
      setName('');
      setShortcut('');
      setUrlTemplate('');
      await refresh();
    },
  });

  const patchMutation = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      apiRequest(`/api/v1/engines/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    onSuccess: refresh,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/v1/engines/${id}`, { method: 'DELETE' }),
    onSuccess: refresh,
  });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-base font-semibold text-[var(--nm-text)]">聚合外部搜索引擎</h1>
        <p className="text-xs text-[var(--nm-text-3)]">
          在命令面板输入「快捷前缀 + 空格 + 关键词」直达检索，或按 Tab 循环切换
        </p>
      </div>

      <form
        className="nm-panel grid grid-cols-1 gap-2.5 rounded-xl p-4 sm:grid-cols-12"
        onSubmit={(e) => {
          e.preventDefault();
          createMutation.mutate();
        }}
      >
        <div className="sm:col-span-3">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="名称（如 Perplexity）"
            required
          />
        </div>
        <div className="sm:col-span-2">
          <Input
            value={shortcut}
            onChange={(e) => setShortcut(e.target.value)}
            placeholder="前缀（如 ai）"
            className="font-mono-num"
            required
          />
        </div>
        <div className="sm:col-span-5">
          <Input
            value={urlTemplate}
            onChange={(e) => setUrlTemplate(e.target.value)}
            placeholder="https://www.perplexity.ai/search?q={query}"
            className="font-mono-num"
            required
          />
        </div>
        <div className="sm:col-span-2">
          <Button
            type="submit"
            variant="primary"
            className="w-full h-9"
            disabled={createMutation.isPending}
          >
            <Plus className="h-3.5 w-3.5 stroke-[1.5]" />
            添加引擎
          </Button>
        </div>
        {createMutation.error ? (
          <p className="text-xs text-[var(--nm-negative)] sm:col-span-12">
            {createMutation.error.message}
          </p>
        ) : null}
      </form>

      <div className="nm-panel divide-y divide-[var(--nm-border)] rounded-xl">
        {(enginesQuery.data ?? []).map((eng) => (
          <div
            key={eng.id}
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs hover:bg-[var(--nm-hover)]"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2">
                <span className="font-medium text-[var(--nm-text)]">{eng.name}</span>
                <Keycap>{eng.shortcut}</Keycap>
                {eng.isDefault ? <Badge active>默认引擎</Badge> : null}
              </div>
              <div className="truncate text-[11px] text-[var(--nm-text-3)] font-mono-num">
                {eng.urlTemplate}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {!eng.isDefault ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => patchMutation.mutate({ id: eng.id, body: { isDefault: true } })}
                >
                  <Star className="h-3 w-3 stroke-[1.5]" />
                  设为默认
                </Button>
              ) : null}
              <Switch
                checked={eng.enabled}
                onCheckedChange={(enabled) =>
                  patchMutation.mutate({ id: eng.id, body: { enabled } })
                }
              />
              <Button
                size="icon"
                variant="ghost"
                title="删除搜索引擎"
                onClick={() => deleteMutation.mutate(eng.id)}
              >
                <Trash2 className="h-3.5 w-3.5 stroke-[1.5]" />
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
