import {
  type PrivateBookmarkDTO,
  type PrivateGroupDTO,
  type PublicSiteConfigDTO,
  type ThemeMode,
  type ViewMode,
  extractDisplayHost,
  resolveBookmarkTargetUrl,
} from '@navimark/shared';
import { Badge, Button, Keycap } from '@navimark/ui';
import {
  ArrowUpRight,
  Bookmark,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  Folder,
  FolderOpen,
  Globe,
  Grid3x3,
  Inbox,
  Layers,
  LayoutGrid,
  List,
  Loader2,
  Lock,
  Palette,
  Pin,
  RefreshCw,
  Rows3,
  Search,
  Send,
  Settings,
  SlidersHorizontal,
  Tag,
  X,
} from 'lucide-react';
import {
  StrictMode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createRoot } from 'react-dom/client';
import '../../assets/extension.css';
import {
  DEFAULT_EXT_SETTINGS,
  type ExtensionConnectionSettings,
  readCachedAiConfigured,
  readCachedBookmarks,
  readCachedGroups,
  readCachedSiteConfig,
  readExtActiveRoute,
  readExtSettings,
  writeExtActiveRoute,
  writeExtSettings,
} from '../../lib/storage.js';
import {
  EXT_THEME_PALETTES,
  type ExtCanvasTheme,
  applyDocumentTheme,
  resolveCanvasTheme,
} from '../../lib/theme.js';

interface RagResponse {
  answer: string;
  citations: Array<{ bookmark: PrivateBookmarkDTO; reason: string }>;
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(query).matches : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mql = window.matchMedia(query);
    const onChange = (event: MediaQueryListEvent) => setMatches(event.matches);
    setMatches(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

function resolveAssetUrl(serverUrl: string, iconValue: string): string {
  if (/^https?:\/\//i.test(iconValue)) return iconValue;
  const base = serverUrl.replace(/\/+$/, '');
  return `${base}${iconValue.startsWith('/') ? '' : '/'}${iconValue}`;
}

function ExtIconSocket({
  item,
  serverUrl,
  size = 'md',
}: {
  item: PrivateBookmarkDTO;
  serverUrl: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const boxClass =
    size === 'lg'
      ? 'h-12 w-12 rounded-[13px]'
      : size === 'sm'
        ? 'h-8 w-8 rounded-[9px]'
        : 'h-10 w-10 rounded-[11px]';
  const imgMaskClass =
    size === 'lg'
      ? 'h-9 w-9 rounded-[9px]'
      : size === 'sm'
        ? 'h-6 w-6 rounded-[6px]'
        : 'h-7 w-7 rounded-[7px]';
  const glyphClass = size === 'lg' ? 'h-6 w-6' : size === 'sm' ? 'h-4 w-4' : 'h-5 w-5';
  const letterClass = size === 'lg' ? 'text-base' : size === 'sm' ? 'text-xs' : 'text-sm';

  const resolvedSrc =
    (item.iconType === 'fetched' || item.iconType === 'upload') && item.iconValue
      ? resolveAssetUrl(serverUrl, item.iconValue)
      : null;
  const hasImage = Boolean(resolvedSrc && failedSrc !== resolvedSrc);

  return (
    <span
      className={`flex shrink-0 items-center justify-center border border-[var(--nm-border)] bg-[var(--nm-raised)] font-medium text-[var(--nm-text-2)] ${boxClass}`}
    >
      {hasImage && resolvedSrc ? (
        <span
          className={`nm-icon-mask flex items-center justify-center bg-[var(--nm-surface)] ${imgMaskClass}`}
        >
          <img
            src={resolvedSrc}
            alt=""
            loading="lazy"
            onError={() => setFailedSrc(resolvedSrc)}
            className="h-full w-full object-cover"
          />
        </span>
      ) : item.title ? (
        <span className={`font-mono-num ${letterClass}`}>
          {item.title.slice(0, 1).toUpperCase()}
        </span>
      ) : (
        <Globe className={`${glyphClass} stroke-[1.5]`} />
      )}
    </span>
  );
}

function ExtBookmarkCard({
  item,
  viewMode,
  layout = 'default',
  activeRoute,
  serverUrl,
}: {
  item: PrivateBookmarkDTO;
  viewMode: ViewMode;
  layout?: 'default' | 'pinned-tile';
  activeRoute: 'lan' | 'wan';
  serverUrl: string;
}) {
  const [placement, setPlacement] = useState<{
    vertical: 'bottom' | 'top';
    align: 'start' | 'end';
  }>({ vertical: 'bottom', align: 'start' });
  const primaryHref = resolveBookmarkTargetUrl(item, activeRoute, false);
  const displayHost = extractDisplayHost(primaryHref);
  const summaryText = item.aiSummary || item.description;
  const hasDualRoute = Boolean(item.urlLan && item.urlWan);

  const onEnter = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const vertical: 'bottom' | 'top' = rect.bottom + 185 > window.innerHeight ? 'top' : 'bottom';
    const align: 'start' | 'end' = rect.left + 288 > window.innerWidth ? 'end' : 'start';
    setPlacement((prev) =>
      prev.vertical === vertical && prev.align === align ? prev : { vertical, align },
    );
  };

  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.shiftKey && hasDualRoute) {
      e.preventDefault();
      const altUrl = resolveBookmarkTargetUrl(item, activeRoute, true);
      window.open(altUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const posVertical = placement.vertical === 'top' ? 'bottom-full mb-2' : 'top-full mt-2';
  const posAlign = placement.align === 'end' ? 'right-0' : 'left-0';

  const popover = (
    <div
      role="tooltip"
      data-vertical={placement.vertical}
      className={`nm-card-popover nm-panel absolute z-50 w-72 max-w-[calc(100vw-2rem)] rounded-xl p-3 text-left shadow-[var(--nm-shadow-float)] ${posVertical} ${posAlign}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="text-xs font-semibold leading-snug text-[var(--nm-text)]">{item.title}</div>
        {item.isPinned ? (
          <span className="shrink-0 rounded bg-[var(--nm-accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--nm-accent-ink)]">
            置顶
          </span>
        ) : null}
      </div>
      {summaryText ? (
        <p className="mt-1.5 line-clamp-4 text-[11.5px] leading-relaxed text-[var(--nm-text-2)]">
          {summaryText}
        </p>
      ) : null}
      <div className="mt-2 space-y-1 border-t border-[var(--nm-border)] pt-2 text-[11px] font-mono-num">
        <div className="flex items-start gap-1.5 text-[var(--nm-text-3)]">
          <span className="mt-0.5 shrink-0 rounded bg-[var(--nm-raised)] px-1 py-0.5 text-[9.5px] font-medium leading-none uppercase text-[var(--nm-text-2)]">
            {hasDualRoute ? (activeRoute === 'lan' ? 'LAN' : 'WAN') : 'URL'}
          </span>
          <span className="break-all leading-snug">{primaryHref}</span>
        </div>
      </div>
      {(item.tags ?? []).length > 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-[var(--nm-border)] pt-2">
          {(item.tags ?? []).map((t) => (
            <Badge key={t.id}>#{t.name}</Badge>
          ))}
        </div>
      ) : null}
    </div>
  );

  if (layout === 'pinned-tile') {
    return (
      <div onMouseEnter={onEnter} className="group relative hover:z-30 focus-within:z-30">
        <a
          href={primaryHref}
          onClick={handleClick}
          className="nm-ws-card flex flex-col items-center justify-center gap-2 rounded-xl px-2.5 py-3 text-center"
        >
          <ExtIconSocket item={item} serverUrl={serverUrl} size="lg" />
          <span className="w-full truncate text-xs font-medium leading-tight text-[var(--nm-text)]">
            {item.title}
          </span>
        </a>
        {popover}
      </div>
    );
  }

  if (viewMode === 'compact') {
    return (
      <div onMouseEnter={onEnter} className="group relative hover:z-30 focus-within:z-30">
        <a
          href={primaryHref}
          onClick={handleClick}
          className="nm-ws-card flex h-[56px] items-center gap-2.5 rounded-xl px-2.5"
        >
          <ExtIconSocket item={item} serverUrl={serverUrl} size="md" />
          <span className="truncate text-[13px] font-medium text-[var(--nm-text)]">
            {item.title}
          </span>
        </a>
        {popover}
      </div>
    );
  }

  if (viewMode === 'list') {
    return (
      <div onMouseEnter={onEnter} className="group relative hover:z-30 focus-within:z-30">
        <a
          href={primaryHref}
          onClick={handleClick}
          className="nm-ws-card flex h-[48px] items-center justify-between gap-4 rounded-xl px-3.5"
        >
          <div className="flex min-w-0 items-center gap-3">
            <ExtIconSocket item={item} serverUrl={serverUrl} size="sm" />
            <span className="truncate text-[13px] font-medium text-[var(--nm-text)]">
              {item.title}
            </span>
            {summaryText ? (
              <span className="hidden truncate text-xs text-[var(--nm-text-2)] md:inline">
                {summaryText}
              </span>
            ) : null}
          </div>
          <span className="shrink-0 text-xs text-[var(--nm-text-3)] font-mono-num">
            {displayHost}
          </span>
        </a>
        {popover}
      </div>
    );
  }

  return (
    <div onMouseEnter={onEnter} className="group relative hover:z-30 focus-within:z-30">
      <a
        href={primaryHref}
        onClick={handleClick}
        className="nm-ws-card flex h-[62px] items-center justify-between gap-2.5 rounded-xl px-3"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <ExtIconSocket item={item} serverUrl={serverUrl} size="md" />
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-[13.5px] font-medium leading-snug text-[var(--nm-text)]">
              {item.title}
            </h3>
            <p
              className={
                summaryText
                  ? 'mt-0.5 truncate text-[11.5px] leading-tight text-[var(--nm-text-2)]'
                  : 'mt-0.5 truncate text-[11px] leading-tight text-[var(--nm-text-3)] font-mono-num'
              }
            >
              {summaryText || displayHost}
            </p>
          </div>
        </div>
        <ArrowUpRight className="h-3.5 w-3.5 shrink-0 stroke-[1.5] text-[var(--nm-text-3)] opacity-0 transition-opacity duration-150 group-hover:opacity-100" />
      </a>
      {popover}
    </div>
  );
}

function NewTabApp() {
  const [bookmarks, setBookmarks] = useState<PrivateBookmarkDTO[]>([]);
  const [groups, setGroups] = useState<PrivateGroupDTO[]>([]);
  const [siteConfig, setSiteConfig] = useState<PublicSiteConfigDTO | null>(null);
  const [aiConfigured, setAiConfigured] = useState(false);
  const [settings, setSettings] = useState<ExtensionConnectionSettings>(DEFAULT_EXT_SETTINGS);
  const [activeRoute, setActiveRouteState] = useState<'lan' | 'wan'>('wan');
  const [probeLatencyMs, setProbeLatencyMs] = useState<number | null>(null);

  const [selectedGroupId, setSelectedGroupId] = useState<string | 'all' | 'pinned' | 'inbox'>(
    'all',
  );
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [showTagBar, setShowTagBar] = useState(true);
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null);
  const [groupByCategory, setGroupByCategory] = useState(true);
  const [perCategoryLimit, setPerCategoryLimit] = useState(8);
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({});
  const [viewMode, setViewMode] = useState<ViewMode>('card');
  const [query, setQuery] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [sidebarTagsExpanded, setSidebarTagsExpanded] = useState(false);
  const [tagBarExpanded, setTagBarExpanded] = useState(false);
  const [tagBarHasOverflow, setTagBarHasOverflow] = useState(false);
  const tagBarListRef = useRef<HTMLDivElement | null>(null);
  const isMobileViewport = useMediaQuery('(max-width: 767px)');

  // 主题下拉面板状态
  const [themeOpen, setThemeOpen] = useState(false);
  const themeMenuRef = useRef<HTMLDivElement | null>(null);

  // AI RAG 问答状态
  const [ragMode, setRagMode] = useState(false);
  const [ragLoading, setRagLoading] = useState(false);
  const [ragAnswer, setRagAnswer] = useState<RagResponse | null>(null);
  const [ragError, setRagError] = useState<string | null>(null);

  const loadFromStorage = useCallback(async () => {
    const [extSettings, cachedBms, cachedGrps, cachedSite, cachedAi, route] = await Promise.all([
      readExtSettings(),
      readCachedBookmarks(),
      readCachedGroups(),
      readCachedSiteConfig(),
      readCachedAiConfigured(),
      readExtActiveRoute(),
    ]);
    setSettings(extSettings);
    setBookmarks([...cachedBms].sort((a, b) => a.sortOrder - b.sortOrder));
    setGroups([...cachedGrps].sort((a, b) => a.sortOrder - b.sortOrder));
    setSiteConfig(cachedSite);
    setAiConfigured(cachedAi);
    setActiveRouteState(route);
    if (cachedSite?.defaultViewMode) {
      setViewMode(cachedSite.defaultViewMode);
    }
    const resolvedTheme = resolveCanvasTheme(extSettings.themePreference, cachedSite?.defaultTheme);
    applyDocumentTheme(resolvedTheme);
  }, []);

  const triggerBackgroundRefresh = useCallback(async () => {
    setSyncing(true);
    try {
      await browser.runtime.sendMessage({ type: 'PULL_LATEST_SNAPSHOT', forceFull: true });
      await loadFromStorage();
    } finally {
      setSyncing(false);
    }
  }, [loadFromStorage]);

  useEffect(() => {
    loadFromStorage().then(() => {
      // 打开新标签页后后台静默刷新最新分组/主题/书签，并自动探测内外网路由
      browser.runtime
        .sendMessage({ type: 'PULL_LATEST_SNAPSHOT' })
        .then(() => loadFromStorage())
        .then(() => browser.runtime.sendMessage({ type: 'LAN_PROBE' }))
        .then(async (probe) => {
          const res = probe as { route?: 'lan' | 'wan'; latencyMs?: number | null } | undefined;
          if (res?.route) {
            setActiveRouteState(res.route);
            setProbeLatencyMs(res.latencyMs ?? null);
            await writeExtActiveRoute(res.route);
          }
        })
        .catch(() => {});
    });
  }, [loadFromStorage]);

  useEffect(() => {
    if (!themeOpen) return;
    const onDown = (e: MouseEvent) => {
      if (themeMenuRef.current && !themeMenuRef.current.contains(e.target as Node)) {
        setThemeOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [themeOpen]);

  const activeTheme: ExtCanvasTheme = resolveCanvasTheme(
    settings.themePreference,
    siteConfig?.defaultTheme,
  );

  const selectTheme = async (pref: ThemeMode | 'follow_site') => {
    const next = { ...settings, themePreference: pref };
    setSettings(next);
    applyDocumentTheme(resolveCanvasTheme(pref, siteConfig?.defaultTheme));
    setThemeOpen(false);
    await writeExtSettings(next);
  };

  const toggleRoute = async () => {
    const next = activeRoute === 'lan' ? 'wan' : 'lan';
    setActiveRouteState(next);
    setProbeLatencyMs(null);
    await writeExtActiveRoute(next);
  };

  const handleRagAsk = async () => {
    const q = query.trim();
    if (q.length < 2 || !settings.apiToken || ragLoading) return;
    setRagLoading(true);
    setRagError(null);
    try {
      const base = settings.serverUrl.replace(/\/+$/, '');
      const res = await fetch(`${base}/api/v1/ai/rag-ask`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${settings.apiToken}`,
        },
        body: JSON.stringify({ question: q, limit: 12 }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        data?: RagResponse;
        error?: { message?: string };
      };
      if (!res.ok || !json.data) {
        throw new Error(json.error?.message ?? `HTTP ${res.status}`);
      }
      setRagAnswer(json.data);
    } catch (e) {
      setRagError(e instanceof Error ? e.message : '问答请求失败');
    } finally {
      setRagLoading(false);
    }
  };

  const topLevelGroups = useMemo(() => groups.filter((g) => g.parentId === null), [groups]);

  const childrenByParent = useMemo(() => {
    const map = new Map<string, PrivateGroupDTO[]>();
    for (const g of groups) {
      if (g.parentId) {
        const list = map.get(g.parentId) ?? [];
        list.push(g);
        map.set(g.parentId, list);
      }
    }
    return map;
  }, [groups]);

  const groupNameMap = useMemo(() => new Map(groups.map((g) => [g.id, g.name])), [groups]);

  const allTags = useMemo(() => {
    const map = new Map<string, { id: string; name: string; count: number }>();
    for (const bm of bookmarks) {
      for (const t of bm.tags ?? []) {
        const prev = map.get(t.name);
        if (prev) prev.count += 1;
        else map.set(t.name, { id: t.id, name: t.name, count: 1 });
      }
    }
    return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [bookmarks]);

  const pinnedBookmarks = useMemo(() => bookmarks.filter((b) => b.isPinned), [bookmarks]);
  const inboxCount = useMemo(() => bookmarks.filter((b) => b.groupId === null).length, [bookmarks]);

  const groupScopedBookmarks = useMemo(() => {
    const selectedChildIds =
      selectedGroupId !== 'all' && selectedGroupId !== 'pinned' && selectedGroupId !== 'inbox'
        ? new Set((childrenByParent.get(selectedGroupId) ?? []).map((c) => c.id))
        : null;

    return bookmarks.filter((bm) => {
      if (selectedGroupId === 'pinned' && !bm.isPinned) return false;
      if (selectedGroupId === 'inbox' && bm.groupId !== null) return false;
      if (
        selectedGroupId !== 'all' &&
        selectedGroupId !== 'pinned' &&
        selectedGroupId !== 'inbox' &&
        bm.groupId !== selectedGroupId &&
        !(bm.groupId && selectedChildIds?.has(bm.groupId))
      ) {
        return false;
      }
      return true;
    });
  }, [bookmarks, selectedGroupId, childrenByParent]);

  const scopedTags = useMemo(() => {
    if (selectedGroupId === 'all') return allTags;
    const map = new Map<string, { id: string; name: string; count: number }>();
    for (const bm of groupScopedBookmarks) {
      for (const t of bm.tags ?? []) {
        const prev = map.get(t.name);
        if (prev) prev.count += 1;
        else map.set(t.name, { id: t.id, name: t.name, count: 1 });
      }
    }
    return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [selectedGroupId, allTags, groupScopedBookmarks]);

  useEffect(() => {
    if (selectedTag && !scopedTags.some((t) => t.name === selectedTag)) {
      setSelectedTag(null);
    }
  }, [selectedTag, scopedTags]);

  useEffect(() => {
    void selectedGroupId;
    setTagBarExpanded(false);
  }, [selectedGroupId]);

  useLayoutEffect(() => {
    void scopedTags.length;
    void tagBarExpanded;
    const el = tagBarListRef.current;
    if (!el || !showTagBar) {
      setTagBarHasOverflow(false);
      return;
    }
    const measure = () => {
      setTagBarHasOverflow(el.scrollHeight > 58);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [scopedTags.length, showTagBar, tagBarExpanded]);

  const activeGroupHierarchy = useMemo(() => {
    if (selectedGroupId === 'all' || selectedGroupId === 'pinned' || selectedGroupId === 'inbox') {
      return null;
    }
    const current = groups.find((g) => g.id === selectedGroupId);
    if (!current) return null;
    const parent = current.parentId
      ? (groups.find((g) => g.id === current.parentId) ?? null)
      : current;
    if (!parent) return null;
    const subs = childrenByParent.get(parent.id) ?? [];
    if (subs.length === 0) return null;
    return { parent, subs };
  }, [selectedGroupId, groups, childrenByParent]);

  const useMobileTileLayout = isMobileViewport && viewMode !== 'list';
  const SIDEBAR_TAG_LIMIT = 10;
  const displayedSidebarTags =
    !sidebarTagsExpanded && allTags.length > SIDEBAR_TAG_LIMIT
      ? allTags.slice(0, SIDEBAR_TAG_LIMIT)
      : allTags;
  const hiddenSidebarTagCount = Math.max(0, allTags.length - displayedSidebarTags.length);

  const filteredBookmarks = useMemo(() => {
    const q = ragMode ? '' : query.trim().toLowerCase();

    return groupScopedBookmarks.filter((bm) => {
      if (selectedTag && !(bm.tags ?? []).some((t) => t.name === selectedTag)) {
        return false;
      }
      if (q) {
        const hay = [
          bm.title,
          bm.description ?? '',
          bm.aiSummary ?? '',
          bm.urlWan ?? '',
          bm.urlLan ?? '',
          ...(bm.tags ?? []).map((t) => t.name),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [groupScopedBookmarks, selectedTag, query, ragMode]);

  const categorizedSections = useMemo(() => {
    const byGroup = new Map<string, PrivateBookmarkDTO[]>();
    const inboxItems: PrivateBookmarkDTO[] = [];

    for (const bm of filteredBookmarks) {
      if (!bm.groupId) {
        inboxItems.push(bm);
        continue;
      }
      const list = byGroup.get(bm.groupId) ?? [];
      list.push(bm);
      byGroup.set(bm.groupId, list);
    }

    const sections: Array<{
      id: string;
      groupId: string | null;
      title: string;
      parentTitle?: string;
      isPrivate: boolean;
      items: PrivateBookmarkDTO[];
    }> = [];
    const consumed = new Set<string>();

    for (const top of topLevelGroups) {
      const topItems = byGroup.get(top.id) ?? [];
      consumed.add(top.id);
      if (topItems.length > 0) {
        sections.push({
          id: top.id,
          groupId: top.id,
          title: top.name,
          isPrivate: top.visibility === 'private',
          items: topItems,
        });
      }
      for (const child of childrenByParent.get(top.id) ?? []) {
        const childItems = byGroup.get(child.id) ?? [];
        consumed.add(child.id);
        if (childItems.length > 0) {
          sections.push({
            id: child.id,
            groupId: child.id,
            title: child.name,
            parentTitle: top.name,
            isPrivate: child.visibility === 'private',
            items: childItems,
          });
        }
      }
    }

    for (const [gid, items] of byGroup.entries()) {
      if (!consumed.has(gid) && items.length > 0) inboxItems.push(...items);
    }
    if (inboxItems.length > 0) {
      sections.push({
        id: '__inbox__',
        groupId: null,
        title: '杂物箱 · 未分类',
        isPrivate: false,
        items: inboxItems,
      });
    }
    return sections;
  }, [filteredBookmarks, topLevelGroups, childrenByParent]);

  if (!settings.enableNewTabOverride) {
    return (
      <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="text-xs text-[var(--nm-text-2)]">已在扩展设置中关闭新标签页导航接管。</p>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={() => browser.runtime.openOptionsPage()}>
            打开扩展设置
          </Button>
          <a
            href={settings.serverUrl}
            className="inline-flex h-7 items-center rounded-md bg-[var(--nm-cta-bg)] px-3 text-xs font-medium text-[var(--nm-cta-text)]"
          >
            前往 NaviMark 导航站
          </a>
        </div>
      </div>
    );
  }

  const siteTitle = siteConfig?.siteName ?? 'NaviMark';

  return (
    <div className="flex min-h-screen">
      {/* 左侧三段式固定导航栏：同步主站分组目录与主题配色 */}
      <aside className="nm-sidebar sticky top-0 hidden h-screen w-64 shrink-0 p-4 lg:flex lg:flex-col">
        <div className="shrink-0 space-y-4 pb-3">
          <div className="flex items-center justify-between px-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--nm-cta-bg)] text-xs font-semibold text-[var(--nm-cta-text)] font-mono-num">
                N
              </span>
              <span className="truncate text-[15px] font-semibold tracking-tight text-[var(--nm-text)]">
                {siteTitle}
              </span>
            </div>
            <Badge active>EXT</Badge>
          </div>

          <nav
            className="space-y-1 border-b border-[var(--nm-border)] pb-3"
            aria-label="主导航视图"
          >
            {(
              [
                [
                  'all',
                  '全部书签',
                  bookmarks.length,
                  <Bookmark key="b" className="h-4 w-4 stroke-[1.5]" />,
                ],
                [
                  'pinned',
                  '置顶常用',
                  pinnedBookmarks.length,
                  <Pin key="p" className="h-4 w-4 stroke-[1.5]" />,
                ],
                ['inbox', '杂物箱', inboxCount, <Inbox key="i" className="h-4 w-4 stroke-[1.5]" />],
              ] as const
            ).map(([id, label, count, icon]) => {
              const active = selectedGroupId === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setExpandedGroupId(null);
                    setSelectedGroupId(id);
                  }}
                  className={`flex h-8 w-full cursor-pointer items-center justify-between rounded-lg px-2.5 text-[13px] transition-colors duration-[180ms] ${
                    active
                      ? 'border border-[var(--nm-accent)]/35 bg-[var(--nm-accent-soft)] font-medium text-[var(--nm-text)]'
                      : 'text-[var(--nm-text-2)] hover:bg-[var(--nm-raised)]/60 hover:text-[var(--nm-text)]'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className={active ? 'text-[var(--nm-accent-ink)]' : 'text-[var(--nm-text-3)]'}
                    >
                      {icon}
                    </span>
                    <span className="truncate">{label}</span>
                  </span>
                  <span
                    className={`inline-flex h-5 min-w-[22px] shrink-0 items-center justify-center rounded-md border px-1.5 text-[11px] leading-none font-mono-num ${
                      active
                        ? 'border-[var(--nm-accent)]/35 bg-[var(--nm-surface)]/80 text-[var(--nm-accent-ink)]'
                        : 'border-[var(--nm-border)] bg-[var(--nm-surface)]/60 text-[var(--nm-text-3)]'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto pr-1">
          <div>
            <div className="mb-2 px-2 text-xs font-medium text-[var(--nm-text-3)]">分组目录</div>
            <div className="space-y-1">
              {topLevelGroups.map((grp) => {
                const children = childrenByParent.get(grp.id) ?? [];
                const hasChildren = children.length > 0;
                const isOpen = expandedGroupId === grp.id;
                const childIds = new Set(children.map((c) => c.id));
                const count = bookmarks.filter(
                  (b) => b.groupId === grp.id || (b.groupId !== null && childIds.has(b.groupId)),
                ).length;
                const active =
                  selectedGroupId === grp.id ||
                  (!isOpen &&
                    selectedGroupId !== 'all' &&
                    selectedGroupId !== 'pinned' &&
                    selectedGroupId !== 'inbox' &&
                    childIds.has(selectedGroupId));

                return (
                  <div key={grp.id}>
                    <div className="flex items-center">
                      {hasChildren ? (
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          aria-label={`展开或收起 ${grp.name}`}
                          onClick={() =>
                            setExpandedGroupId((prev) => (prev === grp.id ? null : grp.id))
                          }
                          className="mr-0.5 cursor-pointer rounded p-1 text-[var(--nm-text-3)] hover:text-[var(--nm-text)]"
                        >
                          <ChevronRight
                            className={`nm-chevron h-3 w-3 stroke-[1.5] ${isOpen ? 'is-open' : ''}`}
                          />
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => {
                          if (hasChildren) {
                            if (selectedGroupId === grp.id && expandedGroupId === grp.id) {
                              setExpandedGroupId(null);
                            } else {
                              setExpandedGroupId(grp.id);
                            }
                          } else {
                            setExpandedGroupId(null);
                          }
                          setSelectedGroupId(grp.id);
                        }}
                        className={`flex h-8 min-w-0 flex-1 cursor-pointer items-center justify-between rounded-lg px-2.5 text-[13px] transition-colors duration-[180ms] ${
                          active
                            ? 'border border-[var(--nm-accent)]/35 bg-[var(--nm-accent-soft)] font-medium text-[var(--nm-text)]'
                            : 'text-[var(--nm-text-2)] hover:bg-[var(--nm-raised)]/60 hover:text-[var(--nm-text)]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className={
                              active ? 'text-[var(--nm-accent-ink)]' : 'text-[var(--nm-text-3)]'
                            }
                          >
                            {grp.visibility === 'private' ? (
                              <Lock className="h-4 w-4 stroke-[1.5]" />
                            ) : (
                              <Folder className="h-4 w-4 stroke-[1.5]" />
                            )}
                          </span>
                          <span className="truncate">{grp.name}</span>
                        </span>
                        <span
                          className={`inline-flex h-5 min-w-[22px] shrink-0 items-center justify-center rounded-md border px-1.5 text-[11px] leading-none font-mono-num ${
                            active
                              ? 'border-[var(--nm-accent)]/35 bg-[var(--nm-surface)]/80 text-[var(--nm-accent-ink)]'
                              : 'border-[var(--nm-border)] bg-[var(--nm-surface)]/60 text-[var(--nm-text-3)]'
                          }`}
                        >
                          {count}
                        </span>
                      </button>
                    </div>

                    {hasChildren ? (
                      <div className={`nm-subgroup-wrap ${isOpen ? 'is-open' : ''}`}>
                        <div className="nm-subgroup-inner">
                          <div className="space-y-0.5 pt-1 pl-6">
                            {children.map((child) => {
                              const cCount = bookmarks.filter((b) => b.groupId === child.id).length;
                              const cActive = selectedGroupId === child.id;
                              return (
                                <button
                                  key={child.id}
                                  type="button"
                                  onClick={() => {
                                    setExpandedGroupId(grp.id);
                                    setSelectedGroupId(child.id);
                                  }}
                                  className={`flex h-8 w-full cursor-pointer items-center justify-between rounded-lg px-2.5 text-[13px] transition-colors duration-[180ms] ${
                                    cActive
                                      ? 'border border-[var(--nm-accent)]/35 bg-[var(--nm-accent-soft)] font-medium text-[var(--nm-text)]'
                                      : 'text-[var(--nm-text-2)] hover:bg-[var(--nm-raised)]/60 hover:text-[var(--nm-text)]'
                                  }`}
                                >
                                  <span className="flex min-w-0 items-center gap-2">
                                    <Folder className="h-3.5 w-3.5 stroke-[1.5] text-[var(--nm-text-3)]" />
                                    <span className="truncate">{child.name}</span>
                                  </span>
                                  <span
                                    className={`inline-flex h-5 min-w-[22px] shrink-0 items-center justify-center rounded-md border px-1.5 text-[11px] leading-none font-mono-num ${
                                      cActive
                                        ? 'border-[var(--nm-accent)]/35 bg-[var(--nm-surface)]/80 text-[var(--nm-accent-ink)]'
                                        : 'border-[var(--nm-border)] bg-[var(--nm-surface)]/60 text-[var(--nm-text-3)]'
                                    }`}
                                  >
                                    {cCount}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <div className="mb-2 px-2 text-xs font-medium text-[var(--nm-text-3)]">
              标签索引 {allTags.length > 0 ? `(${allTags.length})` : ''}
            </div>
            {allTags.length > 0 ? (
              <>
                <div className="flex flex-wrap gap-1.5 px-2">
                  {displayedSidebarTags.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        const nextTag = selectedTag === t.name ? null : t.name;
                        if (
                          nextTag &&
                          selectedGroupId !== 'all' &&
                          !groupScopedBookmarks.some((bm) =>
                            (bm.tags ?? []).some((bt) => bt.name === nextTag),
                          )
                        ) {
                          setExpandedGroupId(null);
                          setSelectedGroupId('all');
                        }
                        setSelectedTag(nextTag);
                      }}
                      className="cursor-pointer"
                    >
                      <Badge active={selectedTag === t.name}>
                        #{t.name}
                        <span className="ml-1 opacity-65 font-mono-num">{t.count}</span>
                      </Badge>
                    </button>
                  ))}
                </div>
                {allTags.length > SIDEBAR_TAG_LIMIT ? (
                  <button
                    type="button"
                    onClick={() => setSidebarTagsExpanded((v) => !v)}
                    className="mt-2 inline-flex cursor-pointer items-center gap-1 px-2 text-[11px] font-medium text-[var(--nm-accent-ink)] transition-opacity hover:opacity-80"
                  >
                    <span>
                      {sidebarTagsExpanded
                        ? '收起标签'
                        : `展开其余 ${hiddenSidebarTagCount} 个标签`}
                    </span>
                    {sidebarTagsExpanded ? (
                      <ChevronUp className="h-3 w-3 stroke-[1.5]" />
                    ) : (
                      <ChevronDown className="h-3 w-3 stroke-[1.5]" />
                    )}
                  </button>
                ) : null}
              </>
            ) : (
              <p className="px-2 text-[11px] text-[var(--nm-text-3)]">暂无标签</p>
            )}
          </div>
        </div>

        {/* 底部纯图标栏（与主站首页及后台侧栏统一，悬停向上提示文字） */}
        <div className="mt-3 flex shrink-0 items-center justify-around gap-1.5 border-t border-[var(--nm-border)] pt-3">
          <a
            href={settings.serverUrl}
            data-tip="打开 NaviMark 主站"
            data-tip-pos="top"
            data-tip-align="start"
            aria-label="打开 NaviMark 主站"
            className="nm-tip flex h-8 flex-1 items-center justify-center rounded-lg text-[var(--nm-text-2)] transition-colors hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)]"
          >
            <ExternalLink className="h-4 w-4 stroke-[1.5]" />
          </a>
          <button
            type="button"
            data-tip="扩展连接与同步设置"
            data-tip-pos="top"
            data-tip-align="end"
            aria-label="扩展连接与同步设置"
            onClick={() => browser.runtime.openOptionsPage()}
            className="nm-tip flex h-8 flex-1 cursor-pointer items-center justify-center rounded-lg text-[var(--nm-text-2)] transition-colors hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)]"
          >
            <Settings className="h-4 w-4 stroke-[1.5]" />
          </button>
        </div>
      </aside>

      {/* 右侧主画布 */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="nm-topbar sticky top-0 z-20 flex h-14 items-center justify-between gap-3 px-4 lg:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <div className="flex h-9 w-full max-w-lg items-center gap-2 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] px-3">
              {ragMode ? (
                <Bot className="h-3.5 w-3.5 shrink-0 stroke-[1.5] text-[var(--nm-accent)]" />
              ) : (
                <Search className="h-3.5 w-3.5 shrink-0 stroke-[1.5] text-[var(--nm-text-3)]" />
              )}
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (ragMode && e.key === 'Enter') {
                    e.preventDefault();
                    handleRagAsk();
                  }
                }}
                placeholder={
                  ragMode
                    ? '向书签库提问（回车由 AI 生成带直达引用的回答）...'
                    : '瞬时搜索书签、域名或标签...（地址栏输入 nm 亦可检索）'
                }
                className="w-full bg-transparent text-xs text-[var(--nm-text)] placeholder:text-[var(--nm-text-3)] focus:outline-none"
              />
              {aiConfigured ? (
                <button
                  type="button"
                  onClick={() => {
                    setRagMode((v) => !v);
                    setRagAnswer(null);
                    setRagError(null);
                  }}
                  className={`shrink-0 cursor-pointer rounded px-1.5 py-0.5 text-[11px] font-medium ${
                    ragMode
                      ? 'bg-[var(--nm-accent-soft)] text-[var(--nm-accent-ink)]'
                      : 'text-[var(--nm-text-3)] hover:text-[var(--nm-text)]'
                  }`}
                >
                  AI 问答
                </button>
              ) : (
                <Keycap className="hidden sm:inline-flex">nm</Keycap>
              )}
            </div>
            {ragMode ? (
              <Button
                variant="primary"
                size="icon"
                disabled={ragLoading || query.trim().length < 2}
                onClick={handleRagAsk}
                aria-label="发起 AI 提问"
              >
                {ragLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
              </Button>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              data-tip={`当前路由：${activeRoute.toUpperCase()}${probeLatencyMs ? ` (${probeLatencyMs}ms)` : ''}（已自动探测，点击手动切换）`}
              aria-label="切换内外网路由"
              onClick={toggleRoute}
              className="nm-tip inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] px-2.5 text-xs font-medium text-[var(--nm-accent-ink)] font-mono-num hover:border-[var(--nm-border-strong)]"
            >
              <span>{activeRoute.toUpperCase()}</span>
              {probeLatencyMs ? (
                <span className="text-[10px] text-[var(--nm-text-3)]">{probeLatencyMs}ms</span>
              ) : null}
            </button>

            <Button
              variant="secondary"
              size="icon"
              className="nm-tip"
              data-tip="立即同步最新分组、书签与主题"
              aria-label="立即同步"
              disabled={syncing}
              onClick={triggerBackgroundRefresh}
            >
              <RefreshCw className={`h-4 w-4 stroke-[1.5] ${syncing ? 'animate-spin' : ''}`} />
            </Button>

            {/* 12 套配色切换器 */}
            <div ref={themeMenuRef} className="relative">
              <Button
                variant="secondary"
                size="icon"
                className="nm-tip"
                data-tip="切换界面主题配色（12 套）"
                data-tip-align="end"
                aria-label="切换界面主题配色"
                onClick={() => setThemeOpen((v) => !v)}
              >
                <Palette className="h-4 w-4 stroke-[1.5]" />
              </Button>
              {themeOpen ? (
                <div className="nm-panel absolute right-0 top-10 z-50 max-h-[72vh] w-60 overflow-y-auto rounded-xl p-1.5 shadow-[var(--nm-shadow-float)]">
                  <button
                    type="button"
                    onClick={() => selectTheme('follow_site')}
                    className={`mb-1 flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-xs ${
                      settings.themePreference === 'follow_site'
                        ? 'bg-[var(--nm-raised)] font-medium text-[var(--nm-text)]'
                        : 'text-[var(--nm-text-2)] hover:bg-[var(--nm-raised)]/60'
                    }`}
                  >
                    <span>跟随主站默认主题</span>
                    {settings.themePreference === 'follow_site' ? (
                      <Check className="h-3.5 w-3.5 text-[var(--nm-accent)]" />
                    ) : null}
                  </button>
                  <div className="my-1 border-t border-[var(--nm-border)]" />
                  {(['light', 'dark'] as const).map((tone) => (
                    <div key={tone} className="mb-1">
                      <div className="px-2.5 py-1 text-[11px] font-medium text-[var(--nm-text-3)]">
                        {tone === 'light' ? '浅色系（6 套）' : '深色系（6 套）'}
                      </div>
                      {EXT_THEME_PALETTES.filter((p) => p.tone === tone).map((item) => {
                        const selected =
                          settings.themePreference !== 'follow_site' && activeTheme === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => selectTheme(item.id)}
                            className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs ${
                              selected
                                ? 'bg-[var(--nm-raised)] text-[var(--nm-text)]'
                                : 'text-[var(--nm-text-2)] hover:bg-[var(--nm-raised)]/60'
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <span className="flex -space-x-1">
                                {item.swatches.map((hex, i) => (
                                  <span
                                    key={`${item.id}-${hex}-${i}`}
                                    style={{ backgroundColor: hex }}
                                    className="inline-block h-3.5 w-3.5 rounded-full border border-black/15"
                                  />
                                ))}
                              </span>
                              <span className="font-medium">{item.name}</span>
                            </span>
                            {selected ? (
                              <Check className="h-3.5 w-3.5 text-[var(--nm-accent)]" />
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            <Button
              variant="secondary"
              size="icon"
              className="nm-tip"
              data-tip="扩展连接与同步设置"
              data-tip-align="end"
              aria-label="扩展设置"
              onClick={() => browser.runtime.openOptionsPage()}
            >
              <Settings className="h-4 w-4 stroke-[1.5]" />
            </Button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 lg:p-6">
          {/* AI RAG 问答结果面板 */}
          {ragMode && (ragAnswer || ragError) ? (
            <section className="nm-panel mb-6 space-y-3 rounded-xl p-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-medium text-[var(--nm-accent-ink)]">
                  <Bot className="h-3.5 w-3.5" />
                  书签库 AI 问答结果
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setRagAnswer(null);
                    setRagError(null);
                  }}
                  className="cursor-pointer text-[var(--nm-text-3)] hover:text-[var(--nm-text)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {ragError ? (
                <p className="text-[var(--nm-negative)]">{ragError}</p>
              ) : ragAnswer ? (
                <>
                  <div className="whitespace-pre-wrap leading-relaxed text-[var(--nm-text)]">
                    {ragAnswer.answer}
                  </div>
                  {ragAnswer.citations.length > 0 ? (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {ragAnswer.citations.map(({ bookmark, reason }) => (
                        <a
                          key={bookmark.id}
                          href={resolveBookmarkTargetUrl(bookmark, activeRoute, false)}
                          className="flex items-center justify-between gap-2 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)]/50 px-3 py-2 hover:border-[var(--nm-border-strong)]"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium text-[var(--nm-text)]">
                              {bookmark.title}
                            </div>
                            <div className="truncate text-[11px] text-[var(--nm-text-3)]">
                              {reason}
                            </div>
                          </div>
                          <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[var(--nm-accent-ink)]" />
                        </a>
                      ))}
                    </div>
                  ) : null}
                </>
              ) : null}
            </section>
          ) : null}

          {!settings.apiToken && bookmarks.length === 0 ? (
            <div className="nm-panel flex flex-col items-center gap-3 rounded-xl p-10 text-center text-xs text-[var(--nm-text-2)]">
              <p>尚未连接 NaviMark 服务端，配置后将自动同步你的全部分类目录、书签与界面主题。</p>
              <Button variant="primary" size="sm" onClick={() => browser.runtime.openOptionsPage()}>
                前往配置服务端连接
              </Button>
            </div>
          ) : (
            <>
              {/* 置顶启动台（图标在上、标题在下） */}
              {selectedGroupId === 'all' &&
              !selectedTag &&
              !query.trim() &&
              pinnedBookmarks.length > 0 ? (
                <section className="mb-7">
                  <div className="mb-3 flex items-center gap-2 text-xs font-medium text-[var(--nm-text-2)]">
                    <Pin className="h-3.5 w-3.5 stroke-[1.5] text-[var(--nm-accent)]" />
                    <span>置顶启动台</span>
                    <span className="text-[var(--nm-text-3)] font-mono-num">
                      ({pinnedBookmarks.length})
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-9">
                    {pinnedBookmarks.map((bm) => (
                      <ExtBookmarkCard
                        key={`pin-${bm.id}`}
                        item={bm}
                        viewMode="compact"
                        layout="pinned-tile"
                        activeRoute={activeRoute}
                        serverUrl={settings.serverUrl}
                      />
                    ))}
                  </div>
                </section>
              ) : null}

              {/* 书签主区 */}
              <section>
                <div className="mb-4 flex items-center justify-between gap-2 md:flex-wrap">
                  <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
                    <h2 className="truncate text-xs font-medium text-[var(--nm-text-2)]">
                      {selectedGroupId === 'all'
                        ? '全部书签'
                        : selectedGroupId === 'pinned'
                          ? '置顶常用'
                          : selectedGroupId === 'inbox'
                            ? '杂物箱（未分类）'
                            : (groupNameMap.get(selectedGroupId) ?? '分组书签')}{' '}
                      <span className="text-[var(--nm-text-3)] font-mono-num">
                        ({filteredBookmarks.length})
                      </span>
                    </h2>
                    {selectedTag ? (
                      <button
                        type="button"
                        onClick={() => setSelectedTag(null)}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded bg-[var(--nm-accent-soft)] px-1.5 py-0.5 text-[11px] text-[var(--nm-accent-ink)]"
                      >
                        #{selectedTag}
                        <X className="h-2.5 w-2.5" />
                      </button>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5 md:flex-wrap md:gap-2">
                    {selectedGroupId === 'all' && !selectedTag ? (
                      <>
                        <button
                          type="button"
                          data-tip={
                            groupByCategory
                              ? '当前按分类展示，点击切换平铺'
                              : '当前平铺展示，点击按分类展示'
                          }
                          aria-label={groupByCategory ? '切换为平铺展示' : '切换为按分类展示'}
                          onClick={() => setGroupByCategory((v) => !v)}
                          className={`nm-tip inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border transition-colors md:hidden ${
                            groupByCategory
                              ? 'border-[var(--nm-accent)]/40 bg-[var(--nm-accent-soft)] text-[var(--nm-accent-ink)]'
                              : 'border-[var(--nm-border)] bg-[var(--nm-raised)] text-[var(--nm-text-2)]'
                          }`}
                        >
                          {groupByCategory ? (
                            <Layers className="h-3.5 w-3.5 stroke-[1.5]" />
                          ) : (
                            <Rows3 className="h-3.5 w-3.5 stroke-[1.5]" />
                          )}
                        </button>

                        {groupByCategory ? (
                          <button
                            type="button"
                            data-tip={`每类默认展示 ${perCategoryLimit} 条，点击切换`}
                            aria-label={`每类默认展示 ${perCategoryLimit} 条`}
                            onClick={() =>
                              setPerCategoryLimit((prev) => (prev === 4 ? 8 : prev === 8 ? 12 : 4))
                            }
                            className="nm-tip inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] px-2 text-xs font-medium text-[var(--nm-text-2)] font-mono-num hover:text-[var(--nm-text)] md:hidden"
                          >
                            <SlidersHorizontal className="h-3 w-3 stroke-[1.5] text-[var(--nm-text-3)]" />
                            <span>{perCategoryLimit}</span>
                          </button>
                        ) : null}

                        <div className="hidden h-8 items-center gap-0.5 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] p-0.5 md:inline-flex">
                          <button
                            type="button"
                            data-tip="按分类排序展示"
                            aria-label="按分类排序展示"
                            onClick={() => setGroupByCategory(true)}
                            className={`nm-tip inline-flex h-full w-8 cursor-pointer items-center justify-center rounded-[6px] ${
                              groupByCategory
                                ? 'bg-[var(--nm-surface)] text-[var(--nm-text)]'
                                : 'text-[var(--nm-text-3)] hover:text-[var(--nm-text)]'
                            }`}
                          >
                            <Layers className="h-3.5 w-3.5 stroke-[1.5]" />
                          </button>
                          <button
                            type="button"
                            data-tip="平铺展示全部"
                            aria-label="平铺展示全部"
                            onClick={() => setGroupByCategory(false)}
                            className={`nm-tip inline-flex h-full w-8 cursor-pointer items-center justify-center rounded-[6px] ${
                              !groupByCategory
                                ? 'bg-[var(--nm-surface)] text-[var(--nm-text)]'
                                : 'text-[var(--nm-text-3)] hover:text-[var(--nm-text)]'
                            }`}
                          >
                            <Rows3 className="h-3.5 w-3.5 stroke-[1.5]" />
                          </button>
                        </div>

                        {groupByCategory ? (
                          <div className="hidden h-8 items-center gap-0.5 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] p-0.5 md:inline-flex">
                            <span
                              data-tip="每个分类默认展示数量"
                              className="nm-tip inline-flex h-full w-7 items-center justify-center text-[var(--nm-text-3)]"
                            >
                              <SlidersHorizontal className="h-3.5 w-3.5 stroke-[1.5]" />
                            </span>
                            {[4, 8, 12].map((cap) => (
                              <button
                                key={cap}
                                type="button"
                                data-tip={`每类默认展示 ${cap} 条`}
                                onClick={() => setPerCategoryLimit(cap)}
                                className={`nm-tip inline-flex h-full w-7 cursor-pointer items-center justify-center rounded-[6px] text-xs font-medium font-mono-num ${
                                  perCategoryLimit === cap
                                    ? 'bg-[var(--nm-surface)] text-[var(--nm-text)]'
                                    : 'text-[var(--nm-text-3)] hover:text-[var(--nm-text)]'
                                }`}
                              >
                                {cap}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </>
                    ) : null}

                    {selectedGroupId !== 'pinned' ? (
                      <>
                        <button
                          type="button"
                          data-tip={viewMode === 'list' ? '切换为宫格卡片视图' : '切换为列表视图'}
                          aria-label={viewMode === 'list' ? '切换为宫格卡片视图' : '切换为列表视图'}
                          onClick={() => setViewMode(viewMode === 'list' ? 'card' : 'list')}
                          className="nm-tip inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] text-[var(--nm-text-2)] hover:text-[var(--nm-text)] md:hidden"
                        >
                          {viewMode === 'list' ? (
                            <List className="h-3.5 w-3.5 stroke-[1.5]" />
                          ) : (
                            <LayoutGrid className="h-3.5 w-3.5 stroke-[1.5]" />
                          )}
                        </button>

                        <div className="hidden h-8 items-center gap-0.5 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] p-0.5 md:inline-flex">
                          <button
                            type="button"
                            data-tip="卡片视图"
                            aria-label="卡片视图"
                            onClick={() => setViewMode('card')}
                            className={`nm-tip inline-flex h-full w-8 cursor-pointer items-center justify-center rounded-[6px] ${
                              viewMode === 'card'
                                ? 'bg-[var(--nm-surface)] text-[var(--nm-text)]'
                                : 'text-[var(--nm-text-3)] hover:text-[var(--nm-text)]'
                            }`}
                          >
                            <LayoutGrid className="h-3.5 w-3.5 stroke-[1.5]" />
                          </button>
                          <button
                            type="button"
                            data-tip="图标墙视图"
                            aria-label="图标墙视图"
                            onClick={() => setViewMode('compact')}
                            className={`nm-tip inline-flex h-full w-8 cursor-pointer items-center justify-center rounded-[6px] ${
                              viewMode === 'compact'
                                ? 'bg-[var(--nm-surface)] text-[var(--nm-text)]'
                                : 'text-[var(--nm-text-3)] hover:text-[var(--nm-text)]'
                            }`}
                          >
                            <Grid3x3 className="h-3.5 w-3.5 stroke-[1.5]" />
                          </button>
                          <button
                            type="button"
                            data-tip="列表视图"
                            aria-label="列表视图"
                            onClick={() => setViewMode('list')}
                            className={`nm-tip inline-flex h-full w-8 cursor-pointer items-center justify-center rounded-[6px] ${
                              viewMode === 'list'
                                ? 'bg-[var(--nm-surface)] text-[var(--nm-text)]'
                                : 'text-[var(--nm-text-3)] hover:text-[var(--nm-text)]'
                            }`}
                          >
                            <List className="h-3.5 w-3.5 stroke-[1.5]" />
                          </button>
                        </div>
                      </>
                    ) : null}

                    <Button
                      variant={showTagBar || selectedTag ? 'accent' : 'secondary'}
                      size="icon"
                      className="nm-tip"
                      data-tip={showTagBar ? '收起标签筛选条' : '展开标签筛选条'}
                      data-tip-align="end"
                      aria-label="切换标签筛选条"
                      onClick={() => setShowTagBar((v) => !v)}
                    >
                      <Tag className="h-4 w-4 stroke-[1.5]" />
                    </Button>
                  </div>
                </div>

                {/* 一级分类下存在二级子分类时，在书签列表上方展示二级分类名称快捷切换条 */}
                {activeGroupHierarchy ? (
                  <div className="mb-4 flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--nm-border)] bg-[var(--nm-surface)] px-3 py-2">
                    <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--nm-text-3)]">
                      <Folder className="h-3.5 w-3.5 shrink-0 stroke-[1.5]" />
                      <span>{activeGroupHierarchy.parent.name} · 子分类</span>
                    </span>
                    <button
                      type="button"
                      data-tip={`查看「${activeGroupHierarchy.parent.name}」及全部子分类书签`}
                      onClick={() => {
                        setExpandedGroupId(activeGroupHierarchy.parent.id);
                        setSelectedGroupId(activeGroupHierarchy.parent.id);
                      }}
                      className={`nm-tip inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                        selectedGroupId === activeGroupHierarchy.parent.id
                          ? 'border-[var(--nm-accent)] bg-[var(--nm-accent-soft)] text-[var(--nm-accent-ink)]'
                          : 'border-[var(--nm-border)] bg-[var(--nm-raised)]/50 text-[var(--nm-text-2)] hover:border-[var(--nm-border-strong)] hover:text-[var(--nm-text)]'
                      }`}
                    >
                      <span>全部</span>
                      <span className="text-[11px] opacity-75 font-mono-num">
                        {
                          bookmarks.filter((b) => {
                            if (b.groupId === activeGroupHierarchy.parent.id) return true;
                            return activeGroupHierarchy.subs.some((s) => s.id === b.groupId);
                          }).length
                        }
                      </span>
                    </button>
                    {activeGroupHierarchy.subs.map((sub) => {
                      const subCount = bookmarks.filter((b) => b.groupId === sub.id).length;
                      const isActive = selectedGroupId === sub.id;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          data-tip={`仅看二级分类「${sub.name}」(${subCount} 条)`}
                          onClick={() => {
                            setExpandedGroupId(activeGroupHierarchy.parent.id);
                            setSelectedGroupId(sub.id);
                          }}
                          className={`nm-tip inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                            isActive
                              ? 'border-[var(--nm-accent)] bg-[var(--nm-accent-soft)] text-[var(--nm-accent-ink)]'
                              : 'border-[var(--nm-border)] bg-[var(--nm-raised)]/50 text-[var(--nm-text-2)] hover:border-[var(--nm-border-strong)] hover:text-[var(--nm-text)]'
                          }`}
                        >
                          <Folder className="h-3 w-3 shrink-0 stroke-[1.5] opacity-75" />
                          <span>{sub.name}</span>
                          <span className="text-[11px] opacity-75 font-mono-num">{subCount}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {showTagBar && scopedTags.length > 0 ? (
                  <div className="mb-4 rounded-xl border border-[var(--nm-border)] bg-[var(--nm-surface)] px-3 py-2">
                    <div
                      ref={tagBarListRef}
                      className={`flex flex-wrap items-center gap-1.5 ${
                        !tagBarExpanded ? 'max-h-[54px] overflow-hidden' : ''
                      }`}
                    >
                      <span className="inline-flex h-6 items-center gap-1 pr-1 text-xs font-medium text-[var(--nm-text-3)]">
                        <Tag className="h-3.5 w-3.5 stroke-[1.5]" />
                        <span>标签</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedTag(null)}
                        className={`inline-flex h-6 cursor-pointer items-center rounded-md px-2 text-xs font-medium ${
                          selectedTag === null
                            ? 'bg-[var(--nm-accent-soft)] text-[var(--nm-accent-ink)]'
                            : 'bg-[var(--nm-raised)] text-[var(--nm-text-2)]'
                        }`}
                      >
                        全部
                      </button>
                      {scopedTags.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setSelectedTag(selectedTag === t.name ? null : t.name)}
                          className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-xs ${
                            selectedTag === t.name
                              ? 'bg-[var(--nm-accent-soft)] font-medium text-[var(--nm-accent-ink)]'
                              : 'bg-[var(--nm-raised)]/80 text-[var(--nm-text-2)] hover:text-[var(--nm-text)]'
                          }`}
                        >
                          <span>#{t.name}</span>
                          <span className="text-[10px] opacity-65 font-mono-num">{t.count}</span>
                        </button>
                      ))}
                    </div>
                    {tagBarHasOverflow || tagBarExpanded ? (
                      <button
                        type="button"
                        onClick={() => setTagBarExpanded((v) => !v)}
                        className="mt-2 flex w-full cursor-pointer items-center justify-center gap-1 border-t border-[var(--nm-border)]/70 pt-1.5 text-[11px] font-medium text-[var(--nm-text-3)] transition-colors hover:text-[var(--nm-text)]"
                      >
                        <span>
                          {tagBarExpanded ? '收起标签' : `展开全部标签 (${scopedTags.length})`}
                        </span>
                        {tagBarExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5 stroke-[1.5]" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 stroke-[1.5]" />
                        )}
                      </button>
                    ) : null}
                  </div>
                ) : null}

                {filteredBookmarks.length === 0 ? (
                  <div className="nm-panel rounded-xl p-10 text-center text-xs text-[var(--nm-text-3)]">
                    当前筛选条件下暂无书签
                  </div>
                ) : selectedGroupId === 'all' && !selectedTag && groupByCategory ? (
                  <div className="space-y-6">
                    {categorizedSections.map((section) => {
                      const isExpanded = Boolean(expandedCategories[section.id]);
                      const hasOverflow = section.items.length > perCategoryLimit;
                      const visibleItems = isExpanded
                        ? section.items
                        : section.items.slice(0, perCategoryLimit);
                      const hiddenCount = Math.max(0, section.items.length - visibleItems.length);

                      return (
                        <div key={section.id} className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2 border-b border-[var(--nm-border)] pb-2">
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                              <span className="text-[var(--nm-text-3)]">
                                {section.groupId === null ? (
                                  <Inbox className="h-3.5 w-3.5 stroke-[1.5]" />
                                ) : section.isPrivate ? (
                                  <Lock className="h-3.5 w-3.5 stroke-[1.5]" />
                                ) : (
                                  <Folder className="h-3.5 w-3.5 stroke-[1.5]" />
                                )}
                              </span>
                              <h3 className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium text-[var(--nm-text)]">
                                {section.parentTitle ? (
                                  <>
                                    <span className="truncate text-[var(--nm-text-3)]">
                                      {section.parentTitle}
                                    </span>
                                    <span className="text-[var(--nm-text-3)]">/</span>
                                  </>
                                ) : null}
                                <span className="truncate">{section.title}</span>
                              </h3>
                              <span className="rounded bg-[var(--nm-raised)] px-1.5 py-0.5 text-[11px] text-[var(--nm-text-3)] font-mono-num">
                                {section.items.length}
                              </span>
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              {hasOverflow ? (
                                <button
                                  type="button"
                                  data-tip={isExpanded ? '收起分类' : `展开其余 ${hiddenCount} 条`}
                                  aria-label="展开或收起分类"
                                  onClick={() =>
                                    setExpandedCategories((prev) => ({
                                      ...prev,
                                      [section.id]: !isExpanded,
                                    }))
                                  }
                                  className="nm-tip inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-[var(--nm-accent)]/35 bg-[var(--nm-accent-soft)] text-[var(--nm-accent-ink)]"
                                >
                                  {isExpanded ? (
                                    <ChevronUp className="h-3.5 w-3.5 stroke-[1.5]" />
                                  ) : (
                                    <ChevronDown className="h-3.5 w-3.5 stroke-[1.5]" />
                                  )}
                                </button>
                              ) : null}
                              <button
                                type="button"
                                data-tip={`仅看「${section.title}」`}
                                data-tip-align="end"
                                aria-label={`仅看 ${section.title}`}
                                onClick={() => {
                                  if (section.groupId === null) {
                                    setExpandedGroupId(null);
                                    setSelectedGroupId('inbox');
                                    return;
                                  }
                                  const targetGrp = groups.find((g) => g.id === section.groupId);
                                  if (targetGrp?.parentId) {
                                    setExpandedGroupId(targetGrp.parentId);
                                  } else if (
                                    (childrenByParent.get(section.groupId) ?? []).length > 0
                                  ) {
                                    setExpandedGroupId(section.groupId);
                                  } else {
                                    setExpandedGroupId(null);
                                  }
                                  setSelectedGroupId(section.groupId);
                                }}
                                className="nm-tip inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-[var(--nm-border)] bg-[var(--nm-surface)] text-[var(--nm-text-2)] hover:border-[var(--nm-border-strong)] hover:text-[var(--nm-text)]"
                              >
                                <FolderOpen className="h-3.5 w-3.5 stroke-[1.5]" />
                              </button>
                            </div>
                          </div>

                          <div
                            className={
                              viewMode === 'list'
                                ? 'flex flex-col gap-2'
                                : viewMode === 'compact'
                                  ? 'grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-4 xl:grid-cols-6'
                                  : 'grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-2 md:gap-3 lg:grid-cols-3 xl:grid-cols-4'
                            }
                          >
                            {visibleItems.map((bm) => (
                              <ExtBookmarkCard
                                key={bm.id}
                                item={bm}
                                viewMode={viewMode}
                                layout={useMobileTileLayout ? 'pinned-tile' : 'default'}
                                activeRoute={activeRoute}
                                serverUrl={settings.serverUrl}
                              />
                            ))}
                          </div>

                          {hiddenCount > 0 && !isExpanded ? (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedCategories((prev) => ({ ...prev, [section.id]: true }))
                              }
                              className="flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-[var(--nm-border)] bg-[var(--nm-surface)]/60 text-xs text-[var(--nm-text-2)] hover:border-[var(--nm-border-strong)] hover:text-[var(--nm-text)]"
                            >
                              <span>
                                查看更多 · 展开「{section.title}」其余{' '}
                                <span className="font-mono-num">{hiddenCount}</span> 条书签
                              </span>
                              <ChevronDown className="h-3.5 w-3.5 stroke-[1.5]" />
                            </button>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div
                    className={
                      selectedGroupId === 'pinned'
                        ? 'grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-9'
                        : viewMode === 'list'
                          ? 'flex flex-col gap-2'
                          : viewMode === 'compact'
                            ? 'grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-4 xl:grid-cols-6'
                            : 'grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-2 md:gap-3 lg:grid-cols-3 xl:grid-cols-4'
                    }
                  >
                    {filteredBookmarks.map((bm) => (
                      <ExtBookmarkCard
                        key={bm.id}
                        item={bm}
                        viewMode={viewMode}
                        layout={
                          selectedGroupId === 'pinned' || useMobileTileLayout
                            ? 'pinned-tile'
                            : 'default'
                        }
                        activeRoute={activeRoute}
                        serverUrl={settings.serverUrl}
                      />
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </main>

        {/* 固定底部版权/备案栏（仅桌面端展示，移动端不显示） */}
        <footer className="nm-topbar sticky bottom-0 z-20 mt-auto hidden border-b-0 border-t border-[var(--nm-border)] lg:block">
          <div className="mx-auto flex min-h-10 w-full max-w-[1440px] flex-wrap items-center justify-center gap-x-2.5 gap-y-1 px-4 py-2 text-xs text-[var(--nm-text-3)] lg:px-6">
            <span>
              {siteConfig?.footerText?.trim() || `© ${new Date().getFullYear()} ${siteTitle}`}
            </span>
            {siteConfig?.icpNumber?.trim() ? (
              <>
                <span aria-hidden="true" className="opacity-45">
                  ·
                </span>
                <a
                  href="https://beian.miit.gov.cn/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-[var(--nm-text)] font-mono-num"
                >
                  {siteConfig.icpNumber.trim()}
                </a>
              </>
            ) : null}
          </div>
        </footer>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <NewTabApp />
  </StrictMode>,
);
