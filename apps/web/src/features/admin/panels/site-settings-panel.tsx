import type { PublicSiteConfigDTO, SiteAccessMode, ThemeMode, ViewMode } from '@navimark/shared';
import { Button, Input, Select } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link2, Loader2, Plus, Trash2, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiRequest } from '../../../lib/api-client.js';
import { applyDocumentFavicon } from '../../../lib/site-branding.js';
import { THEME_PALETTES } from '../../theme/theme-switcher.js';

export function SiteSettingsPanel() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<PublicSiteConfigDTO>({
    siteName: 'NaviMark',
    siteSubtitle: '',
    siteUrl: '',
    logoUrl: null,
    faviconUrl: null,
    accessMode: 'dual',
    defaultTheme: 'dark',
    defaultViewMode: 'card',
    footerText: '',
    icpNumber: '',
    extensionDownloadUrl: '',
    socialLinks: [],
  });
  const [savedNotice, setSavedNotice] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadingField, setUploadingField] = useState<'logoUrl' | 'faviconUrl' | null>(null);
  const [socialDraftLabel, setSocialDraftLabel] = useState('');
  const [socialDraftUrl, setSocialDraftUrl] = useState('');

  const settingsQuery = useQuery({
    queryKey: ['admin-settings'],
    queryFn: () => apiRequest<{ site: PublicSiteConfigDTO }>('/api/v1/ops/settings'),
  });

  useEffect(() => {
    if (settingsQuery.data?.site) {
      setForm({
        ...settingsQuery.data.site,
        faviconUrl: settingsQuery.data.site.faviconUrl ?? null,
        socialLinks: settingsQuery.data.site.socialLinks ?? [],
      });
    }
  }, [settingsQuery.data]);

  const handleUploadBrandAsset = async (field: 'logoUrl' | 'faviconUrl', file: File | null) => {
    if (!file) return;
    setUploadError(null);
    setUploadingField(field);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/v1/ops/upload/asset?kind=favicons', {
        method: 'POST',
        credentials: 'include',
        body: fd,
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        data?: { url: string };
        error?: { message?: string };
      };
      if (!res.ok || !json.data?.url) {
        throw new Error(json.error?.message ?? `上传失败 (HTTP ${res.status})`);
      }
      setForm((prev) => ({ ...prev, [field]: json.data!.url }));
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '图片上传失败');
    } finally {
      setUploadingField(null);
    }
  };

  const addSocialLink = () => {
    const label = socialDraftLabel.trim();
    const url = socialDraftUrl.trim();
    if (!label || !url) return;
    setForm((prev) => ({
      ...prev,
      socialLinks: [...prev.socialLinks, { label, url }],
    }));
    setSocialDraftLabel('');
    setSocialDraftUrl('');
  };

  const saveMutation = useMutation({
    mutationFn: () =>
      apiRequest<PublicSiteConfigDTO>('/api/v1/ops/settings/site', {
        method: 'PUT',
        body: JSON.stringify(form),
      }),
    onSuccess: async (saved) => {
      applyDocumentFavicon(saved.faviconUrl ?? saved.logoUrl);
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

        {/* 站点 Logo 与浏览器 Favicon 本地上传 (PRD 3.5.5 & 3.6.2) */}
        <div className="grid grid-cols-1 gap-4 rounded-xl border border-[var(--nm-border)] bg-[var(--nm-raised)]/35 p-4 sm:grid-cols-2">
          <div className="space-y-2">
            <span className="block text-xs font-medium text-[var(--nm-text-2)]">
              站点 Logo（显示在首页与后台左上角）
            </span>
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[var(--nm-border)] bg-[var(--nm-surface)] text-xs font-semibold font-mono-num">
                {form.logoUrl ? (
                  <img src={form.logoUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  (form.siteName.trim().slice(0, 1) || 'N').toUpperCase()
                )}
              </span>
              <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-surface)] px-3 text-xs text-[var(--nm-text)] hover:border-[var(--nm-border-strong)]">
                {uploadingField === 'logoUrl' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5 stroke-[1.5]" />
                )}
                <span>上传 Logo</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml,.ico"
                  className="hidden"
                  onChange={(e) => {
                    void handleUploadBrandAsset('logoUrl', e.target.files?.[0] ?? null);
                    e.target.value = '';
                  }}
                />
              </label>
              {form.logoUrl ? (
                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, logoUrl: null }))}
                  className="cursor-pointer text-[11px] text-[var(--nm-text-3)] hover:text-[var(--nm-negative)]"
                >
                  恢复首字
                </button>
              ) : null}
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-medium text-[var(--nm-text-2)]">
              浏览器标签页 Favicon（留空自动复用 Logo）
            </span>
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[var(--nm-border)] bg-[var(--nm-surface)] text-[11px] text-[var(--nm-text-3)]">
                {form.faviconUrl ? (
                  <img src={form.faviconUrl} alt="" className="h-6 w-6 object-contain" />
                ) : (
                  'ICO'
                )}
              </span>
              <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-surface)] px-3 text-xs text-[var(--nm-text)] hover:border-[var(--nm-border-strong)]">
                {uploadingField === 'faviconUrl' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5 stroke-[1.5]" />
                )}
                <span>上传 Favicon</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml,image/x-icon,.ico"
                  className="hidden"
                  onChange={(e) => {
                    void handleUploadBrandAsset('faviconUrl', e.target.files?.[0] ?? null);
                    e.target.value = '';
                  }}
                />
              </label>
              {form.faviconUrl ? (
                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, faviconUrl: null }))}
                  className="cursor-pointer text-[11px] text-[var(--nm-text-3)] hover:text-[var(--nm-negative)]"
                >
                  清除
                </button>
              ) : null}
            </div>
          </div>

          {uploadError ? (
            <p className="text-xs text-[var(--nm-negative)] sm:col-span-2">{uploadError}</p>
          ) : null}
        </div>

        {/* 公开页社交链接配置 (PRD 3.5.5) */}
        <div className="space-y-2.5 rounded-xl border border-[var(--nm-border)] bg-[var(--nm-raised)]/35 p-4">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--nm-text-2)]">
            <Link2 className="h-3.5 w-3.5 stroke-[1.5] text-[var(--nm-accent)]" />
            <span>公开页社交链接（展示在主页页脚，支持 GitHub / Blog / X / mailto: 邮箱）</span>
          </div>
          {form.socialLinks.length > 0 ? (
            <div className="space-y-1.5">
              {form.socialLinks.map((item, idx) => (
                <div
                  key={`${item.label}-${idx}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-surface)] px-3 py-1.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="shrink-0 font-medium text-[var(--nm-text)]">{item.label}</span>
                    <span className="truncate text-[var(--nm-text-3)] font-mono-num">
                      {item.url}
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label={`移除 ${item.label}`}
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        socialLinks: prev.socialLinks.filter((_, i) => i !== idx),
                      }))
                    }
                    className="cursor-pointer text-[var(--nm-text-3)] hover:text-[var(--nm-negative)]"
                  >
                    <Trash2 className="h-3.5 w-3.5 stroke-[1.5]" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-[140px_1fr_auto]">
            <Input
              value={socialDraftLabel}
              onChange={(e) => setSocialDraftLabel(e.target.value)}
              placeholder="名称（如 GitHub）"
              className="h-8 text-xs"
            />
            <Input
              value={socialDraftUrl}
              onChange={(e) => setSocialDraftUrl(e.target.value)}
              placeholder="https://github.com/yourname 或 mailto:hi@example.com"
              className="h-8 font-mono-num text-xs"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!socialDraftLabel.trim() || !socialDraftUrl.trim()}
              onClick={addSocialLink}
            >
              <Plus className="h-3.5 w-3.5 stroke-[1.5]" />
              添加链接
            </Button>
          </div>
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

        {saveMutation.isError ? (
          <p className="text-xs text-[var(--nm-negative)]">
            {saveMutation.error instanceof Error ? saveMutation.error.message : '保存失败'}
          </p>
        ) : null}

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
