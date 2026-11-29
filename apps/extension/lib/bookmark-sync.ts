import {
  type PrivateBookmarkDTO,
  isSyncCircuitBreakerTripped,
  normalizeUrl,
} from '@navimark/shared';
import {
  type SyncMappingRecord,
  readCachedBookmarks,
  readExtSettings,
  readSyncMappings,
  writeCircuitBreakerState,
  writeSyncMappings,
} from './storage.js';

export interface LocalBookmarkLeaf {
  chromeBookmarkId: string;
  title: string;
  url: string;
}

export interface ThreeWaySyncPlan {
  pushUpserts: Array<{
    chromeBookmarkId: string;
    serverBookmarkId?: string;
    title: string;
    urlWan: string;
    updatedAt: string;
  }>;
  pushDeleteIds: string[];
  localCreations: Array<{ serverBookmarkId: string; title: string; url: string }>;
  localUpdates: Array<{ chromeBookmarkId: string; title: string; url: string }>;
  localDeletes: string[];
  circuitBreakerTripped: boolean;
}

export function computeBookmarkHash(title: string, url: string): string {
  return `${title.trim()}::${normalizeUrl(url)}`;
}

/**
 * 纯函数三路合并 Diff 引擎（TECH_STACK 4.4）
 * 对比：浏览器本地书签目录 × 服务端最新书签 × 上次同步映射表，并内建防误删熔断检测
 */
export function computeThreeWaySyncDiff(params: {
  localLeaves: LocalBookmarkLeaf[];
  remoteBookmarks: PrivateBookmarkDTO[];
  mappings: SyncMappingRecord[];
  direction: 'two-way' | 'import-only';
  nowIso?: string;
}): ThreeWaySyncPlan {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const localById = new Map(params.localLeaves.map((l) => [l.chromeBookmarkId, l]));
  const remoteById = new Map(params.remoteBookmarks.map((r) => [r.id, r]));
  const mapByChrome = new Map(params.mappings.map((m) => [m.chromeBookmarkId, m]));
  const mapByServer = new Map(params.mappings.map((m) => [m.serverBookmarkId, m]));

  const pushUpserts: ThreeWaySyncPlan['pushUpserts'] = [];
  const pushDeleteIds: string[] = [];
  const localCreations: ThreeWaySyncPlan['localCreations'] = [];
  const localUpdates: ThreeWaySyncPlan['localUpdates'] = [];
  const localDeletes: string[] = [];

  // 1. 本地遍历：识别本地新增与本地修改
  for (const leaf of params.localLeaves) {
    const mapping = mapByChrome.get(leaf.chromeBookmarkId);
    const localHash = computeBookmarkHash(leaf.title, leaf.url);

    if (!mapping) {
      pushUpserts.push({
        chromeBookmarkId: leaf.chromeBookmarkId,
        title: leaf.title,
        urlWan: leaf.url,
        updatedAt: nowIso,
      });
      continue;
    }

    const remote = remoteById.get(mapping.serverBookmarkId);
    if (!remote) {
      // 远端已删除（仅双向模式下删除本地）
      if (params.direction === 'two-way') {
        localDeletes.push(leaf.chromeBookmarkId);
      }
      continue;
    }

    const remoteUrl = remote.urlWan || remote.urlLan || '';
    const remoteHash = computeBookmarkHash(remote.title, remoteUrl);
    if (localHash !== mapping.contentHash && remoteHash === mapping.contentHash) {
      pushUpserts.push({
        chromeBookmarkId: leaf.chromeBookmarkId,
        serverBookmarkId: remote.id,
        title: leaf.title,
        urlWan: leaf.url,
        updatedAt: nowIso,
      });
    } else if (remoteHash !== mapping.contentHash && params.direction === 'two-way') {
      localUpdates.push({
        chromeBookmarkId: leaf.chromeBookmarkId,
        title: remote.title,
        url: remoteUrl,
      });
    }
  }

  // 2. 映射表遍历：识别本地已删项（双向模式下推服务端软删除）
  if (params.direction === 'two-way') {
    for (const mapping of params.mappings) {
      if (!localById.has(mapping.chromeBookmarkId) && remoteById.has(mapping.serverBookmarkId)) {
        pushDeleteIds.push(mapping.serverBookmarkId);
      }
    }
  }

  // 3. 远端遍历：识别云端新增项（双向模式下写入浏览器目标目录）
  if (params.direction === 'two-way') {
    for (const remote of params.remoteBookmarks) {
      const url = remote.urlWan || remote.urlLan;
      if (!url || mapByServer.has(remote.id)) continue;
      localCreations.push({
        serverBookmarkId: remote.id,
        title: remote.title,
        url,
      });
    }
  }

  const circuitBreakerTripped = isSyncCircuitBreakerTripped(
    pushDeleteIds.length,
    Math.max(params.mappings.length, params.remoteBookmarks.length),
  );

  return {
    pushUpserts,
    pushDeleteIds,
    localCreations,
    localUpdates,
    localDeletes,
    circuitBreakerTripped,
  };
}

async function ensureSyncFolderId(folderName: string): Promise<string> {
  const tree = await browser.bookmarks.getTree();
  const rootChildren = tree[0]?.children ?? [];
  const barNode = rootChildren[0] ?? tree[0];
  const existing = (barNode?.children ?? []).find((node) => !node.url && node.title === folderName);
  if (existing) return existing.id;

  const created = await browser.bookmarks.create({
    parentId: barNode?.id,
    title: folderName,
  });
  return created.id;
}

async function listLocalLeaves(folderId: string): Promise<LocalBookmarkLeaf[]> {
  const children = await browser.bookmarks.getChildren(folderId);
  return children
    .filter((node): node is typeof node & { url: string } => Boolean(node.url))
    .map((node) => ({
      chromeBookmarkId: node.id,
      title: node.title,
      url: node.url,
    }));
}

let syncInFlight: Promise<{
  status: 'ok' | 'circuit_open' | 'unconfigured' | 'error';
  pushed: number;
  pulled: number;
}> | null = null;

export async function runBrowserBookmarkSync(options?: {
  forceDeletes?: boolean;
  restoreFromCloud?: boolean;
}): Promise<{
  status: 'ok' | 'circuit_open' | 'unconfigured' | 'error';
  pushed: number;
  pulled: number;
}> {
  if (syncInFlight) {
    return syncInFlight;
  }
  const job = executeBrowserBookmarkSync(options).finally(() => {
    syncInFlight = null;
  });
  syncInFlight = job;
  return job;
}

async function executeBrowserBookmarkSync(options?: {
  forceDeletes?: boolean;
  restoreFromCloud?: boolean;
}): Promise<{
  status: 'ok' | 'circuit_open' | 'unconfigured' | 'error';
  pushed: number;
  pulled: number;
}> {
  const settings = await readExtSettings();
  if (!settings.serverUrl || !settings.apiToken) {
    return { status: 'unconfigured', pushed: 0, pulled: 0 };
  }

  const folderId = await ensureSyncFolderId(settings.syncFolderName || 'NaviMark');
  const localLeaves = await listLocalLeaves(folderId);
  const remoteBookmarks = await readCachedBookmarks();
  const nowIso = new Date().toISOString();

  // 从云端全量恢复模式：先按归一化 URL 复用本地尚存书签，仅补齐缺失条目，避免重复创建并绝不推送本地删除
  if (options?.restoreFromCloud) {
    const localByNorm = new Map(localLeaves.map((l) => [normalizeUrl(l.url), l]));
    const nextMappings = new Map<string, SyncMappingRecord>();
    let pulled = 0;

    for (const remote of remoteBookmarks) {
      const targetUrl = remote.urlWan || remote.urlLan;
      if (!targetUrl) continue;
      const existingLocal = localByNorm.get(normalizeUrl(targetUrl));
      if (existingLocal) {
        if (existingLocal.title !== remote.title || existingLocal.url !== targetUrl) {
          await browser.bookmarks.update(existingLocal.chromeBookmarkId, {
            title: remote.title,
            url: targetUrl,
          });
          pulled += 1;
        }
        nextMappings.set(remote.id, {
          chromeBookmarkId: existingLocal.chromeBookmarkId,
          serverBookmarkId: remote.id,
          contentHash: computeBookmarkHash(remote.title, targetUrl),
          lastSyncedAt: nowIso,
        });
      } else {
        const created = await browser.bookmarks.create({
          parentId: folderId,
          title: remote.title,
          url: targetUrl,
        });
        nextMappings.set(remote.id, {
          chromeBookmarkId: created.id,
          serverBookmarkId: remote.id,
          contentHash: computeBookmarkHash(remote.title, targetUrl),
          lastSyncedAt: nowIso,
        });
        pulled += 1;
      }
    }

    await writeSyncMappings([...nextMappings.values()]);
    await writeCircuitBreakerState(null);
    return { status: 'ok', pushed: 0, pulled };
  }

  const mappings = await readSyncMappings();
  const plan = computeThreeWaySyncDiff({
    localLeaves,
    remoteBookmarks,
    mappings,
    direction: settings.syncDirection,
  });

  if (plan.circuitBreakerTripped && !options?.forceDeletes) {
    await writeCircuitBreakerState({
      open: true,
      pendingDeleteIds: plan.pushDeleteIds,
      totalCount: Math.max(mappings.length, remoteBookmarks.length),
      detectedAt: nowIso,
    });
    return { status: 'circuit_open', pushed: 0, pulled: 0 };
  }

  const nextMappings = new Map(mappings.map((m) => [m.serverBookmarkId, m]));
  const chromeToServerId = new Map(mappings.map((m) => [m.chromeBookmarkId, m.serverBookmarkId]));

  // 推送变更至服务端：若服务端拒绝（401 / 409 熔断 / 5xx）立即中止，绝不继续破坏本地或清空熔断态
  if (plan.pushUpserts.length > 0 || plan.pushDeleteIds.length > 0) {
    const base = settings.serverUrl.replace(/\/+$/, '');
    const res = await fetch(`${base}/api/v1/ops/sync/push`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${settings.apiToken}`,
      },
      body: JSON.stringify({
        clientId: `ext_${settings.syncFolderName}`,
        clientType: 'extension',
        upserts: plan.pushUpserts.map((u) => ({
          id: u.serverBookmarkId,
          title: u.title,
          urlWan: u.urlWan,
          visibility: 'private',
          updatedAt: u.updatedAt,
        })),
        deleteIds: plan.pushDeleteIds,
        forceDeletes: Boolean(options?.forceDeletes),
      }),
    });

    if (res.status === 409) {
      await writeCircuitBreakerState({
        open: true,
        pendingDeleteIds: plan.pushDeleteIds,
        totalCount: Math.max(mappings.length, remoteBookmarks.length),
        detectedAt: nowIso,
      });
      return { status: 'circuit_open', pushed: 0, pulled: 0 };
    }

    if (!res.ok) {
      return { status: 'error', pushed: 0, pulled: 0 };
    }

    const json = (await res.json()) as {
      ok?: boolean;
      data?: { appliedIds: Array<{ localIndex: number; serverId: string }> };
    };
    if (!json.ok || !json.data) {
      return { status: 'error', pushed: 0, pulled: 0 };
    }

    for (const applied of json.data.appliedIds) {
      const src = plan.pushUpserts[applied.localIndex];
      if (!src) continue;
      nextMappings.set(applied.serverId, {
        chromeBookmarkId: src.chromeBookmarkId,
        serverBookmarkId: applied.serverId,
        contentHash: computeBookmarkHash(src.title, src.urlWan),
        lastSyncedAt: nowIso,
      });
    }
    for (const delId of plan.pushDeleteIds) {
      nextMappings.delete(delId);
    }
  }

  // 应用云端变更到浏览器本地目录，并同步更新/清理映射表哈希，避免重复更新循环与孤儿映射
  for (const creation of plan.localCreations) {
    const created = await browser.bookmarks.create({
      parentId: folderId,
      title: creation.title,
      url: creation.url,
    });
    nextMappings.set(creation.serverBookmarkId, {
      chromeBookmarkId: created.id,
      serverBookmarkId: creation.serverBookmarkId,
      contentHash: computeBookmarkHash(creation.title, creation.url),
      lastSyncedAt: nowIso,
    });
  }

  for (const upd of plan.localUpdates) {
    await browser.bookmarks.update(upd.chromeBookmarkId, { title: upd.title, url: upd.url });
    const serverId = chromeToServerId.get(upd.chromeBookmarkId);
    if (serverId) {
      nextMappings.set(serverId, {
        chromeBookmarkId: upd.chromeBookmarkId,
        serverBookmarkId: serverId,
        contentHash: computeBookmarkHash(upd.title, upd.url),
        lastSyncedAt: nowIso,
      });
    }
  }

  for (const delChromeId of plan.localDeletes) {
    await browser.bookmarks.remove(delChromeId).catch(() => {});
    const serverId = chromeToServerId.get(delChromeId);
    if (serverId) {
      nextMappings.delete(serverId);
    }
  }

  await writeSyncMappings([...nextMappings.values()]);
  await writeCircuitBreakerState(null);

  return {
    status: 'ok',
    pushed: plan.pushUpserts.length,
    pulled: plan.localCreations.length + plan.localUpdates.length,
  };
}
