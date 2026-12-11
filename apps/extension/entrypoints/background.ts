import {
  type PublicSiteConfigDTO,
  type SyncPullResponseDTO,
  isLanHostname,
  isSafeHttpUrl,
} from '@navimark/shared';
import { runBrowserBookmarkSync } from '../lib/bookmark-sync.js';
import { readCachedBookmarks, readCachedGroups, readExtSettings } from '../lib/storage.js';

function escapeOmniboxXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export default defineBackground(() => {
  // 注册浏览器右键快捷收藏菜单（兼容 Chrome MV3 与 Firefox Promise API：PRD 3.1.2）
  const registerContextMenus = async () => {
    try {
      await browser.contextMenus.removeAll();
      browser.contextMenus.create({
        id: 'navimark-save-page',
        title: '收藏当前页面到 NaviMark',
        contexts: ['page', 'selection'],
      });
      browser.contextMenus.create({
        id: 'navimark-save-link',
        title: '收藏此链接到 NaviMark',
        contexts: ['link'],
      });
    } catch {
      // ignore if contextMenus unavailable
    }
  };

  browser.runtime.onInstalled.addListener(() => {
    void registerContextMenus();
  });
  browser.runtime.onStartup?.addListener(() => {
    void registerContextMenus();
  });

  const flashActionBadge = async (text: string, color: string, tabId?: number) => {
    const actionApi =
      browser.action ??
      (browser as unknown as { browserAction?: typeof browser.action }).browserAction;
    if (!actionApi) return;
    await actionApi.setBadgeBackgroundColor({ color, ...(tabId ? { tabId } : {}) }).catch(() => {});
    await actionApi.setBadgeText({ text, ...(tabId ? { tabId } : {}) }).catch(() => {});
    setTimeout(() => {
      actionApi.setBadgeText({ text: '', ...(tabId ? { tabId } : {}) }).catch(() => {});
    }, 2500);
  };

  browser.contextMenus.onClicked.addListener(async (info, tab) => {
    const targetUrl =
      info.menuItemId === 'navimark-save-link' ? info.linkUrl : (info.pageUrl ?? tab?.url);
    if (!targetUrl || !isSafeHttpUrl(targetUrl)) return;

    const settings = await readExtSettings();
    if (!settings.apiToken || !isSafeHttpUrl(settings.serverUrl)) {
      browser.runtime.openOptionsPage();
      return;
    }

    const base = settings.serverUrl.replace(/\/+$/, '');
    const rawTitle =
      info.menuItemId === 'navimark-save-link'
        ? info.selectionText?.trim() || targetUrl
        : tab?.title?.trim() || targetUrl;
    const notes = info.selectionText?.trim()?.slice(0, 600) || null;

    // 自动识别内网/局域网链接并路由至 urlLan，防止私网地址误写入公开字段 urlWan
    let isLan = false;
    try {
      isLan = isLanHostname(new URL(targetUrl).hostname);
    } catch {
      isLan = false;
    }

    try {
      const res = await fetch(`${base}/api/v1/workspace/bookmarks`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${settings.apiToken}`,
        },
        body: JSON.stringify({
          title: rawTitle.slice(0, 180),
          urlWan: isLan ? null : targetUrl,
          urlLan: isLan ? targetUrl : null,
          notes,
          visibility: isLan ? 'private' : (settings.defaultVisibility ?? 'inherit'),
        }),
      });
      const badgeText = res.ok ? '✓' : res.status === 409 ? '已存' : '!';
      const badgeColor = res.ok ? '#15803d' : res.status === 409 ? '#d97706' : '#dc2626';
      await flashActionBadge(badgeText, badgeColor, tab?.id);
      if (res.ok) {
        void pullIncrementalUpdates();
      }
    } catch {
      await flashActionBadge('!', '#dc2626', tab?.id);
    }
  });

  // 仅当定时任务不存在时注册每 5 分钟后台静默增量同步，避免 SW 每次唤醒重置倒计时
  browser.alarms.get('navimark-incremental-sync').then((existing) => {
    if (!existing) {
      browser.alarms.create('navimark-incremental-sync', { periodInMinutes: 5 });
    }
  });

  browser.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name !== 'navimark-incremental-sync') return;
    await pullIncrementalUpdates();
  });

  // 监听 Content Script / Options / Popup / NewTab 消息
  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const msg = message as {
      type?: string;
      probeUrl?: string;
      timeoutMs?: number;
      forceDeletes?: boolean;
      restoreFromCloud?: boolean;
      forceFull?: boolean;
    };

    if (msg.type === 'LAN_PROBE') {
      runExtensionLanProbe(sender, msg.probeUrl, msg.timeoutMs ?? 800)
        .then(sendResponse)
        .catch(() => sendResponse({ route: 'wan', latencyMs: null }));
      return true;
    }

    if (msg.type === 'PULL_LATEST_SNAPSHOT') {
      pullIncrementalUpdates({ forceFull: msg.forceFull })
        .then(sendResponse)
        .catch(() => sendResponse({ ok: false }));
      return true;
    }

    if (msg.type === 'RUN_BOOKMARK_SYNC') {
      pullIncrementalUpdates()
        .then((pullRes) => {
          if (!pullRes.ok) {
            return { status: 'error' as const, pushed: 0, pulled: 0 };
          }
          return runBrowserBookmarkSync({
            forceDeletes: msg.forceDeletes,
            restoreFromCloud: msg.restoreFromCloud,
          });
        })
        .then(sendResponse)
        .catch(() => sendResponse({ status: 'error', pushed: 0, pulled: 0 }));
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
          b.title.toLowerCase().includes(query) ||
          (b.urlWan ?? '').toLowerCase().includes(query) ||
          (b.urlLan ?? '').toLowerCase().includes(query),
      )
      .slice(0, 6);

    suggest(
      matches
        .filter((m) => isSafeHttpUrl(m.urlWan || m.urlLan))
        .map((m) => {
          const target = m.urlWan || m.urlLan || '';
          return {
            content: target,
            description: `${escapeOmniboxXml(m.title)} — ${escapeOmniboxXml(target)}`,
          };
        }),
    );
  });

  browser.omnibox.onInputEntered.addListener(async (text) => {
    if (isSafeHttpUrl(text)) {
      await browser.tabs.create({ url: text });
      return;
    }
    const settings = await readExtSettings();
    if (isSafeHttpUrl(settings.serverUrl)) {
      await browser.tabs.create({ url: settings.serverUrl });
    }
  });
});

async function runExtensionLanProbe(
  sender: Browser.runtime.MessageSender,
  overrideUrl?: string,
  timeoutMs = 800,
): Promise<{ route: 'lan' | 'wan'; latencyMs: number | null }> {
  const settings = await readExtSettings();

  // 安全防线：若消息来自普通网页 Content Script（sender.tab 存在），仅放行已配置的 NaviMark 主站 Origin，
  // 并且绝不允许网页传入任意 overrideUrl，防止第三方恶意网站借扩展扫描用户局域网/本机端口
  const isFromWebTab = Boolean(sender.tab?.url);
  if (isFromWebTab) {
    if (!isSafeHttpUrl(settings.serverUrl) || !sender.tab?.url) {
      return { route: 'wan', latencyMs: null };
    }
    try {
      const configuredOrigin = new URL(settings.serverUrl).origin;
      const senderOrigin = new URL(sender.tab.url).origin;
      if (senderOrigin !== configuredOrigin) {
        return { route: 'wan', latencyMs: null };
      }
    } catch {
      return { route: 'wan', latencyMs: null };
    }
  }

  const cachedProbe = await browser.storage.local.get('nm_cached_lan_probe_url');
  const candidateUrl =
    (!isFromWebTab ? overrideUrl?.trim() : '') ||
    settings.lanProbeUrl.trim() ||
    ((cachedProbe.nm_cached_lan_probe_url as string | undefined) ?? '').trim();
  if (!candidateUrl || !isSafeHttpUrl(candidateUrl)) {
    return { route: 'wan', latencyMs: null };
  }

  const safeTimeout = Math.min(Math.max(200, timeoutMs), 5000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), safeTimeout);
  const start = performance.now();

  try {
    const res = await fetch(candidateUrl, {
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
  if (!settings.serverUrl || !isSafeHttpUrl(settings.serverUrl)) return { ok: false };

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
          const probe = siteJson.data.homelab?.probeUrl?.trim() ?? '';
          await browser.storage.local.set({
            nm_cached_site: siteJson.data.site,
            nm_cached_lan_probe_url: probe,
          });
        }
      }
    } else {
      // 未配置 API Token 时，直接从公开 bootstrap 缓存站点主题、公开分组与公开书签，开箱即用
      const pubRes = await fetch(`${base}/api/v1/public/bootstrap`).catch(() => null);
      if (!pubRes?.ok) return { ok: false };
      const pubJson = (await pubRes.json()) as {
        ok?: boolean;
        data?: {
          site?: PublicSiteConfigDTO;
          groups?: Array<Record<string, unknown>>;
          bookmarks?: Array<Record<string, unknown>>;
        };
      };
      if (!pubJson.ok || !pubJson.data) return { ok: false };
      await browser.storage.local.set({
        ...(pubJson.data.site ? { nm_cached_site: pubJson.data.site } : {}),
        ...(pubJson.data.groups ? { nm_cached_groups: pubJson.data.groups } : {}),
        ...(pubJson.data.bookmarks ? { nm_cached_bookmarks: pubJson.data.bookmarks } : {}),
      });
      return { ok: true };
    }

    // 2. 同步 AI 引擎启用状态
    const aiRes = await fetch(`${base}/api/v1/ai/status`, { headers: authHeaders }).catch(
      () => null,
    );
    if (aiRes?.ok) {
      const aiJson = (await aiRes.json()) as {
        ok?: boolean;
        data?: { configured?: boolean; autoClassifyMode?: 'suggest' | 'auto' };
      };
      if (aiJson.ok) {
        await browser.storage.local.set({
          nm_cached_ai_configured: Boolean(aiJson.data?.configured),
          nm_cached_ai_auto_mode: aiJson.data?.autoClassifyMode === 'auto' ? 'auto' : 'suggest',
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
