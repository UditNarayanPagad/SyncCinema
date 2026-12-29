import crypto from 'node:crypto';
import type { IceServerConfig } from '../../shared/types.js';
import { config } from './config.js';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateSecureRoomId(): string {
  return crypto.randomBytes(12).toString('base64url');
}

export function generateRoomCode(): string {
  const bytes = crypto.randomBytes(8);
  let raw = '';
  for (let i = 0; i < 8; i += 1) {
    raw += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return `SC-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

export function generateToken(byteLength = 24): string {
  return crypto.randomBytes(byteLength).toString('base64url');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function sanitizeText(input: unknown, maxLength: number): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .trim()
    .slice(0, maxLength);
}

export function sanitizePlainLabel(input: unknown, maxLength: number, fallback: string): string {
  if (typeof input !== 'string') return fallback;
  const cleaned = input
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .trim()
    .slice(0, maxLength);
  return cleaned || fallback;
}

/**
 * Generates temporary HMAC-SHA1 Coturn REST credentials when TURN_SECRET is configured,
 * or static TURN credentials when TURN_USERNAME/TURN_CREDENTIAL are supplied.
 */
export function buildIceServers(participantId: string): {
  iceServers: IceServerConfig[];
  turnConfigured: boolean;
  expiresAtMs?: number;
} {
  const iceServers: IceServerConfig[] = [];

  if (config.ice.stunUrls.length > 0) {
    iceServers.push({ urls: config.ice.stunUrls });
  }

  let turnConfigured = false;
  let expiresAtMs: number | undefined;

  if (config.ice.turnUrls.length > 0) {
    if (config.ice.turnSecret) {
      const expirySec = Math.floor(Date.now() / 1000) + config.ice.turnTtlSeconds;
      const username = `${expirySec}:${participantId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
      const credential = crypto
        .createHmac('sha1', config.ice.turnSecret)
        .update(username)
        .digest('base64');
      iceServers.push({
        urls: config.ice.turnUrls,
        username,
        credential,
      });
      turnConfigured = true;
      expiresAtMs = expirySec * 1000;
    } else if (config.ice.turnUsername && config.ice.turnCredential) {
      iceServers.push({
        urls: config.ice.turnUrls,
        username: config.ice.turnUsername,
        credential: config.ice.turnCredential,
      });
      turnConfigured = true;
    }
  }

  return { iceServers, turnConfigured, expiresAtMs };
}

/**
 * Simple sliding-window per-socket rate limiter for Socket.IO events.
 */
export class SocketRateLimiter {
  private buckets = new Map<string, number[]>();

  allow(key: string, maxEvents: number, windowMs: number): boolean {
    const now = Date.now();
    const cutoff = now - windowMs;
    const timestamps = (this.buckets.get(key) ?? []).filter((ts) => ts > cutoff);
    if (timestamps.length >= maxEvents) {
      this.buckets.set(key, timestamps);
      return false;
    }
    timestamps.push(now);
    this.buckets.set(key, timestamps);
    return true;
  }

  clearPrefix(prefix: string): void {
    for (const key of this.buckets.keys()) {
      if (key.startsWith(prefix)) {
        this.buckets.delete(key);
      }
    }
  }
}
