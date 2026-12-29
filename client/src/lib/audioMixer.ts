/**
 * AudioMixerEngine
 *
 * Dedicated Web Audio API router that strictly separates:
 *  - Movie audio (stereo, zero microphone processing, unaffected for guests when host adjusts own volume)
 *  - Screen share audio (independent bus)
 *  - Voice chat audio (per-participant gain nodes + active speaker analysers)
 *  - Optional automatic movie volume ducking while someone speaks
 *  - Echo detection + headphone recommendation
 *  - Autoplay unlock tracking
 *
 * Uses Chromium's muted-<audio> anchor workaround (crbug 933677) so remote WebRTC
 * MediaStream audio tracks always pump samples reliably through Web Audio GainNodes
 * with zero audio duplication.
 */

export interface AudioMixerSettings {
  masterVolume: number; // 0..1
  movieVolume: number; // 0..1
  voiceVolume: number; // 0..1
  screenAudioVolume: number; // 0..1
  autoDuckMovie: boolean;
  sinkDeviceId: string;
  participantVolumes: Record<string, number>; // participantId -> 0..1
}

export interface AudioMixerTelemetry {
  unlocked: boolean;
  movieAudioLevel: number; // 0..1 RMS
  screenAudioLevel: number; // 0..1 RMS
  speakingParticipantIds: string[];
  echoWarning: boolean;
}

interface RemoteAudioNodeEntry {
  trackId: string;
  stream: MediaStream;
  anchorEl: HTMLAudioElement;
  source: MediaStreamAudioSourceNode;
  gain: GainNode;
  analyser: AnalyserNode;
}

const elementSourceCache = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();

export class AudioMixerEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private movieGain: GainNode | null = null;
  private movieDuckGain: GainNode | null = null;
  private voiceGain: GainNode | null = null;
  private screenGain: GainNode | null = null;

  // Outbound broadcast graph for Host local movie element (unity 1.0 stereo -> WebRTC)
  private hostMovieSource: MediaElementAudioSourceNode | null = null;
  private hostBroadcastGain: GainNode | null = null;
  private hostBroadcastDest: MediaStreamAudioDestinationNode | null = null;
  private movieAnalyser: AnalyserNode | null = null;

  // Remote movie & screen audio entries
  private remoteMovieEntry: RemoteAudioNodeEntry | null = null;
  private remoteScreenEntry: RemoteAudioNodeEntry | null = null;

  // Per-participant voice entries
  private voiceEntries = new Map<string, RemoteAudioNodeEntry>();

  // Optional custom output sink routing (for speaker selection via setSinkId)
  private sinkDest: MediaStreamAudioDestinationNode | null = null;
  private sinkAudioEl: HTMLAudioElement | null = null;

  // Local mic analyser for echo warning heuristic
  private localMicSource: MediaStreamAudioSourceNode | null = null;
  private localMicAnalyser: AnalyserNode | null = null;
  private echoFrames = 0;

  private settings: AudioMixerSettings = {
    masterVolume: 1,
    movieVolume: 0.85,
    voiceVolume: 1,
    screenAudioVolume: 0.85,
    autoDuckMovie: true,
    sinkDeviceId: 'default',
    participantVolumes: {},
  };

  private isDucking = false;
  private duckReleaseTimer: number | null = null;
  private monitorTimer: number | null = null;
  private telemetryListeners = new Set<(t: AudioMixerTelemetry) => void>();

  private ensureContext(): AudioContext {
    if (this.ctx) return this.ctx;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx({ latencyHint: 'interactive' });
    this.ctx = ctx;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.settings.masterVolume;
    this.masterGain.connect(ctx.destination);

    this.movieDuckGain = ctx.createGain();
    this.movieDuckGain.gain.value = 1;
    this.movieDuckGain.connect(this.masterGain);

    this.movieGain = ctx.createGain();
    this.movieGain.gain.value = this.settings.movieVolume;
    this.movieGain.connect(this.movieDuckGain);

    this.voiceGain = ctx.createGain();
    this.voiceGain.gain.value = this.settings.voiceVolume;
    this.voiceGain.connect(this.masterGain);

    this.screenGain = ctx.createGain();
    this.screenGain.gain.value = this.settings.screenAudioVolume;
    this.screenGain.connect(this.masterGain);

    this.movieAnalyser = ctx.createAnalyser();
    this.movieAnalyser.fftSize = 256;

    this.startMonitorLoop();
    return ctx;
  }

  async unlock(): Promise<boolean> {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        return false;
      }
    }
    // Also nudge muted anchors and custom sink output
    const anchors = [
      this.remoteMovieEntry?.anchorEl,
      this.remoteScreenEntry?.anchorEl,
      this.sinkAudioEl,
      ...[...this.voiceEntries.values()].map((v) => v.anchorEl),
    ];
    for (const el of anchors) {
      if (el && el.paused) {
        await el.play().catch(() => {});
      }
    }
    return ctx.state === 'running';
  }

  isUnlocked(): boolean {
    return this.ctx?.state === 'running';
  }

  getSettings(): AudioMixerSettings {
    return {
      ...this.settings,
      participantVolumes: { ...this.settings.participantVolumes },
    };
  }

  updateSettings(patch: Partial<AudioMixerSettings>): void {
    this.settings = {
      ...this.settings,
      ...patch,
      participantVolumes: patch.participantVolumes
        ? { ...this.settings.participantVolumes, ...patch.participantVolumes }
        : this.settings.participantVolumes,
    };

    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(clamp01(this.settings.masterVolume), now, 0.02);
    }
    if (this.movieGain) {
      this.movieGain.gain.setTargetAtTime(clamp01(this.settings.movieVolume), now, 0.02);
    }
    if (this.voiceGain) {
      this.voiceGain.gain.setTargetAtTime(clamp01(this.settings.voiceVolume), now, 0.02);
    }
    if (this.screenGain) {
      this.screenGain.gain.setTargetAtTime(clamp01(this.settings.screenAudioVolume), now, 0.02);
    }

    for (const [pid, entry] of this.voiceEntries.entries()) {
      const vol = this.settings.participantVolumes[pid] ?? 1;
      entry.gain.gain.setTargetAtTime(clamp01(vol), now, 0.02);
    }

    if (!this.settings.autoDuckMovie && this.isDucking && this.movieDuckGain) {
      this.isDucking = false;
      this.movieDuckGain.gain.setTargetAtTime(1, now, 0.1);
    }

    if (patch.sinkDeviceId !== undefined) {
      void this.applySpeakerSink(patch.sinkDeviceId);
    }
  }

  setParticipantVolume(participantId: string, volume: number): void {
    const clamped = clamp01(volume);
    this.settings.participantVolumes[participantId] = clamped;
    const entry = this.voiceEntries.get(participantId);
    if (entry && this.ctx) {
      entry.gain.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.02);
    }
  }

  private async applySpeakerSink(deviceId: string): Promise<void> {
    if (!this.ctx || !this.masterGain) return;
    const canSetSink = 'setSinkId' in HTMLMediaElement.prototype;
    if (!canSetSink) return;

    if (!deviceId || deviceId === 'default') {
      if (this.sinkAudioEl) {
        this.sinkAudioEl.pause();
        this.sinkAudioEl.srcObject = null;
        this.sinkAudioEl = null;
      }
      if (this.sinkDest) {
        try {
          this.masterGain.disconnect(this.sinkDest);
        } catch {
          // ignore
        }
        this.sinkDest = null;
      }
      try {
        this.masterGain.connect(this.ctx.destination);
      } catch {
        // already connected
      }
      return;
    }

    try {
      if (!this.sinkDest) {
        this.sinkDest = this.ctx.createMediaStreamDestination();
        this.sinkDest.channelCount = 2;
      }
      try {
        this.masterGain.disconnect(this.ctx.destination);
      } catch {
        // ignore
      }
      this.masterGain.connect(this.sinkDest);

      if (!this.sinkAudioEl) {
        this.sinkAudioEl = document.createElement('audio');
        this.sinkAudioEl.autoplay = true;
        this.sinkAudioEl.srcObject = this.sinkDest.stream;
      }
      const elWithSink = this.sinkAudioEl as HTMLAudioElement & {
        setSinkId?: (id: string) => Promise<void>;
      };
      if (elWithSink.setSinkId) {
        await elWithSink.setSinkId(deviceId);
      }
      await this.sinkAudioEl.play().catch(() => {});
    } catch {
      // Fall back to default destination if sink switching is denied
      try {
        this.masterGain.connect(this.ctx.destination);
      } catch {
        // ignore
      }
    }
  }

  /**
   * Connects the host's local HTMLVideoElement into Web Audio so:
   *  1. Outbound WebRTC gets pure unity-gain stereo audio (unaffected by host's local slider).
   *  2. Host hears the movie locally through their own movieVolume/masterVolume + optional ducking.
   *  3. Zero audio duplication (Web Audio hijacks the element's native output cleanly).
   */
  attachHostMovieElement(videoEl: HTMLVideoElement): MediaStreamTrack {
    const ctx = this.ensureContext();
    let source = elementSourceCache.get(videoEl);
    if (!source) {
      source = ctx.createMediaElementSource(videoEl);
      elementSourceCache.set(videoEl, source);
    }

    if (this.hostMovieSource !== source) {
      this.hostMovieSource = source;

      if (!this.hostBroadcastDest) {
        this.hostBroadcastDest = ctx.createMediaStreamDestination();
        this.hostBroadcastDest.channelCount = 2;
      }
      if (!this.hostBroadcastGain) {
        this.hostBroadcastGain = ctx.createGain();
        this.hostBroadcastGain.gain.value = 1;
        this.hostBroadcastGain.connect(this.hostBroadcastDest);
        if (this.movieAnalyser) {
          this.hostBroadcastGain.connect(this.movieAnalyser);
        }
      }

      // Connect element source to BOTH unity broadcast branch AND host local monitor branch
      source.connect(this.hostBroadcastGain);
      if (this.movieGain) {
        source.connect(this.movieGain);
      }
    }

    // Keep source element unmuted at 1.0 so Web Audio receives full stereo amplitude
    videoEl.muted = false;
    videoEl.volume = 1;

    const track = this.hostBroadcastDest!.stream.getAudioTracks()[0];
    return track;
  }

  /**
   * Routes a remote movie audio track (received via LiveKit or Mesh WebRTC) through
   * the guest's personal movieGain -> movieDuckGain -> masterGain pipeline.
   */
  attachRemoteMovieAudio(track: MediaStreamTrack | null): void {
    if (this.remoteMovieEntry) {
      this.teardownRemoteEntry(this.remoteMovieEntry);
      this.remoteMovieEntry = null;
    }
    if (!track) return;

    const ctx = this.ensureContext();
    const entry = this.createRemoteEntry(ctx, track, this.movieGain!);
    if (this.movieAnalyser) {
      entry.source.connect(this.movieAnalyser);
    }
    this.remoteMovieEntry = entry;
  }

  /**
   * Routes a remote screen-share audio track through screenGain -> masterGain.
   */
  attachRemoteScreenAudio(track: MediaStreamTrack | null): void {
    if (this.remoteScreenEntry) {
      this.teardownRemoteEntry(this.remoteScreenEntry);
      this.remoteScreenEntry = null;
    }
    if (!track) return;

    const ctx = this.ensureContext();
    this.remoteScreenEntry = this.createRemoteEntry(ctx, track, this.screenGain!);
  }

  /**
   * Routes an individual remote participant's microphone track with its own volume slider
   * and live speaking analyser.
   */
  attachParticipantVoice(participantId: string, track: MediaStreamTrack | null): void {
    const existing = this.voiceEntries.get(participantId);
    if (existing) {
      if (track && existing.trackId === track.id) return;
      this.teardownRemoteEntry(existing);
      this.voiceEntries.delete(participantId);
    }
    if (!track) return;

    const ctx = this.ensureContext();
    const entry = this.createRemoteEntry(ctx, track, this.voiceGain!);
    const vol = this.settings.participantVolumes[participantId] ?? 1;
    entry.gain.gain.value = clamp01(vol);
    this.voiceEntries.set(participantId, entry);
  }

  attachLocalMicForEchoCheck(track: MediaStreamTrack | null): void {
    if (this.localMicSource) {
      try {
        this.localMicSource.disconnect();
      } catch {
        // ignore
      }
      this.localMicSource = null;
      this.localMicAnalyser = null;
    }
    if (!track) return;
    const ctx = this.ensureContext();
    const stream = new MediaStream([track]);
    this.localMicSource = ctx.createMediaStreamSource(stream);
    this.localMicAnalyser = ctx.createAnalyser();
    this.localMicAnalyser.fftSize = 256;
    // Notice: NEVER connect local mic to ctx.destination (prevents self-hearing / feedback!)
    this.localMicSource.connect(this.localMicAnalyser);
  }

  subscribeTelemetry(listener: (t: AudioMixerTelemetry) => void): () => void {
    this.telemetryListeners.add(listener);
    return () => {
      this.telemetryListeners.delete(listener);
    };
  }

  private createRemoteEntry(
    ctx: AudioContext,
    track: MediaStreamTrack,
    destination: GainNode
  ): RemoteAudioNodeEntry {
    const stream = new MediaStream([track]);
    // Chromium crbug 933677 workaround: attach remote WebRTC audio stream to a muted <audio>
    // element so Chromium decodes incoming RTP packets into the Web Audio graph without double-playing.
    const anchorEl = document.createElement('audio');
    anchorEl.srcObject = stream;
    anchorEl.muted = true;
    anchorEl.autoplay = true;
    anchorEl.setAttribute('playsinline', 'true');
    void anchorEl.play().catch(() => {});

    const source = ctx.createMediaStreamSource(stream);
    const gain = ctx.createGain();
    gain.gain.value = 1;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;

    source.connect(analyser);
    source.connect(gain);
    gain.connect(destination);

    return {
      trackId: track.id,
      stream,
      anchorEl,
      source,
      gain,
      analyser,
    };
  }

  private teardownRemoteEntry(entry: RemoteAudioNodeEntry): void {
    try {
      entry.source.disconnect();
      entry.gain.disconnect();
      entry.analyser.disconnect();
    } catch {
      // ignore
    }
    entry.anchorEl.pause();
    entry.anchorEl.srcObject = null;
  }

  private computeRms(analyser: AnalyserNode | null): number {
    if (!analyser) return 0;
    const buf = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(buf);
    let sumSq = 0;
    for (let i = 0; i < buf.length; i += 1) {
      const norm = (buf[i] - 128) / 128;
      sumSq += norm * norm;
    }
    return Math.min(1, Math.sqrt(sumSq / buf.length) * 2.5);
  }

  private startMonitorLoop(): void {
    if (this.monitorTimer !== null) return;
    this.monitorTimer = window.setInterval(() => {
      const movieLevel = this.computeRms(this.movieAnalyser);
      const screenLevel = this.computeRms(this.remoteScreenEntry?.analyser ?? null);
      const speakingIds: string[] = [];

      for (const [pid, entry] of this.voiceEntries.entries()) {
        const rms = this.computeRms(entry.analyser);
        if (rms > 0.045) {
          speakingIds.push(pid);
        }
      }

      // Smooth voice-triggered movie volume ducking
      if (this.settings.autoDuckMovie && this.ctx && this.movieDuckGain) {
        if (speakingIds.length > 0) {
          if (this.duckReleaseTimer !== null) {
            clearTimeout(this.duckReleaseTimer);
            this.duckReleaseTimer = null;
          }
          if (!this.isDucking) {
            this.isDucking = true;
            this.movieDuckGain.gain.setTargetAtTime(0.32, this.ctx.currentTime, 0.12);
          }
        } else if (this.isDucking && this.duckReleaseTimer === null) {
          this.duckReleaseTimer = window.setTimeout(() => {
            this.duckReleaseTimer = null;
            if (this.ctx && this.movieDuckGain) {
              this.isDucking = false;
              this.movieDuckGain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.22);
            }
          }, 650);
        }
      }

      // Echo heuristic: if loud movie output and local mic simultaneously peak persistently
      const localMicLevel = this.computeRms(this.localMicAnalyser);
      if (movieLevel > 0.18 && this.settings.movieVolume > 0.45 && localMicLevel > 0.16) {
        this.echoFrames = Math.min(30, this.echoFrames + 1);
      } else {
        this.echoFrames = Math.max(0, this.echoFrames - 1);
      }

      const telemetry: AudioMixerTelemetry = {
        unlocked: this.ctx?.state === 'running',
        movieAudioLevel: Number(movieLevel.toFixed(3)),
        screenAudioLevel: Number(screenLevel.toFixed(3)),
        speakingParticipantIds: speakingIds,
        echoWarning: this.echoFrames >= 14,
      };

      for (const listener of this.telemetryListeners) {
        listener(telemetry);
      }
    }, 140);
  }

  dispose(): void {
    if (this.monitorTimer !== null) {
      clearInterval(this.monitorTimer);
      this.monitorTimer = null;
    }
    if (this.duckReleaseTimer !== null) {
      clearTimeout(this.duckReleaseTimer);
      this.duckReleaseTimer = null;
    }
    this.attachRemoteMovieAudio(null);
    this.attachRemoteScreenAudio(null);
    this.attachLocalMicForEchoCheck(null);
    for (const pid of [...this.voiceEntries.keys()]) {
      this.attachParticipantVoice(pid, null);
    }
    if (this.sinkAudioEl) {
      this.sinkAudioEl.pause();
      this.sinkAudioEl.srcObject = null;
      this.sinkAudioEl = null;
    }
    this.telemetryListeners.clear();
  }
}

function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}
