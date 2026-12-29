import { useState } from 'react';
import {
  Camera,
  CameraOff,
  ChevronUp,
  Film,
  Hand,
  LayoutGrid,
  MessageSquare,
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  PhoneOff,
  RefreshCw,
  Settings,
  Sliders,
  Smile,
  Sparkles,
  Users,
} from 'lucide-react';
import { SUPPORTED_REACTIONS, type LayoutMode } from '@shared/types';

interface MeetingControlBarProps {
  micEnabled: boolean;
  micMutedByHost: boolean;
  camEnabled: boolean;
  backgroundBlur: boolean;
  canPresent: boolean;
  isSharingMovie: boolean;
  isSharingScreen: boolean;
  handRaised: boolean;
  layoutMode: LayoutMode;
  sidebarOpen: boolean;
  unreadChatCount: number;
  participantCount: number;
  pendingRequestCount: number;
  isHost: boolean;
  isMobile: boolean;
  supportsDisplayMedia: boolean;
  audioInputs: MediaDeviceInfo[];
  videoInputs: MediaDeviceInfo[];
  selectedAudioInputId: string;
  selectedVideoInputId: string;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onSelectAudioInput: (id: string) => void;
  onSelectVideoInput: (id: string) => void;
  onToggleBlur: () => void;
  onFlipCamera: () => void;
  onShareMovie: () => void;
  onShareScreen: (withAudio: boolean) => void;
  onRequestPresent: () => void;
  onStopPresenting: () => void;
  onSendReaction: (emoji: string) => void;
  onToggleHand: () => void;
  onChangeLayout: (layout: LayoutMode) => void;
  onOpenAudioMixer: () => void;
  onToggleParticipants: () => void;
  onToggleChat: () => void;
  onOpenSettings: () => void;
  onLeaveRoom: () => void;
  onEndRoomForAll: () => void;
}

const LAYOUT_OPTIONS: Array<{ id: LayoutMode; label: string; desc: string }> = [
  { id: 'full-mode', label: 'Full Mode (1–2 Videos)', desc: 'Full screen movie + front person or duo only' },
  { id: 'cinema', label: 'Cinema Mode', desc: 'Large movie + side video strip' },
  { id: 'fullscreen-movie', label: 'Fullscreen Movie', desc: 'Full canvas + floating video overlays' },
  { id: 'meet-grid', label: 'Google Meet Mode', desc: 'Participant grid + movie stage' },
  { id: 'side-by-side', label: 'Side-by-Side', desc: '50/50 movie & participant cameras' },
  { id: 'couple', label: 'Couple Mode', desc: 'Big screen + partner floating tile' },
  { id: 'floating-video', label: 'Floating Video', desc: 'Draggable & resizable corner tiles' },
];

export function MeetingControlBar({
  micEnabled,
  micMutedByHost,
  camEnabled,
  backgroundBlur,
  canPresent,
  isSharingMovie,
  isSharingScreen,
  handRaised,
  layoutMode,
  unreadChatCount,
  participantCount,
  pendingRequestCount,
  isHost,
  isMobile,
  supportsDisplayMedia,
  audioInputs,
  videoInputs,
  selectedAudioInputId,
  selectedVideoInputId,
  onToggleMic,
  onToggleCam,
  onSelectAudioInput,
  onSelectVideoInput,
  onToggleBlur,
  onFlipCamera,
  onShareMovie,
  onShareScreen,
  onRequestPresent,
  onStopPresenting,
  onSendReaction,
  onToggleHand,
  onChangeLayout,
  onOpenAudioMixer,
  onToggleParticipants,
  onToggleChat,
  onOpenSettings,
  onLeaveRoom,
  onEndRoomForAll,
}: MeetingControlBarProps) {
  const [openMenu, setOpenMenu] = useState<
    null | 'mic' | 'cam' | 'screen' | 'reactions' | 'layout' | 'leave'
  >(null);
  const [screenAudioChecked, setScreenAudioChecked] = useState(true);

  const toggleMenu = (name: NonNullable<typeof openMenu>) => {
    setOpenMenu((cur) => (cur === name ? null : name));
  };

  return (
    <div className="relative z-30 border-t border-white/10 bg-[#0E0E12]/95 px-2.5 py-2.5 backdrop-blur-xl sm:px-5">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
        {/* Left: Mic & Camera + Device Menus */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          {/* Mic split pill */}
          <div className="relative flex items-center">
            <button
              id="ctrl-toggle-mic"
              type="button"
              onClick={onToggleMic}
              disabled={micMutedByHost}
              className={`flex h-10 items-center justify-center rounded-l-full px-3.5 text-white transition-all ${
                micEnabled
                  ? 'bg-[#222229] hover:bg-[#2C2C35]'
                  : 'bg-rose-600 hover:bg-rose-500'
              } disabled:opacity-60`}
              title={
                micMutedByHost
                  ? 'Microphone muted by host'
                  : micEnabled
                    ? 'Mute microphone'
                    : 'Unmute microphone'
              }
            >
              {micEnabled ? <Mic size={17} /> : <MicOff size={17} />}
            </button>
            <button
              type="button"
              onClick={() => toggleMenu('mic')}
              className={`flex h-10 items-center justify-center rounded-r-full border-l border-black/25 px-2 text-white ${
                micEnabled ? 'bg-[#222229] hover:bg-[#2C2C35]' : 'bg-rose-600 hover:bg-rose-500'
              }`}
              title="Select microphone"
            >
              <ChevronUp size={13} />
            </button>

            {openMenu === 'mic' && (
              <div className="absolute bottom-full left-0 mb-2 w-60 rounded-2xl bg-[#18181B] border border-white/10 p-2 shadow-cinema">
                <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Microphone Device
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onSelectAudioInput('default');
                    setOpenMenu(null);
                  }}
                  className={`w-full rounded-xl px-2.5 py-2 text-left text-xs ${
                    selectedAudioInputId === 'default'
                      ? 'bg-[#8B5CF6]/20 text-[#C4B5FD]'
                      : 'text-zinc-200 hover:bg-white/5'
                  }`}
                >
                  System Default
                </button>
                {audioInputs.map((d, i) => (
                  <button
                    key={d.deviceId}
                    type="button"
                    onClick={() => {
                      onSelectAudioInput(d.deviceId);
                      setOpenMenu(null);
                    }}
                    className={`w-full truncate rounded-xl px-2.5 py-2 text-left text-xs ${
                      selectedAudioInputId === d.deviceId
                        ? 'bg-[#8B5CF6]/20 text-[#C4B5FD]'
                        : 'text-zinc-200 hover:bg-white/5'
                    }`}
                  >
                    {d.label || `Microphone ${i + 1}`}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Camera split pill */}
          <div className="relative flex items-center">
            <button
              id="ctrl-toggle-cam"
              type="button"
              onClick={onToggleCam}
              className={`flex h-10 items-center justify-center rounded-l-full px-3.5 text-white transition-all ${
                camEnabled
                  ? 'bg-[#222229] hover:bg-[#2C2C35]'
                  : 'bg-rose-600 hover:bg-rose-500'
              }`}
              title={camEnabled ? 'Turn off camera' : 'Turn on camera'}
            >
              {camEnabled ? <Camera size={17} /> : <CameraOff size={17} />}
            </button>
            <button
              type="button"
              onClick={() => toggleMenu('cam')}
              className={`flex h-10 items-center justify-center rounded-r-full border-l border-black/25 px-2 text-white ${
                camEnabled ? 'bg-[#222229] hover:bg-[#2C2C35]' : 'bg-rose-600 hover:bg-rose-500'
              }`}
              title="Camera settings"
            >
              <ChevronUp size={13} />
            </button>

            {openMenu === 'cam' && (
              <div className="absolute bottom-full left-0 mb-2 w-60 rounded-2xl bg-[#18181B] border border-white/10 p-2 shadow-cinema space-y-1">
                <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Camera Device
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onSelectVideoInput('default');
                    setOpenMenu(null);
                  }}
                  className={`w-full rounded-xl px-2.5 py-2 text-left text-xs ${
                    selectedVideoInputId === 'default'
                      ? 'bg-[#8B5CF6]/20 text-[#C4B5FD]'
                      : 'text-zinc-200 hover:bg-white/5'
                  }`}
                >
                  System Default
                </button>
                {videoInputs.map((d, i) => (
                  <button
                    key={d.deviceId}
                    type="button"
                    onClick={() => {
                      onSelectVideoInput(d.deviceId);
                      setOpenMenu(null);
                    }}
                    className={`w-full truncate rounded-xl px-2.5 py-2 text-left text-xs ${
                      selectedVideoInputId === d.deviceId
                        ? 'bg-[#8B5CF6]/20 text-[#C4B5FD]'
                        : 'text-zinc-200 hover:bg-white/5'
                    }`}
                  >
                    {d.label || `Camera ${i + 1}`}
                  </button>
                ))}
                <div className="my-1 h-px bg-white/10" />
                <button
                  type="button"
                  onClick={() => {
                    onToggleBlur();
                    setOpenMenu(null);
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs text-zinc-200 hover:bg-white/5"
                >
                  <span className="flex items-center gap-1.5">
                    <Sparkles size={13} className="text-[#8B5CF6]" />
                    Background Blur
                  </span>
                  <span className={backgroundBlur ? 'text-emerald-400' : 'text-zinc-500'}>
                    {backgroundBlur ? 'ON' : 'OFF'}
                  </span>
                </button>
                {isMobile && (
                  <button
                    type="button"
                    onClick={() => {
                      onFlipCamera();
                      setOpenMenu(null);
                    }}
                    className="flex w-full items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs text-zinc-200 hover:bg-white/5"
                  >
                    <RefreshCw size={13} />
                    Switch Front / Back Camera
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Center: Share Movie, Share Screen, Reactions, Raise Hand, Layout, Audio Mixer */}
        <div className="flex flex-wrap items-center gap-1 sm:gap-2">
          {/* Share Local Movie */}
          {canPresent && (
            <button
              id="ctrl-share-movie"
              type="button"
              onClick={onShareMovie}
              className={`flex h-9 sm:h-10 items-center gap-1.5 rounded-full px-3 sm:px-3.5 text-xs font-medium transition-all ${
                isSharingMovie
                  ? 'bg-[#8B5CF6] text-white'
                  : 'bg-[#222229] text-zinc-100 hover:bg-[#2C2C35]'
              }`}
              title="Share local offline movie file"
            >
              <Film size={15} />
              <span className="inline md:inline">
                {isSharingMovie ? 'Movie' : 'Movie'}
              </span>
            </button>
          )}

          {/* Share Screen */}
          <div className="relative">
            {canPresent ? (
              <button
                id="ctrl-share-screen"
                type="button"
                onClick={() => toggleMenu('screen')}
                className={`flex h-9 sm:h-10 items-center gap-1.5 rounded-full px-2.5 sm:px-3.5 text-xs font-medium transition-all ${
                  isSharingScreen
                    ? 'bg-emerald-600 text-white'
                    : supportsDisplayMedia
                      ? 'bg-[#222229] text-zinc-100 hover:bg-[#2C2C35]'
                      : 'bg-[#1A1A20] text-zinc-400 hover:bg-[#222229]'
                }`}
                title={
                  supportsDisplayMedia
                    ? 'Share screen (Google Meet style)'
                    : 'Screen sharing requires a desktop browser — use Movie mode on mobile'
                }
              >
                <MonitorUp size={15} />
                <span className="hidden md:inline">
                  {isSharingScreen ? 'Switch Screen' : 'Share Screen'}
                </span>
              </button>
            ) : (
              <button
                id="ctrl-request-present"
                type="button"
                onClick={onRequestPresent}
                className="flex h-9 sm:h-10 items-center gap-1.5 rounded-full bg-[#222229] px-3 text-xs font-medium text-zinc-200 hover:bg-[#2C2C35]"
                title="Request permission to share a movie or present"
              >
                <MonitorUp size={15} />
                <span className="hidden sm:inline">Request to Present</span>
              </button>
            )}

            {openMenu === 'screen' && (
              <div className="absolute bottom-full left-1/2 mb-2 w-68 max-w-[85vw] -translate-x-1/2 rounded-2xl bg-[#18181B] border border-white/10 p-3.5 shadow-cinema space-y-3">
                <div className="text-xs font-semibold text-white">Google Meet Screen Share</div>
                {supportsDisplayMedia ? (
                  <>
                    <label className="flex cursor-pointer items-center justify-between text-xs text-zinc-300">
                      <span>Include system / tab audio</span>
                      <input
                        type="checkbox"
                        checked={screenAudioChecked}
                        onChange={(e) => setScreenAudioChecked(e.target.checked)}
                        className="h-4 w-4 accent-[#8B5CF6]"
                      />
                    </label>
                    <button
                      id="ctrl-confirm-share-screen"
                      type="button"
                      onClick={() => {
                        setOpenMenu(null);
                        onShareScreen(screenAudioChecked);
                      }}
                      className="cinema-btn-primary w-full py-2 text-xs"
                    >
                      <MonitorUp size={14} />
                      {isSharingScreen ? 'Switch Shared Source' : 'Choose Screen / Window / Tab'}
                    </button>
                  </>
                ) : (
                  <div className="space-y-2.5">
                    <p className="text-[11px] leading-relaxed text-zinc-300">
                      Android Chrome and iOS Safari do not allow websites to capture the phone
                      screen. To watch together from mobile, share a downloaded video file directly
                      instead (or screen-share from a laptop).
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenu(null);
                        onShareMovie();
                      }}
                      className="cinema-btn-primary w-full py-2 text-xs"
                    >
                      <Film size={14} />
                      Share Offline Movie Instead
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Stop Presenting */}
          {(isSharingScreen || isSharingMovie) && (
            <button
              id="ctrl-stop-presenting"
              type="button"
              onClick={onStopPresenting}
              className="flex h-10 items-center gap-1.5 rounded-full bg-amber-500/20 border border-amber-500/40 px-3 text-xs font-medium text-amber-200 hover:bg-amber-500/30"
              title="Stop presenting without ending the call"
            >
              <MonitorOff size={15} />
              <span className="hidden lg:inline">Stop Presenting</span>
            </button>
          )}

          {/* Reactions */}
          <div className="relative">
            <button
              id="ctrl-reactions"
              type="button"
              onClick={() => toggleMenu('reactions')}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[#222229] text-zinc-100 hover:bg-[#2C2C35]"
              title="Send floating reaction"
            >
              <Smile size={17} />
            </button>
            {openMenu === 'reactions' && (
              <div className="absolute bottom-full left-1/2 mb-2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-[#18181B] border border-white/10 px-3 py-2 shadow-cinema">
                {SUPPORTED_REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      onSendReaction(emoji);
                      setOpenMenu(null);
                    }}
                    className="rounded-full p-1.5 text-xl transition-transform hover:scale-125 hover:bg-white/10"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Raise Hand */}
          <button
            id="ctrl-raise-hand"
            type="button"
            onClick={onToggleHand}
            className={`flex h-10 w-10 items-center justify-center rounded-full transition-colors ${
              handRaised
                ? 'bg-amber-400 text-zinc-950'
                : 'bg-[#222229] text-zinc-100 hover:bg-[#2C2C35]'
            }`}
            title={handRaised ? 'Lower hand' : 'Raise hand'}
          >
            <Hand size={17} />
          </button>

          {/* Audio Mixer */}
          <button
            id="ctrl-audio-mixer"
            type="button"
            onClick={onOpenAudioMixer}
            className="flex h-10 items-center gap-1.5 rounded-full bg-[#222229] px-3 text-xs font-medium text-zinc-100 hover:bg-[#2C2C35]"
            title="Audio Mixer (Movie / Voice / Individual Volumes)"
          >
            <Sliders size={16} />
            <span className="hidden xl:inline">Mixer</span>
          </button>

          {/* Layout Selector */}
          <div className="relative">
            <button
              id="ctrl-layout-switcher"
              type="button"
              onClick={() => toggleMenu('layout')}
              className="flex h-10 items-center gap-1.5 rounded-full bg-[#222229] px-3 text-xs font-medium text-zinc-100 hover:bg-[#2C2C35]"
              title="Change viewing layout"
            >
              <LayoutGrid size={16} />
              <span className="hidden xl:inline">Layout</span>
            </button>
            {openMenu === 'layout' && (
              <div className="absolute bottom-full right-0 mb-2 w-64 rounded-2xl bg-[#18181B] border border-white/10 p-2 shadow-cinema space-y-1">
                <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Viewing Layout
                </div>
                {LAYOUT_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      onChangeLayout(opt.id);
                      setOpenMenu(null);
                    }}
                    className={`w-full rounded-xl px-2.5 py-2 text-left transition-colors ${
                      layoutMode === opt.id
                        ? 'bg-[#8B5CF6]/20 text-white border border-[#8B5CF6]/40'
                        : 'text-zinc-300 hover:bg-white/5'
                    }`}
                  >
                    <div className="text-xs font-semibold">{opt.label}</div>
                    <div className="text-[10px] text-zinc-400">{opt.desc}</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Participants, Chat, Settings, Leave / End */}
        <div className="flex items-center gap-1 sm:gap-2">
          <button
            id="ctrl-participants"
            type="button"
            onClick={onToggleParticipants}
            className="relative flex h-9 sm:h-10 items-center gap-1 rounded-full bg-[#222229] px-2.5 sm:px-3 text-xs font-medium text-zinc-100 hover:bg-[#2C2C35]"
            title="Participants"
          >
            <Users size={15} />
            <span>{participantCount}</span>
            {pendingRequestCount > 0 && isHost && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#EC4899] px-1 text-[10px] font-bold text-white">
                {pendingRequestCount}
              </span>
            )}
          </button>

          <button
            id="ctrl-chat"
            type="button"
            onClick={onToggleChat}
            className="relative flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full bg-[#222229] text-zinc-100 hover:bg-[#2C2C35]"
            title="Live Chat"
          >
            <MessageSquare size={16} />
            {unreadChatCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#EC4899] px-1 text-[10px] font-bold text-white">
                {unreadChatCount}
              </span>
            )}
          </button>

          <button
            id="ctrl-settings"
            type="button"
            onClick={onOpenSettings}
            className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full bg-[#222229] text-zinc-100 hover:bg-[#2C2C35]"
            title="Room invite, QR code & diagnostics"
          >
            <Settings size={16} />
          </button>

          {/* Leave / End Call */}
          <div className="relative">
            <button
              id="ctrl-leave-room"
              type="button"
              onClick={() => (isHost ? toggleMenu('leave') : onLeaveRoom())}
              className="flex h-9 sm:h-10 items-center gap-1.5 rounded-full bg-rose-600 px-3 sm:px-4 text-xs font-semibold text-white transition-colors hover:bg-rose-500"
              title={isHost ? 'Leave or end watch party' : 'Leave watch party'}
            >
              <PhoneOff size={15} />
              <span className="hidden sm:inline">Leave</span>
            </button>

            {openMenu === 'leave' && isHost && (
              <div className="absolute bottom-full right-0 mb-2 w-56 rounded-2xl bg-[#18181B] border border-white/10 p-2 shadow-cinema space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    onLeaveRoom();
                  }}
                  className="w-full rounded-xl px-3 py-2 text-left text-xs font-medium text-zinc-200 hover:bg-white/5"
                >
                  Leave Room Only
                </button>
                <button
                  id="ctrl-end-for-everyone"
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    onEndRoomForAll();
                  }}
                  className="w-full rounded-xl bg-rose-600/20 px-3 py-2 text-left text-xs font-semibold text-rose-300 hover:bg-rose-600/35"
                >
                  End Room for Everyone
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
