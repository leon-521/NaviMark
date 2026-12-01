import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Icon } from '@iconify/react';
import {
  type HealthStatus,
  type ViewMode,
  extractDisplayHost,
  resolveBookmarkTargetUrl,
} from '@navimark/shared';
import { Badge, StatusReadout } from '@navimark/ui';
import {
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  Copy,
  Globe,
  GripVertical,
  Pencil,
  Pin,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type * as React from 'react';

export interface BookmarkCardItem {
  id: string;
  groupId: string | null;
  title: string;
  urlWan: string | null;
  urlLan?: string | null;
  description: string | null;
  aiSummary: string | null;
  iconType: string;
  iconValue: string | null;
  isPinned: boolean;
  healthCheckEnabled?: boolean;
  healthStatus?: HealthStatus;
  healthLatencyMs?: number | null;
  createdAt?: string;
  tags: Array<{ id: string; name: string }>;
}

export interface BookmarkIndexCardProps {
  item: BookmarkCardItem;
  index: number;
  viewMode: ViewMode;
  layout?: 'default' | 'pinned-tile';
  activeRoute: 'lan' | 'wan';
  isOwnerView: boolean;
  sortable?: boolean;
  batchMode?: boolean;
  selected?: boolean;
  routeFlash?: boolean;
  openInNewTab?: boolean;
  onToggleSelect?: (id: string) => void;
  onEdit?: (id: string) => void;
  onTogglePin?: (id: string, nextPinned: boolean) => void;
  onDelete?: (id: string) => void;
  onRecordClick?: (id: string) => void;
}

export function BookmarkIndexCard({
  item,
  index,
  viewMode,
  layout = 'default',
  activeRoute,
  isOwnerView,
  sortable = false,
  batchMode = false,
  selected = false,
  routeFlash = false,
  openInNewTab = true,
  onToggleSelect,
  onEdit,
  onTogglePin,
  onDelete,
  onRecordClick,
}: BookmarkIndexCardProps) {
  const [copied, setCopied] = useState(false);
  const [popoverVisible, setPopoverVisible] = useState(false);
  const [popoverPlacement, setPopoverPlacement] = useState<{
    vertical: 'bottom' | 'top';
    align: 'start' | 'end';
  }>({ vertical: 'bottom', align: 'start' });
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled: !sortable || batchMode,
  });

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (isDragging) {
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
      setPopoverVisible(false);
    }
  }, [isDragging]);

  const effectiveRoute = isOwnerView ? activeRoute : 'wan';
  const primaryHref = resolveBookmarkTargetUrl(item, effectiveRoute, false);
  const displayHost = extractDisplayHost(primaryHref);
  const summaryText = item.aiSummary || item.description;
  const enterDelay = `${Math.min(index, 8) * 32}ms`;

  const updatePopoverPlacement = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const vertical: 'bottom' | 'top' = rect.bottom + 200 > window.innerHeight ? 'top' : 'bottom';
    const align: 'start' | 'end' = rect.left + 288 > window.innerWidth ? 'end' : 'start';
    setPopoverPlacement((prev) =>
      prev.vertical === vertical && prev.align === align ? prev : { vertical, align },
    );
  };

  const handleCardEnter = (e: React.MouseEvent<HTMLDivElement>) => {
    updatePopoverPlacement(e.currentTarget);
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = setTimeout(() => {
      setPopoverVisible(true);
    }, 220);
  };

  const handleCardLeave = () => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setPopoverVisible(false);
  };

  const handleCardFocus = (e: React.FocusEvent<HTMLDivElement>) => {
    updatePopoverPlacement(e.currentTarget);
    setPopoverVisible(true);
  };

  const handleCardBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      handleCardLeave();
    }
  };

  const dragStyle: React.CSSProperties = {
    '--enter-delay': enterDelay,
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : undefined,
    zIndex: isDragging ? 30 : undefined,
  } as React.CSSProperties;

  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (batchMode && onToggleSelect) {
      e.preventDefault();
      onToggleSelect(item.id);
      return;
    }
    if (isOwnerView && onRecordClick) {
      onRecordClick(item.id);
    }
    if (isOwnerView && e.shiftKey && item.urlLan && item.urlWan) {
      e.preventDefault();
      const altUrl = resolveBookmarkTargetUrl(item, effectiveRoute, true);
      window.open(altUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const handleCopy = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    navigator.clipboard?.writeText(primaryHref);
    setCopied(true);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => setCopied(false), 1400);
  };

  const handleAltOpen = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const altUrl = resolveBookmarkTargetUrl(item, effectiveRoute, true);
    window.open(altUrl, '_blank', 'noopener,noreferrer');
  };

  const quickActions =
    isOwnerView && !batchMode ? (
      <div className="flex items-center gap-0.5 rounded-md border border-[var(--nm-border)] bg-[var(--nm-surface)]/95 px-1 py-0.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
        {sortable ? (
          <button
            type="button"
            title="拖拽排序"
            aria-label="拖拽排序"
            className="cursor-grab rounded p-1 text-[var(--nm-text-3)] hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)] active:cursor-grabbing"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            {...attributes}
            {...listeners}
          >
            <GripVertical className="h-3 w-3 stroke-[1.5]" />
          </button>
        ) : null}
        <button
          type="button"
          data-tip={copied ? '已复制链接' : '复制链接'}
          data-tip-pos="top"
          aria-label="复制链接"
          onClick={handleCopy}
          className="nm-tip cursor-pointer rounded p-1 text-[var(--nm-text-3)] hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)]"
        >
          {copied ? (
            <Check className="h-3 w-3 stroke-[1.5] text-[var(--nm-positive)]" />
          ) : (
            <Copy className="h-3 w-3 stroke-[1.5]" />
          )}
        </button>
        {item.urlLan && item.urlWan ? (
          <button
            type="button"
            data-tip="使用备用链路打开 (LAN/WAN)"
            data-tip-pos="top"
            aria-label="使用备用链路打开"
            onClick={handleAltOpen}
            className="nm-tip cursor-pointer rounded p-1 text-[var(--nm-text-3)] hover:bg-[var(--nm-raised)] hover:text-[var(--nm-accent-ink)]"
          >
            <ArrowLeftRight className="h-3 w-3 stroke-[1.5]" />
          </button>
        ) : null}
        {onTogglePin ? (
          <button
            type="button"
            data-tip={item.isPinned ? '取消置顶' : '置顶至启动台'}
            data-tip-pos="top"
            aria-label={item.isPinned ? '取消置顶' : '置顶'}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onTogglePin(item.id, !item.isPinned);
            }}
            className={`nm-tip cursor-pointer rounded p-1 hover:bg-[var(--nm-raised)] ${
              item.isPinned
                ? 'text-[var(--nm-accent)]'
                : 'text-[var(--nm-text-3)] hover:text-[var(--nm-text)]'
            }`}
          >
            <Pin className="h-3 w-3 stroke-[1.5]" />
          </button>
        ) : null}
        {onEdit ? (
          <button
            type="button"
            data-tip="编辑书签"
            data-tip-pos="top"
            aria-label="编辑书签"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onEdit(item.id);
            }}
            className="nm-tip cursor-pointer rounded p-1 text-[var(--nm-text-3)] hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)]"
          >
            <Pencil className="h-3 w-3 stroke-[1.5]" />
          </button>
        ) : null}
        {onDelete ? (
          <button
            type="button"
            data-tip="移入回收站"
            data-tip-pos="top"
            data-tip-align="end"
            aria-label="移入回收站"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onDelete(item.id);
            }}
            className="nm-tip cursor-pointer rounded p-1 text-[var(--nm-text-3)] hover:bg-[var(--nm-raised)] hover:text-[var(--nm-negative)]"
          >
            <Trash2 className="h-3 w-3 stroke-[1.5]" />
          </button>
        ) : null}
      </div>
    ) : null;

  const selectedRing = selected ? 'ring-1 ring-[var(--nm-accent)] border-[var(--nm-accent)]' : '';
  const flashClass = routeFlash && item.urlLan && item.urlWan ? 'nm-route-flash' : '';
  const linkTarget = openInNewTab ? '_blank' : '_self';
  const linkRel = openInNewTab ? 'noopener noreferrer' : undefined;

  const hoverPopover =
    popoverVisible && !isDragging ? (
      <BookmarkHoverPopover
        item={item}
        summaryText={summaryText}
        primaryHref={primaryHref}
        effectiveRoute={effectiveRoute}
        isOwnerView={isOwnerView}
        placement={popoverPlacement}
      />
    ) : null;

  // 置顶常用：图标在上、标题在下的紧凑磁贴布局
  if (layout === 'pinned-tile') {
    return (
      <div
        ref={setNodeRef}
        style={dragStyle}
        onMouseEnter={handleCardEnter}
        onMouseLeave={handleCardLeave}
        onFocus={handleCardFocus}
        onBlur={handleCardBlur}
        className="group relative hover:z-10 focus-within:z-10"
      >
        <a
          href={primaryHref}
          target={linkTarget}
          rel={linkRel}
          onClick={handleLinkClick}
          className={`nm-ws-card nm-card-enter flex flex-col items-center justify-center gap-1.5 rounded-xl px-1.5 py-2.5 text-center sm:gap-2 sm:px-2.5 sm:py-3 ${selectedRing} ${flashClass}`}
        >
          {batchMode ? (
            <input
              type="checkbox"
              checked={selected}
              readOnly
              className="absolute left-1.5 top-1.5 h-3.5 w-3.5 accent-[var(--nm-accent)] sm:left-2 sm:top-2"
            />
          ) : null}
          <IconSocket item={item} size="lg" />
          <span className="w-full truncate text-[11px] font-medium leading-tight text-[var(--nm-text)] sm:text-xs">
            {item.title}
          </span>
        </a>
        {quickActions ? <div className="absolute right-1 top-1 z-10">{quickActions}</div> : null}
        {hoverPopover}
      </div>
    );
  }

  if (viewMode === 'compact') {
    return (
      <div
        ref={setNodeRef}
        style={dragStyle}
        onMouseEnter={handleCardEnter}
        onMouseLeave={handleCardLeave}
        onFocus={handleCardFocus}
        onBlur={handleCardBlur}
        className="group relative hover:z-10 focus-within:z-10"
      >
        <a
          href={primaryHref}
          target={linkTarget}
          rel={linkRel}
          onClick={handleLinkClick}
          className={`nm-ws-card nm-card-enter flex h-[56px] items-center gap-2.5 rounded-xl px-2.5 ${selectedRing} ${flashClass}`}
        >
          {batchMode ? (
            <input
              type="checkbox"
              checked={selected}
              readOnly
              className="h-3.5 w-3.5 shrink-0 accent-[var(--nm-accent)]"
            />
          ) : null}
          <IconSocket item={item} size="md" />
          <span className="truncate text-[13px] font-medium text-[var(--nm-text)]">
            {item.title}
          </span>
        </a>
        {quickActions ? (
          <div className="absolute right-1.5 top-1/2 z-10 -translate-y-1/2">{quickActions}</div>
        ) : null}
        {hoverPopover}
      </div>
    );
  }

  if (viewMode === 'list') {
    return (
      <div
        ref={setNodeRef}
        style={dragStyle}
        onMouseEnter={handleCardEnter}
        onMouseLeave={handleCardLeave}
        onFocus={handleCardFocus}
        onBlur={handleCardBlur}
        className="group relative hover:z-10 focus-within:z-10"
      >
        <div
          className={`nm-ws-card nm-card-enter flex h-[48px] items-center justify-between gap-4 rounded-xl px-3.5 ${selectedRing} ${flashClass}`}
        >
          <a
            href={primaryHref}
            target={linkTarget}
            rel={linkRel}
            onClick={handleLinkClick}
            className="flex min-w-0 flex-1 items-center gap-3 py-2"
          >
            {batchMode ? (
              <input
                type="checkbox"
                checked={selected}
                readOnly
                className="h-3.5 w-3.5 shrink-0 accent-[var(--nm-accent)]"
              />
            ) : null}
            <IconSocket item={item} size="sm" />
            <span className="truncate text-[13px] font-medium text-[var(--nm-text)]">
              {item.title}
            </span>
            {summaryText ? (
              <span className="hidden truncate text-xs text-[var(--nm-text-2)] md:inline">
                {summaryText}
              </span>
            ) : null}
          </a>
          <div className="flex shrink-0 items-center gap-3">
            {isOwnerView && item.healthCheckEnabled ? (
              <StatusReadout
                status={item.healthStatus ?? 'unknown'}
                routeLabel={item.urlLan && activeRoute === 'lan' ? 'LAN' : 'WAN'}
                latencyMs={item.healthLatencyMs}
              />
            ) : null}
            <span className="text-xs text-[var(--nm-text-3)] font-mono-num">{displayHost}</span>
          </div>
        </div>
        {quickActions ? (
          <div className="absolute right-2.5 top-1/2 z-10 -translate-y-1/2">{quickActions}</div>
        ) : null}
        {hoverPopover}
      </div>
    );
  }

  // 标准卡片视图：固定 62px 等高双行排版（第 1 行标题，第 2 行优先简介、无简介则回退域名），完整描述与标签由悬停解释卡展示
  return (
    <div
      ref={setNodeRef}
      style={dragStyle}
      onMouseEnter={handleCardEnter}
      onMouseLeave={handleCardLeave}
      onFocus={handleCardFocus}
      onBlur={handleCardBlur}
      className="group relative hover:z-10 focus-within:z-10"
    >
      <a
        href={primaryHref}
        target={linkTarget}
        rel={linkRel}
        onClick={handleLinkClick}
        className={`nm-ws-card nm-card-enter flex h-[62px] items-center justify-between gap-2.5 rounded-xl px-3 ${selectedRing} ${flashClass}`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {batchMode ? (
            <input
              type="checkbox"
              checked={selected}
              readOnly
              className="h-3.5 w-3.5 shrink-0 accent-[var(--nm-accent)]"
            />
          ) : null}
          <IconSocket item={item} size="md" />
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-[13.5px] font-medium leading-snug text-[var(--nm-text)]">
              {item.title}
            </h3>
            <p
              className={
                summaryText
                  ? 'mt-0.5 truncate text-[11.5px] leading-tight text-[var(--nm-text-2)]'
                  : 'nm-route-url mt-0.5 truncate text-[11px] leading-tight text-[var(--nm-text-3)] font-mono-num'
              }
            >
              {summaryText || displayHost}
            </p>
          </div>
        </div>
        {isOwnerView && item.healthCheckEnabled ? (
          <StatusReadout
            status={item.healthStatus ?? 'unknown'}
            routeLabel={item.urlLan && activeRoute === 'lan' ? 'LAN' : 'WAN'}
            latencyMs={item.healthLatencyMs}
          />
        ) : (
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 stroke-[1.5] text-[var(--nm-text-3)] opacity-0 transition-opacity duration-150 group-hover:opacity-100" />
        )}
      </a>
      {quickActions ? (
        <div className="absolute right-2 top-1/2 z-10 -translate-y-1/2">{quickActions}</div>
      ) : null}
      {hoverPopover}
    </div>
  );
}

function BookmarkHoverPopover({
  item,
  summaryText,
  primaryHref,
  effectiveRoute,
  isOwnerView,
  placement,
}: {
  item: BookmarkCardItem;
  summaryText: string | null;
  primaryHref: string;
  effectiveRoute: 'lan' | 'wan';
  isOwnerView: boolean;
  placement: { vertical: 'bottom' | 'top'; align: 'start' | 'end' };
}) {
  const posVertical = placement.vertical === 'top' ? 'bottom-full mb-2' : 'top-full mt-2';
  const posAlign = placement.align === 'end' ? 'right-0' : 'left-0';
  const hasDualRoute = isOwnerView && Boolean(item.urlLan && item.urlWan);

  return (
    <div
      role="tooltip"
      data-vertical={placement.vertical}
      className={`nm-card-popover nm-panel absolute z-50 w-72 max-w-[calc(100vw-2rem)] rounded-xl p-3 text-left shadow-[var(--nm-shadow-float)] ${posVertical} ${posAlign}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="text-xs font-semibold leading-snug text-[var(--nm-text)]">{item.title}</div>
        {item.isPinned ? (
          <span className="shrink-0 rounded bg-[var(--nm-accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--nm-accent-ink)]">
            置顶
          </span>
        ) : null}
      </div>

      {summaryText ? (
        <p className="mt-1.5 line-clamp-4 text-[11.5px] leading-relaxed text-[var(--nm-text-2)]">
          {summaryText}
        </p>
      ) : null}

      <div className="mt-2 space-y-1 border-t border-[var(--nm-border)] pt-2 text-[11px] font-mono-num">
        <div className="flex items-start gap-1.5 text-[var(--nm-text-3)]">
          <span className="mt-0.5 shrink-0 rounded bg-[var(--nm-raised)] px-1 py-0.5 text-[9.5px] font-medium leading-none uppercase text-[var(--nm-text-2)]">
            {hasDualRoute ? (effectiveRoute === 'lan' ? 'LAN' : 'WAN') : 'URL'}
          </span>
          <span className="break-all leading-snug">{primaryHref}</span>
        </div>
        {hasDualRoute ? (
          <div className="flex items-start gap-1.5 text-[var(--nm-text-3)]/80">
            <span className="mt-0.5 shrink-0 rounded bg-[var(--nm-raised)] px-1 py-0.5 text-[9.5px] font-medium leading-none uppercase text-[var(--nm-text-3)]">
              {effectiveRoute === 'lan' ? 'WAN' : 'LAN'}
            </span>
            <span className="break-all leading-snug">
              {effectiveRoute === 'lan' ? item.urlWan : item.urlLan}
            </span>
          </div>
        ) : null}
      </div>

      {item.tags.length > 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-[var(--nm-border)] pt-2">
          {item.tags.map((tag) => (
            <Badge key={tag.id}>#{tag.name}</Badge>
          ))}
        </div>
      ) : null}

      {hasDualRoute ? (
        <div className="mt-1.5 text-[10px] text-[var(--nm-text-3)]">
          按住 ⇧ 点击可直接从备用链路打开
        </div>
      ) : null}
    </div>
  );
}

function IconSocket({
  item,
  size = 'md',
}: {
  item: BookmarkCardItem;
  size?: 'sm' | 'md' | 'lg';
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const boxClass =
    size === 'lg'
      ? 'h-10 w-10 rounded-[11px] sm:h-11 sm:w-11 sm:rounded-[12px]'
      : size === 'sm'
        ? 'h-8 w-8 rounded-[9px]'
        : 'h-10 w-10 rounded-[11px]';

  const imgMaskClass =
    size === 'lg'
      ? 'h-7 w-7 rounded-[7px] sm:h-8 sm:w-8 sm:rounded-[8px]'
      : size === 'sm'
        ? 'h-6 w-6 rounded-[6px]'
        : 'h-7 w-7 rounded-[7px]';

  const glyphClass =
    size === 'lg' ? 'h-5 w-5 sm:h-5.5 sm:w-5.5' : size === 'sm' ? 'h-4 w-4' : 'h-5 w-5';
  const letterClass =
    size === 'lg' ? 'text-sm sm:text-base' : size === 'sm' ? 'text-xs' : 'text-sm';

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
    <span
      className={`flex shrink-0 items-center justify-center border border-[var(--nm-border)] bg-[var(--nm-raised)] font-medium text-[var(--nm-text-2)] ${boxClass}`}
    >
      {showImage && imgSrc ? (
        <span
          className={`nm-icon-mask flex items-center justify-center bg-[var(--nm-surface)] ${imgMaskClass}`}
        >
          <img
            src={imgSrc}
            alt=""
            loading="lazy"
            onError={() => setFailedSrc(imgSrc)}
            className="h-full w-full object-cover"
          />
        </span>
      ) : item.iconType === 'iconify' && item.iconValue ? (
        <Icon icon={item.iconValue} className={glyphClass} />
      ) : fallbackLetter ? (
        <span className={`font-mono-num ${letterClass}`}>{fallbackLetter}</span>
      ) : (
        <Globe className={`${glyphClass} stroke-[1.5]`} />
      )}
    </span>
  );
}
