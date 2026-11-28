import type { PublicBookmarkDTO, PublicGroupDTO } from '@navimark/shared';
import { Dexie, type EntityTable } from 'dexie';

export interface OfflineSyncMeta {
  key: string;
  value: string;
}

/**
 * Dexie.js 本地持久化缓存库（TECH_STACK 2.2 & 4.3）
 * 支撑 PWA 离线只读镜像与新标签页 < 200ms 零延迟首屏渲染
 */
export class NaviMarkLocalDB extends Dexie {
  bookmarks!: EntityTable<PublicBookmarkDTO, 'id'>;
  groups!: EntityTable<PublicGroupDTO, 'id'>;
  meta!: EntityTable<OfflineSyncMeta, 'key'>;

  constructor() {
    super('navimark_local_v1');
    this.version(1).stores({
      bookmarks: 'id, groupId, isPinned, sortOrder',
      groups: 'id, parentId, sortOrder',
      meta: 'key',
    });
  }
}

export const localDb = new NaviMarkLocalDB();
