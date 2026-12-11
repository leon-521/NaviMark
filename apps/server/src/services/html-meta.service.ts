function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * 轻量公开页 HTML Meta 动态注入（TECH_STACK 4.1）
 * 零 SSR 内存开销，使用回调式 replace 防止标题/简介中的 $& / $' 等被正则错误展开
 */
export function injectSpaMetaTags(
  rawHtml: string,
  meta: { title: string; description: string; faviconUrl?: string | null },
): string {
  const safeTitle = escapeHtml(meta.title);
  const safeDesc = escapeHtml(meta.description);

  const headTags = [
    `<meta name="description" content="${safeDesc}" />`,
    `<meta property="og:title" content="${safeTitle}" />`,
    `<meta property="og:description" content="${safeDesc}" />`,
    `<meta property="og:type" content="website" />`,
  ];
  const rawIcon = meta.faviconUrl?.trim();
  const isSafeIcon =
    Boolean(rawIcon) &&
    ((rawIcon!.startsWith('/assets/') && !rawIcon!.startsWith('//') && !rawIcon!.includes('..')) ||
      /^https?:\/\//i.test(rawIcon!));
  if (isSafeIcon && rawIcon) {
    const safeIcon = escapeHtml(rawIcon);
    headTags.push(`<link rel="icon" data-nm-dynamic="1" href="${safeIcon}" />`);
  }

  return rawHtml
    .replace(/<title>.*?<\/title>/i, () => `<title>${safeTitle}</title>`)
    .replace('</head>', () => `    ${headTags.join('\n    ')}\n  </head>`);
}
