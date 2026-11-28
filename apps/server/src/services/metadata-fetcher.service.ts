import fs from 'node:fs/promises';
import path from 'node:path';
import { isBlockedCloudMetadataHost } from '@navimark/shared';
import * as cheerio from 'cheerio';
import sharp from 'sharp';
import { request } from 'undici';
import { env } from '../config/env.js';
import { sha256Hex } from './crypto.service.js';

export interface FetchedPageMetadata {
  title: string;
  description: string | null;
  iconType: 'fetched' | 'letter';
  iconValue: string | null;
}

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2MB 上限 (PRD 7.2.2)
const FETCH_TIMEOUT_MS = 7000;
const ICON_TIMEOUT_MS = 4500;
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 NaviMark/1.0';

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower.endsWith('.local') || lower.endsWith('.lan')) return true;
  if (/^127\./.test(lower) || /^10\./.test(lower) || /^192\.168\./.test(lower)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(lower)) return true;
  return false;
}

async function requestWithRedirects(
  rawUrl: string,
  headers: Record<string, string>,
  timeoutMs: number,
  maxRedirects = 2,
): Promise<{
  statusCode: number;
  headers: Record<string, string | string[] | undefined>;
  finalUrl: string;
  body: Buffer;
} | null> {
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const parsed = new URL(currentUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    if (isBlockedCloudMetadataHost(parsed.hostname)) return null;

    const res = await request(parsed.toString(), {
      method: 'GET',
      headers,
      headersTimeout: timeoutMs,
      bodyTimeout: timeoutMs,
    });

    if (
      [301, 302, 303, 307, 308].includes(res.statusCode) &&
      typeof res.headers.location === 'string' &&
      hop < maxRedirects
    ) {
      await res.body.dump().catch(() => {});
      currentUrl = new URL(res.headers.location, parsed.origin).toString();
      continue;
    }

    const chunks: Buffer[] = [];
    let received = 0;
    for await (const chunk of res.body) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      received += buf.length;
      if (received > MAX_BODY_BYTES) break;
      chunks.push(buf);
    }

    return {
      statusCode: res.statusCode,
      headers: res.headers,
      finalUrl: parsed.toString(),
      body: Buffer.concat(chunks),
    };
  }

  return null;
}

function collectHtmlIconCandidates(html: string, origin: string): string[] {
  const $ = cheerio.load(html);
  const rawHrefs = new Set<string>();

  const selectors = [
    'link[rel="apple-touch-icon"]',
    'link[rel="apple-touch-icon-precomposed"]',
    'link[rel="icon"]',
    'link[rel="shortcut icon"]',
    'link[rel*="icon"]',
  ];

  for (const selector of selectors) {
    $(selector).each((_, el) => {
      const href = $(el).attr('href')?.trim();
      if (href && !href.startsWith('data:')) {
        rawHrefs.add(href);
      }
    });
  }

  rawHrefs.add('/favicon.png');
  rawHrefs.add('/favicon.ico');

  const resolved: string[] = [];
  for (const href of rawHrefs) {
    try {
      const u = new URL(href, origin);
      if (['http:', 'https:'].includes(u.protocol) && !isBlockedCloudMetadataHost(u.hostname)) {
        resolved.push(u.toString());
      }
    } catch {
      // ignore malformed href
    }
  }
  return resolved;
}

/**
 * 仅抓取并本地化保存站点图标（多源回退：HTML <link> -> /favicon.* -> Google/DDG 高清 PNG 兜底）
 */
export async function fetchFaviconForUrl(rawUrl: string): Promise<string | null> {
  if (env.nodeEnv === 'test') return null;

  let target: URL;
  try {
    target = new URL(rawUrl);
  } catch {
    return null;
  }

  if (!['http:', 'https:'].includes(target.protocol)) return null;
  if (isBlockedCloudMetadataHost(target.hostname)) return null;

  const candidates: string[] = [];

  // 1. 尝试拉取页面 HTML 解析真实图标链接
  try {
    const page = await requestWithRedirects(
      target.toString(),
      {
        'user-agent': BROWSER_UA,
        accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      },
      FETCH_TIMEOUT_MS,
      2,
    );
    if (page && page.statusCode >= 200 && page.statusCode < 400) {
      const finalOrigin = new URL(page.finalUrl).origin;
      candidates.push(...collectHtmlIconCandidates(page.body.toString('utf8'), finalOrigin));
    }
  } catch {
    // 站点超时或拒绝爬虫时自动进入根目录与公共图标源回退
  }

  // 2. 补充站点根目录标准图标路径
  for (const fallbackPath of ['/favicon.png', '/favicon.ico']) {
    const candidate = `${target.origin}${fallbackPath}`;
    if (!candidates.includes(candidate)) candidates.push(candidate);
  }

  // 3. 公网域名补充高可用高清图标服务兜底（跳过内网/局域网地址）
  if (!isPrivateOrLocalHostname(target.hostname)) {
    const encodedHost = encodeURIComponent(target.hostname);
    candidates.push(
      `https://www.google.com/s2/favicons?domain=${encodedHost}&sz=64`,
      `https://icons.duckduckgo.com/ip3/${encodedHost}.ico`,
    );
  }

  for (const iconUrl of candidates) {
    try {
      const saved = await downloadAndPersistFavicon(iconUrl);
      if (saved) return saved;
    } catch {
      // try next candidate
    }
  }

  return null;
}

/**
 * 带 SSRF 防护的网页元数据与 Favicon 本地化抓取器（TECH_STACK 4.5）
 */
export async function fetchUrlMetadata(rawUrl: string): Promise<FetchedPageMetadata> {
  const target = new URL(rawUrl);
  if (!['http:', 'https:'].includes(target.protocol)) {
    throw new Error('SSRF_BLOCKED: 仅允许抓取 HTTP/HTTPS 协议地址');
  }
  if (isBlockedCloudMetadataHost(target.hostname)) {
    throw new Error('SSRF_BLOCKED: 禁止访问云厂商元数据或受保护内网保留地址');
  }

  const page = await requestWithRedirects(
    target.toString(),
    {
      'user-agent': BROWSER_UA,
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
    },
    FETCH_TIMEOUT_MS,
    2,
  );

  const html = page ? page.body.toString('utf8') : '';
  const finalOrigin = page ? new URL(page.finalUrl).origin : target.origin;
  const $ = cheerio.load(html);

  const title =
    $('meta[property="og:title"]').attr('content')?.trim() ||
    $('title').first().text().trim() ||
    target.hostname;

  const description =
    $('meta[property="og:description"]').attr('content')?.trim() ||
    $('meta[name="description"]').attr('content')?.trim() ||
    null;

  const candidates = collectHtmlIconCandidates(html, finalOrigin);
  if (!isPrivateOrLocalHostname(target.hostname)) {
    const encodedHost = encodeURIComponent(target.hostname);
    candidates.push(
      `https://www.google.com/s2/favicons?domain=${encodedHost}&sz=64`,
      `https://icons.duckduckgo.com/ip3/${encodedHost}.ico`,
    );
  }

  let localIconUrl: string | null = null;
  for (const iconUrl of candidates) {
    try {
      localIconUrl = await downloadAndPersistFavicon(iconUrl);
      if (localIconUrl) break;
    } catch {
      localIconUrl = null;
    }
  }

  return {
    title,
    description,
    iconType: localIconUrl ? 'fetched' : 'letter',
    iconValue: localIconUrl ?? title.slice(0, 1).toUpperCase(),
  };
}

async function downloadAndPersistFavicon(iconUrl: string): Promise<string | null> {
  if (env.nodeEnv === 'test') return null;

  const res = await requestWithRedirects(
    iconUrl,
    {
      'user-agent': BROWSER_UA,
      accept: 'image/avif,image/webp,image/png,image/svg+xml,image/x-icon,image/*;q=0.9,*/*;q=0.5',
    },
    ICON_TIMEOUT_MS,
    2,
  );
  if (!res || res.statusCode < 200 || res.statusCode >= 300) return null;

  const contentType = String(res.headers['content-type'] ?? '').toLowerCase();
  if (contentType.includes('text/html') || contentType.includes('application/json')) {
    return null;
  }

  const buf = res.body;
  if (buf.length < 32 || buf.length > MAX_BODY_BYTES) return null;

  const hash = sha256Hex(iconUrl).slice(0, 24);
  const webpFileName = `${hash}.webp`;
  const webpPath = path.join(env.faviconsDir, webpFileName);

  try {
    await sharp(buf)
      .resize(64, 64, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .webp({ quality: 88 })
      .toFile(webpPath);
    return `/assets/favicons/${webpFileName}`;
  } catch {
    // 兼容 sharp 无法直接解码的多帧原生 .ico 图标文件（校验 ICO 魔数 00 00 01 00）
    const isIcoMagic =
      buf.length <= 256 * 1024 &&
      buf[0] === 0x00 &&
      buf[1] === 0x00 &&
      buf[2] === 0x01 &&
      buf[3] === 0x00;
    if (isIcoMagic) {
      const icoFileName = `${hash}.ico`;
      const icoPath = path.join(env.faviconsDir, icoFileName);
      await fs.writeFile(icoPath, buf);
      return `/assets/favicons/${icoFileName}`;
    }
    return null;
  }
}
