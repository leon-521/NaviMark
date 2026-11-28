import crypto from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { env } from '../config/env.js';

const DERIVED_KEY = crypto.scryptSync(env.appSecret, 'navimark-aes-salt-v1', 32);

export async function hashPassword(plain: string): Promise<string> {
  return hash(plain, {
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
}

export async function verifyPassword(passwordHash: string, plain: string): Promise<boolean> {
  try {
    return await verify(passwordHash, plain);
  } catch {
    return false;
  }
}

export function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function generateOpaqueToken(prefix: 'nms' | 'nmt'): {
  plainToken: string;
  tokenHash: string;
} {
  const plainToken = `${prefix}_${crypto.randomBytes(24).toString('base64url')}`;
  return {
    plainToken,
    tokenHash: sha256Hex(plainToken),
  };
}

/**
 * AES-256-GCM 敏感凭据加密存储（PRD 7.2.3：用于 AI API Key 与 TOTP 密钥）
 */
export function encryptSecret(plainText: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', DERIVED_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(payload: string): string {
  const [ivB64, tagB64, dataB64] = payload.split(':');
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error('Invalid encrypted secret payload');
  }
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    DERIVED_KEY,
    Buffer.from(ivB64, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

/**
 * 敏感 Key 脱敏回显（前 4 后 4 位，如 sk-****abcd）
 */
export function maskSecret(secret: string | null | undefined): string {
  if (!secret) return '';
  if (secret.length <= 8) return '****';
  return `${secret.slice(0, 4)}****${secret.slice(-4)}`;
}
