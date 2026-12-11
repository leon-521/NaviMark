import {
  type AiEnrichMetadataOutput,
  type AiHomelabIdentifyOutput,
  type BookmarkVisibility,
  type IconType,
  type PrivateBookmarkDTO,
  type PrivateGroupDTO,
  normalizeUrl,
} from '@navimark/shared';
import { Badge, Button, Input, Select, Switch } from '@navimark/ui';
import {
  BookmarkPlus,
  Bot,
  Check,
  Edit3,
  Globe,
  Layers,
  Loader2,
  Pin,
  RefreshCw,
  Server,
  Share2,
} from 'lucide-react';
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../assets/extension.css';
import {
  readCachedAiAutoClassifyMode,
  readCachedAiConfigured,
  readCachedBookmarks,
  readCachedGroups,
  readCachedSiteConfig,
  readExtSettings,
} from '../../lib/storage.js';
import { applyDocumentTheme, resolveCanvasTheme } from '../../lib/theme.js';

interface WindowTabItem {
  id: number;
  title: string;
  url: string;
  isDuplicate: boolean;
}

/**
 * 自动识别内网 / 局域网 / 本机地址（LAN vs WAN）
 */
function isLanOrPrivateUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      host.endsWith('.lan') ||
      host.endsWith('.internal') ||
      host.endsWith('.home.arpa')
    ) {
      return true;
    }
    if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return true;
    if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return true;
    if (/^\[?(fc|fd)[0-9a-f]{2}:/i.test(host)) return true;
    return false;
  } catch {
    return false;
  }
}

function resolveIconPreviewSrc(serverUrl: string, value: string): string {
  if (/^https?:\/\//i.test(value) || value.startsWith('data:')) return value;
  const base = serverUrl.replace(/\/+$/, '');
  return `${base}${value.startsWith('/') ? '' : '/'}${value}`;
}

function matchGroupBySuggestion(
  groups: PrivateGroupDTO[],
  suggestedName?: string | null,
): PrivateGroupDTO | undefined {
  const cleaned = suggestedName
    ?.trim()
    .replace(/^[└├│─\s/>»·]+/, '')
    .trim();
  if (!cleaned) return undefined;
  const lower = cleaned.toLowerCase();
  const exact = groups.find((g) => g.name.trim().toLowerCase() === lower);
  if (exact) return exact;
  return groups.find((g) => {
    const gLower = g.name.trim().toLowerCase();
    return gLower.includes(lower) || lower.includes(gLower);
  });
}

function PopupApp() {
  const [mode, setMode] = useState<'single' | 'session'>('single');
  const [serverUrl, setServerUrl] = useState('http://localhost:3000');
  const [siteName, setSiteName] = useState('NaviMark');

  // 对齐主站 BookmarkDrawer 的完整字段集
  const [title, setTitle] = useState('');
  const [urlWan, setUrlWan] = useState('');
  const [urlLan, setUrlLan] = useState('');
  const [detectedNet, setDetectedNet] = useState<'lan' | 'wan' | null>(null);
  const [description, setDescription] = useState('');
  const [notes, setNotes] = useState('');
  const [groupId, setGroupId] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [visibility, setVisibility] = useState<BookmarkVisibility>('inherit');
  const [isPinned, setIsPinned] = useState(false);
  const [healthCheckEnabled, setHealthCheckEnabled] = useState(false);

  // 图标状态（实时预览 + 本地化抓取回填）
  const [iconType, setIconType] = useState<IconType>('letter');
  const [iconValue, setIconValue] = useState('');
  const [tabFaviconPreview, setTabFaviconPreview] = useState('');
  const [iconImgBroken, setIconImgBroken] = useState(false);

  const [groups, setGroups] = useState<PrivateGroupDTO[]>([]);
  const [existingMatch, setExistingMatch] = useState<PrivateBookmarkDTO | null>(null);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [metaLoading, setMetaLoading] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiFeedback, setAiFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const userEditedRef = useRef(false);
  const savedOnceRef = useRef(false);

  // 多标签页一键收纳（Session 整理）状态
  const [windowTabs, setWindowTabs] = useState<WindowTabItem[]>([]);
  const [selectedTabIds, setSelectedTabIds] = useState<number[]>([]);
  const [createShareGroup, setCreateShareGroup] = useState(true);
  const [sessionResult, setSessionResult] = useState<{
    collectionName: string;
    savedCount: number;
    skippedDuplicates: number;
    shareUrl: string | null;
  } | null>(null);

  useEffect(() => {
    document.title = `${siteName} — 一键收藏`;
  }, [siteName]);

  const fetchServerMetadata = useCallback(
    async (targetUrl: string, opts?: { overwriteTitle?: boolean; overwriteDesc?: boolean }) => {
      const settings = await readExtSettings();
      if (!settings.apiToken || !/^https?:\/\//i.test(targetUrl)) return;
      setMetaLoading(true);
      try {
        const base = settings.serverUrl.replace(/\/+$/, '');
        const res = await fetch(`${base}/api/v1/ops/metadata/fetch`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${settings.apiToken}`,
          },
          body: JSON.stringify({ url: targetUrl }),
        });
        if (!res.ok) return;
        const json = (await res.json()) as {
          ok?: boolean;
          data?: {
            title: string;
            description: string | null;
            iconType: 'fetched' | 'letter';
            iconValue: string | null;
          };
        };
        const meta = json.data;
        if (!meta) return;
        if (meta.title) {
          setTitle((prev) => (opts?.overwriteTitle || !prev.trim() ? meta.title : prev));
        }
        if (meta.description) {
          setDescription((prev) =>
            opts?.overwriteDesc || !prev.trim() ? meta.description! : prev,
          );
        }
        if (meta.iconType === 'fetched' && meta.iconValue) {
          setIconType('fetched');
          setIconValue(meta.iconValue);
          setIconImgBroken(false);
        }
      } catch {
        // 站点离线或不可达时静默保留浏览器端提取结果
      } finally {
        setMetaLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    (async () => {
      const [[activeTab], allTabs, cachedBms, cachedGrps, extSettings, cachedSite] =
        await Promise.all([
          browser.tabs.query({ active: true, currentWindow: true }),
          browser.tabs.query({ currentWindow: true }),
          readCachedBookmarks(),
          readCachedGroups(),
          readExtSettings(),
          readCachedSiteConfig(),
        ]);

      setServerUrl(extSettings.serverUrl);
      if (cachedSite?.siteName?.trim()) setSiteName(cachedSite.siteName.trim());
      applyDocumentTheme(resolveCanvasTheme(extSettings.themePreference, cachedSite?.defaultTheme));
      setGroups([...cachedGrps].sort((a, b) => a.sortOrder - b.sortOrder));

      // 后台静默同步最新分类与主题
      browser.runtime
        .sendMessage({ type: 'PULL_LATEST_SNAPSHOT' })
        .then(async () => {
          const [freshGrps, freshSite] = await Promise.all([
            readCachedGroups(),
            readCachedSiteConfig(),
          ]);
          setGroups([...freshGrps].sort((a, b) => a.sortOrder - b.sortOrder));
          if (freshSite?.siteName?.trim()) setSiteName(freshSite.siteName.trim());
          applyDocumentTheme(
            resolveCanvasTheme(extSettings.themePreference, freshSite?.defaultTheme),
          );
        })
        .catch(() => {});

      const existingSet = new Set(cachedBms.map((b) => b.normalizedUrl));
      const validTabs: WindowTabItem[] = allTabs
        .filter((t): t is typeof t & { id: number; url: string } =>
          Boolean(t.id && t.url && /^https?:\/\//i.test(t.url)),
        )
        .map((t) => ({
          id: t.id,
          title: t.title || t.url,
          url: t.url,
          isDuplicate: existingSet.has(normalizeUrl(t.url)),
        }));
      setWindowTabs(validTabs);
      setSelectedTabIds(validTabs.filter((t) => !t.isDuplicate).map((t) => t.id));

      const tabUrl = activeTab?.url ?? '';
      const isHttpTab = /^https?:\/\//i.test(tabUrl);
      const isLan = isHttpTab && isLanOrPrivateUrl(tabUrl);

      if (activeTab?.favIconUrl) {
        setTabFaviconPreview(activeTab.favIconUrl);
      }

      if (isHttpTab) {
        const canonical = normalizeUrl(tabUrl);
        const dup = cachedBms.find(
          (b) =>
            b.normalizedUrl === canonical ||
            (b.urlLan && normalizeUrl(b.urlLan) === canonical) ||
            (b.urlWan && normalizeUrl(b.urlWan) === canonical),
        );

        if (dup) {
          setExistingMatch(dup);
          setTitle(dup.title);
          setUrlWan(dup.urlWan ?? '');
          setUrlLan(dup.urlLan ?? '');
          setDetectedNet(isLan ? 'lan' : 'wan');
          setDescription(dup.description ?? dup.aiSummary ?? '');
          setGroupId(dup.groupId ?? '');
          setNotes(dup.notes ?? '');
          setVisibility(dup.visibility);
          setIsPinned(dup.isPinned);
          setHealthCheckEnabled(dup.healthCheckEnabled);
          setIconType(dup.iconType);
          setIconValue(dup.iconValue ?? '');
          setTagsText((dup.tags ?? []).map((t) => t.name).join(', '));
          return;
        }

        // 新书签：应用扩展默认可见性并自动识别内/外网分流填入对应地址槽
        setVisibility(extSettings.defaultVisibility ?? 'inherit');
        setTitle(activeTab?.title ?? '');
        setDetectedNet(isLan ? 'lan' : 'wan');
        if (isLan) {
          setUrlLan(tabUrl);
          setUrlWan('');
          setHealthCheckEnabled(true);
        } else {
          setUrlWan(tabUrl);
          setUrlLan('');
        }

        // 1) 秒级从当前页面 DOM 提取实时简介描述、高清图标与页面选中文字（自动带入备注：PRD 3.1.2）
        let extractedTitle = activeTab?.title ?? '';
        let extractedDesc = '';
        if (activeTab?.id) {
          try {
            const domMeta = (await browser.tabs.sendMessage(activeTab.id, {
              type: 'EXTRACT_PAGE_META',
            })) as
              | {
                  title?: string;
                  description?: string;
                  faviconUrl?: string;
                  selectedText?: string;
                }
              | undefined;
            if (domMeta?.title && !activeTab.title) {
              extractedTitle = domMeta.title;
              setTitle(domMeta.title);
            }
            if (domMeta?.description) {
              extractedDesc = domMeta.description;
              setDescription(domMeta.description);
            }
            if (domMeta?.faviconUrl) setTabFaviconPreview(domMeta.faviconUrl);
            if (domMeta?.selectedText) setNotes(domMeta.selectedText);
          } catch {
            // 受限页面或尚未注入 content script 时自动忽略
          }
        }

        // 2) 自动调用服务端抓取并本地化保存 Favicon 与缺失描述
        if (extSettings.apiToken) {
          fetchServerMetadata(tabUrl);

          // 3) 若后台 AI 引擎开启了「自动归档模式 (auto)」，弹窗打开时自动清洗标题并归类
          const [aiConfigured, aiAutoMode] = await Promise.all([
            readCachedAiConfigured(),
            readCachedAiAutoClassifyMode(),
          ]);
          if (aiConfigured && aiAutoMode === 'auto') {
            setAiLoading(true);
            try {
              const base = extSettings.serverUrl.replace(/\/+$/, '');
              const res = await fetch(`${base}/api/v1/ai/enrich-metadata`, {
                method: 'POST',
                headers: {
                  'content-type': 'application/json',
                  authorization: `Bearer ${extSettings.apiToken}`,
                },
                body: JSON.stringify({
                  url: tabUrl,
                  title: extractedTitle || tabUrl,
                  description: extractedDesc || null,
                }),
              });
              const json = (await res.json().catch(() => ({}))) as {
                data?: AiEnrichMetadataOutput;
              };
              if (res.ok && json.data && !userEditedRef.current && !savedOnceRef.current) {
                const latestGroups = await readCachedGroups();
                if (json.data.cleanedTitle) setTitle(json.data.cleanedTitle);
                if (json.data.description) setDescription(json.data.description);
                if (json.data.suggestedIconify) {
                  setIconType((prev) => {
                    if (prev === 'letter') {
                      setIconValue(json.data!.suggestedIconify);
                      return 'iconify';
                    }
                    return prev;
                  });
                }
                if (json.data.suggestedTags.length > 0) {
                  setTagsText(json.data.suggestedTags.join(', '));
                }
                const matched = matchGroupBySuggestion(
                  latestGroups.length > 0 ? latestGroups : cachedGrps,
                  json.data.suggestedGroup,
                );
                if (matched) setGroupId(matched.id);
                setAiFeedback(
                  matched
                    ? `AI 自动归档已启用：已清洗标题并归类到「${matched.name}」`
                    : 'AI 自动归档已启用：已完成标题清洗与补全',
                );
              }
            } catch {
              // 静默忽略自动 AI 失败，不影响手动收藏
            } finally {
              setAiLoading(false);
            }
          }
        }
      }
    })();
  }, [fetchServerMetadata]);

  const orderedGroups = useMemo(() => {
    const sorted = [...groups].sort((a, b) => a.sortOrder - b.sortOrder);
    const tops = sorted.filter((g) => g.parentId === null);
    const seen = new Set<string>();
    const result: Array<{ id: string; label: string }> = [];
    for (const top of tops) {
      seen.add(top.id);
      result.push({ id: top.id, label: top.name });
      for (const child of sorted.filter((g) => g.parentId === top.id)) {
        seen.add(child.id);
        result.push({ id: child.id, label: `└ ${child.name}` });
      }
    }
    for (const orphan of sorted) {
      if (!seen.has(orphan.id)) {
        result.push({ id: orphan.id, label: orphan.name });
      }
    }
    return result;
  }, [groups]);

  const activePrimaryUrl = urlWan.trim() || urlLan.trim();

  const handleHomelabIdentify = async () => {
    const settings = await readExtSettings();
    if (!settings.apiToken) {
      setStatus('error');
      setErrorMsg('请先在扩展设置中配置服务端地址与 API Token');
      return;
    }
    const target = urlLan.trim() || urlWan.trim();
    if (!target) return;

    setAiLoading(true);
    setAiFeedback(null);
    setErrorMsg('');
    try {
      const base = settings.serverUrl.replace(/\/+$/, '');
      const res = await fetch(`${base}/api/v1/ai/homelab/identify`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${settings.apiToken}`,
        },
        body: JSON.stringify({ url: target, title }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        data?: { data: AiHomelabIdentifyOutput };
        error?: { message?: string };
      };
      if (!res.ok || !json.data?.data) {
        throw new Error(json.error?.message ?? `HTTP ${res.status}`);
      }
      const info = json.data.data;
      if (info.chineseTitle) setTitle(info.chineseTitle);
      if (info.description) setDescription(info.description);
      if (info.suggestedIconify && iconType === 'letter') {
        setIconType('iconify');
        setIconValue(info.suggestedIconify);
      }
      if (info.suggestedTags.length > 0) setTagsText(info.suggestedTags.join(', '));
      const matched = matchGroupBySuggestion(groups, info.suggestedGroup);
      if (matched) setGroupId(matched.id);
      setHealthCheckEnabled(true);
      setStatus('idle');
      setAiFeedback(
        matched
          ? `已识别内网服务并自动归入「${matched.name}」`
          : info.suggestedGroup
            ? `已识别内网服务（建议分组「${info.suggestedGroup}」尚未创建）`
            : '已识别内网服务并补全元数据',
      );
    } catch (e) {
      setStatus('error');
      setErrorMsg(e instanceof Error ? e.message : '服务识别失败');
    } finally {
      setAiLoading(false);
    }
  };

  const handleSingleAiEnrich = async () => {
    const settings = await readExtSettings();
    if (!settings.apiToken) {
      setStatus('error');
      setErrorMsg('请先在扩展设置中配置服务端地址与 API Token');
      return;
    }
    if (!activePrimaryUrl) return;
    setAiLoading(true);
    setAiFeedback(null);
    setErrorMsg('');
    try {
      const base = settings.serverUrl.replace(/\/+$/, '');
      const res = await fetch(`${base}/api/v1/ai/enrich-metadata`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${settings.apiToken}`,
        },
        body: JSON.stringify({
          url: activePrimaryUrl,
          title: title || activePrimaryUrl,
          description: description || null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        data?: AiEnrichMetadataOutput;
        error?: { message?: string };
      };
      if (!res.ok || !json.data) {
        throw new Error(json.error?.message ?? `HTTP ${res.status}`);
      }
      if (json.data.cleanedTitle) setTitle(json.data.cleanedTitle);
      if (json.data.description) setDescription(json.data.description);
      if (json.data.suggestedIconify && iconType === 'letter') {
        setIconType('iconify');
        setIconValue(json.data.suggestedIconify);
      }
      if (json.data.suggestedTags.length > 0) {
        setTagsText(json.data.suggestedTags.join(', '));
      }
      const matched = matchGroupBySuggestion(groups, json.data.suggestedGroup);
      if (matched) setGroupId(matched.id);
      setStatus('idle');
      setAiFeedback(
        matched
          ? `已完成标题清洗与补全，并自动归类到「${matched.name}」`
          : json.data.suggestedGroup
            ? `已完成标题清洗与补全（建议分组「${json.data.suggestedGroup}」暂未匹配到现有分组）`
            : '已完成 AI 标题清洗与元数据补全',
      );
    } catch (e) {
      setStatus('error');
      setErrorMsg(e instanceof Error ? e.message : 'AI 清洗补全失败');
    } finally {
      setAiLoading(false);
    }
  };

  const handleSave = async () => {
    const settings = await readExtSettings();
    if (!settings.apiToken) {
      setStatus('error');
      setErrorMsg('请先在扩展设置中配置服务端地址与 API Token');
      return;
    }

    setStatus('saving');
    setErrorMsg('');
    try {
      const base = settings.serverUrl.replace(/\/+$/, '');
      const tagNames = tagsText
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean);

      const endpoint = existingMatch
        ? `${base}/api/v1/workspace/bookmarks/${existingMatch.id}`
        : `${base}/api/v1/workspace/bookmarks`;

      // 若服务端尚未成功本地化图标但浏览器拿到了有效 favIconUrl，保留 fetched 外链作为兜底
      const resolvedIconType: IconType =
        iconType === 'fetched' && iconValue
          ? 'fetched'
          : iconType === 'letter' && tabFaviconPreview && /^https?:\/\//i.test(tabFaviconPreview)
            ? 'fetched'
            : iconType;
      const resolvedIconValue =
        iconType === 'fetched' && iconValue
          ? iconValue
          : iconType === 'letter' && tabFaviconPreview && /^https?:\/\//i.test(tabFaviconPreview)
            ? tabFaviconPreview
            : iconValue.trim() || title.trim().slice(0, 1).toUpperCase() || null;

      const res = await fetch(endpoint, {
        method: existingMatch ? 'PATCH' : 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${settings.apiToken}`,
        },
        body: JSON.stringify({
          title: title.trim(),
          urlWan: urlWan.trim() || null,
          urlLan: urlLan.trim() || null,
          description: description.trim() || null,
          groupId: groupId || null,
          notes: notes.trim() || null,
          iconType: resolvedIconType,
          iconValue: resolvedIconValue,
          isPinned,
          healthCheckEnabled,
          tagNames,
          visibility,
        }),
      });
      const resJson = (await res.json().catch(() => ({}))) as {
        data?: PrivateBookmarkDTO;
        error?: { message?: string };
      };
      if (!res.ok) {
        throw new Error(resJson.error?.message ?? `HTTP ${res.status}`);
      }
      if (resJson.data) {
        setExistingMatch(resJson.data);
      }
      savedOnceRef.current = true;
      setStatus('saved');
      // 立即刷新扩展本地缓存，保证打开新标签页立刻可见
      browser.runtime.sendMessage({ type: 'PULL_LATEST_SNAPSHOT' }).catch(() => {});
    } catch (e) {
      setStatus('error');
      setErrorMsg(e instanceof Error ? e.message : '保存失败');
    }
  };

  const handleOrganizeSession = async () => {
    const settings = await readExtSettings();
    if (!settings.apiToken) {
      setStatus('error');
      setErrorMsg('请先在扩展设置中配置服务端地址与 API Token');
      return;
    }
    const chosen = windowTabs
      .filter((t) => selectedTabIds.includes(t.id))
      .map((t) => ({ url: t.url, title: t.title }));
    if (chosen.length === 0) return;

    setAiLoading(true);
    setErrorMsg('');
    setSessionResult(null);
    try {
      const base = settings.serverUrl.replace(/\/+$/, '');
      const res = await fetch(`${base}/api/v1/ai/organize-tabs`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${settings.apiToken}`,
        },
        body: JSON.stringify({
          tabs: chosen,
          autoSave: true,
          createShareGroup,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        data?: {
          collectionName: string;
          savedCount: number;
          skippedDuplicates: number;
          shareUrl: string | null;
        };
        error?: { message?: string };
      };
      if (!res.ok || !json.data) {
        throw new Error(json.error?.message ?? `HTTP ${res.status}`);
      }
      setSessionResult({
        ...json.data,
        shareUrl: json.data.shareUrl ? `${base}${json.data.shareUrl}` : null,
      });
      browser.runtime.sendMessage({ type: 'PULL_LATEST_SNAPSHOT' }).catch(() => {});
    } catch (e) {
      setStatus('error');
      setErrorMsg(e instanceof Error ? e.message : '一键收纳失败');
    } finally {
      setAiLoading(false);
    }
  };

  const previewImgSrc =
    !iconImgBroken &&
    ((iconType === 'fetched' || iconType === 'upload') && iconValue
      ? resolveIconPreviewSrc(serverUrl, iconValue)
      : tabFaviconPreview || '');

  return (
    <div className="space-y-3">
      {/* 顶栏双模式切换 */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setMode('single')}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 font-medium ${
              mode === 'single'
                ? 'bg-[var(--nm-surface)] text-[var(--nm-text)]'
                : 'text-[var(--nm-text-3)]'
            }`}
          >
            {existingMatch ? (
              <Edit3 className="h-3 w-3 stroke-[1.5]" />
            ) : (
              <BookmarkPlus className="h-3 w-3 stroke-[1.5]" />
            )}
            <span>当前页</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('session')}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 font-medium ${
              mode === 'session'
                ? 'bg-[var(--nm-surface)] text-[var(--nm-text)]'
                : 'text-[var(--nm-text-3)]'
            }`}
          >
            <Layers className="h-3 w-3 stroke-[1.5]" />
            <span>收纳窗口 ({windowTabs.length})</span>
          </button>
        </div>

        {mode === 'single' ? (
          <div className="flex items-center gap-1">
            <Button
              variant="secondary"
              size="icon"
              className="nm-tip h-7 w-7"
              data-tip="重新抓取网站图标与简介"
              data-tip-align="end"
              aria-label="重新抓取网站图标与简介"
              disabled={!activePrimaryUrl || metaLoading}
              onClick={() =>
                fetchServerMetadata(activePrimaryUrl, { overwriteTitle: true, overwriteDesc: true })
              }
            >
              <RefreshCw
                className={`h-3.5 w-3.5 stroke-[1.5] ${metaLoading ? 'animate-spin' : ''}`}
              />
            </Button>
            <Button
              variant="secondary"
              size="icon"
              className="nm-tip h-7 w-7"
              data-tip="识别 Homelab 内网服务"
              data-tip-align="end"
              aria-label="识别 Homelab 内网服务"
              disabled={!activePrimaryUrl || aiLoading}
              onClick={handleHomelabIdentify}
            >
              <Server className="h-3.5 w-3.5 stroke-[1.5]" />
            </Button>
            <Button
              variant="secondary"
              size="sm"
              className="nm-tip"
              data-tip="AI 清洗冗余标题、生成简介并自动匹配现有分组"
              data-tip-align="end"
              disabled={!activePrimaryUrl || aiLoading}
              onClick={handleSingleAiEnrich}
            >
              {aiLoading ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Bot className="h-3 w-3 stroke-[1.5]" />
              )}
              <span>{aiLoading ? 'AI 补全中...' : 'AI 清洗补全'}</span>
            </Button>
          </div>
        ) : (
          <Badge active>Session 助手</Badge>
        )}
      </div>

      {mode === 'single' ? (
        <>
          {existingMatch ? (
            <div className="rounded-lg border border-[var(--nm-accent)] bg-[var(--nm-accent-soft)] px-2.5 py-1.5 text-[11px] text-[var(--nm-accent-ink)]">
              已收藏于库中，保存将直接更新元数据避免重复。
            </div>
          ) : null}

          {aiFeedback ? (
            <div className="rounded-lg border border-[var(--nm-accent)]/40 bg-[var(--nm-accent-soft)] px-2.5 py-1.5 text-[11px] text-[var(--nm-accent-ink)]">
              {aiFeedback}
            </div>
          ) : null}

          {/* 站点图标预览 + 标题 */}
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] border border-[var(--nm-border)] bg-[var(--nm-raised)] text-sm font-medium text-[var(--nm-text-2)]">
              {previewImgSrc ? (
                <span className="nm-icon-mask flex h-7 w-7 items-center justify-center rounded-[7px] bg-[var(--nm-surface)]">
                  <img
                    src={previewImgSrc}
                    alt=""
                    onError={() => setIconImgBroken(true)}
                    className="h-full w-full object-cover"
                  />
                </span>
              ) : title ? (
                <span className="font-mono-num">{title.slice(0, 1).toUpperCase()}</span>
              ) : (
                <Globe className="h-4 w-4 stroke-[1.5]" />
              )}
            </span>
            <div className="min-w-0 flex-1 space-y-1">
              <Input
                value={title}
                onChange={(e) => {
                  userEditedRef.current = true;
                  setTitle(e.target.value);
                  if (status === 'saved') setStatus('idle');
                }}
                placeholder="网页或服务标题"
                className="h-8 text-xs font-medium"
              />
              <div className="flex items-center justify-between text-[10px] text-[var(--nm-text-3)]">
                <span>
                  {metaLoading
                    ? '正在本地化抓取图标与简介...'
                    : iconType === 'fetched' && iconValue.startsWith('/assets/')
                      ? '图标已本地化缓存'
                      : previewImgSrc
                        ? '已识别站点图标'
                        : '首字徽章兜底'}
                </span>
                {detectedNet ? (
                  <Badge active={detectedNet === 'lan'}>
                    {detectedNet === 'lan' ? '已自动识别为内网 (LAN)' : '已自动识别为外网 (WAN)'}
                  </Badge>
                ) : null}
              </div>
            </div>
          </div>

          {/* 双链路地址：自动分流外网 WAN / 内网 LAN */}
          <div className="space-y-2">
            <div>
              <label htmlFor="pop-wan" className="mb-1 block text-[11px] text-[var(--nm-text-3)]">
                外网地址（WAN URL）
              </label>
              <Input
                id="pop-wan"
                value={urlWan}
                onChange={(e) => setUrlWan(e.target.value)}
                placeholder="https://example.com"
                className="h-8 font-mono-num text-xs"
              />
            </div>
            <div>
              <label htmlFor="pop-lan" className="mb-1 block text-[11px] text-[var(--nm-text-3)]">
                内网地址（LAN URL，可选，公开态物理脱敏）
              </label>
              <Input
                id="pop-lan"
                value={urlLan}
                onChange={(e) => setUrlLan(e.target.value)}
                placeholder="http://192.168.1.10:8080"
                className="h-8 font-mono-num text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="pop-group" className="mb-1 block text-[11px] text-[var(--nm-text-3)]">
                所属分组
              </label>
              <Select
                id="pop-group"
                value={groupId}
                onChange={(e) => {
                  setGroupId(e.target.value);
                  if (status === 'saved') setStatus('idle');
                }}
                className="h-8 text-xs"
              >
                <option value="">杂物箱（未分类）</option>
                {orderedGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label htmlFor="pop-vis" className="mb-1 block text-[11px] text-[var(--nm-text-3)]">
                可见性策略
              </label>
              <Select
                id="pop-vis"
                value={visibility}
                onChange={(e) => {
                  setVisibility(e.target.value as BookmarkVisibility);
                  if (status === 'saved') setStatus('idle');
                }}
                className="h-8 text-xs"
              >
                <option value="inherit">跟随所属分组</option>
                <option value="public">公开展示</option>
                <option value="private">强制私密</option>
              </Select>
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label htmlFor="pop-desc" className="text-[11px] text-[var(--nm-text-3)]">
                简介描述
              </label>
              <button
                type="button"
                disabled={!activePrimaryUrl || aiLoading}
                onClick={handleSingleAiEnrich}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-[var(--nm-accent-ink)] hover:underline disabled:opacity-40"
              >
                <Bot className="h-3 w-3 stroke-[1.5]" />
                {aiLoading ? 'AI 清洗补全中...' : 'AI 清洗标题与补全'}
              </button>
            </div>
            <Input
              id="pop-desc"
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                if (status === 'saved') setStatus('idle');
              }}
              placeholder="简短说明用途（自动识别页面描述，或点 AI 清洗标题与补全）"
              className="h-8 text-xs"
            />
          </div>

          <Input
            value={tagsText}
            onChange={(e) => setTagsText(e.target.value)}
            placeholder="标签（逗号分隔，如 AI, 自托管）"
            className="h-8 text-xs"
          />

          <Input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="私人备注（可选，仅管理员可见）"
            className="h-8 text-xs"
          />

          <div className="flex items-center justify-between rounded-lg border border-[var(--nm-border)] px-2.5 py-1.5 text-[11px] text-[var(--nm-text-2)]">
            <span className="inline-flex items-center gap-1.5">
              <Pin className="h-3 w-3 stroke-[1.5] text-[var(--nm-accent)]" />
              <span>置顶至启动台</span>
            </span>
            <Switch checked={isPinned} onCheckedChange={setIsPinned} />
          </div>

          {status === 'error' ? (
            <p className="text-[11px] text-[var(--nm-negative)]">{errorMsg}</p>
          ) : null}

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={() => browser.runtime.openOptionsPage()}
              className="cursor-pointer text-xs text-[var(--nm-text-3)] hover:text-[var(--nm-text)]"
            >
              连接与同步设置
            </button>
            <Button
              variant="primary"
              size="sm"
              onClick={handleSave}
              disabled={status === 'saving' || !title.trim() || (!urlWan.trim() && !urlLan.trim())}
            >
              {status === 'saved' ? (
                <>
                  <Check className="h-3.5 w-3.5 stroke-[1.5]" />
                  已保存
                </>
              ) : existingMatch ? (
                '更新书签'
              ) : (
                '立即保存'
              )}
            </Button>
          </div>
        </>
      ) : (
        <div className="space-y-2.5">
          <p className="text-[11px] text-[var(--nm-text-3)]">
            AI 自动去重、清洗标题、归类并生成本次调研合集（已默认排除库中重复页）：
          </p>
          <div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border border-[var(--nm-border)] p-1.5">
            {windowTabs.map((tab) => {
              const checked = selectedTabIds.includes(tab.id);
              return (
                <label
                  key={tab.id}
                  className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[11px] hover:bg-[var(--nm-raised)]"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) =>
                      setSelectedTabIds((prev) =>
                        e.target.checked
                          ? prev.includes(tab.id)
                            ? prev
                            : [...prev, tab.id]
                          : prev.filter((id) => id !== tab.id),
                      )
                    }
                    className="accent-[var(--nm-accent)]"
                  />
                  <span className="min-w-0 flex-1 truncate text-[var(--nm-text)]">{tab.title}</span>
                  {tab.isDuplicate ? <Badge>已收藏</Badge> : null}
                </label>
              );
            })}
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[var(--nm-text-2)]">
            <input
              type="checkbox"
              checked={createShareGroup}
              onChange={(e) => setCreateShareGroup(e.target.checked)}
              className="accent-[var(--nm-accent)]"
            />
            <span>打包为独立调研合集并生成团队分享链接</span>
          </label>

          {sessionResult ? (
            <div className="space-y-1.5 rounded-lg border border-[var(--nm-accent)]/40 bg-[var(--nm-accent-soft)] p-2.5 text-[11px] text-[var(--nm-accent-ink)]">
              <div>
                合集「{sessionResult.collectionName}」已归档 {sessionResult.savedCount} 条
                {sessionResult.skippedDuplicates > 0
                  ? `（跳过 ${sessionResult.skippedDuplicates} 条重复）`
                  : ''}
              </div>
              {sessionResult.shareUrl ? (
                <button
                  type="button"
                  onClick={() => navigator.clipboard?.writeText(sessionResult.shareUrl!)}
                  className="inline-flex cursor-pointer items-center gap-1 underline"
                >
                  <Share2 className="h-3 w-3" />
                  <span>点击复制合集分享链接</span>
                </button>
              ) : null}
            </div>
          ) : null}

          {errorMsg ? <p className="text-[11px] text-[var(--nm-negative)]">{errorMsg}</p> : null}

          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] text-[var(--nm-text-3)] font-mono-num">
              已选 {selectedTabIds.length} / {windowTabs.length}
            </span>
            <Button
              variant="primary"
              size="sm"
              disabled={selectedTabIds.length === 0 || aiLoading}
              onClick={handleOrganizeSession}
            >
              {aiLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Bot className="h-3.5 w-3.5 stroke-[1.5]" />
              )}
              <span>{aiLoading ? 'AI 归档中...' : 'AI 一键收纳'}</span>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PopupApp />
  </StrictMode>,
);
