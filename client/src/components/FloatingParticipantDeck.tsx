import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  CornerDownRight,
  Eye,
  EyeOff,
  Maximize2,
  Minimize2,
  Move,
  User,
  Users,
} from 'lucide-react';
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
  fullMode?: boolean;
  initialViewCount?: 1 | 2;
  onTogglePin: (participantId: string) => void;
}

type CornerSnap = 'bottom-right' | 'bottom-left' | 'top-left' | 'top-right';
type DeckSize = 'sm' | 'md' | 'lg';

const CORNER_ORDER: CornerSnap[] = ['bottom-right', 'bottom-left', 'top-left', 'top-right'];

export function FloatingParticipantDeck({
  participants,
  localParticipantId,
  cameraTracks,
  speakingIds,
  pinnedParticipantId,
  mirrorLocal,
  coupleMode = false,
  fullMode = false,
  initialViewCount = 2,
  onTogglePin,
}: FloatingParticipantDeckProps) {
  const [hidden, setHidden] = useState(false);
  // In Full Mode & Couple Mode: 1 = Front person only, 2 = Front person + mini self-view
  const [viewCount, setViewCount] = useState<1 | 2>(initialViewCount);
  const [frontCycleIdx, setFrontCycleIdx] = useState(0);
  const [deckSize, setDeckSize] = useState<DeckSize>('md');
  const [corner, setCorner] = useState<CornerSnap>('bottom-right');
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const deckRef = useRef<HTMLDivElement | null>(null);
  const dragSessionRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    maxX: number;
    maxY: number;
    moved: boolean;
  } | null>(null);

  // Sync view count when switching into fullMode / coupleMode
  useEffect(() => {
    setViewCount(initialViewCount);
  }, [initialViewCount, fullMode]);

  const remoteParticipants = useMemo(
    () => participants.filter((p) => p.id !== localParticipantId),
    [participants, localParticipantId]
  );

  const localParticipant = useMemo(
    () => participants.find((p) => p.id === localParticipantId) ?? null,
    [participants, localParticipantId]
  );

  // Build visible tiles:
  // - In Full Mode or Couple Mode: strictly 1 (front person only) or 2 (front person + mini self)
  // - In Floating Video / Fullscreen Movie mode: user can also toggle 1/2 or show up to 4
  const { primaryTiles, miniSelf } = useMemo(() => {
    const isFocusedTwoOrOne = fullMode || coupleMode;

    if (isFocusedTwoOrOne) {
      // Pick the Front Person: pinned remote -> cycled remote -> speaking remote -> first remote -> self if alone
      let frontPerson: Participant | null = null;
      if (remoteParticipants.length > 0) {
        const pinnedRemote = remoteParticipants.find((p) => p.id === pinnedParticipantId);
        if (pinnedRemote && frontCycleIdx === 0) {
          frontPerson = pinnedRemote;
        } else {
          frontPerson = remoteParticipants[frontCycleIdx % remoteParticipants.length];
        }
      } else {
        frontPerson = localParticipant;
      }

      const showMiniSelf =
        viewCount === 2 &&
        Boolean(localParticipant) &&
        Boolean(frontPerson) &&
        frontPerson?.id !== localParticipant?.id;

      return {
        primaryTiles: frontPerson ? [frontPerson] : [],
        miniSelf: showMiniSelf ? localParticipant : null,
      };
    }

    // Standard floating overlay mode
    const filtered = viewCount === 1 && remoteParticipants.length > 0
      ? [remoteParticipants[frontCycleIdx % remoteParticipants.length]]
      : [...participants].sort((a, b) => {
          if (a.id === pinnedParticipantId) return -1;
          if (b.id === pinnedParticipantId) return 1;
          if (a.id === localParticipantId) return 1;
          if (b.id === localParticipantId) return -1;
          return 0;
        });

    return {
      primaryTiles: filtered,
      miniSelf: null,
    };
  }, [
    fullMode,
    coupleMode,
    remoteParticipants,
    localParticipant,
    pinnedParticipantId,
    frontCycleIdx,
    viewCount,
    participants,
    localParticipantId,
  ]);

  const clampIntoParent = useCallback((x: number, y: number) => {
    const el = deckRef.current;
    const parent = el?.offsetParent as HTMLElement | null;
    if (!el || !parent) return { x: Math.max(8, x), y: Math.max(8, y) };
    const maxX = Math.max(8, parent.clientWidth - el.offsetWidth - 8);
    const maxY = Math.max(8, parent.clientHeight - el.offsetHeight - 8);
    return {
      x: Math.min(maxX, Math.max(8, x)),
      y: Math.min(maxY, Math.max(8, y)),
    };
  }, []);

  // Keep freely placed floating deck inside bounds when window resizes or phone rotates
  useEffect(() => {
    if (!position) return;
    const onResize = () => {
      setPosition((prev) => (prev ? clampIntoParent(prev.x, prev.y) : null));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [position, clampIntoParent]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Allow tapping buttons inside the deck without hijacking them as drags
    if ((e.target as HTMLElement).closest('button')) return;
    e.stopPropagation();

    const el = deckRef.current;
    if (!el) return;
    const parent = el.offsetParent as HTMLElement | null;
    const rect = el.getBoundingClientRect();
    const parentRect = parent?.getBoundingClientRect() ?? {
      left: 0,
      top: 0,
      width: window.innerWidth,
      height: window.innerHeight,
    };

    const originX = rect.left - parentRect.left;
    const originY = rect.top - parentRect.top;
    const maxX = Math.max(8, parentRect.width - rect.width - 8);
    const maxY = Math.max(8, parentRect.height - rect.height - 8);

    dragSessionRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX,
      originY,
      maxX,
      maxY,
      moved: false,
    };

    setDragging(true);
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    e.stopPropagation();

    const dx = e.clientX - session.startX;
    const dy = e.clientY - session.startY;
    if (!session.moved && Math.hypot(dx, dy) < 3) return;
    session.moved = true;

    const nextX = Math.min(session.maxX, Math.max(8, session.originX + dx));
    const nextY = Math.min(session.maxY, Math.max(8, session.originY + dy));
    setPosition({ x: nextX, y: nextY });
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    e.stopPropagation();
    dragSessionRef.current = null;
    setDragging(false);
    try {
      deckRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const cycleCornerSnap = (e: React.MouseEvent) => {
    e.stopPropagation();
    const nextIdx = (CORNER_ORDER.indexOf(corner) + 1) % CORNER_ORDER.length;
    setCorner(CORNER_ORDER[nextIdx]);
    setPosition(null);
  };

  const cycleSize = (e: React.MouseEvent) => {
    e.stopPropagation();
    setDeckSize((cur) => (cur === 'sm' ? 'md' : cur === 'md' ? 'lg' : 'sm'));
    setPosition((prev) => (prev ? clampIntoParent(prev.x, prev.y) : null));
  };

  if (hidden) {
    return (
      <button
        id="floating-show-video-btn"
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setHidden(false);
        }}
        className="absolute right-3 top-14 z-30 inline-flex items-center gap-1.5 rounded-full bg-black/75 border border-white/15 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-md hover:bg-black/90 shadow-lg"
      >
        <Eye size={13} />
        Show Video
      </button>
    );
  }

  const cornerClasses: Record<CornerSnap, string> = {
    'top-right': 'top-14 right-3',
    'bottom-right': 'bottom-20 right-3',
    'bottom-left': 'bottom-20 left-3',
    'top-left': 'top-14 left-3',
  };

  const widthClass: Record<DeckSize, string> = {
    sm: 'w-36 sm:w-44',
    md: 'w-44 sm:w-56',
    lg: 'w-56 sm:w-72',
  };

  return (
    <div
      ref={deckRef}
      id="floating-participant-deck"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onClick={(e) => e.stopPropagation()}
      style={
        position
          ? { left: `${position.x}px`, top: `${position.y}px` }
          : undefined
      }
      className={`absolute z-30 flex flex-col gap-1.5 rounded-2xl bg-black/65 border p-1.5 backdrop-blur-md shadow-cinema touch-none select-none ${
        dragging
          ? 'cursor-grabbing border-[#8B5CF6] ring-2 ring-[#8B5CF6]/40 scale-[1.02]'
          : 'cursor-grab border-white/15 transition-[border-color,box-shadow,transform] duration-150'
      } ${position ? '' : cornerClasses[corner]} ${widthClass[deckSize]}`}
    >
      {/* Compact Drag Header & 1/2 Video Controls */}
      <div className="flex items-center justify-between gap-1 px-1 text-[10px] text-zinc-300">
        <span className="inline-flex items-center gap-1 font-medium truncate">
          <Move size={11} className="shrink-0 text-[#8B5CF6]" />
          {fullMode
            ? viewCount === 1
              ? 'Front'
              : 'Duo'
            : coupleMode
              ? 'Couple'
              : 'Drag'}
        </span>

        <div className="flex items-center gap-0.5">
          {/* Toggle 1 Person (Front Only) vs 2 People (Front + Self) */}
          <button
            id="floating-toggle-count-btn"
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setViewCount((c) => (c === 1 ? 2 : 1));
            }}
            className="inline-flex items-center gap-0.5 rounded-md bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-[#8B5CF6]"
            title={
              viewCount === 1
                ? 'Showing front person only — click to show both (2)'
                : 'Showing 2 videos — click for front person only (1)'
            }
          >
            {viewCount === 1 ? <User size={10} /> : <Users size={10} />}
            <span>{viewCount}</span>
          </button>

          {/* Switch Front Person when 2+ remote participants exist */}
          {remoteParticipants.length > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setFrontCycleIdx((i) => (i + 1) % remoteParticipants.length);
              }}
              className="rounded-md p-1 text-zinc-300 hover:bg-white/15 hover:text-white"
              title="Switch front person"
            >
              <ChevronRight size={11} />
            </button>
          )}

          {/* Quick Snap to Next Corner */}
          <button
            type="button"
            onClick={cycleCornerSnap}
            className="rounded-md p-1 text-zinc-300 hover:bg-white/15 hover:text-white"
            title="Move to next corner"
          >
            <CornerDownRight size={11} />
          </button>

          {/* Resize Small / Medium / Large */}
          <button
            type="button"
            onClick={cycleSize}
            className="rounded-md p-1 text-zinc-300 hover:bg-white/15 hover:text-white"
            title="Resize floating video"
          >
            {deckSize === 'lg' ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
          </button>

          {/* Hide Overlay */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setHidden(true);
            }}
            className="rounded-md p-1 text-zinc-300 hover:bg-white/15 hover:text-white"
            title="Hide floating video"
          >
            <EyeOff size={11} />
          </button>
        </div>
      </div>

      {/* Primary Floating Video(s) */}
      <div className="relative flex flex-col gap-1.5 max-h-[52vh] overflow-y-auto">
        {primaryTiles.map((p, idx) => {
          const isMe = p.id === localParticipantId;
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
              compact={idx > 0 || deckSize === 'sm'}
              className="aspect-video w-full"
            />
          );
        })}

        {/* Compact Mini Self-View in 2-Person Full / Couple Mode */}
        {miniSelf && (
          <VideoTile
            participant={miniSelf}
            videoTrack={cameraTracks[miniSelf.id] ?? null}
            isLocal
            mirrorVideo={mirrorLocal}
            isPinned={pinnedParticipantId === miniSelf.id}
            isSpeaking={speakingIds.includes(miniSelf.id)}
            onTogglePin={onTogglePin}
            compact
            className="aspect-video w-24 sm:w-28 self-end"
          />
        )}
      </div>
    </div>
  );
}
