import { AccessToken } from 'livekit-server-sdk';
import type { TransportMode } from '../../shared/types.js';
import { config } from './config.js';

let livekitAvailableCache: { checkedAt: number; available: boolean } = {
  checkedAt: 0,
  available: false,
};

export function isLiveKitConfigured(): boolean {
  return Boolean(config.livekit.url && config.livekit.apiKey && config.livekit.apiSecret);
}

/**
 * Checks whether the configured LiveKit server responds over HTTP/WS.
 * Cached briefly to avoid probing on every single request.
 */
export async function isLiveKitReachable(): Promise<boolean> {
  if (!isLiveKitConfigured()) return false;
  const now = Date.now();
  if (now - livekitAvailableCache.checkedAt < 10_000) {
    return livekitAvailableCache.available;
  }

  try {
    const httpUrl = config.livekit.url
      .replace(/^wss:\/\//i, 'https://')
      .replace(/^ws:\/\//i, 'http://')
      .replace(/\/$/, '');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(httpUrl, { method: 'GET', signal: controller.signal });
    clearTimeout(timeout);
    const available = res.status > 0 && res.status < 500;
    livekitAvailableCache = { checkedAt: now, available };
    return available;
  } catch {
    livekitAvailableCache = { checkedAt: now, available: false };
    return false;
  }
}

export async function resolveTransportMode(): Promise<TransportMode> {
  if (config.mediaTransport === 'mesh') return 'mesh';
  if (config.mediaTransport === 'livekit') {
    return isLiveKitConfigured() ? 'livekit' : 'mesh';
  }
  const reachable = await isLiveKitReachable();
  return reachable ? 'livekit' : 'mesh';
}

export async function createLiveKitParticipantToken(params: {
  roomId: string;
  participantId: string;
  displayName: string;
  avatarId: string;
  role: 'host' | 'guest';
  canPublish: boolean;
}): Promise<{ token: string; url: string; expiresAtMs: number }> {
  if (!isLiveKitConfigured()) {
    throw new Error('LiveKit is not configured on this server.');
  }

  const ttlSeconds = 3600;
  const at = new AccessToken(config.livekit.apiKey, config.livekit.apiSecret, {
    identity: params.participantId,
    name: params.displayName,
    metadata: JSON.stringify({
      avatarId: params.avatarId,
      role: params.role,
    }),
    ttl: ttlSeconds,
  });

  at.addGrant({
    room: params.roomId,
    roomJoin: true,
    canPublish: params.canPublish,
    canSubscribe: true,
    canPublishData: true,
    canUpdateOwnMetadata: false,
  });

  const token = await at.toJwt();
  return {
    token,
    url: config.livekit.publicUrl || config.livekit.url,
    expiresAtMs: Date.now() + ttlSeconds * 1000,
  };
}
