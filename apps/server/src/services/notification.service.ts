import crypto from 'node:crypto';
import {
  type NotificationChannelType,
  type NotificationConfigInput,
  NotificationConfigInputSchema,
  isBlockedCloudMetadataHost,
} from '@navimark/shared';
import { eq } from 'drizzle-orm';
import { EnvHttpProxyAgent, request } from 'undici';
import { env } from '../config/env.js';
import { db } from '../db/index.js';
import { systemSettings } from '../db/schema.js';
import { decryptSecret, encryptSecret, maskSecret } from './crypto.service.js';

export type NotificationEventKey = 'healthDown' | 'authFailure' | 'newVersion' | 'backupFailure';

interface StoredNotificationConfig {
  enabled: boolean;
  channel: NotificationChannelType;
  webhookUrl: string;
  encryptedSecretOrToken?: string;
  chatId: string;
  events: Record<NotificationEventKey, boolean>;
}

export interface DecryptedNotificationConfig {
  enabled: boolean;
  channel: NotificationChannelType;
  webhookUrl: string;
  secretOrToken: string;
  chatId: string;
  events: Record<NotificationEventKey, boolean>;
}

const SETTINGS_KEY = 'notification_config';
const DEFAULT_EVENTS: Record<NotificationEventKey, boolean> = {
  healthDown: true,
  authFailure: true,
  newVersion: true,
  backupFailure: true,
};

const COOLDOWN_MS: Record<NotificationEventKey, number> = {
  healthDown: 30 * 60_000,
  authFailure: 10 * 60_000,
  newVersion: 24 * 60 * 60_000,
  backupFailure: 60 * 60_000,
};

const MAX_ALERT_MAP_ENTRIES = 10_000;
const recentAlertMap = new Map<string, number>();

export function sanitizeNotificationError(message: string): string {
  return message.replace(/\/bot[^/\s]+/gi, '/bot***');
}

function pruneRecentAlertMap(now: number): void {
  if (recentAlertMap.size < MAX_ALERT_MAP_ENTRIES) return;
  const maxTtl = Math.max(...Object.values(COOLDOWN_MS));
  for (const [k, ts] of recentAlertMap.entries()) {
    if (now - ts > maxTtl) recentAlertMap.delete(k);
  }
  while (recentAlertMap.size >= MAX_ALERT_MAP_ENTRIES) {
    const oldestKey = recentAlertMap.keys().next().value;
    if (!oldestKey) break;
    recentAlertMap.delete(oldestKey);
  }
}

function hasProxyEnv(): boolean {
  return Boolean(
    process.env.HTTPS_PROXY ||
      process.env.HTTP_PROXY ||
      process.env.https_proxy ||
      process.env.http_proxy,
  );
}

export function readStoredNotificationConfig(): DecryptedNotificationConfig {
  const row = db.select().from(systemSettings).where(eq(systemSettings.key, SETTINGS_KEY)).get();
  if (!row) {
    return {
      enabled: false,
      channel: 'feishu',
      webhookUrl: '',
      secretOrToken: '',
      chatId: '',
      events: { ...DEFAULT_EVENTS },
    };
  }
  try {
    const raw = JSON.parse(row.valueJson) as Partial<StoredNotificationConfig>;
    const secretOrToken = raw.encryptedSecretOrToken
      ? decryptSecret(raw.encryptedSecretOrToken)
      : '';
    return {
      enabled: Boolean(raw.enabled),
      channel: raw.channel ?? 'feishu',
      webhookUrl: raw.webhookUrl ?? '',
      secretOrToken,
      chatId: raw.chatId ?? '',
      events: { ...DEFAULT_EVENTS, ...(raw.events ?? {}) },
    };
  } catch {
    return {
      enabled: false,
      channel: 'feishu',
      webhookUrl: '',
      secretOrToken: '',
      chatId: '',
      events: { ...DEFAULT_EVENTS },
    };
  }
}

export function readMaskedNotificationConfig() {
  const cfg = readStoredNotificationConfig();
  return {
    enabled: cfg.enabled,
    channel: cfg.channel,
    webhookUrl: cfg.webhookUrl,
    hasSecretOrToken: Boolean(cfg.secretOrToken),
    secretPreview: cfg.secretOrToken ? maskSecret(cfg.secretOrToken) : '',
    chatId: cfg.chatId,
    events: cfg.events,
  };
}

export function saveNotificationConfig(rawInput: unknown) {
  const rawObj =
    rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {};
  const clearSecret = rawObj.clearSecret === true;
  const input: NotificationConfigInput = NotificationConfigInputSchema.parse(rawInput);
  const previous = readStoredNotificationConfig();

  if (input.webhookUrl) {
    let parsed: URL;
    try {
      parsed = new URL(input.webhookUrl);
    } catch {
      throw new Error('通知地址格式非法，请填写合法的 http(s) URL');
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error('通知地址仅支持 http:// 或 https:// 协议');
    }
    if (isBlockedCloudMetadataHost(parsed.hostname)) {
      throw new Error('SSRF_BLOCKED: 禁止访问受保护的元数据地址');
    }
  }

  // 切换通道或主动清除时绝不复用原通道密钥，防止跨通道凭据泄漏
  const resolvedSecret = clearSecret
    ? ''
    : input.secretOrToken !== undefined
      ? input.secretOrToken.trim()
      : input.channel === previous.channel
        ? previous.secretOrToken
        : '';

  const stored: StoredNotificationConfig = {
    enabled: input.enabled,
    channel: input.channel,
    webhookUrl: input.webhookUrl,
    encryptedSecretOrToken: resolvedSecret ? encryptSecret(resolvedSecret) : undefined,
    chatId: input.chatId ?? '',
    events: input.events,
  };

  const now = new Date().toISOString();
  db.insert(systemSettings)
    .values({
      key: SETTINGS_KEY,
      valueJson: JSON.stringify(stored),
      isEncrypted: Boolean(stored.encryptedSecretOrToken),
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: {
        valueJson: JSON.stringify(stored),
        isEncrypted: Boolean(stored.encryptedSecretOrToken),
        updatedAt: now,
      },
    })
    .run();

  return readMaskedNotificationConfig();
}

function buildChannelRequest(
  cfg: DecryptedNotificationConfig,
  payload: {
    event: NotificationEventKey | 'test';
    title: string;
    body: string;
    severity: 'info' | 'warn' | 'error';
  },
): { url: string; headers: Record<string, string>; body: string } {
  const fullText = `[NaviMark] ${payload.title}\n${payload.body}`;
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'user-agent': 'NaviMark-Notifier/1.0',
  };

  switch (cfg.channel) {
    case 'feishu': {
      if (!cfg.webhookUrl) throw new Error('请填写飞书机器人 Webhook 地址');
      const bodyObj: Record<string, unknown> = {
        msg_type: 'text',
        content: { text: fullText },
      };
      if (cfg.secretOrToken) {
        const timestamp = String(Math.floor(Date.now() / 1000));
        const sign = crypto
          .createHmac('sha256', `${timestamp}\n${cfg.secretOrToken}`)
          .digest('base64');
        bodyObj.timestamp = timestamp;
        bodyObj.sign = sign;
      }
      return { url: cfg.webhookUrl, headers, body: JSON.stringify(bodyObj) };
    }

    case 'dingtalk': {
      if (!cfg.webhookUrl) throw new Error('请填写钉钉机器人 Webhook 地址');
      const u = new URL(cfg.webhookUrl);
      if (cfg.secretOrToken) {
        const timestamp = String(Date.now());
        const sign = crypto
          .createHmac('sha256', cfg.secretOrToken)
          .update(`${timestamp}\n${cfg.secretOrToken}`)
          .digest('base64');
        u.searchParams.set('timestamp', timestamp);
        u.searchParams.set('sign', sign);
      }
      return {
        url: u.toString(),
        headers,
        body: JSON.stringify({ msgtype: 'text', text: { content: fullText } }),
      };
    }

    case 'wecom': {
      if (!cfg.webhookUrl) throw new Error('请填写企业微信机器人 Webhook 地址');
      return {
        url: cfg.webhookUrl,
        headers,
        body: JSON.stringify({
          msgtype: 'markdown',
          markdown: { content: `**${payload.title}**\n> ${payload.body.replace(/\n/g, '\n> ')}` },
        }),
      };
    }

    case 'telegram': {
      if (!cfg.secretOrToken || !cfg.chatId) {
        throw new Error('Telegram 推送需要配置 Bot Token 与 Chat ID');
      }
      const apiBase = (cfg.webhookUrl || 'https://api.telegram.org').replace(/\/+$/, '');
      return {
        url: `${apiBase}/bot${cfg.secretOrToken}/sendMessage`,
        headers,
        body: JSON.stringify({
          chat_id: cfg.chatId,
          text: fullText,
        }),
      };
    }

    case 'bark': {
      if (!cfg.webhookUrl)
        throw new Error('请填写 Bark 推送地址（如 https://api.day.app/你的Key）');
      return {
        url: cfg.webhookUrl,
        headers,
        body: JSON.stringify({
          title: payload.title,
          body: payload.body,
          group: 'NaviMark',
        }),
      };
    }

    default: {
      if (!cfg.webhookUrl) throw new Error('请填写自定义 Webhook 地址');
      if (cfg.secretOrToken) {
        headers.authorization = `Bearer ${cfg.secretOrToken}`;
      }
      return {
        url: cfg.webhookUrl,
        headers,
        body: JSON.stringify({
          event: payload.event,
          severity: payload.severity,
          title: payload.title,
          body: payload.body,
          timestamp: new Date().toISOString(),
        }),
      };
    }
  }
}

export async function dispatchNotification(
  event: NotificationEventKey | 'test',
  payload: { title: string; body: string; severity?: 'info' | 'warn' | 'error' },
  opts?: { forceTest?: boolean; dedupKey?: string },
): Promise<{ sent: boolean; reason?: string; statusCode?: number }> {
  const cfg = readStoredNotificationConfig();
  const cooldownKey = `${event}:${opts?.dedupKey ?? 'default'}`;
  if (!opts?.forceTest) {
    if (env.nodeEnv === 'test') return { sent: false, reason: 'test_env' };
    if (!cfg.enabled) return { sent: false, reason: 'disabled' };
    if (event !== 'test' && !cfg.events[event]) return { sent: false, reason: 'event_disabled' };

    const cooldown = event !== 'test' ? COOLDOWN_MS[event] : 0;
    const lastSent = recentAlertMap.get(cooldownKey) ?? 0;
    if (cooldown > 0 && Date.now() - lastSent < cooldown) {
      return { sent: false, reason: 'cooldown' };
    }
  }

  const built = buildChannelRequest(cfg, {
    event,
    title: payload.title,
    body: payload.body,
    severity: payload.severity ?? 'warn',
  });

  const parsed = new URL(built.url);
  if (
    !['http:', 'https:'].includes(parsed.protocol) ||
    isBlockedCloudMetadataHost(parsed.hostname)
  ) {
    throw new Error('SSRF_BLOCKED: 目标通知地址不允许访问');
  }

  const dispatcher = hasProxyEnv()
    ? new EnvHttpProxyAgent({ connect: { timeout: 8000 } })
    : undefined;

  try {
    const res = await request(built.url, {
      method: 'POST',
      headers: built.headers,
      body: built.body,
      headersTimeout: 8000,
      bodyTimeout: 8000,
      ...(dispatcher ? { dispatcher } : {}),
    });
    const text = await res.body.text().catch(() => '');
    if (res.statusCode >= 400) {
      throw new Error(
        `目标通道返回 HTTP ${res.statusCode}${text ? `：${sanitizeNotificationError(text.slice(0, 120))}` : ''}`,
      );
    }
    if (!opts?.forceTest && event !== 'test') {
      const now = Date.now();
      pruneRecentAlertMap(now);
      recentAlertMap.set(cooldownKey, now);
    }
    return { sent: true, statusCode: res.statusCode };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    throw new Error(sanitizeNotificationError(rawMsg));
  } finally {
    if (dispatcher) {
      await dispatcher.destroy().catch(() => {});
    }
  }
}

export function notifyEventBackground(
  event: NotificationEventKey,
  payload: { title: string; body: string; severity?: 'info' | 'warn' | 'error' },
  dedupKey?: string,
): void {
  void dispatchNotification(event, payload, { dedupKey }).catch(() => {});
}
