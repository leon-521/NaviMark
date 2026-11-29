import {
  DndContext,
  type DragEndEvent,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy } from '@dnd-kit/sortable';
import { Icon } from '@iconify/react';
import type {
  AppearanceConfigDTO,
  PrivateBookmarkDTO,
  PrivateGroupDTO,
  PublicBookmarkDTO,
  PublicGroupDTO,
  PublicSiteConfigDTO,
  SearchEnginePreset,
} from '@navimark/shared';
import { sanitizeHttpUrl } from '@navimark/shared';
import { Badge, Button, Dialog, DialogContent, Keycap, Select } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bookmark,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Eye,
  Folder,
  FolderOpen,
  FolderPlus,
  Grid3x3,
  Inbox,
  Layers,
  LayoutGrid,
  List,
  Lock,
  LogIn,
  Menu,
  Pin,
  Plus,
  Puzzle,
  Rows2,
  Rows3,
  Search,
  Settings,
  SlidersHorizontal,
  Tag,
  Tags,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router';
import { GlidingNavGroup } from '../../components/gliding-nav-group.js';
import { ApiRequestError, apiRequest } from '../../lib/api-client.js';
import {
  persistOfflineSnapshot,
  readOfflineSnapshot,
  useOnlineStatus,
} from '../../lib/offline-sync.js';
import { useUiStore } from '../../lib/ui-store.js';
import { SwitchboardStrip } from '../homelab/switchboard-strip.js';
import { CommandPalette } from '../search/command-palette.js';
import { ThemeSwitcher } from '../theme/theme-switcher.js';
import { BookmarkDrawer } from './bookmark-drawer.js';
import { type BookmarkCardItem, BookmarkIndexCard } from './bookmark-index-card.js';
import { GroupModal } from './group-modal.js';

export function UnifiedHomePage() {
  const queryClient = useQueryClient();
  const {
    viewMode,
    setViewMode,
    applySiteDefaultTheme,
    activeRoute,
    showSwitchboard,
    toggleSwitchboard,
    privacyPreviewMode,
    togglePrivacyPreview,
    setCommandPaletteOpen,
  } = useUiStore();

  const [selectedGroupId, setSelectedGroupId] = useState<string | 'all' | 'pinned' | 'inbox'>(
    'all',
  );
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [showTagBar, setShowTagBar] = useState(true);
  const [creatingTagInline, setCreatingTagInline] = useState(false);
  const [newTagDraft, setNewTagDraft] = useState('');
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null);
  const [groupByCategory, setGroupByCategory] = useState(true);
  const [perCategoryLimit, setPerCategoryLimit] = useState<number>(8);
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({});
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [extGuideOpen, setExtGuideOpen] = useState(false);
  const [sidebarTagsExpanded, setSidebarTagsExpanded] = useState(false);
  const [tagBarExpanded, setTagBarExpanded] = useState(false);
  const [tagBarHasOverflow, setTagBarHasOverflow] = useState(false);
  const tagBarListRef = useRef<HTMLDivElement | null>(null);
  const isMobileViewport = useMediaQuery('(max-width: 767px)');

  // 前台增改抽屉与分组弹窗状态
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingBookmarkId, setEditingBookmarkId] = useState<string | null>(null);
  const [drawerDefaultGroupId, setDrawerDefaultGroupId] = useState<string | null>(null);
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<PrivateGroupDTO | null>(null);

  // 批量管理模式状态 (PRD 3.5.3)
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchTargetGroup, setBatchTargetGroup] = useState('');

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  // Shift + P 一键切换「访客隐私预览」 (PRD 2.1 & 2.2)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.shiftKey && e.key.toLowerCase() === 'p') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
          e.preventDefault();
          togglePrivacyPreview();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePrivacyPreview]);

  const setupQuery = useQuery({
    queryKey: ['setup-status'],
    queryFn: () => apiRequest<{ initialized: boolean }>('/api/v1/setup/status'),
  });

  const authQuery = useQuery({
    queryKey: ['auth-me'],
    queryFn: () =>
      apiRequest<{ authenticated: boolean; user: { id: string; username: string } | null }>(
        '/api/v1/auth/me',
      ),
    enabled: setupQuery.data?.initialized === true,
  });

  const isLoggedOwner = Boolean(authQuery.data?.authenticated);
  const effectiveOwnerView = isLoggedOwner && !privacyPreviewMode;

  const isOnline = useOnlineStatus();
  const [offlineCache, setOfflineCache] = useState<{
    groups: PublicGroupDTO[];
    bookmarks: PublicBookmarkDTO[];
    scope: 'public' | 'owner';
  }>({ groups: [], bookmarks: [], scope: 'public' });
  const [routeFlash, setRouteFlash] = useState(false);
  const prevRouteRef = useRef(activeRoute);

  useEffect(() => {
    readOfflineSnapshot().then((snap) => {
      if (snap.bookmarks.length > 0 || snap.groups.length > 0) {
        setOfflineCache({
          groups: snap.groups,
          bookmarks: snap.bookmarks,
          scope: snap.scope,
        });
      }
    });
  }, []);

  // LAN <-> WAN 切换时为双链路书签卡片触发单次 360ms 信号边框脉冲 (MASTER.md)
  useEffect(() => {
    if (prevRouteRef.current !== activeRoute) {
      prevRouteRef.current = activeRoute;
      setRouteFlash(true);
      const timer = setTimeout(() => setRouteFlash(false), 380);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [activeRoute]);

  const publicBootstrapQuery = useQuery({
    queryKey: ['public-bootstrap'],
    queryFn: () =>
      apiRequest<{
        site: PublicSiteConfigDTO;
        appearance?: AppearanceConfigDTO;
        groups: PublicGroupDTO[];
        bookmarks: PublicBookmarkDTO[];
        searchEngines: SearchEnginePreset[];
      }>('/api/v1/public/bootstrap'),
    enabled: setupQuery.data?.initialized === true,
    retry: false,
  });

  const workspaceQuery = useQuery({
    queryKey: ['workspace-bootstrap'],
    queryFn: () =>
      apiRequest<{
        groups: PrivateGroupDTO[];
        bookmarks: PrivateBookmarkDTO[];
        tags: Array<{ id: string; name: string }>;
      }>('/api/v1/workspace/bootstrap'),
    enabled: effectiveOwnerView,
  });

  // 同步最新可见书签至 Dexie IndexedDB 离线缓存（带作用域标记；退出登录后由 clearOfflineSnapshot 清理）
  useEffect(() => {
    const grps = effectiveOwnerView
      ? workspaceQuery.data?.groups
      : publicBootstrapQuery.data?.groups;
    const bms = effectiveOwnerView
      ? workspaceQuery.data?.bookmarks
      : publicBootstrapQuery.data?.bookmarks;
    if (grps && bms) {
      persistOfflineSnapshot(grps, bms, effectiveOwnerView ? 'owner' : 'public');
    }
  }, [effectiveOwnerView, workspaceQuery.data, publicBootstrapQuery.data]);

  // 仅当用户在外观面板显式自定义了非默认强调色时覆盖，确保切换多套风格配色时展示原生主题色
  const siteConfig = publicBootstrapQuery.data?.site;
  const appearance = publicBootstrapQuery.data?.appearance;
  useEffect(() => {
    if (siteConfig?.defaultTheme) {
      applySiteDefaultTheme(siteConfig.defaultTheme);
    }
  }, [siteConfig?.defaultTheme, applySiteDefaultTheme]);

  useEffect(() => {
    if (!appearance) return;
    if (appearance.accentColor && appearance.accentColor.toLowerCase() !== '#e06236') {
      document.documentElement.style.setProperty('--nm-accent', appearance.accentColor);
    } else {
      document.documentElement.style.removeProperty('--nm-accent');
    }
    if (appearance.wallpaperType !== 'none') {
      document.documentElement.style.setProperty('--nm-blur', `${appearance.glassBlurPx}px`);
    }
  }, [appearance]);

  const refreshData = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['workspace-bootstrap'] }),
      queryClient.invalidateQueries({ queryKey: ['public-bootstrap'] }),
    ]);
  };

  const togglePinMutation = useMutation({
    mutationFn: ({ id, isPinned }: { id: string; isPinned: boolean }) =>
      apiRequest(`/api/v1/workspace/bookmarks/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isPinned }),
      }),
    onSuccess: refreshData,
  });

  const deleteBookmarkMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/v1/workspace/bookmarks/${id}`, { method: 'DELETE' }),
    onSuccess: refreshData,
  });

  const reorderMutation = useMutation({
    mutationFn: (items: Array<{ id: string; groupId: string | null; sortOrder: number }>) =>
      apiRequest('/api/v1/workspace/bookmarks/reorder', {
        method: 'PATCH',
        body: JSON.stringify({ items }),
      }),
    onSuccess: refreshData,
  });

  const createTagMutation = useMutation({
    mutationFn: (name: string) =>
      apiRequest('/api/v1/workspace/tags', {
        method: 'POST',
        body: JSON.stringify({ name }),
      }),
    onSuccess: async () => {
      setNewTagDraft('');
      setCreatingTagInline(false);
      await refreshData();
    },
  });

  const batchMutation = useMutation({
    mutationFn: (payload: {
      bookmarkIds: string[];
      action: 'move_group' | 'set_visibility' | 'soft_delete';
      groupId?: string | null;
      visibility?: 'public' | 'private';
    }) =>
      apiRequest('/api/v1/workspace/bookmarks/batch', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: async () => {
      setSelectedIds([]);
      setBatchMode(false);
      await refreshData();
    },
  });

  const serverGroups: Array<PublicGroupDTO | PrivateGroupDTO> = effectiveOwnerView
    ? (workspaceQuery.data?.groups ?? [])
    : (publicBootstrapQuery.data?.groups ?? []);
  const canUseOfflineCache =
    !isOnline && offlineCache.scope === (effectiveOwnerView ? 'owner' : 'public');
  const activeGroups =
    serverGroups.length > 0 || !canUseOfflineCache ? serverGroups : offlineCache.groups;

  const topLevelGroups = useMemo(
    () => activeGroups.filter((g) => g.parentId === null),
    [activeGroups],
  );

  const childrenByParent = useMemo(() => {
    const map = new Map<string, Array<PublicGroupDTO | PrivateGroupDTO>>();
    for (const g of activeGroups) {
      if (g.parentId) {
        const list = map.get(g.parentId) ?? [];
        list.push(g);
        map.set(g.parentId, list);
      }
    }
    return map;
  }, [activeGroups]);

  const groupNameMap = useMemo(
    () => new Map(activeGroups.map((g) => [g.id, g.name])),
    [activeGroups],
  );

  const serverBookmarks: BookmarkCardItem[] = effectiveOwnerView
    ? (workspaceQuery.data?.bookmarks ?? [])
    : (publicBootstrapQuery.data?.bookmarks ?? []);
  const activeBookmarks: BookmarkCardItem[] =
    serverBookmarks.length > 0 || !canUseOfflineCache ? serverBookmarks : offlineCache.bookmarks;

  const allTags = useMemo(() => {
    const map = new Map<string, { id: string; name: string; count: number }>();

    if (effectiveOwnerView && workspaceQuery.data?.tags) {
      for (const t of workspaceQuery.data.tags) {
        map.set(t.name, { id: t.id, name: t.name, count: 0 });
      }
    }

    for (const bm of activeBookmarks) {
      for (const t of bm.tags) {
        const prev = map.get(t.name);
        if (prev) {
          prev.count += 1;
        } else {
          map.set(t.name, { id: t.id, name: t.name, count: 1 });
        }
      }
    }

    return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [activeBookmarks, effectiveOwnerView, workspaceQuery.data?.tags]);

  const groupScopedBookmarks = useMemo(() => {
    const selectedChildIds =
      selectedGroupId !== 'all' && selectedGroupId !== 'pinned' && selectedGroupId !== 'inbox'
        ? new Set((childrenByParent.get(selectedGroupId) ?? []).map((c) => c.id))
        : null;

    return activeBookmarks.filter((bm) => {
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
  }, [activeBookmarks, selectedGroupId, childrenByParent]);

  // 分类/视图页顶部标签栏：在「全部书签」下展示全站标签，在具体分类/置顶/杂物箱下仅展示当前范围内书签所带的标签及对应计数
  const scopedTags = useMemo(() => {
    if (selectedGroupId === 'all') return allTags;
    const map = new Map<string, { id: string; name: string; count: number }>();
    for (const bm of groupScopedBookmarks) {
      for (const t of bm.tags) {
        const prev = map.get(t.name);
        if (prev) {
          prev.count += 1;
        } else {
          map.set(t.name, { id: t.id, name: t.name, count: 1 });
        }
      }
    }
    return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [selectedGroupId, allTags, groupScopedBookmarks]);

  // 切换分类时，若已选标签在目标分类下不存在，则自动重置标签筛选，避免落入空结果页
  useEffect(() => {
    if (selectedTag && !scopedTags.some((t) => t.name === selectedTag)) {
      setSelectedTag(null);
    }
  }, [selectedTag, scopedTags]);

  // 切换分类时重置右侧标签栏折叠态，PC 与移动端统一默认展示两排
  useEffect(() => {
    void selectedGroupId;
    setTagBarExpanded(false);
  }, [selectedGroupId]);

  // 监测右侧标签栏是否超出两排（单行 24px + 间距 6px + 第二行 24px = 54px）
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

  const filteredBookmarks = useMemo(() => {
    if (!selectedTag) return groupScopedBookmarks;
    return groupScopedBookmarks.filter((bm) => bm.tags.some((t) => t.name === selectedTag));
  }, [groupScopedBookmarks, selectedTag]);

  const pinnedBookmarks = useMemo(
    () => activeBookmarks.filter((bm) => bm.isPinned),
    [activeBookmarks],
  );

  const inboxCount = useMemo(
    () => activeBookmarks.filter((bm) => bm.groupId === null).length,
    [activeBookmarks],
  );

  const monitoredCount = useMemo(
    () => activeBookmarks.filter((bm) => bm.healthCheckEnabled).length,
    [activeBookmarks],
  );

  const editingBookmark = useMemo(
    () =>
      editingBookmarkId
        ? ((workspaceQuery.data?.bookmarks ?? []).find((b) => b.id === editingBookmarkId) ?? null)
        : null,
    [editingBookmarkId, workspaceQuery.data?.bookmarks],
  );

  // 全部书签按分类（沿用左侧分组目录顺序：一级分组 -> 二级子分组 -> 未分类杂物箱）归类
  const categorizedSections = useMemo(() => {
    const byGroup = new Map<string, BookmarkCardItem[]>();
    const inboxItems: BookmarkCardItem[] = [];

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
      items: BookmarkCardItem[];
    }> = [];
    const consumedGroupIds = new Set<string>();

    for (const top of topLevelGroups) {
      const topItems = byGroup.get(top.id) ?? [];
      consumedGroupIds.add(top.id);
      if (topItems.length > 0) {
        sections.push({
          id: top.id,
          groupId: top.id,
          title: top.name,
          isPrivate: 'visibility' in top && top.visibility === 'private',
          items: topItems,
        });
      }

      const children = childrenByParent.get(top.id) ?? [];
      for (const child of children) {
        const childItems = byGroup.get(child.id) ?? [];
        consumedGroupIds.add(child.id);
        if (childItems.length > 0) {
          sections.push({
            id: child.id,
            groupId: child.id,
            title: child.name,
            parentTitle: top.name,
            isPrivate: 'visibility' in child && child.visibility === 'private',
            items: childItems,
          });
        }
      }
    }

    // 兜底：若存在未归入当前分组树的孤立分组书签，合并入未分类展示
    for (const [gid, items] of byGroup.entries()) {
      if (!consumedGroupIds.has(gid) && items.length > 0) {
        inboxItems.push(...items);
      }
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

  const searchableBookmarks = useMemo(
    () =>
      activeBookmarks.map((b) => ({
        ...b,
        groupName: b.groupId ? (groupNameMap.get(b.groupId) ?? null) : '杂物箱',
      })),
    [activeBookmarks, groupNameMap],
  );

  // 当前所选分类的父级大类及其二级子分类列表（用于分类页面顶部展示二级分类名称切换栏）
  const activeGroupHierarchy = useMemo(() => {
    if (selectedGroupId === 'all' || selectedGroupId === 'pinned' || selectedGroupId === 'inbox') {
      return null;
    }
    const current = activeGroups.find((g) => g.id === selectedGroupId);
    if (!current) return null;
    const parent = current.parentId
      ? (activeGroups.find((g) => g.id === current.parentId) ?? null)
      : current;
    if (!parent) return null;
    const subs = childrenByParent.get(parent.id) ?? [];
    if (subs.length === 0) return null;
    return { parent, subs };
  }, [selectedGroupId, activeGroups, childrenByParent]);

  // 左侧分组目录高亮 ID：若当前选中二级子分类但其父级已收起，则高亮落回可见的父级大类，避免选中框漂移错位
  const sidebarActiveGroupId = useMemo(() => {
    if (selectedGroupId === 'all' || selectedGroupId === 'pinned' || selectedGroupId === 'inbox') {
      return null;
    }
    const current = activeGroups.find((g) => g.id === selectedGroupId);
    if (!current) return null;
    if (current.parentId && expandedGroupId !== current.parentId) {
      return current.parentId;
    }
    return current.id;
  }, [selectedGroupId, activeGroups, expandedGroupId]);

  // 所有 Hooks 调用完毕后再执行路由守卫重定向，严格遵循 React Rules of Hooks
  if (setupQuery.data && !setupQuery.data.initialized) {
    return <Navigate to="/setup" replace />;
  }

  if (
    publicBootstrapQuery.error instanceof ApiRequestError &&
    publicBootstrapQuery.error.status === 401 &&
    !isLoggedOwner
  ) {
    return <Navigate to="/login" replace />;
  }

  const openCreateDrawer = (targetGroupId?: string | null) => {
    setEditingBookmarkId(null);
    if (targetGroupId !== undefined) {
      setDrawerDefaultGroupId(targetGroupId);
    } else {
      setDrawerDefaultGroupId(
        selectedGroupId !== 'all' && selectedGroupId !== 'pinned' && selectedGroupId !== 'inbox'
          ? selectedGroupId
          : null,
      );
    }
    setDrawerOpen(true);
  };

  const handleReorderWithinList = (list: BookmarkCardItem[], event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = list.findIndex((b) => b.id === active.id);
    const newIdx = list.findIndex((b) => b.id === over.id);
    if (oldIdx < 0 || newIdx < 0) return;

    const reordered = arrayMove(list, oldIdx, newIdx);
    reorderMutation.mutate(
      reordered.map((bm, idx) => ({
        id: bm.id,
        groupId: bm.groupId,
        sortOrder: idx,
      })),
    );
  };

  const handleDragEnd = (event: DragEndEvent) => {
    handleReorderWithinList(filteredBookmarks, event);
  };

  const recordClick = (id: string) => {
    if (!effectiveOwnerView) return;
    fetch(`/api/v1/workspace/bookmarks/${id}/click`, {
      method: 'POST',
      credentials: 'include',
    }).catch(() => {});
  };

  const siteTitle = publicBootstrapQuery.data?.site.siteName ?? 'NaviMark';
  const useMobileTileLayout = isMobileViewport && viewMode !== 'list';

  const SIDEBAR_TAG_LIMIT = 10;
  const displayedSidebarTags =
    !sidebarTagsExpanded && allTags.length > SIDEBAR_TAG_LIMIT
      ? allTags.slice(0, SIDEBAR_TAG_LIMIT)
      : allTags;
  const hiddenSidebarTagCount = Math.max(0, allTags.length - displayedSidebarTags.length);

  const sidebarContent = (
    <div className="flex h-full flex-col">
      {/* 顶部固定区：品牌 LOGO + 快速添加书签 */}
      <div className="shrink-0 space-y-4 pb-4">
        <div className="flex items-center justify-between px-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--nm-cta-bg)] text-xs font-semibold text-[var(--nm-cta-text)] font-mono-num">
              N
            </span>
            <span className="text-[15px] font-semibold tracking-tight text-[var(--nm-text)]">
              {siteTitle}
            </span>
          </div>
          {effectiveOwnerView ? <Badge active>OWNER</Badge> : <Badge>PUBLIC</Badge>}
        </div>

        {effectiveOwnerView ? (
          <Button
            variant="primary"
            className="w-full"
            onClick={() => {
              openCreateDrawer();
              setMobileMenuOpen(false);
            }}
          >
            <Plus className="h-3.5 w-3.5 stroke-[1.5]" />
            快速添加书签
          </Button>
        ) : null}

        <GlidingNavGroup
          activeId={
            selectedGroupId === 'all' || selectedGroupId === 'pinned' || selectedGroupId === 'inbox'
              ? selectedGroupId
              : null
          }
          ariaLabel="主导航视图"
          className="space-y-1 border-b border-[var(--nm-border)] pb-3"
        >
          <SidebarButton
            navId="all"
            active={selectedGroupId === 'all'}
            onClick={() => {
              setExpandedGroupId(null);
              setSelectedGroupId('all');
              setMobileMenuOpen(false);
            }}
            icon={<Bookmark className="h-4 w-4 stroke-[1.5]" />}
            label="全部书签"
            count={activeBookmarks.length}
          />
          <SidebarButton
            navId="pinned"
            active={selectedGroupId === 'pinned'}
            onClick={() => {
              setExpandedGroupId(null);
              setSelectedGroupId('pinned');
              setMobileMenuOpen(false);
            }}
            icon={<Pin className="h-4 w-4 stroke-[1.5]" />}
            label="置顶常用"
            count={pinnedBookmarks.length}
          />
          {effectiveOwnerView ? (
            <SidebarButton
              navId="inbox"
              active={selectedGroupId === 'inbox'}
              onClick={() => {
                setExpandedGroupId(null);
                setSelectedGroupId('inbox');
                setMobileMenuOpen(false);
              }}
              icon={<Inbox className="h-4 w-4 stroke-[1.5]" />}
              label="杂物箱"
              count={inboxCount}
            />
          ) : null}
        </GlidingNavGroup>
      </div>

      {/* 中间独立滚动区：分组目录 + 标签索引 */}
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto pr-1">
        {/* 2 级分组手风琴目录 (MASTER.md Section 4) */}
        <div>
          <div className="mb-2 flex items-center justify-between px-2">
            <span className="text-xs font-medium text-[var(--nm-text-3)]">分组目录</span>
            {effectiveOwnerView ? (
              <button
                type="button"
                data-tip="新建分组"
                data-tip-align="end"
                aria-label="新建分组"
                onClick={() => {
                  setEditingGroup(null);
                  setGroupModalOpen(true);
                }}
                className="nm-tip cursor-pointer rounded p-0.5 text-[var(--nm-text-3)] hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)]"
              >
                <FolderPlus className="h-3.5 w-3.5 stroke-[1.5]" />
              </button>
            ) : null}
          </div>
          <GlidingNavGroup
            activeId={sidebarActiveGroupId}
            realignKey={expandedGroupId ?? '__collapsed__'}
            ariaLabel="分组目录"
            className="space-y-1"
          >
            {topLevelGroups.map((grp) => {
              const children = childrenByParent.get(grp.id) ?? [];
              const hasChildren = children.length > 0;
              const isOpen = expandedGroupId === grp.id;
              const isPrivate = 'visibility' in grp && grp.visibility === 'private';
              const childIds = new Set(children.map((c) => c.id));
              const count = activeBookmarks.filter(
                (b) => b.groupId === grp.id || (b.groupId !== null && childIds.has(b.groupId)),
              ).length;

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
                        className="relative z-10 mr-0.5 cursor-pointer rounded p-1 text-[var(--nm-text-3)] hover:text-[var(--nm-text)]"
                      >
                        <ChevronRight
                          className={`nm-chevron h-3 w-3 stroke-[1.5] ${isOpen ? 'is-open' : ''}`}
                        />
                      </button>
                    ) : null}
                    <div className="min-w-0 flex-1">
                      <SidebarButton
                        navId={grp.id}
                        active={sidebarActiveGroupId === grp.id}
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
                          setMobileMenuOpen(false);
                        }}
                        icon={
                          grp.icon ? (
                            <Icon icon={grp.icon} className="h-4 w-4 shrink-0" />
                          ) : isPrivate ? (
                            <Lock className="h-4 w-4 stroke-[1.5]" />
                          ) : (
                            <Folder className="h-4 w-4 stroke-[1.5]" />
                          )
                        }
                        label={grp.name}
                        count={count}
                      />
                    </div>
                  </div>

                  {hasChildren ? (
                    <div className={`nm-subgroup-wrap ${isOpen ? 'is-open' : ''}`}>
                      <div className="nm-subgroup-inner">
                        <div className="space-y-0.5 pt-1 pl-6">
                          {children.map((child) => {
                            const childCount = activeBookmarks.filter(
                              (b) => b.groupId === child.id,
                            ).length;
                            const childPrivate =
                              'visibility' in child && child.visibility === 'private';
                            return (
                              <SidebarButton
                                key={child.id}
                                navId={child.id}
                                active={selectedGroupId === child.id}
                                onClick={() => {
                                  setExpandedGroupId(grp.id);
                                  setSelectedGroupId(child.id);
                                  setMobileMenuOpen(false);
                                }}
                                icon={
                                  child.icon ? (
                                    <Icon icon={child.icon} className="h-3.5 w-3.5 shrink-0" />
                                  ) : childPrivate ? (
                                    <Lock className="h-3.5 w-3.5 stroke-[1.5]" />
                                  ) : (
                                    <Folder className="h-3.5 w-3.5 stroke-[1.5]" />
                                  )
                                }
                                label={child.name}
                                count={childCount}
                              />
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </GlidingNavGroup>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between px-2">
            <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--nm-text-3)]">
              <span>标签索引</span>
              {allTags.length > 0 ? (
                <span className="text-[11px] font-mono-num">({allTags.length})</span>
              ) : null}
            </span>
            {effectiveOwnerView ? (
              <Link
                to="/admin?tab=tags"
                data-tip="管理标签"
                data-tip-align="end"
                aria-label="管理标签"
                className="nm-tip inline-flex h-5 w-5 items-center justify-center rounded text-[var(--nm-text-3)] transition-colors duration-[180ms] hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)]"
              >
                <Tags className="h-3.5 w-3.5 stroke-[1.5]" />
              </Link>
            ) : null}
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
                          bm.tags.some((bt) => bt.name === nextTag),
                        )
                      ) {
                        setExpandedGroupId(null);
                        setSelectedGroupId('all');
                      }
                      setSelectedTag(nextTag);
                      setMobileMenuOpen(false);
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
                    {sidebarTagsExpanded ? '收起标签' : `展开其余 ${hiddenSidebarTagCount} 个标签`}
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
            <div className="px-2 text-[11px] leading-relaxed text-[var(--nm-text-3)]">
              暂无标签
              {effectiveOwnerView ? (
                <>
                  ，可前往{' '}
                  <Link
                    to="/admin?tab=tags"
                    className="text-[var(--nm-accent-ink)] underline-offset-2 hover:underline"
                  >
                    标签管理
                  </Link>{' '}
                  创建
                </>
              ) : null}
            </div>
          )}
        </div>
      </div>

      {/* 底部固定区：扩展下载、访客预览与管理登录控制（纯图标，悬停向上弹出文字提示） */}
      <div className="mt-3 flex shrink-0 items-center justify-around gap-1.5 border-t border-[var(--nm-border)] pt-3">
        {siteConfig?.extensionDownloadUrl?.trim() &&
        sanitizeHttpUrl(siteConfig.extensionDownloadUrl.trim()) !== '#' ? (
          <a
            href={sanitizeHttpUrl(siteConfig.extensionDownloadUrl.trim())}
            target="_blank"
            rel="noopener noreferrer"
            data-tip="下载浏览器扩展"
            data-tip-pos="top"
            data-tip-align="start"
            aria-label="下载浏览器扩展"
            className="nm-tip flex h-8 flex-1 items-center justify-center rounded-lg text-[var(--nm-text-2)] transition-colors hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)]"
          >
            <Puzzle className="h-4 w-4 stroke-[1.5]" />
          </a>
        ) : (
          <button
            type="button"
            data-tip="下载浏览器扩展"
            data-tip-pos="top"
            data-tip-align="start"
            aria-label="下载浏览器扩展"
            onClick={() => {
              setExtGuideOpen(true);
              setMobileMenuOpen(false);
            }}
            className="nm-tip flex h-8 flex-1 cursor-pointer items-center justify-center rounded-lg text-[var(--nm-text-2)] transition-colors hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)]"
          >
            <Puzzle className="h-4 w-4 stroke-[1.5]" />
          </button>
        )}

        {isLoggedOwner ? (
          <>
            <button
              type="button"
              data-tip={privacyPreviewMode ? '退出访客预览 (⇧P)' : '访客视角预览 (⇧P)'}
              data-tip-pos="top"
              aria-label={privacyPreviewMode ? '退出访客预览' : '访客视角预览'}
              onClick={togglePrivacyPreview}
              className={`nm-tip flex h-8 flex-1 cursor-pointer items-center justify-center rounded-lg transition-colors ${
                privacyPreviewMode
                  ? 'bg-[var(--nm-accent-soft)] text-[var(--nm-accent-ink)]'
                  : 'text-[var(--nm-text-2)] hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)]'
              }`}
            >
              <Eye className="h-4 w-4 stroke-[1.5]" />
            </button>
            <Link
              to="/admin"
              data-tip="管理控制台 (/admin)"
              data-tip-pos="top"
              data-tip-align="end"
              aria-label="管理控制台"
              className="nm-tip flex h-8 flex-1 items-center justify-center rounded-lg text-[var(--nm-text-2)] transition-colors hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)]"
            >
              <Settings className="h-4 w-4 stroke-[1.5]" />
            </Link>
          </>
        ) : (
          <Link
            to="/login"
            data-tip="管理员登录"
            data-tip-pos="top"
            data-tip-align="end"
            aria-label="管理员登录"
            className="nm-tip flex h-8 flex-1 items-center justify-center rounded-lg text-[var(--nm-text-3)] transition-colors hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)]"
          >
            <LogIn className="h-4 w-4 stroke-[1.5]" />
          </Link>
        )}
      </div>
    </div>
  );

  const safeWallpaperUrl = appearance?.wallpaperUrl
    ? sanitizeHttpUrl(appearance.wallpaperUrl, { allowRelativeAsset: true })
    : '#';
  const hasCustomWallpaper =
    safeWallpaperUrl !== '#' &&
    (appearance?.wallpaperType === 'bing' || appearance?.wallpaperType === 'custom');

  return (
    <div
      className="relative flex min-h-screen overflow-x-clip pb-16 lg:pb-0"
      style={
        hasCustomWallpaper && appearance
          ? {
              backgroundImage: `linear-gradient(rgba(15,15,16,${appearance.overlayOpacity}), rgba(15,15,16,${appearance.overlayOpacity})), url("${safeWallpaperUrl.replace(/"/g, '%22')}")`,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
              backgroundAttachment: 'fixed',
            }
          : undefined
      }
    >
      {/* Desktop 左侧 256px 固定侧边栏 */}
      <aside className="nm-sidebar sticky top-0 hidden h-screen w-64 shrink-0 p-4 lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile 分组抽屉 */}
      {mobileMenuOpen ? (
        <div
          role="presentation"
          className="fixed inset-0 z-40 bg-black/55 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setMobileMenuOpen(false);
          }}
        >
          <aside
            role="presentation"
            className="nm-sidebar h-full w-72 p-4"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {sidebarContent}
          </aside>
        </div>
      ) : null}

      {/* 右侧主画布 */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="nm-topbar sticky top-0 z-20 flex h-14 items-center justify-between gap-2 px-3 sm:gap-3 sm:px-4 lg:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-2.5">
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0 lg:hidden"
              aria-label="打开分组导航"
              onClick={() => setMobileMenuOpen(true)}
            >
              <Menu className="h-4 w-4 stroke-[1.5]" />
            </Button>
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              className="flex h-9 min-w-0 flex-1 max-w-md cursor-pointer items-center justify-between gap-2 overflow-hidden rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] px-2.5 text-xs text-[var(--nm-text-3)] transition-colors hover:border-[var(--nm-border-strong)] sm:px-3"
            >
              <span className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
                <Search className="h-3.5 w-3.5 shrink-0 stroke-[1.5]" />
                <span className="truncate sm:hidden">搜索书签...</span>
                <span className="hidden truncate sm:inline">
                  搜索书签、拼音首字母、@分组、#标签...
                </span>
              </span>
              <Keycap className="hidden shrink-0 sm:inline-flex">⌘K</Keycap>
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {effectiveOwnerView ? (
              <Button
                variant={showSwitchboard ? 'accent' : 'secondary'}
                size="icon"
                className="nm-tip"
                data-tip={showSwitchboard ? '隐藏顶部仪表条' : '显示顶部仪表条'}
                aria-label={showSwitchboard ? '隐藏顶部仪表条' : '显示顶部仪表条'}
                onClick={toggleSwitchboard}
              >
                <Rows2 className="h-4 w-4 stroke-[1.5]" />
              </Button>
            ) : null}

            {effectiveOwnerView ? (
              <Button
                variant={batchMode ? 'accent' : 'secondary'}
                size="icon"
                className="nm-tip"
                data-tip={batchMode ? '退出批量多选' : '批量管理书签'}
                aria-label={batchMode ? '退出批量多选' : '批量管理书签'}
                onClick={() => {
                  setBatchMode(!batchMode);
                  setSelectedIds([]);
                }}
              >
                <CheckSquare className="h-4 w-4 stroke-[1.5]" />
              </Button>
            ) : null}

            <ThemeSwitcher />

            {/* 登录后右上角账户图标（纯图标 32x32，悬停展示账户与入口说明） */}
            {isLoggedOwner ? (
              <Link
                to="/admin"
                data-tip={`账户：${authQuery.data?.user?.username ?? 'Admin'}（进入管理台）`}
                data-tip-align="end"
                aria-label={`当前账户：${authQuery.data?.user?.username ?? '管理员'}，进入管理控制台`}
                className="nm-tip flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--nm-border)] bg-[var(--nm-surface)] text-xs font-semibold text-[var(--nm-accent-ink)] transition-colors duration-[180ms] hover:border-[var(--nm-border-strong)] hover:bg-[var(--nm-raised)] font-mono-num"
              >
                {(authQuery.data?.user?.username ?? 'A').slice(0, 1).toUpperCase()}
              </Link>
            ) : (
              <Link
                to="/login"
                data-tip="管理员登录"
                data-tip-align="end"
                aria-label="管理员登录"
                className="nm-tip inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] text-[var(--nm-text)] transition-colors duration-[180ms] hover:border-[var(--nm-border-strong)]"
              >
                <LogIn className="h-4 w-4 stroke-[1.5]" />
              </Link>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 lg:p-6">
          {!isOnline ? (
            <div className="nm-panel mb-4 flex items-center gap-2 rounded-xl border-[var(--nm-warning)] px-4 py-2 text-xs text-[var(--nm-warning)]">
              <WifiOff className="h-3.5 w-3.5 stroke-[1.5]" />
              <span>当前处于离线只读模式，正在展示本地 IndexedDB 缓存的书签索引。</span>
            </div>
          ) : null}

          {effectiveOwnerView && showSwitchboard && (appearance?.showSwitchboard ?? true) ? (
            <SwitchboardStrip
              monitoredCount={monitoredCount}
              weatherCity={appearance?.weatherCity}
            />
          ) : null}

          {/* 批量操作条 */}
          {batchMode && effectiveOwnerView ? (
            <div className="nm-panel mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-xs">
              <span className="font-medium text-[var(--nm-text)]">
                已选择 <span className="font-mono-num">{selectedIds.length}</span> 条书签
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={batchTargetGroup}
                  onChange={(e) => setBatchTargetGroup(e.target.value)}
                  className="h-8 w-36 text-xs"
                >
                  <option value="">移至杂物箱</option>
                  {activeGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </Select>
                <Button
                  size="md"
                  className="text-xs"
                  disabled={selectedIds.length === 0}
                  onClick={() =>
                    batchMutation.mutate({
                      bookmarkIds: selectedIds,
                      action: 'move_group',
                      groupId: batchTargetGroup || null,
                    })
                  }
                >
                  移动分组
                </Button>
                <Button
                  size="md"
                  className="text-xs"
                  disabled={selectedIds.length === 0}
                  onClick={() =>
                    batchMutation.mutate({
                      bookmarkIds: selectedIds,
                      action: 'set_visibility',
                      visibility: 'public',
                    })
                  }
                >
                  设为公开
                </Button>
                <Button
                  size="md"
                  className="text-xs"
                  disabled={selectedIds.length === 0}
                  onClick={() =>
                    batchMutation.mutate({
                      bookmarkIds: selectedIds,
                      action: 'set_visibility',
                      visibility: 'private',
                    })
                  }
                >
                  设为私密
                </Button>
                <Button
                  size="md"
                  className="text-xs"
                  disabled={selectedIds.length === 0}
                  onClick={() =>
                    batchMutation.mutate({
                      bookmarkIds: selectedIds,
                      action: 'soft_delete',
                    })
                  }
                >
                  <Trash2 className="h-3.5 w-3.5 stroke-[1.5]" />
                  移入回收站
                </Button>
              </div>
            </div>
          ) : null}

          {selectedGroupId === 'all' && !selectedTag && pinnedBookmarks.length > 0 ? (
            <section className="mb-7">
              <div className="mb-3 flex items-center gap-2 text-xs font-medium text-[var(--nm-text-2)]">
                <Pin className="h-3.5 w-3.5 stroke-[1.5] text-[var(--nm-accent)]" />
                <span>置顶启动台</span>
                <span className="text-[var(--nm-text-3)] font-mono-num">
                  ({pinnedBookmarks.length})
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-9">
                {pinnedBookmarks.map((bm, i) => (
                  <BookmarkIndexCard
                    key={`pin-${bm.id}`}
                    item={bm}
                    index={i}
                    viewMode="compact"
                    layout="pinned-tile"
                    activeRoute={activeRoute}
                    isOwnerView={effectiveOwnerView}
                    openInNewTab={appearance?.openInNewTab ?? true}
                    onRecordClick={recordClick}
                    onEdit={(id) => {
                      setEditingBookmarkId(id);
                      setDrawerOpen(true);
                    }}
                    onTogglePin={(id, nextPinned) =>
                      togglePinMutation.mutate({ id, isPinned: nextPinned })
                    }
                  />
                ))}
              </div>
            </section>
          ) : null}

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
                    {/* 移动端紧凑切换：单按钮切换按分类/平铺 + 单胶囊循环切换 4/8/12，确保与标题单行对齐 */}
                    <button
                      type="button"
                      data-tip={
                        groupByCategory
                          ? '当前按分类展示，点击切换平铺'
                          : '当前平铺展示，点击按分类展示'
                      }
                      aria-label={groupByCategory ? '切换为平铺展示' : '切换为按分类展示'}
                      onClick={() => setGroupByCategory((v) => !v)}
                      className={`nm-tip inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border transition-colors duration-[180ms] md:hidden ${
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
                        className="nm-tip inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] px-2 text-xs font-medium text-[var(--nm-text-2)] font-mono-num transition-colors duration-[180ms] hover:text-[var(--nm-text)] md:hidden"
                      >
                        <SlidersHorizontal className="h-3 w-3 stroke-[1.5] text-[var(--nm-text-3)]" />
                        <span>{perCategoryLimit}</span>
                      </button>
                    ) : null}

                    {/* 桌面端完整分段切换 */}
                    <div className="hidden h-8 items-center gap-0.5 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] p-0.5 md:inline-flex">
                      <button
                        type="button"
                        data-tip="按分类排序展示"
                        aria-label="按分类排序展示"
                        onClick={() => setGroupByCategory(true)}
                        className={`nm-tip inline-flex h-full w-8 cursor-pointer items-center justify-center rounded-[6px] transition-colors duration-[180ms] ${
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
                        className={`nm-tip inline-flex h-full w-8 cursor-pointer items-center justify-center rounded-[6px] transition-colors duration-[180ms] ${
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
                          aria-label="每个分类默认展示数量"
                          className="nm-tip inline-flex h-full w-7 items-center justify-center text-[var(--nm-text-3)]"
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5 stroke-[1.5]" />
                        </span>
                        {[4, 8, 12].map((cap) => (
                          <button
                            key={cap}
                            type="button"
                            data-tip={`每类默认展示 ${cap} 条`}
                            aria-label={`每类默认展示 ${cap} 条`}
                            onClick={() => setPerCategoryLimit(cap)}
                            className={`nm-tip inline-flex h-full w-7 cursor-pointer items-center justify-center rounded-[6px] text-xs font-medium leading-none font-mono-num transition-colors duration-[180ms] ${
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

                {/* 视图切换：移动端单按钮切换宫格磁贴/列表；桌面端保留 卡片 / 图标墙 / 列表 */}
                {selectedGroupId !== 'pinned' ? (
                  <>
                    <button
                      type="button"
                      data-tip={viewMode === 'list' ? '切换为宫格卡片视图' : '切换为列表视图'}
                      aria-label={viewMode === 'list' ? '切换为宫格卡片视图' : '切换为列表视图'}
                      onClick={() => setViewMode(viewMode === 'list' ? 'card' : 'list')}
                      className="nm-tip inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] text-[var(--nm-text-2)] transition-colors duration-[180ms] hover:text-[var(--nm-text)] md:hidden"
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
                        className={`nm-tip inline-flex h-full w-8 cursor-pointer items-center justify-center rounded-[6px] transition-colors duration-[180ms] ${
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
                        className={`nm-tip inline-flex h-full w-8 cursor-pointer items-center justify-center rounded-[6px] transition-colors duration-[180ms] ${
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
                        className={`nm-tip inline-flex h-full w-8 cursor-pointer items-center justify-center rounded-[6px] transition-colors duration-[180ms] ${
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
                  aria-label={showTagBar ? '收起标签筛选条' : '展开标签筛选条'}
                  onClick={() => setShowTagBar((v) => !v)}
                >
                  <Tag className="h-4 w-4 stroke-[1.5]" />
                </Button>

                {effectiveOwnerView ? (
                  <Button
                    variant="secondary"
                    size="icon"
                    className="nm-tip"
                    data-tip="添加书签"
                    data-tip-align="end"
                    aria-label="添加书签"
                    onClick={() => openCreateDrawer()}
                  >
                    <Plus className="h-4 w-4 stroke-[1.5]" />
                  </Button>
                ) : null}
              </div>
            </div>

            {/* 一级分类下存在二级子分类时，在书签列表上方展示二级分类名称快捷切换条 */}
            {activeGroupHierarchy ? (
              <div className="mb-4 flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--nm-border)] bg-[var(--nm-surface)] px-3 py-2">
                <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--nm-text-3)]">
                  {activeGroupHierarchy.parent.icon ? (
                    <Icon
                      icon={activeGroupHierarchy.parent.icon}
                      className="h-3.5 w-3.5 shrink-0"
                    />
                  ) : (
                    <Folder className="h-3.5 w-3.5 shrink-0 stroke-[1.5]" />
                  )}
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
                      activeBookmarks.filter((b) => {
                        if (b.groupId === activeGroupHierarchy.parent.id) return true;
                        return activeGroupHierarchy.subs.some((s) => s.id === b.groupId);
                      }).length
                    }
                  </span>
                </button>
                {activeGroupHierarchy.subs.map((sub) => {
                  const subCount = activeBookmarks.filter((b) => b.groupId === sub.id).length;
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
                      {sub.icon ? (
                        <Icon icon={sub.icon} className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <Folder className="h-3 w-3 shrink-0 stroke-[1.5] opacity-75" />
                      )}
                      <span>{sub.name}</span>
                      <span className="text-[11px] opacity-75 font-mono-num">{subCount}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {/* 首页主区域标签快捷筛选与新建入口（PC 与移动端统一默认最多两排，超出可展开） */}
            {showTagBar ? (
              <div className="mb-4 rounded-xl border border-[var(--nm-border)] bg-[var(--nm-surface)] px-3 py-2">
                <div className="flex items-start justify-between gap-2">
                  <div
                    ref={tagBarListRef}
                    className={`flex min-w-0 flex-1 flex-wrap items-center gap-1.5 ${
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
                      className={`inline-flex h-6 cursor-pointer items-center rounded-md px-2 text-xs font-medium transition-colors duration-[180ms] ${
                        selectedTag === null
                          ? 'bg-[var(--nm-accent-soft)] text-[var(--nm-accent-ink)]'
                          : 'bg-[var(--nm-raised)] text-[var(--nm-text-2)] hover:text-[var(--nm-text)]'
                      }`}
                    >
                      全部
                    </button>

                    {scopedTags.length > 0 ? (
                      scopedTags.map((t) => {
                        const isSelected = selectedTag === t.name;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setSelectedTag(isSelected ? null : t.name)}
                            className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border px-2 text-xs transition-colors duration-[180ms] ${
                              isSelected
                                ? 'border-[var(--nm-accent)]/40 bg-[var(--nm-accent-soft)] font-medium text-[var(--nm-accent-ink)]'
                                : 'border-transparent bg-[var(--nm-raised)]/80 text-[var(--nm-text-2)] hover:border-[var(--nm-border-strong)] hover:text-[var(--nm-text)]'
                            }`}
                          >
                            <span>#{t.name}</span>
                            <span className="text-[10px] opacity-65 font-mono-num">{t.count}</span>
                          </button>
                        );
                      })
                    ) : (
                      <span className="text-xs text-[var(--nm-text-3)]">
                        {selectedGroupId === 'all'
                          ? '暂无标签，可在右侧快速新建或在编辑书签时添加'
                          : '当前分类下的书签暂无标签'}
                      </span>
                    )}
                  </div>

                  {effectiveOwnerView ? (
                    <div className="flex shrink-0 items-center gap-1.5">
                      {creatingTagInline ? (
                        <form
                          className="flex items-center gap-1.5"
                          onSubmit={(e) => {
                            e.preventDefault();
                            const clean = newTagDraft.trim().replace(/^#/, '');
                            if (clean) createTagMutation.mutate(clean);
                          }}
                        >
                          <input
                            type="text"
                            value={newTagDraft}
                            onChange={(e) => setNewTagDraft(e.target.value)}
                            placeholder="输入标签名回车"
                            className="h-7 w-28 rounded-md border border-[var(--nm-border-strong)] bg-[var(--nm-raised)] px-2 text-xs text-[var(--nm-text)] outline-none focus:border-[var(--nm-accent)] sm:w-32"
                          />
                          <button
                            type="submit"
                            disabled={!newTagDraft.trim() || createTagMutation.isPending}
                            data-tip="确认新建标签"
                            aria-label="确认新建标签"
                            className="nm-tip inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md bg-[var(--nm-cta-bg)] text-[var(--nm-cta-text)] disabled:opacity-50"
                          >
                            <Plus className="h-3.5 w-3.5 stroke-[1.5]" />
                          </button>
                          <button
                            type="button"
                            data-tip="取消"
                            aria-label="取消"
                            onClick={() => {
                              setCreatingTagInline(false);
                              setNewTagDraft('');
                            }}
                            className="nm-tip inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-[var(--nm-border)] bg-[var(--nm-raised)] text-[var(--nm-text-2)] hover:text-[var(--nm-text)]"
                          >
                            <X className="h-3.5 w-3.5 stroke-[1.5]" />
                          </button>
                        </form>
                      ) : (
                        <button
                          type="button"
                          data-tip="快速新建标签"
                          aria-label="快速新建标签"
                          onClick={() => setCreatingTagInline(true)}
                          className="nm-tip inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-[var(--nm-border)] bg-[var(--nm-raised)] text-[var(--nm-text-2)] transition-colors duration-[180ms] hover:border-[var(--nm-border-strong)] hover:text-[var(--nm-text)]"
                        >
                          <Plus className="h-3.5 w-3.5 stroke-[1.5]" />
                        </button>
                      )}

                      <Link
                        to="/admin?tab=tags"
                        data-tip="管理全部标签"
                        data-tip-align="end"
                        aria-label="管理全部标签"
                        className="nm-tip inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--nm-border)] bg-[var(--nm-raised)] text-[var(--nm-text-2)] transition-colors duration-[180ms] hover:border-[var(--nm-border-strong)] hover:text-[var(--nm-text)]"
                      >
                        <Tags className="h-3.5 w-3.5 stroke-[1.5]" />
                      </Link>
                    </div>
                  ) : null}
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
                当前筛选条件下暂无可见书签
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
                              data-tip={
                                isExpanded
                                  ? `收起「${section.title}」`
                                  : `展开其余 ${hiddenCount} 条书签`
                              }
                              aria-label={
                                isExpanded
                                  ? `收起 ${section.title}`
                                  : `查看更多，展开 ${section.title} 其余 ${hiddenCount} 条书签`
                              }
                              onClick={() =>
                                setExpandedCategories((prev) => ({
                                  ...prev,
                                  [section.id]: !isExpanded,
                                }))
                              }
                              className="nm-tip inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-[var(--nm-accent)]/35 bg-[var(--nm-accent-soft)] text-[var(--nm-accent-ink)] transition-colors duration-[180ms] hover:border-[var(--nm-accent)]"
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
                            data-tip-align={effectiveOwnerView ? undefined : 'end'}
                            aria-label={`仅看 ${section.title}`}
                            onClick={() => {
                              if (section.groupId === null) {
                                setExpandedGroupId(null);
                                setSelectedGroupId('inbox');
                                return;
                              }
                              const targetGrp = activeGroups.find((g) => g.id === section.groupId);
                              if (targetGrp?.parentId) {
                                setExpandedGroupId(targetGrp.parentId);
                              } else if ((childrenByParent.get(section.groupId) ?? []).length > 0) {
                                setExpandedGroupId(section.groupId);
                              } else {
                                setExpandedGroupId(null);
                              }
                              setSelectedGroupId(section.groupId);
                            }}
                            className="nm-tip inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-[var(--nm-border)] bg-[var(--nm-surface)] text-[var(--nm-text-2)] transition-colors duration-[180ms] hover:border-[var(--nm-border-strong)] hover:text-[var(--nm-text)]"
                          >
                            <FolderOpen className="h-3.5 w-3.5 stroke-[1.5]" />
                          </button>
                          {effectiveOwnerView ? (
                            <button
                              type="button"
                              data-tip={`添加书签到「${section.title}」`}
                              data-tip-align="end"
                              aria-label={`添加书签到 ${section.title}`}
                              onClick={() => openCreateDrawer(section.groupId)}
                              className="nm-tip inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-[var(--nm-border)] bg-[var(--nm-surface)] text-[var(--nm-text-2)] transition-colors duration-[180ms] hover:border-[var(--nm-border-strong)] hover:text-[var(--nm-text)]"
                            >
                              <Plus className="h-3.5 w-3.5 stroke-[1.5]" />
                            </button>
                          ) : null}
                        </div>
                      </div>

                      <DndContext
                        sensors={sensors}
                        collisionDetection={closestCenter}
                        onDragEnd={(event) => handleReorderWithinList(section.items, event)}
                      >
                        <SortableContext
                          items={visibleItems.map((b) => b.id)}
                          strategy={rectSortingStrategy}
                        >
                          <div
                            className={
                              viewMode === 'list'
                                ? 'flex flex-col gap-2'
                                : viewMode === 'compact'
                                  ? 'grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-4 xl:grid-cols-6'
                                  : 'grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-2 md:gap-3 lg:grid-cols-3 xl:grid-cols-4'
                            }
                          >
                            {visibleItems.map((bm, idx) => (
                              <BookmarkIndexCard
                                key={bm.id}
                                item={bm}
                                index={idx}
                                viewMode={viewMode}
                                layout={useMobileTileLayout ? 'pinned-tile' : 'default'}
                                activeRoute={activeRoute}
                                isOwnerView={effectiveOwnerView}
                                sortable={effectiveOwnerView}
                                batchMode={batchMode}
                                selected={selectedIds.includes(bm.id)}
                                routeFlash={routeFlash}
                                openInNewTab={appearance?.openInNewTab ?? true}
                                onToggleSelect={(id) =>
                                  setSelectedIds((prev) =>
                                    prev.includes(id)
                                      ? prev.filter((x) => x !== id)
                                      : [...prev, id],
                                  )
                                }
                                onRecordClick={recordClick}
                                onEdit={(id) => {
                                  setEditingBookmarkId(id);
                                  setDrawerOpen(true);
                                }}
                                onTogglePin={(id, nextPinned) =>
                                  togglePinMutation.mutate({ id, isPinned: nextPinned })
                                }
                                onDelete={(id) => deleteBookmarkMutation.mutate(id)}
                              />
                            ))}
                          </div>
                        </SortableContext>
                      </DndContext>

                      {hiddenCount > 0 && !isExpanded ? (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCategories((prev) => ({ ...prev, [section.id]: true }))
                          }
                          className="flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-[var(--nm-border)] bg-[var(--nm-surface)]/60 text-xs text-[var(--nm-text-2)] transition-colors duration-[180ms] hover:border-[var(--nm-border-strong)] hover:bg-[var(--nm-raised)]/60 hover:text-[var(--nm-text)]"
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
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleDragEnd}
              >
                <SortableContext
                  items={filteredBookmarks.map((b) => b.id)}
                  strategy={rectSortingStrategy}
                >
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
                    {filteredBookmarks.map((bm, idx) => (
                      <BookmarkIndexCard
                        key={bm.id}
                        item={bm}
                        index={idx}
                        viewMode={viewMode}
                        layout={
                          selectedGroupId === 'pinned' || useMobileTileLayout
                            ? 'pinned-tile'
                            : 'default'
                        }
                        activeRoute={activeRoute}
                        isOwnerView={effectiveOwnerView}
                        sortable={effectiveOwnerView}
                        batchMode={batchMode}
                        selected={selectedIds.includes(bm.id)}
                        routeFlash={routeFlash}
                        openInNewTab={appearance?.openInNewTab ?? true}
                        onToggleSelect={(id) =>
                          setSelectedIds((prev) =>
                            prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
                          )
                        }
                        onRecordClick={recordClick}
                        onEdit={(id) => {
                          setEditingBookmarkId(id);
                          setDrawerOpen(true);
                        }}
                        onTogglePin={(id, nextPinned) =>
                          togglePinMutation.mutate({ id, isPinned: nextPinned })
                        }
                        onDelete={(id) => deleteBookmarkMutation.mutate(id)}
                      />
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
            )}
          </section>
        </main>

        {/* 右侧画布固定底部栏：仅桌面端展示，移动端不显示以释放可视空间 */}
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
                  className="transition-colors duration-[180ms] hover:text-[var(--nm-text)] font-mono-num"
                >
                  {siteConfig.icpNumber.trim()}
                </a>
              </>
            ) : null}
          </div>
        </footer>
      </div>

      {/* Mobile 底部精简操作栏 (<768px: PRD 3.1.1) */}
      <nav
        aria-label="移动端快捷操作栏"
        className="nm-topbar fixed inset-x-0 bottom-0 z-30 flex h-14 items-center justify-around border-b-0 border-t border-[var(--nm-border)] lg:hidden"
      >
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="flex cursor-pointer flex-col items-center gap-0.5 text-[11px] text-[var(--nm-text-2)]"
        >
          <Folder className="h-4 w-4 stroke-[1.5]" />
          <span>分组</span>
        </button>
        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className="flex cursor-pointer flex-col items-center gap-0.5 text-[11px] text-[var(--nm-text-2)]"
        >
          <Search className="h-4 w-4 stroke-[1.5]" />
          <span>搜索</span>
        </button>
        {effectiveOwnerView ? (
          <button
            type="button"
            onClick={() => openCreateDrawer()}
            className="flex cursor-pointer flex-col items-center gap-0.5 text-[11px] text-[var(--nm-accent-ink)]"
          >
            <Plus className="h-4 w-4 stroke-[1.5]" />
            <span>添加</span>
          </button>
        ) : null}
        <Link
          to={isLoggedOwner ? '/admin' : '/login'}
          className="flex flex-col items-center gap-0.5 text-[11px] text-[var(--nm-text-2)]"
        >
          {isLoggedOwner ? (
            <Settings className="h-4 w-4 stroke-[1.5]" />
          ) : (
            <LogIn className="h-4 w-4 stroke-[1.5]" />
          )}
          <span>{isLoggedOwner ? '管理台' : '登录'}</span>
        </Link>
      </nav>

      {/* 新增/编辑书签侧边抽屉与新建分组弹窗 */}
      {effectiveOwnerView ? (
        <>
          <BookmarkDrawer
            open={drawerOpen}
            onOpenChange={setDrawerOpen}
            editingBookmark={editingBookmark}
            defaultGroupId={drawerDefaultGroupId}
            groups={workspaceQuery.data?.groups ?? []}
            existingTags={workspaceQuery.data?.tags ?? []}
          />
          <GroupModal
            open={groupModalOpen}
            onOpenChange={setGroupModalOpen}
            editingGroup={editingGroup}
            topLevelGroups={(workspaceQuery.data?.groups ?? []).filter((g) => g.parentId === null)}
          />
        </>
      ) : null}

      <CommandPalette
        bookmarks={searchableBookmarks}
        engines={publicBootstrapQuery.data?.searchEngines}
        isOwnerView={effectiveOwnerView}
        onRecordClick={recordClick}
      />

      {/* 浏览器扩展安装与下载地址指引弹窗（当后台尚未配置外链下载地址时展示） */}
      <Dialog open={extGuideOpen} onOpenChange={setExtGuideOpen}>
        <DialogContent
          title="NaviMark 浏览器扩展（Chrome / Edge MV3）"
          description="支持一键收藏当前网页、AI 自动补全、全窗口多标签页一键收纳与双向增量同步"
        >
          <div className="space-y-3 text-xs text-[var(--nm-text-2)]">
            <div className="rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)]/50 p-3 space-y-1.5">
              <div className="font-medium text-[var(--nm-text)]">
                本地加载构建产物（开发者模式）
              </div>
              <ol className="list-decimal space-y-1 pl-4 leading-relaxed">
                <li>
                  在项目根目录执行{' '}
                  <code className="rounded bg-[var(--nm-surface)] px-1.5 py-0.5 font-mono-num text-[11px] text-[var(--nm-text)]">
                    pnpm --filter @navimark/extension build
                  </code>
                </li>
                <li>
                  打开 Chrome / Edge 扩展管理页（
                  <code className="rounded bg-[var(--nm-surface)] px-1.5 py-0.5 font-mono-num text-[11px]">
                    chrome://extensions
                  </code>
                  ），开启右上角「开发者模式」
                </li>
                <li>
                  点击「加载已解压的扩展程序」，选择{' '}
                  <code className="rounded bg-[var(--nm-surface)] px-1.5 py-0.5 font-mono-num text-[11px]">
                    apps/extension/.output/chrome-mv3
                  </code>
                </li>
              </ol>
            </div>
            <p className="text-[11px] text-[var(--nm-text-3)]">
              提示：如果你已将扩展包发布至 Chrome 商店、GitHub Releases
              或自托管网盘，可在后台配置直达下载链接，配置后点击「下载浏览器扩展」将直接跳转下载。
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              {isLoggedOwner ? (
                <Link
                  to="/admin?tab=site"
                  onClick={() => setExtGuideOpen(false)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] px-3 text-xs font-medium text-[var(--nm-text)] hover:border-[var(--nm-border-strong)]"
                >
                  去配置扩展下载地址
                </Link>
              ) : null}
              <Button variant="primary" size="md" onClick={() => setExtGuideOpen(false)}>
                知道了
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SidebarButton({
  navId,
  active,
  onClick,
  icon,
  label,
  count,
}: {
  navId: string;
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  count: number;
}) {
  return (
    <button
      type="button"
      data-nav-id={navId}
      onClick={onClick}
      className={`relative z-10 flex h-8 w-full cursor-pointer items-center justify-between rounded-lg px-2.5 text-[13px] transition-colors duration-[180ms] ${
        active
          ? 'font-medium text-[var(--nm-text)]'
          : 'text-[var(--nm-text-2)] hover:bg-[var(--nm-raised)]/55 hover:text-[var(--nm-text)]'
      }`}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span
          className={`transition-colors duration-[180ms] ${
            active ? 'text-[var(--nm-accent-ink)]' : 'text-[var(--nm-text-3)]'
          }`}
        >
          {icon}
        </span>
        <span className="truncate">{label}</span>
      </span>
      <span
        className={`inline-flex h-5 min-w-[22px] shrink-0 items-center justify-center rounded-md border px-1.5 text-[11px] leading-none font-mono-num transition-colors duration-[180ms] ${
          active
            ? 'border-[var(--nm-accent)]/35 bg-[var(--nm-surface)]/80 text-[var(--nm-accent-ink)]'
            : 'border-[var(--nm-border)] bg-[var(--nm-surface)]/60 text-[var(--nm-text-3)]'
        }`}
      >
        {count}
      </span>
    </button>
  );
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
