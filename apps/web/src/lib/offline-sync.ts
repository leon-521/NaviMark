import type { PublicBookmarkDTO, PublicGroupDTO } from '@navimark/shared';
import { useEffect, useState } from 'react';
import { localDb } from './db-dexie.js';

export type OfflineSnapshotScope = 'public' | 'owner';

/**
 * 写入本地 IndexedDB 离线只读镜像（带 public/owner 作用域标记，防退出登录或访客预览泄密）
 */
export async function persistOfflineSnapshot(
  groups: PublicGroupDTO[],
  bookmarks: PublicBookmarkDTO[],
  scope: OfflineSnapshotScope = 'public',
): Promise<void> {
  try {
    await localDb.transaction('rw', localDb.groups, localDb.bookmarks, localDb.meta, async () => {
      await localDb.groups.clear();
      await localDb.bookmarks.clear();
      if (groups.length > 0) await localDb.groups.bulkPut(groups);
      if (bookmarks.length > 0) await localDb.bookmarks.bulkPut(bookmarks);
      await localDb.meta.bulkPut([
        { key: 'last_synced_at', value: new Date().toISOString() },
        { key: 'snapshot_scope', value: scope },
      ]);
    });
  } catch {
    // 忽略隐私浏览模式下 IndexedDB 不可用异常
  }
}

export async function clearOfflineSnapshot(): Promise<void> {
  try {
    await localDb.transaction('rw', localDb.groups, localDb.bookmarks, localDb.meta, async () => {
      await localDb.groups.clear();
      await localDb.bookmarks.clear();
      await localDb.meta.clear();
    });
  } catch {
    // ignore
  }
}

export async function readOfflineSnapshot(): Promise<{
  groups: PublicGroupDTO[];
  bookmarks: PublicBookmarkDTO[];
  lastSyncedAt: string | null;
  scope: OfflineSnapshotScope;
}> {
  try {
    const [groups, bookmarks, meta, scopeMeta] = await Promise.all([
      localDb.groups.orderBy('sortOrder').toArray(),
      localDb.bookmarks.orderBy('sortOrder').toArray(),
      localDb.meta.get('last_synced_at'),
      localDb.meta.get('snapshot_scope'),
    ]);
    return {
      groups,
      bookmarks,
      lastSyncedAt: meta?.value ?? null,
      scope: scopeMeta?.value === 'owner' ? 'owner' : 'public',
    };
  } catch {
    return { groups: [], bookmarks: [], lastSyncedAt: null, scope: 'public' };
  }
}

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return online;
}
