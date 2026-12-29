import type {
  CreateRoomRequest,
  CreateRoomResponse,
  IceServerConfig,
  RoomPublicInfo,
  TransportMode,
} from '@shared/types';

export const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export function getSocketUrl(): string {
  if (API_BASE) return API_BASE;
  return window.location.origin;
}

export interface ServerHealthInfo {
  ok: boolean;
  transportMode: TransportMode;
  livekitConfigured: boolean;
  livekitReachable: boolean;
  turnConfigured: boolean;
  ffmpegAvailable: boolean;
  supabaseEnabled: boolean;
  activeRooms: number;
  serverTimeMs: number;
}

export async function fetchServerHealth(): Promise<ServerHealthInfo> {
  const res = await fetch(`${API_BASE}/api/health`);
  if (!res.ok) throw new Error('Unable to reach SyncCinema backend server.');
  return (await res.json()) as ServerHealthInfo;
}

export async function createRoomApi(payload: CreateRoomRequest): Promise<CreateRoomResponse> {
  const res = await fetch(`${API_BASE}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as CreateRoomResponse & { error?: string };
  if (!res.ok) throw new Error(data.error || 'Failed to create watch party room.');
  return data;
}

export async function fetchRoomInfo(idOrCode: string): Promise<RoomPublicInfo> {
  const res = await fetch(`${API_BASE}/api/rooms/${encodeURIComponent(idOrCode.trim())}`);
  const data = (await res.json()) as RoomPublicInfo & { error?: string };
  if (!res.ok) throw new Error(data.error || 'Room not found.');
  return data;
}

export async function fetchIceServers(participantId: string): Promise<{
  iceServers: IceServerConfig[];
  turnConfigured: boolean;
  expiresAtMs?: number;
}> {
  const res = await fetch(
    `${API_BASE}/api/ice-servers?participantId=${encodeURIComponent(participantId)}`
  );
  if (!res.ok) throw new Error('Failed to fetch ICE/TURN configuration.');
  return (await res.json()) as {
    iceServers: IceServerConfig[];
    turnConfigured: boolean;
    expiresAtMs?: number;
  };
}

export async function fetchLiveKitToken(
  roomId: string,
  participantId: string,
  participantAuthToken: string
): Promise<{ token: string; url: string; expiresAtMs: number }> {
  const res = await fetch(`${API_BASE}/api/rooms/${encodeURIComponent(roomId)}/livekit-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participantId, participantAuthToken }),
  });
  const data = (await res.json()) as {
    token: string;
    url: string;
    expiresAtMs: number;
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || 'Failed to obtain LiveKit access token.');
  return data;
}

export interface RelayUploadResponse {
  sessionId: string;
  relayUrl: string;
  originalName: string;
  sizeBytes: number;
  probe: {
    duration: number;
    width: number;
    height: number;
    videoCodec: string;
    audioCodec: string | null;
    audioChannels: number;
    hasAudioTrack: boolean;
    needsTranscode: boolean;
    transcodeReason: string | null;
  };
}

export function uploadMediaForRelay(params: {
  roomId: string;
  participantId: string;
  participantAuthToken: string;
  file: File;
  onProgress?: (pct: number) => void;
}): Promise<RelayUploadResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE}/api/rooms/${encodeURIComponent(params.roomId)}/media-relay`);
    xhr.setRequestHeader('x-participant-id', params.participantId);
    xhr.setRequestHeader('x-participant-token', params.participantAuthToken);

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && params.onProgress) {
        params.onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };

    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText) as RelayUploadResponse & { error?: string };
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve({
            ...parsed,
            relayUrl: `${API_BASE}${parsed.relayUrl}`,
          });
        } else {
          reject(new Error(parsed.error || 'Failed to prepare temporary FFmpeg relay.'));
        }
      } catch {
        reject(new Error('Invalid response from FFmpeg relay endpoint.'));
      }
    };

    xhr.onerror = () => reject(new Error('Network error while uploading to temporary FFmpeg relay.'));

    const form = new FormData();
    form.append('file', params.file);
    xhr.send(form);
  });
}
