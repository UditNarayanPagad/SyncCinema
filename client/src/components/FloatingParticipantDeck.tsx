import { useRef, useState } from 'react';
import { Eye, EyeOff, GripHorizontal, Maximize2, Minimize2, UserX } from 'lucide-react';
import type { Participant } from '@shared/types';
import { VideoTile } from './VideoTile';

interface FloatingParticipantDeckProps {
  participants: Participant[];
  localParticipantId: string;
  cameraTracks: Record<string, MediaStreamTrack | null>;
  speakingIds: string[];
  pinnedParticipantId: string | null;
  mirrorLocal: boolean;
  coupleMode?: boolean;
  onTogglePin: (participantId: string) => void;
}

type CornerSnap = 'top-right' | 'bottom-right' | 'bottom-left' | 'top-left';

export function FloatingParticipantDeck({
  participants,
  localParticipantId,
  cameraTracks,
  speakingIds,
  pinnedParticipantId,
  mirrorLocal,
  coupleMode = false,
  onTogglePin,
}: FloatingParticipantDeckProps) {
  const [hidden, setHidden] = useState(false);
  const [hideSelf, setHideSelf] = useState(false);
  const [largeSize, setLargeSize] = useState(false);
  const [corner, setCorner] = useState<CornerSnap>('bottom-right');
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number } | null>(null);

  const dragStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const deckRef = useRef<HTMLDivElement | null>(null);

  const visibleParticipants = participants.filter((p) =>
    hideSelf ? p.id !== localParticipantId : true
  );

  // In couple mode, put partner first and self smaller below
  const ordered = [...visibleParticipants].sort((a, b) => {
    if (a.id === pinnedParticipantId) return -1;
    if (b.id === pinnedParticipantId) return 1;
    if (a.id === localParticipantId) return 1;
    if (b.id === localParticipantId) return -1;
    return 0;
  });

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!deckRef.current) return;
    const rect = deckRef.current.getBoundingClientRect();
    const parent = deckRef.current.offsetParent as HTMLElement | null;
    const parentRect = parent?.getBoundingClientRect() ?? { left: 0, top: 0 };
    dragStartRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      originX: rect.left - parentRect.left,
      originY: rect.top - parentRect.top,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.pointerX;
    const dy = e.clientY - dragStartRef.current.pointerY;
    setDragOffset({
      x: Math.max(8, dragStartRef.current.originX + dx),
      y: Math.max(8, dragStartRef.current.originY + dy),
    });
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (!dragStartRef.current || !deckRef.current) return;
    const parent = deckRef.current.offsetParent as HTMLElement | null;
    const parentRect = parent?.getBoundingClientRect();
    if (parentRect && dragOffset) {
      // Snap cleanly to nearest corner!
      const isRight = dragOffset.x + deckRef.current.offsetWidth / 2 > parentRect.width / 2;
      const isBottom = dragOffset.y + deckRef.current.offsetHeight / 2 > parentRect.height / 2;
      const nextCorner: CornerSnap = isBottom
        ? isRight
          ? 'bottom-right'
          : 'bottom-left'
        : isRight
          ? 'top-right'
          : 'top-left';
      setCorner(nextCorner);
      setDragOffset(null);
    }
    dragStartRef.current = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  if (hidden) {
    return (
      <button
        type="button"
        onClick={() => setHidden(false)}
        className="absolute right-4 top-4 z-30 inline-flex items-center gap-1.5 rounded-full bg-black/70 border border-white/15 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-md hover:bg-black/85"
      >
        <Eye size={14} />
        Show Participants ({participants.length})
      </button>
    );
  }

  const cornerClasses: Record<CornerSnap, string> = {
    'top-right': 'top-4 right-4',
    'bottom-right': 'bottom-20 right-4',
    'bottom-left': 'bottom-20 left-4',
    'top-left': 'top-4 left-4',
  };

  const widthClass = largeSize ? 'w-64 sm:w-80' : 'w-44 sm:w-56';

  return (
    <div
      ref={deckRef}
      style={
        dragOffset
          ? { left: `${dragOffset.x}px`, top: `${dragOffset.y}px` }
          : undefined
      }
      className={`absolute z-30 flex flex-col gap-2 rounded-2xl bg-black/55 border border-white/15 p-2 backdrop-blur-md shadow-cinema ${
        dragOffset ? '' : cornerClasses[corner]
      } ${widthClass}`}
    >
      {/* Drag Handle & Controls */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className="flex cursor-grab active:cursor-grabbing items-center justify-between gap-1 px-1 text-[11px] text-zinc-300 select-none"
      >
        <span className="inline-flex items-center gap-1 font-medium">
          <GripHorizontal size={13} className="text-zinc-400" />
          {coupleMode ? 'Couple View' : 'Call Overlay'}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setHideSelf((v) => !v);
            }}
            className={`rounded p-1 hover:bg-white/10 ${hideSelf ? 'text-[#8B5CF6]' : 'text-zinc-400'}`}
            title={hideSelf ? 'Show self-view' : 'Hide self-view'}
          >
            <UserX size={12} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setLargeSize((v) => !v);
            }}
            className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
            title={largeSize ? 'Shrink overlay' : 'Enlarge overlay'}
          >
            {largeSize ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setHidden(true);
            }}
            className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
            title="Hide participants overlay"
          >
            <EyeOff size={12} />
          </button>
        </div>
      </div>

      {/* Tiles */}
      <div className="flex flex-col gap-2 max-h-[56vh] overflow-y-auto">
        {ordered.map((p, idx) => {
          const isMe = p.id === localParticipantId;
          const isSmallSelf = coupleMode && isMe && ordered.length > 1;
          return (
            <VideoTile
              key={p.id}
              participant={p}
              videoTrack={cameraTracks[p.id] ?? null}
              isLocal={isMe}
              mirrorVideo={isMe && mirrorLocal}
              isPinned={pinnedParticipantId === p.id}
              isSpeaking={speakingIds.includes(p.id)}
              onTogglePin={onTogglePin}
              compact={isSmallSelf || idx > 0}
              className={isSmallSelf ? 'aspect-video h-20 self-end w-32' : 'aspect-video w-full'}
            />
          );
        })}
      </div>
    </div>
  );
}
