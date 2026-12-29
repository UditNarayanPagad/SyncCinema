import { useEffect, useRef } from 'react';
import {
  Crown,
  Hand,
  Loader2,
  MicOff,
  Pin,
  PinOff,
  Wifi,
  WifiLow,
  WifiOff,
} from 'lucide-react';
import type { Participant } from '@shared/types';
import { AvatarBadge } from './AvatarBadge';

interface VideoTileProps {
  participant: Participant;
  videoTrack: MediaStreamTrack | null;
  isLocal: boolean;
  mirrorVideo?: boolean;
  isPinned: boolean;
  isSpeaking: boolean;
  onTogglePin: (participantId: string) => void;
  compact?: boolean;
  className?: string;
}

export function VideoTile({
  participant,
  videoTrack,
  isLocal,
  mirrorVideo = false,
  isPinned,
  isSpeaking,
  onTogglePin,
  compact = false,
  className = '',
}: VideoTileProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (videoTrack && participant.camEnabled) {
      const stream = new MediaStream([videoTrack]);
      el.srcObject = stream;
      void el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
    return () => {
      if (el) el.srcObject = null;
    };
  }, [videoTrack, participant.camEnabled]);

  const showVideo = Boolean(videoTrack && participant.camEnabled);

  const QualityIcon =
    participant.connectionQuality === 'poor'
      ? WifiOff
      : participant.connectionQuality === 'fair'
        ? WifiLow
        : Wifi;

  const qualityColor =
    participant.connectionQuality === 'excellent'
      ? 'text-emerald-400'
      : participant.connectionQuality === 'good'
        ? 'text-emerald-300'
        : participant.connectionQuality === 'fair'
          ? 'text-amber-400'
          : 'text-rose-400';

  return (
    <div
      data-participant-tile={participant.id}
      data-has-video={showVideo ? 'true' : 'false'}
      className={`group relative overflow-hidden rounded-2xl bg-[#141418] border transition-all ${
        isSpeaking
          ? 'border-emerald-400/90 shadow-[0_0_0_2px_rgba(52,211,153,0.35)]'
          : isPinned
            ? 'border-[#8B5CF6]/70'
            : 'border-white/10'
      } ${className}`}
    >
      {showVideo ? (
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          className={`h-full w-full object-cover ${mirrorVideo ? 'scale-x-[-1]' : ''}`}
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-b from-[#19191E] to-[#111115] p-3">
          <AvatarBadge
            name={participant.displayName}
            avatarId={participant.avatarId}
            size={compact ? 'md' : 'lg'}
            speaking={isSpeaking}
          />
        </div>
      )}

      {/* Top-Left Status Badges */}
      <div className="absolute left-2 top-2 flex items-center gap-1.5">
        {participant.handRaised && (
          <span
            className="inline-flex items-center gap-1 rounded-full bg-amber-500/90 px-2 py-0.5 text-[10px] font-semibold text-zinc-950 shadow"
            title="Hand raised"
          >
            <Hand size={11} />
          </span>
        )}
        {participant.isBuffering && (
          <span className="inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-medium text-amber-300 backdrop-blur-sm">
            <Loader2 size={11} className="animate-spin" />
            Buffering
          </span>
        )}
      </div>

      {/* Top-Right Pin Button */}
      <button
        type="button"
        onClick={() => onTogglePin(participant.id)}
        className={`absolute right-2 top-2 rounded-lg p-1.5 backdrop-blur-md transition-opacity ${
          isPinned
            ? 'bg-[#8B5CF6] text-white opacity-100'
            : 'bg-black/55 text-zinc-200 opacity-0 group-hover:opacity-100 hover:bg-black/80'
        }`}
        title={isPinned ? 'Unpin participant' : 'Pin participant'}
      >
        {isPinned ? <PinOff size={13} /> : <Pin size={13} />}
      </button>

      {/* Bottom Name + Mic + Quality Strip */}
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2.5 pb-2 pt-5">
        <div className="flex min-w-0 items-center gap-1.5">
          {participant.role === 'host' && (
            <Crown size={12} className="shrink-0 text-amber-400" />
          )}
          <span className="truncate text-xs font-medium text-white drop-shadow">
            {participant.displayName}
            {isLocal ? ' (You)' : ''}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {!participant.micEnabled && (
            <span
              className="flex h-5 w-5 items-center justify-center rounded-full bg-rose-600/90 text-white"
              title={participant.micMutedByHost ? 'Muted by host' : 'Microphone muted'}
            >
              <MicOff size={11} />
            </span>
          )}
          <span
            className={`flex h-5 w-5 items-center justify-center rounded-full bg-black/50 ${qualityColor}`}
            title={`Connection: ${participant.connectionQuality}${
              participant.stats.rttMs ? ` (${participant.stats.rttMs}ms)` : ''
            }`}
          >
            <QualityIcon size={11} />
          </span>
        </div>
      </div>
    </div>
  );
}
