import {
  type AiEnrichMetadataOutput,
  type BookmarkVisibility,
  type IconType,
  type PrivateBookmarkDTO,
  type PrivateGroupDTO,
  normalizeUrl,
} from '@navimark/shared';
import { Badge, Button, Input, Select, Switch } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  BookmarkPlus,
  Bot,
  CheckCircle2,
  Globe,
  Loader2,
  Pin,
  RefreshCw,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router';
import { apiRequest } from '../../lib/api-client.js';
import { SiteBrandBadge, applyDocumentFavicon } from '../../lib/site-branding.js';

function isLanUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.lan') ||
      host.endsWith('.internal')
    ) {
      return true;
    }
    if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return true;
    if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * 解析手机系统分享传入的参数（兼容微信/知乎/小红书等把 URL 混在 text 字段中的常见格式）
 */
function parseIncomingShareParams(params: URLSearchParams): {
  url: string;
  title: string;
  notes: string;
} {
  const rawUrl = params.get('url')?.trim() ?? '';
  const rawTitle = params.get('title')?.trim() ?? '';
  const rawText = params.get('text')?.trim() ?? '';

  let extractedUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : '';
  let remainingText = rawText;

  if (!extractedUrl) {
    const match = rawText.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/i);
    if (match?.[0]) {
      extractedUrl = match[0].replace(/[),.;!?，。；！？]+$/, '');
      remainingText = rawText.replace(match[0], '').trim();
    } else if (/^https?:\/\//i.test(rawTitle)) {
      extractedUrl = rawTitle;
    }
  }

  const cleanTitle = rawTitle && rawTitle !== extractedUrl ? rawTitle : remainingText.slice(0, 80);
  const cleanNotes =
    remainingText && remainingText !== cleanTitle ? remainingText.slice(0, 600) : '';

  return {
    url: extractedUrl,
    title: cleanTitle,
    notes: cleanNotes,
  };
}

export function ShareTargetPage() {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const incoming = useMemo(() => parseIncomingShareParams(searchParams), [searchParams]);

  const [title, setTitle] = useState(incoming.title);
  const [urlWan, setUrlWan] = useState(() =>
    incoming.url && !isLanUrl(incoming.url) ? incoming.url : '',
  );
  const [urlLan, setUrlLan] = useState(() =>
    incoming.url && isLanUrl(incoming.url) ? incoming.url : '',
  );
  const [showLanInput, setShowLanInput] = useState(() =>
    Boolean(incoming.url && isLanUrl(incoming.url)),
  );
  const [description, setDescription] = useState('');
  const [notes, setNotes] = useState(incoming.notes);
  const [groupId, setGroupId] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [visibility, setVisibility] = useState<BookmarkVisibility>('inherit');
  const [isPinned, setIsPinned] = useState(false);
  const [iconType, setIconType] = useState<IconType>('letter');
  const [iconValue, setIconValue] = useState('');
  const [failedIconSrc, setFailedIconSrc] = useState<string | null>(null);
  const [existingMatch, setExistingMatch] = useState<PrivateBookmarkDTO | null>(null);
  const [aiFeedback, setAiFeedback] = useState<string | null>(null);
  const [savedBookmark, setSavedBookmark] = useState<PrivateBookmarkDTO | null>(null);
  const lastProcessedSearchRef = useRef<string | null>(null);

  const authQuery = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => apiRequest<{ authenticated: boolean }>('/api/v1/auth/me'),
    retry: false,
  });

  const setupQuery = useQuery({
    queryKey: ['setup-status'],
    queryFn: () =>
      apiRequest<{
        initialized: boolean;
        siteName?: string;
        logoUrl?: string | null;
        faviconUrl?: string | null;
      }>('/api/v1/setup/status'),
    staleTime: 60_000,
  });

  const workspaceQuery = useQuery({
    queryKey: ['workspace-bootstrap'],
    queryFn: () =>
      apiRequest<{ groups: PrivateGroupDTO[]; bookmarks: PrivateBookmarkDTO[] }>(
        '/api/v1/workspace/bootstrap',
      ),
    enabled: Boolean(authQuery.data?.authenticated),
  });

  const aiStatusQuery = useQuery({
    queryKey: ['ai-status'],
    queryFn: () =>
      apiRequest<{ configured: boolean; autoClassifyMode?: 'suggest' | 'auto' }>(
        '/api/v1/ai/status',
      ),
    enabled: Boolean(authQuery.data?.authenticated),
    staleTime: 60_000,
  });

  const siteTitle = setupQuery.data?.siteName?.trim() || 'NaviMark';

  useEffect(() => {
    document.title = `快捷收藏 — ${siteTitle}`;
  }, [siteTitle]);

  useEffect(() => {
    applyDocumentFavicon(setupQuery.data?.faviconUrl ?? setupQuery.data?.logoUrl);
  }, [setupQuery.data?.faviconUrl, setupQuery.data?.logoUrl]);

  const groups = workspaceQuery.data?.groups ?? [];
  const orderedGroups = useMemo(() => {
    const sorted = [...groups].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
    );
    const tops = sorted.filter((g) => g.parentId === null);
    const seen = new Set<string>();
    const out: Array<{ id: string; label: string }> = [];
    for (const top of tops) {
      seen.add(top.id);
      out.push({ id: top.id, label: top.name });
      for (const child of sorted.filter((g) => g.parentId === top.id)) {
        seen.add(child.id);
        out.push({ id: child.id, label: `└ ${child.name}` });
      }
    }
    for (const orphan of sorted) {
      if (!seen.has(orphan.id)) out.push({ id: orphan.id, label: orphan.name });
    }
    return out;
  }, [groups]);

  const matchGroupBySuggestion = (suggested?: string | null) => {
    const cleaned = suggested
      ?.trim()
      .replace(/^[└├│─\s/>»·]+/, '')
      .trim();
    if (!cleaned) return undefined;
    const lower = cleaned.toLowerCase();
    return (
      groups.find((g) => g.name.trim().toLowerCase() === lower) ??
      groups.find((g) => {
        const gl = g.name.trim().toLowerCase();
        return gl.includes(lower) || lower.includes(gl);
      })
    );
  };

  const aiEnrichMutation = useMutation({
    mutationFn: (override?: { url?: string; title?: string; description?: string | null }) =>
      apiRequest<AiEnrichMetadataOutput>('/api/v1/ai/enrich-metadata', {
        method: 'POST',
        body: JSON.stringify({
          url: override?.url ?? (urlWan.trim() || urlLan.trim()),
          title: override?.title ?? (title.trim() || urlWan.trim() || urlLan.trim()),
          description:
            override?.description !== undefined ? override.description : description.trim() || null,
        }),
      }),
    onSuccess: (res) => {
      if (res.cleanedTitle) setTitle(res.cleanedTitle);
      if (res.description) setDescription(res.description);
      if (res.suggestedIconify && iconType === 'letter') {
        setIconType('iconify');
        setIconValue(res.suggestedIconify);
      }
      if (res.suggestedTags.length > 0) setTagsText(res.suggestedTags.join(', '));
      const matched = matchGroupBySuggestion(res.suggestedGroup);
      if (matched) setGroupId(matched.id);
      setAiFeedback(
        matched
          ? `已完成标题清洗并自动归类到「${matched.name}」`
          : '已完成 AI 标题清洗与元数据补全',
      );
    },
  });

  const fetchMetaMutation = useMutation({
    mutationFn: (targetUrl: string) =>
      apiRequest<{
        title: string;
        description: string | null;
        iconType: 'fetched' | 'letter';
        iconValue: string | null;
      }>('/api/v1/ops/metadata/fetch', {
        method: 'POST',
        body: JSON.stringify({ url: targetUrl }),
      }),
    onSuccess: (meta, targetUrl) => {
      const nextTitle = !title.trim() && meta.title ? meta.title : title;
      const nextDesc = !description.trim() && meta.description ? meta.description : description;
      if (!title.trim() && meta.title) setTitle(meta.title);
      if (!description.trim() && meta.description) setDescription(meta.description);
      if (meta.iconValue) {
        setIconType(meta.iconType);
        setIconValue(meta.iconValue);
        setFailedIconSrc(null);
      }
      if (
        !existingMatch &&
        aiStatusQuery.data?.configured &&
        aiStatusQuery.data.autoClassifyMode === 'auto' &&
        !aiEnrichMutation.isPending
      ) {
        aiEnrichMutation.mutate({
          url: targetUrl,
          title: nextTitle || targetUrl,
          description: nextDesc || null,
        });
      }
    },
  });

  // 每次系统分享参数变更时重置表单、检查是否重复并自动抓取站点元数据
  useEffect(() => {
    if (
      !authQuery.data?.authenticated ||
      !workspaceQuery.data ||
      !aiStatusQuery.isFetched ||
      lastProcessedSearchRef.current === location.search
    ) {
      return;
    }
    lastProcessedSearchRef.current = location.search;

    const primary = incoming.url;
    const isLan = Boolean(primary && isLanUrl(primary));
    setSavedBookmark(null);
    setAiFeedback(null);
    setExistingMatch(null);
    setTitle(incoming.title);
    setUrlWan(primary && !isLan ? primary : '');
    setUrlLan(primary && isLan ? primary : '');
    setShowLanInput(isLan);
    setDescription('');
    setNotes(incoming.notes);
    setGroupId('');
    setTagsText('');
    setVisibility('inherit');
    setIsPinned(false);
    setIconType('letter');
    setIconValue('');
    setFailedIconSrc(null);

    if (!primary || !/^https?:\/\//i.test(primary)) return;

    const canonical = normalizeUrl(primary);
    const dup = workspaceQuery.data.bookmarks.find(
      (b) =>
        b.normalizedUrl === canonical ||
        (b.urlWan && normalizeUrl(b.urlWan) === canonical) ||
        (b.urlLan && normalizeUrl(b.urlLan) === canonical),
    );
    if (dup) {
      setExistingMatch(dup);
      setTitle(dup.title);
      setUrlWan(dup.urlWan ?? '');
      setUrlLan(dup.urlLan ?? '');
      setShowLanInput(Boolean(dup.urlLan));
      setDescription(dup.description ?? dup.aiSummary ?? '');
      setNotes(incoming.notes || dup.notes || '');
      setGroupId(dup.groupId ?? '');
      setVisibility(dup.visibility);
      setIsPinned(dup.isPinned);
      setIconType(dup.iconType);
      setIconValue(dup.iconValue ?? '');
      setTagsText(dup.tags.map((t) => t.name).join(', '));
      return;
    }

    fetchMetaMutation.mutate(primary);
  }, [
    authQuery.data?.authenticated,
    workspaceQuery.data,
    aiStatusQuery.isFetched,
    location.search,
    incoming.url,
    incoming.title,
    incoming.notes,
    fetchMetaMutation.mutate,
  ]);

  const saveMutation = useMutation({
    mutationFn: () => {
      const tagNames = tagsText
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const payload = {
        title: title.trim() || urlWan.trim() || urlLan.trim(),
        urlWan: urlWan.trim() || null,
        urlLan: urlLan.trim() || null,
        description: description.trim() || null,
        notes: notes.trim() || null,
        groupId: groupId || null,
        visibility,
        isPinned,
        iconType,
        iconValue: iconValue.trim() || title.trim().slice(0, 1).toUpperCase() || null,
        tagNames,
      };
      if (existingMatch) {
        return apiRequest<PrivateBookmarkDTO>(`/api/v1/workspace/bookmarks/${existingMatch.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      }
      return apiRequest<PrivateBookmarkDTO>('/api/v1/workspace/bookmarks', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: async (bm) => {
      setSavedBookmark(bm);
      setExistingMatch(bm);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workspace-bootstrap'] }),
        queryClient.invalidateQueries({ queryKey: ['public-bootstrap'] }),
      ]);
    },
  });

  if (authQuery.isPending) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6 text-xs text-[var(--nm-text-3)]">
        正在验证登录状态...
      </div>
    );
  }

  if (authQuery.isError || !authQuery.data?.authenticated) {
    const redirect = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/login?redirect=${redirect}`} replace />;
  }

  const primaryUrl = urlWan.trim() || urlLan.trim();

  return (
    <div className="mx-auto flex min-h-screen max-w-lg flex-col justify-center p-4 sm:p-6">
      <div className="nm-panel space-y-4 rounded-2xl p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <SiteBrandBadge logoUrl={setupQuery.data?.logoUrl} siteName={siteTitle} />
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold text-[var(--nm-text)]">
                {siteTitle} · 系统分享一键收藏
              </h1>
              <p className="text-[11px] text-[var(--nm-text-3)]">PWA Web Share Target</p>
            </div>
          </div>
          <Badge active>PWA</Badge>
        </div>

        {savedBookmark ? (
          <div className="space-y-4 py-4 text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 stroke-[1.5] text-[var(--nm-positive)]" />
            <div className="space-y-1">
              <div className="text-sm font-semibold text-[var(--nm-text)]">已成功收入书签库</div>
              <p className="truncate text-xs text-[var(--nm-text-3)]">{savedBookmark.title}</p>
            </div>
            <div className="flex items-center justify-center gap-2">
              <Link to="/">
                <Button variant="primary" size="sm">
                  <ArrowLeft className="h-3.5 w-3.5 stroke-[1.5]" />
                  返回导航主页
                </Button>
              </Link>
              <Button variant="secondary" size="sm" onClick={() => setSavedBookmark(null)}>
                继续修改
              </Button>
            </div>
          </div>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              saveMutation.mutate();
            }}
          >
            {existingMatch ? (
              <div className="rounded-lg border border-[var(--nm-accent)] bg-[var(--nm-accent-soft)] px-3 py-2 text-xs text-[var(--nm-accent-ink)]">
                该链接已在你的书签库中，保存将直接更新现有条目避免重复。
              </div>
            ) : null}

            {aiFeedback ? (
              <div className="rounded-lg border border-[var(--nm-accent)]/40 bg-[var(--nm-accent-soft)] px-3 py-2 text-xs text-[var(--nm-accent-ink)]">
                {aiFeedback}
              </div>
            ) : null}

            <div className="flex items-center gap-2.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--nm-border)] bg-[var(--nm-raised)] text-sm font-medium text-[var(--nm-text-2)]">
                {(iconType === 'fetched' || iconType === 'upload') &&
                iconValue &&
                failedIconSrc !== iconValue ? (
                  <img
                    src={iconValue}
                    alt=""
                    onError={() => setFailedIconSrc(iconValue)}
                    className="h-6 w-6 rounded object-cover"
                  />
                ) : title ? (
                  <span className="font-mono-num">{title.slice(0, 1).toUpperCase()}</span>
                ) : (
                  <Globe className="h-4 w-4 stroke-[1.5]" />
                )}
              </span>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="网页标题"
                required
                className="text-base sm:text-sm"
              />
              <Button
                type="button"
                variant="secondary"
                size="icon"
                disabled={!primaryUrl || fetchMetaMutation.isPending}
                onClick={() => primaryUrl && fetchMetaMutation.mutate(primaryUrl)}
                aria-label="抓取标题与图标"
              >
                <RefreshCw
                  className={`h-4 w-4 stroke-[1.5] ${fetchMetaMutation.isPending ? 'animate-spin' : ''}`}
                />
              </Button>
            </div>

            <div>
              <label htmlFor="st-wan" className="mb-1 block text-xs text-[var(--nm-text-3)]">
                外网地址（WAN URL）
              </label>
              <Input
                id="st-wan"
                value={urlWan}
                onChange={(e) => setUrlWan(e.target.value)}
                placeholder="https://example.com"
                className="font-mono-num text-base sm:text-xs"
              />
            </div>

            {showLanInput ? (
              <div>
                <label htmlFor="st-lan" className="mb-1 block text-xs text-[var(--nm-text-3)]">
                  内网地址（LAN URL）
                </label>
                <Input
                  id="st-lan"
                  value={urlLan}
                  onChange={(e) => setUrlLan(e.target.value)}
                  placeholder="http://192.168.1.10:8080"
                  className="font-mono-num text-base sm:text-xs"
                />
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="st-group" className="mb-1 block text-xs text-[var(--nm-text-3)]">
                  所属分组
                </label>
                <Select
                  id="st-group"
                  value={groupId}
                  onChange={(e) => setGroupId(e.target.value)}
                  className="text-base sm:text-xs"
                >
                  <option value="">杂物箱（未分类）</option>
                  {orderedGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label htmlFor="st-vis" className="mb-1 block text-xs text-[var(--nm-text-3)]">
                  可见性策略
                </label>
                <Select
                  id="st-vis"
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value as BookmarkVisibility)}
                  className="text-base sm:text-xs"
                >
                  <option value="inherit">跟随所属分组</option>
                  <option value="public">公开展示</option>
                  <option value="private">强制私密</option>
                </Select>
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label htmlFor="st-desc" className="text-xs text-[var(--nm-text-3)]">
                  简介描述
                </label>
                {aiStatusQuery.data?.configured ? (
                  <button
                    type="button"
                    disabled={!primaryUrl || aiEnrichMutation.isPending}
                    onClick={() => aiEnrichMutation.mutate(undefined)}
                    className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-[var(--nm-accent-ink)] hover:underline disabled:opacity-40"
                  >
                    {aiEnrichMutation.isPending ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Bot className="h-3 w-3 stroke-[1.5]" />
                    )}
                    {aiEnrichMutation.isPending ? 'AI 清洗补全中...' : 'AI 清洗标题与补全'}
                  </button>
                ) : null}
              </div>
              <Input
                id="st-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="简短说明用途"
                className="text-base sm:text-xs"
              />
            </div>

            <Input
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="标签（逗号分隔，如 AI, 教程）"
              className="text-base sm:text-xs"
            />

            <Input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="私人备注（可选）"
              className="text-base sm:text-xs"
            />

            <div className="flex items-center justify-between rounded-lg border border-[var(--nm-border)] px-3 py-2 text-xs text-[var(--nm-text-2)]">
              <span className="inline-flex items-center gap-1.5">
                <Pin className="h-3.5 w-3.5 stroke-[1.5] text-[var(--nm-accent)]" />
                <span>置顶至启动台</span>
              </span>
              <Switch checked={isPinned} onCheckedChange={setIsPinned} />
            </div>

            {saveMutation.isError ? (
              <p className="text-xs text-[var(--nm-negative)]">
                {saveMutation.error instanceof Error ? saveMutation.error.message : '保存失败'}
              </p>
            ) : null}

            <div className="flex items-center justify-between pt-1">
              <Link to="/" className="text-xs text-[var(--nm-text-3)] hover:text-[var(--nm-text)]">
                返回首页
              </Link>
              <Button
                type="submit"
                variant="primary"
                disabled={saveMutation.isPending || !primaryUrl}
              >
                <BookmarkPlus className="h-4 w-4 stroke-[1.5]" />
                {saveMutation.isPending ? '保存中...' : existingMatch ? '更新书签' : '立即收藏'}
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
