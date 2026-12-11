import type { ImportFormat, ImportPreviewResult, PrivateBookmarkDTO } from '@navimark/shared';
import { Badge, Button, Switch } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, RotateCcw, Trash2, Upload } from 'lucide-react';
import { useState } from 'react';
import { apiRequest } from '../../../lib/api-client.js';

const FORMAT_LABELS: Record<string, string> = {
  netscape_html: '浏览器 Netscape HTML',
  navimark_json: 'NaviMark JSON 备份',
  raindrop_csv: 'Raindrop.io CSV',
  sunpanel_json: 'Sun-Panel JSON',
  pintree_json: 'Pintree JSON',
  html: 'Netscape HTML',
  json: 'JSON',
  csv: 'CSV',
};

export function TransferTrashPanel() {
  const queryClient = useQueryClient();
  const [content, setContent] = useState('');
  const [format, setFormat] = useState<ImportFormat>('auto');
  const [deduplicate, setDeduplicate] = useState(true);
  const [preview, setPreview] = useState<ImportPreviewResult | null>(null);
  const [importDoneMsg, setImportDoneMsg] = useState<string | null>(null);

  const trashQuery = useQuery({
    queryKey: ['admin-trash'],
    queryFn: () => apiRequest<PrivateBookmarkDTO[]>('/api/v1/workspace/bookmarks?trash=true'),
  });

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-trash'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-bookmarks'] }),
      queryClient.invalidateQueries({ queryKey: ['workspace-bootstrap'] }),
    ]);
  };

  const previewMutation = useMutation({
    mutationFn: (payload: { format: ImportFormat; content: string; deduplicate: boolean }) =>
      apiRequest<ImportPreviewResult>('/api/v1/transfer/import/preview', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (data) => {
      setPreview(data);
      setImportDoneMsg(null);
    },
  });

  const commitMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ createdGroups: number; importedBookmarks: number; skippedDuplicates: number }>(
        '/api/v1/transfer/import/commit',
        {
          method: 'POST',
          body: JSON.stringify({ format, content, deduplicate, defaultVisibility: 'private' }),
        },
      ),
    onSuccess: async (res) => {
      setPreview(null);
      setContent('');
      setImportDoneMsg(
        `导入完成：新建 ${res.createdGroups} 个分组，写入 ${res.importedBookmarks} 条书签（去重跳过 ${res.skippedDuplicates} 条）。`,
      );
      await refresh();
    },
  });

  const restoreMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest('/api/v1/workspace/bookmarks/batch', {
        method: 'POST',
        body: JSON.stringify({ bookmarkIds: [id], action: 'restore' }),
      }),
    onSuccess: refresh,
  });

  const permanentDeleteMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/v1/workspace/bookmarks/${id}?permanent=true`, { method: 'DELETE' }),
    onSuccess: refresh,
  });

  const emptyTrashMutation = useMutation({
    mutationFn: () => apiRequest('/api/v1/workspace/trash/empty', { method: 'DELETE' }),
    onSuccess: refresh,
  });

  const handleFile = async (file: File | null) => {
    if (!file) return;
    const text = await file.text();
    const lower = file.name.toLowerCase();
    const fmt: ImportFormat = lower.endsWith('.csv')
      ? 'csv'
      : lower.endsWith('.json')
        ? 'json'
        : lower.endsWith('.html') || lower.endsWith('.htm')
          ? 'html'
          : 'auto';
    setFormat(fmt);
    setContent(text);
    previewMutation.mutate({ format: fmt, content: text, deduplicate });
  };

  return (
    <div className="space-y-6">
      {/* 导入导出区 */}
      <div className="nm-panel space-y-4 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--nm-text)]">书签导入与无锁定导出</h2>
            <p className="text-xs text-[var(--nm-text-3)]">
              自动识别浏览器 Netscape HTML、NaviMark JSON、Raindrop.io CSV、Sun-Panel JSON 与
              Pintree JSON
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href="/api/v1/transfer/export?format=json"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] px-3 text-xs font-medium text-[var(--nm-text)] hover:border-[var(--nm-border-strong)]"
            >
              <Download className="h-3.5 w-3.5 stroke-[1.5]" />
              导出 JSON
            </a>
            <a
              href="/api/v1/transfer/export?format=html"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] px-3 text-xs font-medium text-[var(--nm-text)] hover:border-[var(--nm-border-strong)]"
            >
              <Download className="h-3.5 w-3.5 stroke-[1.5]" />
              导出 Netscape HTML
            </a>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-[var(--nm-border-strong)] p-4">
          <div className="flex items-center gap-3">
            <Upload className="h-4 w-4 stroke-[1.5] text-[var(--nm-text-3)]" />
            <input
              type="file"
              accept=".html,.htm,.json,.csv"
              onChange={(e) => handleFile(e.target.files?.[0] ?? null)}
              className="cursor-pointer text-xs text-[var(--nm-text-2)] file:mr-3 file:rounded-md file:border-0 file:bg-[var(--nm-raised)] file:px-3 file:py-1 file:text-xs file:text-[var(--nm-text)]"
            />
          </div>
          <div className="flex items-center gap-2 text-xs text-[var(--nm-text-2)]">
            <span>自动 URL 归一化去重</span>
            <Switch checked={deduplicate} onCheckedChange={setDeduplicate} />
          </div>
        </div>

        {preview ? (
          <div className="space-y-3 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)]/40 p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex flex-wrap items-center gap-2 font-medium text-[var(--nm-text)]">
                <span>
                  导入预览：{preview.groupCount} 个分组 · 共 {preview.totalBookmarks} 条（预计新增{' '}
                  {preview.newBookmarkCount}，重复 {preview.duplicateCount}）
                </span>
                <Badge active>
                  {FORMAT_LABELS[preview.detectedFormat ?? preview.format] ?? preview.format}
                </Badge>
              </span>
              <Button
                variant="primary"
                size="sm"
                disabled={commitMutation.isPending}
                onClick={() => commitMutation.mutate()}
              >
                {commitMutation.isPending ? '正在写入...' : '确认执行导入'}
              </Button>
            </div>
            <div className="max-h-40 space-y-1 overflow-y-auto text-[11px] text-[var(--nm-text-2)]">
              {preview.sampleBookmarks.map((s, idx) => (
                <div key={`${s.url}-${idx}`} className="flex items-center justify-between gap-3">
                  <span className="truncate">
                    {s.title}{' '}
                    <span className="text-[var(--nm-text-3)]">({s.groupName ?? '杂物箱'})</span>
                  </span>
                  {s.isDuplicate ? <Badge>重复跳过</Badge> : <Badge active>新增</Badge>}
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {importDoneMsg ? (
          <p className="text-xs text-[var(--nm-positive)]">{importDoneMsg}</p>
        ) : null}
      </div>

      {/* 30 天回收站 */}
      <div className="nm-panel overflow-hidden rounded-xl">
        <div className="flex items-center justify-between border-b border-[var(--nm-border)] px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--nm-text)]">
              30 天回收站 ({trashQuery.data?.length ?? 0})
            </h2>
            <p className="text-xs text-[var(--nm-text-3)]">
              软删除的书签保留 30 天，支持单条还原或彻底清空
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={(trashQuery.data?.length ?? 0) === 0 || emptyTrashMutation.isPending}
            onClick={() => emptyTrashMutation.mutate()}
          >
            <Trash2 className="h-3.5 w-3.5 stroke-[1.5]" />
            清空回收站
          </Button>
        </div>

        {(trashQuery.data ?? []).length === 0 ? (
          <div className="p-8 text-center text-xs text-[var(--nm-text-3)]">回收站为空</div>
        ) : (
          <div className="divide-y divide-[var(--nm-border)]">
            {(trashQuery.data ?? []).map((bm) => (
              <div
                key={bm.id}
                className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-[var(--nm-hover)]"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium text-[var(--nm-text)]">{bm.title}</div>
                  <div className="truncate text-[11px] text-[var(--nm-text-3)] font-mono-num">
                    {bm.urlWan ?? bm.urlLan}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => restoreMutation.mutate(bm.id)}
                  >
                    <RotateCcw className="h-3 w-3 stroke-[1.5]" />
                    还原
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    title="彻底删除"
                    onClick={() => permanentDeleteMutation.mutate(bm.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5 stroke-[1.5]" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
