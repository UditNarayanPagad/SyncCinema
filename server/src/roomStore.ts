import type {
  ActiveShareMode,
  ChatMessage,
  ConnectionQuality,
  CreateRoomRequest,
  MovieInfo,
  Participant,
  ParticipantStats,
  PendingJoinRequest,
  PlaybackState,
  PresenterRequest,
  RoomPublicInfo,
  RoomSettings,
  RoomSnapshot,
  SubtitleTrack,
  TransportMode,
  VideoQualityPreset,
} from '../../shared/types.js';
import { config } from './config.js';
import { cleanupRoomRelaySessions } from './mediaRelay.js';
import {
  generateRoomCode,
  generateSecureRoomId,
  generateToken,
  hashPassword,
  sanitizePlainLabel,
  sanitizeText,
  verifyPassword,
} from './security.js';
import { logRoomEvent } from './supabase.js';

export interface InternalParticipant extends Participant {
  socketId: string | null;
  authToken: string;
}

export interface InternalPendingJoin extends PendingJoinRequest {
  socketId: string;
}

export interface InternalRoom {
  roomId: string;
  roomCode: string;
  hostId: string;
  hostToken: string;
  passwordHash: string | null;
  settings: RoomSettings;
  activeShareMode: ActiveShareMode;
  activePresenterId: string | null;
  screenShareHasAudio: boolean;
  transportMode: TransportMode;
  movie: MovieInfo | null;
  playback: PlaybackState;
  participants: Map<string, InternalParticipant>;
  subtitles: SubtitleTrack[];
  activeSubtitleId: string | null;
  chatHistory: ChatMessage[];
  pendingJoinRequests: Map<string, InternalPendingJoin>;
  presenterRequests: Map<string, PresenterRequest>;
  approvedGuestTokens: Map<string, { displayName: string; avatarId: string; expiresAt: number }>;
  createdAt: number;
  lastActivityAt: number;
  cleanupTimer: NodeJS.Timeout | null;
  pausedByBuffering: boolean;
}

class RoomStore {
  private rooms = new Map<string, InternalRoom>();
  private codeIndex = new Map<string, string>();

  createRoom(req: CreateRoomRequest, transportMode: TransportMode): {
    room: InternalRoom;
    hostParticipantId: string;
  } {
    const roomId = generateSecureRoomId();
    let roomCode = generateRoomCode();
    while (this.codeIndex.has(roomCode)) {
      roomCode = generateRoomCode();
    }

    const hostId = generateToken(12);
    const hostToken = generateToken(24);
    const now = Date.now();

    const room: InternalRoom = {
      roomId,
      roomCode,
      hostId,
      hostToken,
      passwordHash: req.password && req.password.trim() ? hashPassword(req.password.trim()) : null,
      settings: {
        name: sanitizePlainLabel(req.roomName, 60, 'Cinema Room'),
        hasPassword: Boolean(req.password && req.password.trim()),
        locked: false,
        requireApproval: Boolean(req.requireApproval),
        chatEnabled: true,
        playbackControl: req.playbackControl ?? 'host-only',
        pauseOnBuffer: req.pauseOnBuffer ?? false,
        presenterPolicy: req.presenterPolicy ?? 'approved',
      },
      activeShareMode: 'none',
      activePresenterId: null,
      screenShareHasAudio: false,
      transportMode,
      movie: null,
      playback: {
        movieId: null,
        playing: false,
        currentTime: 0,
        playbackRate: 1,
        updatedAtServerMs: now,
        sequence: 1,
        countdownEndServerMs: null,
        bufferingParticipantIds: [],
        qualityPreset: 'auto',
      },
      participants: new Map(),
      subtitles: [],
      activeSubtitleId: null,
      chatHistory: [],
      pendingJoinRequests: new Map(),
      presenterRequests: new Map(),
      approvedGuestTokens: new Map(),
      createdAt: now,
      lastActivityAt: now,
      cleanupTimer: null,
      pausedByBuffering: false,
    };

    this.rooms.set(roomId, room);
    this.codeIndex.set(roomCode.toUpperCase(), roomId);
    this.scheduleCleanupIfEmpty(room);

    void logRoomEvent({
      roomId,
      roomCode,
      eventType: 'created',
      roomName: room.settings.name,
      participantCount: 0,
    });

    return { room, hostParticipantId: hostId };
  }

  getById(roomId: string): InternalRoom | undefined {
    return this.rooms.get(roomId);
  }

  getByIdOrCode(idOrCode: string): InternalRoom | undefined {
    const trimmed = idOrCode.trim();
    const direct = this.rooms.get(trimmed);
    if (direct) return direct;
    const normalized = trimmed.toUpperCase();
    const mappedId = this.codeIndex.get(normalized);
    if (mappedId) return this.rooms.get(mappedId);
    // Also allow entering code without dashes (e.g. SCXXXXYYYY)
    const stripped = normalized.replace(/[^A-Z0-9]/g, '');
    for (const [code, id] of this.codeIndex.entries()) {
      if (code.replace(/[^A-Z0-9]/g, '') === stripped) {
        return this.rooms.get(id);
      }
    }
    return undefined;
  }

  verifyRoomPassword(room: InternalRoom, password?: string): boolean {
    if (!room.passwordHash) return true;
    if (!password) return false;
    return verifyPassword(password.trim(), room.passwordHash);
  }

  isHostAuthorized(room: InternalRoom, participantId: string, hostToken?: string): boolean {
    if (hostToken && hostToken === room.hostToken) return true;
    const p = room.participants.get(participantId);
    return Boolean(p && p.role === 'host');
  }

  getPublicInfo(room: InternalRoom): RoomPublicInfo {
    return {
      roomId: room.roomId,
      roomCode: room.roomCode,
      name: room.settings.name,
      hasPassword: room.settings.hasPassword,
      locked: room.settings.locked,
      requireApproval: room.settings.requireApproval,
      participantCount: room.participants.size,
      activeShareMode: room.activeShareMode,
      movieTitle: room.movie?.title ?? null,
      transportMode: room.transportMode,
    };
  }

  /**
   * Computes the authoritative movie timestamp at the current server instant.
   */
  getProjectedPlaybackTime(room: InternalRoom, nowMs = Date.now()): number {
    const pb = room.playback;
    if (!pb.playing) return pb.currentTime;
    if (pb.countdownEndServerMs && nowMs < pb.countdownEndServerMs) {
      return pb.currentTime;
    }
    const effectiveStart =
      pb.countdownEndServerMs && pb.countdownEndServerMs > pb.updatedAtServerMs
        ? pb.countdownEndServerMs
        : pb.updatedAtServerMs;
    const elapsedSec = Math.max(0, (nowMs - effectiveStart) / 1000) * pb.playbackRate;
    const raw = pb.currentTime + elapsedSec;
    if (room.movie && room.movie.duration > 0) {
      return Math.min(raw, room.movie.duration);
    }
    return raw;
  }

  getSnapshot(room: InternalRoom, forHost = false): RoomSnapshot {
    const now = Date.now();
    const presenter = room.activePresenterId
      ? room.participants.get(room.activePresenterId)
      : undefined;

    const participants: Participant[] = [...room.participants.values()].map(
      ({ socketId: _s, authToken: _t, ...pub }) => pub
    );

    const projectedPlayback: PlaybackState = {
      ...room.playback,
      currentTime: this.getProjectedPlaybackTime(room, now),
      updatedAtServerMs: now,
    };

    return {
      roomId: room.roomId,
      roomCode: room.roomCode,
      hostId: room.hostId,
      settings: { ...room.settings },
      activeShareMode: room.activeShareMode,
      activePresenterId: room.activePresenterId,
      activePresenterName: presenter?.displayName ?? null,
      screenShareHasAudio: room.screenShareHasAudio,
      transportMode: room.transportMode,
      movie: room.movie ? { ...room.movie } : null,
      playback: projectedPlayback,
      participants,
      subtitles: room.subtitles.map((s) => ({ ...s })),
      activeSubtitleId: room.activeSubtitleId,
      chatHistory: room.chatHistory.slice(-config.limits.maxChatHistory),
      pendingJoinRequests: forHost
        ? [...room.pendingJoinRequests.values()].map(({ socketId: _sid, ...req }) => req)
        : [],
      presenterRequests: forHost ? [...room.presenterRequests.values()] : [],
      createdAt: room.createdAt,
      serverTimeMs: now,
    };
  }

  addParticipant(
    room: InternalRoom,
    params: {
      participantId?: string;
      socketId: string;
      displayName: string;
      avatarId: string;
      role: 'host' | 'guest';
      micEnabled?: boolean;
      camEnabled?: boolean;
    }
  ): InternalParticipant {
    if (room.cleanupTimer) {
      clearTimeout(room.cleanupTimer);
      room.cleanupTimer = null;
    }

    const id = params.participantId ?? generateToken(12);
    const existing = room.participants.get(id);
    const safeName = sanitizePlainLabel(params.displayName, 36, 'Guest');
    const safeAvatar = sanitizePlainLabel(params.avatarId, 24, 'violet');

    const participant: InternalParticipant = {
      id,
      socketId: params.socketId,
      authToken: existing?.authToken ?? generateToken(20),
      displayName: safeName,
      avatarId: safeAvatar,
      role: params.role,
      micEnabled: Boolean(params.micEnabled),
      camEnabled: Boolean(params.camEnabled),
      micMutedByHost: existing?.micMutedByHost ?? false,
      handRaised: false,
      isSpeaking: false,
      isBuffering: false,
      canPresent: params.role === 'host' || room.settings.presenterPolicy === 'everyone',
      connectionQuality: 'good',
      stats: {
        rttMs: 0,
        packetLossPct: 0,
        bitrateKbps: 0,
      },
      joinedAt: existing?.joinedAt ?? Date.now(),
    };

    room.participants.set(id, participant);
    room.lastActivityAt = Date.now();
    return participant;
  }

  removeParticipant(room: InternalRoom, participantId: string): {
    removed: InternalParticipant | undefined;
    newHostId: string | null;
    presenterStopped: boolean;
  } {
    const removed = room.participants.get(participantId);
    if (!removed) {
      return { removed: undefined, newHostId: null, presenterStopped: false };
    }

    room.participants.delete(participantId);
    room.presenterRequests.delete(participantId);
    room.playback.bufferingParticipantIds = room.playback.bufferingParticipantIds.filter(
      (id) => id !== participantId
    );

    let presenterStopped = false;
    if (room.activePresenterId === participantId) {
      presenterStopped = true;
      if (room.activeShareMode === 'screen-share') {
        room.activeShareMode = room.movie ? 'local-movie' : 'none';
        room.screenShareHasAudio = false;
      } else if (room.activeShareMode === 'local-movie' || room.activeShareMode === 'ffmpeg-relay') {
        room.activeShareMode = 'none';
        room.playback.playing = false;
        room.playback.updatedAtServerMs = Date.now();
        room.playback.sequence += 1;
      }
      room.activePresenterId = null;
    }

    // Reassign host only if another participant remains and host left permanently
    const newHostId: string | null = null;
    room.lastActivityAt = Date.now();
    this.scheduleCleanupIfEmpty(room);

    return { removed, newHostId, presenterStopped };
  }

  updateParticipantMedia(
    room: InternalRoom,
    participantId: string,
    patch: Partial<{
      micEnabled: boolean;
      camEnabled: boolean;
      isSpeaking: boolean;
      handRaised: boolean;
      isBuffering: boolean;
      connectionQuality: ConnectionQuality;
      stats: ParticipantStats;
    }>
  ): { participant: InternalParticipant | undefined; bufferingChanged: boolean } {
    const p = room.participants.get(participantId);
    if (!p) return { participant: undefined, bufferingChanged: false };

    if (typeof patch.micEnabled === 'boolean') {
      p.micEnabled = p.micMutedByHost ? false : patch.micEnabled;
    }
    if (typeof patch.camEnabled === 'boolean') p.camEnabled = patch.camEnabled;
    if (typeof patch.isSpeaking === 'boolean') p.isSpeaking = patch.isSpeaking;
    if (typeof patch.handRaised === 'boolean') p.handRaised = patch.handRaised;
    if (patch.connectionQuality) p.connectionQuality = patch.connectionQuality;
    if (patch.stats) p.stats = { ...p.stats, ...patch.stats };

    let bufferingChanged = false;
    if (typeof patch.isBuffering === 'boolean' && patch.isBuffering !== p.isBuffering) {
      p.isBuffering = patch.isBuffering;
      bufferingChanged = true;
      const set = new Set(room.playback.bufferingParticipantIds);
      if (patch.isBuffering) set.add(participantId);
      else set.delete(participantId);
      room.playback.bufferingParticipantIds = [...set];

      if (room.settings.pauseOnBuffer) {
        const now = Date.now();
        if (room.playback.bufferingParticipantIds.length > 0 && room.playback.playing) {
          room.playback.currentTime = this.getProjectedPlaybackTime(room, now);
          room.playback.playing = false;
          room.playback.updatedAtServerMs = now;
          room.playback.sequence += 1;
          room.pausedByBuffering = true;
        } else if (room.playback.bufferingParticipantIds.length === 0 && room.pausedByBuffering) {
          room.playback.playing = true;
          room.playback.updatedAtServerMs = now;
          room.playback.sequence += 1;
          room.pausedByBuffering = false;
        }
      }
    }

    room.lastActivityAt = Date.now();
    return { participant: p, bufferingChanged };
  }

  addSystemMessage(room: InternalRoom, text: string): ChatMessage {
    const msg: ChatMessage = {
      id: generateToken(10),
      senderId: 'system',
      senderName: 'SyncCinema',
      senderAvatarId: 'violet',
      text: sanitizeText(text, 240),
      timestamp: Date.now(),
      type: 'system',
      reactions: {},
    };
    room.chatHistory.push(msg);
    if (room.chatHistory.length > config.limits.maxChatHistory) {
      room.chatHistory.splice(0, room.chatHistory.length - config.limits.maxChatHistory);
    }
    return msg;
  }

  addUserMessage(room: InternalRoom, sender: InternalParticipant, text: string): ChatMessage | null {
    const clean = sanitizeText(text, 1000);
    if (!clean) return null;
    const msg: ChatMessage = {
      id: generateToken(10),
      senderId: sender.id,
      senderName: sender.displayName,
      senderAvatarId: sender.avatarId,
      text: clean,
      timestamp: Date.now(),
      type: 'user',
      reactions: {},
    };
    room.chatHistory.push(msg);
    if (room.chatHistory.length > config.limits.maxChatHistory) {
      room.chatHistory.splice(0, room.chatHistory.length - config.limits.maxChatHistory);
    }
    room.lastActivityAt = Date.now();
    return msg;
  }

  toggleChatReaction(room: InternalRoom, messageId: string, emoji: string, participantId: string): ChatMessage | null {
    const msg = room.chatHistory.find((m) => m.id === messageId);
    if (!msg) return null;
    const cleanEmoji = emoji.trim().slice(0, 8);
    if (!cleanEmoji) return null;
    const current = new Set(msg.reactions[cleanEmoji] ?? []);
    if (current.has(participantId)) current.delete(participantId);
    else current.add(participantId);
    if (current.size === 0) delete msg.reactions[cleanEmoji];
    else msg.reactions[cleanEmoji] = [...current];
    return msg;
  }

  applyPlaybackUpdate(
    room: InternalRoom,
    action: {
      type: 'play' | 'pause' | 'seek' | 'rate' | 'countdown' | 'quality';
      currentTime?: number;
      playbackRate?: number;
      countdownSeconds?: number;
      qualityPreset?: VideoQualityPreset;
    }
  ): PlaybackState {
    const now = Date.now();
    const projected = this.getProjectedPlaybackTime(room, now);
    const targetTime =
      typeof action.currentTime === 'number' && Number.isFinite(action.currentTime)
        ? Math.max(0, action.currentTime)
        : projected;

    switch (action.type) {
      case 'play':
        room.playback.currentTime = targetTime;
        room.playback.playing = true;
        room.playback.countdownEndServerMs = null;
        room.pausedByBuffering = false;
        break;
      case 'pause':
        room.playback.currentTime = targetTime;
        room.playback.playing = false;
        room.playback.countdownEndServerMs = null;
        room.pausedByBuffering = false;
        break;
      case 'seek':
        room.playback.currentTime = targetTime;
        room.playback.countdownEndServerMs = null;
        break;
      case 'rate':
        room.playback.currentTime = targetTime;
        if (typeof action.playbackRate === 'number' && action.playbackRate >= 0.25 && action.playbackRate <= 2) {
          room.playback.playbackRate = action.playbackRate;
        }
        break;
      case 'countdown': {
        const secs = Math.min(10, Math.max(1, action.countdownSeconds ?? 3));
        room.playback.currentTime = targetTime;
        room.playback.playing = true;
        room.playback.countdownEndServerMs = now + secs * 1000;
        room.pausedByBuffering = false;
        break;
      }
      case 'quality':
        if (action.qualityPreset) {
          room.playback.qualityPreset = action.qualityPreset;
        }
        break;
    }

    room.playback.updatedAtServerMs = now;
    room.playback.sequence += 1;
    room.lastActivityAt = now;
    return { ...room.playback };
  }

  deleteRoom(roomId: string): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    if (room.cleanupTimer) {
      clearTimeout(room.cleanupTimer);
      room.cleanupTimer = null;
    }
    cleanupRoomRelaySessions(roomId);
    this.codeIndex.delete(room.roomCode.toUpperCase());
    this.rooms.delete(roomId);
    void logRoomEvent({
      roomId: room.roomId,
      roomCode: room.roomCode,
      eventType: 'ended',
      roomName: room.settings.name,
      participantCount: room.participants.size,
    });
  }

  getRoomCount(): number {
    return this.rooms.size;
  }

  private scheduleCleanupIfEmpty(room: InternalRoom): void {
    if (room.participants.size > 0) return;
    if (room.cleanupTimer) clearTimeout(room.cleanupTimer);
    room.cleanupTimer = setTimeout(() => {
      const current = this.rooms.get(room.roomId);
      if (current && current.participants.size === 0) {
        this.deleteRoom(room.roomId);
      }
    }, config.limits.emptyRoomGraceMs);
  }
}

export const roomStore = new RoomStore();
