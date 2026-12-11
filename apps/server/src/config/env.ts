import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type CookieSecureMode = 'auto' | 'true' | 'false';

export interface ServerEnv {
  nodeEnv: 'development' | 'production' | 'test';
  host: string;
  port: number;
  dataDir: string;
  dbPath: string;
  faviconsDir: string;
  wallpapersDir: string;
  backupsDir: string;
  webDistDir: string;
  appSecret: string;
  cookieSecure: CookieSecureMode;
  trustProxy: boolean;
  corsOrigins: string[];
  initAdminUser?: string;
  initAdminPass?: string;
  initSiteName?: string;
  upgradeWebhookUrl?: string;
  upgradeWebhookToken?: string;
}

const KNOWN_PLACEHOLDER_SECRETS = new Set([
  '',
  'change-this-to-a-32-char-random-secret',
  'dev-only-please-change-to-32-bytes-random-secret-key',
  'navimark-dev-fallback-secret-please-override-in-prod',
]);

function resolveAppSecret(nodeEnv: ServerEnv['nodeEnv'], dataDir: string): string {
  const configured = process.env.APP_SECRET?.trim() ?? '';
  if (configured && configured.length >= 16 && !KNOWN_PLACEHOLDER_SECRETS.has(configured)) {
    return configured;
  }

  if (nodeEnv === 'production') {
    // 生产环境未设置有效 APP_SECRET 时，在持久化 DATA_DIR 中自动生成并复用 32 字节强随机密钥，避免使用公开占位字符串
    const secretFile = path.join(dataDir, '.app_secret');
    try {
      if (fs.existsSync(secretFile)) {
        const persisted = fs.readFileSync(secretFile, 'utf8').trim();
        if (persisted.length >= 32) {
          return persisted;
        }
      }
      const generated = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(secretFile, `${generated}\n`, { mode: 0o600 });
      console.warn(
        `[navimark:server] APP_SECRET 未配置或为示例占位值，已自动生成并持久化密钥至 ${secretFile}`,
      );
      return generated;
    } catch (err) {
      console.error('[navimark:server] 无法持久化自动生成的 APP_SECRET:', err);
      return crypto.randomBytes(32).toString('hex');
    }
  }

  return configured || 'navimark-dev-fallback-secret-please-override-in-prod';
}

export function loadEnv(): ServerEnv {
  const nodeEnv = (process.env.NODE_ENV as ServerEnv['nodeEnv'] | undefined) ?? 'development';
  const host = process.env.HOST ?? '0.0.0.0';
  const port = Number(process.env.PORT ?? 3000);
  const dataDir = path.resolve(process.env.DATA_DIR ?? './data');
  const faviconsDir = path.join(dataDir, 'assets', 'favicons');
  const wallpapersDir = path.join(dataDir, 'assets', 'wallpapers');
  const backupsDir = path.join(dataDir, 'backups');
  const webDistDir = path.resolve(process.env.WEB_DIST_DIR ?? '../web/dist');

  if (nodeEnv !== 'test') {
    for (const dir of [dataDir, faviconsDir, wallpapersDir, backupsDir]) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const rawCookieSecure = (process.env.COOKIE_SECURE ?? 'auto').trim().toLowerCase();
  const cookieSecure: CookieSecureMode =
    rawCookieSecure === 'true' || rawCookieSecure === 'false' ? rawCookieSecure : 'auto';
  const trustProxy = (process.env.TRUST_PROXY ?? 'false').trim().toLowerCase() === 'true';
  const corsOrigins = (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    nodeEnv,
    host,
    port,
    dataDir,
    dbPath: nodeEnv === 'test' ? ':memory:' : path.join(dataDir, 'navimark.db'),
    faviconsDir,
    wallpapersDir,
    backupsDir,
    webDistDir,
    appSecret: resolveAppSecret(nodeEnv, dataDir),
    cookieSecure,
    trustProxy,
    corsOrigins,
    initAdminUser: process.env.INIT_ADMIN_USER,
    initAdminPass: process.env.INIT_ADMIN_PASS,
    initSiteName: process.env.INIT_SITE_NAME,
    upgradeWebhookUrl: process.env.UPGRADE_WEBHOOK_URL?.trim() || undefined,
    upgradeWebhookToken: process.env.UPGRADE_WEBHOOK_TOKEN?.trim() || undefined,
  };
}

export const env = loadEnv();
