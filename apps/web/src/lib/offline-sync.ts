import type { PublicBookmarkDTO, PublicGroupDTO } from '@navimark/shared';
import { useEffect, useState } from 'react';
import { localDb } from './db-dexie.js';

/**
 * 写入本地 IndexedDB 离线只读镜像（PRD 3.1.1 / TECH_STACK 2.2）
 */
export async function persistOfflineSnapshot(
  groups: PublicGroupDTO[],
  bookmarks: PublicBookmarkDTO[],
): Promise<void> {
  try {
    await localDb.transaction('rw', localDb.groups, localDb.bookmarks, localDb.meta, async () => {
      await localDb.groups.clear();
      await localDb.bookmarks.clear();
      if (groups.length > 0) await localDb.groups.bulkPut(groups);
      if (bookmarks.length > 0) await localDb.bookmarks.bulkPut(bookmarks);
      await localDb.meta.put({ key: 'last_synced_at', value: new Date().toISOString() });
    });
  } catch {
    // 忽略隐私浏览模式下 IndexedDB 不可用异常
  }
}

export async function readOfflineSnapshot(): Promise<{
  groups: PublicGroupDTO[];
  bookmarks: PublicBookmarkDTO[];
  lastSyncedAt: string | null;
}> {
  try {
    const [groups, bookmarks, meta] = await Promise.all([
      localDb.groups.orderBy('sortOrder').toArray(),
      localDb.bookmarks.orderBy('sortOrder').toArray(),
      localDb.meta.get('last_synced_at'),
    ]);
    return {
      groups,
      bookmarks,
      lastSyncedAt: meta?.value ?? null,
    };
  } catch {
    return { groups: [], bookmarks: [], lastSyncedAt: null };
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
