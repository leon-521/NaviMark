import { z } from 'zod';

export const WALLPAPER_TYPES = ['none', 'mesh', 'bing', 'custom'] as const;
export type WallpaperType = (typeof WALLPAPER_TYPES)[number];

export const AppearanceConfigSchema = z.object({
  wallpaperType: z.enum(WALLPAPER_TYPES).default('none'),
  wallpaperUrl: z.string().nullable().default(null),
  overlayOpacity: z.number().min(0).max(0.85).default(0.45),
  glassBlurPx: z.number().int().min(0).max(28).default(16),
  accentColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, '请填写标准 6 位十六进制色值')
    .default('#e06236'),
  cardRadiusPx: z.number().int().min(6).max(20).default(12),
  openInNewTab: z.boolean().default(true),
  weatherCity: z.string().trim().max(60).default('Shanghai'),
  showSwitchboard: z.boolean().default(true),
});
export type AppearanceConfigDTO = z.infer<typeof AppearanceConfigSchema>;

export const HomelabNetworkConfigSchema = z.object({
  probeUrl: z.string().trim().max(300).default(''),
  probeTimeoutMs: z.number().int().min(200).max(5000).default(800),
  customLanSuffixes: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  healthCheckIntervalMin: z.union([z.literal(1), z.literal(5), z.literal(15)]).default(5),
  failureThreshold: z.number().int().min(1).max(5).default(2),
});
export type HomelabNetworkConfigDTO = z.infer<typeof HomelabNetworkConfigSchema>;

export const GroupShareConfigInputSchema = z.object({
  enabled: z.boolean(),
  resetToken: z.boolean().default(false),
  password: z.string().min(4, '分享密码至少 4 位').max(64).nullable().optional(),
  clearPassword: z.boolean().default(false),
  expiresAt: z.string().nullable().optional(),
});
export type GroupShareConfigInput = z.infer<typeof GroupShareConfigInputSchema>;

export const SharePasswordVerifyInputSchema = z.object({
  password: z.string().min(1, '请输入访问密码'),
});

export const TodoCreateInputSchema = z.object({
  content: z.string().trim().min(1, '待办内容不能为空').max(200),
});

export const TodoUpdateInputSchema = z.object({
  content: z.string().trim().min(1).max(200).optional(),
  isCompleted: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

export const WidgetUpdateInputSchema = z.object({
  widgets: z.array(
    z.object({
      id: z.string(),
      type: z.enum(['clock', 'weather', 'todo', 'homelab_stats']),
      configJson: z.string().default('{}'),
      visibility: z.enum(['public', 'private']).default('private'),
      sortOrder: z.number().int().min(0),
      enabled: z.boolean(),
    }),
  ),
});
