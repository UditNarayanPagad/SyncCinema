import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Request, Response } from 'express';
import { config } from './config.js';
import { generateToken, sanitizePlainLabel } from './security.js';

const execFileAsync = promisify(execFile);

export interface MediaProbeResult {
  duration: number;
  width: number;
  height: number;
  videoCodec: string;
  audioCodec: string | null;
  audioChannels: number;
  hasAudioTrack: boolean;
  needsTranscode: boolean;
  transcodeReason: string | null;
}

export interface RelaySession {
  sessionId: string;
  roomId: string;
  accessToken: string;
  tempFilePath: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  probe: MediaProbeResult;
  createdAt: number;
}

const sessions = new Map<string, RelaySession>();

const BROWSER_SAFE_VIDEO_CODECS = new Set(['h264', 'vp8', 'vp9', 'av1']);
const BROWSER_SAFE_AUDIO_CODECS = new Set(['aac', 'opus', 'mp3', 'vorbis', 'flac']);

export function ensureTempMediaDir(): void {
  fs.mkdirSync(config.media.tempDir, { recursive: true });
}

export async function isFfmpegAvailable(): Promise<boolean> {
  try {
    await execFileAsync(config.media.ffmpegPath, ['-version'], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

export async function probeMediaFile(filePath: string): Promise<MediaProbeResult> {
  try {
    const { stdout } = await execFileAsync(
      config.media.ffprobePath,
      [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        filePath,
      ],
      { timeout: 15_000 }
    );

    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string; format_name?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        channels?: number;
      }>;
    };

    const streams = parsed.streams ?? [];
    const videoStream = streams.find((s) => s.codec_type === 'video');
    const audioStream = streams.find((s) => s.codec_type === 'audio');

    const videoCodec = (videoStream?.codec_name ?? 'unknown').toLowerCase();
    const audioCodec = audioStream?.codec_name ? audioStream.codec_name.toLowerCase() : null;
    const formatName = (parsed.format?.format_name ?? '').toLowerCase();
    const isMp4OrWebm = formatName.includes('mp4') || formatName.includes('webm');

    const reasons: string[] = [];
    if (!BROWSER_SAFE_VIDEO_CODECS.has(videoCodec)) {
      reasons.push(`Unsupported video codec (${videoCodec})`);
    }
    if (audioCodec && !BROWSER_SAFE_AUDIO_CODECS.has(audioCodec)) {
      reasons.push(`Unsupported audio codec (${audioCodec})`);
    }
    if (!isMp4OrWebm) {
      reasons.push(`Container format (${formatName || 'non-MP4'}) requires remux/transcode`);
    }

    return {
      duration: Number(parsed.format?.duration ?? 0) || 0,
      width: videoStream?.width ?? 0,
      height: videoStream?.height ?? 0,
      videoCodec,
      audioCodec,
      audioChannels: audioStream?.channels ?? 0,
      hasAudioTrack: Boolean(audioStream),
      needsTranscode: reasons.length > 0,
      transcodeReason: reasons.length > 0 ? reasons.join('; ') : null,
    };
  } catch {
    return {
      duration: 0,
      width: 0,
      height: 0,
      videoCodec: 'unknown',
      audioCodec: null,
      audioChannels: 0,
      hasAudioTrack: false,
      needsTranscode: true,
      transcodeReason: 'Could not inspect codecs cleanly; FFmpeg transcode pipeline enabled',
    };
  }
}

export async function registerRelaySession(params: {
  roomId: string;
  tempFilePath: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}): Promise<RelaySession> {
  const probe = await probeMediaFile(params.tempFilePath);
  const sessionId = generateToken(16);
  const accessToken = generateToken(18);
  const safeName = sanitizePlainLabel(path.basename(params.originalName), 120, 'movie.mp4');

  const session: RelaySession = {
    sessionId,
    roomId: params.roomId,
    accessToken,
    tempFilePath: params.tempFilePath,
    originalName: safeName,
    mimeType: params.mimeType || 'video/mp4',
    sizeBytes: params.sizeBytes,
    probe,
    createdAt: Date.now(),
  };

  sessions.set(sessionId, session);
  return session;
}

export function getRelaySession(sessionId: string): RelaySession | undefined {
  return sessions.get(sessionId);
}

export function cleanupRelaySession(sessionId: string): void {
  const session = sessions.get(sessionId);
  if (!session) return;
  sessions.delete(sessionId);
  fs.promises.unlink(session.tempFilePath).catch(() => {
    // Ignore if already removed
  });
}

export function cleanupRoomRelaySessions(roomId: string): void {
  for (const [id, session] of sessions.entries()) {
    if (session.roomId === roomId) {
      cleanupRelaySession(id);
    }
  }
}

export function cleanupAllRelaySessions(): void {
  for (const id of [...sessions.keys()]) {
    cleanupRelaySession(id);
  }
}

/**
 * Streams media incrementally via HTTP 206 Byte-Range when browser-compatible,
 * or transcodes on-the-fly with FFmpeg into fragmented H.264/AAC MP4 when codecs
 * like HEVC, AC3, DTS, MKV, or AVI require conversion.
 */
export function streamRelayMedia(req: Request, res: Response, session: RelaySession): void {
  if (!fs.existsSync(session.tempFilePath)) {
    res.status(404).json({ error: 'Temporary media session has expired.' });
    return;
  }

  const startSeconds = Math.max(0, Number(req.query.start ?? 0) || 0);
  const forceTranscode = req.query.transcode === '1' || session.probe.needsTranscode;

  if (!forceTranscode && startSeconds === 0) {
    const stat = fs.statSync(session.tempFilePath);
    const totalSize = stat.size;
    const rangeHeader = req.headers.range;
    const contentType = session.originalName.toLowerCase().endsWith('.webm')
      ? 'video/webm'
      : 'video/mp4';

    if (rangeHeader) {
      const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
      if (!match) {
        res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
        return;
      }
      const start = match[1] ? Number.parseInt(match[1], 10) : 0;
      const end = match[2]
        ? Math.min(Number.parseInt(match[2], 10), totalSize - 1)
        : Math.min(start + 2 * 1024 * 1024 - 1, totalSize - 1);

      if (start >= totalSize || start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
        return;
      }

      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${totalSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': contentType,
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(session.tempFilePath, { start, end }).pipe(res);
      return;
    }

    res.writeHead(200, {
      'Content-Length': totalSize,
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(session.tempFilePath).pipe(res);
    return;
  }

  // On-the-fly FFmpeg fragmented MP4 transcode (H.264 + Stereo AAC)
  const ffmpegArgs: string[] = [];
  if (startSeconds > 0) {
    ffmpegArgs.push('-ss', startSeconds.toFixed(3));
  }

  const copyVideo = session.probe.videoCodec === 'h264';
  ffmpegArgs.push(
    '-i',
    session.tempFilePath,
    '-map',
    '0:v:0',
    '-map',
    '0:a:0?',
    '-c:v',
    copyVideo ? 'copy' : 'libx264',
    ...(copyVideo ? [] : ['-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p']),
    '-c:a',
    'aac',
    '-ac',
    '2',
    '-b:a',
    '192k',
    '-movflags',
    'frag_keyframe+empty_moov+default_base_moof',
    '-f',
    'mp4',
    'pipe:1'
  );

  res.writeHead(200, {
    'Content-Type': 'video/mp4',
    'Cache-Control': 'no-store',
    'Transfer-Encoding': 'chunked',
  });

  const ff = spawn(config.media.ffmpegPath, ffmpegArgs, {
    stdio: ['ignore', 'pipe', 'ignore'],
  });

  ff.stdout.pipe(res);

  const killChild = () => {
    if (!ff.killed) {
      ff.kill('SIGKILL');
    }
  };

  req.on('close', killChild);
  ff.on('error', () => {
    if (!res.headersSent) {
      res.status(500).json({ error: 'FFmpeg transcoding failed to start.' });
    } else {
      res.end();
    }
  });
}
