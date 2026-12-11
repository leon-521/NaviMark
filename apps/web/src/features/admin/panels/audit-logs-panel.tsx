import { Badge, Button, Input, Select } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Download,
  Info,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { apiRequest } from '../../../lib/api-client.js';

interface AuditLogRow {
  id: string;
  level: 'info' | 'warn' | 'error';
  category: string;
  action: string;
  message: string;
  actor: string;
  method: string | null;
  path: string | null;
  statusCode: number | null;
  durationMs: number | null;
  ipAddress: string | null;
  detailJson: string | null;
  createdAt: string;
}

interface AuditLogsResponse {
  items: AuditLogRow[];
  total: number;
  summary: {
    total: number;
    actions24h: number;
    warns24h: number;
    errors24h: number;
  };
}

const CATEGORY_LABELS: Record<string, string> = {
  auth: '认证安全',
  bookmark: '书签管理',
  group: '分类管理',
  tag: '标签管理',
  ai: 'AI 引擎',
  governance: '数据治理',
  settings: '系统设置',
  backup: '数据备份',
  ops: '运维同步',
  security: '安全拦截',
  system: '系统运行',
};

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function AuditLogsPanel() {
  const queryClient = useQueryClient();
  const [level, setLevel] = useState<'all' | 'info' | 'warn' | 'error'>('all');
  const [category, setCategory] = useState('all');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const pageSize = 40;
  const params = new URLSearchParams({
    level,
    category,
    limit: String(pageSize),
    offset: String(page * pageSize),
  });
  if (q.trim()) params.set('q', q.trim());

  const logsQuery = useQuery({
    queryKey: ['admin-audit-logs', level, category, q, page],
    queryFn: () => apiRequest<AuditLogsResponse>(`/api/v1/ops/logs?${params.toString()}`),
  });

  const clearMutation = useMutation({
    mutationFn: (mode: 'older_than_30d' | 'scanner_404' | 'errors_only' | 'all') =>
      apiRequest('/api/v1/ops/logs', {
        method: 'DELETE',
        body: JSON.stringify({ mode }),
      }),
    onSuccess: async (_, mode) => {
      setPage(0);
      setNotice(
        mode === 'all'
          ? '已清空全部历史日志。'
          : mode === 'scanner_404'
            ? '已清理历史匿名 404 扫描探测日志。'
            : mode === 'errors_only'
              ? '已清理所有错误级别日志。'
              : '已清理 30 天前的历史日志。',
      );
      await queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
    onError: (err) => setNotice(err instanceof Error ? err.message : '清理日志失败'),
  });

  const data = logsQuery.data;
  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(items, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `navimark-audit-logs-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold text-[var(--nm-text)]">审查与系统日志</h1>
          <p className="text-xs text-[var(--nm-text-3)]">
            自动记录后台关键操作审计轨迹、API 异常告警与服务端错误堆栈（已自动过滤匿名 404
            扫描噪音，最多保留最近 5,000 条）
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={logsQuery.isFetching}
            onClick={() => queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] })}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 stroke-[1.5] ${logsQuery.isFetching ? 'animate-spin' : ''}`}
            />
            刷新
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={items.length === 0}
            onClick={handleExportJson}
          >
            <Download className="h-3.5 w-3.5 stroke-[1.5]" />
            导出当前页
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={clearMutation.isPending}
            onClick={() => clearMutation.mutate('scanner_404')}
          >
            清理匿名 404
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={clearMutation.isPending}
            onClick={() => clearMutation.mutate('older_than_30d')}
          >
            清理 30 天前
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={clearMutation.isPending || (data?.summary.total ?? 0) === 0}
            onClick={() => {
              if (window.confirm('确认清空全部审查与错误日志吗？此操作不可撤销。')) {
                clearMutation.mutate('all');
              }
            }}
          >
            <Trash2 className="h-3.5 w-3.5 stroke-[1.5]" />
            清空日志
          </Button>
        </div>
      </div>

      {notice ? (
        <div className="nm-panel flex items-center justify-between gap-2 rounded-xl border-[var(--nm-accent)]/35 px-4 py-2.5 text-xs text-[var(--nm-text-2)]">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="cursor-pointer text-[var(--nm-text-3)] hover:text-[var(--nm-text)]"
          >
            关闭
          </button>
        </div>
      ) : null}

      {/* 24 小时审查统计卡片 */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="nm-panel rounded-xl p-3.5">
          <div className="text-[11px] text-[var(--nm-text-3)]">日志总记录</div>
          <div className="mt-1 text-xl font-semibold text-[var(--nm-text)] font-mono-num">
            {data?.summary.total ?? '—'}
          </div>
        </div>
        <div className="nm-panel rounded-xl p-3.5">
          <div className="text-[11px] text-[var(--nm-text-3)]">近 24 小时事件</div>
          <div className="mt-1 text-xl font-semibold text-[var(--nm-text)] font-mono-num">
            {data?.summary.actions24h ?? '—'}
          </div>
        </div>
        <div className="nm-panel rounded-xl p-3.5">
          <div className="text-[11px] text-[var(--nm-text-3)]">近 24 小时告警 (4xx)</div>
          <div className="mt-1 text-xl font-semibold text-[var(--nm-warning)] font-mono-num">
            {data?.summary.warns24h ?? '—'}
          </div>
        </div>
        <div className="nm-panel rounded-xl p-3.5">
          <div className="text-[11px] text-[var(--nm-text-3)]">近 24 小时错误 (5xx)</div>
          <div className="mt-1 text-xl font-semibold text-[var(--nm-negative)] font-mono-num">
            {data?.summary.errors24h ?? '—'}
          </div>
        </div>
      </div>

      {/* 筛选栏 */}
      <div className="nm-panel grid grid-cols-1 gap-2.5 rounded-xl p-3 sm:grid-cols-3">
        <Input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(0);
          }}
          placeholder="搜索操作摘要、API 路径、用户或错误详情..."
          className="h-8 text-xs"
        />
        <Select
          value={level}
          onChange={(e) => {
            setLevel(e.target.value as 'all' | 'info' | 'warn' | 'error');
            setPage(0);
          }}
          className="h-8 text-xs"
        >
          <option value="all">级别：全部</option>
          <option value="info">操作记录 (INFO)</option>
          <option value="warn">异常告警 (WARN / 4xx)</option>
          <option value="error">系统错误 (ERROR / 5xx)</option>
        </Select>
        <Select
          value={category}
          onChange={(e) => {
            setCategory(e.target.value);
            setPage(0);
          }}
          className="h-8 text-xs"
        >
          <option value="all">模块：全部</option>
          {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </Select>
      </div>

      {/* 日志列表 */}
      <div className="nm-panel overflow-hidden rounded-xl">
        {items.length === 0 ? (
          <div className="px-4 py-12 text-center text-xs text-[var(--nm-text-3)]">
            {logsQuery.isLoading ? '正在加载日志...' : '当前筛选条件下暂无日志记录'}
          </div>
        ) : (
          <div className="divide-y divide-[var(--nm-border)] text-xs">
            {items.map((row) => {
              const isOpen = expandedId === row.id;
              return (
                <div key={row.id} className="transition-colors hover:bg-[var(--nm-hover)]">
                  <button
                    type="button"
                    onClick={() => setExpandedId(isOpen ? null : row.id)}
                    className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-left"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span className="shrink-0 text-[var(--nm-text-3)]">
                        {isOpen ? (
                          <ChevronDown className="h-3.5 w-3.5 stroke-[1.5]" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 stroke-[1.5]" />
                        )}
                      </span>
                      <span
                        className={`shrink-0 ${
                          row.level === 'error'
                            ? 'text-[var(--nm-negative)]'
                            : row.level === 'warn'
                              ? 'text-[var(--nm-warning)]'
                              : 'text-[var(--nm-positive)]'
                        }`}
                      >
                        {row.level === 'error' ? (
                          <AlertCircle className="h-3.5 w-3.5 stroke-[1.5]" />
                        ) : row.level === 'warn' ? (
                          <AlertTriangle className="h-3.5 w-3.5 stroke-[1.5]" />
                        ) : (
                          <Info className="h-3.5 w-3.5 stroke-[1.5]" />
                        )}
                      </span>
                      <Badge active={row.level === 'error'}>
                        {CATEGORY_LABELS[row.category] ?? row.category}
                      </Badge>
                      <span className="truncate font-medium text-[var(--nm-text)]">
                        {row.message}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-2.5 text-[11px] text-[var(--nm-text-3)] font-mono-num">
                      <span>{row.actor}</span>
                      {row.statusCode ? (
                        <span
                          className={
                            row.statusCode >= 500
                              ? 'text-[var(--nm-negative)]'
                              : row.statusCode >= 400
                                ? 'text-[var(--nm-warning)]'
                                : 'text-[var(--nm-text-2)]'
                          }
                        >
                          {row.statusCode}
                        </span>
                      ) : null}
                      {row.durationMs != null ? <span>{row.durationMs}ms</span> : null}
                      <span>{formatTimestamp(row.createdAt)}</span>
                    </div>
                  </button>

                  {isOpen ? (
                    <div className="space-y-2 border-t border-[var(--nm-border)]/70 bg-[var(--nm-raised)]/35 px-10 py-3 text-[11px] text-[var(--nm-text-2)]">
                      <div className="flex flex-wrap gap-x-5 gap-y-1 font-mono-num">
                        <span>Action: {row.action}</span>
                        {row.method && row.path ? (
                          <span>
                            Endpoint: {row.method} {row.path}
                          </span>
                        ) : null}
                        {row.ipAddress ? <span>IP: {row.ipAddress}</span> : null}
                        <span>ID: {row.id}</span>
                      </div>
                      {row.detailJson ? (
                        <pre className="max-h-56 overflow-auto rounded-lg border border-[var(--nm-border)] bg-[var(--nm-bg)] p-2.5 text-[11px] leading-relaxed text-[var(--nm-text-2)] font-mono-num">
                          {(() => {
                            try {
                              return JSON.stringify(JSON.parse(row.detailJson), null, 2);
                            } catch {
                              return row.detailJson;
                            }
                          })()}
                        </pre>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}

        {total > pageSize ? (
          <div className="flex items-center justify-between border-t border-[var(--nm-border)] px-4 py-2.5 text-xs text-[var(--nm-text-3)]">
            <span className="font-mono-num">
              第 {page + 1} / {totalPages} 页（共 {total} 条）
            </span>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={page <= 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
              >
                上一页
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={page + 1 >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                下一页
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
