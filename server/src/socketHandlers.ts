import type { Server, Socket } from 'socket.io';
import {
  SUPPORTED_REACTIONS,
  type ConnectionQuality,
  type FloatingReaction,
  type MovieInfo,
  type ParticipantStats,
  type PlaybackControlPolicy,
  type PresenterPolicy,
  type VideoQualityPreset,
  type WebRTCSignalPayload,
} from '../../shared/types.js';
import { config } from './config.js';
import { cleanupRelaySession } from './mediaRelay.js';
import { roomStore, type InternalRoom } from './roomStore.js';
import { generateToken, sanitizePlainLabel, SocketRateLimiter } from './security.js';

interface SocketSession {
  roomId: string;
  participantId: string;
  role: 'host' | 'guest';
}

const socketSessions = new Map<string, SocketSession>();
const rateLimiter = new SocketRateLimiter();

function broadcastRoomState(io: Server, room: InternalRoom): void {
  for (const participant of room.participants.values()) {
    if (!participant.socketId) continue;
    io.to(participant.socketId).emit(
      'room:state',
      roomStore.getSnapshot(room, participant.role === 'host')
    );
  }
}

function getHostSockets(room: InternalRoom): string[] {
  const ids: string[] = [];
  for (const p of room.participants.values()) {
    if (p.role === 'host' && p.socketId) ids.push(p.socketId);
  }
  return ids;
}

export function registerSocketHandlers(io: Server): void {
  io.on('connection', (socket: Socket) => {
    // High-precision clock offset probe for sub-300ms playback synchronization
    socket.on(
      'clock:ping',
      (
        payload: { clientSentMs: number },
        cb?: (res: { clientSentMs: number; serverTimeMs: number }) => void
      ) => {
        if (typeof cb === 'function') {
          cb({
            clientSentMs: Number(payload?.clientSentMs ?? Date.now()),
            serverTimeMs: Date.now(),
          });
        }
      }
    );

    socket.on(
      'room:join',
      (
        payload: {
          roomIdOrCode: string;
          displayName: string;
          avatarId: string;
          password?: string;
          hostToken?: string;
          participantId?: string;
          approvalToken?: string;
          micEnabled?: boolean;
          camEnabled?: boolean;
        },
        cb?: (res: Record<string, unknown>) => void
      ) => {
        const reply = (data: Record<string, unknown>) => {
          if (typeof cb === 'function') cb(data);
        };

        if (!rateLimiter.allow(`${socket.id}:join`, 10, 30_000)) {
          reply({ ok: false, code: 'RATE_LIMITED', error: 'Too many join attempts. Please wait.' });
          return;
        }

        const room = roomStore.getByIdOrCode(payload?.roomIdOrCode ?? '');
        if (!room) {
          reply({
            ok: false,
            code: 'INVALID_ROOM',
            error: 'Invalid room code or room has ended.',
          });
          return;
        }

        const isHost = Boolean(payload?.hostToken && payload.hostToken === room.hostToken);
        const approvedEntry = payload?.approvalToken
          ? room.approvedGuestTokens.get(payload.approvalToken)
          : undefined;
        const isApproved = Boolean(approvedEntry && approvedEntry.expiresAt > Date.now());

        if (!isHost && !isApproved) {
          if (room.settings.locked) {
            reply({
              ok: false,
              code: 'ROOM_LOCKED',
              error: 'This room is currently locked by the host.',
            });
            return;
          }

          if (!roomStore.verifyRoomPassword(room, payload?.password)) {
            reply({
              ok: false,
              code: 'INVALID_PASSWORD',
              error: 'Incorrect room password. Please try again.',
            });
            return;
          }

          if (room.participants.size >= config.limits.maxParticipantsPerRoom) {
            reply({
              ok: false,
              code: 'ROOM_FULL',
              error: `This room has reached its limit of ${config.limits.maxParticipantsPerRoom} participants.`,
            });
            return;
          }

          if (room.settings.requireApproval) {
            const requestId = generateToken(12);
            const cleanName = sanitizePlainLabel(payload?.displayName, 36, 'Guest');
            const cleanAvatar = sanitizePlainLabel(payload?.avatarId, 24, 'violet');
            const req = {
              requestId,
              displayName: cleanName,
              avatarId: cleanAvatar,
              requestedAt: Date.now(),
              socketId: socket.id,
            };
            room.pendingJoinRequests.set(requestId, req);

            for (const hostSid of getHostSockets(room)) {
              io.to(hostSid).emit('room:join-request', {
                requestId,
                displayName: cleanName,
                avatarId: cleanAvatar,
                requestedAt: req.requestedAt,
              });
            }
            broadcastRoomState(io, room);
            reply({ ok: true, status: 'waiting-approval', requestId, roomId: room.roomId });
            return;
          }
        }

        if (payload?.approvalToken) {
          room.approvedGuestTokens.delete(payload.approvalToken);
        }

        // Leave any prior room on this socket cleanly
        leaveCurrentRoom(io, socket, false);

        const targetParticipantId = isHost
          ? room.hostId
          : payload?.participantId && room.participants.has(payload.participantId)
            ? payload.participantId
            : undefined;

        const participant = roomStore.addParticipant(room, {
          participantId: targetParticipantId,
          socketId: socket.id,
          displayName: payload?.displayName || 'Guest',
          avatarId: payload?.avatarId || 'violet',
          role: isHost ? 'host' : 'guest',
          micEnabled: Boolean(payload?.micEnabled),
          camEnabled: Boolean(payload?.camEnabled),
        });

        socket.join(room.roomId);
        socketSessions.set(socket.id, {
          roomId: room.roomId,
          participantId: participant.id,
          role: participant.role,
        });

        const joinSysMsg = roomStore.addSystemMessage(
          room,
          `${participant.displayName} joined the watch party`
        );
        io.to(room.roomId).emit('chat:message', joinSysMsg);

        // Notify peers so Mesh WebRTC connections can negotiate cleanly
        socket.to(room.roomId).emit('participant:joined', {
          participantId: participant.id,
          displayName: participant.displayName,
        });

        broadcastRoomState(io, room);

        reply({
          ok: true,
          status: 'joined',
          participantId: participant.id,
          participantAuthToken: participant.authToken,
          role: participant.role,
          snapshot: roomStore.getSnapshot(room, participant.role === 'host'),
        });
      }
    );

    socket.on(
      'room:approve-join',
      (payload: { requestId: string; approve: boolean }) => {
        const session = socketSessions.get(socket.id);
        if (!session || session.role !== 'host') return;
        const room = roomStore.getById(session.roomId);
        if (!room) return;

        const pending = room.pendingJoinRequests.get(payload?.requestId);
        if (!pending) return;
        room.pendingJoinRequests.delete(payload.requestId);

        if (payload.approve) {
          const approvalToken = generateToken(18);
          room.approvedGuestTokens.set(approvalToken, {
            displayName: pending.displayName,
            avatarId: pending.avatarId,
            expiresAt: Date.now() + 2 * 60 * 1000,
          });
          io.to(pending.socketId).emit('room:join-decision', {
            approved: true,
            roomId: room.roomId,
            approvalToken,
          });
        } else {
          io.to(pending.socketId).emit('room:join-decision', {
            approved: false,
            reason: 'The host declined your join request.',
          });
        }

        broadcastRoomState(io, room);
      }
    );

    socket.on('room:leave', () => {
      leaveCurrentRoom(io, socket, true);
    });

    socket.on('room:end', () => {
      const session = socketSessions.get(socket.id);
      if (!session || session.role !== 'host') return;
      const room = roomStore.getById(session.roomId);
      if (!room) return;

      io.to(room.roomId).emit('room:ended', {
        reason: 'The host ended the watch party for everyone.',
      });

      for (const p of room.participants.values()) {
        if (p.socketId) {
          socketSessions.delete(p.socketId);
          io.sockets.sockets.get(p.socketId)?.leave(room.roomId);
        }
      }
      roomStore.deleteRoom(room.roomId);
    });

    socket.on('room:kick', (payload: { targetParticipantId: string }) => {
      const session = socketSessions.get(socket.id);
      if (!session || session.role !== 'host') return;
      const room = roomStore.getById(session.roomId);
      if (!room) return;

      const target = room.participants.get(payload?.targetParticipantId);
      if (!target || target.role === 'host') return;

      if (target.socketId) {
        io.to(target.socketId).emit('room:kicked', {
          reason: 'You were removed from the room by the host.',
        });
        socketSessions.delete(target.socketId);
        io.sockets.sockets.get(target.socketId)?.leave(room.roomId);
      }

      roomStore.removeParticipant(room, target.id);
      const sysMsg = roomStore.addSystemMessage(room, `${target.displayName} was removed by the host`);
      io.to(room.roomId).emit('chat:message', sysMsg);
      io.to(room.roomId).emit('participant:left', { participantId: target.id });
      broadcastRoomState(io, room);
    });

    socket.on(
      'host:mute-participant',
      (payload: { targetParticipantId: string; muted: boolean }) => {
        const session = socketSessions.get(socket.id);
        if (!session || session.role !== 'host') return;
        const room = roomStore.getById(session.roomId);
        if (!room) return;

        const target = room.participants.get(payload?.targetParticipantId);
        if (!target || target.role === 'host') return;

        target.micMutedByHost = Boolean(payload.muted);
        if (target.micMutedByHost) {
          target.micEnabled = false;
        }
        if (target.socketId) {
          io.to(target.socketId).emit('participant:host-muted', {
            muted: target.micMutedByHost,
          });
        }
        broadcastRoomState(io, room);
      }
    );

    socket.on(
      'room:update-settings',
      (
        patch: Partial<{
          locked: boolean;
          requireApproval: boolean;
          chatEnabled: boolean;
          playbackControl: PlaybackControlPolicy;
          pauseOnBuffer: boolean;
          presenterPolicy: PresenterPolicy;
        }>
      ) => {
        const session = socketSessions.get(socket.id);
        if (!session || session.role !== 'host') return;
        const room = roomStore.getById(session.roomId);
        if (!room) return;

        if (typeof patch.locked === 'boolean') room.settings.locked = patch.locked;
        if (typeof patch.requireApproval === 'boolean') {
          room.settings.requireApproval = patch.requireApproval;
        }
        if (typeof patch.chatEnabled === 'boolean') room.settings.chatEnabled = patch.chatEnabled;
        if (patch.playbackControl === 'host-only' || patch.playbackControl === 'everyone') {
          room.settings.playbackControl = patch.playbackControl;
        }
        if (typeof patch.pauseOnBuffer === 'boolean') {
          room.settings.pauseOnBuffer = patch.pauseOnBuffer;
        }
        if (
          patch.presenterPolicy === 'host-only' ||
          patch.presenterPolicy === 'approved' ||
          patch.presenterPolicy === 'everyone'
        ) {
          room.settings.presenterPolicy = patch.presenterPolicy;
          for (const p of room.participants.values()) {
            if (p.role === 'host') p.canPresent = true;
            else if (patch.presenterPolicy === 'everyone') p.canPresent = true;
            else if (patch.presenterPolicy === 'host-only') p.canPresent = false;
          }
        }

        broadcastRoomState(io, room);
      }
    );

    socket.on(
      'participant:media-state',
      (
        patch: Partial<{
          micEnabled: boolean;
          camEnabled: boolean;
          isSpeaking: boolean;
          handRaised: boolean;
          isBuffering: boolean;
          connectionQuality: ConnectionQuality;
          stats: ParticipantStats;
        }>
      ) => {
        const session = socketSessions.get(socket.id);
        if (!session) return;
        const room = roomStore.getById(session.roomId);
        if (!room) return;

        const { participant, bufferingChanged } = roomStore.updateParticipantMedia(
          room,
          session.participantId,
          patch
        );
        if (!participant) return;

        if (bufferingChanged) {
          io.to(room.roomId).emit('playback:state', {
            playback: roomStore.getSnapshot(room).playback,
            serverTimeMs: Date.now(),
            triggeredBy: session.participantId,
            reason: 'buffering-update',
          });
        }

        broadcastRoomState(io, room);
      }
    );

    socket.on(
      'movie:set',
      (
        payload: { movie: MovieInfo },
        cb?: (res: { ok: boolean; error?: string }) => void
      ) => {
        const session = socketSessions.get(socket.id);
        if (!session) {
          cb?.({ ok: false, error: 'Not in a room.' });
          return;
        }
        const room = roomStore.getById(session.roomId);
        if (!room) {
          cb?.({ ok: false, error: 'Room not found.' });
          return;
        }

        const participant = room.participants.get(session.participantId);
        if (!participant) return;

        const allowed = participant.role === 'host' || participant.canPresent;
        if (!allowed) {
          cb?.({ ok: false, error: 'Only the host or approved presenters can load movies.' });
          return;
        }

        // Clean up any previous temporary FFmpeg relay file if switching movies
        if (
          room.movie?.relaySessionId &&
          room.movie.relaySessionId !== payload.movie.relaySessionId
        ) {
          cleanupRelaySession(room.movie.relaySessionId);
        }

        const safeMovie: MovieInfo = {
          id: sanitizePlainLabel(payload.movie.id, 64, generateToken(8)),
          title: sanitizePlainLabel(payload.movie.title, 140, 'Untitled Movie'),
          duration: Math.max(0, Number(payload.movie.duration) || 0),
          width: Math.max(0, Number(payload.movie.width) || 0),
          height: Math.max(0, Number(payload.movie.height) || 0),
          fileSizeBytes: Math.max(0, Number(payload.movie.fileSizeBytes) || 0),
          format: sanitizePlainLabel(payload.movie.format, 32, 'video/mp4'),
          hasAudioTrack: Boolean(payload.movie.hasAudioTrack),
          audioChannels: Math.max(0, Number(payload.movie.audioChannels) || 0),
          videoCodec: payload.movie.videoCodec
            ? sanitizePlainLabel(payload.movie.videoCodec, 48, '')
            : undefined,
          audioCodec: payload.movie.audioCodec
            ? sanitizePlainLabel(payload.movie.audioCodec, 48, '')
            : undefined,
          sourceMode:
            payload.movie.sourceMode === 'ffmpeg-relay' ? 'ffmpeg-relay' : 'webrtc-capture',
          relaySessionId: payload.movie.relaySessionId,
          relayUrl: payload.movie.relayUrl,
        };

        const now = Date.now();
        room.movie = safeMovie;
        room.activeShareMode =
          safeMovie.sourceMode === 'ffmpeg-relay' ? 'ffmpeg-relay' : 'local-movie';
        room.activePresenterId = participant.id;
        room.screenShareHasAudio = false;
        room.playback = {
          movieId: safeMovie.id,
          playing: false,
          currentTime: 0,
          playbackRate: 1,
          updatedAtServerMs: now,
          sequence: room.playback.sequence + 1,
          countdownEndServerMs: null,
          bufferingParticipantIds: [],
          qualityPreset: room.playback.qualityPreset,
        };

        const sysMsg = roomStore.addSystemMessage(
          room,
          `${participant.displayName} loaded "${safeMovie.title}"`
        );
        io.to(room.roomId).emit('chat:message', sysMsg);
        io.to(room.roomId).emit('playback:state', {
          playback: room.playback,
          serverTimeMs: now,
          triggeredBy: participant.id,
          reason: 'movie-loaded',
        });
        broadcastRoomState(io, room);
        cb?.({ ok: true });
      }
    );

    socket.on('movie:clear', () => {
      const session = socketSessions.get(socket.id);
      if (!session) return;
      const room = roomStore.getById(session.roomId);
      if (!room) return;

      const participant = room.participants.get(session.participantId);
      if (!participant) return;
      if (participant.role !== 'host' && room.activePresenterId !== participant.id) return;

      if (room.movie?.relaySessionId) {
        cleanupRelaySession(room.movie.relaySessionId);
      }

      room.movie = null;
      if (room.activeShareMode === 'local-movie' || room.activeShareMode === 'ffmpeg-relay') {
        room.activeShareMode = 'none';
        room.activePresenterId = null;
      }
      room.playback = {
        ...room.playback,
        movieId: null,
        playing: false,
        currentTime: 0,
        countdownEndServerMs: null,
        updatedAtServerMs: Date.now(),
        sequence: room.playback.sequence + 1,
      };
      broadcastRoomState(io, room);
    });

    socket.on(
      'playback:command',
      (
        payload: {
          type: 'play' | 'pause' | 'seek' | 'rate' | 'countdown' | 'quality' | 'resync-request';
          currentTime?: number;
          playbackRate?: number;
          countdownSeconds?: number;
          qualityPreset?: VideoQualityPreset;
        },
        cb?: (res: { ok: boolean; error?: string }) => void
      ) => {
        const session = socketSessions.get(socket.id);
        if (!session) return;
        const room = roomStore.getById(session.roomId);
        if (!room) return;

        if (!rateLimiter.allow(`${socket.id}:playback`, 30, 10_000)) {
          cb?.({ ok: false, error: 'Too many playback commands.' });
          return;
        }

        if (payload.type === 'resync-request') {
          socket.emit('playback:state', {
            playback: roomStore.getSnapshot(room).playback,
            serverTimeMs: Date.now(),
            triggeredBy: session.participantId,
            reason: 'manual-resync',
          });
          cb?.({ ok: true });
          return;
        }

        const isHost = session.role === 'host';
        const isPresenter = room.activePresenterId === session.participantId;
        const canControl = isHost || isPresenter || room.settings.playbackControl === 'everyone';

        if (!canControl) {
          cb?.({
            ok: false,
            error: 'Playback controls are restricted to the host.',
          });
          return;
        }

        const updated = roomStore.applyPlaybackUpdate(room, {
          type: payload.type,
          currentTime: payload.currentTime,
          playbackRate: payload.playbackRate,
          countdownSeconds: payload.countdownSeconds,
          qualityPreset: payload.qualityPreset,
        });
        io.to(room.roomId).emit('playback:state', {
          playback: updated,
          serverTimeMs: Date.now(),
          triggeredBy: session.participantId,
          reason: payload.type,
        });
        broadcastRoomState(io, room);
        cb?.({ ok: true });
      }
    );

    socket.on(
      'playback:heartbeat',
      (payload: { currentTime: number; playing: boolean; playbackRate: number }) => {
        const session = socketSessions.get(socket.id);
        if (!session) return;
        const room = roomStore.getById(session.roomId);
        if (!room) return;

        // Only authoritative presenter / host updates the reference timeline
        if (session.role !== 'host' && room.activePresenterId !== session.participantId) return;
        if (!room.movie) return;

        const now = Date.now();
        if (typeof payload.currentTime === 'number' && Number.isFinite(payload.currentTime)) {
          room.playback.currentTime = Math.max(0, payload.currentTime);
        }
        room.playback.playing = Boolean(payload.playing);
        if (typeof payload.playbackRate === 'number' && payload.playbackRate >= 0.25 && payload.playbackRate <= 2) {
          room.playback.playbackRate = payload.playbackRate;
        }
        room.playback.updatedAtServerMs = now;

        socket.to(room.roomId).emit('playback:sync-tick', {
          currentTime: room.playback.currentTime,
          playing: room.playback.playing,
          playbackRate: room.playback.playbackRate,
          serverTimeMs: now,
          sequence: room.playback.sequence,
        });
      }
    );

    socket.on(
      'screen:start',
      (
        payload: { hasAudio: boolean },
        cb?: (res: { ok: boolean; error?: string }) => void
      ) => {
        const session = socketSessions.get(socket.id);
        if (!session) return;
        const room = roomStore.getById(session.roomId);
        if (!room) return;

        const participant = room.participants.get(session.participantId);
        if (!participant) return;

        const allowed =
          participant.role === 'host' ||
          room.settings.presenterPolicy === 'everyone' ||
          participant.canPresent;
        if (!allowed) {
          cb?.({ ok: false, error: 'Host permission is required to present your screen.' });
          return;
        }

        room.activeShareMode = 'screen-share';
        room.activePresenterId = participant.id;
        room.screenShareHasAudio = Boolean(payload?.hasAudio);

        const sysMsg = roomStore.addSystemMessage(
          room,
          `${participant.displayName} started screen sharing${payload?.hasAudio ? ' with audio' : ''}`
        );
        io.to(room.roomId).emit('chat:message', sysMsg);
        broadcastRoomState(io, room);
        cb?.({ ok: true });
      }
    );

    socket.on('screen:stop', () => {
      const session = socketSessions.get(socket.id);
      if (!session) return;
      const room = roomStore.getById(session.roomId);
      if (!room) return;

      const participant = room.participants.get(session.participantId);
      if (!participant) return;
      if (participant.role !== 'host' && room.activePresenterId !== participant.id) return;

      if (room.activeShareMode === 'screen-share') {
        room.activeShareMode = room.movie
          ? room.movie.sourceMode === 'ffmpeg-relay'
            ? 'ffmpeg-relay'
            : 'local-movie'
          : 'none';
        room.activePresenterId = room.movie ? room.hostId : null;
        room.screenShareHasAudio = false;

        const sysMsg = roomStore.addSystemMessage(
          room,
          `${participant.displayName} stopped screen sharing`
        );
        io.to(room.roomId).emit('chat:message', sysMsg);
        broadcastRoomState(io, room);
      }
    });

    socket.on('presenter:request', () => {
      const session = socketSessions.get(socket.id);
      if (!session) return;
      const room = roomStore.getById(session.roomId);
      if (!room) return;
      const participant = room.participants.get(session.participantId);
      if (!participant || participant.canPresent) return;

      const req = {
        participantId: participant.id,
        displayName: participant.displayName,
        requestedAt: Date.now(),
      };
      room.presenterRequests.set(participant.id, req);
      for (const hostSid of getHostSockets(room)) {
        io.to(hostSid).emit('presenter:request-received', req);
      }
      broadcastRoomState(io, room);
    });

    socket.on(
      'presenter:respond',
      (payload: { participantId: string; approve: boolean }) => {
        const session = socketSessions.get(socket.id);
        if (!session || session.role !== 'host') return;
        const room = roomStore.getById(session.roomId);
        if (!room) return;

        room.presenterRequests.delete(payload?.participantId);
        const target = room.participants.get(payload?.participantId);
        if (target) {
          target.canPresent = Boolean(payload.approve);
          if (target.socketId) {
            io.to(target.socketId).emit('presenter:decision', {
              approved: Boolean(payload.approve),
            });
          }
        }
        broadcastRoomState(io, room);
      }
    );

    socket.on(
      'chat:send',
      (payload: { text: string }, cb?: (res: { ok: boolean; error?: string }) => void) => {
        const session = socketSessions.get(socket.id);
        if (!session) return;
        const room = roomStore.getById(session.roomId);
        if (!room) return;

        if (!rateLimiter.allow(`${socket.id}:chat`, 15, 10_000)) {
          cb?.({ ok: false, error: 'You are sending messages too fast.' });
          return;
        }

        const participant = room.participants.get(session.participantId);
        if (!participant) return;

        if (!room.settings.chatEnabled && participant.role !== 'host') {
          cb?.({ ok: false, error: 'Chat has been disabled by the host.' });
          return;
        }

        const msg = roomStore.addUserMessage(room, participant, payload?.text ?? '');
        if (!msg) {
          cb?.({ ok: false, error: 'Message cannot be empty.' });
          return;
        }

        io.to(room.roomId).emit('chat:message', msg);
        cb?.({ ok: true });
      }
    );

    socket.on('chat:react', (payload: { messageId: string; emoji: string }) => {
      const session = socketSessions.get(socket.id);
      if (!session) return;
      const room = roomStore.getById(session.roomId);
      if (!room) return;

      const updated = roomStore.toggleChatReaction(
        room,
        payload?.messageId ?? '',
        payload?.emoji ?? '',
        session.participantId
      );
      if (updated) {
        io.to(room.roomId).emit('chat:message-updated', updated);
      }
    });

    socket.on('chat:typing', (payload: { typing: boolean }) => {
      const session = socketSessions.get(socket.id);
      if (!session) return;
      const room = roomStore.getById(session.roomId);
      if (!room) return;
      const participant = room.participants.get(session.participantId);
      if (!participant) return;

      socket.to(room.roomId).emit('chat:typing', {
        participantId: participant.id,
        displayName: participant.displayName,
        typing: Boolean(payload?.typing),
      });
    });

    socket.on('chat:clear', () => {
      const session = socketSessions.get(socket.id);
      if (!session || session.role !== 'host') return;
      const room = roomStore.getById(session.roomId);
      if (!room) return;

      room.chatHistory = [];
      const sysMsg = roomStore.addSystemMessage(room, 'Chat history was cleared by the host');
      io.to(room.roomId).emit('chat:cleared', { systemMessage: sysMsg });
      broadcastRoomState(io, room);
    });

    socket.on('reaction:send', (payload: { emoji: string }) => {
      const session = socketSessions.get(socket.id);
      if (!session) return;
      const room = roomStore.getById(session.roomId);
      if (!room) return;

      if (!rateLimiter.allow(`${socket.id}:reaction`, 12, 5_000)) return;
      const participant = room.participants.get(session.participantId);
      if (!participant) return;

      const emoji = payload?.emoji;
      if (!SUPPORTED_REACTIONS.includes(emoji as (typeof SUPPORTED_REACTIONS)[number])) return;

      const reaction: FloatingReaction = {
        id: generateToken(8),
        emoji,
        senderId: participant.id,
        senderName: participant.displayName,
        timestamp: Date.now(),
      };
      io.to(room.roomId).emit('reaction:broadcast', reaction);
    });

    socket.on(
      'subtitle:upload',
      (
        payload: { label: string; language?: string; vttContent: string },
        cb?: (res: { ok: boolean; error?: string; subtitleId?: string }) => void
      ) => {
        const session = socketSessions.get(socket.id);
        if (!session) return;
        const room = roomStore.getById(session.roomId);
        if (!room) return;

        const participant = room.participants.get(session.participantId);
        if (!participant) return;

        const vtt = typeof payload?.vttContent === 'string' ? payload.vttContent : '';
        if (!vtt.startsWith('WEBVTT') || Buffer.byteLength(vtt, 'utf8') > config.limits.maxSubtitleBytes) {
          cb?.({ ok: false, error: 'Invalid or oversized WebVTT subtitle content.' });
          return;
        }

        const track = {
          id: generateToken(8),
          label: sanitizePlainLabel(payload.label, 64, 'Subtitles'),
          language: sanitizePlainLabel(payload.language ?? 'en', 16, 'en'),
          vttContent: vtt,
          uploadedBy: participant.displayName,
          uploadedAt: Date.now(),
        };

        room.subtitles.push(track);
        room.activeSubtitleId = track.id;

        const sysMsg = roomStore.addSystemMessage(
          room,
          `${participant.displayName} shared subtitles: ${track.label}`
        );
        io.to(room.roomId).emit('chat:message', sysMsg);
        broadcastRoomState(io, room);
        cb?.({ ok: true, subtitleId: track.id });
      }
    );

    socket.on('subtitle:select', (payload: { subtitleId: string | null }) => {
      const session = socketSessions.get(socket.id);
      if (!session) return;
      const room = roomStore.getById(session.roomId);
      if (!room) return;
      if (session.role !== 'host' && room.settings.playbackControl !== 'everyone') return;

      room.activeSubtitleId = payload?.subtitleId ?? null;
      broadcastRoomState(io, room);
    });

    // Native Mesh WebRTC Signaling Relay (verified same-room membership)
    socket.on('webrtc:signal', (payload: WebRTCSignalPayload) => {
      const session = socketSessions.get(socket.id);
      if (!session) return;
      const room = roomStore.getById(session.roomId);
      if (!room || room.roomId !== payload?.roomId) return;

      const target = room.participants.get(payload.targetParticipantId);
      if (!target || !target.socketId) return;

      io.to(target.socketId).emit('webrtc:signal', {
        ...payload,
        fromParticipantId: session.participantId,
      });
    });

    socket.on('disconnect', () => {
      rateLimiter.clearPrefix(`${socket.id}:`);
      leaveCurrentRoom(io, socket, true);
    });
  });
}

function leaveCurrentRoom(io: Server, socket: Socket, notify: boolean): void {
  const session = socketSessions.get(socket.id);
  if (!session) return;
  socketSessions.delete(socket.id);

  const room = roomStore.getById(session.roomId);
  if (!room) return;

  socket.leave(room.roomId);
  const { removed, presenterStopped } = roomStore.removeParticipant(room, session.participantId);
  if (!removed) return;

  if (notify) {
    const sysMsg = roomStore.addSystemMessage(room, `${removed.displayName} left the room`);
    io.to(room.roomId).emit('chat:message', sysMsg);
    io.to(room.roomId).emit('participant:left', {
      participantId: removed.id,
      wasHost: removed.role === 'host',
      presenterStopped,
    });
    if (removed.role === 'host') {
      io.to(room.roomId).emit('host:disconnected', {
        message: 'The host disconnected. Playback is paused until the host reconnects.',
      });
    }
    broadcastRoomState(io, room);
  }
}
