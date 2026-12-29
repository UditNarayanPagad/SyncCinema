import dotenv from 'dotenv';
import os from 'node:os';
import path from 'node:path';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config();

function parseCsv(value: string | undefined, fallback: string[]): string[] {
  if (!value || !value.trim()) return fallback;
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  corsOrigins: parseCsv(process.env.CORS_ORIGIN, [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:4173',
  ]),
  // Media transport: 'auto' prefers LiveKit if reachable, otherwise Native Mesh WebRTC
  mediaTransport: (process.env.MEDIA_TRANSPORT ?? 'auto') as 'auto' | 'livekit' | 'mesh',
  livekit: {
    url: process.env.LIVEKIT_URL ?? '',
    publicUrl: process.env.LIVEKIT_PUBLIC_URL ?? process.env.LIVEKIT_URL ?? '',
    apiKey: process.env.LIVEKIT_API_KEY ?? '',
    apiSecret: process.env.LIVEKIT_API_SECRET ?? '',
  },
  ice: {
    stunUrls: parseCsv(process.env.STUN_URLS, [
      'stun:stun.l.google.com:19302',
      'stun:stun1.l.google.com:19302',
      'stun:stun.cloudflare.com:3478',
    ]),
    turnUrls: parseCsv(process.env.TURN_URLS, []),
    turnSecret: process.env.TURN_SECRET ?? '',
    turnUsername: process.env.TURN_USERNAME ?? '',
    turnCredential: process.env.TURN_CREDENTIAL ?? '',
    turnTtlSeconds: Number(process.env.TURN_TTL_SECONDS ?? 3600),
  },
  supabase: {
    url: process.env.SUPABASE_URL ?? '',
    serviceKey: process.env.SUPABASE_SERVICE_KEY ?? '',
  },
  limits: {
    maxParticipantsPerRoom: Number(process.env.MAX_ROOM_PARTICIPANTS ?? 8),
    emptyRoomGraceMs: Number(process.env.EMPTY_ROOM_GRACE_MS ?? 5 * 60 * 1000),
    maxChatHistory: 200,
    maxSubtitleBytes: 2 * 1024 * 1024,
    maxRelayFileBytes: Number(process.env.MAX_RELAY_FILE_BYTES ?? 4 * 1024 * 1024 * 1024),
  },
  media: {
    tempDir: process.env.TEMP_MEDIA_DIR ?? path.join(os.tmpdir(), 'synccinema-relay'),
    ffmpegPath: process.env.FFMPEG_PATH ?? 'ffmpeg',
    ffprobePath: process.env.FFPROBE_PATH ?? 'ffprobe',
  },
} as const;
