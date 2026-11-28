import { type LinkCheckStatus, isBlockedCloudMetadataHost, isLanHostname } from '@navimark/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { request } from 'undici';
import { db } from '../db/index.js';
import { bookmarks, systemSettings } from '../db/schema.js';

export interface LinkCheckEvaluation {
  status: LinkCheckStatus;
  httpStatus?: number;
  redirectTarget?: string | null;
  reason?: string;
}

/**
 * 死链 4 级智能分类（PRD 3.3.3：严禁将 403/429 反爬站点误标为死链）
 */
export function classifyHttpLinkStatus(
  httpStatus: number,
  locationHeader?: string | null,
  originalUrl?: string,
): LinkCheckEvaluation {
  if (httpStatus >= 200 && httpStatus < 300) {
    return { status: 'ok', httpStatus };
  }
  if (httpStatus === 301 || httpStatus === 308) {
    let resolvedRedirect: string | null = null;
    if (locationHeader && originalUrl) {
      try {
        resolvedRedirect = new URL(locationHeader, originalUrl).toString();
      } catch {
        resolvedRedirect = null;
      }
    }
    return {
      status: 'redirect',
      httpStatus,
      redirectTarget: resolvedRedirect,
      reason: `永久重定向 (${httpStatus})`,
    };
  }
  if (httpStatus === 302 || httpStatus === 303 || httpStatus === 307) {
    return { status: 'ok', httpStatus };
  }
  if (httpStatus === 401 || httpStatus === 403 || httpStatus === 429 || httpStatus === 503) {
    return {
      status: 'restricted',
      httpStatus,
      reason: `疑似反爬或需人工确认 (HTTP ${httpStatus})`,
    };
  }
  if (httpStatus === 404 || httpStatus === 410 || httpStatus >= 500) {
    return {
      status: 'dead',
      httpStatus,
      reason: `明确失效 (HTTP ${httpStatus})`,
    };
  }
  return { status: 'restricted', httpStatus, reason: `HTTP ${httpStatus}` };
}

export async function probeSingleLinkRot(rawUrl: string): Promise<LinkCheckEvaluation> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { status: 'dead', reason: 'URL 格式非法' };
  }

  if (isBlockedCloudMetadataHost(parsed.hostname) || isLanHostname(parsed.hostname)) {
    return { status: 'ok', reason: '跳过内网或保留地址' };
  }

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await request(rawUrl, {
        method: 'HEAD',
        headers: {
          'user-agent': 'NaviMarkLinkChecker/0.3 (+https://github.com/navimark)',
        },
        headersTimeout: 6000,
        bodyTimeout: 6000,
      });
      await res.body.dump();
      const loc = Array.isArray(res.headers.location)
        ? res.headers.location[0]
        : res.headers.location;

      // 部分站点不支持 HEAD 返回 405，降级用 GET 检查一次
      if (res.statusCode === 405) {
        const getRes = await request(rawUrl, {
          method: 'GET',
          headersTimeout: 6000,
          bodyTimeout: 6000,
        });
        await getRes.body.dump();
        const getLoc = Array.isArray(getRes.headers.location)
          ? getRes.headers.location[0]
          : getRes.headers.location;
        return classifyHttpLinkStatus(getRes.statusCode, getLoc, rawUrl);
      }

      return classifyHttpLinkStatus(res.statusCode, loc, rawUrl);
    } catch {
      if (attempt === 3) {
        return { status: 'dead', reason: '连续 3 次连接超时或 DNS 解析失败' };
      }
    }
  }

  return { status: 'dead', reason: '检测超时' };
}

export function readStoredRedirects(): Record<string, string> {
  const row = db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, 'link_rot_redirects'))
    .get();
  if (!row) return {};
  try {
    return JSON.parse(row.valueJson) as Record<string, string>;
  } catch {
    return {};
  }
}

export function writeStoredRedirects(map: Record<string, string>): void {
  const now = new Date().toISOString();
  db.insert(systemSettings)
    .values({
      key: 'link_rot_redirects',
      valueJson: JSON.stringify(map),
      isEncrypted: false,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: { valueJson: JSON.stringify(map), updatedAt: now },
    })
    .run();
}

/**
 * 并发受控死链巡检器（全局最大并发 5，绝不自动删除任何书签）
 */
export async function runLinkRotScan(options?: {
  groupId?: string;
  limit?: number;
}): Promise<{ scanned: number; dead: number; redirect: number; restricted: number }> {
  const rows = db
    .select()
    .from(bookmarks)
    .where(
      options?.groupId
        ? and(eq(bookmarks.groupId, options.groupId), isNull(bookmarks.deletedAt))
        : isNull(bookmarks.deletedAt),
    )
    .all()
    .filter((b) => Boolean(b.urlWan))
    .slice(0, options?.limit ?? 100);

  const redirects = readStoredRedirects();
  let dead = 0;
  let redirect = 0;
  let restricted = 0;
  const concurrency = 5;
  let cursor = 0;

  const worker = async () => {
    while (cursor < rows.length) {
      const item = rows[cursor++];
      if (!item?.urlWan) continue;
      const evalRes = await probeSingleLinkRot(item.urlWan);
      const checkedAt = new Date().toISOString();

      db.update(bookmarks)
        .set({
          linkCheckStatus: evalRes.status,
          linkCheckedAt: checkedAt,
        })
        .where(eq(bookmarks.id, item.id))
        .run();

      if (evalRes.status === 'dead') dead += 1;
      else if (evalRes.status === 'redirect') {
        redirect += 1;
        if (evalRes.redirectTarget) {
          redirects[item.id] = evalRes.redirectTarget;
        }
      } else if (evalRes.status === 'restricted') restricted += 1;
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, rows.length) }, () => worker()));
  writeStoredRedirects(redirects);

  return { scanned: rows.length, dead, redirect, restricted };
}
