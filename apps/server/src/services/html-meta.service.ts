function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * 轻量公开页 HTML Meta 动态注入（TECH_STACK 4.1）
 * 零 SSR 内存开销，确保社交平台与搜索引擎抓取公开导航页时具备准确标题与简介
 */
export function injectSpaMetaTags(
  rawHtml: string,
  meta: { title: string; description: string },
): string {
  const safeTitle = escapeHtml(meta.title);
  const safeDesc = escapeHtml(meta.description);

  const ogTags = [
    `<meta name="description" content="${safeDesc}" />`,
    `<meta property="og:title" content="${safeTitle}" />`,
    `<meta property="og:description" content="${safeDesc}" />`,
    `<meta property="og:type" content="website" />`,
  ].join('\n    ');

  return rawHtml
    .replace(/<title>.*?<\/title>/i, `<title>${safeTitle}</title>`)
    .replace('</head>', `    ${ogTags}\n  </head>`);
}
