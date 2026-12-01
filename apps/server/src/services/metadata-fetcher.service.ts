import fs from 'node:fs/promises';
import path from 'node:path';
import { isBlockedCloudMetadataHost } from '@navimark/shared';
import * as cheerio from 'cheerio';
import sharp from 'sharp';
import { EnvHttpProxyAgent, request } from 'undici';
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
const FALLBACK_ICON_TIMEOUT_MS = 4500;
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 NaviMark/1.0';

function hasProxyEnv(): boolean {
  return Boolean(
    process.env.HTTPS_PROXY ||
      process.env.HTTP_PROXY ||
      process.env.https_proxy ||
      process.env.http_proxy,
  );
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '::1' ||
    lower === '[::1]' ||
    lower.endsWith('.local') ||
    lower.endsWith('.lan') ||
    lower.endsWith('.internal') ||
    lower.endsWith('.home.arpa')
  ) {
    return true;
  }
  if (/^127\./.test(lower) || /^10\./.test(lower) || /^192\.168\./.test(lower)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(lower)) return true;
  if (/^\[?(fc|fd)[0-9a-f]{2}:/i.test(lower)) return true;
  return false;
}

async function requestWithRedirects(
  rawUrl: string,
  headers: Record<string, string>,
  timeoutMs: number,
  maxRedirects = 2,
  signal?: AbortSignal,
): Promise<{
  statusCode: number;
  headers: Record<string, string | string[] | undefined>;
  finalUrl: string;
  body: Buffer;
} | null> {
  let currentUrl = rawUrl;
  const dispatcher = hasProxyEnv()
    ? new EnvHttpProxyAgent({ connect: { timeout: timeoutMs } })
    : undefined;

  try {
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      if (signal?.aborted) return null;
      const parsed = new URL(currentUrl);
      if (!['http:', 'https:'].includes(parsed.protocol)) return null;
      if (isBlockedCloudMetadataHost(parsed.hostname)) return null;

      const res = await request(parsed.toString(), {
        method: 'GET',
        headers,
        headersTimeout: timeoutMs,
        bodyTimeout: timeoutMs,
        signal,
        ...(dispatcher ? { dispatcher } : {}),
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
  } finally {
    if (dispatcher) {
      await dispatcher.destroy().catch(() => {});
    }
  }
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
      if (href) {
        rawHrefs.add(href);
      }
    });
  }

  rawHrefs.add('/apple-touch-icon.png');
  rawHrefs.add('/favicon.png');
  rawHrefs.add('/favicon.svg');
  rawHrefs.add('/favicon.ico');

  const resolved: string[] = [];
  for (const href of rawHrefs) {
    if (/^data:image\//i.test(href)) {
      resolved.push(href);
      continue;
    }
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

function decodeDataImageUri(dataUri: string): Buffer | null {
  const match = /^data:(image\/[a-z0-9.+-]+)(;[^,]*)?,([\s\S]+)$/i.exec(dataUri);
  if (!match) return null;
  const params = match[2] ?? '';
  const payload = match[3] ?? '';
  try {
    if (/;base64/i.test(params)) {
      return Buffer.from(payload, 'base64');
    }
    return Buffer.from(decodeURIComponent(payload), 'utf8');
  } catch {
    return null;
  }
}

async function persistFaviconBuffer(buf: Buffer, cacheKey: string): Promise<string | null> {
  if (buf.length < 32 || buf.length > MAX_BODY_BYTES) return null;

  await fs.mkdir(env.faviconsDir, { recursive: true });
  const hash = sha256Hex(cacheKey).slice(0, 24);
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

/**
 * 兜底图标源竞速（仅在目标站点直连抓取失败且为公网域名时触发），
 * 竞速命中后同样转存为本地 `/assets/favicons/<hash>.webp` 持久化资源。
 */
async function fetchFallbackFaviconFromMirrors(hostname: string): Promise<string | null> {
  if (env.nodeEnv === 'test' || isPrivateOrLocalHostname(hostname)) return null;

  const encodedHost = encodeURIComponent(hostname);
  const mirrorUrls = [
    `https://favicon.im/${encodedHost}?larger=true`,
    `https://api.iowen.cn/favicon/${encodedHost}.png`,
    `https://icons.duckduckgo.com/ip3/${encodedHost}.ico`,
    `https://www.google.com/s2/favicons?domain=${encodedHost}&sz=128`,
  ];

  const controller = new AbortController();
  const cacheKey = `fallback:${hostname.toLowerCase()}`;

  try {
    const winner = await Promise.any(
      mirrorUrls.map(async (mirrorUrl) => {
        const saved = await downloadAndPersistFavicon(mirrorUrl, {
          timeoutMs: FALLBACK_ICON_TIMEOUT_MS,
          signal: controller.signal,
          cacheKey,
        });
        if (!saved) throw new Error('empty_fallback_icon');
        return saved;
      }),
    );
    controller.abort();
    return winner;
  } catch {
    return null;
  }
}

async function resolveLocalFirstFavicon(
  directCandidates: string[],
  hostname: string,
): Promise<string | null> {
  // 1) 优先直连目标站点本地化提取（HTML <link> 图标、内联 data:image、根目录 /favicon.*）
  for (const candidate of directCandidates) {
    try {
      const saved = await downloadAndPersistFavicon(candidate);
      if (saved) return saved;
    } catch {
      // try next direct candidate
    }
  }

  // 2) 目标站点抓取失败时，启用高可用公共图标源竞速兜底（依然持久化到本地目录）
  return fetchFallbackFaviconFromMirrors(hostname);
}

/**
 * 仅抓取并本地化保存站点图标（策略：默认目标站点直连本地化 -> 多源公共镜像竞速兜底）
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

  const directCandidates: string[] = [];

  // 1. 尝试拉取页面 HTML 解析目标站点自身声明的图标链接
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
      directCandidates.push(...collectHtmlIconCandidates(page.body.toString('utf8'), finalOrigin));
    }
  } catch {
    // 站点超时或拒绝爬虫时自动进入根目录与多源兜底
  }

  // 2. 补充目标站点根目录标准图标路径
  for (const fallbackPath of [
    '/apple-touch-icon.png',
    '/favicon.png',
    '/favicon.svg',
    '/favicon.ico',
  ]) {
    const candidate = `${target.origin}${fallbackPath}`;
    if (!directCandidates.includes(candidate)) directCandidates.push(candidate);
  }

  return resolveLocalFirstFavicon(directCandidates, target.hostname);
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

  let page: Awaited<ReturnType<typeof requestWithRedirects>> = null;
  try {
    page = await requestWithRedirects(
      target.toString(),
      {
        'user-agent': BROWSER_UA,
        accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      },
      FETCH_TIMEOUT_MS,
      2,
    );
  } catch {
    // 站点直连超时/被墙时仍继续尝试兜底图标抓取
    page = null;
  }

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

  const directCandidates = collectHtmlIconCandidates(html, finalOrigin);
  const localIconUrl = await resolveLocalFirstFavicon(directCandidates, target.hostname);

  return {
    title,
    description,
    iconType: localIconUrl ? 'fetched' : 'letter',
    iconValue: localIconUrl ?? title.slice(0, 1).toUpperCase(),
  };
}

async function downloadAndPersistFavicon(
  iconUrl: string,
  opts?: { timeoutMs?: number; signal?: AbortSignal; cacheKey?: string },
): Promise<string | null> {
  if (env.nodeEnv === 'test') return null;

  if (/^data:image\//i.test(iconUrl)) {
    const decoded = decodeDataImageUri(iconUrl);
    if (!decoded) return null;
    return persistFaviconBuffer(decoded, opts?.cacheKey ?? iconUrl);
  }

  const res = await requestWithRedirects(
    iconUrl,
    {
      'user-agent': BROWSER_UA,
      accept: 'image/avif,image/webp,image/png,image/svg+xml,image/x-icon,image/*;q=0.9,*/*;q=0.5',
    },
    opts?.timeoutMs ?? ICON_TIMEOUT_MS,
    2,
    opts?.signal,
  );
  if (!res || res.statusCode < 200 || res.statusCode >= 300) return null;

  const contentType = String(res.headers['content-type'] ?? '').toLowerCase();
  if (
    contentType.includes('text/html') ||
    contentType.includes('application/json') ||
    contentType.includes('text/plain')
  ) {
    return null;
  }

  return persistFaviconBuffer(res.body, opts?.cacheKey ?? iconUrl);
}
