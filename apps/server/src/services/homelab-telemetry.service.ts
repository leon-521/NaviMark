import {
  type HomelabTelemetryConfigDTO,
  HomelabTelemetryConfigSchema,
  type HomelabTelemetrySnapshot,
  type TelemetryProvider,
  isBlockedCloudMetadataHost,
} from '@navimark/shared';
import { eq } from 'drizzle-orm';
import { request } from 'undici';
import { db } from '../db/index.js';
import { systemSettings } from '../db/schema.js';
import { decryptSecret } from './crypto.service.js';

let cachedTelemetry: { expiresAt: number; snapshot: HomelabTelemetrySnapshot } | null = null;

export function clearTelemetryCache(): void {
  cachedTelemetry = null;
}

export function validateTelemetryEndpointUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('遥测端点仅支持 http/https 协议');
  }
  if (isBlockedCloudMetadataHost(parsed.hostname)) {
    throw new Error(`SSRF_BLOCKED: 禁止访问云元数据地址 ${parsed.hostname}`);
  }
  return parsed;
}

export function readTelemetryConfig(): HomelabTelemetryConfigDTO {
  const row = db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, 'telemetry_config'))
    .get();
  if (!row) return HomelabTelemetryConfigSchema.parse({});
  try {
    const raw = JSON.parse(row.valueJson) as {
      enabled?: boolean;
      provider?: TelemetryProvider;
      endpointUrl?: string;
      encryptedApiToken?: string | null;
    };
    return HomelabTelemetryConfigSchema.parse({
      enabled: raw.enabled ?? false,
      provider: raw.provider ?? 'custom_json',
      endpointUrl: raw.endpointUrl ?? '',
      apiToken: raw.encryptedApiToken ? decryptSecret(raw.encryptedApiToken) : undefined,
    });
  } catch {
    return HomelabTelemetryConfigSchema.parse({});
  }
}

/**
 * 解析 Glances / Beszel / 自定义标准 JSON 遥测载荷（PRD 3.5.4）
 */
export function parseTelemetryPayload(
  provider: TelemetryProvider,
  raw: Record<string, unknown>,
  nowIso = new Date().toISOString(),
): HomelabTelemetrySnapshot {
  const clampPct = (v: unknown): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(100, Math.round(n)));
  };

  if (provider === 'glances') {
    return {
      cpuPercent: clampPct(raw.cpu),
      memPercent: clampPct(raw.mem),
      diskPercent: clampPct(raw.disk ?? raw.fs ?? 0),
      hostname: typeof raw.cpu_name === 'string' ? raw.cpu_name : null,
      fetchedAt: nowIso,
    };
  }

  if (provider === 'beszel') {
    const info = (raw.info as Record<string, unknown> | undefined) ?? raw;
    return {
      cpuPercent: clampPct(info.cpu ?? info.c),
      memPercent: clampPct(info.mp ?? info.mem),
      diskPercent: clampPct(info.dp ?? info.disk),
      hostname: typeof raw.name === 'string' ? raw.name : null,
      fetchedAt: nowIso,
    };
  }

  return {
    cpuPercent: clampPct(raw.cpuPercent ?? raw.cpu),
    memPercent: clampPct(raw.memPercent ?? raw.mem),
    diskPercent: clampPct(raw.diskPercent ?? raw.disk),
    hostname: typeof raw.hostname === 'string' ? raw.hostname : null,
    fetchedAt: nowIso,
  };
}

export async function fetchHomelabTelemetry(): Promise<HomelabTelemetrySnapshot | null> {
  const cfg = readTelemetryConfig();
  if (!cfg.enabled || !cfg.endpointUrl) return null;

  if (cachedTelemetry && cachedTelemetry.expiresAt > Date.now()) {
    return cachedTelemetry.snapshot;
  }

  try {
    validateTelemetryEndpointUrl(cfg.endpointUrl);
    const headers: Record<string, string> = { accept: 'application/json' };
    if (cfg.apiToken) {
      headers.authorization = `Bearer ${cfg.apiToken}`;
    }

    const res = await request(cfg.endpointUrl, {
      method: 'GET',
      headers,
      headersTimeout: 4000,
      bodyTimeout: 4000,
    });
    if (res.statusCode < 200 || res.statusCode >= 300) {
      await res.body.dump().catch(() => {});
      return null;
    }

    const payload = (await res.body.json()) as Record<string, unknown>;
    const snapshot = parseTelemetryPayload(cfg.provider, payload);
    cachedTelemetry = { expiresAt: Date.now() + 15_000, snapshot };
    return snapshot;
  } catch {
    return null;
  }
}
