import { Icon } from '@iconify/react';
import {
  type AiEnrichMetadataOutput,
  type AiHomelabIdentifyOutput,
  type BookmarkVisibility,
  type HealthCheckType,
  type IconType,
  type PrivateBookmarkDTO,
  type PrivateGroupDTO,
  normalizeUrl,
} from '@navimark/shared';
import { Badge, Button, Drawer, DrawerContent, Input, Select, Switch } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Globe, Loader2, RefreshCw, Server, Upload, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiRequestError, apiRequest } from '../../lib/api-client.js';

const PRESET_ICONIFY_ICONS = [
  'lucide:globe',
  'lucide:terminal',
  'lucide:server',
  'lucide:database',
  'lucide:code-2',
  'lucide:film',
  'lucide:shield',
  'lucide:cpu',
  'lucide:book-open',
  'lucide:cloud',
];

export interface BookmarkDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingBookmark: PrivateBookmarkDTO | null;
  defaultGroupId?: string | null;
  groups: PrivateGroupDTO[];
  existingTags: Array<{ id: string; name: string }>;
}

export function BookmarkDrawer({
  open,
  onOpenChange,
  editingBookmark,
  defaultGroupId = null,
  groups,
  existingTags,
}: BookmarkDrawerProps) {
  const queryClient = useQueryClient();

  const [urlWan, setUrlWan] = useState('');
  const [urlLan, setUrlLan] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [notes, setNotes] = useState('');
  const [groupId, setGroupId] = useState<string>('');
  const [iconType, setIconType] = useState<IconType>('letter');
  const [iconValue, setIconValue] = useState('');
  const [failedIconSrc, setFailedIconSrc] = useState<string | null>(null);
  const [visibility, setVisibility] = useState<BookmarkVisibility>('inherit');
  const [isPinned, setIsPinned] = useState(false);
  const [sortOrder, setSortOrder] = useState('0');
  const [tagNames, setTagNames] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const [healthCheckEnabled, setHealthCheckEnabled] = useState(false);
  const [healthCheckType, setHealthCheckType] = useState<HealthCheckType>('http');
  const [healthIgnoreSsl, setHealthIgnoreSsl] = useState(false);
  const [localEditingBookmark, setLocalEditingBookmark] = useState<PrivateBookmarkDTO | null>(null);
  const [duplicateConflict, setDuplicateConflict] = useState<{
    message: string;
    existing: PrivateBookmarkDTO | null;
  } | null>(null);
  const [uploadingIcon, setUploadingIcon] = useState(false);
  const [uploadIconError, setUploadIconError] = useState<string | null>(null);
  const [autoAiDoneNotice, setAutoAiDoneNotice] = useState<string | null>(null);
  const drawerSessionRef = useRef(0);

  const activeEditingBookmark = localEditingBookmark ?? editingBookmark;

  const findExistingDuplicate = (rawUrl: string): PrivateBookmarkDTO | null => {
    const canonical = normalizeUrl(rawUrl.trim());
    if (!canonical) return null;
    const wsCached = queryClient.getQueryData<{ bookmarks?: PrivateBookmarkDTO[] }>([
      'workspace-bootstrap',
    ]);
    const adminCached = queryClient.getQueryData<PrivateBookmarkDTO[]>(['admin-bookmarks']);
    const list = wsCached?.bookmarks ?? adminCached ?? [];
    return (
      list.find(
        (b) =>
          b.normalizedUrl === canonical ||
          (b.urlWan && normalizeUrl(b.urlWan) === canonical) ||
          (b.urlLan && normalizeUrl(b.urlLan) === canonical),
      ) ?? null
    );
  };

  useEffect(() => {
    drawerSessionRef.current += 1;
    if (!open) {
      setLocalEditingBookmark(null);
      return;
    }
    setDuplicateConflict(null);
    setUploadIconError(null);
    setAutoAiDoneNotice(null);
    const target = localEditingBookmark ?? editingBookmark;
    if (target) {
      setUrlWan(target.urlWan ?? '');
      setUrlLan(target.urlLan ?? '');
      setTitle(target.title);
      setDescription(target.description ?? '');
      setNotes(target.notes ?? '');
      setGroupId(target.groupId ?? '');
      setIconType(target.iconType);
      setIconValue(target.iconValue ?? '');
      setVisibility(target.visibility);
      setIsPinned(target.isPinned);
      setSortOrder(String(target.sortOrder));
      setTagNames(target.tags.map((t) => t.name));
      setHealthCheckEnabled(target.healthCheckEnabled);
      setHealthCheckType(target.healthCheckType);
      setHealthIgnoreSsl(target.healthIgnoreSsl);
    } else {
      setUrlWan('');
      setUrlLan('');
      setTitle('');
      setDescription('');
      setNotes('');
      setGroupId(defaultGroupId ?? '');
      setIconType('letter');
      setIconValue('');
      setVisibility('inherit');
      setIsPinned(false);
      setSortOrder('0');
      setTagNames([]);
      setHealthCheckEnabled(false);
      setHealthCheckType('http');
      setHealthIgnoreSsl(false);
    }
    setTagDraft('');
  }, [open, editingBookmark, localEditingBookmark, defaultGroupId]);

  const orderedGroups = useMemo(() => {
    const sorted = [...groups].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
    );
    const tops = sorted.filter((g) => g.parentId === null);
    const consumed = new Set<string>();
    const result: Array<{ id: string; label: string }> = [];
    for (const top of tops) {
      consumed.add(top.id);
      result.push({ id: top.id, label: top.name });
      for (const child of sorted.filter((g) => g.parentId === top.id)) {
        consumed.add(child.id);
        result.push({ id: child.id, label: `└ ${child.name}` });
      }
    }
    for (const g of sorted) {
      if (!consumed.has(g.id)) {
        result.push({ id: g.id, label: g.name });
      }
    }
    return result;
  }, [groups]);

  const matchGroupBySuggestion = (suggestedName?: string | null): PrivateGroupDTO | undefined => {
    const raw = suggestedName?.trim();
    if (!raw) return undefined;
    const norm = (s: string) => s.trim().replace(/\s+/g, '').toLowerCase();
    const targetNorm = norm(raw);
    const exact = groups.find((g) => norm(g.name) === targetNorm);
    if (exact) return exact;
    const segments = raw
      .split(/[/>｜|·\-—]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (let i = segments.length - 1; i >= 0; i -= 1) {
      const segNorm = norm(segments[i] ?? '');
      if (!segNorm) continue;
      const bySeg = groups.find((g) => norm(g.name) === segNorm);
      if (bySeg) return bySeg;
    }
    return groups.find((g) => {
      const gn = norm(g.name);
      return gn.includes(targetNorm) || targetNorm.includes(gn);
    });
  };

  const aiStatusQuery = useQuery({
    queryKey: ['ai-status'],
    queryFn: () =>
      apiRequest<{ configured: boolean; autoClassifyMode?: 'suggest' | 'auto' }>(
        '/api/v1/ai/status',
      ),
    enabled: open,
    staleTime: 60_000,
  });

  const aiClassifyMutation = useMutation({
    mutationFn: async (override?: {
      url?: string;
      title?: string;
      description?: string | null;
      sessionId?: number;
    }) => {
      const sessionId = override?.sessionId ?? drawerSessionRef.current;
      const res = await apiRequest<AiEnrichMetadataOutput>('/api/v1/ai/enrich-metadata', {
        method: 'POST',
        body: JSON.stringify({
          url: override?.url ?? (urlWan.trim() || urlLan.trim()),
          title: override?.title ?? (title.trim() || 'Untitled'),
          description:
            override?.description !== undefined ? override.description : description.trim() || null,
        }),
      });
      return { res, sessionId };
    },
    onSuccess: ({ res, sessionId }) => {
      if (sessionId !== drawerSessionRef.current) return;
      if (res.cleanedTitle) setTitle(res.cleanedTitle);
      if (res.description) setDescription(res.description);
      if (res.suggestedIconify && iconType === 'letter') {
        setIconType('iconify');
        setIconValue(res.suggestedIconify);
      }
      if (res.suggestedTags.length > 0) {
        setTagNames((prev) => [...new Set([...prev, ...res.suggestedTags])]);
      }
      const matchedGrp = matchGroupBySuggestion(res.suggestedGroup);
      if (matchedGrp) setGroupId(matchedGrp.id);
      setAutoAiDoneNotice(
        matchedGrp
          ? `AI 已清洗标题并自动归类到「${matchedGrp.name}」`
          : 'AI 已完成标题清洗、摘要与标签补全',
      );
    },
  });

  const fetchMetaMutation = useMutation({
    mutationFn: async (targetUrl: string) => {
      const sessionId = drawerSessionRef.current;
      const meta = await apiRequest<{
        title: string;
        description: string | null;
        iconType: 'fetched' | 'letter';
        iconValue: string | null;
      }>('/api/v1/ops/metadata/fetch', {
        method: 'POST',
        body: JSON.stringify({ url: targetUrl }),
      });
      return { meta, sessionId };
    },
    onSuccess: ({ meta, sessionId }, targetUrl) => {
      if (sessionId !== drawerSessionRef.current) return;
      const nextTitle = !title.trim() && meta.title ? meta.title : title;
      const nextDesc = !description.trim() && meta.description ? meta.description : description;
      if (!title.trim() && meta.title) setTitle(meta.title);
      if (!description.trim() && meta.description) setDescription(meta.description);
      if (meta.iconValue) {
        setIconType(meta.iconType);
        setIconValue(meta.iconValue);
      }
      // 遵循 AI 设置中的「自动归档模式 (auto)」：新增抓取完元数据后自动触发 AI 清洗与分类
      if (
        !activeEditingBookmark &&
        aiStatusQuery.data?.configured &&
        aiStatusQuery.data.autoClassifyMode === 'auto' &&
        !aiClassifyMutation.isPending
      ) {
        aiClassifyMutation.mutate({
          url: targetUrl,
          title: nextTitle || targetUrl,
          description: nextDesc || null,
          sessionId,
        });
      }
    },
  });

  const homelabIdentifyMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ matchedBy: 'fingerprint' | 'ai'; data: AiHomelabIdentifyOutput }>(
        '/api/v1/ai/homelab/identify',
        {
          method: 'POST',
          body: JSON.stringify({
            url: urlLan.trim() || urlWan.trim(),
            title: title.trim() || undefined,
          }),
        },
      ),
    onSuccess: ({ data }) => {
      if (data.chineseTitle) setTitle(data.chineseTitle);
      if (data.description) setDescription(data.description);
      if (data.suggestedIconify) {
        setIconType('iconify');
        setIconValue(data.suggestedIconify);
      }
      if (data.suggestedTags.length > 0) {
        setTagNames((prev) => [...new Set([...prev, ...data.suggestedTags])]);
      }
      const matchedGrp = groups.find(
        (g) => g.name.toLowerCase() === data.suggestedGroup.toLowerCase(),
      );
      if (matchedGrp) setGroupId(matchedGrp.id);
      setHealthCheckEnabled(true);
      if (data.recommendedHealthPath && !notes.trim()) {
        setNotes(`推荐探测路径：${data.recommendedHealthPath}`);
      }
    },
  });

  const saveMutation = useMutation({
    mutationFn: async (force: boolean) => {
      const trimmedIcon = iconValue.trim();
      const effectiveIconType = iconType !== 'letter' && !trimmedIcon ? 'letter' : iconType;
      const effectiveIconValue =
        effectiveIconType === 'letter'
          ? trimmedIcon || title.trim().slice(0, 1).toUpperCase() || null
          : trimmedIcon;

      const payload = {
        groupId: groupId || null,
        title: title.trim(),
        urlWan: urlWan.trim() || null,
        urlLan: urlLan.trim() || null,
        description: description.trim() || null,
        notes: notes.trim() || null,
        iconType: effectiveIconType,
        iconValue: effectiveIconValue,
        visibility,
        isPinned,
        sortOrder: Math.max(0, Math.floor(Number(sortOrder) || 0)),
        tagNames,
        healthCheckEnabled,
        healthCheckType,
        healthIgnoreSsl,
      };

      if (activeEditingBookmark) {
        return apiRequest<PrivateBookmarkDTO>(
          `/api/v1/workspace/bookmarks/${activeEditingBookmark.id}`,
          {
            method: 'PATCH',
            body: JSON.stringify(payload),
          },
        );
      }
      const query = force ? '?force=true' : '';
      return apiRequest<PrivateBookmarkDTO>(`/api/v1/workspace/bookmarks${query}`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workspace-bootstrap'] }),
        queryClient.invalidateQueries({ queryKey: ['public-bootstrap'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-bookmarks'] }),
      ]);
      onOpenChange(false);
    },
    onError: (err) => {
      if (err instanceof ApiRequestError && err.code === 'DUPLICATE_BOOKMARK') {
        const existing = findExistingDuplicate(urlWan.trim() || urlLan.trim());
        setDuplicateConflict({ message: err.message, existing });
      }
    },
  });

  const mergeTagsToExistingMutation = useMutation({
    mutationFn: async (existing: PrivateBookmarkDTO) => {
      const mergedTags = [...new Set([...existing.tags.map((t) => t.name), ...tagNames])];
      return apiRequest<PrivateBookmarkDTO>(`/api/v1/workspace/bookmarks/${existing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          tagNames: mergedTags,
          ...(description.trim() && !existing.description
            ? { description: description.trim() }
            : {}),
        }),
      });
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workspace-bootstrap'] }),
        queryClient.invalidateQueries({ queryKey: ['public-bootstrap'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-bookmarks'] }),
      ]);
      onOpenChange(false);
    },
  });

  const handleUploadBookmarkIcon = async (file: File | null) => {
    if (!file) return;
    setUploadIconError(null);
    setUploadingIcon(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/v1/ops/upload/asset?kind=favicons', {
        method: 'POST',
        credentials: 'include',
        body: fd,
      });
      const json = (await res.json().catch(() => ({}))) as {
        data?: { url: string };
        error?: { message?: string };
      };
      if (!res.ok || !json.data?.url) {
        throw new Error(json.error?.message ?? `上传失败 (HTTP ${res.status})`);
      }
      setIconType('upload');
      setIconValue(json.data.url);
      setFailedIconSrc(null);
    } catch (err) {
      setUploadIconError(err instanceof Error ? err.message : '图标上传失败');
    } finally {
      setUploadingIcon(false);
    }
  };

  const addTag = (raw: string) => {
    const clean = raw.trim().replace(/^#/, '');
    if (clean && !tagNames.includes(clean)) {
      setTagNames([...tagNames, clean]);
    }
    setTagDraft('');
  };

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent
        title={activeEditingBookmark ? '编辑书签' : '新增书签'}
        description="支持公网/内网双链路、自动元数据抓取与独立可见性控制"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate(false);
          }}
        >
          {/* 外网 URL + 自动抓元数据 */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="bm-url-wan" className="text-xs text-[var(--nm-text-2)]">
                外网地址（WAN URL）
              </label>
              <button
                type="button"
                disabled={!urlWan.startsWith('http') || fetchMetaMutation.isPending}
                onClick={() => fetchMetaMutation.mutate(urlWan)}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-[var(--nm-accent-ink)] hover:underline disabled:opacity-40"
              >
                {fetchMetaMutation.isPending ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3 stroke-[1.5]" />
                )}
                自动获取标题与图标
              </button>
            </div>
            <Input
              id="bm-url-wan"
              value={urlWan}
              onChange={(e) => setUrlWan(e.target.value)}
              onBlur={() => {
                const cleanWan = urlWan.trim();
                if (!activeEditingBookmark && cleanWan.startsWith('http')) {
                  const dup = findExistingDuplicate(cleanWan);
                  if (dup) {
                    const grpName = groups.find((g) => g.id === dup.groupId)?.name ?? '杂物箱';
                    setDuplicateConflict({
                      message: `该网址已收藏于「${grpName}」中的「${dup.title}」`,
                      existing: dup,
                    });
                    return;
                  }
                  setDuplicateConflict(null);
                  if (!title.trim()) {
                    fetchMetaMutation.mutate(cleanWan);
                  }
                }
              }}
              placeholder="https://example.com"
              className="font-mono-num"
            />
          </div>

          {duplicateConflict ? (
            <div className="space-y-2 rounded-lg border border-[var(--nm-accent)] bg-[var(--nm-accent-soft)] p-3 text-xs">
              <p className="font-medium text-[var(--nm-accent-ink)]">{duplicateConflict.message}</p>
              <div className="flex flex-wrap items-center gap-2">
                {duplicateConflict.existing ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        setLocalEditingBookmark(duplicateConflict.existing);
                        setDuplicateConflict(null);
                      }}
                    >
                      查看/编辑现有
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={mergeTagsToExistingMutation.isPending}
                      onClick={() =>
                        duplicateConflict.existing &&
                        mergeTagsToExistingMutation.mutate(duplicateConflict.existing)
                      }
                    >
                      {mergeTagsToExistingMutation.isPending ? '合并中...' : '合并新标签到现有'}
                    </Button>
                  </>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="accent"
                  onClick={() => saveMutation.mutate(true)}
                >
                  忽略重复并强制新增
                </Button>
              </div>
            </div>
          ) : null}

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="bm-url-lan" className="text-xs text-[var(--nm-text-2)]">
                内网地址（LAN URL，可选，公开态物理脱敏）
              </label>
              <button
                type="button"
                disabled={(!urlLan.trim() && !urlWan.trim()) || homelabIdentifyMutation.isPending}
                onClick={() => homelabIdentifyMutation.mutate()}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-[var(--nm-accent-ink)] hover:underline disabled:opacity-40"
              >
                {homelabIdentifyMutation.isPending ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Server className="h-3 w-3 stroke-[1.5]" />
                )}
                识别 Homelab 服务
              </button>
            </div>
            <Input
              id="bm-url-lan"
              value={urlLan}
              onChange={(e) => setUrlLan(e.target.value)}
              placeholder="http://192.168.1.10:8080"
              className="font-mono-num"
            />
          </div>

          <div>
            <label htmlFor="bm-title" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
              书签标题
            </label>
            <Input
              id="bm-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="站点或服务名称"
              required
            />
          </div>

          <div>
            <label htmlFor="bm-group" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
              所属分组
            </label>
            <Select id="bm-group" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
              <option value="">杂物箱 / 未分类</option>
              {orderedGroups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.label}
                </option>
              ))}
            </Select>
          </div>

          {/* 图标选择器 */}
          <div className="space-y-2 rounded-xl border border-[var(--nm-border)] bg-[var(--nm-raised)]/40 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs text-[var(--nm-text-2)]">站点图标</span>
              <div className="flex gap-1">
                {(['letter', 'iconify', 'fetched', 'upload'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setIconType(t)}
                    className={`cursor-pointer rounded px-2 py-0.5 text-[11px] ${
                      iconType === t
                        ? 'bg-[var(--nm-accent-soft)] text-[var(--nm-accent-ink)]'
                        : 'text-[var(--nm-text-3)] hover:text-[var(--nm-text)]'
                    }`}
                  >
                    {t === 'letter'
                      ? '首字徽章'
                      : t === 'iconify'
                        ? 'Iconify'
                        : t === 'upload'
                          ? '已上传'
                          : '已抓取'}
                  </button>
                ))}
              </div>
            </div>

            {iconType === 'iconify' ? (
              <div className="space-y-2">
                <Input
                  value={iconValue}
                  onChange={(e) => setIconValue(e.target.value)}
                  placeholder="lucide:server 或 simple-icons:github"
                  className="font-mono-num text-xs"
                />
                <div className="flex flex-wrap gap-1.5">
                  {PRESET_ICONIFY_ICONS.map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => setIconValue(name)}
                      className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border ${
                        iconValue === name
                          ? 'border-[var(--nm-accent)] bg-[var(--nm-accent-soft)] text-[var(--nm-accent-ink)]'
                          : 'border-[var(--nm-border)] bg-[var(--nm-surface)] text-[var(--nm-text-2)]'
                      }`}
                    >
                      <Icon icon={name} className="h-3.5 w-3.5" />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--nm-border)] bg-[var(--nm-surface)] text-xs font-mono-num">
                    {(iconType === 'fetched' || iconType === 'upload') &&
                    iconValue &&
                    failedIconSrc !== iconValue ? (
                      <img
                        src={iconValue}
                        alt=""
                        onError={() => setFailedIconSrc(iconValue)}
                        className="h-4 w-4 object-contain"
                      />
                    ) : (
                      (iconType === 'letter' ? iconValue : title)
                        .trim()
                        .slice(0, 1)
                        .toUpperCase() ||
                      title.trim().slice(0, 1).toUpperCase() || (
                        <Globe className="h-4 w-4 stroke-[1.5]" />
                      )
                    )}
                  </span>
                  <Input
                    value={iconValue}
                    onChange={(e) => setIconValue(e.target.value)}
                    placeholder={
                      iconType === 'fetched' || iconType === 'upload'
                        ? '/assets/favicons/...'
                        : '首字或缩写'
                    }
                  />
                  <label className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-surface)] px-2.5 text-xs text-[var(--nm-text)] hover:border-[var(--nm-border-strong)]">
                    {uploadingIcon ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5 stroke-[1.5]" />
                    )}
                    <span>上传</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml,image/x-icon,.ico"
                      className="hidden"
                      onChange={(e) => {
                        void handleUploadBookmarkIcon(e.target.files?.[0] ?? null);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
                {uploadIconError ? (
                  <p className="text-[11px] text-[var(--nm-negative)]">{uploadIconError}</p>
                ) : null}
              </div>
            )}
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="bm-desc" className="text-xs text-[var(--nm-text-2)]">
                简介描述
              </label>
              {aiStatusQuery.data?.configured ? (
                <button
                  type="button"
                  disabled={
                    (!urlWan.startsWith('http') && !urlLan.startsWith('http')) ||
                    aiClassifyMutation.isPending
                  }
                  onClick={() => aiClassifyMutation.mutate(undefined)}
                  className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-[var(--nm-accent-ink)] hover:underline disabled:opacity-40"
                >
                  <Bot className="h-3 w-3 stroke-[1.5]" />
                  {aiClassifyMutation.isPending ? 'AI 清洗补全中...' : 'AI 清洗标题与补全'}
                </button>
              ) : null}
            </div>
            <Input
              id="bm-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="简短说明用途（公开页可见）"
            />
            {autoAiDoneNotice ? (
              <p className="mt-1 text-[11px] text-[var(--nm-accent-ink)]">{autoAiDoneNotice}</p>
            ) : null}
          </div>

          <div>
            <label htmlFor="bm-notes" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
              私人备注（仅管理员可见，绝不出现在公开 API）
            </label>
            <Input
              id="bm-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="端口、账号提示或维护备忘"
            />
          </div>

          {/* 标签编辑 */}
          <div>
            <label htmlFor="bm-tag-input" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
              标签（回车新增或点击常用标签）
            </label>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {tagNames.map((t) => (
                <Badge key={t} active className="gap-1">
                  #{t}
                  <button
                    type="button"
                    onClick={() => setTagNames(tagNames.filter((x) => x !== t))}
                    className="cursor-pointer opacity-75 hover:opacity-100"
                    aria-label={`移除标签 ${t}`}
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </Badge>
              ))}
            </div>
            <Input
              id="bm-tag-input"
              value={tagDraft}
              onChange={(e) => setTagDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ',') {
                  e.preventDefault();
                  addTag(tagDraft);
                }
              }}
              placeholder="输入标签名后按 Enter"
            />
            {existingTags.length > 0 ? (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {existingTags
                  .filter((t) => !tagNames.includes(t.name))
                  .slice(0, 8)
                  .map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => addTag(t.name)}
                      className="cursor-pointer rounded border border-[var(--nm-border)] px-1.5 py-0.5 text-[11px] text-[var(--nm-text-3)] hover:text-[var(--nm-text)]"
                    >
                      + {t.name}
                    </button>
                  ))}
              </div>
            ) : null}
          </div>

          {/* 可见性、置顶与 Homelab 拨测 */}
          <div className="space-y-3 rounded-xl border border-[var(--nm-border)] p-3.5">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="bm-visibility" className="text-xs text-[var(--nm-text-2)]">
                可见性策略
              </label>
              <Select
                id="bm-visibility"
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as BookmarkVisibility)}
                className="h-8 w-36 text-xs"
              >
                <option value="inherit">跟随所属分组</option>
                <option value="public">公开展示</option>
                <option value="private">强制私密</option>
              </Select>
            </div>

            <div className="flex items-center justify-between gap-3">
              <label htmlFor="bm-sort-order" className="text-xs text-[var(--nm-text-2)]">
                排序权重（数字越小越靠前）
              </label>
              <Input
                id="bm-sort-order"
                type="number"
                min={0}
                step={1}
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value)}
                className="h-8 w-28 text-right text-xs font-mono-num"
              />
            </div>

            <div className="flex items-center justify-between">
              <span className="text-xs text-[var(--nm-text-2)]">固定至首屏置顶启动台</span>
              <Switch checked={isPinned} onCheckedChange={setIsPinned} />
            </div>

            <div className="flex items-center justify-between">
              <span className="text-xs text-[var(--nm-text-2)]">开启 Homelab 健康拨测</span>
              <Switch checked={healthCheckEnabled} onCheckedChange={setHealthCheckEnabled} />
            </div>

            {healthCheckEnabled ? (
              <div className="space-y-2.5 border-t border-[var(--nm-border)] pt-2.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="bm-hc-type" className="text-xs text-[var(--nm-text-3)]">
                    探测协议
                  </label>
                  <Select
                    id="bm-hc-type"
                    value={healthCheckType}
                    onChange={(e) => setHealthCheckType(e.target.value as HealthCheckType)}
                    className="h-7 w-28 text-xs"
                  >
                    <option value="http">HTTP HEAD</option>
                    <option value="tcp">TCP 端口</option>
                  </Select>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-[var(--nm-text-3)]">忽略内网自签名 SSL 证书</span>
                  <Switch checked={healthIgnoreSsl} onCheckedChange={setHealthIgnoreSsl} />
                </div>
              </div>
            ) : null}
          </div>

          {saveMutation.error && !duplicateConflict ? (
            <p className="text-xs text-[var(--nm-negative)]">{saveMutation.error.message}</p>
          ) : null}

          <div className="flex justify-end gap-2 border-t border-[var(--nm-border)] pt-4">
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button type="submit" variant="primary" disabled={saveMutation.isPending}>
              {saveMutation.isPending
                ? '正在保存...'
                : activeEditingBookmark
                  ? '保存修改'
                  : '确认添加'}
            </Button>
          </div>
        </form>
      </DrawerContent>
    </Drawer>
  );
}
