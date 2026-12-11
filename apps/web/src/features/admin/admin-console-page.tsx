import { Badge, Button } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Bot,
  Database,
  FolderTree,
  Github,
  Globe,
  LayoutDashboard,
  LogOut,
  Menu,
  Network,
  Palette,
  ScrollText,
  Search,
  Shield,
  Tags,
  Trash2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { GlidingNavGroup } from '../../components/gliding-nav-group.js';
import { apiRequest } from '../../lib/api-client.js';
import { clearOfflineSnapshot } from '../../lib/offline-sync.js';
import { SiteBrandBadge, applyDocumentFavicon } from '../../lib/site-branding.js';
import { ThemeSwitcher } from '../theme/theme-switcher.js';
import { AiPanel } from './panels/ai-panel.js';
import { AppearancePanel } from './panels/appearance-panel.js';
import { AuditLogsPanel } from './panels/audit-logs-panel.js';
import { BookmarksPanel } from './panels/bookmarks-panel.js';
import { EnginesPanel } from './panels/engines-panel.js';
import { GovernancePanel } from './panels/governance-panel.js';
import { GroupsPanel } from './panels/groups-panel.js';
import { HomelabPanel } from './panels/homelab-panel.js';
import { OverviewPanel } from './panels/overview-panel.js';
import { SecurityPanel } from './panels/security-panel.js';
import { SiteSettingsPanel } from './panels/site-settings-panel.js';
import { TagsPanel } from './panels/tags-panel.js';

type AdminTab =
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

const CONTENT_NAV: Array<{ id: AdminTab; label: string; icon: React.ReactNode }> = [
  { id: 'overview', label: '概览', icon: <LayoutDashboard className="h-4 w-4 stroke-[1.5]" /> },
  { id: 'bookmarks', label: '书签管理表', icon: <Database className="h-4 w-4 stroke-[1.5]" /> },
  { id: 'groups', label: '分组与加密分享', icon: <FolderTree className="h-4 w-4 stroke-[1.5]" /> },
  { id: 'tags', label: '标签管理', icon: <Tags className="h-4 w-4 stroke-[1.5]" /> },
  {
    id: 'governance',
    label: '数据治理与回收站',
    icon: <Trash2 className="h-4 w-4 stroke-[1.5]" />,
  },
];

const SYSTEM_NAV: Array<{ id: AdminTab; label: string; icon: React.ReactNode }> = [
  { id: 'site', label: '站点与访问', icon: <Globe className="h-4 w-4 stroke-[1.5]" /> },
  { id: 'appearance', label: '外观与桌面', icon: <Palette className="h-4 w-4 stroke-[1.5]" /> },
  { id: 'engines', label: '搜索引擎', icon: <Search className="h-4 w-4 stroke-[1.5]" /> },
  { id: 'homelab', label: 'Homelab 与网络', icon: <Network className="h-4 w-4 stroke-[1.5]" /> },
  { id: 'ai', label: 'AI 引擎 (BYOK)', icon: <Bot className="h-4 w-4 stroke-[1.5]" /> },
  { id: 'security', label: '账号安全与会话', icon: <Shield className="h-4 w-4 stroke-[1.5]" /> },
  { id: 'logs', label: '审查与日志', icon: <ScrollText className="h-4 w-4 stroke-[1.5]" /> },
];

const VALID_ADMIN_TABS = new Set<AdminTab>([
  'overview',
  'bookmarks',
  'groups',
  'tags',
  'governance',
  'site',
  'appearance',
  'engines',
  'homelab',
  'ai',
  'security',
  'logs',
]);

export function AdminConsolePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab') as AdminTab | null;
  const initialTab: AdminTab = tabParam && VALID_ADMIN_TABS.has(tabParam) ? tabParam : 'overview';
  const [activeTab, setActiveTabState] = useState<AdminTab>(initialTab);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  useEffect(() => {
    const resolved: AdminTab = tabParam && VALID_ADMIN_TABS.has(tabParam) ? tabParam : 'overview';
    setActiveTabState(resolved);
  }, [tabParam]);

  const setActiveTab = (tab: AdminTab, sub?: string) => {
    setActiveTabState(tab);
    if (tab === 'overview' && !sub) {
      setSearchParams({}, { replace: true });
    } else if (sub) {
      setSearchParams({ tab, sub }, { replace: true });
    } else {
      setSearchParams({ tab }, { replace: true });
    }
  };

  const authQuery = useQuery({
    queryKey: ['auth-me'],
    queryFn: () =>
      apiRequest<{ authenticated: boolean; user: { id: string; username: string } | null }>(
        '/api/v1/auth/me',
      ),
  });

  const adminSettingsQuery = useQuery({
    queryKey: ['admin-settings'],
    queryFn: () =>
      apiRequest<{
        site: {
          siteName?: string;
          siteSubtitle?: string;
          logoUrl?: string | null;
          faviconUrl?: string | null;
        };
      }>('/api/v1/ops/settings'),
    enabled: Boolean(authQuery.data?.authenticated),
    staleTime: 60_000,
  });

  const siteTitle = adminSettingsQuery.data?.site?.siteName?.trim() || 'NaviMark';
  const siteLogoUrl = adminSettingsQuery.data?.site?.logoUrl ?? null;
  const siteFaviconUrl = adminSettingsQuery.data?.site?.faviconUrl ?? siteLogoUrl;
  const activeNavMeta = [...CONTENT_NAV, ...SYSTEM_NAV].find((n) => n.id === activeTab);

  useEffect(() => {
    document.title = `${activeNavMeta?.label ?? '管理控制台'} — ${siteTitle}`;
  }, [activeNavMeta?.label, siteTitle]);

  useEffect(() => {
    applyDocumentFavicon(siteFaviconUrl);
  }, [siteFaviconUrl]);

  const logoutMutation = useMutation({
    mutationFn: () => apiRequest('/api/v1/auth/logout', { method: 'POST' }),
    onSuccess: async () => {
      await clearOfflineSnapshot();
      queryClient.clear();
      navigate('/', { replace: true });
    },
  });

  if (authQuery.isPending) {
    return (
      <div className="flex min-h-screen items-center justify-center text-xs text-[var(--nm-text-3)]">
        正在验证管理员会话...
      </div>
    );
  }

  if (authQuery.isError || !authQuery.data?.authenticated) {
    return <Navigate to="/login" replace />;
  }

  // 与首页完全一致的左侧栏布局、品牌头部、行样式与底部操作区
  const sidebarContent = (
    <div className="flex h-full flex-col justify-between">
      <div className="space-y-5 overflow-y-auto pr-1">
        <div className="flex items-center justify-between gap-2 px-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <SiteBrandBadge logoUrl={siteLogoUrl} siteName={siteTitle} />
            <span className="truncate text-[15px] font-semibold tracking-tight text-[var(--nm-text)]">
              {siteTitle}
            </span>
          </div>
          <Badge active>ADMIN</Badge>
        </div>

        <div>
          <div className="mb-2 px-2 text-xs font-medium text-[var(--nm-text-3)]">内容管理</div>
          <GlidingNavGroup
            activeId={CONTENT_NAV.some((n) => n.id === activeTab) ? activeTab : null}
            ariaLabel="内容管理导航"
          >
            {CONTENT_NAV.map((item) => (
              <AdminSidebarButton
                key={item.id}
                navId={item.id}
                active={activeTab === item.id}
                icon={item.icon}
                label={item.label}
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
              />
            ))}
          </GlidingNavGroup>
        </div>

        <div>
          <div className="mb-2 px-2 text-xs font-medium text-[var(--nm-text-3)]">系统设置</div>
          <GlidingNavGroup
            activeId={SYSTEM_NAV.some((n) => n.id === activeTab) ? activeTab : null}
            ariaLabel="系统设置导航"
          >
            {SYSTEM_NAV.map((item) => (
              <AdminSidebarButton
                key={item.id}
                navId={item.id}
                active={activeTab === item.id}
                icon={item.icon}
                label={item.label}
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
              />
            ))}
          </GlidingNavGroup>
        </div>
      </div>

      {/* 底部纯图标工具栏（与首页侧栏底部统一，悬停向上展示文字提示） */}
      <div className="mt-4 flex shrink-0 items-center justify-around gap-1.5 border-t border-[var(--nm-border)] pt-3">
        <Link
          to="/"
          data-tip="返回前台导航工作台"
          data-tip-pos="top"
          data-tip-align="start"
          aria-label="返回前台导航工作台"
          className="nm-tip flex h-8 flex-1 items-center justify-center rounded-lg text-[var(--nm-text-2)] transition-colors hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)]"
        >
          <ArrowLeft className="h-4 w-4 stroke-[1.5]" />
        </Link>
        <a
          href="https://github.com/leon-521/NaviMark"
          target="_blank"
          rel="noopener noreferrer"
          data-tip="GitHub 仓库"
          data-tip-pos="top"
          aria-label="GitHub 仓库"
          className="nm-tip flex h-8 flex-1 items-center justify-center rounded-lg text-[var(--nm-text-2)] transition-colors hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)]"
        >
          <Github className="h-4 w-4 stroke-[1.5]" />
        </a>
        <button
          type="button"
          data-tip="退出登录"
          data-tip-pos="top"
          data-tip-align="end"
          aria-label="退出登录"
          onClick={() => logoutMutation.mutate()}
          disabled={logoutMutation.isPending}
          className="nm-tip flex h-8 flex-1 cursor-pointer items-center justify-center rounded-lg text-[var(--nm-text-2)] transition-colors hover:bg-[var(--nm-raised)] hover:text-[var(--nm-negative)] disabled:opacity-50"
        >
          <LogOut className="h-4 w-4 stroke-[1.5]" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen">
      {/* Desktop 左侧 256px 固定侧边栏（与首页一致） */}
      <aside className="nm-sidebar sticky top-0 hidden h-screen w-64 shrink-0 p-4 lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile 左侧抽屉 */}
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

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="nm-topbar sticky top-0 z-20">
          <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between px-4 lg:px-6">
            <div className="flex items-center gap-2.5">
              <Button
                variant="ghost"
                size="icon"
                className="lg:hidden"
                aria-label="打开管理菜单"
                onClick={() => setMobileMenuOpen(true)}
              >
                <Menu className="h-4 w-4 stroke-[1.5]" />
              </Button>
              <span className="text-sm font-medium text-[var(--nm-text)]">
                {activeNavMeta?.label ?? '管理控制台'}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <ThemeSwitcher />
              <div
                data-tip={`当前管理员：${authQuery.data?.user?.username ?? 'Admin'}`}
                data-tip-align="end"
                aria-label={`当前管理员：${authQuery.data?.user?.username ?? 'Admin'}`}
                className="nm-tip flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--nm-border)] bg-[var(--nm-surface)] text-xs font-semibold text-[var(--nm-accent-ink)] font-mono-num"
              >
                {(authQuery.data?.user?.username ?? 'A').slice(0, 1).toUpperCase()}
              </div>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 p-4 lg:p-6">
          {activeTab === 'overview' ? (
            <OverviewPanel onNavigateTab={setActiveTab} />
          ) : activeTab === 'bookmarks' ? (
            <BookmarksPanel />
          ) : activeTab === 'groups' ? (
            <GroupsPanel />
          ) : activeTab === 'tags' ? (
            <TagsPanel />
          ) : activeTab === 'governance' ? (
            <GovernancePanel />
          ) : activeTab === 'site' ? (
            <SiteSettingsPanel />
          ) : activeTab === 'appearance' ? (
            <AppearancePanel />
          ) : activeTab === 'engines' ? (
            <EnginesPanel />
          ) : activeTab === 'homelab' ? (
            <HomelabPanel />
          ) : activeTab === 'ai' ? (
            <AiPanel />
          ) : activeTab === 'logs' ? (
            <AuditLogsPanel />
          ) : (
            <SecurityPanel />
          )}
        </main>
      </div>
    </div>
  );
}

function AdminSidebarButton({
  navId,
  active,
  onClick,
  icon,
  label,
}: {
  navId: string;
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      data-nav-id={navId}
      onClick={onClick}
      className={`relative z-10 flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 text-[13px] transition-colors duration-150 ${
        active
          ? 'font-medium text-[var(--nm-text)]'
          : 'text-[var(--nm-text-2)] hover:bg-[var(--nm-raised)]/55 hover:text-[var(--nm-text)]'
      }`}
    >
      <span className={active ? 'text-[var(--nm-accent-ink)]' : 'text-[var(--nm-text-3)]'}>
        {icon}
      </span>
      <span className="truncate">{label}</span>
    </button>
  );
}
