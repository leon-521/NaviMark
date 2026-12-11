import { Icon } from '@iconify/react';
import {
  type PrivateBookmarkDTO,
  type PrivateGroupDTO,
  type TagDTO,
  sanitizeHttpUrl,
} from '@navimark/shared';
import { Badge, Button, Dialog, DialogContent } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowRight,
  ArrowUpCircle,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  ExternalLink,
  FolderTree,
  Github,
  Globe,
  HardDrive,
  ImageDown,
  Inbox,
  Loader2,
  MousePointerClick,
  Network,
  Palette,
  Pin,
  Plus,
  RefreshCw,
  ScrollText,
  Shield,
  Tags,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest } from '../../../lib/api-client.js';
import { BookmarkDrawer } from '../../bookmarks/bookmark-drawer.js';

export type OverviewTargetTab =
  | 'overview'
  | 'bookmarks'
  | 'groups'
  | 'tags'
  | 'governance'
  | 'site'
  | 'appearance'
  | 'engines'
  | 'homelab'
  | 'ai'
  | 'security'
  | 'logs';

interface WorkspaceBootstrapPayload {
  groups: PrivateGroupDTO[];
  bookmarks: PrivateBookmarkDTO[];
  tags: TagDTO[];
}

interface BackupSnapshotItem {
  filename: string;
  sizeBytes: number;
  createdAt: string;
}

interface UpgradeRuntimeState {
  status: 'idle' | 'running' | 'unchanged' | 'failed';
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
}

interface AppVersionInfo {
  projectName: string;
  repoSlug: string;
  repoUrl: string;
  currentVersion: string;
  latestVersion: string | null;
  hasUpdate: boolean;
  releaseUrl: string | null;
  checkedAt: string;
  checkError: string | null;
  upgradeConfigured: boolean;
  bootId?: string;
  upgradeState?: UpgradeRuntimeState;
}

interface UpgradeTriggerResponse {
  status: 'triggered' | 'upgrading';
  currentVersion: string;
  bootId?: string;
  backup: BackupSnapshotItem | null;
}

type UpgradePhase = 'idle' | 'triggering' | 'restarting' | 'succeeded' | 'timeout' | 'error';

const AUTO_UPGRADE_SETUP_CMD = `# 1) 在 .env 中追加内网升级执行器配置（令牌请替换为随机字符串）
UPGRADE_WEBHOOK_URL=http://watchtower:8080/v1/update
UPGRADE_WEBHOOK_TOKEN=replace-with-strong-random-token

# 2) 启动 NaviMark 与内网 Watchtower 升级执行器
docker compose -f docker/docker-compose.yml --profile auto-upgrade up -d`;

const MANUAL_UPGRADE_CMD =
  'docker compose -f docker/docker-compose.yml pull navimark && docker compose -f docker/docker-compose.yml up -d navimark';

type FeedTab = 'popular' | 'recent' | 'health';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatElapsed(sec: number): string {
  if (sec < 60) return `${sec} 秒`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${min} 分 ${rem} 秒`;
}

export function OverviewPanel({
  onNavigateTab,
}: {
  onNavigateTab: (tab: OverviewTargetTab, sub?: string) => void;
}) {
  const queryClient = useQueryClient();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [feedTab, setFeedTab] = useState<FeedTab>('popular');
  const [notice, setNotice] = useState<string | null>(null);
  const [upgradeDialogOpen, setUpgradeDialogOpen] = useState(false);
  const [upgradePhase, setUpgradePhase] = useState<UpgradePhase>('idle');
  const [upgradeMessage, setUpgradeMessage] = useState<string | null>(null);
  const [upgradeBackupName, setUpgradeBackupName] = useState<string | null>(null);
  const [upgradeElapsedSec, setUpgradeElapsedSec] = useState(0);
  const [copiedKey, setCopiedKey] = useState<'auto' | 'manual' | null>(null);
  const pollTimeoutRef = useRef<number | null>(null);
  const elapsedIntervalRef = useRef<number | null>(null);

  const stopUpgradeTimers = useCallback(() => {
    if (pollTimeoutRef.current !== null) {
      window.clearTimeout(pollTimeoutRef.current);
      pollTimeoutRef.current = null;
    }
    if (elapsedIntervalRef.current !== null) {
      window.clearInterval(elapsedIntervalRef.current);
      elapsedIntervalRef.current = null;
    }
  }, []);

  useEffect(() => () => stopUpgradeTimers(), [stopUpgradeTimers]);

  const bootstrapQuery = useQuery({
    queryKey: ['workspace-bootstrap'],
    queryFn: () => apiRequest<WorkspaceBootstrapPayload>('/api/v1/workspace/bootstrap'),
  });

  const trashQuery = useQuery({
    queryKey: ['admin-trash'],
    queryFn: () => apiRequest<PrivateBookmarkDTO[]>('/api/v1/workspace/bookmarks?trash=true'),
  });

  const backupsQuery = useQuery({
    queryKey: ['admin-backups'],
    queryFn: () => apiRequest<BackupSnapshotItem[]>('/api/v1/backups'),
  });

  const aiStatusQuery = useQuery({
    queryKey: ['ai-status'],
    queryFn: () => apiRequest<{ configured: boolean; model?: string }>('/api/v1/ai/status'),
    staleTime: 60_000,
  });

  const versionQuery = useQuery({
    queryKey: ['admin-app-version'],
    queryFn: () => apiRequest<AppVersionInfo>('/api/v1/ops/version'),
    staleTime: 10 * 60_000,
  });

  const checkVersionMutation = useMutation({
    mutationFn: () => apiRequest<AppVersionInfo>('/api/v1/ops/version?refresh=1'),
    onSuccess: (fresh) => {
      queryClient.setQueryData(['admin-app-version'], fresh);
    },
  });

  const startUpgradePolling = useCallback(
    (previousVersion: string, previousBootId?: string) => {
      stopUpgradeTimers();
      const startedAt = Date.now();
      let sawDisconnect = false;

      setUpgradeElapsedSec(0);
      elapsedIntervalRef.current = window.setInterval(() => {
        setUpgradeElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
      }, 1000);

      const poll = async () => {
        const elapsed = Date.now() - startedAt;
        if (elapsed >= 600_000) {
          stopUpgradeTimers();
          setUpgradePhase('timeout');
          setUpgradeMessage(
            '等待容器重启超时（已超过 10 分钟）。新镜像可能仍在拉取中或拉取受阻，请稍后手动刷新页面或查看 Watchtower 容器日志。',
          );
          return;
        }

        try {
          // 轮询使用 localOnly=1，仅检测本地容器版本/启动标识与执行器状态，避免高频消耗 GitHub API 限额
          const fresh = await apiRequest<AppVersionInfo>('/api/v1/ops/version?localOnly=1');
          const versionChanged = fresh.currentVersion !== previousVersion;
          const bootChanged = Boolean(
            previousBootId && fresh.bootId && fresh.bootId !== previousBootId,
          );
          if (versionChanged || bootChanged || (sawDisconnect && !fresh.hasUpdate)) {
            stopUpgradeTimers();
            void queryClient.invalidateQueries({ queryKey: ['admin-app-version'] });
            setUpgradePhase('succeeded');
            setUpgradeMessage(
              versionChanged
                ? `已成功升级至 v${fresh.currentVersion}，即将自动刷新管理后台…`
                : `容器已重建恢复（当前 v${fresh.currentVersion}），即将自动刷新管理后台…`,
            );
            window.setTimeout(() => {
              window.location.reload();
            }, 1600);
            return;
          }
          if (fresh.upgradeState?.status === 'failed') {
            stopUpgradeTimers();
            setUpgradePhase('error');
            setUpgradeMessage(
              fresh.upgradeState.error ?? '升级执行器报告失败，请查看 Watchtower 容器日志。',
            );
            return;
          }
          if (fresh.upgradeState?.status === 'unchanged') {
            stopUpgradeTimers();
            setUpgradePhase('timeout');
            setUpgradeMessage(
              fresh.upgradeState.error ??
                '升级执行器已完成镜像检查，但容器未发生重启（可能远端新镜像仍在构建推送中，请稍后重试）。',
            );
            return;
          }
        } catch {
          // 容器重启切换期间接口短暂不可达属正常现象
          sawDisconnect = true;
        }

        pollTimeoutRef.current = window.setTimeout(() => {
          void poll();
        }, 4000);
      };

      // 预留 4 秒给 Watchtower 拉取并开始切换容器
      pollTimeoutRef.current = window.setTimeout(() => {
        void poll();
      }, 4000);
    },
    [queryClient, stopUpgradeTimers],
  );

  const triggerUpgradeMutation = useMutation({
    mutationFn: () =>
      apiRequest<UpgradeTriggerResponse>('/api/v1/ops/upgrade', {
        method: 'POST',
      }),
    onMutate: () => {
      stopUpgradeTimers();
      setUpgradePhase('triggering');
      setUpgradeBackupName(null);
      setUpgradeMessage('正在创建升级前 SQLite 热备份并通知内网升级执行器…');
    },
    onSuccess: (res) => {
      setUpgradeBackupName(res.backup?.filename ?? null);
      setUpgradePhase('restarting');
      setUpgradeMessage('升级指令已送达，正在拉取最新镜像并重建容器，页面将自动等待恢复…');
      void queryClient.invalidateQueries({ queryKey: ['admin-backups'] });
      startUpgradePolling(res.currentVersion, res.bootId ?? versionQuery.data?.bootId);
    },
    onError: (err) => {
      stopUpgradeTimers();
      setUpgradePhase('error');
      setUpgradeMessage(err instanceof Error ? err.message : '触发在线升级失败');
    },
  });

  const openUpgradeDialog = () => {
    if (upgradePhase !== 'triggering' && upgradePhase !== 'restarting') {
      setUpgradePhase('idle');
      setUpgradeMessage(null);
      setUpgradeBackupName(null);
      setUpgradeElapsedSec(0);
    }
    setUpgradeDialogOpen(true);
  };

  const handleCopySnippet = async (key: 'auto' | 'manual', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const triggerBackupMutation = useMutation({
    mutationFn: () =>
      apiRequest<BackupSnapshotItem>('/api/v1/backups/trigger', {
        method: 'POST',
      }),
    onSuccess: async (snapshot) => {
      setNotice(`已创建数据库快照 ${snapshot.filename}（${formatBytes(snapshot.sizeBytes)}）。`);
      await queryClient.invalidateQueries({ queryKey: ['admin-backups'] });
    },
    onError: (err) => {
      setNotice(err instanceof Error ? `备份失败：${err.message}` : '备份失败');
    },
  });

  const backfillIconsMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ totalCandidates: number; processed: number; updated: number; failed: number }>(
        '/api/v1/ops/favicons/backfill',
        {
          method: 'POST',
          body: JSON.stringify({ force: false }),
        },
      ),
    onSuccess: async (res) => {
      if (res.totalCandidates === 0) {
        setNotice('所有书签均已有本地图标，无需补全。');
      } else {
        setNotice(
          `图标补全完成：处理 ${res.processed} 条，成功 ${res.updated} 条${res.failed > 0 ? `，未获取 ${res.failed} 条` : ''}。`,
        );
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workspace-bootstrap'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-bookmarks'] }),
        queryClient.invalidateQueries({ queryKey: ['public-bootstrap'] }),
      ]);
    },
    onError: (err) => {
      setNotice(err instanceof Error ? `图标补全失败：${err.message}` : '图标补全失败');
    },
  });

  const groups = bootstrapQuery.data?.groups ?? [];
  const bookmarks = bootstrapQuery.data?.bookmarks ?? [];
  const tags = bootstrapQuery.data?.tags ?? [];
  const trashCount = trashQuery.data?.length ?? 0;
  const backups = backupsQuery.data ?? [];
  const latestBackup = backups[0] ?? null;

  const stats = useMemo(() => {
    const topGroups = groups
      .filter((g) => g.parentId === null)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const childGroups = groups.filter((g) => g.parentId !== null);
    const groupMap = new Map(groups.map((g) => [g.id, g]));

    let pinnedCount = 0;
    let privateCount = 0;
    let publicCount = 0;
    let lanCount = 0;
    let inboxCount = 0;
    let missingIconCount = 0;
    let missingDescCount = 0;
    let deadLinkCount = 0;
    let totalClicks = 0;
    let clickedBookmarks = 0;
    let healthEnabledCount = 0;
    let healthUpCount = 0;
    let healthIssueCount = 0;

    for (const bm of bookmarks) {
      if (bm.isPinned) pinnedCount += 1;
      if (bm.visibility === 'private') privateCount += 1;
      else if (bm.visibility === 'public') publicCount += 1;
      if (bm.urlLan) lanCount += 1;
      if (!bm.groupId) inboxCount += 1;
      if (
        bm.iconType !== 'upload' &&
        !(bm.iconType === 'fetched' && bm.iconValue?.startsWith('/assets/favicons/'))
      ) {
        missingIconCount += 1;
      }
      if (!bm.description?.trim()) missingDescCount += 1;
      if (bm.linkCheckStatus === 'dead' || bm.linkCheckStatus === 'redirect') {
        deadLinkCount += 1;
      }
      if (bm.clickCount > 0) {
        totalClicks += bm.clickCount;
        clickedBookmarks += 1;
      }
      if (bm.healthCheckEnabled) {
        healthEnabledCount += 1;
        if (bm.healthStatus === 'up') healthUpCount += 1;
        else if (bm.healthStatus === 'down' || bm.healthStatus === 'degraded') {
          healthIssueCount += 1;
        }
      }
    }

    // 按一级大类汇总书签分布（含归属于其子分类的书签）
    const countByTopId = new Map<string, number>();
    for (const bm of bookmarks) {
      if (!bm.groupId) continue;
      const g = groupMap.get(bm.groupId);
      if (!g) continue;
      const rootId = g.parentId ?? g.id;
      countByTopId.set(rootId, (countByTopId.get(rootId) ?? 0) + 1);
    }

    const distribution = topGroups.map((top) => ({
      id: top.id,
      name: top.name,
      subCount: childGroups.filter((c) => c.parentId === top.id).length,
      count: countByTopId.get(top.id) ?? 0,
      visibility: top.visibility,
    }));
    if (inboxCount > 0 || distribution.length === 0) {
      distribution.push({
        id: '__inbox__',
        name: '杂物箱（未分类）',
        subCount: 0,
        count: inboxCount,
        visibility: 'private',
      });
    }
    const maxDistCount = Math.max(1, ...distribution.map((d) => d.count));

    const popularBookmarks = [...bookmarks]
      .sort((a, b) => b.clickCount - a.clickCount || a.sortOrder - b.sortOrder)
      .slice(0, 6);

    const recentBookmarks = [...bookmarks]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 6);

    const healthBookmarks = bookmarks
      .filter((b) => b.healthCheckEnabled)
      .sort((a, b) => {
        const rank = (s: string) =>
          s === 'down' ? 0 : s === 'degraded' ? 1 : s === 'unknown' ? 2 : 3;
        return rank(a.healthStatus) - rank(b.healthStatus);
      })
      .slice(0, 6);

    return {
      topGroupCount: topGroups.length,
      childGroupCount: childGroups.length,
      groupMap,
      pinnedCount,
      privateCount,
      publicCount,
      lanCount,
      inboxCount,
      missingIconCount,
      missingDescCount,
      deadLinkCount,
      totalClicks,
      clickedBookmarks,
      healthEnabledCount,
      healthUpCount,
      healthIssueCount,
      distribution,
      maxDistCount,
      popularBookmarks,
      recentBookmarks,
      healthBookmarks,
    };
  }, [bookmarks, groups]);

  const orderedGroups = useMemo(() => {
    const byOrder = (a: PrivateGroupDTO, b: PrivateGroupDTO) =>
      a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'zh-CN');
    const tops = groups.filter((g) => g.parentId === null).sort(byOrder);
    const list: PrivateGroupDTO[] = [];
    for (const top of tops) {
      list.push(top);
      list.push(...groups.filter((g) => g.parentId === top.id).sort(byOrder));
    }
    return list;
  }, [groups]);

  const activeFeedList =
    feedTab === 'popular'
      ? stats.popularBookmarks
      : feedTab === 'recent'
        ? stats.recentBookmarks
        : stats.healthBookmarks;

  const isLoading = bootstrapQuery.isLoading;

  return (
    <div className="space-y-5">
      {/* 顶部标题与高频操作 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold text-[var(--nm-text)]">控制台概览</h1>
          <p className="text-xs text-[var(--nm-text-3)]">
            全局书签资产、分类分布、访问热度与系统运行健康状态一览
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            disabled={bootstrapQuery.isFetching}
            onClick={() => {
              queryClient.invalidateQueries({ queryKey: ['workspace-bootstrap'] });
              queryClient.invalidateQueries({ queryKey: ['admin-backups'] });
              queryClient.invalidateQueries({ queryKey: ['admin-trash'] });
            }}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 stroke-[1.5] ${bootstrapQuery.isFetching ? 'animate-spin' : ''}`}
            />
            刷新数据
          </Button>
          <Button
            variant="secondary"
            disabled={triggerBackupMutation.isPending}
            onClick={() => triggerBackupMutation.mutate()}
          >
            {triggerBackupMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin stroke-[1.5]" />
            ) : (
              <HardDrive className="h-3.5 w-3.5 stroke-[1.5]" />
            )}
            立即备份
          </Button>
          <Button variant="primary" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5 stroke-[1.5]" />
            新增书签
          </Button>
        </div>
      </div>

      {notice ? (
        <div className="nm-panel flex items-center justify-between gap-3 rounded-xl border-[var(--nm-accent)]/35 px-4 py-2.5 text-xs text-[var(--nm-text-2)]">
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

      {/* 1. 核心指标 4 宫格 KPI */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="书签总数"
          value={isLoading ? '—' : String(bookmarks.length)}
          icon={<Database className="h-4 w-4 stroke-[1.5]" />}
          meta={`置顶 ${stats.pinnedCount} · 私密 ${stats.privateCount} · 杂物箱 ${stats.inboxCount}`}
          onClick={() => onNavigateTab('bookmarks')}
        />
        <KpiCard
          label="分类目录"
          value={isLoading ? '—' : String(groups.length)}
          icon={<FolderTree className="h-4 w-4 stroke-[1.5]" />}
          meta={`一级大类 ${stats.topGroupCount} · 二级子类 ${stats.childGroupCount} · 标签 ${tags.length}`}
          onClick={() => onNavigateTab('groups')}
        />
        <KpiCard
          label="累计点击访问"
          value={isLoading ? '—' : stats.totalClicks.toLocaleString()}
          icon={<MousePointerClick className="h-4 w-4 stroke-[1.5]" />}
          meta={`已访问书签 ${stats.clickedBookmarks} / ${bookmarks.length}`}
          onClick={() => onNavigateTab('bookmarks')}
        />
        <KpiCard
          label="双链路与拨测"
          value={isLoading ? '—' : String(stats.lanCount)}
          valueSuffix="内网双链"
          icon={<Activity className="h-4 w-4 stroke-[1.5]" />}
          meta={
            stats.healthEnabledCount > 0
              ? `拨测 ${stats.healthEnabledCount} 项 · 在线 ${stats.healthUpCount} · 异常 ${stats.healthIssueCount}`
              : '尚未开启 Homelab 服务健康拨测'
          }
          onClick={() => onNavigateTab('homelab')}
        />
      </div>

      {/* 2. 主仪表区：分类分布（左 7） + 书签动态排行（右 5） */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* 左：分类书签分布 */}
        <section className="nm-panel flex flex-col rounded-xl p-4 lg:col-span-7">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[var(--nm-text)]">分类书签分布</h2>
              <p className="text-[11px] text-[var(--nm-text-3)]">
                按当前后台分类顺序统计（含各一级分类下二级子分类汇总）
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('groups')}
              className="inline-flex cursor-pointer items-center gap-1 text-xs text-[var(--nm-accent-ink)] hover:underline"
            >
              管理分类与排序
              <ArrowRight className="h-3.5 w-3.5 stroke-[1.5]" />
            </button>
          </div>

          {stats.distribution.length === 0 ? (
            <div className="flex flex-1 items-center justify-center py-10 text-xs text-[var(--nm-text-3)]">
              暂无分类数据
            </div>
          ) : (
            <div className="space-y-2.5">
              {stats.distribution.slice(0, 10).map((item) => {
                const pct =
                  bookmarks.length > 0 ? Math.round((item.count / bookmarks.length) * 100) : 0;
                const barWidth = Math.max(4, Math.round((item.count / stats.maxDistCount) * 100));
                return (
                  <div key={item.id} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-medium text-[var(--nm-text)]">
                          {item.name}
                        </span>
                        {item.subCount > 0 ? (
                          <span className="shrink-0 rounded border border-[var(--nm-border)] px-1 py-0.5 text-[10px] text-[var(--nm-text-3)] font-mono-num">
                            {item.subCount} 子类
                          </span>
                        ) : null}
                        {item.visibility === 'private' && item.id !== '__inbox__' ? (
                          <Badge active className="text-[10px]">
                            私密
                          </Badge>
                        ) : null}
                      </div>
                      <span className="shrink-0 text-[11px] text-[var(--nm-text-3)] font-mono-num">
                        {item.count} 条 ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--nm-raised)]">
                      <div
                        className="h-full rounded-full bg-[var(--nm-accent)] transition-all duration-300"
                        style={{ width: `${item.count === 0 ? 0 : barWidth}%` }}
                      />
                    </div>
                  </div>
                );
              })}
              {stats.distribution.length > 10 ? (
                <div className="pt-1 text-right text-[11px] text-[var(--nm-text-3)]">
                  其余 {stats.distribution.length - 10} 个分类可在「分组与加密分享」查看
                </div>
              ) : null}
            </div>
          )}
        </section>

        {/* 右：高频访问 / 最近新增 / 拨测状态 */}
        <section className="nm-panel flex flex-col rounded-xl p-4 lg:col-span-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="inline-flex rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)]/60 p-0.5 text-xs">
              {(
                [
                  { id: 'popular', label: '高频访问' },
                  { id: 'recent', label: '最近新增' },
                  { id: 'health', label: '拨测监控' },
                ] as Array<{ id: FeedTab; label: string }>
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setFeedTab(t.id)}
                  className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    feedTab === t.id
                      ? 'bg-[var(--nm-surface)] text-[var(--nm-text)] shadow-2xs'
                      : 'text-[var(--nm-text-3)] hover:text-[var(--nm-text)]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab(feedTab === 'health' ? 'homelab' : 'bookmarks')}
              className="inline-flex cursor-pointer items-center gap-1 text-xs text-[var(--nm-accent-ink)] hover:underline"
            >
              全部
              <ArrowRight className="h-3.5 w-3.5 stroke-[1.5]" />
            </button>
          </div>

          {activeFeedList.length === 0 ? (
            <div className="flex flex-1 items-center justify-center py-10 text-xs text-[var(--nm-text-3)]">
              {feedTab === 'health' ? '暂未启用任何书签健康拨测' : '暂无书签记录'}
            </div>
          ) : (
            <div className="divide-y divide-[var(--nm-border)]">
              {activeFeedList.map((bm) => {
                const grpName = bm.groupId
                  ? (stats.groupMap.get(bm.groupId)?.name ?? '—')
                  : '杂物箱';
                const targetUrl = sanitizeHttpUrl(bm.urlWan || bm.urlLan);
                return (
                  <div
                    key={bm.id}
                    className="flex items-center justify-between gap-2.5 py-2.5 first:pt-0.5 last:pb-0.5"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--nm-border)] bg-[var(--nm-raised)] text-[11px] text-[var(--nm-text-2)]">
                        {(bm.iconType === 'fetched' || bm.iconType === 'upload') && bm.iconValue ? (
                          <span className="nm-icon-mask flex h-5 w-5 items-center justify-center rounded-[5px] bg-[var(--nm-surface)]">
                            <img
                              src={bm.iconValue}
                              alt=""
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          </span>
                        ) : bm.iconType === 'iconify' && bm.iconValue ? (
                          <Icon icon={bm.iconValue} className="h-3.5 w-3.5" />
                        ) : bm.iconValue ? (
                          <span className="font-mono-num">
                            {bm.iconValue.slice(0, 1).toUpperCase()}
                          </span>
                        ) : (
                          <Globe className="h-3.5 w-3.5 stroke-[1.5]" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-[var(--nm-text)]">
                            {bm.title}
                          </span>
                          {bm.isPinned ? (
                            <Pin className="h-3 w-3 shrink-0 text-[var(--nm-accent)] stroke-[1.5]" />
                          ) : null}
                        </div>
                        <div className="truncate text-[11px] text-[var(--nm-text-3)]">
                          {grpName}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {feedTab === 'popular' ? (
                        <span className="text-[11px] text-[var(--nm-text-2)] font-mono-num">
                          {bm.clickCount} 次
                        </span>
                      ) : feedTab === 'recent' ? (
                        <span className="text-[11px] text-[var(--nm-text-3)] font-mono-num">
                          {bm.createdAt.slice(5, 10)}
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-mono-num ${
                            bm.healthStatus === 'up'
                              ? 'text-[var(--nm-positive)]'
                              : bm.healthStatus === 'down'
                                ? 'text-[var(--nm-negative)]'
                                : 'text-[var(--nm-text-3)]'
                          }`}
                        >
                          <span className="h-1.5 w-1.5 rounded-full bg-current" />
                          {bm.healthStatus === 'up' && bm.healthLatencyMs != null
                            ? `${bm.healthLatencyMs}ms`
                            : bm.healthStatus}
                        </span>
                      )}
                      {targetUrl !== '#' ? (
                        <a
                          href={targetUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`访问 ${bm.title}`}
                          className="rounded p-1 text-[var(--nm-text-3)] hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)]"
                        >
                          <ExternalLink className="h-3.5 w-3.5 stroke-[1.5]" />
                        </a>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* 3. 数据治理体检与系统运行状态 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="nm-panel rounded-xl p-4 lg:col-span-7">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[var(--nm-text)]">数据治理与待办体检</h2>
              <p className="text-[11px] text-[var(--nm-text-3)]">
                自动扫描可优化项，点击右侧按钮直接处理或进入对应面板
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('governance')}
              className="inline-flex cursor-pointer items-center gap-1 text-xs text-[var(--nm-accent-ink)] hover:underline"
            >
              进入数据治理
              <ArrowRight className="h-3.5 w-3.5 stroke-[1.5]" />
            </button>
          </div>

          <div className="divide-y divide-[var(--nm-border)] text-xs">
            <HealthCheckRow
              icon={<Inbox className="h-4 w-4 stroke-[1.5]" />}
              title="杂物箱待归类书签"
              desc={
                stats.inboxCount > 0
                  ? `当前有 ${stats.inboxCount} 条书签未归入具体分类`
                  : '所有书签均已归入明确分类'
              }
              ok={stats.inboxCount === 0}
              actionLabel={stats.inboxCount > 0 ? '去归类' : undefined}
              onAction={() => onNavigateTab('bookmarks')}
            />
            <HealthCheckRow
              icon={<ImageDown className="h-4 w-4 stroke-[1.5]" />}
              title="本地网站图标完整度"
              desc={
                stats.missingIconCount > 0
                  ? `${stats.missingIconCount} 条书签尚未缓存本地网站图标`
                  : '全部书签已具备本地或自定义图标'
              }
              ok={stats.missingIconCount === 0}
              actionLabel={
                stats.missingIconCount > 0
                  ? backfillIconsMutation.isPending
                    ? '补全中...'
                    : '一键补全'
                  : undefined
              }
              actionDisabled={backfillIconsMutation.isPending}
              onAction={() => backfillIconsMutation.mutate()}
            />
            <HealthCheckRow
              icon={<AlertTriangle className="h-4 w-4 stroke-[1.5]" />}
              title="死链与重定向巡检"
              desc={
                stats.deadLinkCount > 0
                  ? `发现 ${stats.deadLinkCount} 条异常或需更新重定向的链接`
                  : '暂未发现死链或重定向异常（可定期在数据治理中扫描）'
              }
              ok={stats.deadLinkCount === 0}
              actionLabel={stats.deadLinkCount > 0 ? '去处理' : '去巡检'}
              onAction={() => onNavigateTab('governance', 'dead-links')}
            />
            <HealthCheckRow
              icon={<Trash2 className="h-4 w-4 stroke-[1.5]" />}
              title="30 天回收站暂存"
              desc={
                trashCount > 0
                  ? `回收站中有 ${trashCount} 条已软删除书签，支持随时还原或清空`
                  : '回收站为空'
              }
              ok={trashCount === 0}
              actionLabel={trashCount > 0 ? '查看回收站' : undefined}
              onAction={() => onNavigateTab('governance', 'transfer-trash')}
            />
          </div>
        </section>

        {/* 系统状态与快捷功能入口 */}
        <section className="nm-panel flex flex-col justify-between gap-4 rounded-xl p-4 lg:col-span-5">
          <div>
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[var(--nm-text)]">系统运行状态</h2>
              <button
                type="button"
                data-tip="立即检查 GitHub 最新版本"
                data-tip-align="end"
                aria-label="检查更新"
                disabled={checkVersionMutation.isPending}
                onClick={() => checkVersionMutation.mutate()}
                className="nm-tip inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--nm-text-3)] transition-colors hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)] disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 stroke-[1.5] ${checkVersionMutation.isPending ? 'animate-spin' : ''}`}
                />
              </button>
            </div>
            <div className="space-y-2.5 text-xs">
              {/* 项目版本与 GitHub 仓库对照卡片 */}
              <div className="space-y-2 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)]/35 px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <a
                      href={versionQuery.data?.repoUrl ?? 'https://github.com/leon-521/NaviMark'}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-tip="打开 GitHub 开源仓库 (leon-521/NaviMark)"
                      data-tip-align="start"
                      aria-label="GitHub 仓库地址"
                      className="nm-tip inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[var(--nm-border)] bg-[var(--nm-surface)] text-[var(--nm-text)] transition-colors hover:border-[var(--nm-accent)] hover:text-[var(--nm-accent-ink)]"
                    >
                      <Github className="h-3.5 w-3.5 stroke-[1.5]" />
                    </a>
                    <div className="min-w-0">
                      <a
                        href={versionQuery.data?.repoUrl ?? 'https://github.com/leon-521/NaviMark'}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-[var(--nm-text)] hover:text-[var(--nm-accent-ink)] hover:underline"
                      >
                        <span>{versionQuery.data?.projectName ?? 'NaviMark'}</span>
                        <ExternalLink className="h-3 w-3 stroke-[1.5] opacity-70" />
                      </a>
                      <div className="truncate text-[10px] text-[var(--nm-text-3)] font-mono-num">
                        {versionQuery.data?.repoSlug ?? 'leon-521/NaviMark'}
                      </div>
                    </div>
                  </div>

                  {versionQuery.data?.hasUpdate ? (
                    <a
                      href={
                        versionQuery.data.releaseUrl ??
                        'https://github.com/leon-521/NaviMark/releases'
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      data-tip={`发现新版本 v${versionQuery.data.latestVersion}，点击查看更新日志`}
                      data-tip-align="end"
                      className="nm-tip"
                    >
                      <Badge active>有新版本 v{versionQuery.data.latestVersion}</Badge>
                    </a>
                  ) : versionQuery.data?.latestVersion ? (
                    <span
                      data-tip="当前运行版本已与 GitHub 最新版本一致"
                      data-tip-align="end"
                      className="nm-tip inline-flex items-center gap-1 rounded-full border border-[var(--nm-positive)]/35 bg-[var(--nm-positive)]/10 px-2 py-0.5 text-[10px] font-medium text-[var(--nm-positive)]"
                    >
                      已是最新
                    </span>
                  ) : (
                    <span className="text-[11px] text-[var(--nm-text-3)]">
                      {versionQuery.isLoading ? '检查中...' : '离线/待检测'}
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-between border-t border-[var(--nm-border)]/70 pt-1.5 text-[11px] text-[var(--nm-text-3)] font-mono-num">
                  <span>本地版本：v{versionQuery.data?.currentVersion ?? '0.2.1'}</span>
                  <span>
                    远端最新：
                    {versionQuery.data?.latestVersion
                      ? `v${versionQuery.data.latestVersion}`
                      : versionQuery.data?.checkError
                        ? '获取失败'
                        : '—'}
                  </span>
                </div>

                {upgradePhase === 'restarting' ? (
                  <div className="pt-1">
                    <Button
                      variant="secondary"
                      size="sm"
                      className="w-full"
                      onClick={() => setUpgradeDialogOpen(true)}
                    >
                      <Loader2 className="h-3.5 w-3.5 animate-spin stroke-[1.5]" />
                      <span>后台升级中（已等待 {formatElapsed(upgradeElapsedSec)}）· 查看进度</span>
                    </Button>
                  </div>
                ) : versionQuery.data?.hasUpdate ? (
                  <div className="pt-1">
                    <Button
                      variant={versionQuery.data.upgradeConfigured ? 'primary' : 'secondary'}
                      size="sm"
                      className="w-full"
                      onClick={openUpgradeDialog}
                    >
                      <ArrowUpCircle className="h-3.5 w-3.5 stroke-[1.5]" />
                      <span>
                        {versionQuery.data.upgradeConfigured
                          ? `立即升级至 v${versionQuery.data.latestVersion}`
                          : `升级至 v${versionQuery.data.latestVersion}`}
                      </span>
                    </Button>
                  </div>
                ) : versionQuery.data ? (
                  <div className="flex items-center justify-between pt-0.5 text-[11px] text-[var(--nm-text-3)]">
                    <span>
                      在线升级：
                      {versionQuery.data.upgradeConfigured ? '已接入执行器' : '未接入执行器'}
                    </span>
                    <button
                      type="button"
                      onClick={openUpgradeDialog}
                      className="cursor-pointer text-[var(--nm-accent-ink)] hover:underline"
                    >
                      {versionQuery.data.upgradeConfigured ? '手动拉取' : '配置一键升级'}
                    </button>
                  </div>
                ) : null}
              </div>

              <div className="flex items-center justify-between rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)]/35 px-3 py-2">
                <div className="flex items-center gap-2 text-[var(--nm-text-2)]">
                  <Bot className="h-4 w-4 stroke-[1.5]" />
                  <span>AI 引擎 (BYOK)</span>
                </div>
                <button
                  type="button"
                  data-tip="前往配置或测试 AI 引擎"
                  data-tip-align="end"
                  onClick={() => onNavigateTab('ai')}
                  className="nm-tip cursor-pointer"
                >
                  <Badge active={Boolean(aiStatusQuery.data?.configured)}>
                    {aiStatusQuery.data?.configured ? '已配置就绪' : '未配置 · 去接入'}
                  </Badge>
                </button>
              </div>

              <div className="flex items-center justify-between rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)]/35 px-3 py-2">
                <div className="flex items-center gap-2 text-[var(--nm-text-2)]">
                  <Archive className="h-4 w-4 stroke-[1.5]" />
                  <span>SQLite 快照备份</span>
                </div>
                <span className="text-[11px] text-[var(--nm-text-3)] font-mono-num">
                  {latestBackup
                    ? `共 ${backups.length} 份 · ${formatBytes(latestBackup.sizeBytes)}`
                    : '暂无备份'}
                </span>
              </div>

              {latestBackup ? (
                <div className="flex items-center justify-between px-1 text-[11px] text-[var(--nm-text-3)]">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3 stroke-[1.5]" />
                    最近备份时间
                  </span>
                  <span className="font-mono-num">{formatShortDate(latestBackup.createdAt)}</span>
                </div>
              ) : null}
            </div>
          </div>

          <div>
            <div className="mb-2 text-[11px] font-medium text-[var(--nm-text-3)]">快捷直达</div>
            <div className="grid grid-cols-2 gap-2">
              <QuickNavButton
                icon={<FolderTree className="h-3.5 w-3.5 stroke-[1.5]" />}
                label="分类排序"
                onClick={() => onNavigateTab('groups')}
              />
              <QuickNavButton
                icon={<Tags className="h-3.5 w-3.5 stroke-[1.5]" />}
                label="标签管理"
                onClick={() => onNavigateTab('tags')}
              />
              <QuickNavButton
                icon={<Palette className="h-3.5 w-3.5 stroke-[1.5]" />}
                label="主题与外观"
                onClick={() => onNavigateTab('appearance')}
              />
              <QuickNavButton
                icon={<Network className="h-3.5 w-3.5 stroke-[1.5]" />}
                label="Homelab 网络"
                onClick={() => onNavigateTab('homelab')}
              />
              <QuickNavButton
                icon={<ScrollText className="h-3.5 w-3.5 stroke-[1.5]" />}
                label="审查与日志"
                onClick={() => onNavigateTab('logs')}
              />
              <QuickNavButton
                icon={<Shield className="h-3.5 w-3.5 stroke-[1.5]" />}
                label="账号与安全"
                onClick={() => onNavigateTab('security')}
              />
            </div>
          </div>
        </section>
      </div>

      <BookmarkDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        editingBookmark={null}
        groups={orderedGroups}
        existingTags={tags}
      />

      {/* 系统在线升级与配置指引弹窗 */}
      <Dialog
        open={upgradeDialogOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && upgradePhase === 'triggering') {
            return;
          }
          setUpgradeDialogOpen(nextOpen);
        }}
      >
        <DialogContent
          title={
            versionQuery.data?.upgradeConfigured ? '系统在线升级（Docker）' : '启用管理后台一键升级'
          }
          description={
            versionQuery.data?.upgradeConfigured
              ? '升级前将自动备份 SQLite 数据库，并通过内网执行器无缝拉取最新镜像重建容器'
              : '当前容器尚未接入内网升级执行器，按下方步骤开启后即可在后台一键点击升级'
          }
        >
          {versionQuery.data?.upgradeConfigured ? (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)]/50 px-3 py-2 font-mono-num">
                <span className="text-[var(--nm-text-2)]">
                  当前：v{versionQuery.data.currentVersion}
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-[var(--nm-text-3)]" />
                <span className="font-medium text-[var(--nm-accent-ink)]">
                  目标：
                  {versionQuery.data.latestVersion
                    ? `v${versionQuery.data.latestVersion}`
                    : 'latest'}
                </span>
              </div>

              {upgradePhase === 'idle' ? (
                <>
                  <ul className="list-disc space-y-1 pl-4 leading-relaxed text-[var(--nm-text-2)]">
                    <li>升级前自动生成一份 SQLite 数据库快照至持久化备份目录。</li>
                    <li>
                      通过内网 Watchtower 拉取{' '}
                      <code className="rounded bg-[var(--nm-raised)] px-1 py-0.5 font-mono-num text-[11px]">
                        ghcr.io/leon-521/navimark:latest
                      </code>{' '}
                      并优雅重启容器。
                    </li>
                    <li>
                      镜像拉取与容器重建通常需要 1~5 分钟（视网络至 GHCR
                      速度而定），页面将自动等待恢复并刷新。
                    </li>
                  </ul>
                  <div className="flex items-center justify-end gap-2 pt-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setUpgradeDialogOpen(false)}
                    >
                      取消
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={triggerUpgradeMutation.isPending}
                      onClick={() => triggerUpgradeMutation.mutate()}
                    >
                      <ArrowUpCircle className="h-3.5 w-3.5 stroke-[1.5]" />
                      确认立即升级
                    </Button>
                  </div>
                </>
              ) : null}

              {upgradePhase === 'triggering' || upgradePhase === 'restarting' ? (
                <div className="space-y-2.5">
                  <div className="space-y-2.5 rounded-lg border border-[var(--nm-accent)]/35 bg-[var(--nm-accent-soft)]/50 p-3 text-[var(--nm-text)]">
                    <div className="flex items-center gap-2 font-medium">
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--nm-accent-ink)]" />
                      <span>
                        {upgradePhase === 'triggering'
                          ? '正在备份并下发升级指令...'
                          : `正在拉取新镜像并重启容器（已等待 ${formatElapsed(upgradeElapsedSec)}）`}
                      </span>
                    </div>
                    {upgradeMessage ? (
                      <p className="text-[11px] leading-relaxed text-[var(--nm-text-2)]">
                        {upgradeMessage}
                      </p>
                    ) : null}
                    {upgradePhase === 'restarting' ? (
                      <p className="text-[11px] leading-relaxed text-[var(--nm-text-3)]">
                        提示：拉取 GHCR 镜像一般需要 1~5
                        分钟，可关闭弹窗在后台继续等待，升级完成后将自动刷新页面。
                      </p>
                    ) : null}
                    {upgradeBackupName ? (
                      <p className="text-[11px] text-[var(--nm-positive)] font-mono-num">
                        已自动备份：{upgradeBackupName}
                      </p>
                    ) : null}
                  </div>
                  {upgradePhase === 'restarting' ? (
                    <div className="flex justify-end">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setUpgradeDialogOpen(false)}
                      >
                        后台等待（关闭弹窗）
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {upgradePhase === 'succeeded' ? (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2 rounded-lg border border-[var(--nm-positive)]/35 bg-[var(--nm-positive)]/10 p-3 text-[var(--nm-positive)]">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>{upgradeMessage}</span>
                  </div>
                  <div className="flex justify-end">
                    <Button variant="primary" size="sm" onClick={() => window.location.reload()}>
                      立即刷新页面
                    </Button>
                  </div>
                </div>
              ) : null}

              {upgradePhase === 'timeout' || upgradePhase === 'error' ? (
                <div className="space-y-2.5">
                  <div className="rounded-lg border border-[var(--nm-negative)]/35 bg-[var(--nm-raised)] p-3 leading-relaxed text-[var(--nm-negative)]">
                    {upgradeMessage}
                  </div>
                  {upgradeBackupName ? (
                    <p className="text-[11px] text-[var(--nm-text-3)] font-mono-num">
                      升级前备份已保存：{upgradeBackupName}
                    </p>
                  ) : null}
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        checkVersionMutation.mutate();
                        setUpgradePhase('idle');
                      }}
                    >
                      重新检测版本
                    </Button>
                    <Button variant="primary" size="sm" onClick={() => setUpgradeDialogOpen(false)}>
                      关闭
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="space-y-3 text-xs text-[var(--nm-text-2)]">
              <div className="space-y-1.5 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)]/45 p-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[var(--nm-text)]">
                    方式一：启用后台一键升级（推荐）
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopySnippet('auto', AUTO_UPGRADE_SETUP_CMD)}
                    className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-[var(--nm-accent-ink)] hover:underline"
                  >
                    {copiedKey === 'auto' ? (
                      <>
                        <Check className="h-3 w-3" />
                        已复制
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        复制配置
                      </>
                    )}
                  </button>
                </div>
                <pre className="overflow-x-auto rounded-md border border-[var(--nm-border)] bg-[var(--nm-surface)] p-2.5 font-mono-num text-[11px] leading-relaxed text-[var(--nm-text)]">
                  {AUTO_UPGRADE_SETUP_CMD}
                </pre>
              </div>

              <div className="space-y-1.5 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)]/45 p-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[var(--nm-text)]">方式二：手动命令行升级</span>
                  <button
                    type="button"
                    onClick={() => handleCopySnippet('manual', MANUAL_UPGRADE_CMD)}
                    className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-[var(--nm-accent-ink)] hover:underline"
                  >
                    {copiedKey === 'manual' ? (
                      <>
                        <Check className="h-3 w-3" />
                        已复制
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        复制命令
                      </>
                    )}
                  </button>
                </div>
                <pre className="overflow-x-auto rounded-md border border-[var(--nm-border)] bg-[var(--nm-surface)] p-2.5 font-mono-num text-[11px] leading-relaxed text-[var(--nm-text)]">
                  {MANUAL_UPGRADE_CMD}
                </pre>
              </div>

              <div className="flex items-center justify-between pt-1">
                <a
                  href={
                    versionQuery.data?.releaseUrl ?? 'https://github.com/leon-521/NaviMark/releases'
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[var(--nm-accent-ink)] hover:underline"
                >
                  查看 GitHub Release 日志
                  <ExternalLink className="h-3 w-3" />
                </a>
                <Button variant="primary" size="sm" onClick={() => setUpgradeDialogOpen(false)}>
                  知道了
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function KpiCard({
  label,
  value,
  valueSuffix,
  icon,
  meta,
  onClick,
}: {
  label: string;
  value: string;
  valueSuffix?: string;
  icon: React.ReactNode;
  meta: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="nm-panel group flex cursor-pointer flex-col justify-between rounded-xl p-4 text-left transition-colors hover:border-[var(--nm-accent)]/50"
    >
      <div className="flex items-center justify-between text-xs text-[var(--nm-text-3)]">
        <span>{label}</span>
        <span className="text-[var(--nm-text-3)] transition-colors group-hover:text-[var(--nm-accent-ink)]">
          {icon}
        </span>
      </div>
      <div className="mt-2 flex items-baseline gap-1.5">
        <span className="text-2xl font-semibold tracking-tight text-[var(--nm-text)] font-mono-num">
          {value}
        </span>
        {valueSuffix ? (
          <span className="text-[11px] text-[var(--nm-text-3)]">{valueSuffix}</span>
        ) : null}
      </div>
      <div className="mt-2 truncate text-[11px] text-[var(--nm-text-3)]">{meta}</div>
    </button>
  );
}

function HealthCheckRow({
  icon,
  title,
  desc,
  ok,
  actionLabel,
  actionDisabled,
  onAction,
}: {
  icon: React.ReactNode;
  title: string;
  desc: string;
  ok: boolean;
  actionLabel?: string;
  actionDisabled?: boolean;
  onAction?: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0.5 last:pb-0.5">
      <div className="flex min-w-0 items-start gap-2.5">
        <span
          className={`mt-0.5 shrink-0 ${
            ok ? 'text-[var(--nm-positive)]' : 'text-[var(--nm-accent-ink)]'
          }`}
        >
          {ok ? <CheckCircle2 className="h-4 w-4 stroke-[1.5]" /> : icon}
        </span>
        <div className="min-w-0">
          <div className="font-medium text-[var(--nm-text)]">{title}</div>
          <div className="mt-0.5 text-[11px] text-[var(--nm-text-3)]">{desc}</div>
        </div>
      </div>
      {actionLabel && onAction ? (
        <Button size="sm" variant="secondary" disabled={actionDisabled} onClick={onAction}>
          {actionLabel}
        </Button>
      ) : (
        <span className="shrink-0 text-[11px] text-[var(--nm-positive)]">良好</span>
      )}
    </div>
  );
}

function QuickNavButton({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-8 cursor-pointer items-center gap-2 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-surface)] px-2.5 text-xs text-[var(--nm-text-2)] transition-colors hover:border-[var(--nm-accent)]/50 hover:bg-[var(--nm-hover)] hover:text-[var(--nm-text)]"
    >
      <span className="text-[var(--nm-text-3)]">{icon}</span>
      <span className="truncate">{label}</span>
    </button>
  );
}
