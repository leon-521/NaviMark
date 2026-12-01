import type { PublicSiteConfigDTO, SiteAccessMode, ThemeMode, ViewMode } from '@navimark/shared';
import { Button, Input, Select } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { apiRequest } from '../../../lib/api-client.js';
import { THEME_PALETTES } from '../../theme/theme-switcher.js';

export function SiteSettingsPanel() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<PublicSiteConfigDTO>({
    siteName: 'NaviMark',
    siteSubtitle: '',
    siteUrl: '',
    logoUrl: null,
    accessMode: 'dual',
    defaultTheme: 'dark',
    defaultViewMode: 'card',
    footerText: '',
    icpNumber: '',
    extensionDownloadUrl: '',
    socialLinks: [],
  });
  const [savedNotice, setSavedNotice] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ['admin-settings'],
    queryFn: () => apiRequest<{ site: PublicSiteConfigDTO }>('/api/v1/ops/settings'),
  });

  useEffect(() => {
    if (settingsQuery.data?.site) {
      setForm(settingsQuery.data.site);
    }
  }, [settingsQuery.data]);

  const saveMutation = useMutation({
    mutationFn: () =>
      apiRequest<PublicSiteConfigDTO>('/api/v1/ops/settings/site', {
        method: 'PUT',
        body: JSON.stringify(form),
      }),
    onSuccess: async () => {
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin-settings'] }),
        queryClient.invalidateQueries({ queryKey: ['public-bootstrap'] }),
        queryClient.invalidateQueries({ queryKey: ['workspace-bootstrap'] }),
        queryClient.invalidateQueries({ queryKey: ['setup-status'] }),
      ]);
    },
  });

  return (
    <div className="nm-panel w-full rounded-xl p-5">
      <h1 className="text-sm font-semibold text-[var(--nm-text)]">站点与访问模式设置</h1>
      <p className="mt-0.5 text-xs text-[var(--nm-text-3)]">
        管理公开页品牌信息、站点根网址及「公开+私有双态 / 全站仅登录后可见」全局权限开关
      </p>

      <form
        className="mt-5 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          saveMutation.mutate();
        }}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="st-name" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
              网站名称
            </label>
            <Input
              id="st-name"
              value={form.siteName}
              onChange={(e) => setForm({ ...form, siteName: e.target.value })}
              required
            />
          </div>
          <div>
            <label htmlFor="st-url" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
              站点根网址（用于生成分享链接与 OG）
            </label>
            <Input
              id="st-url"
              value={form.siteUrl}
              onChange={(e) => setForm({ ...form, siteUrl: e.target.value })}
              placeholder="https://nav.example.com"
              className="font-mono-num"
            />
          </div>
        </div>

        <div>
          <label htmlFor="st-sub" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
            站点副标题 / 公开页简介
          </label>
          <Input
            id="st-sub"
            value={form.siteSubtitle}
            onChange={(e) => setForm({ ...form, siteSubtitle: e.target.value })}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="st-access" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
              首页访问模式
            </label>
            <Select
              id="st-access"
              value={form.accessMode}
              onChange={(e) => setForm({ ...form, accessMode: e.target.value as SiteAccessMode })}
            >
              <option value="dual">公开 + 私有双态</option>
              <option value="private_only">全站仅登录后可见</option>
            </Select>
          </div>
          <div>
            <label htmlFor="st-theme" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
              默认主题
            </label>
            <Select
              id="st-theme"
              value={form.defaultTheme}
              onChange={(e) => setForm({ ...form, defaultTheme: e.target.value as ThemeMode })}
            >
              <optgroup label="浅色系（6 套）">
                {THEME_PALETTES.filter((p) => p.tone === 'light').map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="深色系（6 套）">
                {THEME_PALETTES.filter((p) => p.tone === 'dark').map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
              <option value="system">跟随系统</option>
            </Select>
          </div>
          <div>
            <label htmlFor="st-view" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
              默认视图
            </label>
            <Select
              id="st-view"
              value={form.defaultViewMode}
              onChange={(e) => setForm({ ...form, defaultViewMode: e.target.value as ViewMode })}
            >
              <option value="card">标准卡片</option>
              <option value="compact">紧凑图标墙</option>
              <option value="list">极客列表</option>
            </Select>
          </div>
        </div>

        <div>
          <label htmlFor="st-ext-url" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
            浏览器扩展下载地址（Chrome 商店 / Edge 商店 / GitHub Releases / 自托管压缩包链接）
          </label>
          <Input
            id="st-ext-url"
            value={form.extensionDownloadUrl}
            onChange={(e) => setForm({ ...form, extensionDownloadUrl: e.target.value })}
            placeholder="https://github.com/your-org/navimark/releases/latest（留空则展示本地安装指引）"
            className="font-mono-num"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="st-footer" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
              页脚版权文案
            </label>
            <Input
              id="st-footer"
              value={form.footerText}
              onChange={(e) => setForm({ ...form, footerText: e.target.value })}
              placeholder="© 2026 NaviMark"
            />
          </div>
          <div>
            <label htmlFor="st-icp" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
              ICP / 备案号（可选）
            </label>
            <Input
              id="st-icp"
              value={form.icpNumber}
              onChange={(e) => setForm({ ...form, icpNumber: e.target.value })}
              placeholder="京ICP备XXXXXXXX号-1"
            />
          </div>
        </div>

        <div className="flex items-center gap-3 pt-2">
          <Button type="submit" variant="primary" disabled={saveMutation.isPending}>
            {saveMutation.isPending ? '正在保存...' : '保存站点设置'}
          </Button>
          {savedNotice ? (
            <span className="text-xs text-[var(--nm-positive)]">已保存生效</span>
          ) : null}
        </div>
      </form>
    </div>
  );
}
