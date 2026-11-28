import type { PublicSiteConfigDTO, SyncPullResponseDTO } from '@navimark/shared';
import { runBrowserBookmarkSync } from '../lib/bookmark-sync.js';
import { readCachedBookmarks, readCachedGroups, readExtSettings } from '../lib/storage.js';

export default defineBackground(() => {
  // 注册每 5 分钟后台静默增量同步
  browser.alarms.create('navimark-incremental-sync', { periodInMinutes: 5 });

  browser.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name !== 'navimark-incremental-sync') return;
    await pullIncrementalUpdates();
  });

  // 监听 Content Script / Options / Popup / NewTab 消息
  browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    const msg = message as {
      type?: string;
      probeUrl?: string;
      timeoutMs?: number;
      forceDeletes?: boolean;
      restoreFromCloud?: boolean;
      forceFull?: boolean;
    };

    if (msg.type === 'LAN_PROBE') {
      runExtensionLanProbe(msg.probeUrl, msg.timeoutMs ?? 800).then(sendResponse);
      return true;
    }

    if (msg.type === 'PULL_LATEST_SNAPSHOT') {
      pullIncrementalUpdates({ forceFull: msg.forceFull }).then(sendResponse);
      return true;
    }

    if (msg.type === 'RUN_BOOKMARK_SYNC') {
      pullIncrementalUpdates()
        .then(() =>
          runBrowserBookmarkSync({
            forceDeletes: msg.forceDeletes,
            restoreFromCloud: msg.restoreFromCloud,
          }),
        )
        .then(sendResponse);
      return true;
    }

    return false;
  });

  // Omnibox 地址栏快捷检索 (输入 nm + 关键词：PRD 3.1.2)
  browser.omnibox.onInputChanged.addListener(async (text, suggest) => {
    const query = text.trim().toLowerCase();
    if (!query) return;
    const cached = await readCachedBookmarks();
    const matches = cached
      .filter(
        (b) =>
          b.title.toLowerCase().includes(query) || (b.urlWan ?? '').toLowerCase().includes(query),
      )
      .slice(0, 6);

    suggest(
      matches.map((m) => ({
        content: m.urlWan || m.urlLan || '',
        description: `${m.title} — ${m.urlWan || m.urlLan || ''}`,
      })),
    );
  });

  browser.omnibox.onInputEntered.addListener(async (text) => {
    if (text.startsWith('http://') || text.startsWith('https://')) {
      await browser.tabs.create({ url: text });
      return;
    }
    const settings = await readExtSettings();
    await browser.tabs.create({ url: settings.serverUrl });
  });
});

async function runExtensionLanProbe(
  overrideUrl?: string,
  timeoutMs = 800,
): Promise<{ route: 'lan' | 'wan'; latencyMs: number | null }> {
  const settings = await readExtSettings();
  const cachedProbe = await browser.storage.local.get('nm_cached_lan_probe_url');
  const targetUrl =
    overrideUrl?.trim() ||
    settings.lanProbeUrl.trim() ||
    ((cachedProbe.nm_cached_lan_probe_url as string | undefined) ?? '').trim();
  if (!targetUrl) return { route: 'wan', latencyMs: null };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = performance.now();

  try {
    const res = await fetch(targetUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (res.ok) {
      return { route: 'lan', latencyMs: Math.round(performance.now() - start) };
    }
    return { route: 'wan', latencyMs: null };
  } catch {
    return { route: 'wan', latencyMs: null };
  } finally {
    clearTimeout(timer);
  }
}

async function pullIncrementalUpdates(options?: {
  forceFull?: boolean;
}): Promise<{ ok: boolean }> {
  const settings = await readExtSettings();
  if (!settings.serverUrl) return { ok: false };

  const base = settings.serverUrl.replace(/\/+$/, '');
  const authHeaders: Record<string, string> = settings.apiToken
    ? { authorization: `Bearer ${settings.apiToken}` }
    : {};

  try {
    // 1. 同步站点配置（主题、名称、默认视图、版权与备案号）与 Homelab 探针地址
    if (settings.apiToken) {
      const siteRes = await fetch(`${base}/api/v1/ops/settings`, { headers: authHeaders }).catch(
        () => null,
      );
      if (siteRes?.ok) {
        const siteJson = (await siteRes.json()) as {
          ok?: boolean;
          data?: { site?: PublicSiteConfigDTO; homelab?: { probeUrl?: string } };
        };
        if (siteJson.ok && siteJson.data?.site) {
          await browser.storage.local.set({
            nm_cached_site: siteJson.data.site,
            ...(siteJson.data.homelab?.probeUrl
              ? { nm_cached_lan_probe_url: siteJson.data.homelab.probeUrl }
              : {}),
          });
        }
      }
    } else {
      // 未配置 API Token 时，直接从公开 bootstrap 缓存站点主题、公开分组与公开书签，开箱即用
      const pubRes = await fetch(`${base}/api/v1/public/bootstrap`).catch(() => null);
      if (pubRes?.ok) {
        const pubJson = (await pubRes.json()) as {
          ok?: boolean;
          data?: {
            site?: PublicSiteConfigDTO;
            groups?: Array<Record<string, unknown>>;
            bookmarks?: Array<Record<string, unknown>>;
          };
        };
        if (pubJson.ok && pubJson.data) {
          await browser.storage.local.set({
            ...(pubJson.data.site ? { nm_cached_site: pubJson.data.site } : {}),
            ...(pubJson.data.groups ? { nm_cached_groups: pubJson.data.groups } : {}),
            ...(pubJson.data.bookmarks ? { nm_cached_bookmarks: pubJson.data.bookmarks } : {}),
          });
        }
      }
      return { ok: true };
    }

    // 2. 同步 AI 引擎启用状态
    const aiRes = await fetch(`${base}/api/v1/ai/status`, { headers: authHeaders }).catch(
      () => null,
    );
    if (aiRes?.ok) {
      const aiJson = (await aiRes.json()) as { ok?: boolean; data?: { configured?: boolean } };
      if (aiJson.ok) {
        await browser.storage.local.set({
          nm_cached_ai_configured: Boolean(aiJson.data?.configured),
        });
      }
    }

    // 3. 增量拉取书签与完整分组目录（若缓存为空、缺失 tags 或强制全量刷新则重置游标）
    const existing = await readCachedBookmarks();
    const existingGroups = await readCachedGroups();
    const needsFullBackfill =
      Boolean(options?.forceFull) ||
      existing.length === 0 ||
      existingGroups.length === 0 ||
      existing.some((b) => !Array.isArray(b.tags));

    const cursorStore = await browser.storage.local.get('nm_sync_cursor');
    const since = needsFullBackfill
      ? '1970-01-01T00:00:00.000Z'
      : ((cursorStore.nm_sync_cursor as string | undefined) ?? '1970-01-01T00:00:00.000Z');

    const res = await fetch(`${base}/api/v1/ops/sync/pull?since=${encodeURIComponent(since)}`, {
      headers: authHeaders,
    });
    if (!res.ok) return { ok: false };

    const body = (await res.json()) as { ok: boolean; data: SyncPullResponseDTO };
    if (!body.ok) return { ok: false };

    const map = new Map(
      (needsFullBackfill ? [] : existing).map((b) => [b.id, { ...b, tags: b.tags ?? [] }]),
    );
    for (const updated of body.data.bookmarks) {
      map.set(updated.id, { ...updated, tags: updated.tags ?? [] });
    }
    for (const removedId of body.data.deletedBookmarkIds) {
      map.delete(removedId);
    }

    const groupMap = new Map((needsFullBackfill ? [] : existingGroups).map((g) => [g.id, g]));
    for (const g of body.data.groups) {
      groupMap.set(g.id, g);
    }
    for (const delG of body.data.deletedGroupIds) {
      groupMap.delete(delG);
    }

    const sortedBookmarks = [...map.values()].sort((a, b) => a.sortOrder - b.sortOrder);
    const sortedGroups = [...groupMap.values()].sort((a, b) => a.sortOrder - b.sortOrder);

    await browser.storage.local.set({
      nm_cached_bookmarks: sortedBookmarks,
      nm_cached_groups: sortedGroups,
      nm_sync_cursor: body.data.cursor,
    });
    return { ok: true };
  } catch {
    // 离线态静默跳过
    return { ok: false };
  }
}
