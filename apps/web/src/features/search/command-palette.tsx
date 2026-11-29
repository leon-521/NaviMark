import {
  DEFAULT_SEARCH_ENGINES,
  type PrivateBookmarkDTO,
  type SearchEnginePreset,
  extractDisplayHost,
  resolveBookmarkTargetUrl,
  sanitizeHttpUrl,
} from '@navimark/shared';
import { Badge, Keycap } from '@navimark/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Command } from 'cmdk';
import { Bot, Check, Compass, ExternalLink, Loader2, Search, Send } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../lib/api-client.js';
import { BookmarkSearchEngine, type SearchableBookmarkItem } from '../../lib/search-index.js';
import { useUiStore } from '../../lib/ui-store.js';

interface SemanticHit {
  bookmark: PrivateBookmarkDTO;
  score: number;
  matchedBy: 'hybrid' | 'fts' | 'semantic';
}

interface RagResponse {
  answer: string;
  citations: Array<{
    bookmark: PrivateBookmarkDTO;
    reason: string;
  }>;
}

export function CommandPalette({
  bookmarks,
  engines = DEFAULT_SEARCH_ENGINES,
  isOwnerView,
  onRecordClick,
}: {
  bookmarks: SearchableBookmarkItem[];
  engines?: readonly SearchEnginePreset[];
  isOwnerView: boolean;
  onRecordClick?: (id: string) => void;
}) {
  const { commandPaletteOpen, setCommandPaletteOpen, activeRoute } = useUiStore();
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [searchMode, setSearchMode] = useState<'keyword' | 'semantic' | 'rag'>('keyword');
  const [engineIdx, setEngineIdx] = useState(0);
  const [selectedValue, setSelectedValue] = useState('');
  const [copiedNotice, setCopiedNotice] = useState(false);

  const ragAskMutation = useMutation({
    mutationFn: (question: string) =>
      apiRequest<RagResponse>('/api/v1/ai/rag-ask', {
        method: 'POST',
        body: JSON.stringify({ question, limit: 12 }),
      }),
  });

  const aiStatusQuery = useQuery({
    queryKey: ['ai-status'],
    queryFn: () => apiRequest<{ configured: boolean }>('/api/v1/ai/status'),
    enabled: isOwnerView && commandPaletteOpen,
    staleTime: 60_000,
  });

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  const semanticQuery = useQuery({
    queryKey: ['semantic-search', debouncedQuery],
    queryFn: () =>
      apiRequest<SemanticHit[]>('/api/v1/ai/semantic-search', {
        method: 'POST',
        body: JSON.stringify({ query: debouncedQuery, limit: 10 }),
      }),
    enabled:
      isOwnerView && commandPaletteOpen && searchMode === 'semantic' && debouncedQuery.length >= 2,
  });

  const searchIndex = useMemo(() => {
    const idx = new BookmarkSearchEngine();
    idx.rebuild(bookmarks);
    return idx;
  }, [bookmarks]);

  const localMatched = useMemo(() => searchIndex.search(query, 12), [searchIndex, query]);

  // 切换至访客预览或退出登录时，立即重置私有 AI 检索与问答状态，防止泄露私有回答与引用
  useEffect(() => {
    if (!isOwnerView) {
      setSearchMode('keyword');
      ragAskMutation.reset();
    }
  }, [isOwnerView, ragAskMutation.reset]);

  const mergedResults = useMemo(() => {
    if (!isOwnerView || searchMode !== 'semantic' || !semanticQuery.data?.length) {
      return localMatched.map((bm) => ({ bm, semanticLabel: null as string | null }));
    }
    const seen = new Set<string>();
    const out: Array<{ bm: SearchableBookmarkItem; semanticLabel: string | null }> = [];
    for (const hit of semanticQuery.data) {
      seen.add(hit.bookmark.id);
      out.push({
        bm: hit.bookmark,
        semanticLabel: hit.matchedBy === 'fts' ? '全文匹配' : '语义匹配',
      });
    }
    for (const bm of localMatched) {
      if (!seen.has(bm.id)) {
        out.push({ bm, semanticLabel: null });
      }
    }
    return out.slice(0, 14);
  }, [isOwnerView, localMatched, searchMode, semanticQuery.data]);

  const activeEngine =
    engines[engineIdx % Math.max(1, engines.length)] ?? DEFAULT_SEARCH_ENGINES[0]!;

  useEffect(() => {
    if (mergedResults[0]) {
      setSelectedValue(mergedResults[0].bm.id);
    } else if (query.trim()) {
      setSelectedValue(`search-external-${query}`);
    }
  }, [mergedResults, query]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditing =
        target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen(!commandPaletteOpen);
        return;
      }
      if (!isEditing && e.key === '/' && !commandPaletteOpen) {
        e.preventDefault();
        setCommandPaletteOpen(true);
      }
      if (e.key === 'Escape' && commandPaletteOpen) {
        setCommandPaletteOpen(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [commandPaletteOpen, setCommandPaletteOpen]);

  if (!commandPaletteOpen) return null;

  const openExternalSearch = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    const prefixMatch = clean.split(' ');
    const shortcut = prefixMatch[0]?.toLowerCase();
    const matchedShortcutEngine =
      prefixMatch.length > 1 ? engines.find((eng) => eng.shortcut === shortcut) : undefined;

    const chosenEngine = matchedShortcutEngine ?? activeEngine;
    const finalQuery = matchedShortcutEngine ? prefixMatch.slice(1).join(' ') : clean;
    const url = sanitizeHttpUrl(
      chosenEngine.urlTemplate.replace('{query}', encodeURIComponent(finalQuery)),
    );
    if (url !== '#') {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    setCommandPaletteOpen(false);
  };

  const openBookmarkItem = (bm: SearchableBookmarkItem, invertRoute = false) => {
    const targetUrl = resolveBookmarkTargetUrl(
      bm,
      isOwnerView ? activeRoute : 'wan',
      isOwnerView ? invertRoute : false,
    );
    onRecordClick?.(bm.id);
    if (targetUrl !== '#') {
      window.open(targetUrl, '_blank', 'noopener,noreferrer');
    }
    setCommandPaletteOpen(false);
  };

  const aiEnabled = Boolean(isOwnerView && aiStatusQuery.data?.configured);

  return (
    <div
      role="presentation"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-4 pt-[14vh] backdrop-blur-xs"
      onClick={() => setCommandPaletteOpen(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setCommandPaletteOpen(false);
      }}
    >
      <div
        role="presentation"
        className="nm-panel w-full max-w-xl overflow-hidden rounded-2xl shadow-[var(--nm-shadow-float)]"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <Command
          shouldFilter={false}
          value={selectedValue}
          onValueChange={setSelectedValue}
          onKeyDown={(e) => {
            if (
              aiEnabled &&
              searchMode === 'rag' &&
              e.key === 'Enter' &&
              query.trim().length >= 2 &&
              !ragAskMutation.isPending
            ) {
              e.preventDefault();
              ragAskMutation.mutate(query.trim());
              return;
            }
            if (e.key === 'Tab') {
              e.preventDefault();
              setEngineIdx((i) => (i + 1) % Math.max(1, engines.length));
              return;
            }
            const currentBm = mergedResults.find((m) => m.bm.id === selectedValue)?.bm;
            if (e.key === 'Enter' && e.shiftKey && isOwnerView && currentBm) {
              e.preventDefault();
              openBookmarkItem(currentBm, true);
              return;
            }
            if (
              (e.metaKey || e.ctrlKey) &&
              e.key.toLowerCase() === 'c' &&
              currentBm &&
              !window.getSelection()?.toString()
            ) {
              e.preventDefault();
              const url = resolveBookmarkTargetUrl(
                currentBm,
                isOwnerView ? activeRoute : 'wan',
                false,
              );
              navigator.clipboard?.writeText(url);
              setCopiedNotice(true);
              setTimeout(() => setCopiedNotice(false), 1200);
            }
          }}
        >
          <div className="flex items-center gap-2 border-b border-[var(--nm-border)] px-4 py-3">
            {searchMode === 'rag' ? (
              <Bot className="h-4 w-4 shrink-0 stroke-[1.5] text-[var(--nm-accent)]" />
            ) : (
              <Search className="h-4 w-4 shrink-0 stroke-[1.5] text-[var(--nm-text-3)]" />
            )}
            <Command.Input
              autoFocus
              value={query}
              onValueChange={setQuery}
              placeholder={
                searchMode === 'rag'
                  ? '向我的书签库提问，如“我收藏过哪些开源图标库？对比一下”（回车提问）...'
                  : searchMode === 'semantic'
                    ? '输入自然语言描述，如“免费开源 SVG 图标库”...'
                    : '搜索书签、拼音首字母、@分组、#标签、:lan 或 g 搜 Google...'
              }
              className="w-full bg-transparent text-sm text-[var(--nm-text)] placeholder:text-[var(--nm-text-3)] focus:outline-none"
            />
            {aiEnabled ? (
              <div className="inline-flex shrink-0 rounded-md border border-[var(--nm-border)] bg-[var(--nm-raised)] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setSearchMode('keyword')}
                  className={`cursor-pointer rounded px-2 py-0.5 ${
                    searchMode === 'keyword'
                      ? 'bg-[var(--nm-surface)] text-[var(--nm-text)]'
                      : 'text-[var(--nm-text-3)]'
                  }`}
                >
                  关键词
                </button>
                <button
                  type="button"
                  onClick={() => setSearchMode('semantic')}
                  className={`cursor-pointer rounded px-2 py-0.5 ${
                    searchMode === 'semantic'
                      ? 'bg-[var(--nm-accent-soft)] text-[var(--nm-accent-ink)]'
                      : 'text-[var(--nm-text-3)]'
                  }`}
                >
                  语义
                </button>
                <button
                  type="button"
                  onClick={() => setSearchMode('rag')}
                  className={`cursor-pointer rounded px-2 py-0.5 ${
                    searchMode === 'rag'
                      ? 'bg-[var(--nm-accent-soft)] text-[var(--nm-accent-ink)]'
                      : 'text-[var(--nm-text-3)]'
                  }`}
                >
                  问答
                </button>
              </div>
            ) : null}
            {copiedNotice ? (
              <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[var(--nm-positive)]">
                <Check className="h-3 w-3" />
                已复制
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(false)}
              className="cursor-pointer"
            >
              <Keycap>ESC</Keycap>
            </button>
          </div>

          {aiEnabled && searchMode === 'rag' ? (
            <div className="max-h-96 space-y-3 overflow-y-auto p-4 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--nm-text-3)]">
                  基于已收藏书签的标题、简介与笔记生成对比回答与站内直达引用
                </span>
                <button
                  type="button"
                  disabled={query.trim().length < 2 || ragAskMutation.isPending}
                  onClick={() => ragAskMutation.mutate(query.trim())}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md bg-[var(--nm-cta-bg)] px-2.5 text-xs font-medium text-[var(--nm-cta-text)] disabled:opacity-50"
                >
                  {ragAskMutation.isPending ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Send className="h-3 w-3" />
                  )}
                  <span>提问</span>
                </button>
              </div>

              {ragAskMutation.isError ? (
                <div className="rounded-lg border border-[var(--nm-negative)]/30 bg-[var(--nm-raised)] p-3 text-[var(--nm-negative)]">
                  {ragAskMutation.error instanceof Error
                    ? ragAskMutation.error.message
                    : '问答请求失败'}
                </div>
              ) : null}

              {ragAskMutation.data ? (
                <div className="space-y-3">
                  <div className="whitespace-pre-wrap rounded-xl border border-[var(--nm-border)] bg-[var(--nm-raised)]/50 p-3 leading-relaxed text-[var(--nm-text)]">
                    {ragAskMutation.data.answer}
                  </div>
                  {ragAskMutation.data.citations.length > 0 ? (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-[var(--nm-text-3)]">
                        引用书签（点击直达）
                      </div>
                      {ragAskMutation.data.citations.map(({ bookmark, reason }) => (
                        <button
                          key={bookmark.id}
                          type="button"
                          onClick={() => openBookmarkItem(bookmark, false)}
                          className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-surface)] px-3 py-2 text-left transition-colors hover:border-[var(--nm-border-strong)] hover:bg-[var(--nm-hover)]"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium text-[var(--nm-text)]">
                              {bookmark.title}
                            </div>
                            <div className="truncate text-[11px] text-[var(--nm-text-3)]">
                              {reason}
                            </div>
                          </div>
                          <ExternalLink className="h-3.5 w-3.5 shrink-0 stroke-[1.5] text-[var(--nm-accent-ink)]" />
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-[var(--nm-border)] p-5 text-center text-[var(--nm-text-3)]">
                  输入问题后按 Enter，AI 将检索你的收藏并输出带直达链接的综合回答
                </div>
              )}
            </div>
          ) : (
            <Command.List className="max-h-80 overflow-y-auto p-2">
              {mergedResults.map(({ bm, semanticLabel }) => {
                const targetUrl = resolveBookmarkTargetUrl(
                  bm,
                  isOwnerView ? activeRoute : 'wan',
                  false,
                );
                return (
                  <Command.Item
                    key={bm.id}
                    value={bm.id}
                    onSelect={() => openBookmarkItem(bm, false)}
                    className="flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-[13px] text-[var(--nm-text-2)] data-[selected=true]:bg-[var(--nm-raised)] data-[selected=true]:text-[var(--nm-text)]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Compass className="h-3.5 w-3.5 shrink-0 stroke-[1.5] text-[var(--nm-text-3)]" />
                      <span className="truncate font-medium text-[var(--nm-text)]">{bm.title}</span>
                      {semanticLabel ? <Badge active>{semanticLabel}</Badge> : null}
                    </div>
                    <span className="shrink-0 text-xs text-[var(--nm-text-3)] font-mono-num">
                      {extractDisplayHost(targetUrl)}
                    </span>
                  </Command.Item>
                );
              })}

              {query.trim() ? (
                <Command.Item
                  value={`search-external-${query}`}
                  onSelect={() => openExternalSearch(query)}
                  className="mt-1 flex cursor-pointer items-center justify-between rounded-lg border border-dashed border-[var(--nm-border)] px-3 py-2 text-xs text-[var(--nm-text-2)] data-[selected=true]:border-[var(--nm-accent)] data-[selected=true]:text-[var(--nm-accent-ink)]"
                >
                  <span className="flex items-center gap-2">
                    <ExternalLink className="h-3.5 w-3.5 stroke-[1.5]" />
                    使用 <strong>{activeEngine.name}</strong> 搜索 “{query}”
                  </span>
                  <span className="flex items-center gap-1">
                    <Keycap>Tab</Keycap>
                    <span>切换引擎</span>
                  </span>
                </Command.Item>
              ) : null}
            </Command.List>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--nm-border)] px-4 py-2 text-[11px] text-[var(--nm-text-3)]">
            <div className="flex flex-wrap items-center gap-3">
              <span>
                <Keycap>↑↓</Keycap> 选择
              </span>
              <span>
                <Keycap>↵</Keycap> 打开
              </span>
              {isOwnerView ? (
                <span>
                  <Keycap>⇧↵</Keycap> 备用链
                </span>
              ) : null}
              <span>
                <Keycap>⌘C</Keycap> 复制链接
              </span>
              <span>
                <Keycap>Tab</Keycap> 切引擎
              </span>
            </div>
            <span className="font-mono-num">{mergedResults.length} 项匹配</span>
          </div>
        </Command>
      </div>
    </div>
  );
}
