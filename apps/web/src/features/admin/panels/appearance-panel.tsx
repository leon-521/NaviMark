import type { AppearanceConfigDTO, WallpaperType } from '@navimark/shared';
import { Button, Input, Select, Switch } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiRequest } from '../../../lib/api-client.js';

const ACCENT_PRESETS = ['#e06236', '#c2481f', '#2e8b57', '#3b82f6', '#d97706', '#a1a1aa'];

export function AppearancePanel() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<AppearanceConfigDTO>({
    wallpaperType: 'none',
    wallpaperUrl: null,
    overlayOpacity: 0.45,
    glassBlurPx: 16,
    accentColor: '#e06236',
    cardRadiusPx: 12,
    openInNewTab: true,
    weatherCity: 'Shanghai',
    showSwitchboard: true,
  });
  const [savedNotice, setSavedNotice] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ['admin-settings'],
    queryFn: () => apiRequest<{ appearance: AppearanceConfigDTO }>('/api/v1/ops/settings'),
  });

  useEffect(() => {
    if (settingsQuery.data?.appearance) {
      setForm(settingsQuery.data.appearance);
    }
  }, [settingsQuery.data]);

  const saveMutation = useMutation({
    mutationFn: () =>
      apiRequest<AppearanceConfigDTO>('/api/v1/ops/settings/appearance', {
        method: 'PUT',
        body: JSON.stringify(form),
      }),
    onSuccess: async () => {
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin-settings'] }),
        queryClient.invalidateQueries({ queryKey: ['public-bootstrap'] }),
      ]);
    },
  });

  const bingMutation = useMutation({
    mutationFn: () => apiRequest<{ url: string; copyright: string }>('/api/v1/ops/wallpaper/bing'),
    onSuccess: (data) => {
      setForm((prev) => ({ ...prev, wallpaperType: 'bing', wallpaperUrl: data.url }));
    },
  });

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/v1/ops/upload/asset?kind=wallpapers', {
        method: 'POST',
        credentials: 'include',
        body: fd,
      });
      const json = (await res.json()) as {
        ok: boolean;
        data?: { url: string };
        error?: { message: string };
      };
      if (!res.ok || !json.ok || !json.data) {
        throw new Error(json.error?.message ?? '上传失败');
      }
      return json.data;
    },
    onSuccess: ({ url }) => {
      setForm((prev) => ({ ...prev, wallpaperType: 'custom', wallpaperUrl: url }));
    },
  });

  return (
    <div className="nm-panel w-full space-y-5 rounded-xl p-5">
      <div>
        <h1 className="text-sm font-semibold text-[var(--nm-text)]">外观美学与桌面体验</h1>
        <p className="mt-0.5 text-xs text-[var(--nm-text-3)]">
          配置壁纸、背景暗角遮罩、卡片毛玻璃模糊度、自定义强调色、圆角与小组件开关
        </p>
      </div>

      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          saveMutation.mutate();
        }}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="ap-wp-type" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
              背景壁纸模式
            </label>
            <Select
              id="ap-wp-type"
              value={form.wallpaperType}
              onChange={(e) => setForm({ ...form, wallpaperType: e.target.value as WallpaperType })}
            >
              <option value="none">纯色极简（遵循主题底色）</option>
              <option value="mesh">石雾低饱和渐变</option>
              <option value="bing">Bing 每日一图</option>
              <option value="custom">自定义本地上传 / 外链壁纸</option>
            </Select>
          </div>

          <div>
            <label htmlFor="ap-city" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
              天气小组件默认城市
            </label>
            <Input
              id="ap-city"
              value={form.weatherCity}
              onChange={(e) => setForm({ ...form, weatherCity: e.target.value })}
              placeholder="Shanghai / Beijing / Tokyo"
            />
          </div>
        </div>

        {form.wallpaperType === 'bing' ? (
          <div className="flex items-center justify-between rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)]/40 px-3 py-2.5 text-xs">
            <span className="truncate text-[var(--nm-text-2)]">
              {form.wallpaperUrl ? '已同步今日 Bing 壁纸' : '点击拉取今日 Bing 高清壁纸'}
            </span>
            <Button
              type="button"
              size="sm"
              onClick={() => bingMutation.mutate()}
              disabled={bingMutation.isPending}
            >
              <Image className="h-3.5 w-3.5 stroke-[1.5]" />
              获取今日壁纸
            </Button>
          </div>
        ) : null}

        {form.wallpaperType === 'custom' ? (
          <div className="space-y-2 rounded-lg border border-[var(--nm-border)] p-3 text-xs">
            <div className="flex items-center gap-2">
              <Upload className="h-3.5 w-3.5 stroke-[1.5] text-[var(--nm-text-3)]" />
              <input
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) uploadMutation.mutate(f);
                }}
                className="cursor-pointer text-xs text-[var(--nm-text-2)]"
              />
            </div>
            <Input
              value={form.wallpaperUrl ?? ''}
              onChange={(e) => setForm({ ...form, wallpaperUrl: e.target.value || null })}
              placeholder="/assets/wallpapers/... 或 https://..."
              className="font-mono-num"
            />
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="ap-overlay" className="mb-1 block text-xs text-[var(--nm-text-2)]">
              背景暗角遮罩强度：
              <span className="font-mono-num">{Math.round(form.overlayOpacity * 100)}%</span>
            </label>
            <input
              id="ap-overlay"
              type="range"
              min={0}
              max={0.85}
              step={0.05}
              value={form.overlayOpacity}
              onChange={(e) => setForm({ ...form, overlayOpacity: Number(e.target.value) })}
              className="w-full accent-[var(--nm-accent)]"
            />
          </div>
          <div>
            <label htmlFor="ap-blur" className="mb-1 block text-xs text-[var(--nm-text-2)]">
              毛玻璃模糊度：<span className="font-mono-num">{form.glassBlurPx} px</span>
            </label>
            <input
              id="ap-blur"
              type="range"
              min={0}
              max={28}
              step={2}
              value={form.glassBlurPx}
              onChange={(e) => setForm({ ...form, glassBlurPx: Number(e.target.value) })}
              className="w-full accent-[var(--nm-accent)]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <span className="mb-1.5 block text-xs text-[var(--nm-text-2)]">主题强调色</span>
            <div className="flex items-center gap-2">
              {ACCENT_PRESETS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setForm({ ...form, accentColor: hex })}
                  style={{ backgroundColor: hex }}
                  aria-label={`选择强调色 ${hex}`}
                  className={`h-6 w-6 cursor-pointer rounded-full border-2 ${
                    form.accentColor.toLowerCase() === hex
                      ? 'border-white scale-110'
                      : 'border-transparent'
                  }`}
                />
              ))}
              <Input
                value={form.accentColor}
                onChange={(e) => setForm({ ...form, accentColor: e.target.value })}
                className="h-7 w-24 text-xs font-mono-num"
              />
            </div>
          </div>

          <div>
            <label htmlFor="ap-radius" className="mb-1 block text-xs text-[var(--nm-text-2)]">
              卡片圆角：<span className="font-mono-num">{form.cardRadiusPx} px</span>
            </label>
            <input
              id="ap-radius"
              type="range"
              min={6}
              max={20}
              step={2}
              value={form.cardRadiusPx}
              onChange={(e) => setForm({ ...form, cardRadiusPx: Number(e.target.value) })}
              className="w-full accent-[var(--nm-accent)]"
            />
          </div>
        </div>

        <div className="space-y-2.5 rounded-lg border border-[var(--nm-border)] p-3.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-[var(--nm-text-2)]">书签默认在新标签页打开</span>
            <Switch
              checked={form.openInNewTab}
              onCheckedChange={(openInNewTab) => setForm({ ...form, openInNewTab })}
            />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[var(--nm-text-2)]">登录后显示顶部 7:5 仪表条与小组件</span>
            <Switch
              checked={form.showSwitchboard}
              onCheckedChange={(showSwitchboard) => setForm({ ...form, showSwitchboard })}
            />
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Button type="submit" variant="primary" disabled={saveMutation.isPending}>
            {saveMutation.isPending ? '正在保存...' : '保存外观配置'}
          </Button>
          {savedNotice ? <span className="text-xs text-[var(--nm-positive)]">已保存</span> : null}
        </div>
      </form>
    </div>
  );
}
