import { Icon } from '@iconify/react';
import { extractDisplayHost, resolveBookmarkTargetUrl } from '@navimark/shared';
import { Badge } from '@navimark/ui';
import {
  ArrowRight,
  BarChart3,
  Bookmark,
  ChevronDown,
  ChevronUp,
  Clock,
  Globe,
  History,
  Tag,
  Tags,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { WeatherWidget } from '../widgets/weather-widget.js';
import type { BookmarkCardItem } from './bookmark-index-card.js';

export interface HomeRightRailProps {
  bookmarks: BookmarkCardItem[];
  groupCount: number;
  pinnedCount: number;
  tags: Array<{ id: string; name: string; count: number }>;
  totalTagCount: number;
  selectedTag: string | null;
  onSelectTag: (tagName: string | null) => void;
  onSelectView: (view: 'all' | 'pinned') => void;
  activeRoute: 'lan' | 'wan';
  effectiveOwnerView: boolean;
  openInNewTab: boolean;
  weatherCity?: string;
  onRecordClick?: (id: string) => void;
}

const RAIL_TAG_LIMIT = 10;

export function HomeRightRail({
  bookmarks,
  groupCount,
  pinnedCount,
  tags,
  totalTagCount,
  selectedTag,
  onSelectTag,
  onSelectView,
  activeRoute,
  effectiveOwnerView,
  openInNewTab,
  weatherCity,
  onRecordClick,
}: HomeRightRailProps) {
  const [nowClock, setNowClock] = useState(() => formatClock(new Date()));
  const [tagsExpanded, setTagsExpanded] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setNowClock(formatClock(new Date())), 15_000);
    return () => clearInterval(timer);
  }, []);

  const recentBookmarks = useMemo(() => {
    return [...bookmarks]
      .sort((a, b) => {
        const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
        const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
        return tb - ta;
      })
      .slice(0, 5);
  }, [bookmarks]);

  const displayedTags =
    !tagsExpanded && tags.length > RAIL_TAG_LIMIT ? tags.slice(0, RAIL_TAG_LIMIT) : tags;
  const hiddenTagCount = Math.max(0, tags.length - displayedTags.length);

  const linkTarget = openInNewTab ? '_blank' : '_self';
  const linkRel = openInNewTab ? 'noopener noreferrer' : undefined;

  return (
    <aside
      aria-label="右侧概览栏"
      className="w-full shrink-0 space-y-4 xl:sticky xl:top-20 xl:w-[292px] xl:self-start"
    >
      <div className="space-y-4">
        {/* 1. 灵感视觉卡片（参考图风格：柔和主题色底 + 倾斜大书签水印 + 整理分类入口） */}
        <div
          className="relative overflow-hidden rounded-2xl border p-5"
          style={{
            background:
              'linear-gradient(135deg, color-mix(in srgb, var(--nm-accent) 11%, var(--nm-surface)) 0%, color-mix(in srgb, var(--nm-accent) 6%, var(--nm-surface)) 100%)',
            borderColor: 'color-mix(in srgb, var(--nm-accent) 22%, var(--nm-border))',
          }}
        >
          <Bookmark
            aria-hidden="true"
            className="pointer-events-none absolute -right-2 top-5 h-24 w-24 -rotate-12 stroke-[1.35] text-[var(--nm-accent)] opacity-15"
          />
          <div className="relative z-10">
            <div className="text-[10.5px] font-semibold tracking-[0.14em] uppercase text-[var(--nm-accent-ink)] opacity-85">
              YOUR BOOKMARK SPACE
            </div>
            <h2 className="mt-2.5 text-[21px] font-bold leading-[1.32] tracking-tight text-[var(--nm-text)]">
              收藏灵感，
              <br />
              也收藏可能。
            </h2>
            <p className="mt-2 text-xs text-[var(--nm-text-2)]">你的互联网，有自己的秩序。</p>
            {effectiveOwnerView ? (
              <Link
                to="/admin?tab=groups"
                className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-[var(--nm-accent-ink)] transition-all hover:gap-1.5"
              >
                <span>整理我的分类</span>
                <ArrowRight className="h-3.5 w-3.5 stroke-[1.75]" />
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => onSelectView('all')}
                className="mt-4 inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-[var(--nm-accent-ink)] transition-all hover:gap-1.5"
              >
                <span>整理我的分类</span>
                <ArrowRight className="h-3.5 w-3.5 stroke-[1.75]" />
              </button>
            )}
          </div>
        </div>

        {/* 2. 时间与天气卡片（左右均衡双行对齐，窄侧栏与移动端均不换行错位） */}
        <div className="nm-panel rounded-2xl px-4 py-3.5">
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex shrink-0 items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--nm-border)] bg-[var(--nm-raised)] text-[var(--nm-accent-ink)]">
                <Clock className="h-4 w-4 stroke-[1.5]" />
              </span>
              <div>
                <div className="text-[19px] font-semibold leading-none tracking-tight text-[var(--nm-text)] font-mono-num">
                  {nowClock.time}
                </div>
                <div className="mt-1.5 text-[11px] leading-none text-[var(--nm-text-3)]">
                  {nowClock.date}
                </div>
              </div>
            </div>
            {effectiveOwnerView ? (
              <>
                <span aria-hidden="true" className="h-8 w-px shrink-0 bg-[var(--nm-border)]/80" />
                <div className="min-w-0 flex-1">
                  <WeatherWidget city={weatherCity} />
                </div>
              </>
            ) : null}
          </div>
        </div>

        {/* 3. 综合信息容器卡片：书签统计 + 最近收藏 + 标签 */}
        <div className="nm-panel divide-y divide-[var(--nm-border)] rounded-2xl">
          {/* 3.1 书签统计 */}
          <div className="p-4">
            <div className="mb-3 flex items-center gap-1.5 text-xs font-medium text-[var(--nm-text-2)]">
              <BarChart3 className="h-3.5 w-3.5 stroke-[1.5] text-[var(--nm-accent)]" />
              <span>书签统计</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onSelectView('all')}
                className="cursor-pointer rounded-xl border border-[var(--nm-border)] bg-[var(--nm-raised)]/65 px-3 py-2 text-left transition-colors hover:border-[var(--nm-border-strong)]"
              >
                <div className="text-[11px] text-[var(--nm-text-3)]">全部书签</div>
                <div className="mt-0.5 text-base font-semibold text-[var(--nm-text)] font-mono-num">
                  {bookmarks.length}
                </div>
              </button>
              <button
                type="button"
                onClick={() => onSelectView('pinned')}
                className="cursor-pointer rounded-xl border border-[var(--nm-border)] bg-[var(--nm-raised)]/65 px-3 py-2 text-left transition-colors hover:border-[var(--nm-border-strong)]"
              >
                <div className="text-[11px] text-[var(--nm-text-3)]">置顶常用</div>
                <div className="mt-0.5 text-base font-semibold text-[var(--nm-text)] font-mono-num">
                  {pinnedCount}
                </div>
              </button>
              <div className="rounded-xl border border-[var(--nm-border)] bg-[var(--nm-raised)]/45 px-3 py-2">
                <div className="text-[11px] text-[var(--nm-text-3)]">分组目录</div>
                <div className="mt-0.5 text-base font-semibold text-[var(--nm-text)] font-mono-num">
                  {groupCount}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--nm-border)] bg-[var(--nm-raised)]/45 px-3 py-2">
                <div className="text-[11px] text-[var(--nm-text-3)]">标签总数</div>
                <div className="mt-0.5 text-base font-semibold text-[var(--nm-text)] font-mono-num">
                  {totalTagCount}
                </div>
              </div>
            </div>
          </div>

          {/* 3.2 最近收藏 */}
          <div className="p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--nm-text-2)]">
                <History className="h-3.5 w-3.5 stroke-[1.5] text-[var(--nm-accent)]" />
                <span>最近收藏</span>
              </span>
              <span className="text-[11px] text-[var(--nm-text-3)] font-mono-num">
                TOP {recentBookmarks.length}
              </span>
            </div>
            {recentBookmarks.length > 0 ? (
              <div className="space-y-1">
                {recentBookmarks.map((bm) => {
                  const effectiveRoute = effectiveOwnerView ? activeRoute : 'wan';
                  const href = resolveBookmarkTargetUrl(bm, effectiveRoute, false);
                  const host = extractDisplayHost(href);
                  const dateLabel = formatShortDate(bm.createdAt);
                  return (
                    <a
                      key={bm.id}
                      href={href}
                      target={linkTarget}
                      rel={linkRel}
                      onClick={() => {
                        if (effectiveOwnerView && onRecordClick) {
                          onRecordClick(bm.id);
                        }
                      }}
                      className="group flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-[var(--nm-raised)]/75"
                    >
                      <MiniFavicon item={bm} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-[var(--nm-text)] group-hover:text-[var(--nm-accent-ink)]">
                          {bm.title}
                        </div>
                        <div className="truncate text-[10.5px] text-[var(--nm-text-3)] font-mono-num">
                          {host}
                        </div>
                      </div>
                      {dateLabel ? (
                        <span className="shrink-0 text-[10px] text-[var(--nm-text-3)] font-mono-num">
                          {dateLabel}
                        </span>
                      ) : null}
                    </a>
                  );
                })}
              </div>
            ) : (
              <p className="py-2 text-xs text-[var(--nm-text-3)]">暂无收藏书签</p>
            )}
          </div>

          {/* 3.3 热门标签（默认折叠展示前 10 个，展开后限高内部滚动避免撑长侧栏） */}
          <div className="p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--nm-text-2)]">
                <Tag className="h-3.5 w-3.5 stroke-[1.5] text-[var(--nm-accent)]" />
                <span>标签</span>
                {tags.length > 0 ? (
                  <span className="text-[11px] text-[var(--nm-text-3)] font-mono-num">
                    ({tags.length})
                  </span>
                ) : null}
              </span>
              {effectiveOwnerView ? (
                <Link
                  to="/admin?tab=tags"
                  data-tip="管理标签"
                  data-tip-align="end"
                  aria-label="管理标签"
                  className="nm-tip inline-flex h-5 w-5 items-center justify-center rounded text-[var(--nm-text-3)] transition-colors duration-[180ms] hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)]"
                >
                  <Tags className="h-3.5 w-3.5 stroke-[1.5]" />
                </Link>
              ) : null}
            </div>
            {tags.length > 0 ? (
              <>
                <div
                  className={`flex flex-wrap gap-1.5 ${
                    tagsExpanded ? 'max-h-48 overflow-y-auto pr-1' : ''
                  }`}
                >
                  {displayedTags.map((t) => {
                    const active = selectedTag === t.name;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => onSelectTag(active ? null : t.name)}
                        className="cursor-pointer"
                      >
                        <Badge active={active}>
                          #{t.name}
                          <span className="ml-1 opacity-65 font-mono-num">{t.count}</span>
                        </Badge>
                      </button>
                    );
                  })}
                </div>
                {tags.length > RAIL_TAG_LIMIT ? (
                  <button
                    type="button"
                    onClick={() => setTagsExpanded((v) => !v)}
                    className="mt-2.5 inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-[var(--nm-accent-ink)] transition-opacity hover:opacity-80"
                  >
                    <span>{tagsExpanded ? '收起标签' : `展开其余 ${hiddenTagCount} 个标签`}</span>
                    {tagsExpanded ? (
                      <ChevronUp className="h-3 w-3 stroke-[1.5]" />
                    ) : (
                      <ChevronDown className="h-3 w-3 stroke-[1.5]" />
                    )}
                  </button>
                ) : null}
              </>
            ) : (
              <p className="text-xs text-[var(--nm-text-3)]">暂无标签</p>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}

function MiniFavicon({ item }: { item: BookmarkCardItem }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const imgSrc =
    (item.iconType === 'fetched' || item.iconType === 'upload') && item.iconValue
      ? item.iconValue
      : null;
  const showImage = Boolean(imgSrc && failedSrc !== imgSrc);
  const fallbackLetter = (
    item.iconType === 'letter' && item.iconValue ? item.iconValue : item.title
  )
    .trim()
    .slice(0, 1)
    .toUpperCase();

  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] text-[var(--nm-text-2)]">
      {showImage && imgSrc ? (
        <span className="nm-icon-mask flex h-5 w-5 items-center justify-center rounded-[5px] bg-[var(--nm-surface)]">
          <img
            src={imgSrc}
            alt=""
            loading="lazy"
            onError={() => setFailedSrc(imgSrc)}
            className="h-full w-full object-cover"
          />
        </span>
      ) : item.iconType === 'iconify' && item.iconValue ? (
        <Icon icon={item.iconValue} className="h-3.5 w-3.5" />
      ) : fallbackLetter ? (
        <span className="text-[11px] font-medium font-mono-num">{fallbackLetter}</span>
      ) : (
        <Globe className="h-3.5 w-3.5 stroke-[1.5]" />
      )}
    </span>
  );
}

function formatClock(date: Date) {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return {
    time: `${hh}:${mm}`,
    date: `${month}月${day}日 · ${weekdays[date.getDay()]}`,
  };
}

function formatShortDate(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffMs = Date.now() - ts;
  if (diffMs < 60_000) return '刚刚';
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)}m`;
  if (diffMs < 86_400_000) return `${Math.floor(diffMs / 3_600_000)}h`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}
