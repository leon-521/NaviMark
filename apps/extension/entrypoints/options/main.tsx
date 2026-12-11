import { type BookmarkVisibility, type ThemeMode, isSafeHttpUrl } from '@navimark/shared';
import { Badge, Button, Input, Select, Switch } from '@navimark/ui';
import { AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../assets/extension.css';
import {
  type CircuitBreakerState,
  DEFAULT_EXT_SETTINGS,
  type ExtensionConnectionSettings,
  readCachedSiteConfig,
  readCircuitBreakerState,
  readExtSettings,
  writeExtSettings,
} from '../../lib/storage.js';
import { EXT_THEME_PALETTES, applyDocumentTheme, resolveCanvasTheme } from '../../lib/theme.js';

function OptionsApp() {
  const [form, setForm] = useState<ExtensionConnectionSettings>(DEFAULT_EXT_SETTINGS);
  const [savedServerUrl, setSavedServerUrl] = useState('');
  const [siteDefaultTheme, setSiteDefaultTheme] = useState<ThemeMode>('dark');
  const [siteName, setSiteName] = useState('NaviMark');
  const [saved, setSaved] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [syncResult, setSyncResult] = useState<string | null>(null);
  const [breaker, setBreaker] = useState<CircuitBreakerState | null>(null);

  useEffect(() => {
    Promise.all([readExtSettings(), readCachedSiteConfig(), readCircuitBreakerState()]).then(
      ([extSettings, siteCfg, cb]) => {
        setForm(extSettings);
        setSavedServerUrl(extSettings.serverUrl);
        const siteTheme = siteCfg?.defaultTheme ?? 'dark';
        const resolvedSiteName = siteCfg?.siteName?.trim() || 'NaviMark';
        setSiteDefaultTheme(siteTheme);
        setSiteName(resolvedSiteName);
        document.title = `${resolvedSiteName} 扩展连接与同步配置`;
        applyDocumentTheme(resolveCanvasTheme(extSettings.themePreference, siteTheme));
        setBreaker(cb);
      },
    );
  }, []);

  const sanitizeForm = (): ExtensionConnectionSettings | null => {
    const cleanServer = form.serverUrl.trim().replace(/\/+$/, '');
    const cleanProbe = form.lanProbeUrl.trim();
    if (!isSafeHttpUrl(cleanServer)) {
      setTestResult('请输入合法的服务端 http(s) 地址');
      return null;
    }
    if (cleanProbe && !isSafeHttpUrl(cleanProbe)) {
      setTestResult('局域网探针地址必须为合法的 http(s) 地址');
      return null;
    }
    return {
      ...form,
      serverUrl: cleanServer,
      apiToken: form.apiToken.trim(),
      lanProbeUrl: cleanProbe,
      syncFolderName: form.syncFolderName.trim() || 'NaviMark',
    };
  };

  const onSave = async () => {
    const next = sanitizeForm();
    if (!next) return;
    const serverChanged = savedServerUrl && savedServerUrl !== next.serverUrl;
    await writeExtSettings(next);
    setForm(next);
    setSavedServerUrl(next.serverUrl);
    applyDocumentTheme(resolveCanvasTheme(next.themePreference, siteDefaultTheme));

    // 切换服务端地址时清理旧的同步游标、映射与缓存，并触发一次全量拉取防止跨服数据污染
    if (serverChanged) {
      await browser.storage.local.remove([
        'nm_sync_cursor',
        'nm_sync_mappings',
        'nm_cached_bookmarks',
        'nm_cached_groups',
        'nm_cached_site',
        'nm_cached_lan_probe_url',
        'nm_cached_ai_configured',
        'nm_cached_ai_auto_mode',
      ]);
      browser.runtime
        .sendMessage({ type: 'PULL_LATEST_SNAPSHOT', forceFull: true })
        .catch(() => {});
    }

    setTestResult(null);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const onTestConnection = async () => {
    const next = sanitizeForm();
    if (!next) return;
    setTestResult('检测中...');
    try {
      const headers: Record<string, string> = next.apiToken
        ? { authorization: `Bearer ${next.apiToken}` }
        : {};
      const res = await fetch(`${next.serverUrl}/api/v1/auth/me`, { headers });
      if (!res.ok) {
        setTestResult(`服务端返回异常状态 (HTTP ${res.status})`);
        return;
      }
      const json = (await res.json().catch(() => ({}))) as {
        data?: { authenticated: boolean; user?: { username: string } };
      };
      if (json.data?.authenticated) {
        setTestResult(`连接成功：已认证为 ${json.data.user?.username}`);
      } else {
        setTestResult('连接成功但 Token 无效，请重新签发');
      }
    } catch {
      setTestResult('无法连接服务端，请检查地址或跨域策略');
    }
  };

  const triggerSync = async (opts?: { forceDeletes?: boolean; restoreFromCloud?: boolean }) => {
    if (syncing) return;
    const next = sanitizeForm();
    if (!next) return;
    setSyncing(true);
    try {
      await writeExtSettings(next);
      setForm(next);
      setSyncResult('正在执行同步...');
      const res = (await browser.runtime.sendMessage({
        type: 'RUN_BOOKMARK_SYNC',
        ...opts,
      })) as { status: string; pushed: number; pulled: number } | undefined;

      const nextBreaker = await readCircuitBreakerState();
      setBreaker(nextBreaker);
      if (res?.status === 'circuit_open') {
        setSyncResult('同步已熔断暂停，请在上方确认恢复或删除操作');
      } else if (res?.status === 'ok') {
        setSyncResult(`同步完成：推送 ${res.pushed} 条，拉取 ${res.pulled} 条`);
      } else if (res?.status === 'error') {
        setSyncResult('同步失败：请检查网络连接或 API Token 权限');
      } else {
        setSyncResult('请先配置服务端地址与有效 API Token');
      }
    } catch {
      setSyncResult('同步通信异常，请重试');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="nm-panel mx-auto max-w-lg space-y-5 rounded-2xl p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-sm font-semibold text-[var(--nm-text)]">
          {siteName} 扩展连接、同步与内网探针设置
        </h1>
        <Badge active>MV3</Badge>
      </div>

      {breaker?.open ? (
        <div className="space-y-3 rounded-xl border border-[var(--nm-negative)] bg-[var(--nm-negative)]/10 p-4 text-xs">
          <div className="flex items-center gap-2 font-medium text-[var(--nm-negative)]">
            <AlertTriangle className="h-4 w-4 shrink-0 stroke-[1.5]" />
            <span>
              同步熔断保护已触发：检测到待删 {breaker.pendingDeleteIds.length} 条书签（共{' '}
              {breaker.totalCount} 条）
            </span>
          </div>
          <p className="text-[var(--nm-text-2)]">
            常见于切换浏览器账号或误清本地文件夹。请选择从云端恢复本地书签，或确认将变更软删除至云端回收站：
          </p>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="primary"
              onClick={() => triggerSync({ restoreFromCloud: true })}
            >
              从云端全量恢复到本地
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => triggerSync({ forceDeletes: true })}
            >
              确认同步删除（软删入回收站）
            </Button>
          </div>
        </div>
      ) : null}

      <div className="space-y-3">
        <div>
          <label htmlFor="ext-server-url" className="mb-1 block text-xs text-[var(--nm-text-2)]">
            自托管服务端地址
          </label>
          <Input
            id="ext-server-url"
            value={form.serverUrl}
            onChange={(e) => setForm({ ...form, serverUrl: e.target.value })}
            placeholder="https://nav.example.com"
          />
        </div>

        <div>
          <label htmlFor="ext-api-token" className="mb-1 block text-xs text-[var(--nm-text-2)]">
            API Token（在管理台 /admin 签发）
          </label>
          <Input
            id="ext-api-token"
            type="password"
            value={form.apiToken}
            onChange={(e) => setForm({ ...form, apiToken: e.target.value })}
            placeholder="nmt_..."
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="ext-sync-folder" className="mb-1 block text-xs text-[var(--nm-text-2)]">
              书签同步根目录
            </label>
            <Input
              id="ext-sync-folder"
              value={form.syncFolderName}
              onChange={(e) => setForm({ ...form, syncFolderName: e.target.value })}
            />
          </div>
          <div>
            <label htmlFor="ext-sync-dir" className="mb-1 block text-xs text-[var(--nm-text-2)]">
              同步模式
            </label>
            <Select
              id="ext-sync-dir"
              value={form.syncDirection}
              onChange={(e) =>
                setForm({
                  ...form,
                  syncDirection: e.target.value as 'two-way' | 'import-only',
                })
              }
            >
              <option value="two-way">双向增量同步（带熔断）</option>
              <option value="import-only">仅本地单向推送至云端</option>
            </Select>
          </div>
        </div>

        <div>
          <label htmlFor="ext-lan-probe" className="mb-1 block text-xs text-[var(--nm-text-2)]">
            局域网 HTTP 探针地址（供扩展绕过网页 Mixed Content 探测内网）
          </label>
          <Input
            id="ext-lan-probe"
            value={form.lanProbeUrl}
            onChange={(e) => setForm({ ...form, lanProbeUrl: e.target.value })}
            placeholder="http://192.168.1.10:3000/api/healthz"
            className="font-mono-num"
          />
        </div>

        <div>
          <label htmlFor="ext-theme-pref" className="mb-1 block text-xs text-[var(--nm-text-2)]">
            扩展界面风格主题（默认跟随主站后台设置）
          </label>
          <Select
            id="ext-theme-pref"
            value={form.themePreference}
            onChange={(e) => {
              const pref = e.target.value as ThemeMode | 'follow_site';
              setForm({ ...form, themePreference: pref });
              applyDocumentTheme(resolveCanvasTheme(pref, siteDefaultTheme));
            }}
          >
            <option value="follow_site">跟随主站默认主题</option>
            <optgroup label="浅色系（6 套）">
              {EXT_THEME_PALETTES.filter((p) => p.tone === 'light').map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="深色系（6 套）">
              {EXT_THEME_PALETTES.filter((p) => p.tone === 'dark').map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
            <option value="system">跟随操作系统</option>
          </Select>
        </div>

        <div>
          <label htmlFor="ext-default-vis" className="mb-1 block text-xs text-[var(--nm-text-2)]">
            快捷收藏默认可见性（右键收藏与 Popup 新建书签时生效）
          </label>
          <Select
            id="ext-default-vis"
            value={form.defaultVisibility}
            onChange={(e) =>
              setForm({ ...form, defaultVisibility: e.target.value as BookmarkVisibility })
            }
          >
            <option value="inherit">跟随所属分组（推荐）</option>
            <option value="private">强制私密（防止误公开）</option>
            <option value="public">公开展示</option>
          </Select>
        </div>

        <div className="flex items-center justify-between rounded-lg border border-[var(--nm-border)] px-3 py-2.5 text-xs">
          <span className="text-[var(--nm-text-2)]">开启新标签页极速缓存启动台</span>
          <Switch
            aria-label="开启新标签页极速缓存启动台"
            checked={form.enableNewTabOverride}
            onCheckedChange={(enableNewTabOverride) => setForm({ ...form, enableNewTabOverride })}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={onSave}>
          {saved ? '配置已保存' : '保存配置'}
        </Button>
        <Button variant="secondary" onClick={onTestConnection}>
          <CheckCircle2 className="h-3.5 w-3.5 stroke-[1.5]" />
          测试连接
        </Button>
        <Button variant="secondary" disabled={syncing} onClick={() => triggerSync()}>
          <RefreshCw className={`h-3.5 w-3.5 stroke-[1.5] ${syncing ? 'animate-spin' : ''}`} />
          {syncing ? '同步中...' : '立即同步书签'}
        </Button>
      </div>

      {testResult ? <p className="text-xs text-[var(--nm-text-2)]">{testResult}</p> : null}
      {syncResult ? <p className="text-xs text-[var(--nm-accent-ink)]">{syncResult}</p> : null}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <OptionsApp />
  </StrictMode>,
);
