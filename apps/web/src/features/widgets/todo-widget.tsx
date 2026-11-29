import { Input } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckSquare, Loader2, Plus, Square, Trash2, Wand2 } from 'lucide-react';
import { useState } from 'react';
import { apiRequest } from '../../lib/api-client.js';

interface TodoRow {
  id: string;
  content: string;
  isCompleted: boolean;
}

export function TodoWidget() {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState('');

  const todosQuery = useQuery({
    queryKey: ['widget-todos'],
    queryFn: () => apiRequest<TodoRow[]>('/api/v1/todos'),
  });

  const aiStatusQuery = useQuery({
    queryKey: ['ai-status'],
    queryFn: () => apiRequest<{ configured: boolean }>('/api/v1/ai/status'),
    staleTime: 60_000,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['widget-todos'] });

  const addMutation = useMutation({
    mutationFn: (content: string) =>
      apiRequest('/api/v1/todos', {
        method: 'POST',
        body: JSON.stringify({ content }),
      }),
    onSuccess: async () => {
      setDraft('');
      await refresh();
    },
  });

  const decomposeMutation = useMutation({
    mutationFn: (prompt: string) =>
      apiRequest<{ tasks: string[] }>('/api/v1/ai/todos/decompose', {
        method: 'POST',
        body: JSON.stringify({ prompt, autoCreate: true }),
      }),
    onSuccess: async () => {
      setDraft('');
      await refresh();
    },
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, isCompleted }: { id: string; isCompleted: boolean }) =>
      apiRequest(`/api/v1/todos/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isCompleted }),
      }),
    onSuccess: refresh,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/v1/todos/${id}`, { method: 'DELETE' }),
    onSuccess: refresh,
  });

  const list = todosQuery.data ?? [];
  const doneCount = list.filter((i) => i.isCompleted).length;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-[11px] text-[var(--nm-text-3)]">
        <span className="font-medium text-[var(--nm-text-2)]">今日待办</span>
        <span className="font-mono-num">
          {doneCount}/{list.length}
        </span>
      </div>

      <form
        className="flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim()) addMutation.mutate(draft.trim());
        }}
      >
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="记一条待办回车，或输入目标让 AI 拆解..."
          className="h-7 text-xs"
        />
        {aiStatusQuery.data?.configured ? (
          <button
            type="button"
            disabled={!draft.trim() || decomposeMutation.isPending}
            data-tip="AI 自然语言拆解为子待办"
            data-tip-align="end"
            aria-label="AI 拆解今日待办"
            onClick={() => {
              if (draft.trim()) decomposeMutation.mutate(draft.trim());
            }}
            className="nm-tip flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[var(--nm-accent)]/35 bg-[var(--nm-accent-soft)] text-[var(--nm-accent-ink)] disabled:opacity-40"
          >
            {decomposeMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin stroke-[1.5]" />
            ) : (
              <Wand2 className="h-3.5 w-3.5 stroke-[1.5]" />
            )}
          </button>
        ) : null}
        <button
          type="submit"
          aria-label="添加待办"
          className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] text-[var(--nm-text-2)] hover:text-[var(--nm-text)]"
        >
          <Plus className="h-3.5 w-3.5 stroke-[1.5]" />
        </button>
      </form>

      {list.length > 0 ? (
        <div className="max-h-28 space-y-1 overflow-y-auto pr-1">
          {list.map((item) => (
            <div
              key={item.id}
              className="group flex items-center justify-between gap-2 text-xs text-[var(--nm-text-2)]"
            >
              <button
                type="button"
                onClick={() =>
                  toggleMutation.mutate({ id: item.id, isCompleted: !item.isCompleted })
                }
                className="flex min-w-0 cursor-pointer items-center gap-1.5 text-left"
              >
                {item.isCompleted ? (
                  <CheckSquare className="h-3.5 w-3.5 shrink-0 stroke-[1.5] text-[var(--nm-accent)]" />
                ) : (
                  <Square className="h-3.5 w-3.5 shrink-0 stroke-[1.5] text-[var(--nm-text-3)]" />
                )}
                <span className={`truncate ${item.isCompleted ? 'line-through opacity-50' : ''}`}>
                  {item.content}
                </span>
              </button>
              <button
                type="button"
                aria-label="删除待办"
                onClick={() => deleteMutation.mutate(item.id)}
                className="cursor-pointer opacity-100 text-[var(--nm-text-3)] transition-opacity hover:text-[var(--nm-negative)] focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
              >
                <Trash2 className="h-3 w-3 stroke-[1.5]" />
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
