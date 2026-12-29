import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  CheckCircle2,
  Film,
  Headphones,
  Layers,
  Lock,
  MonitorPlay,
  Plus,
  Radio,
  ShieldCheck,
  Smartphone,
  Sliders,
  Sparkles,
  Users,
  Video,
  AlertTriangle,
} from 'lucide-react';
import { AVATAR_OPTIONS } from '@shared/types';
import { AvatarBadge } from '../components/AvatarBadge';
import { SyncCinemaLogo } from '../components/SyncCinemaLogo';
import { fetchServerHealth, type ServerHealthInfo } from '../lib/api';
import { detectBrowserCapabilities, type BrowserCapabilities } from '../lib/capabilities';

interface LandingPageProps {
  displayName: string;
  avatarId: string;
  onChangeProfile: (name: string, avatarId: string) => void;
  onOpenCreateRoom: () => void;
  onJoinRoomCode: (codeOrUrl: string) => void;
  joinError?: string | null;
}

export function LandingPage({
  displayName,
  avatarId,
  onChangeProfile,
  onOpenCreateRoom,
  onJoinRoomCode,
  joinError,
}: LandingPageProps) {
  const [roomInput, setRoomInput] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [caps, setCaps] = useState<BrowserCapabilities | null>(null);
  const [health, setHealth] = useState<ServerHealthInfo | null>(null);

  useEffect(() => {
    setCaps(detectBrowserCapabilities());
    fetchServerHealth()
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = roomInput.trim();
    if (!cleaned) {
      setLocalError('Enter a room code or paste an invitation link.');
      return;
    }
    setLocalError(null);
    // Extract roomId if user pasted a full invite URL like https://.../room/<id>
    const urlMatch = /\/room\/([a-zA-Z0-9_-]+)/.exec(cleaned);
    onJoinRoomCode(urlMatch ? urlMatch[1] : cleaned);
  };

  const activeError = localError || joinError;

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
            onClick={onOpenCreateRoom}
            className="cinema-btn-primary py-2.5 px-4 text-xs sm:text-sm"
          >
            <Plus size={16} />
            Create Room
          </button>
        </div>
      </header>

      {/* Hero Section */}
      <main className="relative z-10 mx-auto max-w-7xl px-5 pb-24 pt-10 sm:px-8 lg:pt-16">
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
                onClick={onOpenCreateRoom}
                className="cinema-btn-primary h-12 px-6 text-base shadow-lg shadow-[#8B5CF6]/20"
              >
                <Film size={18} />
                Create Watch Party
                <ArrowRight size={16} />
              </button>
              <a
                href="#how-it-works"
                className="cinema-btn-secondary h-12 px-6 text-base"
              >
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
                body: 'Drop an MP4, WebM, MOV, or MKV straight from your laptop. SyncCinema verifies real video and audio codec support and streams directly—zero pre-upload waiting.',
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
                body: 'Play, pause, seek, share SRT/VTT subtitles, switch to screen sharing, and chat face-to-face—all while movie audio and voice channels remain completely independent.',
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
                desc: 'Stream private local movies via captureStream + Web Audio, or switch seamlessly to Google Meet-style screen & tab audio sharing.',
              },
              {
                icon: Layers,
                title: '6 Viewing Layouts',
                desc: 'Switch between Cinema, Fullscreen Movie with floating video overlays, Google Meet Grid, Side-by-Side, Couple, and Floating Video modes.',
              },
              {
                icon: Headphones,
                title: 'Stereo Movie Audio Isolation',
                desc: 'Echo cancellation and noise suppression run on microphones only—never degrading your movie’s stereo soundtrack.',
              },
              {
                icon: Lock,
                title: 'Private Rooms & Host Controls',
                desc: 'Cryptographic room IDs, scrypt passwords, room lock, join approvals, kick, host-mute, and zero permanent media storage.',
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
                  Host on Desktop, Join from Anywhere
                </h2>
                <p className="mt-1.5 max-w-2xl text-sm text-zinc-400">
                  Desktop Chrome, Edge, and Firefox support zero-upload WebRTC direct movie capture.
                  Android, iPhone, iPad, and Safari devices can join any room with full video,
                  audio, chat, and calling—or host via our opt-in temporary FFmpeg relay when
                  browsers lack <code className="text-zinc-200">captureStream()</code>.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenCreateRoom}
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
