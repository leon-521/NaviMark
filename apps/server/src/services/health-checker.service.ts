import net from 'node:net';
import {
  type HealthCheckType,
  type HealthStatus,
  isBlockedCloudMetadataHost,
} from '@navimark/shared';
import { Agent, request } from 'undici';

export interface ProbeResult {
  status: HealthStatus;
  latencyMs: number | null;
}

const DEGRADED_LATENCY_MS = 2000;
const PROBE_TIMEOUT_MS = 5000;

// 连续失败计数防抖表：默认连续失败 2 次才标红 (PRD 3.1.3)
const failureStreakMap = new Map<string, number>();

export function resetHealthFailureStreaks(): void {
  failureStreakMap.clear();
}

export function evaluateHealthWithDebounce(
  bookmarkId: string,
  rawResult: ProbeResult,
  previousStatus: HealthStatus,
  failureThreshold = 2,
): ProbeResult {
  if (rawResult.status === 'down') {
    const nextStreak = (failureStreakMap.get(bookmarkId) ?? 0) + 1;
    failureStreakMap.set(bookmarkId, nextStreak);
    if (nextStreak < Math.max(1, failureThreshold)) {
      return {
        status: previousStatus === 'down' ? 'down' : 'degraded',
        latencyMs: rawResult.latencyMs,
      };
    }
    return rawResult;
  }

  failureStreakMap.delete(bookmarkId);
  return rawResult;
}

/**
 * Homelab 服务健康状态拨测器（PRD 3.1.3 / TECH_STACK 4.5）
 * 使用独立 undici.Agent 支持单条书签级别的自签名证书忽略，绝不污染全局 TLS 配置
 */
export async function probeBookmarkHealth(options: {
  targetUrl: string;
  checkType: HealthCheckType;
  ignoreSsl: boolean;
}): Promise<ProbeResult> {
  let parsed: URL;
  try {
    parsed = new URL(options.targetUrl);
  } catch {
    return { status: 'down', latencyMs: null };
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return { status: 'down', latencyMs: null };
  }
  if (isBlockedCloudMetadataHost(parsed.hostname)) {
    return { status: 'down', latencyMs: null };
  }
  if (options.checkType === 'tcp') {
    const port = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));
    return probeTcpPort(parsed.hostname, port);
  }

  const dispatcher = options.ignoreSsl
    ? new Agent({ connect: { rejectUnauthorized: false } })
    : undefined;

  const start = performance.now();
  try {
    const res = await request(options.targetUrl, {
      method: 'HEAD',
      dispatcher,
      headersTimeout: PROBE_TIMEOUT_MS,
      bodyTimeout: PROBE_TIMEOUT_MS,
    });
    await res.body.dump();
    const latencyMs = Math.round(performance.now() - start);

    // 401/403 在自托管面板（如 PVE / DSM）中代表服务存活但需认证 (PRD 3.1.3)
    const isAliveStatus =
      (res.statusCode >= 200 && res.statusCode < 400) ||
      res.statusCode === 401 ||
      res.statusCode === 403;

    if (!isAliveStatus) {
      return { status: res.statusCode >= 500 ? 'degraded' : 'down', latencyMs };
    }
    return {
      status: latencyMs > DEGRADED_LATENCY_MS ? 'degraded' : 'up',
      latencyMs,
    };
  } catch {
    return { status: 'down', latencyMs: null };
  } finally {
    await dispatcher?.close();
  }
}

function probeTcpPort(host: string, port: number): Promise<ProbeResult> {
  return new Promise((resolve) => {
    const start = performance.now();
    const socket = new net.Socket();
    let settled = false;

    const finish = (result: ProbeResult) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(PROBE_TIMEOUT_MS);
    socket.once('connect', () => {
      const latencyMs = Math.round(performance.now() - start);
      finish({
        status: latencyMs > DEGRADED_LATENCY_MS ? 'degraded' : 'up',
        latencyMs,
      });
    });
    socket.once('timeout', () => finish({ status: 'down', latencyMs: null }));
    socket.once('error', () => finish({ status: 'down', latencyMs: null }));

    socket.connect(port, host);
  });
}
