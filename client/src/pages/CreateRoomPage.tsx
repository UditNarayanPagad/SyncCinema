import { useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Film,
  Lock,
  Shield,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  AVATAR_OPTIONS,
  type CreateRoomResponse,
  type PlaybackControlPolicy,
  type PresenterPolicy,
} from '@shared/types';
import { AvatarBadge } from '../components/AvatarBadge';
import { QrCodeCard } from '../components/QrCodeCard';
import { SyncCinemaLogo } from '../components/SyncCinemaLogo';
import { createRoomApi } from '../lib/api';
import {
  detectBrowserCapabilities,
  formatBytes,
  formatDuration,
  inspectLocalMovieFile,
  type LocalMovieInspection,
} from '../lib/capabilities';
import { saveRoomHistoryEntry } from '../lib/roomHistory';

interface CreateRoomPageProps {
  displayName: string;
  avatarId: string;
  initialRoomName?: string;
  onChangeProfile: (name: string, avatarId: string) => void;
  onBack: () => void;
  onEnterLobby: (params: {
    roomId: string;
    roomCode: string;
    roomName: string;
    hostToken: string;
    participantId: string;
    initialMovie: LocalMovieInspection | null;
  }) => void;
}

export function CreateRoomPage({
  displayName,
  avatarId,
  initialRoomName,
  onChangeProfile,
  onBack,
  onEnterLobby,
}: CreateRoomPageProps) {
  const [roomName, setRoomName] = useState(initialRoomName || 'Friday Night Cinema');
  const [password, setPassword] = useState('');
  const [playbackControl, setPlaybackControl] = useState<PlaybackControlPolicy>('host-only');
  const [presenterPolicy, setPresenterPolicy] = useState<PresenterPolicy>('approved');
  const [requireApproval, setRequireApproval] = useState(false);
  const [pauseOnBuffer, setPauseOnBuffer] = useState(false);

  const [inspecting, setInspecting] = useState(false);
  const [movieInspection, setMovieInspection] = useState<LocalMovieInspection | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdRoom, setCreatedRoom] = useState<CreateRoomResponse | null>(null);
  const [copied, setCopied] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const caps = detectBrowserCapabilities();

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setInspecting(true);
    try {
      if (movieInspection?.objectUrl) {
        URL.revokeObjectURL(movieInspection.objectUrl);
      }
      const result = await inspectLocalMovieFile(file);
      setMovieInspection(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to inspect movie file.');
    } finally {
      setInspecting(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    void handleFileSelected(file);
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = displayName.trim();
    if (!trimmedName) {
      setError('Please enter your display name.');
      return;
    }
    setError(null);
    setCreating(true);
    try {
      const finalRoomName = roomName.trim() || 'Watch Party';
      const res = await createRoomApi({
        roomName: finalRoomName,
        displayName: trimmedName,
        avatarId,
        password: password.trim() || undefined,
        playbackControl,
        presenterPolicy,
        requireApproval,
        pauseOnBuffer,
      });
      saveRoomHistoryEntry({
        roomId: res.roomId,
        roomCode: res.roomCode,
        roomName: finalRoomName,
        role: 'host',
        hostToken: res.hostToken,
        participantId: res.participantId,
        lastMovieTitle: movieInspection?.title ?? null,
        hasPassword: Boolean(password.trim()),
        joinedAt: Date.now(),
        lastActiveAt: Date.now(),
      });
      setCreatedRoom(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create room.');
    } finally {
      setCreating(false);
    }
  };

  const inviteUrl = createdRoom
    ? `${window.location.origin}/room/${createdRoom.roomId}`
    : '';

  const copyInviteLink = async () => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback
    }
  };

  return (
    <div className="min-h-screen bg-[#09090B] text-white">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-5 py-5 sm:px-8">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#18181B] px-3.5 py-2 text-xs font-medium text-zinc-300 transition-colors hover:bg-[#222227] hover:text-white"
        >
          <ArrowLeft size={15} />
          Back
        </button>
        <SyncCinemaLogo size="sm" />
        <div className="w-16" />
      </header>

      <main className="mx-auto max-w-5xl px-5 pb-16 pt-4 sm:px-8">
        {!createdRoom ? (
          <motion.form
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            onSubmit={handleCreateRoom}
            className="grid gap-6 lg:grid-cols-12"
          >
            {/* Left Settings Column */}
            <div className="cinema-card rounded-3xl p-6 sm:p-7 lg:col-span-7 space-y-6">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-white">
                  Create Your Watch Party
                </h1>
                <p className="mt-1 text-sm text-zinc-400">
                  Configure room privacy, playback permissions, and optionally pre-select your local movie.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="create-display-name" className="mb-1.5 block text-xs font-medium text-zinc-300">
                    Your Display Name
                  </label>
                  <input
                    id="create-display-name"
                    type="text"
                    required
                    maxLength={36}
                    value={displayName}
                    onChange={(e) => onChangeProfile(e.target.value, avatarId)}
                    placeholder="Host name"
                    className="cinema-input"
                  />
                </div>
                <div>
                  <label htmlFor="create-room-name" className="mb-1.5 block text-xs font-medium text-zinc-300">
                    Room Name
                  </label>
                  <input
                    id="create-room-name"
                    type="text"
                    maxLength={60}
                    value={roomName}
                    onChange={(e) => setRoomName(e.target.value)}
                    placeholder="Friday Night Cinema"
                    className="cinema-input"
                  />
                </div>
              </div>

              {/* Compact Avatar Picker */}
              <div>
                <span className="mb-2 block text-xs font-medium text-zinc-300">Avatar</span>
                <div className="flex flex-wrap items-center gap-2">
                  {AVATAR_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeProfile(displayName, opt.id)}
                      className={`rounded-full p-0.5 transition-all ${
                        opt.id === avatarId ? 'ring-2 ring-[#8B5CF6] ring-offset-2 ring-offset-[#18181B]' : 'opacity-70 hover:opacity-100'
                      }`}
                      title={opt.label}
                    >
                      <AvatarBadge name={displayName || 'H'} avatarId={opt.id} size="sm" />
                    </button>
                  ))}
                </div>
              </div>

              {/* Optional Password */}
              <div>
                <label htmlFor="create-room-password" className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                  <Lock size={13} className="text-zinc-400" />
                  Optional Room Password
                </label>
                <input
                  id="create-room-password"
                  type="password"
                  maxLength={64}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Leave blank for link-only access"
                  className="cinema-input"
                />
              </div>

              {/* Permissions Grid */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="create-playback-policy" className="mb-1.5 block text-xs font-medium text-zinc-300">
                    Playback Controls
                  </label>
                  <select
                    id="create-playback-policy"
                    value={playbackControl}
                    onChange={(e) => setPlaybackControl(e.target.value as PlaybackControlPolicy)}
                    className="cinema-input"
                  >
                    <option value="host-only">Host Only</option>
                    <option value="everyone">Everyone Can Control</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="create-presenter-policy" className="mb-1.5 block text-xs font-medium text-zinc-300">
                    Screen Share / Presenter
                  </label>
                  <select
                    id="create-presenter-policy"
                    value={presenterPolicy}
                    onChange={(e) => setPresenterPolicy(e.target.value as PresenterPolicy)}
                    className="cinema-input"
                  >
                    <option value="host-only">Host Only</option>
                    <option value="approved">Request Host Approval</option>
                    <option value="everyone">Anyone Can Present</option>
                  </select>
                </div>
              </div>

              {/* Toggles */}
              <div className="space-y-3 rounded-2xl bg-[#111114] border border-white/5 p-4">
                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-white">Require Host Join Approval</div>
                    <div className="text-xs text-zinc-400">
                      Guests wait in lobby until you admit them.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={requireApproval}
                    onChange={(e) => setRequireApproval(e.target.checked)}
                    className="h-4 w-4 accent-[#8B5CF6]"
                  />
                </label>

                <div className="h-px bg-white/5" />

                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-white">Auto-Pause When Someone Buffers</div>
                    <div className="text-xs text-zinc-400">
                      Pauses movie for everyone if a friend stalls on slow Wi-Fi.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={pauseOnBuffer}
                    onChange={(e) => setPauseOnBuffer(e.target.checked)}
                    className="h-4 w-4 accent-[#8B5CF6]"
                  />
                </label>
              </div>

              {error && (
                <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
                  <AlertTriangle size={15} className="shrink-0" />
                  {error}
                </div>
              )}

              <button
                id="create-room-submit-btn"
                type="submit"
                disabled={creating || inspecting}
                className="cinema-btn-primary w-full h-12 text-base"
              >
                {creating ? 'Creating Secure Room…' : 'Generate Room & Invite Link'}
                <ArrowRight size={17} />
              </button>
            </div>

            {/* Right Movie Dropzone Column */}
            <div className="cinema-card rounded-3xl p-6 sm:p-7 lg:col-span-5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-white">Local Movie File</h2>
                  <span className="text-xs text-zinc-500">Optional now</span>
                </div>
                <p className="mt-1 text-xs text-zinc-400">
                  Select a movie now or load one anytime inside the room. Your file stays on your
                  device and streams directly via WebRTC.
                </p>

                {!caps.canHostDirectStream && (
                  <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                    Your browser ({caps.browserLabel}) does not support direct{' '}
                    <code>captureStream()</code>. You can still load a movie using our opt-in
                    temporary FFmpeg relay inside the watch room.
                  </div>
                )}

                <input
                  ref={fileInputRef}
                  id="create-movie-file-input"
                  type="file"
                  accept="video/*,.mp4,.webm,.mkv,.mov,.avi,.m4v"
                  className="hidden"
                  onChange={(e) => void handleFileSelected(e.target.files?.[0])}
                />

                {!movieInspection ? (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragging(true);
                    }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={handleDrop}
                    onClick={() => fileInputRef.current?.click()}
                    className={`mt-5 flex min-h-[240px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-6 text-center transition-all ${
                      isDragging
                        ? 'border-[#8B5CF6] bg-[#8B5CF6]/10'
                        : 'border-white/15 bg-[#111114] hover:border-white/30'
                    }`}
                  >
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#8B5CF6]/15 text-[#8B5CF6]">
                      <Upload size={22} />
                    </div>
                    <p className="mt-4 text-sm font-medium text-white">
                      {inspecting ? 'Inspecting video & audio codecs…' : 'Drop a movie file here'}
                    </p>
                    <p className="mt-1 text-xs text-zinc-400">
                      or click to browse MP4, WebM, MKV, MOV, AVI, M4V
                    </p>
                  </div>
                ) : (
                  <div className="mt-5 rounded-2xl border border-white/10 bg-[#111114] p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#8B5CF6]/20 text-[#8B5CF6]">
                          <Film size={18} />
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-white">
                            {movieInspection.title}
                          </div>
                          <div className="text-xs text-zinc-400">
                            {formatBytes(movieInspection.fileSizeBytes)} ·{' '}
                            {movieInspection.extension.toUpperCase() || 'VIDEO'}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          URL.revokeObjectURL(movieInspection.objectUrl);
                          setMovieInspection(null);
                          if (fileInputRef.current) fileInputRef.current.value = '';
                        }}
                        className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
                        aria-label="Remove selected movie"
                      >
                        <X size={15} />
                      </button>
                    </div>

                    {movieInspection.playableInBrowser && (
                      <video
                        src={movieInspection.objectUrl}
                        muted
                        playsInline
                        preload="metadata"
                        className="aspect-video w-full rounded-xl bg-black object-contain"
                      />
                    )}

                    <div className="grid grid-cols-3 gap-2 text-center text-xs">
                      <div className="rounded-lg bg-[#18181B] p-2">
                        <div className="text-zinc-500">Resolution</div>
                        <div className="mt-0.5 font-mono font-semibold text-white">
                          {movieInspection.width > 0
                            ? `${movieInspection.width}×${movieInspection.height}`
                            : 'Codec err'}
                        </div>
                      </div>
                      <div className="rounded-lg bg-[#18181B] p-2">
                        <div className="text-zinc-500">Duration</div>
                        <div className="mt-0.5 font-mono font-semibold text-white">
                          {formatDuration(movieInspection.duration)}
                        </div>
                      </div>
                      <div className="rounded-lg bg-[#18181B] p-2">
                        <div className="text-zinc-500">Audio</div>
                        <div className="mt-0.5 flex items-center justify-center gap-1 font-semibold">
                          {movieInspection.hasAudioTrack ? (
                            <span className="inline-flex items-center gap-1 text-emerald-400">
                              <Volume2 size={13} /> Stereo
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-amber-400">
                              <VolumeX size={13} /> Missing
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {movieInspection.playableInBrowser && !movieInspection.needsFfmpegTranscode ? (
                      <div className="flex items-center gap-2 rounded-xl bg-emerald-500/10 border border-emerald-500/20 px-3 py-2 text-xs text-emerald-300">
                        <CheckCircle2 size={15} className="shrink-0" />
                        Direct WebRTC streaming ready (zero upload required).
                      </div>
                    ) : (
                      <div className="flex items-start gap-2 rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-xs text-amber-200">
                        <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                        <span>
                          {movieInspection.error ||
                            'This file may need FFmpeg transcoding. You will be asked before any temporary transfer.'}
                        </span>
                      </div>
                    )}

                    {movieInspection.warnings.map((w) => (
                      <p key={w} className="text-[11px] text-amber-300/90">
                        • {w}
                      </p>
                    ))}
                  </div>
                )}
              </div>

              <div className="mt-6 flex items-center gap-2 text-xs text-zinc-500">
                <Shield size={14} className="shrink-0 text-zinc-400" />
                Local file paths are never exposed to the server or guests.
              </div>
            </div>
          </motion.form>
        ) : (
          /* Room Created — Invite Link + QR Code + Start Watch Party */
          <motion.div
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            className="mx-auto max-w-2xl cinema-card rounded-3xl p-7 sm:p-8 shadow-cinema"
          >
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
                <CheckCircle2 size={24} />
              </div>
              <div>
                <h1 className="text-2xl font-bold text-white">Your Watch Party Is Ready</h1>
                <p className="text-sm text-zinc-400">
                  Share this private invitation link or QR code with friends.
                </p>
              </div>
            </div>

            <div className="mt-7 grid gap-6 sm:grid-cols-12 items-center">
              <div className="sm:col-span-7 space-y-4">
                <div>
                  <span className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                    Room Code
                  </span>
                  <div
                    id="created-room-code"
                    className="mt-1 font-mono text-2xl font-bold tracking-widest text-white"
                  >
                    {createdRoom.roomCode}
                  </div>
                </div>

                <div>
                  <span className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                    Invitation Link
                  </span>
                  <div className="mt-1.5 flex items-center gap-2">
                    <input
                      id="created-invite-link"
                      type="text"
                      readOnly
                      value={inviteUrl}
                      className="cinema-input py-2.5 text-xs font-mono"
                    />
                    <button
                      id="copy-invite-link-btn"
                      type="button"
                      onClick={() => void copyInviteLink()}
                      className="cinema-btn-secondary shrink-0 px-3.5 py-2.5 text-xs"
                    >
                      {copied ? <Check size={15} className="text-emerald-400" /> : <Copy size={15} />}
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 text-xs text-zinc-400">
                  <span className="rounded-lg bg-white/5 px-2.5 py-1">
                    Transport: {createdRoom.transportMode === 'livekit' ? 'LiveKit SFU' : 'WebRTC Mesh'}
                  </span>
                  {password.trim() && (
                    <span className="rounded-lg bg-white/5 px-2.5 py-1">Password Protected</span>
                  )}
                  {movieInspection && (
                    <span className="rounded-lg bg-[#8B5CF6]/15 px-2.5 py-1 text-[#C4B5FD]">
                      Movie Ready: {movieInspection.title}
                    </span>
                  )}
                </div>
              </div>

              <div className="sm:col-span-5 flex flex-col items-center justify-center">
                <QrCodeCard value={inviteUrl} size={164} />
                <span className="mt-2 text-xs text-zinc-400">Scan to join on mobile</span>
              </div>
            </div>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <button
                id="start-watch-party-btn"
                type="button"
                onClick={() =>
                  onEnterLobby({
                    roomId: createdRoom.roomId,
                    roomCode: createdRoom.roomCode,
                    roomName: roomName.trim() || 'Watch Party',
                    hostToken: createdRoom.hostToken,
                    participantId: createdRoom.participantId,
                    initialMovie: movieInspection,
                  })
                }
                className="cinema-btn-primary flex-1 h-12 text-base"
              >
                Continue to Camera &amp; Mic Lobby
                <ArrowRight size={17} />
              </button>
            </div>
          </motion.div>
        )}
      </main>
    </div>
  );
}
