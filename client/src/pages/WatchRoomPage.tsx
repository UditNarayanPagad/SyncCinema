import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  Check,
  Copy,
  Film,
  Info,
  Loader2,
  Lock,
  Mic,
  MicOff,
  Minimize2,
  Radio,
  RotateCcw,
  Share2,
  ShieldAlert,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import {
  type ChatMessage,
  type ConnectionQuality,
  type FloatingReaction,
  type LayoutMode,
  type MediaTrackKind,
  type MovieInfo,
  type ParticipantStats,
  type PlaybackState,
  type RoomSettings,
  type RoomSnapshot,
  type VideoQualityPreset,
} from '@shared/types';
import { AudioMixerPanel } from '../components/AudioMixerPanel';
import { ChatSidebar, type SidebarTab } from '../components/ChatSidebar';
import { CustomVideoPlayer } from '../components/CustomVideoPlayer';
import { FloatingParticipantDeck } from '../components/FloatingParticipantDeck';
import { MeetingControlBar } from '../components/MeetingControlBar';
import { QrCodeCard } from '../components/QrCodeCard';
import { SyncCinemaLogo } from '../components/SyncCinemaLogo';
import { VideoTile } from '../components/VideoTile';
import { getSocketUrl, uploadMediaForRelay } from '../lib/api';
import {
  AudioMixerEngine,
  type AudioMixerSettings,
  type AudioMixerTelemetry,
} from '../lib/audioMixer';
import { BackgroundBlurProcessor } from '../lib/backgroundBlur';
import {
  detectBrowserCapabilities,
  formatBytes,
  formatDuration,
  inspectLocalMovieFile,
  type LocalMovieInspection,
} from '../lib/capabilities';
import { ClockSyncClient, computeProjectedMovieTime } from '../lib/clockSync';
import { captureLocalMovieTracks } from '../lib/localMovieCapture';
import { createMediaTransport, type MediaTransport } from '../lib/mediaTransport';
import { saveRoomHistoryEntry } from '../lib/roomHistory';
import { startScreenShareCapture } from '../lib/screenShare';
import {
  convertSrtOrVttToWebVtt,
  DEFAULT_SUBTITLE_STYLE,
  type SubtitleStyle,
} from '../lib/subtitles';
import type { LobbyJoinConfig } from './PreJoinLobby';

interface WatchRoomPageProps {
  roomId: string;
  hostToken?: string;
  initialParticipantId?: string;
  joinConfig: LobbyJoinConfig;
  initialLocalMovie: LocalMovieInspection | null;
  onExitRoom: (reason?: string) => void;
}

interface ToastBanner {
  id: string;
  tone: 'info' | 'warning' | 'error' | 'success';
  message: string;
}

export function WatchRoomPage({
  roomId,
  hostToken,
  initialParticipantId,
  joinConfig,
  initialLocalMovie,
  onExitRoom,
}: WatchRoomPageProps) {
  const caps = useMemo(() => detectBrowserCapabilities(), []);

  // Room & signaling state
  const [connecting, setConnecting] = useState(true);
  const [waitingApproval, setWaitingApproval] = useState(false);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [localParticipantId, setLocalParticipantId] = useState<string>(initialParticipantId ?? '');
  const [connectionBanner, setConnectionBanner] = useState<string | null>(null);
  const [turnWarning, setTurnWarning] = useState(false);

  // Local media state
  const [micEnabled, setMicEnabled] = useState(joinConfig.micEnabled);
  const [camEnabled, setCamEnabled] = useState(joinConfig.camEnabled);
  const [backgroundBlur, setBackgroundBlur] = useState(joinConfig.backgroundBlur);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>(joinConfig.facingMode);
  const [selectedAudioInputId, setSelectedAudioInputId] = useState(joinConfig.audioInputId);
  const [selectedVideoInputId, setSelectedVideoInputId] = useState(joinConfig.videoInputId);
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [videoInputs, setVideoInputs] = useState<MediaDeviceInfo[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [handRaised, setHandRaised] = useState(false);

  // Active media tracks for rendering
  const [cameraTracks, setCameraTracks] = useState<Record<string, MediaStreamTrack | null>>({});
  const [remoteMovieVideoTrack, setRemoteMovieVideoTrack] = useState<MediaStreamTrack | null>(null);
  const [activeScreenVideoTrack, setActiveScreenVideoTrack] = useState<MediaStreamTrack | null>(null);
  const [localMovieInspection, setLocalMovieInspection] = useState<LocalMovieInspection | null>(
    initialLocalMovie
  );
  const [pendingRelayPrompt, setPendingRelayPrompt] = useState<LocalMovieInspection | null>(null);
  const [relayUploadProgress, setRelayUploadProgress] = useState<number | null>(null);

  // Audio mixer state
  const [mixerSettings, setMixerSettings] = useState<AudioMixerSettings>({
    masterVolume: 1,
    movieVolume: 0.85,
    voiceVolume: 1,
    screenAudioVolume: 0.85,
    autoDuckMovie: true,
    sinkDeviceId: joinConfig.audioOutputId || 'default',
    participantVolumes: {},
  });
  const [mixerTelemetry, setMixerTelemetry] = useState<AudioMixerTelemetry>({
    unlocked: false,
    movieAudioLevel: 0,
    screenAudioLevel: 0,
    speakingParticipantIds: [],
    echoWarning: false,
  });
  const [audioMixerOpen, setAudioMixerOpen] = useState(false);

  // Playback sync & subtitle state
  const [displayTimeSec, setDisplayTimeSec] = useState(0);
  const [syncDriftMs, setSyncDriftMs] = useState(0);
  const [rttMs, setRttMs] = useState(0);
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>(DEFAULT_SUBTITLE_STYLE);

  // UI layout, sidebar, modals, reactions, chat
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('cinema');
  const [theaterMode, setTheaterMode] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(
    () => typeof window !== 'undefined' && window.innerWidth >= 1024 && !caps.isMobile
  );
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('chat');
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [typingMap, setTypingMap] = useState<Record<string, string>>({});
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);
  const [pinnedParticipantId, setPinnedParticipantId] = useState<string | null>(null);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [toasts, setToasts] = useState<ToastBanner[]>([]);

  // Mutable engine refs
  const appContainerRef = useRef<HTMLDivElement | null>(null);
  const hostVideoRef = useRef<HTMLVideoElement | null>(null);
  const movieFileInputRef = useRef<HTMLInputElement | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const clockSyncRef = useRef<ClockSyncClient | null>(null);
  const transportRef = useRef<MediaTransport | null>(null);
  const audioMixerRef = useRef<AudioMixerEngine | null>(null);
  const blurProcRef = useRef<BackgroundBlurProcessor | null>(null);

  const rawMicTrackRef = useRef<MediaStreamTrack | null>(null);
  const rawCamTrackRef = useRef<MediaStreamTrack | null>(null);
  const publishedCamTrackRef = useRef<MediaStreamTrack | null>(null);
  const movieVideoTrackRef = useRef<MediaStreamTrack | null>(null);
  const movieAudioTrackRef = useRef<MediaStreamTrack | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const authTokenRef = useRef<string>('');
  const localParticipantIdRef = useRef<string>(initialParticipantId ?? '');
  const snapshotRef = useRef<RoomSnapshot | null>(null);
  const countdownTimerRef = useRef<number | null>(null);
  const sidebarOpenRef = useRef(sidebarOpen);
  const sidebarTabRef = useRef(sidebarTab);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const initialMoviePublishedRef = useRef(false);
  const localMovieCapturePendingRef = useRef<LocalMovieInspection | null>(null);

  sidebarOpenRef.current = sidebarOpen;
  sidebarTabRef.current = sidebarTab;
  snapshotRef.current = snapshot;

  const pushToast = useCallback(
    (tone: ToastBanner['tone'], message: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 5500);
    },
    []
  );

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setAudioInputs(devices.filter((d) => d.kind === 'audioinput'));
      setVideoInputs(devices.filter((d) => d.kind === 'videoinput'));
      setAudioOutputs(devices.filter((d) => d.kind === 'audiooutput'));
    } catch {
      // ignore
    }
  }, []);

  // Screen Wake Lock API so phones/laptops don't sleep mid-movie
  useEffect(() => {
    const requestWakeLock = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        };
        if (nav.wakeLock && document.visibilityState === 'visible') {
          wakeLockRef.current = await nav.wakeLock.request('screen');
        }
      } catch {
        // Optional browser feature
      }
    };
    void requestWakeLock();
    const onVis = () => {
      if (document.visibilityState === 'visible') void requestWakeLock();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      void wakeLockRef.current?.release().catch(() => {});
    };
  }, []);

  // Track browser fullscreen state on application container (keeps floating video tiles visible!)
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Apply authoritative playback state to Host local <video> OR FFmpeg relay <video>
  const applyPlaybackStateToVideo = useCallback(
    (playback: PlaybackState, reason?: string) => {
      const snap = snapshotRef.current;
      const clock = clockSyncRef.current;
      if (!snap || !clock) return;

      const amMovieOwner =
        snap.activePresenterId === localParticipantIdRef.current ||
        (snap.hostId === localParticipantIdRef.current && snap.activeShareMode === 'local-movie');

      const videoEl = hostVideoRef.current;
      const shouldDriveElement =
        (snap.activeShareMode === 'local-movie' && amMovieOwner && videoEl) ||
        (snap.activeShareMode === 'ffmpeg-relay' && videoEl);

      if (!shouldDriveElement || !videoEl) return;

      if (countdownTimerRef.current !== null) {
        clearTimeout(countdownTimerRef.current);
        countdownTimerRef.current = null;
      }

      const serverNow = clock.getServerNowMs();
      const targetTime = computeProjectedMovieTime(playback, serverNow, snap.movie?.duration);

      if (Math.abs(videoEl.playbackRate - playback.playbackRate) > 0.01) {
        videoEl.playbackRate = playback.playbackRate;
      }

      const driftSec = Math.abs(videoEl.currentTime - targetTime);
      if (reason === 'seek' || reason === 'movie-loaded' || reason === 'manual-resync' || driftSec > 0.28) {
        try {
          videoEl.currentTime = targetTime;
        } catch {
          // Video may still be loading metadata
        }
      }

      if (playback.countdownEndServerMs && playback.countdownEndServerMs > serverNow) {
        videoEl.pause();
        const delayMs = Math.max(0, playback.countdownEndServerMs - serverNow);
        countdownTimerRef.current = window.setTimeout(() => {
          countdownTimerRef.current = null;
          void audioMixerRef.current?.unlock();
          void videoEl.play().catch(() => {});
        }, delayMs);
        return;
      }

      if (playback.playing) {
        void audioMixerRef.current?.unlock();
        void videoEl.play().catch(() => {});
      } else {
        videoEl.pause();
      }
    },
    []
  );

  // Start / stop local microphone independently from movie audio
  const enableLocalMic = useCallback(
    async (deviceId: string) => {
      try {
        rawMicTrackRef.current?.stop();
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            ...(deviceId && deviceId !== 'default' ? { deviceId: { exact: deviceId } } : {}),
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        const track = stream.getAudioTracks()[0];
        rawMicTrackRef.current = track;
        audioMixerRef.current?.attachLocalMicForEchoCheck(track);
        await transportRef.current?.publishTrack('mic-audio', track);
        setMicEnabled(true);
        socketRef.current?.emit('participant:media-state', { micEnabled: true });
        void refreshDevices();
      } catch (err) {
        setMicEnabled(false);
        socketRef.current?.emit('participant:media-state', { micEnabled: false });
        pushToast(
          'error',
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Microphone permission denied. Movie audio will keep working normally.'
            : 'Could not access microphone on this device.'
        );
      }
    },
    [pushToast, refreshDevices]
  );

  const disableLocalMic = useCallback(async () => {
    await transportRef.current?.unpublishTrack('mic-audio');
    rawMicTrackRef.current?.stop();
    rawMicTrackRef.current = null;
    audioMixerRef.current?.attachLocalMicForEchoCheck(null);
    setMicEnabled(false);
    socketRef.current?.emit('participant:media-state', { micEnabled: false });
  }, []);

  // Start / stop local camera independently from movie video & screen share
  const enableLocalCamera = useCallback(
    async (deviceId: string, facing: 'user' | 'environment', useBlur: boolean) => {
      try {
        blurProcRef.current?.stop();
        rawCamTrackRef.current?.stop();

        const constraints: MediaTrackConstraints =
          deviceId && deviceId !== 'default'
            ? { deviceId: { exact: deviceId }, width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } }
            : { facingMode: facing, width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } };

        const stream = await navigator.mediaDevices.getUserMedia({ video: constraints });
        const rawTrack = stream.getVideoTracks()[0];
        rawCamTrackRef.current = rawTrack;

        let trackToPublish = rawTrack;
        if (useBlur && BackgroundBlurProcessor.isSupported()) {
          if (!blurProcRef.current) blurProcRef.current = new BackgroundBlurProcessor();
          trackToPublish = await blurProcRef.current.start(rawTrack);
        }

        publishedCamTrackRef.current = trackToPublish;
        await transportRef.current?.publishTrack('camera-video', trackToPublish);

        setCameraTracks((prev) => ({
          ...prev,
          [localParticipantIdRef.current]: trackToPublish,
        }));
        setCamEnabled(true);
        socketRef.current?.emit('participant:media-state', { camEnabled: true });
        void refreshDevices();
      } catch (err) {
        setCamEnabled(false);
        socketRef.current?.emit('participant:media-state', { camEnabled: false });
        pushToast(
          'error',
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Camera permission denied. You can still watch movies and use voice chat.'
            : 'Could not access camera on this device.'
        );
      }
    },
    [pushToast, refreshDevices]
  );

  const disableLocalCamera = useCallback(async () => {
    await transportRef.current?.unpublishTrack('camera-video');
    blurProcRef.current?.stop();
    rawCamTrackRef.current?.stop();
    rawCamTrackRef.current = null;
    publishedCamTrackRef.current = null;
    setCameraTracks((prev) => ({
      ...prev,
      [localParticipantIdRef.current]: null,
    }));
    setCamEnabled(false);
    socketRef.current?.emit('participant:media-state', { camEnabled: false });
  }, []);

  // Direct WebRTC capture & publishing of host's local movie (video + stereo audio)
  const publishLocalMovieFromElement = useCallback(
    async (inspection: LocalMovieInspection) => {
      const videoEl = hostVideoRef.current;
      const mixer = audioMixerRef.current;
      const transport = transportRef.current;
      if (!videoEl || !mixer || !transport) return;

      try {
        const captured = await captureLocalMovieTracks(
          videoEl,
          mixer,
          inspection.hasAudioTrack
        );

        movieVideoTrackRef.current = captured.videoTrack;
        movieAudioTrackRef.current = captured.audioTrack;

        await transport.publishTrack('movie-video', captured.videoTrack);
        if (captured.audioTrack) {
          await transport.publishTrack('movie-audio', captured.audioTrack);
        }

        if (captured.warning) {
          pushToast('warning', captured.warning);
        }

        const movieInfo: MovieInfo = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          title: inspection.title,
          duration: videoEl.duration || inspection.duration,
          width: videoEl.videoWidth || inspection.width,
          height: videoEl.videoHeight || inspection.height,
          fileSizeBytes: inspection.fileSizeBytes,
          format: inspection.format,
          hasAudioTrack: Boolean(captured.audioTrack && inspection.hasAudioTrack),
          audioChannels: inspection.audioChannels,
          sourceMode: 'webrtc-capture',
        };

        socketRef.current?.emit('movie:set', { movie: movieInfo }, (res?: { ok: boolean; error?: string }) => {
          if (res && !res.ok) {
            pushToast('error', res.error || 'Failed to announce movie to room.');
          } else {
            pushToast('success', `Streaming "${movieInfo.title}" with synchronized stereo audio.`);
          }
        });
      } catch (err) {
        pushToast(
          'error',
          err instanceof Error
            ? err.message
            : 'Unable to capture local movie video/audio for WebRTC streaming.'
        );
      }
    },
    [pushToast]
  );

  const handleLoadMovieInspection = useCallback(
    async (inspection: LocalMovieInspection, forceDirect = false) => {
      if (
        !forceDirect &&
        (!caps.canHostDirectStream || inspection.needsFfmpegTranscode || !inspection.hasAudioTrack)
      ) {
        setPendingRelayPrompt(inspection);
        return;
      }

      setPendingRelayPrompt(null);
      localMovieCapturePendingRef.current = inspection;
      setLocalMovieInspection(inspection);

      // If <video> already finished loading this exact objectUrl, capture immediately; otherwise wait for onLoadedMetadata/onLoadedData
      window.setTimeout(() => {
        const videoEl = hostVideoRef.current;
        if (
          videoEl &&
          localMovieCapturePendingRef.current?.objectUrl === inspection.objectUrl &&
          videoEl.currentSrc === inspection.objectUrl &&
          videoEl.readyState >= 1
        ) {
          const pending = localMovieCapturePendingRef.current;
          localMovieCapturePendingRef.current = null;
          void publishLocalMovieFromElement(pending);
        }
      }, 250);
    },
    [caps.canHostDirectStream, publishLocalMovieFromElement]
  );

  const handleConfirmFfmpegRelay = useCallback(async () => {
    const inspection = pendingRelayPrompt;
    if (!inspection) return;
    void audioMixerRef.current?.unlock();
    setRelayUploadProgress(1);
    try {
      const uploaded = await uploadMediaForRelay({
        roomId,
        participantId: localParticipantIdRef.current,
        participantAuthToken: authTokenRef.current,
        file: inspection.file,
        onProgress: (pct) => setRelayUploadProgress(pct),
      });

      const movieInfo: MovieInfo = {
        id: uploaded.sessionId,
        title: inspection.title,
        duration: uploaded.probe.duration || inspection.duration,
        width: uploaded.probe.width || inspection.width,
        height: uploaded.probe.height || inspection.height,
        fileSizeBytes: uploaded.sizeBytes,
        format: inspection.format,
        hasAudioTrack: uploaded.probe.hasAudioTrack,
        audioChannels: uploaded.probe.audioChannels,
        videoCodec: uploaded.probe.videoCodec,
        audioCodec: uploaded.probe.audioCodec ?? undefined,
        sourceMode: 'ffmpeg-relay',
        relaySessionId: uploaded.sessionId,
        relayUrl: uploaded.relayUrl,
      };

      setPendingRelayPrompt(null);
      setRelayUploadProgress(null);
      setLocalMovieInspection(null);

      socketRef.current?.emit('movie:set', { movie: movieInfo });
      pushToast(
        'success',
        `Loaded "${movieInfo.title}" via temporary FFmpeg transcode relay (deleted automatically when room closes).`
      );
    } catch (err) {
      setRelayUploadProgress(null);
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Temporary FFmpeg relay failed.'
      );
    }
  }, [pendingRelayPrompt, pushToast, roomId]);

  const handleMovieFilePicked = async (file: File | undefined) => {
    if (!file) return;
    try {
      const inspection = await inspectLocalMovieFile(file);
      await handleLoadMovieInspection(inspection);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to inspect selected movie.');
    }
  };

  // Stop local screen sharing cleanly WITHOUT touching camera, mic, or call!
  const stopLocalScreenShare = useCallback(async () => {
    await transportRef.current?.unpublishTrack('screen-video');
    await transportRef.current?.unpublishTrack('screen-audio');
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    setActiveScreenVideoTrack(null);
    socketRef.current?.emit('screen:stop');
  }, []);

  // Start / switch Google Meet-style screen sharing
  const handleStartScreenShare = useCallback(
    async (withAudio: boolean) => {
      try {
        const result = await startScreenShareCapture(withAudio);

        // Stop any previous screen capture tracks cleanly
        screenStreamRef.current?.getTracks().forEach((t) => t.stop());
        screenStreamRef.current = result.stream;

        await transportRef.current?.publishTrack('screen-video', result.videoTrack);
        if (result.audioTrack) {
          await transportRef.current?.publishTrack('screen-audio', result.audioTrack);
        } else {
          await transportRef.current?.unpublishTrack('screen-audio');
        }

        setActiveScreenVideoTrack(result.videoTrack);
        result.videoTrack.onended = () => {
          void stopLocalScreenShare();
        };

        socketRef.current?.emit(
          'screen:start',
          { hasAudio: result.hasAudio },
          (res?: { ok: boolean; error?: string }) => {
            if (res && !res.ok) {
              pushToast('error', res.error || 'Unable to start screen share.');
              void stopLocalScreenShare();
            } else {
              // Automatically ensure movie/presentation stage is prominent
              if (layoutMode === 'meet-grid') {
                setLayoutMode('cinema');
              }
            }
          }
        );

        if (result.audioInstruction) {
          pushToast('warning', result.audioInstruction);
        } else {
          pushToast(
            'success',
            result.hasAudio
              ? 'Screen sharing started with system/tab audio. Camera and mic remain live.'
              : 'Screen sharing started (video only). Camera and mic remain live.'
          );
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'NotAllowedError') {
          pushToast('info', 'Screen sharing canceled.');
        } else {
          pushToast(
            'error',
            err instanceof Error ? err.message : 'Screen sharing failed to start.'
          );
        }
      }
    },
    [layoutMode, pushToast, stopLocalScreenShare]
  );

  // Stop presenting (either screen share or local movie) while keeping video call live
  const handleStopPresenting = useCallback(async () => {
    const snap = snapshotRef.current;
    if (snap?.activeShareMode === 'screen-share') {
      await stopLocalScreenShare();
      pushToast('info', 'Stopped screen sharing. Video and voice call remain active.');
      return;
    }
    if (snap?.activeShareMode === 'local-movie' || snap?.activeShareMode === 'ffmpeg-relay') {
      await transportRef.current?.unpublishTrack('movie-video');
      await transportRef.current?.unpublishTrack('movie-audio');
      movieVideoTrackRef.current?.stop();
      movieVideoTrackRef.current = null;
      if (hostVideoRef.current) hostVideoRef.current.pause();
      setLocalMovieInspection(null);
      socketRef.current?.emit('movie:clear');
      pushToast('info', 'Stopped movie sharing. Video and voice call remain active.');
    }
  }, [pushToast, stopLocalScreenShare]);

  // Main lifecycle: Socket.IO + ClockSync + AudioMixer + MediaTransport
  useEffect(() => {
    let disposed = false;

    const mixer = new AudioMixerEngine();
    mixer.updateSettings(mixerSettings);
    audioMixerRef.current = mixer;
    const unsubMixer = mixer.subscribeTelemetry((t) => {
      setMixerTelemetry(t);
    });

    const socket = io(getSocketUrl(), {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
    });
    socketRef.current = socket;

    const clockSync = new ClockSyncClient(socket);
    clockSyncRef.current = clockSync;
    const unsubClock = clockSync.subscribe((sample) => {
      setRttMs(Math.round(sample.rttMs));
    });

    const performJoin = (approvalToken?: string) => {
      socket.emit(
        'room:join',
        {
          roomIdOrCode: roomId,
          displayName: joinConfig.displayName,
          avatarId: joinConfig.avatarId,
          password: joinConfig.password,
          hostToken,
          participantId: localParticipantIdRef.current || undefined,
          approvalToken,
          micEnabled: joinConfig.micEnabled,
          camEnabled: joinConfig.camEnabled,
        },
        async (res: {
          ok: boolean;
          status?: 'joined' | 'waiting-approval';
          code?: string;
          error?: string;
          participantId?: string;
          participantAuthToken?: string;
          snapshot?: RoomSnapshot;
        }) => {
          if (disposed) return;
          if (!res?.ok) {
            setConnecting(false);
            setFatalError(res?.error || 'Unable to join room.');
            return;
          }

          if (res.status === 'waiting-approval') {
            setConnecting(false);
            setWaitingApproval(true);
            return;
          }

          if (!res.snapshot || !res.participantId || !res.participantAuthToken) return;

          setWaitingApproval(false);
          setConnecting(false);
          setLocalParticipantId(res.participantId);
          localParticipantIdRef.current = res.participantId;
          authTokenRef.current = res.participantAuthToken;
          setSnapshot(res.snapshot);
          setMessages(res.snapshot.chatHistory);

          clockSync.startPeriodicSync(18_000);
          await refreshDevices();

          // Initialize unified MediaTransport (LiveKit SFU or Native Mesh WebRTC)
          if (!transportRef.current) {
            const transport = createMediaTransport(res.snapshot.transportMode, {
              onRemoteTrackSubscribed: (participantId: string, kind: MediaTrackKind, track: MediaStreamTrack) => {
                if (kind === 'movie-video') {
                  setRemoteMovieVideoTrack(track);
                } else if (kind === 'movie-audio') {
                  mixer.attachRemoteMovieAudio(track);
                } else if (kind === 'screen-video') {
                  setActiveScreenVideoTrack(track);
                } else if (kind === 'screen-audio') {
                  mixer.attachRemoteScreenAudio(track);
                } else if (kind === 'camera-video') {
                  setCameraTracks((prev) => ({ ...prev, [participantId]: track }));
                } else if (kind === 'mic-audio') {
                  mixer.attachParticipantVoice(participantId, track);
                }
              },
              onRemoteTrackUnsubscribed: (participantId: string, kind: MediaTrackKind) => {
                if (kind === 'movie-video') {
                  setRemoteMovieVideoTrack(null);
                } else if (kind === 'movie-audio') {
                  mixer.attachRemoteMovieAudio(null);
                } else if (kind === 'screen-video') {
                  setActiveScreenVideoTrack((cur) => (screenStreamRef.current ? cur : null));
                } else if (kind === 'screen-audio') {
                  mixer.attachRemoteScreenAudio(null);
                } else if (kind === 'camera-video') {
                  setCameraTracks((prev) => ({ ...prev, [participantId]: null }));
                } else if (kind === 'mic-audio') {
                  mixer.attachParticipantVoice(participantId, null);
                }
              },
              onConnectionStateChanged: (state) => {
                if (state === 'reconnecting') {
                  setConnectionBanner('Reconnecting media stream after network interruption…');
                } else if (state === 'connected') {
                  setConnectionBanner(null);
                } else if (state === 'disconnected') {
                  setConnectionBanner('Media transport disconnected.');
                }
              },
              onTelemetry: (quality: ConnectionQuality, stats: ParticipantStats) => {
                socket.emit('participant:media-state', {
                  connectionQuality: quality,
                  stats,
                });
                if (quality === 'poor') {
                  setConnectionBanner(
                    `Slow internet detected (${stats.rttMs}ms RTT, ${stats.packetLossPct}% loss). Prioritizing continuous audio & reducing camera resolution.`
                  );
                }
              },
              onTurnStatus: (turnConfigured) => {
                if (!turnConfigured && res.snapshot?.transportMode === 'mesh') {
                  setTurnWarning(true);
                }
              },
              onError: (_code, message) => {
                pushToast('error', message);
              },
            });

            transportRef.current = transport;
            try {
              await transport.connect({
                roomId: res.snapshot.roomId,
                participantId: res.participantId,
                participantAuthToken: res.participantAuthToken,
                socket,
                existingParticipantIds: res.snapshot.participants.map((p) => p.id),
              });
            } catch (err) {
              pushToast(
                'error',
                err instanceof Error ? err.message : 'Failed to establish WebRTC media connection.'
              );
            }

            // Enable camera / mic if user turned them on in Pre-Join Lobby
            if (joinConfig.micEnabled) {
              await enableLocalMic(joinConfig.audioInputId);
            }
            if (joinConfig.camEnabled) {
              await enableLocalCamera(
                joinConfig.videoInputId,
                joinConfig.facingMode,
                joinConfig.backgroundBlur
              );
            }

            // If host pre-selected a movie on CreateRoomPage, load it automatically
            if (initialLocalMovie && !initialMoviePublishedRef.current) {
              initialMoviePublishedRef.current = true;
              void handleLoadMovieInspection(initialLocalMovie);
            }
          }
        }
      );
    };

    socket.on('connect', () => {
      setConnectionBanner(null);
      performJoin();
    });

    socket.on('disconnect', () => {
      setConnectionBanner('Lost connection to signaling server. Reconnecting…');
    });

    socket.on(
      'room:join-decision',
      (payload: { approved: boolean; approvalToken?: string; reason?: string }) => {
        if (payload.approved && payload.approvalToken) {
          performJoin(payload.approvalToken);
        } else {
          setWaitingApproval(false);
          setFatalError(payload.reason || 'Your request to join was declined.');
        }
      }
    );

    socket.on('room:state', (snap: RoomSnapshot) => {
      setSnapshot(snap);
      transportRef.current?.syncPeers(snap.participants.map((p) => p.id));
    });

    socket.on('playback:state', (payload: { playback: PlaybackState; reason?: string }) => {
      setSnapshot((prev) => (prev ? { ...prev, playback: payload.playback } : prev));
      if (payload.reason === 'quality') {
        void transportRef.current?.applyMovieQuality(payload.playback.qualityPreset);
      }
      applyPlaybackStateToVideo(payload.playback, payload.reason);
    });

    socket.on(
      'playback:sync-tick',
      (tick: {
        currentTime: number;
        playing: boolean;
        playbackRate: number;
        serverTimeMs: number;
        sequence: number;
      }) => {
        const snap = snapshotRef.current;
        const clock = clockSyncRef.current;
        if (!snap || !clock) return;

        const serverNow = clock.getServerNowMs();
        const elapsedSinceTickSec = Math.max(0, (serverNow - tick.serverTimeMs) / 1000);
        const authoritativeNow =
          tick.currentTime + (tick.playing ? elapsedSinceTickSec * tick.playbackRate : 0);

        const localProjected = computeProjectedMovieTime(
          snap.playback,
          serverNow,
          snap.movie?.duration
        );
        const measuredDriftMs = Math.round((localProjected - authoritativeNow) * 1000);
        setSyncDriftMs(measuredDriftMs);

        // Update authoritative baseline smoothly so display time & subtitles lock tightly
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                playback: {
                  ...prev.playback,
                  currentTime: tick.currentTime,
                  playing: tick.playing,
                  playbackRate: tick.playbackRate,
                  updatedAtServerMs: tick.serverTimeMs,
                },
              }
            : prev
        );

        // If using FFmpeg HTTP relay mode on guest, directly correct `<video>.currentTime` drift > 300ms
        if (snap.activeShareMode === 'ffmpeg-relay') {
          const guestEl = document.getElementById('guest-movie-video') as HTMLVideoElement | null;
          if (guestEl) {
            const actualDriftMs = Math.round((guestEl.currentTime - authoritativeNow) * 1000);
            setSyncDriftMs(actualDriftMs);
            if (Math.abs(actualDriftMs) > 300) {
              guestEl.currentTime = authoritativeNow;
            }
            if (tick.playing && guestEl.paused) void guestEl.play().catch(() => {});
            if (!tick.playing && !guestEl.paused) guestEl.pause();
          }
        }
      }
    );

    socket.on('chat:message', (msg: ChatMessage) => {
      setMessages((prev) => [...prev.slice(-199), msg]);
      if (msg.type === 'user' && (!sidebarOpenRef.current || sidebarTabRef.current !== 'chat')) {
        setUnreadChatCount((c) => c + 1);
      }
    });

    socket.on('chat:message-updated', (updated: ChatMessage) => {
      setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    });

    socket.on('chat:cleared', (payload: { systemMessage: ChatMessage }) => {
      setMessages([payload.systemMessage]);
    });

    socket.on(
      'chat:typing',
      (payload: { participantId: string; displayName: string; typing: boolean }) => {
        setTypingMap((prev) => {
          const next = { ...prev };
          if (payload.typing) next[payload.participantId] = payload.displayName;
          else delete next[payload.participantId];
          return next;
        });
      }
    );

    socket.on('reaction:broadcast', (reaction: FloatingReaction) => {
      setReactions((prev) => [...prev.slice(-18), reaction]);
      window.setTimeout(() => {
        setReactions((prev) => prev.filter((r) => r.id !== reaction.id));
      }, 2800);
    });

    socket.on('room:join-request', (req: { displayName: string }) => {
      pushToast('info', `${req.displayName} is requesting to join. Review in People tab.`);
    });

    socket.on('presenter:request-received', (req: { displayName: string }) => {
      pushToast('info', `${req.displayName} requested permission to present.`);
    });

    socket.on('presenter:decision', (payload: { approved: boolean }) => {
      pushToast(
        payload.approved ? 'success' : 'warning',
        payload.approved
          ? 'The host granted you presenter permissions!'
          : 'The host declined your request to present.'
      );
    });

    socket.on('participant:host-muted', (payload: { muted: boolean }) => {
      if (payload.muted) {
        void disableLocalMic();
        pushToast(
          'warning',
          'Your microphone was muted by the host. Movie audio continues unaffected.'
        );
      } else {
        pushToast('info', 'The host allowed you to unmute your microphone again.');
      }
    });

    socket.on('host:disconnected', (payload: { message: string }) => {
      pushToast('warning', payload.message);
    });

    socket.on('room:kicked', (payload: { reason: string }) => {
      onExitRoom(payload.reason);
    });

    socket.on('room:ended', (payload: { reason: string }) => {
      onExitRoom(payload.reason);
    });

    return () => {
      disposed = true;
      if (countdownTimerRef.current !== null) clearTimeout(countdownTimerRef.current);
      unsubMixer();
      unsubClock();
      clockSync.stop();
      blurProcRef.current?.stop();
      rawMicTrackRef.current?.stop();
      rawCamTrackRef.current?.stop();
      movieVideoTrackRef.current?.stop();
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      void transportRef.current?.disconnect();
      transportRef.current = null;
      mixer.dispose();
      socket.emit('room:leave');
      socket.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId]);

  // Smooth 120ms timeline update loop + authoritative 1.5s host heartbeat
  useEffect(() => {
    const uiTick = window.setInterval(() => {
      const snap = snapshotRef.current;
      const clock = clockSyncRef.current;
      if (!snap || !snap.movie || !clock) {
        setDisplayTimeSec(0);
        return;
      }

      const amOwner =
        snap.activePresenterId === localParticipantIdRef.current ||
        (snap.hostId === localParticipantIdRef.current && snap.activeShareMode === 'local-movie');

      if (amOwner && hostVideoRef.current && snap.activeShareMode === 'local-movie') {
        setDisplayTimeSec(hostVideoRef.current.currentTime);
        setSyncDriftMs(0);
      } else {
        const projected = computeProjectedMovieTime(
          snap.playback,
          clock.getServerNowMs(),
          snap.movie.duration
        );
        setDisplayTimeSec(projected);
      }
    }, 120);

    const heartbeat = window.setInterval(() => {
      const snap = snapshotRef.current;
      const videoEl = hostVideoRef.current;
      if (!snap || !snap.movie || !videoEl) return;
      const amOwner =
        snap.activePresenterId === localParticipantIdRef.current ||
        snap.hostId === localParticipantIdRef.current;
      if (!amOwner || snap.activeShareMode !== 'local-movie') return;

      socketRef.current?.emit('playback:heartbeat', {
        currentTime: videoEl.currentTime,
        playing: !videoEl.paused,
        playbackRate: videoEl.playbackRate,
      });
    }, 1500);

    return () => {
      clearInterval(uiTick);
      clearInterval(heartbeat);
    };
  }, []);

  // Expose live read-only diagnostics on window for automated E2E verification
  useEffect(() => {
    const win = window as unknown as Record<string, unknown>;
    win.__SYNCCINEMA_DEBUG__ = () => {
      const snap = snapshotRef.current;
      const hostVid = hostVideoRef.current;
      const guestVid = document.getElementById('guest-movie-video') as HTMLVideoElement | null;
      const screenVid = document.getElementById('screen-share-video') as HTMLVideoElement | null;
      return {
        roomId: snap?.roomId ?? null,
        roomCode: snap?.roomCode ?? null,
        transportMode: snap?.transportMode ?? null,
        activeShareMode: snap?.activeShareMode ?? null,
        participantId: localParticipantIdRef.current,
        participantCount: snap?.participants.length ?? 0,
        movieTitle: snap?.movie?.title ?? null,
        playing: snap?.playback.playing ?? false,
        displayTimeSec,
        syncDriftMs,
        rttMs,
        micEnabled,
        camEnabled,
        audioUnlocked: mixerTelemetry.unlocked,
        movieAudioLevel: mixerTelemetry.movieAudioLevel,
        screenAudioLevel: mixerTelemetry.screenAudioLevel,
        movieVolume: mixerSettings.movieVolume,
        speakingParticipantIds: mixerTelemetry.speakingParticipantIds,
        hasRemoteMovieVideoTrack: Boolean(remoteMovieVideoTrack),
        hasActiveScreenVideoTrack: Boolean(activeScreenVideoTrack),
        cameraTrackParticipantIds: Object.entries(cameraTracks)
          .filter(([, t]) => Boolean(t))
          .map(([id]) => id),
        hostVideo: hostVid
          ? {
              readyState: hostVid.readyState,
              paused: hostVid.paused,
              currentTime: hostVid.currentTime,
              videoWidth: hostVid.videoWidth,
              videoHeight: hostVid.videoHeight,
            }
          : null,
        guestVideo: guestVid
          ? {
              readyState: guestVid.readyState,
              paused: guestVid.paused,
              videoWidth: guestVid.videoWidth,
              videoHeight: guestVid.videoHeight,
            }
          : null,
        screenVideo: screenVid
          ? {
              readyState: screenVid.readyState,
              paused: screenVid.paused,
              videoWidth: screenVid.videoWidth,
              videoHeight: screenVid.videoHeight,
            }
          : null,
        subtitleCount: snap?.subtitles.length ?? 0,
        messageCount: messages.length,
      };
    };
    return () => {
      delete win.__SYNCCINEMA_DEBUG__;
    };
  }, [
    displayTimeSec,
    syncDriftMs,
    rttMs,
    micEnabled,
    camEnabled,
    mixerTelemetry,
    mixerSettings.movieVolume,
    remoteMovieVideoTrack,
    activeScreenVideoTrack,
    cameraTracks,
    messages.length,
  ]);

  const localParticipant = snapshot?.participants.find((p) => p.id === localParticipantId) ?? null;
  const isHost = localParticipant?.role === 'host';
  const canPresent = Boolean(isHost || localParticipant?.canPresent);
  const isMovieOwner = Boolean(
    snapshot &&
      (snapshot.activePresenterId === localParticipantId ||
        (isHost && snapshot.activeShareMode === 'local-movie'))
  );
  const canControlPlayback = Boolean(
    isHost || isMovieOwner || snapshot?.settings.playbackControl === 'everyone'
  );

  const bufferingParticipants = useMemo(() => {
    if (!snapshot) return [];
    const ids = new Set(snapshot.playback.bufferingParticipantIds);
    return snapshot.participants.filter((p) => ids.has(p.id));
  }, [snapshot]);

  const updateMixerSettings = (patch: Partial<AudioMixerSettings>) => {
    setMixerSettings((prev) => {
      const next = { ...prev, ...patch };
      audioMixerRef.current?.updateSettings(patch);
      return next;
    });
  };

  const updateParticipantVolume = (pid: string, vol: number) => {
    setMixerSettings((prev) => ({
      ...prev,
      participantVolumes: { ...prev.participantVolumes, [pid]: vol },
    }));
    audioMixerRef.current?.setParticipantVolume(pid, vol);
  };

  const handleToggleFullscreen = async () => {
    const container = appContainerRef.current;
    if (!container) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await container.requestFullscreen();
      }
    } catch {
      // ignore if restricted
    }
  };

  const handleUploadSubtitleFile = async (file: File) => {
    try {
      const raw = await file.text();
      const vttContent = convertSrtOrVttToWebVtt(raw);
      const label = file.name.replace(/\.[^.]+$/, '');
      socketRef.current?.emit(
        'subtitle:upload',
        { label, language: 'en', vttContent },
        (res?: { ok: boolean; error?: string }) => {
          if (res && !res.ok) pushToast('error', res.error || 'Subtitle upload failed.');
          else pushToast('success', `Shared subtitles "${label}" with everyone.`);
        }
      );
    } catch {
      pushToast('error', 'Failed to read subtitle file.');
    }
  };

  const inviteUrl = `${window.location.origin}/room/${roomId}`;
  const handleCopyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopiedInvite(true);
      window.setTimeout(() => setCopiedInvite(false), 2000);
    } catch {
      // ignore
    }
  };

  // Persist room visit, host credentials, and last watched movie into History for 1-tap Rejoin
  useEffect(() => {
    if (!snapshot || !localParticipantId) return;
    saveRoomHistoryEntry({
      roomId: snapshot.roomId,
      roomCode: snapshot.roomCode,
      roomName: snapshot.settings.name,
      role: isHost ? 'host' : 'guest',
      hostToken: isHost ? hostToken : undefined,
      participantId: localParticipantId,
      lastMovieTitle: snapshot.movie?.title ?? undefined,
      hasPassword: snapshot.settings.hasPassword,
      lastActiveAt: Date.now(),
    });
  }, [
    snapshot?.roomId,
    snapshot?.roomCode,
    snapshot?.settings.name,
    snapshot?.settings.hasPassword,
    snapshot?.movie?.title,
    isHost,
    hostToken,
    localParticipantId,
  ]);

  if (fatalError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#09090B] px-5 text-center text-white">
        <div className="cinema-card max-w-md rounded-3xl p-8 space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-400">
            <ShieldAlert size={24} />
          </div>
          <h1 className="text-xl font-bold">Unable to Enter Watch Party</h1>
          <p className="text-sm text-zinc-400">{fatalError}</p>
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="cinema-btn-secondary flex-1"
            >
              <RotateCcw size={15} />
              Try Rejoin
            </button>
            <button
              type="button"
              onClick={() => onExitRoom()}
              className="cinema-btn-primary flex-1"
            >
              Return to Home
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (connecting || waitingApproval || !snapshot) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#09090B] px-5 text-center text-white">
        <Loader2 size={34} className="animate-spin text-[#8B5CF6]" />
        <h1 className="mt-4 text-lg font-semibold">
          {waitingApproval ? 'Waiting for Host Approval…' : 'Connecting to SyncCinema Room…'}
        </h1>
        <p className="mt-1.5 max-w-sm text-xs text-zinc-400">
          {waitingApproval
            ? 'The host has been notified. You will enter automatically once admitted.'
            : 'Establishing encrypted WebRTC media transport and clock synchronization.'}
        </p>
        <button
          type="button"
          onClick={() => onExitRoom()}
          className="cinema-btn-secondary mt-6 py-2 text-xs"
        >
          Cancel
        </button>
      </div>
    );
  }

  const orderedParticipants = [...snapshot.participants].sort((a, b) => {
    if (a.id === pinnedParticipantId) return -1;
    if (b.id === pinnedParticipantId) return 1;
    if (a.role === 'host') return -1;
    if (b.role === 'host') return 1;
    return a.joinedAt - b.joinedAt;
  });

  const isFullMode = layoutMode === 'full-mode';
  const isOverlayLayout =
    isFullMode ||
    layoutMode === 'fullscreen-movie' ||
    layoutMode === 'couple' ||
    layoutMode === 'floating-video' ||
    isFullscreen;

  const playerNode = (
    <CustomVideoPlayer
      activeShareMode={snapshot.activeShareMode}
      activePresenterName={snapshot.activePresenterName}
      screenShareHasAudio={snapshot.screenShareHasAudio}
      movie={snapshot.movie}
      playback={snapshot.playback}
      displayTimeSec={displayTimeSec}
      isMovieOwner={isMovieOwner}
      canPresent={canPresent}
      canControlPlayback={canControlPlayback}
      isFullscreen={isFullscreen}
      isFullMode={isFullMode}
      theaterMode={theaterMode}
      supportsPiP={caps.supportsPiP}
      needsAudioUnlock={!mixerTelemetry.unlocked && snapshot.activeShareMode !== 'none'}
      syncDriftMs={syncDriftMs}
      rttMs={rttMs}
      bufferingParticipants={bufferingParticipants}
      movieVolume={mixerSettings.movieVolume}
      localMovieObjectUrl={localMovieInspection?.objectUrl ?? null}
      remoteMovieVideoTrack={remoteMovieVideoTrack}
      activeScreenVideoTrack={activeScreenVideoTrack}
      subtitles={snapshot.subtitles}
      activeSubtitleId={snapshot.activeSubtitleId}
      subtitleStyle={subtitleStyle}
      reactions={reactions}
      hostVideoRef={hostVideoRef}
      onUnlockAudio={() => void audioMixerRef.current?.unlock()}
      onPlay={() =>
        socketRef.current?.emit('playback:command', {
          type: 'play',
          currentTime: displayTimeSec,
        })
      }
      onPause={() =>
        socketRef.current?.emit('playback:command', {
          type: 'pause',
          currentTime: displayTimeSec,
        })
      }
      onSeek={(timeSec) => {
        if (
          isMovieOwner &&
          snapshot.activeShareMode === 'local-movie' &&
          hostVideoRef.current
        ) {
          try {
            hostVideoRef.current.currentTime = timeSec;
            setDisplayTimeSec(timeSec);
          } catch {
            // ignore
          }
        }
        socketRef.current?.emit('playback:command', {
          type: 'seek',
          currentTime: timeSec,
        });
      }}
      onCountdownStart={() =>
        socketRef.current?.emit('playback:command', {
          type: 'countdown',
          currentTime: displayTimeSec,
          countdownSeconds: 3,
        })
      }
      onResync={() => {
        void clockSyncRef.current?.calibrate(4);
        socketRef.current?.emit('playback:command', { type: 'resync-request' });
        pushToast('info', 'Resynchronized timeline with host clock.');
      }}
      onChangeRate={(rate) =>
        socketRef.current?.emit('playback:command', {
          type: 'rate',
          currentTime: displayTimeSec,
          playbackRate: rate,
        })
      }
      onChangeQuality={(preset: VideoQualityPreset) =>
        socketRef.current?.emit('playback:command', {
          type: 'quality',
          qualityPreset: preset,
        })
      }
      onChangeMovieVolume={(vol) => updateMixerSettings({ movieVolume: vol })}
      onToggleFullscreen={() => void handleToggleFullscreen()}
      onToggleFullMode={() => {
        setLayoutMode((cur) => {
          const next = cur === 'full-mode' ? 'cinema' : 'full-mode';
          if (next === 'full-mode') setSidebarOpen(false);
          return next;
        });
      }}
      onToggleTheater={() => {
        setTheaterMode((t) => {
          const next = !t;
          if (next) setSidebarOpen(false);
          return next;
        });
      }}
      onPickLocalMovie={() => {
        if (!canPresent) {
          pushToast('info', 'Ask the host for presenter permission first to share a movie.');
          return;
        }
        void audioMixerRef.current?.unlock();
        movieFileInputRef.current?.click();
      }}
      onRequestPresent={() => {
        socketRef.current?.emit('presenter:request');
        pushToast('info', 'Sent request to host for permission to share a movie or screen.');
      }}
      onUploadSubtitleFile={(f) => void handleUploadSubtitleFile(f)}
      onSelectSubtitle={(subtitleId) =>
        socketRef.current?.emit('subtitle:select', { subtitleId })
      }
      onChangeSubtitleStyle={(patch) =>
        setSubtitleStyle((prev) => ({ ...prev, ...patch }))
      }
      onLocalBufferingChange={(buffering) =>
        socketRef.current?.emit('participant:media-state', { isBuffering: buffering })
      }
      onHostVideoLoadedData={() => {
        const pending = localMovieCapturePendingRef.current;
        const videoEl = hostVideoRef.current;
        if (pending && videoEl && videoEl.currentSrc === pending.objectUrl && videoEl.readyState >= 1) {
          localMovieCapturePendingRef.current = null;
          void publishLocalMovieFromElement(pending);
        }
      }}
    >
      {/* Minimal floating call & exit pill inside edge-to-edge Full Mode */}
      {isFullMode && (
        <div
          id="full-mode-floating-bar"
          onClick={(e) => e.stopPropagation()}
          className="absolute left-1/2 top-3 z-30 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-black/70 border border-white/15 px-2.5 py-1.5 backdrop-blur-md shadow-cinema"
        >
          <button
            type="button"
            disabled={Boolean(localParticipant?.micMutedByHost)}
            onClick={() => {
              if (micEnabled) void disableLocalMic();
              else void enableLocalMic(selectedAudioInputId);
            }}
            className={`flex h-7 w-7 items-center justify-center rounded-full text-white transition-colors ${
              micEnabled ? 'bg-white/15 hover:bg-white/25' : 'bg-rose-600 hover:bg-rose-500'
            }`}
            title={micEnabled ? 'Mute mic' : 'Unmute mic'}
          >
            {micEnabled ? <Mic size={13} /> : <MicOff size={13} />}
          </button>
          <button
            type="button"
            onClick={() => {
              if (camEnabled) void disableLocalCamera();
              else void enableLocalCamera(selectedVideoInputId, facingMode, backgroundBlur);
            }}
            className={`flex h-7 w-7 items-center justify-center rounded-full text-white transition-colors ${
              camEnabled ? 'bg-white/15 hover:bg-white/25' : 'bg-rose-600 hover:bg-rose-500'
            }`}
            title={camEnabled ? 'Turn off camera' : 'Turn on camera'}
          >
            {camEnabled ? <Camera size={13} /> : <CameraOff size={13} />}
          </button>
          <div className="h-4 w-px bg-white/15" />
          <button
            id="exit-full-mode-btn"
            type="button"
            onClick={() => setLayoutMode('cinema')}
            className="inline-flex items-center gap-1 rounded-full bg-[#8B5CF6]/85 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#7C3AED]"
          >
            <Minimize2 size={12} />
            Exit Full Mode
          </button>
        </div>
      )}

      {isOverlayLayout && (
        <FloatingParticipantDeck
          participants={orderedParticipants}
          localParticipantId={localParticipantId}
          cameraTracks={cameraTracks}
          speakingIds={mixerTelemetry.speakingParticipantIds}
          pinnedParticipantId={pinnedParticipantId}
          mirrorLocal={facingMode === 'user'}
          coupleMode={layoutMode === 'couple'}
          fullMode={isFullMode}
          initialViewCount={isFullMode ? 1 : 2}
          onTogglePin={(pid) =>
            setPinnedParticipantId((cur) => (cur === pid ? null : pid))
          }
        />
      )}
    </CustomVideoPlayer>
  );

  return (
    <div
      ref={appContainerRef}
      className="flex h-[100dvh] w-screen flex-col overflow-hidden bg-[#09090B] text-white"
    >
      {/* Hidden local movie file picker for in-room Share/Change Movie */}
      <input
        ref={movieFileInputRef}
        id="room-movie-file-input"
        type="file"
        accept="video/*,.mp4,.webm,.mkv,.mov,.avi,.m4v"
        className="hidden"
        onChange={(e) => {
          void handleMovieFilePicked(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {/* Top Navigation Header (hidden in Full Mode / Fullscreen Movie mode) */}
      {!isFullscreen && !isFullMode && layoutMode !== 'fullscreen-movie' && (
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#0E0E12] px-3 py-2 sm:px-4 sm:py-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <SyncCinemaLogo size="sm" />
            <div className="hidden h-5 w-px bg-white/10 sm:block" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="truncate text-xs sm:text-sm font-semibold text-white">
                  {snapshot.settings.name}
                </h1>
                {snapshot.settings.locked && (
                  <Lock size={12} className="shrink-0 text-amber-400" />
                )}
              </div>
              <div className="flex items-center gap-1.5 whitespace-nowrap text-[10px] sm:text-[11px] text-zinc-400">
                <span className="font-mono">{snapshot.roomCode}</span>
                <span>·</span>
                <span className="inline-flex items-center gap-1">
                  <Radio size={10} className="text-emerald-400" />
                  {snapshot.transportMode === 'livekit' ? 'SFU' : 'Mesh'}
                </span>
                {rttMs > 0 && (
                  <>
                    <span className="hidden sm:inline">·</span>
                    <span className="hidden sm:inline font-mono">{rttMs}ms RTT</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              id="top-invite-btn"
              type="button"
              onClick={() => setInviteModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#8B5CF6]/15 border border-[#8B5CF6]/35 px-2.5 py-1.5 sm:px-3 text-xs font-semibold text-[#C4B5FD] transition-colors hover:bg-[#8B5CF6]/25"
            >
              <Share2 size={13} />
              Invite
            </button>
          </div>
        </header>
      )}

      {/* Connection / TURN / Network Banners */}
      {(connectionBanner || turnWarning) && !isFullMode && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 bg-amber-500/15 border-b border-amber-500/25 px-4 py-1.5 text-xs text-amber-200">
          <span className="flex items-center gap-2">
            <Wifi size={14} className="shrink-0" />
            {connectionBanner ||
              'TURN relay is not configured on this server. Cross-NAT connections behind strict firewalls require Coturn or LiveKit Cloud.'}
          </span>
          {turnWarning && !connectionBanner && (
            <button
              type="button"
              onClick={() => setTurnWarning(false)}
              className="text-amber-200/70 hover:text-white"
            >
              <X size={14} />
            </button>
          )}
        </div>
      )}

      {/* Main Stage + Multi-Layout Viewport + Collapsible Sidebar */}
      <div className="relative flex min-h-0 flex-1 flex-col lg:flex-row overflow-hidden">
        {/* Video Stage Area */}
        <div
          className={`flex min-h-0 flex-1 flex-col overflow-hidden ${
            isFullMode || isFullscreen ? 'p-0' : 'p-2 sm:p-3'
          }`}
        >
          {/* LAYOUT 1: CINEMA MODE (Default — Large ~75% movie + side/bottom participant strip) */}
          {layoutMode === 'cinema' && !isFullscreen && (
            <div className="flex h-full min-h-0 flex-col gap-3 xl:flex-row">
              <div className="min-h-[240px] flex-1">{playerNode}</div>
              <div className="flex shrink-0 gap-2 overflow-x-auto pb-1 xl:w-56 xl:flex-col xl:overflow-y-auto xl:pb-0">
                {orderedParticipants.map((p) => {
                  const isMe = p.id === localParticipantId;
                  return (
                    <VideoTile
                      key={p.id}
                      participant={p}
                      videoTrack={cameraTracks[p.id] ?? null}
                      isLocal={isMe}
                      mirrorVideo={isMe && facingMode === 'user'}
                      isPinned={pinnedParticipantId === p.id}
                      isSpeaking={mixerTelemetry.speakingParticipantIds.includes(p.id)}
                      onTogglePin={(pid) =>
                        setPinnedParticipantId((cur) => (cur === pid ? null : pid))
                      }
                      compact
                      className="aspect-video w-40 shrink-0 xl:w-full"
                    />
                  );
                })}
              </div>
            </div>
          )}

          {/* LAYOUT 2, 5, 6, FULL MODE: FULLSCREEN / FULL MODE / COUPLE / FLOATING VIDEO */}
          {isOverlayLayout && <div className="h-full min-h-0 w-full">{playerNode}</div>}

          {/* LAYOUT 3: GOOGLE MEET GRID MODE (Participant grid + Movie/Presentation tile) */}
          {layoutMode === 'meet-grid' && !isFullscreen && (
            <div className="flex h-full min-h-0 flex-col gap-3">
              {snapshot.activeShareMode !== 'none' && (
                <div className="min-h-[220px] flex-[3]">{playerNode}</div>
              )}
              <div
                className={`grid min-h-0 gap-2.5 overflow-y-auto ${
                  snapshot.activeShareMode !== 'none'
                    ? 'flex-[2] grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'
                    : orderedParticipants.length <= 2
                      ? 'flex-1 grid-cols-1 sm:grid-cols-2'
                      : 'flex-1 grid-cols-2 lg:grid-cols-3'
                }`}
              >
                {orderedParticipants.map((p) => {
                  const isMe = p.id === localParticipantId;
                  return (
                    <VideoTile
                      key={p.id}
                      participant={p}
                      videoTrack={cameraTracks[p.id] ?? null}
                      isLocal={isMe}
                      mirrorVideo={isMe && facingMode === 'user'}
                      isPinned={pinnedParticipantId === p.id}
                      isSpeaking={mixerTelemetry.speakingParticipantIds.includes(p.id)}
                      onTogglePin={(pid) =>
                        setPinnedParticipantId((cur) => (cur === pid ? null : pid))
                      }
                      className="min-h-[140px] h-full w-full"
                    />
                  );
                })}
              </div>
            </div>
          )}

          {/* LAYOUT 4: SIDE-BY-SIDE MODE */}
          {layoutMode === 'side-by-side' && !isFullscreen && (
            <div className="grid h-full min-h-0 grid-cols-1 gap-3 lg:grid-cols-12">
              <div className="min-h-[240px] lg:col-span-7">{playerNode}</div>
              <div className="grid min-h-0 grid-cols-2 gap-2.5 overflow-y-auto lg:col-span-5 content-start">
                {orderedParticipants.map((p) => {
                  const isMe = p.id === localParticipantId;
                  return (
                    <VideoTile
                      key={p.id}
                      participant={p}
                      videoTrack={cameraTracks[p.id] ?? null}
                      isLocal={isMe}
                      mirrorVideo={isMe && facingMode === 'user'}
                      isPinned={pinnedParticipantId === p.id}
                      isSpeaking={mixerTelemetry.speakingParticipantIds.includes(p.id)}
                      onTogglePin={(pid) =>
                        setPinnedParticipantId((cur) => (cur === pid ? null : pid))
                      }
                      className="aspect-video w-full"
                    />
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Collapsible Chat / People / Host Sidebar (hidden in Full Mode & Fullscreen) */}
        {sidebarOpen && !isFullscreen && !isFullMode && (
          <div className="h-[44vh] w-full shrink-0 lg:h-full lg:w-[340px]">
            <ChatSidebar
              activeTab={sidebarTab}
              onChangeTab={(tab) => {
                setSidebarTab(tab);
                if (tab === 'chat') setUnreadChatCount(0);
              }}
              onClose={() => setSidebarOpen(false)}
              isHost={isHost}
              localParticipantId={localParticipantId}
              settings={snapshot.settings}
              messages={messages}
              typingUsers={Object.values(typingMap)}
              participants={orderedParticipants}
              speakingIds={mixerTelemetry.speakingParticipantIds}
              pinnedParticipantId={pinnedParticipantId}
              pendingJoinRequests={snapshot.pendingJoinRequests}
              presenterRequests={snapshot.presenterRequests}
              onSendMessage={(text) =>
                socketRef.current?.emit('chat:send', { text }, (res?: { ok: boolean; error?: string }) => {
                  if (res && !res.ok) pushToast('error', res.error || 'Failed to send message.');
                })
              }
              onReactMessage={(messageId, emoji) =>
                socketRef.current?.emit('chat:react', { messageId, emoji })
              }
              onTyping={(typing) => socketRef.current?.emit('chat:typing', { typing })}
              onClearChat={() => socketRef.current?.emit('chat:clear')}
              onTogglePin={(pid) =>
                setPinnedParticipantId((cur) => (cur === pid ? null : pid))
              }
              onHostMuteParticipant={(targetParticipantId, muted) =>
                socketRef.current?.emit('host:mute-participant', {
                  targetParticipantId,
                  muted,
                })
              }
              onKickParticipant={(targetParticipantId) =>
                socketRef.current?.emit('room:kick', { targetParticipantId })
              }
              onApproveJoin={(requestId, approve) =>
                socketRef.current?.emit('room:approve-join', { requestId, approve })
              }
              onRespondPresenter={(participantId, approve) =>
                socketRef.current?.emit('presenter:respond', { participantId, approve })
              }
              onUpdateSettings={(patch: Partial<RoomSettings>) =>
                socketRef.current?.emit('room:update-settings', patch)
              }
              onChangeMovieClick={() => {
                void audioMixerRef.current?.unlock();
                movieFileInputRef.current?.click();
              }}
              onEndPartyForAll={() => socketRef.current?.emit('room:end')}
            />
          </div>
        )}
      </div>

      {/* Google Meet-Style Bottom Control Bar (hidden in Full Mode so movie fills 100% of screen) */}
      {!isFullMode && <MeetingControlBar
        micEnabled={micEnabled}
        micMutedByHost={Boolean(localParticipant?.micMutedByHost)}
        camEnabled={camEnabled}
        backgroundBlur={backgroundBlur}
        canPresent={canPresent}
        isSharingMovie={
          (snapshot.activeShareMode === 'local-movie' ||
            snapshot.activeShareMode === 'ffmpeg-relay') &&
          isMovieOwner
        }
        isSharingScreen={
          snapshot.activeShareMode === 'screen-share' &&
          snapshot.activePresenterId === localParticipantId
        }
        handRaised={handRaised}
        layoutMode={layoutMode}
        sidebarOpen={sidebarOpen}
        unreadChatCount={unreadChatCount}
        participantCount={snapshot.participants.length}
        pendingRequestCount={
          snapshot.pendingJoinRequests.length + snapshot.presenterRequests.length
        }
        isHost={isHost}
        isMobile={caps.isMobile}
        supportsDisplayMedia={caps.supportsDisplayMedia}
        audioInputs={audioInputs}
        videoInputs={videoInputs}
        selectedAudioInputId={selectedAudioInputId}
        selectedVideoInputId={selectedVideoInputId}
        onToggleMic={() => {
          if (micEnabled) void disableLocalMic();
          else void enableLocalMic(selectedAudioInputId);
        }}
        onToggleCam={() => {
          if (camEnabled) void disableLocalCamera();
          else void enableLocalCamera(selectedVideoInputId, facingMode, backgroundBlur);
        }}
        onSelectAudioInput={(id) => {
          setSelectedAudioInputId(id);
          if (micEnabled) void enableLocalMic(id);
        }}
        onSelectVideoInput={(id) => {
          setSelectedVideoInputId(id);
          if (camEnabled) void enableLocalCamera(id, facingMode, backgroundBlur);
        }}
        onToggleBlur={() => {
          const next = !backgroundBlur;
          setBackgroundBlur(next);
          if (camEnabled) void enableLocalCamera(selectedVideoInputId, facingMode, next);
        }}
        onFlipCamera={() => {
          const next = facingMode === 'user' ? 'environment' : 'user';
          setFacingMode(next);
          if (camEnabled) void enableLocalCamera('default', next, backgroundBlur);
        }}
        onShareMovie={() => {
          void audioMixerRef.current?.unlock();
          movieFileInputRef.current?.click();
        }}
        onShareScreen={(withAudio) => void handleStartScreenShare(withAudio)}
        onRequestPresent={() => {
          socketRef.current?.emit('presenter:request');
          pushToast('info', 'Sent request to host for presenter permission.');
        }}
        onStopPresenting={() => void handleStopPresenting()}
        onSendReaction={(emoji) => socketRef.current?.emit('reaction:send', { emoji })}
        onToggleHand={() => {
          const next = !handRaised;
          setHandRaised(next);
          socketRef.current?.emit('participant:media-state', { handRaised: next });
        }}
        onChangeLayout={(next) => {
          setLayoutMode(next);
          if (next === 'fullscreen-movie' || next === 'full-mode') setSidebarOpen(false);
        }}
        onOpenAudioMixer={() => setAudioMixerOpen(true)}
        onToggleParticipants={() => {
          if (sidebarOpen && sidebarTab === 'people') {
            setSidebarOpen(false);
          } else {
            setSidebarTab('people');
            setSidebarOpen(true);
          }
        }}
        onToggleChat={() => {
          if (sidebarOpen && sidebarTab === 'chat') {
            setSidebarOpen(false);
          } else {
            setSidebarTab('chat');
            setSidebarOpen(true);
            setUnreadChatCount(0);
          }
        }}
        onOpenSettings={() => setInviteModalOpen(true)}
        onLeaveRoom={() => {
          socketRef.current?.emit('room:leave');
          onExitRoom();
        }}
        onEndRoomForAll={() => {
          socketRef.current?.emit('room:end');
          onExitRoom('You ended the watch party for everyone.');
        }}
      />}

      {/* Audio Mixer Panel */}
      <AudioMixerPanel
        open={audioMixerOpen}
        onClose={() => setAudioMixerOpen(false)}
        settings={mixerSettings}
        telemetry={mixerTelemetry}
        participants={orderedParticipants}
        localParticipantId={localParticipantId}
        audioOutputs={audioOutputs}
        supportsSinkId={caps.supportsSinkId}
        onChangeSettings={updateMixerSettings}
        onChangeParticipantVolume={updateParticipantVolume}
      />

      {/* Invite Link, QR Code & Diagnostics Modal */}
      {inviteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-3xl bg-[#18181B] border border-white/10 p-6 shadow-cinema space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white">Room Invite &amp; Connection Info</h2>
              <button
                type="button"
                onClick={() => setInviteModalOpen(false)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid gap-5 sm:grid-cols-12 items-center">
              <div className="sm:col-span-7 space-y-3">
                <div>
                  <div className="text-xs text-zinc-400">Room Code</div>
                  <div className="font-mono text-xl font-bold tracking-wider text-white">
                    {snapshot.roomCode}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={inviteUrl}
                    className="cinema-input py-2 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopyInvite()}
                    className="cinema-btn-primary shrink-0 px-3 py-2 text-xs"
                  >
                    {copiedInvite ? <Check size={14} /> : <Copy size={14} />}
                    {copiedInvite ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>

              <div className="sm:col-span-5 flex flex-col items-center">
                <QrCodeCard value={inviteUrl} size={136} />
                <span className="mt-1.5 text-[11px] text-zinc-400">Scan on mobile</span>
              </div>
            </div>

            <div className="rounded-2xl bg-[#111114] border border-white/5 p-4 text-xs space-y-2 text-zinc-300">
              <div className="flex justify-between">
                <span className="text-zinc-400">Media Transport</span>
                <span className="font-mono font-medium">
                  {snapshot.transportMode === 'livekit' ? 'LiveKit WebRTC SFU' : 'WebRTC P2P Mesh'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Browser Capability</span>
                <span>{caps.canHostDirectStream ? 'Host + Guest Ready' : 'Guest / Relay Mode'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Network Latency (RTT)</span>
                <span className="font-mono">{rttMs} ms</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Measured Sync Drift</span>
                <span className="font-mono">{Math.abs(syncDriftMs)} ms</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Explicit Consent Modal for FFmpeg Transcode / Relay Fallback */}
      {pendingRelayPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-3xl bg-[#18181B] border border-amber-500/30 p-6 shadow-cinema space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400">
                <AlertTriangle size={22} />
              </div>
              <div>
                <h2 className="text-lg font-bold text-white">
                  Codec or Browser Compatibility Notice
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                  <strong>{pendingRelayPrompt.title}</strong> ({formatBytes(pendingRelayPrompt.fileSizeBytes)}
                  {pendingRelayPrompt.duration > 0 ? `, ${formatDuration(pendingRelayPrompt.duration)}` : ''})
                  cannot stream natively with full video &amp; audio in this browser:
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-[#111114] border border-white/10 p-3.5 text-xs text-amber-200 space-y-1.5">
              {!caps.canHostDirectStream && (
                <div>• This browser lacks direct <code>captureStream()</code> support.</div>
              )}
              {pendingRelayPrompt.error && <div>• {pendingRelayPrompt.error}</div>}
              {!pendingRelayPrompt.hasAudioTrack && (
                <div>
                  • No browser-decodable audio track detected (e.g. AC3/DTS audio in MKV/AVI).
                </div>
              )}
            </div>

            <p className="text-xs text-zinc-400">
              To ensure guests receive real moving video and stereo audio, SyncCinema can process
              this file through our temporary server-side <strong>FFmpeg transcode pipeline</strong>{' '}
              (converted on-the-fly to H.264 + stereo AAC). Your file is <strong>never permanently stored</strong>{' '}
              and is deleted automatically when you change movies or close the room.
            </p>

            {relayUploadProgress !== null && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs text-zinc-300">
                  <span>Preparing temporary FFmpeg relay…</span>
                  <span className="font-mono">{relayUploadProgress}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full bg-gradient-to-r from-[#8B5CF6] to-[#EC4899] transition-all"
                    style={{ width: `${relayUploadProgress}%` }}
                  />
                </div>
              </div>
            )}

            <div className="flex flex-col gap-2.5 sm:flex-row sm:justify-end pt-2">
              <button
                type="button"
                disabled={relayUploadProgress !== null}
                onClick={() => setPendingRelayPrompt(null)}
                className="cinema-btn-secondary py-2.5 text-xs"
              >
                Cancel
              </button>
              {caps.canHostDirectStream && pendingRelayPrompt.playableInBrowser && (
                <button
                  type="button"
                  disabled={relayUploadProgress !== null}
                  onClick={() => void handleLoadMovieInspection(pendingRelayPrompt, true)}
                  className="cinema-btn-secondary py-2.5 text-xs"
                >
                  <Film size={14} />
                  Stream Direct Anyway
                </button>
              )}
              <button
                type="button"
                disabled={relayUploadProgress !== null}
                onClick={() => void handleConfirmFfmpegRelay()}
                className="cinema-btn-primary py-2.5 text-xs"
              >
                <Upload size={14} />
                Use Temporary FFmpeg Relay
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Non-blocking Toast Notifications */}
      <div className="pointer-events-none fixed right-4 top-16 z-50 flex w-full max-w-sm flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-xs shadow-cinema backdrop-blur-md ${
              t.tone === 'error'
                ? 'border-rose-500/40 bg-rose-950/90 text-rose-100'
                : t.tone === 'warning'
                  ? 'border-amber-500/40 bg-amber-950/90 text-amber-100'
                  : t.tone === 'success'
                    ? 'border-emerald-500/40 bg-emerald-950/90 text-emerald-100'
                    : 'border-white/15 bg-[#18181B]/95 text-zinc-100'
            }`}
          >
            <Info size={15} className="mt-0.5 shrink-0" />
            <span className="flex-1 leading-relaxed">{t.message}</span>
            <button
              type="button"
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              className="text-white/60 hover:text-white"
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
