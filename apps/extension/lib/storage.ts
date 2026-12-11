import {
  type BookmarkVisibility,
  type PrivateBookmarkDTO,
  type PrivateGroupDTO,
  type PublicSiteConfigDTO,
  type ThemeMode,
  isSyncCircuitBreakerTripped,
} from '@navimark/shared';

export interface ExtensionConnectionSettings {
  serverUrl: string;
  apiToken: string;
  syncFolderName: string;
  syncDirection: 'two-way' | 'import-only';
  enableNewTabOverride: boolean;
  lanProbeUrl: string;
  themePreference: ThemeMode | 'follow_site';
  defaultVisibility: BookmarkVisibility;
}

export interface SyncMappingRecord {
  chromeBookmarkId: string;
  serverBookmarkId: string;
  contentHash: string;
  lastSyncedAt: string;
}

export interface CircuitBreakerState {
  open: boolean;
  pendingDeleteIds: string[];
  totalCount: number;
  detectedAt: string;
}

export const DEFAULT_EXT_SETTINGS: ExtensionConnectionSettings = {
  serverUrl: 'http://localhost:3000',
  apiToken: '',
  syncFolderName: 'NaviMark',
  syncDirection: 'two-way',
  enableNewTabOverride: true,
  lanProbeUrl: '',
  themePreference: 'follow_site',
  defaultVisibility: 'inherit',
};

export async function readExtSettings(): Promise<ExtensionConnectionSettings> {
  const stored = await browser.storage.local.get('nm_ext_settings');
  return {
    ...DEFAULT_EXT_SETTINGS,
    ...(stored.nm_ext_settings as Partial<ExtensionConnectionSettings> | undefined),
  };
}

export async function writeExtSettings(next: ExtensionConnectionSettings): Promise<void> {
  await browser.storage.local.set({ nm_ext_settings: next });
}

export async function readCachedBookmarks(): Promise<PrivateBookmarkDTO[]> {
  const stored = await browser.storage.local.get('nm_cached_bookmarks');
  return (stored.nm_cached_bookmarks as PrivateBookmarkDTO[] | undefined) ?? [];
}

export async function readCachedGroups(): Promise<PrivateGroupDTO[]> {
  const stored = await browser.storage.local.get('nm_cached_groups');
  return (stored.nm_cached_groups as PrivateGroupDTO[] | undefined) ?? [];
}

export async function readCachedSiteConfig(): Promise<PublicSiteConfigDTO | null> {
  const stored = await browser.storage.local.get('nm_cached_site');
  return (stored.nm_cached_site as PublicSiteConfigDTO | undefined) ?? null;
}

export async function readCachedAiConfigured(): Promise<boolean> {
  const stored = await browser.storage.local.get('nm_cached_ai_configured');
  return Boolean(stored.nm_cached_ai_configured);
}

export async function readCachedAiAutoClassifyMode(): Promise<'suggest' | 'auto'> {
  const stored = await browser.storage.local.get('nm_cached_ai_auto_mode');
  return stored.nm_cached_ai_auto_mode === 'auto' ? 'auto' : 'suggest';
}

export async function readExtActiveRoute(): Promise<'lan' | 'wan'> {
  const stored = await browser.storage.local.get('nm_ext_route');
  return stored.nm_ext_route === 'lan' ? 'lan' : 'wan';
}

export async function writeExtActiveRoute(route: 'lan' | 'wan'): Promise<void> {
  await browser.storage.local.set({ nm_ext_route: route });
}

export async function readSyncMappings(): Promise<SyncMappingRecord[]> {
  const stored = await browser.storage.local.get('nm_sync_mappings');
  return (stored.nm_sync_mappings as SyncMappingRecord[] | undefined) ?? [];
}

export async function writeSyncMappings(mappings: SyncMappingRecord[]): Promise<void> {
  await browser.storage.local.set({ nm_sync_mappings: mappings });
}

export async function readCircuitBreakerState(): Promise<CircuitBreakerState | null> {
  const stored = await browser.storage.local.get('nm_circuit_breaker');
  return (stored.nm_circuit_breaker as CircuitBreakerState | undefined) ?? null;
}

export async function writeCircuitBreakerState(state: CircuitBreakerState | null): Promise<void> {
  if (!state) {
    await browser.storage.local.remove('nm_circuit_breaker');
  } else {
    await browser.storage.local.set({ nm_circuit_breaker: state });
  }
}

export function shouldTripSyncCircuitBreaker(
  pendingDeleteCount: number,
  totalSyncedBookmarks: number,
): boolean {
  return isSyncCircuitBreakerTripped(pendingDeleteCount, totalSyncedBookmarks);
}
