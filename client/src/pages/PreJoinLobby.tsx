import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CameraOff,
  Loader2,
  Lock,
  Mic,
  MicOff,
  RefreshCw,
  Sparkles,
  Users,
  Volume2,
} from 'lucide-react';
import { AVATAR_OPTIONS, type RoomPublicInfo } from '@shared/types';
import { AvatarBadge } from '../components/AvatarBadge';
import { SyncCinemaLogo } from '../components/SyncCinemaLogo';
import { BackgroundBlurProcessor } from '../lib/backgroundBlur';
import { detectBrowserCapabilities } from '../lib/capabilities';

export interface LobbyJoinConfig {
  displayName: string;
  avatarId: string;
  password?: string;
  micEnabled: boolean;
  camEnabled: boolean;
  backgroundBlur: boolean;
  audioInputId: string;
  videoInputId: string;
  audioOutputId: string;
  facingMode: 'user' | 'environment';
}

interface PreJoinLobbyProps {
  roomInfo: RoomPublicInfo;
  isHost: boolean;
  displayName: string;
  avatarId: string;
  onChangeProfile: (name: string, avatarId: string) => void;
  onBack: () => void;
  onJoinNow: (config: LobbyJoinConfig) => void;
  waitingApproval?: boolean;
  joinError?: string | null;
}

export function PreJoinLobby({
  roomInfo,
  isHost,
  displayName,
  avatarId,
  onChangeProfile,
  onBack,
  onJoinNow,
  waitingApproval = false,
  joinError,
}: PreJoinLobbyProps) {
  // Microphone and camera are strictly OFF by default per requirement
  const [micEnabled, setMicEnabled] = useState(false);
  const [camEnabled, setCamEnabled] = useState(false);
  const [backgroundBlur, setBackgroundBlur] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [password, setPassword] = useState('');

  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [videoInputs, setVideoInputs] = useState<MediaDeviceInfo[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);

  const [audioInputId, setAudioInputId] = useState('default');
  const [videoInputId, setVideoInputId] = useState('default');
  const [audioOutputId, setAudioOutputId] = useState('default');

  const [micLevel, setMicLevel] = useState(0);
  const [deviceWarning, setDeviceWarning] = useState<string | null>(null);

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const rawCamTrackRef = useRef<MediaStreamTrack | null>(null);
  const rawMicTrackRef = useRef<MediaStreamTrack | null>(null);
  const blurProcRef = useRef<BackgroundBlurProcessor | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const meterTimerRef = useRef<number | null>(null);

  const caps = detectBrowserCapabilities();

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setAudioInputs(devices.filter((d) => d.kind === 'audioinput'));
      setVideoInputs(devices.filter((d) => d.kind === 'videoinput'));
      setAudioOutputs(devices.filter((d) => d.kind === 'audiooutput'));
    } catch {
      // Ignore if device enumeration restricted before permission
    }
  }, []);

  useEffect(() => {
    void refreshDevices();
  }, [refreshDevices]);

  // Camera preview management
  useEffect(() => {
    let cancelled = false;

    const cleanupCam = () => {
      blurProcRef.current?.stop();
      rawCamTrackRef.current?.stop();
      rawCamTrackRef.current = null;
      if (previewVideoRef.current) {
        previewVideoRef.current.srcObject = null;
      }
    };

    if (!camEnabled) {
      cleanupCam();
      return;
    }

    (async () => {
      try {
        setDeviceWarning(null);
        const videoConstraints: MediaTrackConstraints =
          videoInputId && videoInputId !== 'default'
            ? { deviceId: { exact: videoInputId }, width: { ideal: 1280 }, height: { ideal: 720 } }
            : { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } };

        const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const track = stream.getVideoTracks()[0];
        rawCamTrackRef.current = track;
        void refreshDevices();

        let displayTrack = track;
        if (backgroundBlur && BackgroundBlurProcessor.isSupported()) {
          if (!blurProcRef.current) blurProcRef.current = new BackgroundBlurProcessor();
          displayTrack = await blurProcRef.current.start(track);
        }

        if (!cancelled && previewVideoRef.current) {
          previewVideoRef.current.srcObject = new MediaStream([displayTrack]);
          await previewVideoRef.current.play().catch(() => {});
        }
      } catch (err) {
        if (!cancelled) {
          setCamEnabled(false);
          setDeviceWarning(
            err instanceof Error && err.name === 'NotAllowedError'
              ? 'Camera permission denied. You can still join and watch the movie without a camera.'
              : 'Camera is unavailable on this device. You can still join without video.'
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      cleanupCam();
    };
  }, [camEnabled, videoInputId, facingMode, backgroundBlur, refreshDevices]);

  // Microphone preview & live activity meter
  useEffect(() => {
    let cancelled = false;

    const cleanupMic = () => {
      if (meterTimerRef.current !== null) {
        clearInterval(meterTimerRef.current);
        meterTimerRef.current = null;
      }
      rawMicTrackRef.current?.stop();
      rawMicTrackRef.current = null;
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
      setMicLevel(0);
    };

    if (!micEnabled) {
      cleanupMic();
      return;
    }

    (async () => {
      try {
        setDeviceWarning(null);
        const audioConstraints: MediaTrackConstraints = {
          ...(audioInputId && audioInputId !== 'default' ? { deviceId: { exact: audioInputId } } : {}),
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        };
        const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        rawMicTrackRef.current = stream.getAudioTracks()[0];
        void refreshDevices();

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);

        const data = new Uint8Array(analyser.fftSize);
        meterTimerRef.current = window.setInterval(() => {
          analyser.getByteTimeDomainData(data);
          let sumSq = 0;
          for (let i = 0; i < data.length; i += 1) {
            const norm = (data[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.min(1, Math.sqrt(sumSq / data.length) * 3.5);
          setMicLevel(rms);
        }, 80);
      } catch (err) {
        if (!cancelled) {
          setMicEnabled(false);
          setDeviceWarning(
            err instanceof Error && err.name === 'NotAllowedError'
              ? 'Microphone permission denied. You can join muted and still hear the movie and friends.'
              : 'Microphone is unavailable on this device. You can still join without a mic.'
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      cleanupMic();
    };
  }, [micEnabled, audioInputId, refreshDevices]);

  const handleSubmitJoin = (e: React.FormEvent) => {
    e.preventDefault();
    // Stop preview tracks cleanly before handoff so the watch room owns fresh tracks
    blurProcRef.current?.stop();
    rawCamTrackRef.current?.stop();
    rawMicTrackRef.current?.stop();

    onJoinNow({
      displayName: displayName.trim() || 'Guest',
      avatarId,
      password: password.trim() || undefined,
      micEnabled,
      camEnabled,
      backgroundBlur,
      audioInputId,
      videoInputId,
      audioOutputId,
      facingMode,
    });
  };

  return (
    <div className="min-h-screen bg-[#09090B] text-white">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#18181B] px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-[#222227] hover:text-white"
        >
          <ArrowLeft size={15} />
          Leave Lobby
        </button>
        <SyncCinemaLogo size="sm" />
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/5 px-3 py-1.5 text-xs text-zinc-300">
          <Users size={13} className="text-[#8B5CF6]" />
          {roomInfo.participantCount} in room
        </span>
      </header>

      <main className="mx-auto max-w-6xl px-5 pb-16 pt-4 sm:px-8">
        <div className="grid gap-8 lg:grid-cols-12 items-start">
          {/* Left: Google Meet-style Camera Preview + Audio Controls */}
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            className="lg:col-span-7 space-y-4"
          >
            <div className="relative aspect-video w-full overflow-hidden rounded-3xl border border-white/10 bg-[#141418] shadow-cinema">
              {camEnabled ? (
                <video
                  ref={previewVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className={`h-full w-full object-cover ${facingMode === 'user' ? 'scale-x-[-1]' : ''}`}
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-gradient-to-b from-[#18181B] to-[#0E0E11]">
                  <AvatarBadge name={displayName || 'Guest'} avatarId={avatarId} size="xl" />
                  <p className="text-sm font-medium text-zinc-400">Camera is off</p>
                </div>
              )}

              {/* Top-left Name Pill */}
              <div className="absolute left-4 top-4 rounded-lg bg-black/55 backdrop-blur-md px-3 py-1 text-xs font-medium text-white">
                {displayName.trim() || 'Guest'} {isHost ? '· Host' : ''}
              </div>

              {/* Top-right Mobile Flip & Blur Controls */}
              <div className="absolute right-4 top-4 flex items-center gap-2">
                {BackgroundBlurProcessor.isSupported() && (
                  <button
                    type="button"
                    onClick={() => setBackgroundBlur((b) => !b)}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium backdrop-blur-md transition-colors ${
                      backgroundBlur
                        ? 'bg-[#8B5CF6] text-white'
                        : 'bg-black/55 text-zinc-200 hover:bg-black/75'
                    }`}
                  >
                    <Sparkles size={13} />
                    Blur
                  </button>
                )}
                {caps.isMobile && camEnabled && (
                  <button
                    type="button"
                    onClick={() =>
                      setFacingMode((m) => (m === 'user' ? 'environment' : 'user'))
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl bg-black/55 px-3 py-1.5 text-xs text-white backdrop-blur-md"
                  >
                    <RefreshCw size={13} />
                    Flip
                  </button>
                )}
              </div>

              {/* Bottom Meet-Style Mic & Camera Toggle Buttons */}
              <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-3">
                <button
                  id="lobby-toggle-mic-btn"
                  type="button"
                  onClick={() => setMicEnabled((v) => !v)}
                  className={`flex h-12 w-12 items-center justify-center rounded-full transition-all shadow-lg ${
                    micEnabled
                      ? 'bg-zinc-800/90 text-white hover:bg-zinc-700 border border-white/15'
                      : 'bg-rose-600 text-white hover:bg-rose-500'
                  }`}
                  title={micEnabled ? 'Mute microphone' : 'Enable microphone'}
                >
                  {micEnabled ? <Mic size={20} /> : <MicOff size={20} />}
                </button>
                <button
                  id="lobby-toggle-cam-btn"
                  type="button"
                  onClick={() => setCamEnabled((v) => !v)}
                  className={`flex h-12 w-12 items-center justify-center rounded-full transition-all shadow-lg ${
                    camEnabled
                      ? 'bg-zinc-800/90 text-white hover:bg-zinc-700 border border-white/15'
                      : 'bg-rose-600 text-white hover:bg-rose-500'
                  }`}
                  title={camEnabled ? 'Turn off camera' : 'Enable camera'}
                >
                  {camEnabled ? <Camera size={20} /> : <CameraOff size={20} />}
                </button>
              </div>
            </div>

            {/* Real Microphone Activity Meter */}
            <div className="cinema-card rounded-2xl p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 font-medium text-zinc-300">
                  <Mic size={14} className={micEnabled ? 'text-emerald-400' : 'text-zinc-500'} />
                  Microphone Test
                </span>
                <span className="text-zinc-400">
                  {micEnabled ? 'Speak to verify level' : 'Microphone muted (movie audio still works)'}
                </span>
              </div>
              <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-[#111114]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-[#8B5CF6] to-[#EC4899] transition-all duration-75"
                  style={{ width: `${Math.round(micLevel * 100)}%` }}
                />
              </div>
            </div>

            {/* Device Selectors */}
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                  <Mic size={12} /> Microphone
                </label>
                <select
                  value={audioInputId}
                  onChange={(e) => setAudioInputId(e.target.value)}
                  className="cinema-input py-2 text-xs"
                >
                  <option value="default">System Default</option>
                  {audioInputs.map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Microphone ${i + 1}`}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                  <Camera size={12} /> Camera
                </label>
                <select
                  value={videoInputId}
                  onChange={(e) => setVideoInputId(e.target.value)}
                  className="cinema-input py-2 text-xs"
                >
                  <option value="default">System Default</option>
                  {videoInputs.map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Camera ${i + 1}`}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                  <Volume2 size={12} /> Speakers
                </label>
                <select
                  value={audioOutputId}
                  onChange={(e) => setAudioOutputId(e.target.value)}
                  disabled={!caps.supportsSinkId}
                  className="cinema-input py-2 text-xs disabled:opacity-60"
                >
                  <option value="default">
                    {caps.supportsSinkId ? 'System Default' : 'Browser Managed'}
                  </option>
                  {audioOutputs.map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Speaker ${i + 1}`}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {deviceWarning && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
                <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                <span>{deviceWarning}</span>
              </div>
            )}
          </motion.div>

          {/* Right: Room Info & Join Form */}
          <motion.form
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.06 }}
            onSubmit={handleSubmitJoin}
            className="cinema-card rounded-3xl p-6 sm:p-7 lg:col-span-5 space-y-5 shadow-cinema"
          >
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#8B5CF6]/15 px-2.5 py-1 text-[11px] font-semibold text-[#C4B5FD]">
                {roomInfo.roomCode}
              </span>
              <h1 className="mt-2.5 text-2xl font-bold text-white">{roomInfo.name}</h1>
              {roomInfo.movieTitle ? (
                <p className="mt-1 text-xs text-emerald-400">
                  Now playing: {roomInfo.movieTitle}
                </p>
              ) : (
                <p className="mt-1 text-xs text-zinc-400">
                  Ready to join the call and watch together.
                </p>
              )}
            </div>

            <div>
              <label htmlFor="lobby-display-name" className="mb-1.5 block text-xs font-medium text-zinc-300">
                Display Name
              </label>
              <input
                id="lobby-display-name"
                type="text"
                required
                maxLength={36}
                value={displayName}
                onChange={(e) => onChangeProfile(e.target.value, avatarId)}
                placeholder="Enter your name"
                className="cinema-input"
              />
            </div>

            <div>
              <span className="mb-2 block text-xs font-medium text-zinc-300">Avatar</span>
              <div className="flex flex-wrap gap-2">
                {AVATAR_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeProfile(displayName, opt.id)}
                    className={`rounded-full p-0.5 transition-all ${
                      opt.id === avatarId
                        ? 'ring-2 ring-[#8B5CF6] ring-offset-2 ring-offset-[#18181B]'
                        : 'opacity-65 hover:opacity-100'
                    }`}
                  >
                    <AvatarBadge name={displayName || 'G'} avatarId={opt.id} size="sm" />
                  </button>
                ))}
              </div>
            </div>

            {roomInfo.hasPassword && !isHost && (
              <div>
                <label htmlFor="lobby-password-input" className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                  <Lock size={13} className="text-amber-400" />
                  Room Password Required
                </label>
                <input
                  id="lobby-password-input"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter room password"
                  className="cinema-input"
                />
              </div>
            )}

            {joinError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
                <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                <span>{joinError}</span>
              </div>
            )}

            {waitingApproval ? (
              <div className="flex flex-col items-center gap-3 rounded-2xl border border-[#8B5CF6]/30 bg-[#8B5CF6]/10 p-5 text-center">
                <Loader2 size={24} className="animate-spin text-[#8B5CF6]" />
                <div>
                  <div className="text-sm font-semibold text-white">
                    Waiting for Host Approval…
                  </div>
                  <div className="mt-1 text-xs text-zinc-400">
                    You’ll enter automatically as soon as the host admits you.
                  </div>
                </div>
              </div>
            ) : (
              <button
                id="lobby-join-now-btn"
                type="submit"
                className="cinema-btn-primary w-full h-12 text-base"
              >
                {isHost ? 'Start & Enter Watch Party' : 'Join Now'}
              </button>
            )}

            <p className="text-center text-[11px] text-zinc-500">
              You can join without camera or microphone permissions and still watch with full movie
              audio.
            </p>
          </motion.form>
        </div>
      </main>
    </div>
  );
}
