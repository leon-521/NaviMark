import { TRACKING_QUERY_PARAMS } from '../constants/index.js';

/**
 * URL 归一化算法（PRD 3.3.2）
 * - 统一小写协议与域名，移除默认端口（80/443）
 * - 自动过滤常见营销追踪参数（utm_*、spm、fbclid 等），保留业务参数并按字母序排列
 * - 移除无路由语义的锚点（保留 #!/ 等 Hash 路由）与非根路径尾部斜杠
 */
export function normalizeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }

  parsed.protocol = parsed.protocol.toLowerCase();
  parsed.hostname = parsed.hostname.toLowerCase();

  if (
    (parsed.protocol === 'http:' && parsed.port === '80') ||
    (parsed.protocol === 'https:' && parsed.port === '443')
  ) {
    parsed.port = '';
  }

  // 过滤营销追踪参数并稳定排序剩余业务参数
  const keptEntries: Array<[string, string]> = [];
  for (const [key, value] of parsed.searchParams.entries()) {
    const lowerKey = key.toLowerCase();
    if (lowerKey.startsWith('utm_') || TRACKING_QUERY_PARAMS.has(lowerKey)) {
      continue;
    }
    keptEntries.push([key, value]);
  }
  keptEntries.sort(([a], [b]) => a.localeCompare(b));

  parsed.search = '';
  for (const [key, value] of keptEntries) {
    parsed.searchParams.append(key, value);
  }

  // 移除非 Hash 路由的普通锚点
  if (parsed.hash && !parsed.hash.startsWith('#!/') && !parsed.hash.startsWith('#/')) {
    parsed.hash = '';
  }

  // 移除非根路径末尾斜杠
  if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
    parsed.pathname = parsed.pathname.replace(/\/+$/, '');
  }

  return parsed.toString();
}

/**
 * 提取精简可读域名（用于索引卡片底部等宽路由展示）
 */
export function extractDisplayHost(rawUrl: string | null | undefined): string {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./i, '');
    return parsed.port ? `${host}:${parsed.port}` : host;
  } catch {
    return rawUrl;
  }
}

/**
 * 根据当前网络态（LAN / WAN）与单次反转标志（Shift + Click）解析最终跳转地址（PRD 3.1.3）
 */
export function resolveBookmarkTargetUrl(
  bookmark: { urlWan?: string | null; urlLan?: string | null },
  activeRoute: 'lan' | 'wan',
  invertOnce = false,
): string {
  const effectiveRoute = invertOnce ? (activeRoute === 'lan' ? 'wan' : 'lan') : activeRoute;
  if (effectiveRoute === 'lan') {
    return bookmark.urlLan || bookmark.urlWan || '#';
  }
  return bookmark.urlWan || bookmark.urlLan || '#';
}
