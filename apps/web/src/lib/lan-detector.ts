import { isLanHostname } from '@navimark/shared';

function probeViaExtensionBridge(
  probeUrl: string,
  timeoutMs: number,
): Promise<{ route: 'lan' | 'wan'; latencyMs: number | null }> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve({ route: 'wan', latencyMs: null });
      return;
    }

    const requestId = `nm_probe_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const timer = setTimeout(() => {
      window.removeEventListener('message', onMsg);
      resolve({ route: 'wan', latencyMs: null });
    }, timeoutMs + 150);

    const onMsg = (event: MessageEvent) => {
      const data = event.data as {
        type?: string;
        requestId?: string;
        route?: 'lan' | 'wan';
        latencyMs?: number | null;
      };
      if (data?.type !== 'NAVIMARK_LAN_PROBE_RES' || data.requestId !== requestId) return;
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      resolve({ route: data.route ?? 'wan', latencyMs: data.latencyMs ?? null });
    };

    window.addEventListener('message', onMsg);
    window.postMessage(
      {
        type: 'NAVIMARK_LAN_PROBE_REQ',
        requestId,
        probeUrl,
        timeoutMs,
      },
      '*',
    );
  });
}

/**
 * 分层内外网双链路智能探测（TECH_STACK 4.2）
 * 1. Host 规则零开销直判（RFC1918 / .local / .lan）
 * 2. 若页面为 HTTPS 且探针为 HTTP，自动通过扩展 Content Script 桥接探测（无 Mixed Content 限制）
 * 3. 同源/HTTPS 内网探针限时 fetch 探测（默认 800ms），超时回退 WAN
 */
export async function detectOptimalNetworkRoute(options?: {
  probeUrl?: string | null;
  timeoutMs?: number;
  customSuffixes?: string[];
}): Promise<{ route: 'lan' | 'wan'; latencyMs: number | null }> {
  if (
    typeof window !== 'undefined' &&
    isLanHostname(window.location.hostname, options?.customSuffixes)
  ) {
    return { route: 'lan', latencyMs: 1 };
  }

  const probeUrl = options?.probeUrl?.trim();
  const timeoutMs = options?.timeoutMs ?? 800;
  if (!probeUrl) {
    return { route: 'wan', latencyMs: null };
  }

  // HTTPS 页面遇到 HTTP 内网探针时，优先尝试扩展桥接探测
  if (
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    probeUrl.startsWith('http:')
  ) {
    return probeViaExtensionBridge(probeUrl, timeoutMs);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const start = performance.now();

  try {
    const res = await fetch(probeUrl, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (res.ok) {
      return { route: 'lan', latencyMs: Math.round(performance.now() - start) };
    }
    return { route: 'wan', latencyMs: null };
  } catch {
    return { route: 'wan', latencyMs: null };
  } finally {
    clearTimeout(timeoutId);
  }
}
