export type ParticipantRole = 'host' | 'guest';

export type ConnectionQuality = 'excellent' | 'good' | 'fair' | 'poor' | 'connecting';

export type VideoQualityPreset = 'auto' | '360p' | '480p' | '720p' | '1080p' | 'original';

export type PlaybackControlPolicy = 'host-only' | 'everyone';

export type PresenterPolicy = 'host-only' | 'approved' | 'everyone';

export type ActiveShareMode = 'none' | 'local-movie' | 'screen-share' | 'ffmpeg-relay';

export type TransportMode = 'livekit' | 'mesh';

export type LayoutMode =
  | 'cinema'
  | 'full-mode'
  | 'fullscreen-movie'
  | 'meet-grid'
  | 'side-by-side'
  | 'couple'
  | 'floating-video';

export type MediaTrackKind =
  | 'movie-video'
  | 'movie-audio'
  | 'camera-video'
  | 'mic-audio'
  | 'screen-video'
  | 'screen-audio';

export const TRACK_NAMES: Record<MediaTrackKind, string> = {
  'movie-video': 'synccinema-movie-video',
  'movie-audio': 'synccinema-movie-audio',
  'camera-video': 'synccinema-camera-video',
  'mic-audio': 'synccinema-mic-audio',
  'screen-video': 'synccinema-screen-video',
  'screen-audio': 'synccinema-screen-audio',
};

export interface ParticipantStats {
  rttMs: number;
  packetLossPct: number;
  bitrateKbps: number;
  videoResolution?: string;
  audioBitrateKbps?: number;
  syncDriftMs?: number;
}

export interface Participant {
  id: string;
  displayName: string;
  avatarId: string;
  role: ParticipantRole;
  micEnabled: boolean;
  camEnabled: boolean;
  micMutedByHost: boolean;
  handRaised: boolean;
  isSpeaking: boolean;
  isBuffering: boolean;
  canPresent: boolean;
  connectionQuality: ConnectionQuality;
  stats: ParticipantStats;
  joinedAt: number;
}

export interface MovieInfo {
  id: string;
  title: string;
  duration: number;
  width: number;
  height: number;
  fileSizeBytes: number;
  format: string;
  hasAudioTrack: boolean;
  audioChannels: number;
  videoCodec?: string;
  audioCodec?: string;
  sourceMode: 'webrtc-capture' | 'ffmpeg-relay';
  relaySessionId?: string;
  relayUrl?: string;
}

export interface PlaybackState {
  movieId: string | null;
  playing: boolean;
  currentTime: number;
  playbackRate: number;
  updatedAtServerMs: number;
  sequence: number;
  countdownEndServerMs: number | null;
  bufferingParticipantIds: string[];
  qualityPreset: VideoQualityPreset;
}

export interface SubtitleTrack {
  id: string;
  label: string;
  language: string;
  vttContent: string;
  uploadedBy: string;
  uploadedAt: number;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderAvatarId: string;
  text: string;
  timestamp: number;
  type: 'user' | 'system';
  reactions: Record<string, string[]>;
}

export interface FloatingReaction {
  id: string;
  emoji: string;
  senderId: string;
  senderName: string;
  timestamp: number;
}

export interface PendingJoinRequest {
  requestId: string;
  displayName: string;
  avatarId: string;
  requestedAt: number;
}

export interface PresenterRequest {
  participantId: string;
  displayName: string;
  requestedAt: number;
}

export interface RoomSettings {
  name: string;
  hasPassword: boolean;
  locked: boolean;
  requireApproval: boolean;
  chatEnabled: boolean;
  playbackControl: PlaybackControlPolicy;
  pauseOnBuffer: boolean;
  presenterPolicy: PresenterPolicy;
}

export interface RoomSnapshot {
  roomId: string;
  roomCode: string;
  hostId: string;
  settings: RoomSettings;
  activeShareMode: ActiveShareMode;
  activePresenterId: string | null;
  activePresenterName: string | null;
  screenShareHasAudio: boolean;
  transportMode: TransportMode;
  movie: MovieInfo | null;
  playback: PlaybackState;
  participants: Participant[];
  subtitles: SubtitleTrack[];
  activeSubtitleId: string | null;
  chatHistory: ChatMessage[];
  pendingJoinRequests: PendingJoinRequest[];
  presenterRequests: PresenterRequest[];
  createdAt: number;
  serverTimeMs: number;
}

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface TrackMetadataEntry {
  trackId: string;
  streamId: string;
  kind: MediaTrackKind;
  ownerId: string;
  mid?: string | null;
}

export interface WebRTCSignalPayload {
  roomId: string;
  targetParticipantId: string;
  fromParticipantId?: string;
  type: 'offer' | 'answer' | 'ice-candidate' | 'track-metadata' | 'ice-restart-request';
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  tracks?: TrackMetadataEntry[];
}

export interface CreateRoomRequest {
  roomName: string;
  displayName: string;
  avatarId: string;
  password?: string;
  playbackControl?: PlaybackControlPolicy;
  requireApproval?: boolean;
  pauseOnBuffer?: boolean;
  presenterPolicy?: PresenterPolicy;
}

export interface CreateRoomResponse {
  roomId: string;
  roomCode: string;
  hostToken: string;
  participantId: string;
  transportMode: TransportMode;
  invitePath: string;
}

export interface RoomPublicInfo {
  roomId: string;
  roomCode: string;
  name: string;
  hasPassword: boolean;
  locked: boolean;
  requireApproval: boolean;
  participantCount: number;
  activeShareMode: ActiveShareMode;
  movieTitle: string | null;
  transportMode: TransportMode;
}

export const SUPPORTED_REACTIONS = ['😂', '❤️', '🔥', '😭', '😮', '👏', '👍'] as const;

export const AVATAR_OPTIONS = [
  { id: 'violet', label: 'Nebula', gradient: 'from-violet-500 to-fuchsia-600' },
  { id: 'pink', label: 'Rose', gradient: 'from-pink-500 to-rose-600' },
  { id: 'cyan', label: 'Ocean', gradient: 'from-cyan-500 to-blue-600' },
  { id: 'amber', label: 'Gold', gradient: 'from-amber-500 to-orange-600' },
  { id: 'emerald', label: 'Jade', gradient: 'from-emerald-500 to-teal-600' },
  { id: 'indigo', label: 'Midnight', gradient: 'from-indigo-500 to-violet-700' },
  { id: 'crimson', label: 'Cinema', gradient: 'from-red-500 to-pink-600' },
  { id: 'slate', label: 'Noir', gradient: 'from-zinc-500 to-zinc-700' },
] as const;

export function getQualitySpec(preset: VideoQualityPreset): {
  maxHeight: number | null;
  maxBitrate: number;
  maxFramerate: number;
  label: string;
} {
  switch (preset) {
    case '360p':
      return { maxHeight: 360, maxBitrate: 800_000, maxFramerate: 30, label: '360p' };
    case '480p':
      return { maxHeight: 480, maxBitrate: 1_500_000, maxFramerate: 30, label: '480p' };
    case '720p':
      return { maxHeight: 720, maxBitrate: 3_000_000, maxFramerate: 30, label: '720p HD' };
    case '1080p':
      return { maxHeight: 1080, maxBitrate: 6_000_000, maxFramerate: 30, label: '1080p Full HD' };
    case 'original':
      return { maxHeight: null, maxBitrate: 10_000_000, maxFramerate: 60, label: 'Original' };
    case 'auto':
    default:
      return { maxHeight: 1080, maxBitrate: 4_500_000, maxFramerate: 30, label: 'Auto' };
  }
}
