import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import http from 'node:http';
import path from 'node:path';
import multer from 'multer';
import { Server as SocketIOServer } from 'socket.io';
import type { CreateRoomRequest, CreateRoomResponse } from '../../shared/types.js';
import { config } from './config.js';
import {
  createLiveKitParticipantToken,
  isLiveKitConfigured,
  isLiveKitReachable,
  resolveTransportMode,
} from './livekit.js';
import {
  cleanupAllRelaySessions,
  cleanupRelaySession,
  ensureTempMediaDir,
  getRelaySession,
  isFfmpegAvailable,
  registerRelaySession,
  streamRelayMedia,
} from './mediaRelay.js';
import { roomStore } from './roomStore.js';
import { buildIceServers, generateToken } from './security.js';
import { registerSocketHandlers } from './socketHandlers.js';
import { isSupabaseEnabled } from './supabase.js';

ensureTempMediaDir();

const app = express();
const server = http.createServer(app);

app.set('trust proxy', 1);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: false,
  })
);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (config.corsOrigins.includes('*') || config.corsOrigins.includes(origin)) {
        return callback(null, true);
      }
      // Allow local network dev origins during development
      if (
        config.nodeEnv !== 'production' &&
        /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$/.test(
          origin
        )
      ) {
        return callback(null, true);
      }
      return callback(new Error('Origin not permitted by CORS policy'));
    },
    credentials: true,
  })
);

app.use(express.json({ limit: '4mb' }));

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
});

const createRoomLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many rooms created. Please wait a minute.' },
});

app.use('/api', apiLimiter);

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      ensureTempMediaDir();
      cb(null, config.media.tempDir);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 10);
      cb(null, `relay-${generateToken(12)}${ext || '.bin'}`);
    },
  }),
  limits: {
    fileSize: config.limits.maxRelayFileBytes,
  },
});

app.get('/api/health', async (_req, res) => {
  const [livekitReachable, ffmpegReady, activeTransport] = await Promise.all([
    isLiveKitReachable(),
    isFfmpegAvailable(),
    resolveTransportMode(),
  ]);
  const ice = buildIceServers('healthcheck');

  res.json({
    ok: true,
    service: 'SyncCinema Server',
    transportMode: activeTransport,
    livekitConfigured: isLiveKitConfigured(),
    livekitReachable,
    turnConfigured: ice.turnConfigured,
    ffmpegAvailable: ffmpegReady,
    supabaseEnabled: isSupabaseEnabled(),
    activeRooms: roomStore.getRoomCount(),
    serverTimeMs: Date.now(),
  });
});

app.get('/api/ice-servers', (req, res) => {
  const participantId =
    typeof req.query.participantId === 'string' && req.query.participantId.trim()
      ? req.query.participantId.trim().slice(0, 64)
      : 'guest';
  const result = buildIceServers(participantId);
  res.json(result);
});

app.post('/api/rooms', createRoomLimiter, async (req, res) => {
  try {
    const body = (req.body ?? {}) as Partial<CreateRoomRequest>;
    const transportMode = await resolveTransportMode();
    const { room, hostParticipantId } = roomStore.createRoom(
      {
        roomName: body.roomName ?? 'Watch Party',
        displayName: body.displayName ?? 'Host',
        avatarId: body.avatarId ?? 'violet',
        password: body.password,
        playbackControl: body.playbackControl,
        requireApproval: body.requireApproval,
        pauseOnBuffer: body.pauseOnBuffer,
        presenterPolicy: body.presenterPolicy,
      },
      transportMode
    );

    const response: CreateRoomResponse = {
      roomId: room.roomId,
      roomCode: room.roomCode,
      hostToken: room.hostToken,
      participantId: hostParticipantId,
      transportMode: room.transportMode,
      invitePath: `/room/${room.roomId}`,
    };

    res.status(201).json(response);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to create room.',
    });
  }
});

app.get('/api/rooms/:idOrCode', (req, res) => {
  const room = roomStore.getByIdOrCode(String(req.params.idOrCode));
  if (!room) {
    res.status(404).json({ error: 'Room not found or has already ended.' });
    return;
  }
  res.json(roomStore.getPublicInfo(room));
});

app.post('/api/rooms/:roomId/livekit-token', async (req, res) => {
  try {
    const room = roomStore.getById(String(req.params.roomId));
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }

    const { participantId, participantAuthToken } = (req.body ?? {}) as {
      participantId?: string;
      participantAuthToken?: string;
    };

    if (!participantId || !participantAuthToken) {
      res.status(401).json({ error: 'Missing participant credentials.' });
      return;
    }

    const participant = room.participants.get(participantId);
    if (!participant || participant.authToken !== participantAuthToken) {
      res.status(403).json({ error: 'Invalid participant token.' });
      return;
    }

    if (room.transportMode !== 'livekit' || !isLiveKitConfigured()) {
      res.status(400).json({ error: 'LiveKit SFU is not active for this room.' });
      return;
    }

    const tokenPayload = await createLiveKitParticipantToken({
      roomId: room.roomId,
      participantId: participant.id,
      displayName: participant.displayName,
      avatarId: participant.avatarId,
      role: participant.role,
      canPublish: true,
    });

    res.json(tokenPayload);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to mint LiveKit token.',
    });
  }
});

/**
 * Opt-in temporary FFmpeg transcoding / incremental streaming fallback endpoint.
 * Used ONLY when the host explicitly approves fallback for unsupported codecs (HEVC/AC3/DTS/MKV)
 * or browsers without HTMLMediaElement.captureStream support.
 * Media is stored strictly in OS temp storage and deleted automatically on movie change or room end.
 */
app.post('/api/rooms/:roomId/media-relay', upload.single('file'), async (req, res) => {
  const room = roomStore.getById(String(req.params.roomId));
  const file = req.file;
  if (!room) {
    if (file) {
      const fsMod = await import('node:fs/promises');
      await fsMod.unlink(file.path).catch(() => {});
    }
    res.status(404).json({ error: 'Room not found.' });
    return;
  }

  const participantId = String(req.headers['x-participant-id'] ?? '');
  const authToken = String(req.headers['x-participant-token'] ?? '');
  const participant = room.participants.get(participantId);
  if (!participant || participant.authToken !== authToken || (!participant.canPresent && participant.role !== 'host')) {
    if (file) {
      const fsMod = await import('node:fs/promises');
      await fsMod.unlink(file.path).catch(() => {});
    }
    res.status(403).json({ error: 'Only the host or approved presenter can upload relay media.' });
    return;
  }

  if (!file) {
    res.status(400).json({ error: 'No media file attached.' });
    return;
  }

  try {
    const session = await registerRelaySession({
      roomId: room.roomId,
      tempFilePath: file.path,
      originalName: file.originalname,
      mimeType: file.mimetype,
      sizeBytes: file.size,
    });

    res.status(201).json({
      sessionId: session.sessionId,
      relayUrl: `/api/media-relay/${session.sessionId}/stream?token=${encodeURIComponent(session.accessToken)}`,
      probe: session.probe,
      originalName: session.originalName,
      sizeBytes: session.sizeBytes,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to process temporary media relay.',
    });
  }
});

app.get('/api/media-relay/:sessionId/stream', (req, res) => {
  const session = getRelaySession(String(req.params.sessionId));
  if (!session) {
    res.status(404).json({ error: 'Media relay session not found or expired.' });
    return;
  }
  const token = String(req.query.token ?? req.headers['x-relay-token'] ?? '');
  if (token !== session.accessToken) {
    res.status(403).json({ error: 'Invalid media relay access token.' });
    return;
  }
  streamRelayMedia(req, res, session);
});

app.delete('/api/rooms/:roomId/media-relay/:sessionId', (req, res) => {
  const room = roomStore.getById(String(req.params.roomId));
  const participantId = String(req.headers['x-participant-id'] ?? '');
  const authToken = String(req.headers['x-participant-token'] ?? '');
  const participant = room?.participants.get(participantId);
  if (!room || !participant || participant.authToken !== authToken) {
    res.status(403).json({ error: 'Unauthorized.' });
    return;
  }
  const session = getRelaySession(String(req.params.sessionId));
  if (session && session.roomId === room.roomId) {
    cleanupRelaySession(session.sessionId);
  }
  res.json({ ok: true });
});

const io = new SocketIOServer(server, {
  cors: {
    origin: true,
    credentials: true,
  },
  maxHttpBufferSize: 3 * 1024 * 1024,
  pingInterval: 10_000,
  pingTimeout: 20_000,
});

registerSocketHandlers(io);

const shutdown = () => {
  cleanupAllRelaySessions();
  io.close(() => {
    server.close(() => process.exit(0));
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(config.port, '0.0.0.0', async () => {
  const transport = await resolveTransportMode();
  const ffmpeg = await isFfmpegAvailable();
  console.log(
    `[SyncCinema Server] Listening on http://0.0.0.0:${config.port} | transport=${transport} | ffmpeg=${ffmpeg ? 'ready' : 'unavailable'}`
  );
});
