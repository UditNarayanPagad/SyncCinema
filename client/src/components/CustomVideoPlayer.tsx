import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Captions,
  FastForward,
  Film,
  Gauge,
  Loader2,
  Maximize,
  Minimize,
  Monitor,
  Pause,
  PictureInPicture2,
  Play,
  RectangleHorizontal,
  RefreshCw,
  Rewind,
  Settings2,
  Timer,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  type ActiveShareMode,
  type FloatingReaction,
  type MovieInfo,
  type Participant,
  type PlaybackState,
  type SubtitleTrack,
  type VideoQualityPreset,
} from '@shared/types';
import { formatDuration } from '../lib/capabilities';
import {
  getActiveSubtitleCues,
  parseWebVttCues,
  type SubtitleStyle,
} from '../lib/subtitles';

interface CustomVideoPlayerProps {
  activeShareMode: ActiveShareMode;
  activePresenterName: string | null;
  screenShareHasAudio: boolean;
  movie: MovieInfo | null;
  playback: PlaybackState;
  displayTimeSec: number;
  isMovieOwner: boolean;
  canPresent: boolean;
  canControlPlayback: boolean;
  isFullscreen: boolean;
  isFullMode?: boolean;
  theaterMode: boolean;
  supportsPiP: boolean;
  needsAudioUnlock: boolean;
  syncDriftMs: number;
  rttMs: number;
  bufferingParticipants: Participant[];
  movieVolume: number;
  localMovieObjectUrl: string | null;
  remoteMovieVideoTrack: MediaStreamTrack | null;
  activeScreenVideoTrack: MediaStreamTrack | null;
  subtitles: SubtitleTrack[];
  activeSubtitleId: string | null;
  subtitleStyle: SubtitleStyle;
  reactions: FloatingReaction[];
  hostVideoRef: React.RefObject<HTMLVideoElement | null>;
  onUnlockAudio: () => void;
  onPlay: () => void;
  onPause: () => void;
  onSeek: (timeSec: number) => void;
  onCountdownStart: () => void;
  onResync: () => void;
  onChangeRate: (rate: number) => void;
  onChangeQuality: (preset: VideoQualityPreset) => void;
  onChangeMovieVolume: (vol: number) => void;
  onToggleFullscreen: () => void;
  onToggleFullMode?: () => void;
  onToggleTheater: () => void;
  onPickLocalMovie: () => void;
  onRequestPresent: () => void;
  onUploadSubtitleFile: (file: File) => void;
  onSelectSubtitle: (subtitleId: string | null) => void;
  onChangeSubtitleStyle: (patch: Partial<SubtitleStyle>) => void;
  onLocalBufferingChange: (buffering: boolean) => void;
  onHostVideoLoadedData?: () => void;
  children?: React.ReactNode;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const QUALITY_OPTIONS: Array<{ id: VideoQualityPreset; label: string }> = [
  { id: 'auto', label: 'Auto (Adaptive)' },
  { id: '360p', label: '360p' },
  { id: '480p', label: '480p' },
  { id: '720p', label: '720p HD' },
  { id: '1080p', label: '1080p Full HD' },
  { id: 'original', label: 'Original' },
];

export function CustomVideoPlayer({
  activeShareMode,
  activePresenterName,
  screenShareHasAudio,
  movie,
  playback,
  displayTimeSec,
  isMovieOwner,
  canPresent,
  canControlPlayback,
  isFullscreen,
  isFullMode = false,
  theaterMode,
  supportsPiP,
  needsAudioUnlock,
  syncDriftMs,
  rttMs,
  bufferingParticipants,
  movieVolume,
  localMovieObjectUrl,
  remoteMovieVideoTrack,
  activeScreenVideoTrack,
  subtitles,
  activeSubtitleId,
  subtitleStyle,
  reactions,
  hostVideoRef,
  onUnlockAudio,
  onPlay,
  onPause,
  onSeek,
  onCountdownStart,
  onResync,
  onChangeRate,
  onChangeQuality,
  onChangeMovieVolume,
  onToggleFullscreen,
  onToggleFullMode,
  onToggleTheater,
  onPickLocalMovie,
  onRequestPresent,
  onUploadSubtitleFile,
  onSelectSubtitle,
  onChangeSubtitleStyle,
  onLocalBufferingChange,
  onHostVideoLoadedData,
  children,
}: CustomVideoPlayerProps) {
  const [controlsVisible, setControlsVisible] = useState(true);
  const [activePopover, setActivePopover] = useState<null | 'speed' | 'quality' | 'subtitles' | 'audio'>(null);
  const [prevVolume, setPrevVolume] = useState(0.85);
  const [seekFeedback, setSeekFeedback] = useState<null | 'back' | 'forward'>(null);
  const [countdownDisplay, setCountdownDisplay] = useState<number | null>(null);
  const [audioTrackLabels, setAudioTrackLabels] = useState<Array<{ idx: number; label: string; enabled: boolean }>>([]);

  const remoteMovieVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' } | null>(null);
  const subtitleFileInputRef = useRef<HTMLInputElement | null>(null);

  const isScreenMode = activeShareMode === 'screen-share';
  const isFfmpegRelay = activeShareMode === 'ffmpeg-relay' && Boolean(movie?.relayUrl);
  const isHostLocalMovie =
    activeShareMode === 'local-movie' && isMovieOwner && Boolean(localMovieObjectUrl);
  const isGuestLiveMovie = activeShareMode === 'local-movie' && !isMovieOwner;

  // Bind remote WebRTC movie video track cleanly (muted on <video>, audio plays via AudioMixerEngine!)
  useEffect(() => {
    const el = remoteMovieVideoRef.current;
    if (!el) return;
    if (isGuestLiveMovie && remoteMovieVideoTrack) {
      el.srcObject = new MediaStream([remoteMovieVideoTrack]);
      el.muted = true;
      void el.play().catch(() => {});
    } else if (!isFfmpegRelay) {
      el.srcObject = null;
    }
  }, [isGuestLiveMovie, isFfmpegRelay, remoteMovieVideoTrack]);

  // Bind FFmpeg relay URL on guests & host when in ffmpeg-relay mode
  useEffect(() => {
    const el = isMovieOwner ? hostVideoRef.current : remoteMovieVideoRef.current;
    if (!el || !isFfmpegRelay || !movie?.relayUrl) return;
    if (el.src !== movie.relayUrl) {
      el.srcObject = null;
      el.src = movie.relayUrl;
      el.load();
    }
  }, [isFfmpegRelay, isMovieOwner, movie?.relayUrl, hostVideoRef]);

  // Bind screen share video track cleanly
  useEffect(() => {
    const el = screenVideoRef.current;
    if (!el) return;
    if (isScreenMode && activeScreenVideoTrack) {
      el.srcObject = new MediaStream([activeScreenVideoTrack]);
      el.muted = true;
      void el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [isScreenMode, activeScreenVideoTrack]);

  // Synchronized countdown timer display
  useEffect(() => {
    if (!playback.countdownEndServerMs) {
      setCountdownDisplay(null);
      return;
    }
    const tick = () => {
      const remainingMs = (playback.countdownEndServerMs ?? 0) - Date.now();
      if (remainingMs <= 0) {
        setCountdownDisplay(null);
      } else {
        setCountdownDisplay(Math.ceil(remainingMs / 1000));
      }
    };
    tick();
    const id = window.setInterval(tick, 120);
    return () => clearInterval(id);
  }, [playback.countdownEndServerMs]);

  // Inspect multi-audio tracks on host <video> if supported by browser
  useEffect(() => {
    const el = hostVideoRef.current as
      | (HTMLVideoElement & {
          audioTracks?: ArrayLike<{ label?: string; language?: string; enabled: boolean }>;
        })
      | null;
    if (!el?.audioTracks || el.audioTracks.length <= 1) {
      setAudioTrackLabels([]);
      return;
    }
    const items: Array<{ idx: number; label: string; enabled: boolean }> = [];
    for (let i = 0; i < el.audioTracks.length; i += 1) {
      const t = el.audioTracks[i];
      items.push({
        idx: i,
        label: t.label || t.language || `Audio Track ${i + 1}`,
        enabled: t.enabled,
      });
    }
    setAudioTrackLabels(items);
  }, [localMovieObjectUrl, movie?.id, hostVideoRef]);

  // Auto-hide controls on mouse inactivity while playing
  const bumpControls = () => {
    setControlsVisible(true);
    if (hideTimerRef.current !== null) clearTimeout(hideTimerRef.current);
    if (playback.playing && !activePopover) {
      hideTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
      }, 3200);
    }
  };

  useEffect(() => {
    if (!playback.playing) {
      setControlsVisible(true);
      if (hideTimerRef.current !== null) clearTimeout(hideTimerRef.current);
    }
    return () => {
      if (hideTimerRef.current !== null) clearTimeout(hideTimerRef.current);
    };
  }, [playback.playing]);

  // Keyboard shortcuts (Space, F, M, Left, Right, Up, Down)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.code === 'Space') {
        if (!movie || !canControlPlayback || isScreenMode) return;
        e.preventDefault();
        if (playback.playing) onPause();
        else onPlay();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        onToggleFullscreen();
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        if (movieVolume > 0) {
          setPrevVolume(movieVolume);
          onChangeMovieVolume(0);
        } else {
          onChangeMovieVolume(prevVolume || 0.85);
        }
      } else if (e.key === 'ArrowLeft') {
        if (!movie || !canControlPlayback || isScreenMode) return;
        e.preventDefault();
        onSeek(Math.max(0, displayTimeSec - 10));
        flashSeek('back');
      } else if (e.key === 'ArrowRight') {
        if (!movie || !canControlPlayback || isScreenMode) return;
        e.preventDefault();
        const maxDur = movie.duration || displayTimeSec + 10;
        onSeek(Math.min(maxDur, displayTimeSec + 10));
        flashSeek('forward');
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        onChangeMovieVolume(Math.min(1, Number((movieVolume + 0.05).toFixed(2))));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        onChangeMovieVolume(Math.max(0, Number((movieVolume - 0.05).toFixed(2))));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    movie,
    canControlPlayback,
    isScreenMode,
    playback.playing,
    movieVolume,
    prevVolume,
    displayTimeSec,
    onPlay,
    onPause,
    onSeek,
    onToggleFullscreen,
    onChangeMovieVolume,
  ]);

  const flashSeek = (dir: 'back' | 'forward') => {
    setSeekFeedback(dir);
    window.setTimeout(() => setSeekFeedback(null), 550);
  };

  // Mobile double-tap left/right to seek ±10s
  const handleStageTap = (e: React.MouseEvent<HTMLDivElement>) => {
    bumpControls();
    if (!movie || !canControlPlayback || isScreenMode) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const side: 'left' | 'right' = e.clientX - rect.left < rect.width / 2 ? 'left' : 'right';
    const now = Date.now();
    if (lastTapRef.current && now - lastTapRef.current.time < 300 && lastTapRef.current.side === side) {
      lastTapRef.current = null;
      if (side === 'left') {
        onSeek(Math.max(0, displayTimeSec - 10));
        flashSeek('back');
      } else {
        const maxDur = movie.duration || displayTimeSec + 10;
        onSeek(Math.min(maxDur, displayTimeSec + 10));
        flashSeek('forward');
      }
    } else {
      lastTapRef.current = { time: now, side };
    }
  };

  const handleTogglePiP = async () => {
    const activeVideo = isScreenMode
      ? screenVideoRef.current
      : isHostLocalMovie
        ? hostVideoRef.current
        : remoteMovieVideoRef.current;
    if (!activeVideo) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (activeVideo.requestPictureInPicture) {
        await activeVideo.requestPictureInPicture();
      }
    } catch {
      // PiP unavailable
    }
  };

  const selectAudioTrack = (index: number) => {
    const el = hostVideoRef.current as
      | (HTMLVideoElement & {
          audioTracks?: ArrayLike<{ enabled: boolean }>;
        })
      | null;
    if (!el?.audioTracks) return;
    for (let i = 0; i < el.audioTracks.length; i += 1) {
      el.audioTracks[i].enabled = i === index;
    }
    setAudioTrackLabels((prev) =>
      prev.map((item) => ({ ...item, enabled: item.idx === index }))
    );
    setActivePopover(null);
  };

  // Subtitle cues synchronized to authoritative movie timeline (works for both local & live WebRTC!)
  const activeSubtitleTrack = useMemo(
    () => subtitles.find((s) => s.id === activeSubtitleId) ?? null,
    [subtitles, activeSubtitleId]
  );

  const parsedCues = useMemo(
    () => (activeSubtitleTrack ? parseWebVttCues(activeSubtitleTrack.vttContent) : []),
    [activeSubtitleTrack]
  );

  const visibleCues = useMemo(() => {
    if (!subtitleStyle.enabled || parsedCues.length === 0 || isScreenMode) return [];
    return getActiveSubtitleCues(parsedCues, displayTimeSec, subtitleStyle.delaySec);
  }, [subtitleStyle.enabled, subtitleStyle.delaySec, parsedCues, displayTimeSec, isScreenMode]);

  const duration = movie?.duration ?? 0;
  const progressPct = duration > 0 ? Math.min(100, (displayTimeSec / duration) * 100) : 0;

  const syncStatusLabel =
    Math.abs(syncDriftMs) <= 300
      ? `Synced · ${Math.round(Math.abs(syncDriftMs))}ms`
      : `Drift ${Math.round(Math.abs(syncDriftMs))}ms`;

  const syncBadgeColor =
    Math.abs(syncDriftMs) <= 300
      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
      : 'bg-amber-500/20 text-amber-200 border-amber-500/30';

  return (
    <div
      id="synccinema-player-stage"
      onMouseMove={bumpControls}
      onClick={handleStageTap}
      className={`relative flex h-full w-full items-center justify-center overflow-hidden bg-black select-none ${
        isFullMode || isFullscreen ? 'rounded-none border-0' : 'rounded-2xl border border-white/10'
      }`}
    >
      {/* Hidden subtitle file picker */}
      <input
        ref={subtitleFileInputRef}
        id="subtitle-file-input"
        type="file"
        accept=".srt,.vtt,text/vtt"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onUploadSubtitleFile(f);
          e.target.value = '';
        }}
      />

      {/* 1. Host local movie OR host FFmpeg relay <video> element (avoid display:none so mobile Chrome never suspends decoding!) */}
      {(localMovieObjectUrl || (isFfmpegRelay && isMovieOwner)) && (
        <video
          ref={hostVideoRef}
          id="host-movie-video"
          src={isFfmpegRelay ? movie?.relayUrl : localMovieObjectUrl ?? undefined}
          playsInline
          preload="auto"
          onLoadedMetadata={() => onHostVideoLoadedData?.()}
          onLoadedData={() => onHostVideoLoadedData?.()}
          onWaiting={() => onLocalBufferingChange(true)}
          onPlaying={() => onLocalBufferingChange(false)}
          className={
            isHostLocalMovie || (isFfmpegRelay && isMovieOwner)
              ? 'h-full w-full object-contain'
              : 'pointer-events-none absolute h-px w-px opacity-0'
          }
        />
      )}

      {/* 2. Guest live WebRTC movie OR FFmpeg relay <video> element */}
      {!isMovieOwner && (isGuestLiveMovie || isFfmpegRelay) && (
        <video
          ref={remoteMovieVideoRef}
          id="guest-movie-video"
          autoPlay
          playsInline
          muted={isGuestLiveMovie}
          onWaiting={() => onLocalBufferingChange(true)}
          onPlaying={() => onLocalBufferingChange(false)}
          className="h-full w-full object-contain"
        />
      )}

      {/* 3. Active Screen Share <video> element */}
      {isScreenMode && (
        <video
          ref={screenVideoRef}
          id="screen-share-video"
          autoPlay
          playsInline
          muted
          className="h-full w-full object-contain"
        />
      )}

      {/* Empty Stage when no movie or screen is active yet */}
      {activeShareMode === 'none' && (
        <div className="flex flex-col items-center justify-center px-6 text-center max-w-md">
          <div className="flex h-14 w-14 sm:h-16 sm:w-16 items-center justify-center rounded-3xl bg-[#8B5CF6]/15 border border-[#8B5CF6]/25 text-[#8B5CF6]">
            {localMovieObjectUrl ? (
              <Loader2 size={28} className="animate-spin" />
            ) : (
              <Film size={28} />
            )}
          </div>
          <h2 className="mt-4 text-lg sm:text-xl font-bold text-white">
            {localMovieObjectUrl ? 'Preparing Local Movie Stream…' : 'Cinema Stage Ready'}
          </h2>
          <p className="mt-2 text-xs sm:text-sm text-zinc-400">
            {localMovieObjectUrl
              ? 'Initializing synchronized video and stereo audio tracks…'
              : canPresent
                ? 'Select a locally downloaded movie from your device to stream directly to everyone in stereo audio.'
                : 'Waiting for the host to load a movie. Your video & voice call is already live!'}
          </p>
          {!localMovieObjectUrl &&
            (canPresent ? (
              <button
                id="stage-select-movie-btn"
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onPickLocalMovie();
                }}
                className="cinema-btn-primary mt-5"
              >
                <Upload size={16} />
                Select Local Movie
              </button>
            ) : (
              <button
                id="stage-request-present-btn"
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRequestPresent();
                }}
                className="cinema-btn-secondary mt-5 text-xs"
              >
                Request Permission to Share Movie
              </button>
            ))}
        </div>
      )}

      {/* Waiting for remote movie stream indicator */}
      {isGuestLiveMovie && !remoteMovieVideoTrack && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/70 backdrop-blur-xs">
          <Loader2 size={32} className="animate-spin text-[#8B5CF6]" />
          <p className="mt-3 text-sm font-medium text-white">
            Connecting to {activePresenterName || 'host'}’s movie stream…
          </p>
        </div>
      )}

      {/* Top Status Overlay (Sync Status / Screen Share Indicator / Buffering) */}
      <div
        className={`pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-wrap items-center justify-between gap-2 bg-gradient-to-b from-black/80 via-black/35 to-transparent px-4 py-3 transition-opacity duration-200 ${
          controlsVisible || !playback.playing ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {isScreenMode ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 px-3 py-1 text-xs font-semibold text-emerald-200 backdrop-blur-md">
              <Monitor size={13} />
              {activePresenterName || 'Presenter'} is sharing screen
              {screenShareHasAudio ? ' · Audio ON' : ' · Video only'}
            </span>
          ) : movie ? (
            <div className="flex items-center gap-2 min-w-0">
              <span className="truncate rounded-full bg-black/60 border border-white/10 px-3 py-1 text-xs font-medium text-white backdrop-blur-md">
                {movie.title}
              </span>
              <span className="hidden rounded-full bg-black/60 border border-white/10 px-2.5 py-1 font-mono text-[11px] text-zinc-300 sm:inline-flex">
                {movie.sourceMode === 'ffmpeg-relay' ? 'FFmpeg Relay' : 'Direct WebRTC'}
              </span>
            </div>
          ) : null}
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          {movie && !isScreenMode && (
            <>
              <span
                id="sync-status-badge"
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] font-medium backdrop-blur-md ${syncBadgeColor}`}
                title={`Network RTT: ${rttMs}ms`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                {syncStatusLabel}
              </span>
              <button
                id="player-resync-btn"
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onResync();
                }}
                className="inline-flex items-center gap-1 rounded-full bg-black/65 border border-white/15 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-black/85 hover:text-white"
                title="Manually resynchronize playback"
              >
                <RefreshCw size={11} />
                Resync
              </button>
            </>
          )}
        </div>
      </div>

      {/* Buffering Participant Banner */}
      {bufferingParticipants.length > 0 && (
        <div className="absolute left-1/2 top-14 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full bg-amber-500/20 border border-amber-500/40 px-4 py-1.5 text-xs font-medium text-amber-200 backdrop-blur-md">
          <Loader2 size={13} className="animate-spin" />
          {bufferingParticipants.map((p) => p.displayName).join(', ')} buffering…
        </div>
      )}

      {/* Synchronized Countdown Overlay */}
      <AnimatePresence>
        {countdownDisplay !== null && (
          <motion.div
            key={countdownDisplay}
            initial={{ scale: 0.6, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 1.4, opacity: 0 }}
            className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/40 backdrop-blur-xs"
          >
            <div className="flex h-28 w-28 items-center justify-center rounded-full bg-[#8B5CF6]/90 text-6xl font-extrabold text-white shadow-2xl">
              {countdownDisplay}
            </div>
            <p className="mt-3 text-sm font-medium text-white">Starting synchronized playback…</p>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Double-Tap Seek Feedback */}
      <AnimatePresence>
        {seekFeedback && (
          <motion.div
            initial={{ opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            className={`pointer-events-none absolute top-1/2 z-20 -translate-y-1/2 rounded-full bg-black/75 px-4 py-2 text-sm font-semibold text-white backdrop-blur-md ${
              seekFeedback === 'back' ? 'left-10' : 'right-10'
            }`}
          >
            {seekFeedback === 'back' ? '−10s' : '+10s'}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Autoplay / Audio Context Unlock Button */}
      {needsAudioUnlock && activeShareMode !== 'none' && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60 backdrop-blur-xs">
          <button
            id="unlock-audio-btn"
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onUnlockAudio();
            }}
            className="cinema-btn-primary rounded-full px-6 py-3.5 text-sm shadow-2xl"
          >
            <Volume2 size={18} />
            Click to Enable Movie &amp; Voice Audio
          </button>
        </div>
      )}

      {/* Synchronized Subtitle Overlay */}
      {visibleCues.length > 0 && (
        <div
          id="subtitle-overlay"
          className="pointer-events-none absolute inset-x-4 bottom-20 z-20 flex flex-col items-center text-center"
        >
          {visibleCues.map((cue, idx) => (
            <span
              key={`${cue.startSec}-${idx}`}
              style={{
                fontSize: `${subtitleStyle.fontSizePx}px`,
                color: subtitleStyle.textColor,
                backgroundColor: hexToRgba(
                  subtitleStyle.backgroundColor,
                  subtitleStyle.backgroundOpacity
                ),
              }}
              className="whitespace-pre-line rounded-lg px-3.5 py-1.5 font-medium leading-snug shadow-lg"
            >
              {cue.text}
            </span>
          ))}
        </div>
      )}

      {/* Floating Emoji Reactions Overlay */}
      <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
        <AnimatePresence>
          {reactions.map((r) => {
            const leftPct = 15 + (Math.abs(hashString(r.id)) % 70);
            return (
              <motion.div
                key={r.id}
                initial={{ opacity: 0, y: 0, scale: 0.6 }}
                animate={{ opacity: [0, 1, 1, 0], y: -260, scale: [0.7, 1.25, 1.05] }}
                exit={{ opacity: 0 }}
                transition={{ duration: 2.6, ease: 'easeOut' }}
                style={{ left: `${leftPct}%` }}
                className="absolute bottom-20 flex flex-col items-center"
              >
                <span className="text-4xl drop-shadow-lg">{r.emoji}</span>
                <span className="mt-0.5 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-zinc-200">
                  {r.senderName}
                </span>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      {/* Extra Layout Overlays (e.g., FloatingParticipantDeck in Fullscreen/Couple/Floating modes) */}
      {children}

      {/* Bottom Player Controls Bar */}
      {activeShareMode !== 'none' && (
        <div
          onClick={(e) => e.stopPropagation()}
          className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/70 to-transparent px-4 pb-3 pt-10 transition-opacity duration-200 ${
            controlsVisible || !playback.playing || activePopover ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {/* Timeline Scrubber (Movie modes only) */}
          {movie && !isScreenMode && (
            <div className="mb-2.5 flex items-center gap-3">
              <span id="player-current-time" className="w-12 font-mono text-[11px] text-zinc-300">
                {formatDuration(displayTimeSec)}
              </span>
              <div className="relative flex flex-1 items-center">
                <div className="pointer-events-none absolute inset-x-0 h-1.5 rounded-full bg-white/15 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-[#8B5CF6] to-[#EC4899]"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <input
                  id="player-seek-bar"
                  type="range"
                  min={0}
                  max={Math.max(1, duration)}
                  step={0.25}
                  value={Math.min(displayTimeSec, Math.max(1, duration))}
                  disabled={!canControlPlayback}
                  onInput={(e) => onSeek(Number((e.target as HTMLInputElement).value))}
                  onChange={(e) => onSeek(Number(e.target.value))}
                  className="cinema-slider relative z-10 w-full disabled:cursor-not-allowed"
                  aria-label="Seek movie timeline"
                />
              </div>
              <span id="player-total-duration" className="w-12 text-right font-mono text-[11px] text-zinc-400">
                {formatDuration(duration)}
              </span>
            </div>
          )}

          {/* Controls Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Left playback controls */}
            <div className="flex items-center gap-1.5 sm:gap-2">
              {movie && !isScreenMode && (
                <>
                  <button
                    id="player-play-pause-btn"
                    type="button"
                    disabled={!canControlPlayback}
                    onClick={() => (playback.playing ? onPause() : onPlay())}
                    className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 text-white transition-colors hover:bg-[#8B5CF6] disabled:opacity-45"
                    title={playback.playing ? 'Pause (Space)' : 'Play (Space)'}
                  >
                    {playback.playing ? <Pause size={17} /> : <Play size={17} />}
                  </button>

                  <button
                    id="player-rewind-btn"
                    type="button"
                    disabled={!canControlPlayback}
                    onClick={() => {
                      onSeek(Math.max(0, displayTimeSec - 10));
                      flashSeek('back');
                    }}
                    className="flex h-9 w-9 items-center justify-center rounded-xl text-zinc-200 hover:bg-white/10 disabled:opacity-40"
                    title="Rewind 10s (Left Arrow)"
                  >
                    <Rewind size={16} />
                  </button>

                  <button
                    id="player-forward-btn"
                    type="button"
                    disabled={!canControlPlayback}
                    onClick={() => {
                      onSeek(Math.min(duration || displayTimeSec + 10, displayTimeSec + 10));
                      flashSeek('forward');
                    }}
                    className="flex h-9 w-9 items-center justify-center rounded-xl text-zinc-200 hover:bg-white/10 disabled:opacity-40"
                    title="Forward 10s (Right Arrow)"
                  >
                    <FastForward size={16} />
                  </button>

                  {canControlPlayback && !playback.playing && (
                    <button
                      id="player-countdown-btn"
                      type="button"
                      onClick={onCountdownStart}
                      className="hidden h-9 items-center gap-1 rounded-xl bg-white/10 px-2.5 text-xs font-medium text-zinc-100 hover:bg-[#8B5CF6] sm:inline-flex"
                      title="Start with 3-2-1 countdown for everyone"
                    >
                      <Timer size={14} />
                      3-2-1
                    </button>
                  )}
                </>
              )}

              {/* Individual Personal Movie Volume */}
              <div className="ml-1 flex items-center gap-1.5">
                <button
                  id="player-mute-btn"
                  type="button"
                  onClick={() => {
                    if (movieVolume > 0) {
                      setPrevVolume(movieVolume);
                      onChangeMovieVolume(0);
                    } else {
                      onChangeMovieVolume(prevVolume || 0.85);
                    }
                  }}
                  className="flex h-9 w-9 items-center justify-center rounded-xl text-zinc-200 hover:bg-white/10"
                  title="Mute / Unmute movie audio (M)"
                >
                  {movieVolume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
                </button>
                <input
                  id="player-volume-slider"
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={movieVolume}
                  onChange={(e) => onChangeMovieVolume(Number(e.target.value))}
                  className="cinema-slider hidden w-20 sm:block"
                  aria-label="Personal movie volume"
                />
              </div>
            </div>

            {/* Right player controls */}
            <div className="relative flex items-center gap-1">
              {movie && !isScreenMode && (
                <>
                  {/* Subtitles Menu */}
                  <div className="relative">
                    <button
                      id="player-subtitles-btn"
                      type="button"
                      onClick={() =>
                        setActivePopover((p) => (p === 'subtitles' ? null : 'subtitles'))
                      }
                      className={`flex h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-medium transition-colors ${
                        activeSubtitleId && subtitleStyle.enabled
                          ? 'bg-[#8B5CF6]/25 text-[#C4B5FD]'
                          : 'text-zinc-200 hover:bg-white/10'
                      }`}
                      title="Subtitles (SRT / VTT)"
                    >
                      <Captions size={16} />
                    </button>

                    {activePopover === 'subtitles' && (
                      <div className="absolute bottom-full right-0 mb-2 w-72 rounded-2xl bg-[#18181B] border border-white/10 p-3.5 shadow-cinema space-y-3 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-white">Subtitles</span>
                          <button
                            type="button"
                            onClick={() => subtitleFileInputRef.current?.click()}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#8B5CF6]/20 px-2.5 py-1 text-[11px] font-medium text-[#C4B5FD] hover:bg-[#8B5CF6]/30"
                          >
                            <Upload size={12} />
                            Upload SRT/VTT
                          </button>
                        </div>

                        <div className="space-y-1">
                          <button
                            type="button"
                            onClick={() => onChangeSubtitleStyle({ enabled: false })}
                            className={`w-full rounded-lg px-2.5 py-1.5 text-left ${
                              !subtitleStyle.enabled
                                ? 'bg-[#8B5CF6]/25 text-white'
                                : 'text-zinc-300 hover:bg-white/5'
                            }`}
                          >
                            Off (Personal Toggle)
                          </button>
                          {subtitles.map((track) => (
                            <button
                              key={track.id}
                              type="button"
                              onClick={() => {
                                onSelectSubtitle(track.id);
                                onChangeSubtitleStyle({ enabled: true });
                              }}
                              className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left ${
                                activeSubtitleId === track.id && subtitleStyle.enabled
                                  ? 'bg-[#8B5CF6]/25 text-white'
                                  : 'text-zinc-300 hover:bg-white/5'
                              }`}
                            >
                              <span className="truncate">{track.label}</span>
                              <span className="text-[10px] text-zinc-400">{track.uploadedBy}</span>
                            </button>
                          ))}
                        </div>

                        <div className="space-y-2 border-t border-white/10 pt-2.5">
                          <div className="flex items-center justify-between">
                            <span className="text-zinc-400">Size: {subtitleStyle.fontSizePx}px</span>
                            <input
                              type="range"
                              min={14}
                              max={38}
                              value={subtitleStyle.fontSizePx}
                              onChange={(e) =>
                                onChangeSubtitleStyle({ fontSizePx: Number(e.target.value) })
                              }
                              className="cinema-slider w-28"
                            />
                          </div>

                          <div className="flex items-center justify-between">
                            <span className="text-zinc-400">
                              Delay: {subtitleStyle.delaySec >= 0 ? '+' : ''}
                              {subtitleStyle.delaySec.toFixed(1)}s
                            </span>
                            <input
                              type="range"
                              min={-5}
                              max={5}
                              step={0.1}
                              value={subtitleStyle.delaySec}
                              onChange={(e) =>
                                onChangeSubtitleStyle({ delaySec: Number(e.target.value) })
                              }
                              className="cinema-slider w-28"
                            />
                          </div>

                          <div className="flex items-center justify-between">
                            <span className="text-zinc-400">
                              Background: {Math.round(subtitleStyle.backgroundOpacity * 100)}%
                            </span>
                            <input
                              type="range"
                              min={0}
                              max={1}
                              step={0.05}
                              value={subtitleStyle.backgroundOpacity}
                              onChange={(e) =>
                                onChangeSubtitleStyle({
                                  backgroundOpacity: Number(e.target.value),
                                })
                              }
                              className="cinema-slider w-28"
                            />
                          </div>

                          <div className="flex items-center justify-between">
                            <span className="text-zinc-400">Color</span>
                            <div className="flex items-center gap-1.5">
                              {['#FFFFFF', '#FDE047', '#38BDF8', '#A7F3D0'].map((col) => (
                                <button
                                  key={col}
                                  type="button"
                                  onClick={() => onChangeSubtitleStyle({ textColor: col })}
                                  style={{ backgroundColor: col }}
                                  className={`h-5 w-5 rounded-full border ${
                                    subtitleStyle.textColor === col
                                      ? 'border-[#8B5CF6] scale-110'
                                      : 'border-white/20'
                                  }`}
                                />
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Multi-Audio Track Selector (shown ONLY if browser exposes > 1 track) */}
                  {audioTrackLabels.length > 1 && (
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setActivePopover((p) => (p === 'audio' ? null : 'audio'))}
                        className="flex h-9 items-center gap-1 rounded-xl px-2 text-xs text-zinc-200 hover:bg-white/10"
                        title="Movie audio tracks"
                      >
                        <Volume2 size={15} />
                        <span className="hidden sm:inline">Audio</span>
                      </button>
                      {activePopover === 'audio' && (
                        <div className="absolute bottom-full right-0 mb-2 w-48 rounded-2xl bg-[#18181B] border border-white/10 p-2 shadow-cinema space-y-1">
                          {audioTrackLabels.map((t) => (
                            <button
                              key={t.idx}
                              type="button"
                              onClick={() => selectAudioTrack(t.idx)}
                              className={`w-full rounded-xl px-2.5 py-1.5 text-left text-xs ${
                                t.enabled ? 'bg-[#8B5CF6]/25 text-white' : 'text-zinc-300 hover:bg-white/5'
                              }`}
                            >
                              {t.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Playback Speed */}
                  <div className="relative">
                    <button
                      type="button"
                      disabled={!canControlPlayback}
                      onClick={() => setActivePopover((p) => (p === 'speed' ? null : 'speed'))}
                      className="flex h-9 items-center gap-1 rounded-xl px-2 text-xs font-mono text-zinc-200 hover:bg-white/10 disabled:opacity-45"
                      title="Playback speed"
                    >
                      <Gauge size={14} />
                      {playback.playbackRate}x
                    </button>
                    {activePopover === 'speed' && (
                      <div className="absolute bottom-full right-0 mb-2 w-28 rounded-2xl bg-[#18181B] border border-white/10 p-1.5 shadow-cinema space-y-0.5">
                        {SPEED_OPTIONS.map((rate) => (
                          <button
                            key={rate}
                            type="button"
                            onClick={() => {
                              onChangeRate(rate);
                              setActivePopover(null);
                            }}
                            className={`w-full rounded-xl px-2.5 py-1.5 text-left font-mono text-xs ${
                              playback.playbackRate === rate
                                ? 'bg-[#8B5CF6]/25 text-white'
                                : 'text-zinc-300 hover:bg-white/5'
                            }`}
                          >
                            {rate}x
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Real Video Streaming Quality Controls (Host / Presenter changes actual WebRTC encoder bitrate & resolution scale) */}
                  {canControlPlayback && movie.sourceMode === 'webrtc-capture' && (
                    <div className="relative">
                      <button
                        id="player-quality-btn"
                        type="button"
                        onClick={() => setActivePopover((p) => (p === 'quality' ? null : 'quality'))}
                        className="flex h-9 items-center gap-1 rounded-xl px-2 text-xs text-zinc-200 hover:bg-white/10"
                        title="Stream quality (WebRTC bitrate & resolution)"
                      >
                        <Settings2 size={15} />
                        <span className="hidden sm:inline uppercase">{playback.qualityPreset}</span>
                      </button>
                      {activePopover === 'quality' && (
                        <div className="absolute bottom-full right-0 mb-2 w-44 rounded-2xl bg-[#18181B] border border-white/10 p-1.5 shadow-cinema space-y-0.5">
                          <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                            Stream Quality
                          </div>
                          {QUALITY_OPTIONS.map((q) => (
                            <button
                              key={q.id}
                              type="button"
                              onClick={() => {
                                onChangeQuality(q.id);
                                setActivePopover(null);
                              }}
                              className={`w-full rounded-xl px-2.5 py-1.5 text-left text-xs ${
                                playback.qualityPreset === q.id
                                  ? 'bg-[#8B5CF6]/25 text-white'
                                  : 'text-zinc-300 hover:bg-white/5'
                              }`}
                            >
                              {q.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}

              {/* Picture-in-Picture */}
              {supportsPiP && (
                <button
                  type="button"
                  onClick={() => void handleTogglePiP()}
                  className="hidden h-9 w-9 items-center justify-center rounded-xl text-zinc-200 hover:bg-white/10 sm:flex"
                  title="Picture-in-Picture"
                >
                  <PictureInPicture2 size={16} />
                </button>
              )}

              {/* 1-Tap Full Mode (Full Screen Movie + Only Front Person / 2 Videos) */}
              {onToggleFullMode && (
                <button
                  id="player-full-mode-btn"
                  type="button"
                  onClick={onToggleFullMode}
                  className={`flex h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-medium transition-colors ${
                    isFullMode
                      ? 'bg-[#8B5CF6] text-white'
                      : 'bg-white/10 text-zinc-100 hover:bg-white/20'
                  }`}
                  title={isFullMode ? 'Exit Full Mode' : 'Full Mode (movie fullscreen + 1–2 videos)'}
                >
                  <span>{isFullMode ? 'Exit Full' : 'Full Mode'}</span>
                </button>
              )}

              {/* Theater Mode */}
              <button
                type="button"
                onClick={onToggleTheater}
                className={`hidden h-9 w-9 items-center justify-center rounded-xl transition-colors sm:flex ${
                  theaterMode ? 'bg-[#8B5CF6]/30 text-[#C4B5FD]' : 'text-zinc-200 hover:bg-white/10'
                }`}
                title="Theater Mode"
              >
                <RectangleHorizontal size={16} />
              </button>

              {/* Application-level Fullscreen (preserves participant video overlays!) */}
              <button
                id="player-fullscreen-btn"
                type="button"
                onClick={onToggleFullscreen}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-zinc-200 hover:bg-white/10"
                title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
              >
                {isFullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = Number.parseInt(clean.slice(0, 2), 16) || 9;
  const g = Number.parseInt(clean.slice(2, 4), 16) || 9;
  const b = Number.parseInt(clean.slice(4, 6), 16) || 11;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) | 0;
  }
  return hash;
}
