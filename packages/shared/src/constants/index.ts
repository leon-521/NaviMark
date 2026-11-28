export const GROUP_VISIBILITIES = ['public', 'private', 'unlisted'] as const;
export type GroupVisibility = (typeof GROUP_VISIBILITIES)[number];

export const BOOKMARK_VISIBILITIES = ['inherit', 'public', 'private'] as const;
export type BookmarkVisibility = (typeof BOOKMARK_VISIBILITIES)[number];

export const SITE_ACCESS_MODES = ['dual', 'private_only'] as const;
export type SiteAccessMode = (typeof SITE_ACCESS_MODES)[number];

export const VIEW_MODES = ['card', 'compact', 'list'] as const;
export type ViewMode = (typeof VIEW_MODES)[number];

export const THEME_MODES = [
  'light',
  'porcelain',
  'sand',
  'sage',
  'sky',
  'blossom',
  'dark',
  'mist',
  'nord',
  'forest',
  'espresso',
  'ocean',
  'system',
] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

export const NETWORK_MODES = ['auto', 'lan', 'wan'] as const;
export type NetworkMode = (typeof NETWORK_MODES)[number];

export const ICON_TYPES = ['fetched', 'upload', 'iconify', 'letter'] as const;
export type IconType = (typeof ICON_TYPES)[number];

export const HEALTH_CHECK_TYPES = ['http', 'tcp'] as const;
export type HealthCheckType = (typeof HEALTH_CHECK_TYPES)[number];

export const HEALTH_STATUSES = ['unknown', 'up', 'degraded', 'down'] as const;
export type HealthStatus = (typeof HEALTH_STATUSES)[number];

export const LINK_CHECK_STATUSES = ['ok', 'redirect', 'restricted', 'dead'] as const;
export type LinkCheckStatus = (typeof LINK_CHECK_STATUSES)[number];

export const WIDGET_TYPES = ['clock', 'weather', 'todo', 'homelab_stats'] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];

export const API_ERROR_CODES = {
  SETUP_REQUIRED: 'SETUP_REQUIRED',
  SETUP_LOCKED: 'SETUP_LOCKED',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  DUPLICATE_BOOKMARK: 'DUPLICATE_BOOKMARK',
  RATE_LIMITED: 'RATE_LIMITED',
  SSRF_BLOCKED: 'SSRF_BLOCKED',
  AI_NOT_CONFIGURED: 'AI_NOT_CONFIGURED',
  SYNC_CIRCUIT_OPEN: 'SYNC_CIRCUIT_OPEN',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[keyof typeof API_ERROR_CODES];

export interface SearchEnginePreset {
  id: string;
  name: string;
  shortcut: string;
  urlTemplate: string;
  icon: string;
  isDefault: boolean;
  sortOrder: number;
  enabled: boolean;
}

export const DEFAULT_SEARCH_ENGINES: readonly SearchEnginePreset[] = [
  {
    id: 'se_google',
    name: 'Google',
    shortcut: 'g',
    urlTemplate: 'https://www.google.com/search?q={query}',
    icon: 'globe',
    isDefault: true,
    sortOrder: 0,
    enabled: true,
  },
  {
    id: 'se_bing',
    name: 'Bing',
    shortcut: 'b',
    urlTemplate: 'https://www.bing.com/search?q={query}',
    icon: 'search',
    isDefault: false,
    sortOrder: 1,
    enabled: true,
  },
  {
    id: 'se_github',
    name: 'GitHub',
    shortcut: 'gh',
    urlTemplate: 'https://github.com/search?q={query}',
    icon: 'git-branch',
    isDefault: false,
    sortOrder: 2,
    enabled: true,
  },
  {
    id: 'se_mdn',
    name: 'MDN Docs',
    shortcut: 'mdn',
    urlTemplate: 'https://developer.mozilla.org/zh-CN/search?q={query}',
    icon: 'book-open',
    isDefault: false,
    sortOrder: 3,
    enabled: true,
  },
  {
    id: 'se_bilibili',
    name: 'Bilibili',
    shortcut: 'bl',
    urlTemplate: 'https://search.bilibili.com/all?keyword={query}',
    icon: 'tv',
    isDefault: false,
    sortOrder: 4,
    enabled: true,
  },
] as const;

export const TRACKING_QUERY_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'spm',
  'from',
  'igshid',
  'mc_cid',
  'mc_eid',
  '_hsenc',
  '_hsmi',
  'mkt_tok',
  'vero_id',
  'oly_enc_id',
  'oly_anon_id',
]);
