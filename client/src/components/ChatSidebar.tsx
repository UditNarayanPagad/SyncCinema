import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Crown,
  Film,
  Hand,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  Pin,
  Send,
  Shield,
  Smile,
  Trash2,
  Unlock,
  UserCheck,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import {
  SUPPORTED_REACTIONS,
  type ChatMessage,
  type Participant,
  type PendingJoinRequest,
  type PlaybackControlPolicy,
  type PresenterPolicy,
  type PresenterRequest,
  type RoomSettings,
} from '@shared/types';
import { AvatarBadge } from './AvatarBadge';

export type SidebarTab = 'chat' | 'people' | 'host';

interface ChatSidebarProps {
  activeTab: SidebarTab;
  onChangeTab: (tab: SidebarTab) => void;
  onClose?: () => void;
  isHost: boolean;
  localParticipantId: string;
  settings: RoomSettings;
  messages: ChatMessage[];
  typingUsers: string[];
  participants: Participant[];
  speakingIds: string[];
  pinnedParticipantId: string | null;
  pendingJoinRequests: PendingJoinRequest[];
  presenterRequests: PresenterRequest[];
  onSendMessage: (text: string) => void;
  onReactMessage: (messageId: string, emoji: string) => void;
  onTyping: (typing: boolean) => void;
  onClearChat: () => void;
  onTogglePin: (participantId: string) => void;
  onHostMuteParticipant: (participantId: string, muted: boolean) => void;
  onKickParticipant: (participantId: string) => void;
  onApproveJoin: (requestId: string, approve: boolean) => void;
  onRespondPresenter: (participantId: string, approve: boolean) => void;
  onUpdateSettings: (patch: Partial<RoomSettings>) => void;
  onChangeMovieClick: () => void;
  onEndPartyForAll: () => void;
}

const QUICK_EMOJIS = ['😂', '❤️', '🔥', '😭', '😮', '👏', '👍', '🍿', '🎬', '✨', '🙌', '💯'];

export function ChatSidebar({
  activeTab,
  onChangeTab,
  onClose,
  isHost,
  localParticipantId,
  settings,
  messages,
  typingUsers,
  participants,
  speakingIds,
  pinnedParticipantId,
  pendingJoinRequests,
  presenterRequests,
  onSendMessage,
  onReactMessage,
  onTyping,
  onClearChat,
  onTogglePin,
  onHostMuteParticipant,
  onKickParticipant,
  onApproveJoin,
  onRespondPresenter,
  onUpdateSettings,
  onChangeMovieClick,
  onEndPartyForAll,
}: ChatSidebarProps) {
  const [draft, setDraft] = useState('');
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [reactingMessageId, setReactingMessageId] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    if (activeTab === 'chat') {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, activeTab]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    onSendMessage(trimmed);
    setDraft('');
    setShowEmojiPicker(false);
    onTyping(false);
  };

  const handleDraftChange = (value: string) => {
    setDraft(value);
    onTyping(value.trim().length > 0);
    if (typingTimeoutRef.current !== null) clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = window.setTimeout(() => {
      onTyping(false);
    }, 1800);
  };

  const pendingCount = pendingJoinRequests.length + presenterRequests.length;

  return (
    <aside className="flex h-full flex-col bg-[#121216] border-l border-white/10">
      {/* Header Tabs */}
      <div className="flex items-center justify-between border-b border-white/10 px-3 py-2.5">
        <div className="flex items-center gap-1 rounded-xl bg-[#09090B] p-1">
          <button
            id="sidebar-tab-chat"
            type="button"
            onClick={() => onChangeTab('chat')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              activeTab === 'chat'
                ? 'bg-[#8B5CF6] text-white'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <MessageSquare size={13} />
            Chat
          </button>

          <button
            id="sidebar-tab-people"
            type="button"
            onClick={() => onChangeTab('people')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              activeTab === 'people'
                ? 'bg-[#8B5CF6] text-white'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Users size={13} />
            People ({participants.length})
            {pendingCount > 0 && isHost && (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-[#EC4899] px-1 text-[10px] font-bold text-white">
                {pendingCount}
              </span>
            )}
          </button>

          {isHost && (
            <button
              id="sidebar-tab-host"
              type="button"
              onClick={() => onChangeTab('host')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                activeTab === 'host'
                  ? 'bg-[#8B5CF6] text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Shield size={13} />
              Host
            </button>
          )}
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
            aria-label="Close sidebar"
          >
            <X size={16} />
          </button>
        )}
      </div>

      {/* CHAT TAB */}
      {activeTab === 'chat' && (
        <div className="flex min-h-0 flex-1 flex-col">
          {isHost && messages.length > 0 && (
            <div className="flex items-center justify-between border-b border-white/5 px-4 py-2 text-[11px] text-zinc-400">
              <span>Live room chat</span>
              <button
                type="button"
                onClick={onClearChat}
                className="inline-flex items-center gap-1 text-zinc-400 hover:text-rose-400"
              >
                <Trash2 size={12} />
                Clear chat
              </button>
            </div>
          )}

          <div id="chat-messages-list" className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
            {messages.length === 0 && (
              <div className="py-12 text-center text-xs text-zinc-500">
                Say hello! Messages and reactions appear here in real time.
              </div>
            )}

            {messages.map((msg) => {
              if (msg.type === 'system') {
                return (
                  <div
                    key={msg.id}
                    className="py-1 text-center text-[11px] text-zinc-500"
                  >
                    {msg.text}
                  </div>
                );
              }

              const isMe = msg.senderId === localParticipantId;
              const timeStr = new Date(msg.timestamp).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              });

              return (
                <div key={msg.id} className="group flex items-start gap-2.5">
                  <AvatarBadge
                    name={msg.senderName}
                    avatarId={msg.senderAvatarId}
                    size="sm"
                    className="mt-0.5"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span
                        className={`text-xs font-semibold ${
                          isMe ? 'text-[#C4B5FD]' : 'text-white'
                        }`}
                      >
                        {msg.senderName}
                      </span>
                      <span className="text-[10px] text-zinc-500">{timeStr}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setReactingMessageId((cur) => (cur === msg.id ? null : msg.id))
                        }
                        className="ml-auto rounded p-0.5 text-zinc-500 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-white/10 hover:text-zinc-200"
                        title="React to message"
                      >
                        <Smile size={13} />
                      </button>
                    </div>

                    <p
                      className="mt-0.5 break-words text-sm leading-relaxed text-zinc-200"
                      dangerouslySetInnerHTML={{ __html: msg.text }}
                    />

                    {reactingMessageId === msg.id && (
                      <div className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-[#18181B] border border-white/10 px-2 py-1">
                        {SUPPORTED_REACTIONS.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => {
                              onReactMessage(msg.id, emoji);
                              setReactingMessageId(null);
                            }}
                            className="text-sm transition-transform hover:scale-125"
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    )}

                    {Object.keys(msg.reactions).length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {Object.entries(msg.reactions).map(([emoji, users]) => {
                          const reacted = users.includes(localParticipantId);
                          return (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => onReactMessage(msg.id, emoji)}
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] transition-colors ${
                                reacted
                                  ? 'bg-[#8B5CF6]/25 border border-[#8B5CF6]/50 text-white'
                                  : 'bg-white/5 border border-white/10 text-zinc-300 hover:bg-white/10'
                              }`}
                            >
                              <span>{emoji}</span>
                              <span>{users.length}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            <div ref={endRef} />
          </div>

          {typingUsers.length > 0 && (
            <div className="px-4 py-1 text-[11px] text-zinc-400">
              {typingUsers.join(', ')} {typingUsers.length === 1 ? 'is' : 'are'} typing…
            </div>
          )}

          {/* Chat Composer */}
          <div className="relative border-t border-white/10 p-3">
            {showEmojiPicker && (
              <div className="absolute bottom-full left-3 right-3 mb-2 grid grid-cols-6 gap-1 rounded-2xl bg-[#18181B] border border-white/10 p-2 shadow-cinema">
                {QUICK_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => setDraft((d) => `${d}${em}`)}
                    className="rounded-lg py-1.5 text-lg hover:bg-white/10"
                  >
                    {em}
                  </button>
                ))}
              </div>
            )}

            {!settings.chatEnabled && !isHost ? (
              <div className="rounded-xl bg-[#18181B] px-3 py-2.5 text-center text-xs text-zinc-400">
                Chat is currently disabled by the host.
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowEmojiPicker((v) => !v)}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#18181B] text-zinc-400 hover:text-white"
                  title="Emoji picker"
                >
                  <Smile size={17} />
                </button>
                <input
                  id="chat-message-input"
                  type="text"
                  maxLength={1000}
                  value={draft}
                  onChange={(e) => handleDraftChange(e.target.value)}
                  placeholder="Send a message…"
                  className="cinema-input py-2 text-xs"
                />
                <button
                  id="chat-send-btn"
                  type="submit"
                  disabled={!draft.trim()}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#8B5CF6] text-white transition-colors hover:bg-[#7C3AED] disabled:opacity-40"
                  aria-label="Send message"
                >
                  <Send size={15} />
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* PEOPLE TAB */}
      {activeTab === 'people' && (
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Pending Join Requests (Host only) */}
          {isHost && pendingJoinRequests.length > 0 && (
            <div className="rounded-2xl border border-[#8B5CF6]/40 bg-[#8B5CF6]/10 p-3 space-y-2.5">
              <div className="text-xs font-semibold text-[#C4B5FD]">
                Join Requests ({pendingJoinRequests.length})
              </div>
              {pendingJoinRequests.map((req) => (
                <div
                  key={req.requestId}
                  className="flex items-center justify-between gap-2 rounded-xl bg-[#121216] p-2.5"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <AvatarBadge name={req.displayName} avatarId={req.avatarId} size="xs" />
                    <span className="truncate text-xs font-medium text-white">
                      {req.displayName}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onApproveJoin(req.requestId, true)}
                      className="rounded-lg bg-emerald-600 p-1.5 text-white hover:bg-emerald-500"
                      title="Approve"
                    >
                      <Check size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => onApproveJoin(req.requestId, false)}
                      className="rounded-lg bg-rose-600 p-1.5 text-white hover:bg-rose-500"
                      title="Decline"
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Presenter Requests (Host only) */}
          {isHost && presenterRequests.length > 0 && (
            <div className="rounded-2xl border border-[#EC4899]/40 bg-[#EC4899]/10 p-3 space-y-2.5">
              <div className="text-xs font-semibold text-pink-200">
                Requests to Present ({presenterRequests.length})
              </div>
              {presenterRequests.map((req) => (
                <div
                  key={req.participantId}
                  className="flex items-center justify-between gap-2 rounded-xl bg-[#121216] p-2.5"
                >
                  <span className="truncate text-xs font-medium text-white">
                    {req.displayName}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onRespondPresenter(req.participantId, true)}
                      className="rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-medium text-white"
                    >
                      Allow
                    </button>
                    <button
                      type="button"
                      onClick={() => onRespondPresenter(req.participantId, false)}
                      className="rounded-lg bg-zinc-700 px-2 py-1 text-[11px] text-zinc-200"
                    >
                      Deny
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Active Participants */}
          <div className="space-y-2">
            {participants.map((p) => {
              const speaking = speakingIds.includes(p.id);
              const isMe = p.id === localParticipantId;
              const isPinned = pinnedParticipantId === p.id;
              return (
                <div
                  key={p.id}
                  className="rounded-2xl bg-[#18181B] border border-white/5 p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <AvatarBadge
                        name={p.displayName}
                        avatarId={p.avatarId}
                        size="sm"
                        speaking={speaking}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-semibold text-white">
                            {p.displayName} {isMe ? '(You)' : ''}
                          </span>
                          {p.role === 'host' && <Crown size={12} className="text-amber-400" />}
                          {p.handRaised && <Hand size={12} className="text-amber-400" />}
                        </div>
                        <div className="text-[10px] text-zinc-400">
                          {p.connectionQuality}
                          {p.stats.rttMs > 0 ? ` · ${p.stats.rttMs}ms` : ''}
                          {p.stats.packetLossPct > 0 ? ` · ${p.stats.packetLossPct}% loss` : ''}
                          {p.isBuffering ? ' · Buffering' : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onTogglePin(p.id)}
                        className={`rounded-lg p-1.5 transition-colors ${
                          isPinned
                            ? 'bg-[#8B5CF6] text-white'
                            : 'text-zinc-400 hover:bg-white/10 hover:text-white'
                        }`}
                        title={isPinned ? 'Unpin' : 'Pin'}
                      >
                        <Pin size={13} />
                      </button>

                      {isHost && !isMe && (
                        <>
                          <button
                            type="button"
                            onClick={() => onHostMuteParticipant(p.id, !p.micMutedByHost)}
                            className={`rounded-lg p-1.5 transition-colors ${
                              p.micMutedByHost
                                ? 'bg-rose-600/20 text-rose-400'
                                : 'text-zinc-400 hover:bg-white/10 hover:text-white'
                            }`}
                            title={
                              p.micMutedByHost
                                ? 'Allow participant to unmute mic'
                                : 'Mute participant microphone'
                            }
                          >
                            {p.micMutedByHost ? <MicOff size={13} /> : <Mic size={13} />}
                          </button>

                          {!p.canPresent && (
                            <button
                              type="button"
                              onClick={() => onRespondPresenter(p.id, true)}
                              className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-emerald-400"
                              title="Grant presenter permission"
                            >
                              <UserCheck size={13} />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => onKickParticipant(p.id)}
                            className="rounded-lg p-1.5 text-zinc-400 hover:bg-rose-500/20 hover:text-rose-400"
                            title="Remove from room"
                          >
                            <UserMinus size={13} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* HOST CONTROLS TAB */}
      {activeTab === 'host' && isHost && (
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className="rounded-2xl bg-[#18181B] border border-white/5 p-4 space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Room Security
            </h3>

            <HostToggleRow
              icon={settings.locked ? <Lock size={14} className="text-amber-400" /> : <Unlock size={14} className="text-zinc-400" />}
              label="Lock Room"
              desc="Prevent new participants from joining"
              checked={settings.locked}
              onChange={(v) => onUpdateSettings({ locked: v })}
            />

            <HostToggleRow
              icon={<UserCheck size={14} className="text-[#8B5CF6]" />}
              label="Approve Join Requests"
              desc="Require host admission in lobby"
              checked={settings.requireApproval}
              onChange={(v) => onUpdateSettings({ requireApproval: v })}
            />

            <HostToggleRow
              icon={<MessageSquare size={14} className="text-emerald-400" />}
              label="Enable Live Chat"
              desc="Allow guests to send messages"
              checked={settings.chatEnabled}
              onChange={(v) => onUpdateSettings({ chatEnabled: v })}
            />

            <HostToggleRow
              icon={<Film size={14} className="text-[#EC4899]" />}
              label="Pause When Anyone Buffers"
              desc="Hold playback automatically on stalls"
              checked={settings.pauseOnBuffer}
              onChange={(v) => onUpdateSettings({ pauseOnBuffer: v })}
            />
          </div>

          <div className="rounded-2xl bg-[#18181B] border border-white/5 p-4 space-y-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                Who Can Control Playback
              </label>
              <select
                value={settings.playbackControl}
                onChange={(e) =>
                  onUpdateSettings({ playbackControl: e.target.value as PlaybackControlPolicy })
                }
                className="cinema-input py-2 text-xs"
              >
                <option value="host-only">Host Only</option>
                <option value="everyone">Everyone in Room</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                Who Can Present / Screen Share
              </label>
              <select
                value={settings.presenterPolicy}
                onChange={(e) =>
                  onUpdateSettings({ presenterPolicy: e.target.value as PresenterPolicy })
                }
                className="cinema-input py-2 text-xs"
              >
                <option value="host-only">Host Only</option>
                <option value="approved">Host Approval Required</option>
                <option value="everyone">Everyone Can Present</option>
              </select>
            </div>
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={onChangeMovieClick}
              className="cinema-btn-secondary w-full py-2.5 text-xs"
            >
              <Film size={15} />
              Change Local Movie
            </button>

            <button
              id="host-end-party-btn"
              type="button"
              onClick={onEndPartyForAll}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-rose-600/90 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-rose-600"
            >
              End Watch Party for Everyone
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}

function HostToggleRow({
  icon,
  label,
  desc,
  checked,
  onChange,
}: {
  icon: React.ReactNode;
  label: string;
  desc: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3">
      <div className="flex items-start gap-2.5">
        <div className="mt-0.5">{icon}</div>
        <div>
          <div className="text-xs font-medium text-white">{label}</div>
          <div className="text-[11px] text-zinc-400">{desc}</div>
        </div>
      </div>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 accent-[#8B5CF6]"
      />
    </label>
  );
}
