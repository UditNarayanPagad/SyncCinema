import {
  AudioPresets,
  ConnectionQuality as LkConnectionQuality,
  ConnectionState,
  Room,
  RoomEvent,
  Track,
  VideoPresets,
  type LocalTrackPublication,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  type TrackPublishOptions,
} from 'livekit-client';
import type { Socket } from 'socket.io-client';
import {
  getQualitySpec,
  TRACK_NAMES,
  type ConnectionQuality,
  type IceServerConfig,
  type MediaTrackKind,
  type ParticipantStats,
  type TrackMetadataEntry,
  type TransportMode,
  type VideoQualityPreset,
  type WebRTCSignalPayload,
} from '@shared/types';
import { fetchIceServers, fetchLiveKitToken } from './api';

export interface MediaTransportCallbacks {
  onRemoteTrackSubscribed: (
    participantId: string,
    kind: MediaTrackKind,
    track: MediaStreamTrack
  ) => void;
  onRemoteTrackUnsubscribed: (participantId: string, kind: MediaTrackKind) => void;
  onConnectionStateChanged: (state: 'connecting' | 'connected' | 'reconnecting' | 'disconnected') => void;
  onTelemetry: (quality: ConnectionQuality, stats: ParticipantStats) => void;
  onTurnStatus?: (turnConfigured: boolean) => void;
  onError: (code: string, message: string) => void;
}

export interface MediaTransportConnectParams {
  roomId: string;
  participantId: string;
  participantAuthToken: string;
  socket: Socket;
  existingParticipantIds: string[];
}

export interface MediaTransport {
  readonly mode: TransportMode;
  connect(params: MediaTransportConnectParams): Promise<void>;
  disconnect(): Promise<void>;
  syncPeers(participantIds: string[]): void;
  publishTrack(kind: MediaTrackKind, track: MediaStreamTrack): Promise<void>;
  unpublishTrack(kind: MediaTrackKind): Promise<void>;
  applyMovieQuality(preset: VideoQualityPreset): Promise<void>;
  setPreferredVideoResolution?(maxHeight: number | null): void;
}

const NAME_TO_KIND: Record<string, MediaTrackKind> = Object.fromEntries(
  Object.entries(TRACK_NAMES).map(([k, v]) => [v, k as MediaTrackKind])
);

function mapLiveKitQuality(q: LkConnectionQuality): ConnectionQuality {
  switch (q) {
    case LkConnectionQuality.Excellent:
      return 'excellent';
    case LkConnectionQuality.Good:
      return 'good';
    case LkConnectionQuality.Poor:
      return 'poor';
    default:
      return 'fair';
  }
}

function classifyStatsQuality(rttMs: number, packetLossPct: number): ConnectionQuality {
  if (packetLossPct >= 6 || rttMs >= 380) return 'poor';
  if (packetLossPct >= 2.5 || rttMs >= 210) return 'fair';
  if (packetLossPct >= 0.8 || rttMs >= 100) return 'good';
  return 'excellent';
}

function enhanceOpusStereoInSdp(sdp: string): string {
  // Enable stereo + higher bitrate + in-band FEC on Opus fmtp lines for pristine movie audio
  const opusMatch = /a=rtpmap:(\d+)\s+opus\/48000\/2/i.exec(sdp);
  if (!opusMatch) return sdp;
  const pt = opusMatch[1];
  const fmtpRegex = new RegExp(`a=fmtp:${pt} ([^\\r\\n]+)`, 'g');
  if (fmtpRegex.test(sdp)) {
    return sdp.replace(fmtpRegex, (_m, existing: string) => {
      let updated = existing;
      if (!updated.includes('stereo=')) updated += ';stereo=1';
      if (!updated.includes('sprop-stereo=')) updated += ';sprop-stereo=1';
      if (!updated.includes('useinbandfec=')) updated += ';useinbandfec=1';
      if (!updated.includes('maxaveragebitrate=')) updated += ';maxaveragebitrate=192000';
      return `a=fmtp:${pt} ${updated}`;
    });
  }
  return sdp.replace(
    `a=rtpmap:${pt} opus/48000/2`,
    `a=rtpmap:${pt} opus/48000/2\r\na=fmtp:${pt} minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1;maxaveragebitrate=192000`
  );
}

/**
 * Primary SFU Transport powered by LiveKit WebRTC SDK.
 * Publishes movie, camera, mic, and screen tracks independently with explicit track names,
 * stereo movie audio preset (DTX off), simulcast, and bandwidth prioritization
 * (audio > movie video > participant camera).
 */
export class LiveKitTransport implements MediaTransport {
  readonly mode: TransportMode = 'livekit';
  private room: Room | null = null;
  private callbacks: MediaTransportCallbacks;
  private published = new Map<MediaTrackKind, LocalTrackPublication>();
  private localTracks = new Map<MediaTrackKind, MediaStreamTrack>();
  private movieQuality: VideoQualityPreset = 'auto';
  private statsTimer: number | null = null;
  private lastCameraThrottle = false;

  constructor(callbacks: MediaTransportCallbacks) {
    this.callbacks = callbacks;
  }

  async connect(params: MediaTransportConnectParams): Promise<void> {
    this.callbacks.onConnectionStateChanged('connecting');
    const tokenRes = await fetchLiveKitToken(
      params.roomId,
      params.participantId,
      params.participantAuthToken
    );

    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
      stopLocalTrackOnUnpublish: false,
      publishDefaults: {
        simulcast: true,
        red: true,
        dtx: true,
        videoCodec: 'vp8',
      },
    });
    this.room = room;

    room.on(RoomEvent.ConnectionStateChanged, (state) => {
      if (state === ConnectionState.Connected) {
        this.callbacks.onConnectionStateChanged('connected');
      } else if (state === ConnectionState.Reconnecting) {
        this.callbacks.onConnectionStateChanged('reconnecting');
      } else if (state === ConnectionState.Disconnected) {
        this.callbacks.onConnectionStateChanged('disconnected');
      }
    });

    room.on(
      RoomEvent.TrackSubscribed,
      (track: RemoteTrack, pub: RemoteTrackPublication, participant: RemoteParticipant) => {
        const kind = this.resolveKindFromPublication(pub, track.kind);
        if (!kind) return;
        this.callbacks.onRemoteTrackSubscribed(participant.identity, kind, track.mediaStreamTrack);
      }
    );

    room.on(
      RoomEvent.TrackUnsubscribed,
      (track: RemoteTrack, pub: RemoteTrackPublication, participant: RemoteParticipant) => {
        const kind = this.resolveKindFromPublication(pub, track.kind);
        if (!kind) return;
        this.callbacks.onRemoteTrackUnsubscribed(participant.identity, kind);
      }
    );

    room.on(RoomEvent.ConnectionQualityChanged, (quality, participant) => {
      if (participant.isLocal) {
        const mapped = mapLiveKitQuality(quality);
        void this.applyPriorityBandwidthControl(mapped);
      }
    });

    await room.connect(tokenRes.url, tokenRes.token, {
      autoSubscribe: true,
    });

    this.callbacks.onConnectionStateChanged('connected');

    // Subscribe already-published tracks for late joiners
    for (const remote of room.remoteParticipants.values()) {
      for (const pub of remote.trackPublications.values()) {
        if (pub.isSubscribed && pub.track) {
          const kind = this.resolveKindFromPublication(pub, pub.track.kind);
          if (kind) {
            this.callbacks.onRemoteTrackSubscribed(
              remote.identity,
              kind,
              pub.track.mediaStreamTrack
            );
          }
        }
      }
    }

    // Publish any tracks queued prior to connect completion
    for (const [kind, track] of this.localTracks.entries()) {
      await this.publishTrack(kind, track);
    }

    this.startTelemetryPolling();
  }

  syncPeers(_participantIds: string[]): void {
    // LiveKit SFU manages participant fanout automatically
  }

  async publishTrack(kind: MediaTrackKind, track: MediaStreamTrack): Promise<void> {
    this.localTracks.set(kind, track);
    if (!this.room || this.room.state !== ConnectionState.Connected) return;

    const existing = this.published.get(kind);
    if (existing?.track) {
      if (existing.track.mediaStreamTrack.id === track.id) return;
      // Unpublish previous track of this SAME kind without touching other kinds
      await this.room.localParticipant.unpublishTrack(existing.track.mediaStreamTrack, false);
      this.published.delete(kind);
    }

    const opts = this.buildPublishOptions(kind);
    const pub = await this.room.localParticipant.publishTrack(track, opts);
    this.published.set(kind, pub);

    if (kind === 'movie-video') {
      await this.applyMovieQuality(this.movieQuality);
    }
  }

  async unpublishTrack(kind: MediaTrackKind): Promise<void> {
    this.localTracks.delete(kind);
    const existing = this.published.get(kind);
    if (!existing || !this.room) return;
    this.published.delete(kind);
    if (existing.track) {
      await this.room.localParticipant
        .unpublishTrack(existing.track.mediaStreamTrack, false)
        .catch(() => {});
    }
  }

  async applyMovieQuality(preset: VideoQualityPreset): Promise<void> {
    this.movieQuality = preset;
    const pub = this.published.get('movie-video');
    const sender = pub?.track?.sender;
    if (!sender) return;

    const spec = getQualitySpec(preset);
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      const trackSettings = pub.track?.mediaStreamTrack.getSettings();
      const srcHeight = trackSettings?.height ?? 1080;
      const scaleDown =
        spec.maxHeight && srcHeight > spec.maxHeight ? srcHeight / spec.maxHeight : 1;

      params.encodings = params.encodings.map((enc, idx) => ({
        ...enc,
        maxBitrate: idx === params.encodings.length - 1 ? spec.maxBitrate : Math.min(enc.maxBitrate ?? spec.maxBitrate, spec.maxBitrate),
        maxFramerate: spec.maxFramerate,
        scaleResolutionDownBy:
          idx === params.encodings.length - 1 ? Math.max(1, scaleDown) : enc.scaleResolutionDownBy,
      }));
      await sender.setParameters(params);
    } catch {
      // Some browsers restrict changing scaleResolutionDownBy on simulcast layers dynamically
    }
  }

  private async applyPriorityBandwidthControl(quality: ConnectionQuality): Promise<void> {
    // Priority: 1. Audio, 2. Movie Video, 3. Participant Camera
    // Reduce participant camera resolution/bitrate FIRST when network degrades
    const shouldThrottleCamera = quality === 'poor' || quality === 'fair';
    if (shouldThrottleCamera === this.lastCameraThrottle) return;
    this.lastCameraThrottle = shouldThrottleCamera;

    const camPub = this.published.get('camera-video');
    const camSender = camPub?.track?.sender;
    if (camSender) {
      try {
        const params = camSender.getParameters();
        if (params.encodings && params.encodings.length > 0) {
          params.encodings = params.encodings.map((enc) => ({
            ...enc,
            maxBitrate: shouldThrottleCamera ? 180_000 : 750_000,
            maxFramerate: shouldThrottleCamera ? 15 : 24,
            scaleResolutionDownBy: shouldThrottleCamera ? 2 : 1,
          }));
          await camSender.setParameters(params);
        }
      } catch {
        // ignore
      }
    }

    // Only lower auto movie video bitrate if connection is genuinely poor
    if (this.movieQuality === 'auto') {
      await this.applyMovieQuality(quality === 'poor' ? '480p' : 'auto');
      this.movieQuality = 'auto';
    }
  }

  private buildPublishOptions(kind: MediaTrackKind): TrackPublishOptions {
    const name = TRACK_NAMES[kind];
    switch (kind) {
      case 'movie-video': {
        const spec = getQualitySpec(this.movieQuality);
        return {
          name,
          source: Track.Source.Unknown,
          stream: 'synccinema-movie-stream',
          simulcast: true,
          videoEncoding: {
            maxBitrate: spec.maxBitrate,
            maxFramerate: spec.maxFramerate,
          },
          videoSimulcastLayers: [VideoPresets.h360, VideoPresets.h720],
        };
      }
      case 'movie-audio':
        return {
          name,
          source: Track.Source.Unknown,
          stream: 'synccinema-movie-stream',
          dtx: false,
          red: true,
          forceStereo: true,
          audioPreset: AudioPresets.musicHighQualityStereo,
        };
      case 'camera-video':
        return {
          name,
          source: Track.Source.Camera,
          stream: 'synccinema-call-stream',
          simulcast: true,
          videoEncoding: {
            maxBitrate: 750_000,
            maxFramerate: 24,
          },
          videoSimulcastLayers: [VideoPresets.h180, VideoPresets.h360],
        };
      case 'mic-audio':
        return {
          name,
          source: Track.Source.Microphone,
          stream: 'synccinema-call-stream',
          dtx: true,
          red: true,
          audioPreset: AudioPresets.speech,
        };
      case 'screen-video':
        return {
          name,
          source: Track.Source.ScreenShare,
          stream: 'synccinema-screen-stream',
          simulcast: true,
          screenShareEncoding: {
            maxBitrate: 4_000_000,
            maxFramerate: 30,
          },
        };
      case 'screen-audio':
        return {
          name,
          source: Track.Source.ScreenShareAudio,
          stream: 'synccinema-screen-stream',
          dtx: false,
          red: true,
          forceStereo: true,
          audioPreset: AudioPresets.musicHighQualityStereo,
        };
    }
  }

  private resolveKindFromPublication(
    pub: RemoteTrackPublication,
    trackKind: Track.Kind
  ): MediaTrackKind | null {
    if (pub.trackName && NAME_TO_KIND[pub.trackName]) {
      return NAME_TO_KIND[pub.trackName];
    }
    if (pub.source === Track.Source.Camera) return 'camera-video';
    if (pub.source === Track.Source.Microphone) return 'mic-audio';
    if (pub.source === Track.Source.ScreenShare) return 'screen-video';
    if (pub.source === Track.Source.ScreenShareAudio) return 'screen-audio';
    return trackKind === Track.Kind.Video ? 'movie-video' : 'movie-audio';
  }

  private startTelemetryPolling(): void {
    if (this.statsTimer !== null) clearInterval(this.statsTimer);
    let prevBytes = 0;
    let prevTs = Date.now();

    this.statsTimer = window.setInterval(async () => {
      if (!this.room || this.room.state !== ConnectionState.Connected) return;
      const quality = mapLiveKitQuality(this.room.localParticipant.connectionQuality);

      let totalBytes = 0;
      let rttMs = 0;
      let packetsLost = 0;
      let packetsTotal = 0;
      let resolution: string | undefined;

      // Inspect published or subscribed movie track stats via RTCRtpSender/Receiver
      const moviePub = this.published.get('movie-video');
      const sender = moviePub?.track?.sender;
      if (sender) {
        try {
          const stats = await sender.getStats();
          stats.forEach((report) => {
            if (report.type === 'outbound-rtp' && report.kind === 'video') {
              totalBytes += Number(report.bytesSent ?? 0);
              if (report.frameWidth && report.frameHeight) {
                resolution = `${report.frameWidth}x${report.frameHeight}`;
              }
            } else if (report.type === 'remote-inbound-rtp') {
              if (typeof report.roundTripTime === 'number') {
                rttMs = Math.round(report.roundTripTime * 1000);
              }
              packetsLost += Number(report.packetsLost ?? 0);
              packetsTotal += Number(report.packetsLost ?? 0) + 100;
            }
          });
        } catch {
          // ignore
        }
      } else {
        // Guest: check subscribed remote video track receiver stats
        for (const remote of this.room.remoteParticipants.values()) {
          for (const pub of remote.trackPublications.values()) {
            const receiver = pub.track?.receiver;
            if (!receiver) continue;
            try {
              const stats = await receiver.getStats();
              stats.forEach((report) => {
                if (report.type === 'inbound-rtp') {
                  totalBytes += Number(report.bytesReceived ?? 0);
                  packetsLost += Number(report.packetsLost ?? 0);
                  packetsTotal +=
                    Number(report.packetsReceived ?? 0) + Number(report.packetsLost ?? 0);
                  if (
                    report.kind === 'video' &&
                    report.frameWidth &&
                    report.frameHeight &&
                    pub.trackName === TRACK_NAMES['movie-video']
                  ) {
                    resolution = `${report.frameWidth}x${report.frameHeight}`;
                  }
                }
              });
            } catch {
              // ignore
            }
          }
        }
      }

      const now = Date.now();
      const dtSec = Math.max(0.5, (now - prevTs) / 1000);
      const bitrateKbps =
        prevBytes > 0 && totalBytes >= prevBytes
          ? Math.round(((totalBytes - prevBytes) * 8) / dtSec / 1000)
          : 0;
      prevBytes = totalBytes;
      prevTs = now;

      const packetLossPct =
        packetsTotal > 0 ? Number(((packetsLost / packetsTotal) * 100).toFixed(2)) : 0;

      this.callbacks.onTelemetry(quality, {
        rttMs,
        packetLossPct,
        bitrateKbps,
        videoResolution: resolution,
      });
    }, 2500);
  }

  async disconnect(): Promise<void> {
    if (this.statsTimer !== null) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    this.published.clear();
    this.localTracks.clear();
    if (this.room) {
      await this.room.disconnect(true);
      this.room = null;
    }
    this.callbacks.onConnectionStateChanged('disconnected');
  }
}

/**
 * Built-in Zero-Config Native WebRTC Peer-to-Peer Mesh Transport.
 * Uses explicit RTCRtpSender slots per MediaTrackKind + Socket.IO track-metadata exchange
 * so movie video, movie stereo audio, camera, mic, screen video, and screen audio
 * coexist simultaneously without ever replacing or muting each other.
 */
interface MeshPeerContext {
  remoteId: string;
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  pendingNegotiation: boolean;
  ignoreOffer: boolean;
  senders: Map<MediaTrackKind, RTCRtpSender>;
  remoteKindByMid: Map<string, MediaTrackKind>;
  remoteKindByTrackId: Map<string, MediaTrackKind>;
  remoteKindByStreamId: Map<string, Map<'video' | 'audio', MediaTrackKind>>;
  activeRemoteTracks: Map<MediaTrackKind, MediaStreamTrack>;
  pendingIceCandidates: RTCIceCandidateInit[];
  iceRestartTimer: number | null;
}

export class MeshWebRTCTransport implements MediaTransport {
  readonly mode: TransportMode = 'mesh';
  private callbacks: MediaTransportCallbacks;
  private socket: Socket | null = null;
  private roomId = '';
  private localId = '';
  private iceServers: IceServerConfig[] = [];

  private peers = new Map<string, MeshPeerContext>();
  private localTracks = new Map<MediaTrackKind, MediaStreamTrack>();
  private movieStream = new MediaStream();
  private callStream = new MediaStream();
  private screenStream = new MediaStream();
  private movieQuality: VideoQualityPreset = 'auto';
  private statsTimer: number | null = null;
  private signalListener: ((payload: WebRTCSignalPayload) => void) | null = null;
  private lastCameraThrottle = false;

  constructor(callbacks: MediaTransportCallbacks) {
    this.callbacks = callbacks;
  }

  async connect(params: MediaTransportConnectParams): Promise<void> {
    this.roomId = params.roomId;
    this.localId = params.participantId;
    this.socket = params.socket;
    this.callbacks.onConnectionStateChanged('connecting');

    // Buffer any early offers/ICE candidates that arrive from existing peers while we fetch ICE servers!
    const earlySignals: WebRTCSignalPayload[] = [];
    let readyForSignals = false;

    this.signalListener = (payload: WebRTCSignalPayload) => {
      if (!readyForSignals) {
        earlySignals.push(payload);
        return;
      }
      void this.handleSignal(payload);
    };
    this.socket.on('webrtc:signal', this.signalListener);

    try {
      const iceRes = await fetchIceServers(params.participantId);
      this.iceServers = iceRes.iceServers;
      this.callbacks.onTurnStatus?.(iceRes.turnConfigured);
    } catch {
      this.iceServers = [{ urls: ['stun:stun.l.google.com:19302'] }];
      this.callbacks.onTurnStatus?.(false);
    }

    readyForSignals = true;
    this.syncPeers(params.existingParticipantIds);

    while (earlySignals.length > 0) {
      const sig = earlySignals.shift();
      if (sig) {
        await this.handleSignal(sig);
      }
    }

    // Request negotiation from any peer whose initial offer may have fired before our transport mounted
    for (const peer of this.peers.values()) {
      if (peer.polite && !peer.pc.remoteDescription && this.localTracks.size === 0) {
        this.emitSignal({
          roomId: this.roomId,
          targetParticipantId: peer.remoteId,
          type: 'ice-restart-request',
        });
      }
    }

    this.callbacks.onConnectionStateChanged('connected');
    this.startTelemetryPolling();
  }

  syncPeers(participantIds: string[]): void {
    const remoteSet = new Set(participantIds.filter((id) => id !== this.localId));

    // Tear down peers that left
    for (const remoteId of [...this.peers.keys()]) {
      if (!remoteSet.has(remoteId)) {
        this.destroyPeer(remoteId);
      }
    }

    // Create connections for newly arrived peers
    for (const remoteId of remoteSet) {
      if (!this.peers.has(remoteId)) {
        this.createPeer(remoteId);
      }
    }
  }

  async publishTrack(kind: MediaTrackKind, track: MediaStreamTrack): Promise<void> {
    this.localTracks.set(kind, track);
    const groupStream = this.getStreamForKind(kind);

    for (const peer of this.peers.values()) {
      await this.attachLocalTrackToPeer(peer, kind, track, groupStream);
    }

    if (kind === 'movie-video') {
      await this.applyMovieQuality(this.movieQuality);
    }
  }

  async unpublishTrack(kind: MediaTrackKind): Promise<void> {
    this.localTracks.delete(kind);
    for (const peer of this.peers.values()) {
      const sender = peer.senders.get(kind);
      if (sender) {
        try {
          peer.pc.removeTrack(sender);
        } catch {
          // ignore
        }
        peer.senders.delete(kind);
        this.sendTrackMetadata(peer);
      }
    }
  }

  async applyMovieQuality(preset: VideoQualityPreset): Promise<void> {
    this.movieQuality = preset;
    const spec = getQualitySpec(preset);
    const movieTrack = this.localTracks.get('movie-video');
    const srcHeight = movieTrack?.getSettings().height ?? 1080;
    const scaleDown =
      spec.maxHeight && srcHeight > spec.maxHeight ? Math.max(1, srcHeight / spec.maxHeight) : 1;

    for (const peer of this.peers.values()) {
      const sender = peer.senders.get('movie-video');
      if (!sender) continue;
      try {
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        params.encodings[0] = {
          ...params.encodings[0],
          maxBitrate: spec.maxBitrate,
          maxFramerate: spec.maxFramerate,
          scaleResolutionDownBy: scaleDown,
        };
        await sender.setParameters(params);
      } catch {
        // ignore unsupported browser fields
      }
    }
  }

  private getStreamForKind(kind: MediaTrackKind): MediaStream {
    if (kind === 'movie-video' || kind === 'movie-audio') return this.movieStream;
    if (kind === 'screen-video' || kind === 'screen-audio') return this.screenStream;
    return this.callStream;
  }

  private async negotiatePeer(ctx: MeshPeerContext): Promise<void> {
    if (ctx.pc.connectionState === 'closed') return;
    if (ctx.makingOffer || ctx.pc.signalingState !== 'stable') {
      ctx.pendingNegotiation = true;
      return;
    }
    try {
      ctx.makingOffer = true;
      ctx.pendingNegotiation = false;
      const offer = await ctx.pc.createOffer();
      if (offer.sdp) {
        offer.sdp = enhanceOpusStereoInSdp(offer.sdp);
      }
      await ctx.pc.setLocalDescription(offer);
      // Send metadata AFTER setLocalDescription so transceiver.mid values are populated!
      this.sendTrackMetadata(ctx);
      this.emitSignal({
        roomId: this.roomId,
        targetParticipantId: ctx.remoteId,
        type: 'offer',
        sdp: ctx.pc.localDescription ?? offer,
      });
    } catch (err) {
      this.callbacks.onError(
        'WEBRTC_NEGOTIATION_FAILED',
        err instanceof Error ? err.message : 'WebRTC negotiation failed.'
      );
    } finally {
      ctx.makingOffer = false;
    }
  }

  private createPeer(remoteId: string): MeshPeerContext {
    const pc = new RTCPeerConnection({
      iceServers: this.iceServers as RTCIceServer[],
      iceCandidatePoolSize: 4,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    });

    const ctx: MeshPeerContext = {
      remoteId,
      pc,
      polite: this.localId < remoteId,
      makingOffer: false,
      pendingNegotiation: false,
      ignoreOffer: false,
      senders: new Map(),
      remoteKindByMid: new Map(),
      remoteKindByTrackId: new Map(),
      remoteKindByStreamId: new Map(),
      activeRemoteTracks: new Map(),
      pendingIceCandidates: [],
      iceRestartTimer: null,
    };

    this.peers.set(remoteId, ctx);

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.emitSignal({
          roomId: this.roomId,
          targetParticipantId: remoteId,
          type: 'ice-candidate',
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.onnegotiationneeded = () => {
      void this.negotiatePeer(ctx);
    };

    pc.onsignalingstatechange = () => {
      if (pc.signalingState === 'stable' && ctx.pendingNegotiation && !ctx.makingOffer) {
        void this.negotiatePeer(ctx);
      }
    };

    pc.oniceconnectionstatechange = () => {
      const state = pc.iceConnectionState;
      if (state === 'connected' || state === 'completed') {
        if (ctx.iceRestartTimer !== null) {
          clearTimeout(ctx.iceRestartTimer);
          ctx.iceRestartTimer = null;
        }
        this.callbacks.onConnectionStateChanged('connected');
      } else if (state === 'disconnected') {
        this.callbacks.onConnectionStateChanged('reconnecting');
        if (ctx.iceRestartTimer === null) {
          ctx.iceRestartTimer = window.setTimeout(() => {
            ctx.iceRestartTimer = null;
            if (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed') {
              void this.triggerIceRestart(ctx);
            }
          }, 3500);
        }
      } else if (state === 'failed') {
        this.callbacks.onConnectionStateChanged('reconnecting');
        void this.triggerIceRestart(ctx);
      }
    };

    pc.ontrack = (event) => {
      const track = event.track;
      const stream = event.streams[0];
      const mid = event.transceiver?.mid ?? null;
      const kind = this.resolveRemoteTrackKind(ctx, track, stream?.id, mid);
      if (!kind) return;

      ctx.activeRemoteTracks.set(kind, track);
      this.callbacks.onRemoteTrackSubscribed(remoteId, kind, track);

      const handleRemoved = () => {
        if (ctx.activeRemoteTracks.get(kind)?.id === track.id) {
          ctx.activeRemoteTracks.delete(kind);
          this.callbacks.onRemoteTrackUnsubscribed(remoteId, kind);
        }
      };

      track.addEventListener('ended', handleRemoved);
      if (stream) {
        stream.addEventListener('removetrack', (ev) => {
          if (ev.track.id === track.id) handleRemoved();
        });
      }
    };

    // Attach all currently published local tracks for late joiners
    for (const [kind, track] of this.localTracks.entries()) {
      void this.attachLocalTrackToPeer(ctx, kind, track, this.getStreamForKind(kind));
    }

    // Ensure impolite peer kicks off an initial offer if tracks already exist or even if none exist yet
    if (!ctx.polite && this.localTracks.size === 0) {
      pc.createDataChannel('sync-keepalive');
    }

    return ctx;
  }

  private async attachLocalTrackToPeer(
    peer: MeshPeerContext,
    kind: MediaTrackKind,
    track: MediaStreamTrack,
    stream: MediaStream
  ): Promise<void> {
    const existingSender = peer.senders.get(kind);
    if (existingSender) {
      if (existingSender.track?.id === track.id) return;
      await existingSender.replaceTrack(track);
      this.sendTrackMetadata(peer);
      return;
    }

    const sender = peer.pc.addTrack(track, stream);
    peer.senders.set(kind, sender);
    this.sendTrackMetadata(peer);
  }

  private sendTrackMetadata(peer: MeshPeerContext): void {
    const entries: TrackMetadataEntry[] = [];
    for (const [kind, sender] of peer.senders.entries()) {
      if (!sender.track) continue;
      const stream = this.getStreamForKind(kind);
      const transceiver = peer.pc
        .getTransceivers()
        .find((t) => t.sender === sender);
      entries.push({
        trackId: sender.track.id,
        streamId: stream.id,
        kind,
        ownerId: this.localId,
        mid: transceiver?.mid ?? null,
      });
    }

    this.emitSignal({
      roomId: this.roomId,
      targetParticipantId: peer.remoteId,
      type: 'track-metadata',
      tracks: entries,
    });
  }

  private resolveRemoteTrackKind(
    peer: MeshPeerContext,
    track: MediaStreamTrack,
    streamId?: string,
    mid?: string | null
  ): MediaTrackKind | null {
    if (mid) {
      const byMid = peer.remoteKindByMid.get(mid);
      if (byMid) return byMid;
    }

    if (streamId) {
      const byStream = peer.remoteKindByStreamId.get(streamId);
      const mediaType = track.kind === 'video' ? 'video' : 'audio';
      const mapped = byStream?.get(mediaType);
      if (mapped) return mapped;
    }

    const direct = peer.remoteKindByTrackId.get(track.id);
    if (direct) return direct;

    // Fallback inference if metadata arrives slightly after ontrack
    return track.kind === 'video' ? 'camera-video' : 'mic-audio';
  }

  private async handleSignal(payload: WebRTCSignalPayload): Promise<void> {
    const fromId = payload.fromParticipantId;
    if (!fromId || fromId === this.localId) return;

    let peer = this.peers.get(fromId);
    if (!peer) {
      peer = this.createPeer(fromId);
    }

    if (payload.type === 'track-metadata' && Array.isArray(payload.tracks)) {
      const incomingKinds = new Set<MediaTrackKind>();

      for (const entry of payload.tracks) {
        incomingKinds.add(entry.kind);
        peer.remoteKindByTrackId.set(entry.trackId, entry.kind);
        if (entry.mid) {
          peer.remoteKindByMid.set(entry.mid, entry.kind);
        }
        let streamMap = peer.remoteKindByStreamId.get(entry.streamId);
        if (!streamMap) {
          streamMap = new Map();
          peer.remoteKindByStreamId.set(entry.streamId, streamMap);
        }
        const mediaType = entry.kind.endsWith('-video') ? 'video' : 'audio';
        streamMap.set(mediaType, entry.kind);
      }

      // Reconcile any active transceiver whose track arrived before its mid/metadata did
      for (const transceiver of peer.pc.getTransceivers()) {
        const track = transceiver.receiver.track;
        if (!track || track.readyState !== 'live') continue;
        if (
          transceiver.currentDirection !== 'recvonly' &&
          transceiver.currentDirection !== 'sendrecv'
        ) {
          continue;
        }
        const exactKind =
          (transceiver.mid ? peer.remoteKindByMid.get(transceiver.mid) : undefined) ??
          peer.remoteKindByTrackId.get(track.id);
        if (!exactKind || !incomingKinds.has(exactKind)) continue;

        const alreadyUnderExact = peer.activeRemoteTracks.get(exactKind)?.id === track.id;
        if (!alreadyUnderExact) {
          for (const [k, t] of [...peer.activeRemoteTracks.entries()]) {
            if (t.id === track.id && k !== exactKind) {
              peer.activeRemoteTracks.delete(k);
              this.callbacks.onRemoteTrackUnsubscribed(fromId, k);
            }
          }
          peer.activeRemoteTracks.set(exactKind, track);
          this.callbacks.onRemoteTrackSubscribed(fromId, exactKind, track);
        }
      }

      // Remove tracks whose MediaTrackKind is no longer published by the remote peer
      for (const [kind] of [...peer.activeRemoteTracks.entries()]) {
        if (!incomingKinds.has(kind)) {
          peer.activeRemoteTracks.delete(kind);
          this.callbacks.onRemoteTrackUnsubscribed(fromId, kind);
        }
      }
      return;
    }

    if (payload.type === 'ice-restart-request') {
      await this.triggerIceRestart(peer);
      return;
    }

    if (payload.type === 'offer' && payload.sdp) {
      const offerCollision =
        peer.makingOffer || peer.pc.signalingState !== 'stable';
      peer.ignoreOffer = !peer.polite && offerCollision;
      if (peer.ignoreOffer) return;

      if (offerCollision && peer.senders.size > 0) {
        peer.pendingNegotiation = true;
      }

      try {
        await peer.pc.setRemoteDescription(payload.sdp);
        await this.flushPendingIce(peer);
        const answer = await peer.pc.createAnswer();
        if (answer.sdp) {
          answer.sdp = enhanceOpusStereoInSdp(answer.sdp);
        }
        await peer.pc.setLocalDescription(answer);
        this.sendTrackMetadata(peer);
        this.emitSignal({
          roomId: this.roomId,
          targetParticipantId: fromId,
          type: 'answer',
          sdp: peer.pc.localDescription ?? answer,
        });

        // If any local sender wasn't covered by the remote offer's m-lines (e.g. receive-only late joiner), re-offer now
        const hasUnnegotiatedSender = [...peer.senders.values()].some((sender) => {
          const t = peer.pc.getTransceivers().find((tr) => tr.sender === sender);
          return !t || (t.currentDirection !== 'sendonly' && t.currentDirection !== 'sendrecv');
        });
        if ((peer.pendingNegotiation || hasUnnegotiatedSender) && peer.pc.signalingState === 'stable') {
          void this.negotiatePeer(peer);
        }
      } catch (err) {
        this.callbacks.onError(
          'WEBRTC_ANSWER_FAILED',
          err instanceof Error ? err.message : 'Failed to answer peer offer.'
        );
      }
      return;
    }

    if (payload.type === 'answer' && payload.sdp) {
      if (peer.pc.signalingState !== 'have-local-offer') return;
      try {
        await peer.pc.setRemoteDescription(payload.sdp);
        await this.flushPendingIce(peer);
      } catch {
        // ignore race
      }
      return;
    }

    if (payload.type === 'ice-candidate' && payload.candidate) {
      try {
        if (peer.pc.remoteDescription) {
          await peer.pc.addIceCandidate(payload.candidate);
        } else {
          peer.pendingIceCandidates.push(payload.candidate);
        }
      } catch {
        if (!peer.ignoreOffer) {
          // Non-fatal candidate race
        }
      }
    }
  }

  private async flushPendingIce(peer: MeshPeerContext): Promise<void> {
    while (peer.pendingIceCandidates.length > 0) {
      const cand = peer.pendingIceCandidates.shift();
      if (cand) {
        await peer.pc.addIceCandidate(cand).catch(() => {});
      }
    }
  }

  private async triggerIceRestart(peer: MeshPeerContext): Promise<void> {
    if (peer.pc.connectionState === 'closed') return;
    if (peer.polite) {
      this.emitSignal({
        roomId: this.roomId,
        targetParticipantId: peer.remoteId,
        type: 'ice-restart-request',
      });
      return;
    }
    try {
      peer.makingOffer = true;
      const offer = await peer.pc.createOffer({ iceRestart: true });
      if (offer.sdp) offer.sdp = enhanceOpusStereoInSdp(offer.sdp);
      await peer.pc.setLocalDescription(offer);
      this.sendTrackMetadata(peer);
      this.emitSignal({
        roomId: this.roomId,
        targetParticipantId: peer.remoteId,
        type: 'offer',
        sdp: peer.pc.localDescription ?? offer,
      });
    } catch {
      this.callbacks.onError(
        'WEBRTC_ICE_FAILED',
        'Connection lost while traversing NAT/firewall. Check TURN server availability.'
      );
    } finally {
      peer.makingOffer = false;
    }
  }

  private async applyPriorityBandwidthControl(quality: ConnectionQuality): Promise<void> {
    const throttleCamera = quality === 'poor' || quality === 'fair';
    if (throttleCamera === this.lastCameraThrottle) return;
    this.lastCameraThrottle = throttleCamera;

    for (const peer of this.peers.values()) {
      const camSender = peer.senders.get('camera-video');
      if (!camSender) continue;
      try {
        const params = camSender.getParameters();
        if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
        params.encodings[0] = {
          ...params.encodings[0],
          maxBitrate: throttleCamera ? 180_000 : 750_000,
          maxFramerate: throttleCamera ? 15 : 24,
          scaleResolutionDownBy: throttleCamera ? 2 : 1,
        };
        await camSender.setParameters(params);
      } catch {
        // ignore
      }
    }

    if (this.movieQuality === 'auto') {
      await this.applyMovieQuality(quality === 'poor' ? '480p' : 'auto');
      this.movieQuality = 'auto';
    }
  }

  private startTelemetryPolling(): void {
    if (this.statsTimer !== null) clearInterval(this.statsTimer);
    let prevBytes = 0;
    let prevTs = Date.now();

    this.statsTimer = window.setInterval(async () => {
      if (this.peers.size === 0) {
        this.callbacks.onTelemetry('excellent', {
          rttMs: 0,
          packetLossPct: 0,
          bitrateKbps: 0,
        });
        return;
      }

      let rttSum = 0;
      let rttCount = 0;
      let packetsLost = 0;
      let packetsTotal = 0;
      let totalBytes = 0;
      let resolution: string | undefined;

      for (const peer of this.peers.values()) {
        try {
          const stats = await peer.pc.getStats();
          stats.forEach((report) => {
            if (report.type === 'candidate-pair' && report.state === 'succeeded') {
              if (typeof report.currentRoundTripTime === 'number') {
                rttSum += report.currentRoundTripTime * 1000;
                rttCount += 1;
              }
            } else if (report.type === 'inbound-rtp') {
              totalBytes += Number(report.bytesReceived ?? 0);
              packetsLost += Number(report.packetsLost ?? 0);
              packetsTotal +=
                Number(report.packetsReceived ?? 0) + Number(report.packetsLost ?? 0);
              if (report.kind === 'video' && report.frameWidth && report.frameHeight) {
                if (!resolution || Number(report.frameHeight) >= 360) {
                  resolution = `${report.frameWidth}x${report.frameHeight}`;
                }
              }
            } else if (report.type === 'outbound-rtp' && report.kind === 'video') {
              totalBytes += Number(report.bytesSent ?? 0);
              if (!resolution && report.frameWidth && report.frameHeight) {
                resolution = `${report.frameWidth}x${report.frameHeight}`;
              }
            }
          });
        } catch {
          // ignore closed peer
        }
      }

      const now = Date.now();
      const dtSec = Math.max(0.5, (now - prevTs) / 1000);
      const bitrateKbps =
        prevBytes > 0 && totalBytes >= prevBytes
          ? Math.round(((totalBytes - prevBytes) * 8) / dtSec / 1000)
          : 0;
      prevBytes = totalBytes;
      prevTs = now;

      const rttMs = rttCount > 0 ? Math.round(rttSum / rttCount) : 0;
      const packetLossPct =
        packetsTotal > 0 ? Number(((packetsLost / packetsTotal) * 100).toFixed(2)) : 0;
      const quality = classifyStatsQuality(rttMs, packetLossPct);

      void this.applyPriorityBandwidthControl(quality);

      this.callbacks.onTelemetry(quality, {
        rttMs,
        packetLossPct,
        bitrateKbps,
        videoResolution: resolution,
      });
    }, 2500);
  }

  private emitSignal(payload: WebRTCSignalPayload): void {
    this.socket?.emit('webrtc:signal', payload);
  }

  private destroyPeer(remoteId: string): void {
    const peer = this.peers.get(remoteId);
    if (!peer) return;
    if (peer.iceRestartTimer !== null) {
      clearTimeout(peer.iceRestartTimer);
    }
    for (const kind of peer.activeRemoteTracks.keys()) {
      this.callbacks.onRemoteTrackUnsubscribed(remoteId, kind);
    }
    peer.pc.close();
    this.peers.delete(remoteId);
  }

  async disconnect(): Promise<void> {
    if (this.statsTimer !== null) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    if (this.socket && this.signalListener) {
      this.socket.off('webrtc:signal', this.signalListener);
      this.signalListener = null;
    }
    for (const remoteId of [...this.peers.keys()]) {
      this.destroyPeer(remoteId);
    }
    this.localTracks.clear();
    this.callbacks.onConnectionStateChanged('disconnected');
  }
}

export function createMediaTransport(
  mode: TransportMode,
  callbacks: MediaTransportCallbacks
): MediaTransport {
  return mode === 'livekit' ? new LiveKitTransport(callbacks) : new MeshWebRTCTransport(callbacks);
}
