import { useState } from 'react';

function isSafeBrandAssetUrl(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/assets/') && !trimmed.startsWith('//') && !trimmed.includes('..')) {
    return trimmed;
  }
  try {
    const u = new URL(trimmed);
    return u.protocol === 'http:' || u.protocol === 'https:' ? trimmed : null;
  } catch {
    return null;
  }
}

/**
 * 动态同步浏览器标签页 Favicon（支持 /assets/favicons/... 与外链）
 */
export function applyDocumentFavicon(iconUrl: string | null | undefined): void {
  if (typeof document === 'undefined') return;
  const safeUrl = isSafeBrandAssetUrl(iconUrl);
  const existing = document.querySelector<HTMLLinkElement>('link[rel="icon"][data-nm-dynamic="1"]');

  if (!safeUrl) {
    existing?.remove();
    return;
  }

  let link = existing ?? document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    link.setAttribute('data-nm-dynamic', '1');
    document.head.appendChild(link);
  }
  link.setAttribute('data-nm-dynamic', '1');
  link.href = safeUrl;
}

/**
 * 统一品牌徽标组件：优先渲染后台上传的自定义 Logo 图片，未上传或加载失败时平滑回退至站名首字
 */
export function SiteBrandBadge({
  logoUrl,
  siteName,
  sizeClass = 'h-7 w-7',
}: {
  logoUrl?: string | null;
  siteName: string;
  sizeClass?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = isSafeBrandAssetUrl(logoUrl);
  const showImage = Boolean(src && failedSrc !== src);
  const glyph = Array.from(siteName.trim() || 'N')[0]?.toUpperCase() || 'N';

  if (showImage && src) {
    return (
      <span
        className={`flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[var(--nm-border)] bg-[var(--nm-surface)] ${sizeClass}`}
      >
        <img
          src={src}
          alt={siteName}
          onError={() => setFailedSrc(src)}
          className="h-full w-full object-cover"
        />
      </span>
    );
  }

  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-lg bg-[var(--nm-cta-bg)] text-xs font-semibold text-[var(--nm-cta-text)] font-mono-num ${sizeClass}`}
    >
      {glyph}
    </span>
  );
}
