import type { Socket } from 'socket.io-client';
import type { PlaybackState } from '@shared/types';

export interface ClockSyncSample {
  offsetMs: number;
  rttMs: number;
  syncedAt: number;
}

/**
 * Maintains NTP-style client-to-server clock offset using Socket.IO pings.
 * Selects the minimum-RTT sample from bursts so playback sync stays well within 300ms.
 */
export class ClockSyncClient {
  private socket: Socket;
  private offsetMs = 0;
  private rttMs = 0;
  private timer: number | null = null;
  private listeners = new Set<(sample: ClockSyncSample) => void>();

  constructor(socket: Socket) {
    this.socket = socket;
  }

  async calibrate(burstCount = 5): Promise<ClockSyncSample> {
    let best: ClockSyncSample | null = null;

    for (let i = 0; i < burstCount; i += 1) {
      const sample = await this.pingOnce();
      if (sample && (!best || sample.rttMs < best.rttMs)) {
        best = sample;
      }
      if (i < burstCount - 1) {
        await new Promise((r) => setTimeout(r, 80));
      }
    }

    if (best) {
      this.offsetMs = best.offsetMs;
      this.rttMs = best.rttMs;
      for (const l of this.listeners) l(best);
      return best;
    }
    return { offsetMs: this.offsetMs, rttMs: this.rttMs, syncedAt: Date.now() };
  }

  startPeriodicSync(intervalMs = 20_000): void {
    this.stop();
    void this.calibrate(4);
    this.timer = window.setInterval(() => {
      void this.calibrate(3);
    }, intervalMs);
  }

  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  subscribe(listener: (sample: ClockSyncSample) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getServerNowMs(): number {
    return Date.now() + this.offsetMs;
  }

  getOffsetMs(): number {
    return this.offsetMs;
  }

  getRttMs(): number {
    return this.rttMs;
  }

  private pingOnce(): Promise<ClockSyncSample | null> {
    return new Promise((resolve) => {
      if (!this.socket.connected) {
        resolve(null);
        return;
      }
      const clientSentMs = Date.now();
      const timeout = window.setTimeout(() => resolve(null), 3000);
      this.socket.emit(
        'clock:ping',
        { clientSentMs },
        (res?: { clientSentMs: number; serverTimeMs: number }) => {
          clearTimeout(timeout);
          if (!res || typeof res.serverTimeMs !== 'number') {
            resolve(null);
            return;
          }
          const receivedMs = Date.now();
          const rttMs = Math.max(0, receivedMs - clientSentMs);
          const estimatedServerAtReceive = res.serverTimeMs + rttMs / 2;
          const offsetMs = estimatedServerAtReceive - receivedMs;
          resolve({ offsetMs, rttMs, syncedAt: receivedMs });
        }
      );
    });
  }
}

/**
 * Projects the authoritative movie position at the exact current moment using
 * server-calibrated time.
 */
export function computeProjectedMovieTime(
  playback: PlaybackState,
  serverNowMs: number,
  maxDuration?: number
): number {
  if (!playback.playing) {
    return playback.currentTime;
  }
  if (playback.countdownEndServerMs && serverNowMs < playback.countdownEndServerMs) {
    return playback.currentTime;
  }
  const referenceMs =
    playback.countdownEndServerMs && playback.countdownEndServerMs > playback.updatedAtServerMs
      ? playback.countdownEndServerMs
      : playback.updatedAtServerMs;

  const elapsedSec = Math.max(0, (serverNowMs - referenceMs) / 1000) * playback.playbackRate;
  const projected = playback.currentTime + elapsedSec;
  if (maxDuration && maxDuration > 0) {
    return Math.min(maxDuration, projected);
  }
  return projected;
}
