import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  Film,
  Headphones,
  History,
  Layers,
  Lock,
  MonitorPlay,
  Plus,
  Radio,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Smartphone,
  Sparkles,
  Trash2,
  Users,
  Video,
  X,
} from 'lucide-react';
import { AVATAR_OPTIONS, type RoomPublicInfo } from '@shared/types';
import { AvatarBadge } from '../components/AvatarBadge';
import { SyncCinemaLogo } from '../components/SyncCinemaLogo';
import { fetchRoomInfo, fetchServerHealth, type ServerHealthInfo } from '../lib/api';
import { detectBrowserCapabilities, type BrowserCapabilities } from '../lib/capabilities';
import {
  clearRoomHistory,
  formatRelativeTime,
  getRoomHistory,
  removeRoomHistoryEntry,
  type RoomHistoryItem,
} from '../lib/roomHistory';

interface LandingPageProps {
  displayName: string;
  avatarId: string;
  onChangeProfile: (name: string, avatarId: string) => void;
  onOpenCreateRoom: (initialRoomName?: string) => void;
  onJoinRoomCode: (codeOrUrl: string) => void;
  onRejoinHistory: (item: RoomHistoryItem) => void;
  joinError?: string | null;
}

export function LandingPage({
  displayName,
  avatarId,
  onChangeProfile,
  onOpenCreateRoom,
  onJoinRoomCode,
  onRejoinHistory,
  joinError,
}: LandingPageProps) {
  const [roomInput, setRoomInput] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [caps, setCaps] = useState<BrowserCapabilities | null>(null);
  const [health, setHealth] = useState<ServerHealthInfo | null>(null);
  const [history, setHistory] = useState<RoomHistoryItem[]>(() => getRoomHistory());
  const [liveStatus, setLiveStatus] = useState<Record<string, RoomPublicInfo | null>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    setCaps(detectBrowserCapabilities());
    fetchServerHealth()
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

  // Probe live status of recent rooms so users can see which ones can be rejoined immediately
  useEffect(() => {
    const items = getRoomHistory();
    setHistory(items);
    if (items.length === 0) return;

    let cancelled = false;
    void Promise.all(
      items.slice(0, 8).map(async (item) => {
        try {
          const info = await fetchRoomInfo(item.roomId);
          return [item.roomId, info] as const;
        } catch {
          return [item.roomId, null] as const;
        }
      })
    ).then((entries) => {
      if (cancelled) return;
      const map: Record<string, RoomPublicInfo | null> = {};
      for (const [id, info] of entries) {
        map[id] = info;
      }
      setLiveStatus(map);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = roomInput.trim();
    if (!cleaned) {
      setLocalError('Enter a room code or paste an invitation link.');
      return;
    }
    setLocalError(null);
    const urlMatch = /\/room\/([a-zA-Z0-9_-]+)/.exec(cleaned);
    onJoinRoomCode(urlMatch ? urlMatch[1] : cleaned);
  };

  const handleRemoveHistory = (roomId: string) => {
    setHistory(removeRoomHistoryEntry(roomId));
  };

  const handleClearHistory = () => {
    clearRoomHistory();
    setHistory([]);
    setLiveStatus({});
  };

  const handleCopyInvite = async (roomId: string) => {
    const url = `${window.location.origin}/room/${roomId}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(roomId);
      window.setTimeout(() => setCopiedId((cur) => (cur === roomId ? null : cur)), 1800);
    } catch {
      // ignore
    }
  };

  const activeError = localError || joinError;
  const activeRejoinItem = history.find((item) => Boolean(liveStatus[item.roomId]));
  const activeRejoinInfo = activeRejoinItem ? liveStatus[activeRejoinItem.roomId] : null;

  return (
    <div className="min-h-screen bg-[#09090B] text-white overflow-x-hidden">
      {/* Subtle cinematic theater backdrop */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-40 left-1/2 h-[540px] w-[960px] -translate-x-1/2 rounded-full bg-[#8B5CF6]/[0.09] blur-[140px]" />
        <div className="absolute top-[38%] -right-40 h-[420px] w-[520px] rounded-full bg-[#EC4899]/[0.06] blur-[140px]" />
      </div>

      {/* Top Navigation */}
      <header className="relative z-10 mx-auto flex max-w-7xl items-center justify-between px-5 py-5 sm:px-8">
        <SyncCinemaLogo size="md" />
        <nav className="hidden items-center gap-7 text-sm text-zinc-400 md:flex">
          {history.length > 0 && (
            <a href="#recent-rooms" className="transition-colors hover:text-white">
              History ({history.length})
            </a>
          )}
          <a href="#how-it-works" className="transition-colors hover:text-white">
            How It Works
          </a>
          <a href="#features" className="transition-colors hover:text-white">
            Features
          </a>
          <a href="#compatibility" className="transition-colors hover:text-white">
            Devices
          </a>
        </nav>
        <div className="flex items-center gap-3">
          {health && (
            <span className="hidden items-center gap-2 rounded-full bg-white/[0.04] border border-white/10 px-3 py-1.5 text-xs text-zinc-300 sm:inline-flex">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              {health.transportMode === 'livekit' ? 'SFU Ready' : 'WebRTC Ready'}
            </span>
          )}
          <button
            id="nav-create-room-btn"
            type="button"
            onClick={() => onOpenCreateRoom()}
            className="cinema-btn-primary py-2.5 px-4 text-xs sm:text-sm"
          >
            <Plus size={16} />
            Create Room
          </button>
        </div>
      </header>

      {/* Hero Section */}
      <main className="relative z-10 mx-auto max-w-7xl px-5 pb-24 pt-6 sm:px-8 lg:pt-12">
        {/* 1-Tap Rejoin Banner if a recent watch party is still live */}
        {activeRejoinItem && activeRejoinInfo && (
          <motion.div
            id="quick-rejoin-banner"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-8 flex flex-col gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.08] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-300">
                <Radio size={18} />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white">
                  <span className="truncate">{activeRejoinInfo.name}</span>
                  <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-[11px] text-zinc-200">
                    {activeRejoinInfo.roomCode}
                  </span>
                  {activeRejoinItem.role === 'host' && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                      <Crown size={10} /> Host
                    </span>
                  )}
                </div>
                <p className="text-xs text-emerald-200/80">
                  Still live · {activeRejoinInfo.participantCount} in room
                  {activeRejoinInfo.movieTitle ? ` · Watching "${activeRejoinInfo.movieTitle}"` : ''}
                </p>
              </div>
            </div>

            <button
              id="quick-rejoin-btn"
              type="button"
              onClick={() => onRejoinHistory(activeRejoinItem)}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
            >
              <RotateCcw size={14} />
              Rejoin Room
            </button>
          </motion.div>
        )}

        <div className="grid items-start gap-12 lg:grid-cols-12 lg:gap-10">
          {/* Left Hero Column */}
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45 }}
            className="lg:col-span-7"
          >
            <h1 className="text-4xl font-extrabold tracking-tight text-white sm:text-6xl lg:leading-[1.06]">
              Watch Together,
              <br />
              Wherever You Are.
            </h1>

            <p className="mt-6 max-w-xl text-base leading-relaxed text-zinc-400 sm:text-lg">
              Stream locally downloaded movies directly from your device in full stereo audio—paired
              with live Google Meet-style group video calling, synchronized playback within 300ms,
              and independent audio mixing. Friends join with one link and never need the movie file.
            </p>

            {/* Primary Actions */}
            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
              <button
                id="hero-create-room-btn"
                type="button"
                onClick={() => onOpenCreateRoom()}
                className="cinema-btn-primary h-12 px-6 text-base shadow-lg shadow-[#8B5CF6]/20"
              >
                <Film size={18} />
                Create Watch Party
                <ArrowRight size={16} />
              </button>
              <a href="#how-it-works" className="cinema-btn-secondary h-12 px-6 text-base">
                See How It Works
              </a>
            </div>

            {/* Join Room Inline Bar */}
            <form onSubmit={handleJoinSubmit} className="mt-8 max-w-xl">
              <label
                htmlFor="landing-room-code-input"
                className="mb-2 block text-xs font-medium uppercase tracking-wider text-zinc-400"
              >
                Have an invite link or room code?
              </label>
              <div className="flex flex-col gap-2.5 sm:flex-row">
                <input
                  id="landing-room-code-input"
                  type="text"
                  value={roomInput}
                  onChange={(e) => {
                    setRoomInput(e.target.value);
                    if (localError) setLocalError(null);
                  }}
                  placeholder="Enter SC-XXXX-XXXX or paste invite URL"
                  className="cinema-input flex-1 font-mono text-sm"
                />
                <button
                  id="hero-join-room-btn"
                  type="submit"
                  className="cinema-btn-secondary shrink-0 px-6 font-semibold hover:border-[#8B5CF6]/50"
                >
                  Join Room
                  <ArrowRight size={15} />
                </button>
              </div>
              {activeError && (
                <p className="mt-2 flex items-center gap-1.5 text-xs text-rose-400">
                  <AlertTriangle size={14} />
                  {activeError}
                </p>
              )}
            </form>

            {/* Device Capability Status Bar */}
            {caps && (
              <div className="mt-7 inline-flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-[#18181B]/70 px-4 py-2.5 text-xs text-zinc-300">
                {caps.canHostDirectStream ? (
                  <>
                    <CheckCircle2 size={15} className="text-emerald-400 shrink-0" />
                    <span>
                      <strong className="text-white">{caps.browserLabel}</strong> supports direct
                      local movie hosting &amp; joining.
                    </span>
                  </>
                ) : (
                  <>
                    <Smartphone size={15} className="text-amber-400 shrink-0" />
                    <span>
                      <strong className="text-white">{caps.browserLabel}</strong> is ready to join
                      watch parties (direct local movie capture requires Chrome, Edge, or Firefox—or
                      use our temporary FFmpeg relay).
                    </span>
                  </>
                )}
              </div>
            )}
          </motion.div>

          {/* Right Identity Card (No mandatory registration!) */}
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.1 }}
            className="lg:col-span-5"
          >
            <div className="cinema-card rounded-3xl p-6 sm:p-7 shadow-cinema">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-semibold text-white">Your Cinema Identity</h2>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    No account required—pick a nickname and avatar.
                  </p>
                </div>
                <AvatarBadge name={displayName || 'Guest'} avatarId={avatarId} size="lg" />
              </div>

              <div className="mt-6 space-y-5">
                <div>
                  <label
                    htmlFor="landing-nickname-input"
                    className="mb-1.5 block text-xs font-medium text-zinc-300"
                  >
                    Display Name
                  </label>
                  <input
                    id="landing-nickname-input"
                    type="text"
                    maxLength={36}
                    value={displayName}
                    onChange={(e) => onChangeProfile(e.target.value, avatarId)}
                    placeholder="e.g. Maya, Alex, CinemaHost"
                    className="cinema-input"
                  />
                </div>

                <div>
                  <span className="mb-2 block text-xs font-medium text-zinc-300">
                    Choose Avatar Color
                  </span>
                  <div className="grid grid-cols-4 gap-2.5 sm:grid-cols-8 lg:grid-cols-4">
                    {AVATAR_OPTIONS.map((opt) => {
                      const selected = opt.id === avatarId;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onChangeProfile(displayName, opt.id)}
                          className={`group flex flex-col items-center gap-1.5 rounded-xl border p-2 transition-all ${
                            selected
                              ? 'border-[#8B5CF6] bg-[#8B5CF6]/15'
                              : 'border-white/5 bg-[#111114] hover:border-white/20'
                          }`}
                        >
                          <div
                            className={`h-8 w-8 rounded-full bg-gradient-to-br ${opt.gradient} flex items-center justify-center text-xs font-bold text-white`}
                          >
                            {(displayName.trim()[0] || 'S').toUpperCase()}
                          </div>
                          <span className="text-[11px] text-zinc-400 group-hover:text-zinc-200">
                            {opt.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="mt-6 rounded-2xl bg-[#111114] border border-white/5 p-4">
                <div className="flex items-center justify-between text-xs text-zinc-400">
                  <span className="flex items-center gap-1.5">
                    <Video size={14} className="text-[#8B5CF6]" />
                    Camera &amp; Mic
                  </span>
                  <span className="font-medium text-zinc-200">Off by default until you join</span>
                </div>
                <div className="mt-2.5 flex items-center justify-between text-xs text-zinc-400">
                  <span className="flex items-center gap-1.5">
                    <ShieldCheck size={14} className="text-emerald-400" />
                    Media Privacy
                  </span>
                  <span className="font-medium text-zinc-200">Encrypted WebRTC · Never stored</span>
                </div>
              </div>
            </div>
          </motion.div>
        </div>

        {/* Recent Watch Parties & Rejoin History */}
        {history.length > 0 && (
          <section id="recent-rooms" className="mt-16">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-[#8B5CF6]">
                  <History size={13} />
                  Recent Rooms &amp; Rejoin
                </p>
                <h2 className="mt-1 text-xl font-bold tracking-tight text-white sm:text-2xl">
                  Watch Party History
                </h2>
              </div>
              <button
                id="clear-history-btn"
                type="button"
                onClick={handleClearHistory}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#18181B] px-3 py-1.5 text-xs text-zinc-400 transition-colors hover:border-rose-500/40 hover:text-rose-300"
              >
                <Trash2 size={13} />
                Clear History
              </button>
            </div>

            <div className="mt-5 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {history.map((item) => {
                const info = liveStatus[item.roomId];
                const isLive = Boolean(info);
                const checked = item.roomId in liveStatus;
                return (
                  <div
                    key={item.roomId}
                    data-history-room={item.roomId}
                    className="cinema-card flex flex-col justify-between rounded-2xl p-4 transition-colors hover:border-white/15"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <h3 className="truncate text-sm font-semibold text-white">
                              {info?.name || item.roomName}
                            </h3>
                            {item.role === 'host' && (
                              <span
                                className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300"
                                title="You created this room — host permissions restored on rejoin"
                              >
                                <Crown size={10} /> Host
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex items-center gap-2 text-[11px] text-zinc-400">
                            <span className="font-mono text-zinc-300">{item.roomCode}</span>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1">
                              <Clock size={10} />
                              {formatRelativeTime(item.lastActiveAt)}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleRemoveHistory(item.roomId)}
                          className="rounded-lg p-1 text-zinc-500 hover:bg-white/10 hover:text-zinc-200"
                          title="Remove from history"
                        >
                          <X size={14} />
                        </button>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
                        {isLive ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 font-medium text-emerald-300">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                            Live · {info?.participantCount ?? 0} in room
                          </span>
                        ) : checked ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/5 px-2.5 py-0.5 text-zinc-400">
                            Session ended
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/5 px-2.5 py-0.5 text-zinc-400">
                            Checking…
                          </span>
                        )}

                        {(info?.movieTitle || item.lastMovieTitle) && (
                          <span className="inline-flex max-w-full items-center gap-1 truncate rounded-full bg-[#8B5CF6]/15 px-2.5 py-0.5 text-[#C4B5FD]">
                            <Film size={10} className="shrink-0" />
                            <span className="truncate">{info?.movieTitle || item.lastMovieTitle}</span>
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="mt-4 flex items-center gap-2">
                      {isLive ? (
                        <>
                          <button
                            type="button"
                            onClick={() => onRejoinHistory(item)}
                            className="cinema-btn-primary flex-1 py-2 text-xs"
                          >
                            <RotateCcw size={13} />
                            Rejoin{item.role === 'host' ? ' as Host' : ''}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopyInvite(item.roomId)}
                            className="cinema-btn-secondary px-3 py-2 text-xs"
                            title="Copy invite link"
                          >
                            {copiedId === item.roomId ? (
                              <Check size={13} className="text-emerald-400" />
                            ) : (
                              <Copy size={13} />
                            )}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onOpenCreateRoom(item.roomName)}
                          className="cinema-btn-secondary flex-1 py-2 text-xs"
                        >
                          <Plus size={13} />
                          Start Fresh Room
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* How It Works Section */}
        <section id="how-it-works" className="mt-24 pt-6">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#8B5CF6]">
              How It Works
            </p>
            <h2 className="mt-2 text-2xl font-bold tracking-tight text-white sm:text-3xl">
              From local file to synchronized cinema in three steps
            </h2>
          </div>

          <div className="mt-8 grid gap-5 md:grid-cols-3">
            {[
              {
                step: '01',
                icon: Film,
                title: 'Pick Your Local Movie',
                body: 'Drop an MP4, WebM, MOV, or MKV straight from your device. SyncCinema verifies real video and audio codec support and streams directly—zero pre-upload waiting.',
              },
              {
                step: '02',
                icon: Users,
                title: 'Share Private Link or QR',
                body: 'Send your encrypted room link or scan the QR code on mobile. Friends test their mic & camera in the Google Meet-style lobby before entering.',
              },
              {
                step: '03',
                icon: Radio,
                title: 'Watch & Video Call Live',
                body: 'Play, pause, seek, share SRT/VTT subtitles, enter Full Mode with 1–2 draggable floating videos, and talk face-to-face with independent audio mixing.',
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.step}
                  className="cinema-card rounded-2xl p-6 transition-colors hover:border-white/15"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#8B5CF6]/15 text-[#8B5CF6]">
                      <Icon size={20} />
                    </div>
                    <span className="font-mono text-xs font-semibold text-zinc-500">
                      {item.step}
                    </span>
                  </div>
                  <h3 className="mt-5 text-base font-semibold text-white">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-zinc-400">{item.body}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Feature Highlights */}
        <section id="features" className="mt-24">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#EC4899]">
              Engineered For Real Watch Parties
            </p>
            <h2 className="mt-2 text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Cinema-grade streaming meets real-time video conferencing
            </h2>
          </div>

          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[
              {
                icon: Video,
                title: 'Simultaneous Video & Voice Call',
                desc: 'Keep cameras and microphones running continuously while starting, pausing, seeking, or swapping movies.',
              },
              {
                icon: Sliders,
                title: 'Dedicated Audio Mixer & Ducking',
                desc: 'Adjust movie, voice chat, screen audio, and individual friends independently—with optional auto-ducking while someone speaks.',
              },
              {
                icon: MonitorPlay,
                title: 'Local Movie + Screen Sharing',
                desc: 'Stream private local movies via captureStream + Web Audio, or switch seamlessly to Google Meet-style screen & tab audio sharing on desktop.',
              },
              {
                icon: Layers,
                title: 'Full Mode & 7 Viewing Layouts',
                desc: 'Switch into edge-to-edge Full Mode with only the front person or duo freely draggable anywhere, plus Cinema, Meet Grid, Side-by-Side, and Couple modes.',
              },
              {
                icon: Headphones,
                title: 'Stereo Movie Audio Isolation',
                desc: 'Echo cancellation and noise suppression run on microphones only—never degrading your movie’s stereo soundtrack.',
              },
              {
                icon: Lock,
                title: 'Private Rooms, History & Rejoin',
                desc: 'Cryptographic room IDs, scrypt passwords, room lock, join approvals, host-reclaim rejoin after refresh, and zero permanent media storage.',
              },
            ].map((feat) => {
              const Icon = feat.icon;
              return (
                <div
                  key={feat.title}
                  className="cinema-card rounded-2xl p-5 transition-colors hover:border-white/15"
                >
                  <Icon size={18} className="text-[#8B5CF6]" />
                  <h3 className="mt-3.5 text-sm font-semibold text-white">{feat.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">{feat.desc}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Device & Browser Matrix */}
        <section id="compatibility" className="mt-24">
          <div className="cinema-card rounded-3xl p-6 sm:p-8">
            <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
              <div>
                <div className="inline-flex items-center gap-2 text-xs font-medium text-[#8B5CF6]">
                  <Sparkles size={14} />
                  Cross-Device Support
                </div>
                <h2 className="mt-1.5 text-xl font-bold text-white">
                  Host on Desktop or Android Chrome, Join from Anywhere
                </h2>
                <p className="mt-1.5 max-w-2xl text-sm text-zinc-400">
                  Chrome, Edge, and Firefox support zero-upload WebRTC direct movie streaming.
                  Android, iPhone, iPad, and Safari devices can join any room with full video,
                  audio, chat, and calling—or host via our opt-in temporary FFmpeg relay when
                  browsers lack <code className="text-zinc-200">captureStream()</code>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenCreateRoom()}
                className="cinema-btn-primary shrink-0"
              >
                Start a Room Now
              </button>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
