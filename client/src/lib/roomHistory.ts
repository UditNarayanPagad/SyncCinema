export interface RoomHistoryItem {
  roomId: string;
  roomCode: string;
  roomName: string;
  role: 'host' | 'guest';
  hostToken?: string;
  participantId?: string;
  lastMovieTitle?: string | null;
  hasPassword?: boolean;
  joinedAt: number;
  lastActiveAt: number;
}

const HISTORY_STORAGE_KEY = 'synccinema.room_history.v1';
const MAX_HISTORY_ITEMS = 15;

export function getRoomHistory(): RoomHistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as RoomHistoryItem[])
      .filter((item) => item && typeof item.roomId === 'string' && typeof item.roomCode === 'string')
      .sort((a, b) => b.lastActiveAt - a.lastActiveAt)
      .slice(0, MAX_HISTORY_ITEMS);
  } catch {
    return [];
  }
}

function writeHistory(items: RoomHistoryItem[]): void {
  try {
    localStorage.setItem(
      HISTORY_STORAGE_KEY,
      JSON.stringify(items.slice(0, MAX_HISTORY_ITEMS))
    );
  } catch {
    // Ignore quota/private-mode storage errors
  }
}

export function saveRoomHistoryEntry(
  entry: Partial<RoomHistoryItem> & { roomId: string }
): RoomHistoryItem[] {
  const existing = getRoomHistory();
  const idx = existing.findIndex((i) => i.roomId === entry.roomId);
  const now = Date.now();

  if (idx >= 0) {
    const prev = existing[idx];
    const merged: RoomHistoryItem = {
      ...prev,
      ...entry,
      // Never accidentally wipe hostToken on subsequent updates unless explicitly replaced
      hostToken: entry.hostToken ?? prev.hostToken,
      participantId: entry.participantId ?? prev.participantId,
      role: entry.hostToken || prev.hostToken ? 'host' : (entry.role ?? prev.role),
      lastMovieTitle:
        entry.lastMovieTitle !== undefined ? entry.lastMovieTitle : prev.lastMovieTitle,
      lastActiveAt: entry.lastActiveAt ?? now,
    };
    const next = [merged, ...existing.filter((_, i) => i !== idx)];
    writeHistory(next);
    return next;
  }

  const created: RoomHistoryItem = {
    roomId: entry.roomId,
    roomCode: entry.roomCode || entry.roomId,
    roomName: entry.roomName || 'Watch Party',
    role: entry.hostToken ? 'host' : (entry.role ?? 'guest'),
    hostToken: entry.hostToken,
    participantId: entry.participantId,
    lastMovieTitle: entry.lastMovieTitle ?? null,
    hasPassword: entry.hasPassword,
    joinedAt: entry.joinedAt ?? now,
    lastActiveAt: entry.lastActiveAt ?? now,
  };
  const next = [created, ...existing].slice(0, MAX_HISTORY_ITEMS);
  writeHistory(next);
  return next;
}

export function findRoomHistory(idOrCode: string): RoomHistoryItem | undefined {
  const clean = idOrCode.trim();
  const upper = clean.toUpperCase();
  const stripped = upper.replace(/[^A-Z0-9]/g, '');
  return getRoomHistory().find(
    (item) =>
      item.roomId === clean ||
      item.roomCode.toUpperCase() === upper ||
      item.roomCode.toUpperCase().replace(/[^A-Z0-9]/g, '') === stripped
  );
}

export function removeRoomHistoryEntry(roomId: string): RoomHistoryItem[] {
  const next = getRoomHistory().filter((item) => item.roomId !== roomId);
  writeHistory(next);
  return next;
}

export function clearRoomHistory(): void {
  try {
    localStorage.removeItem(HISTORY_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function formatRelativeTime(timestampMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(timestampMs).toLocaleDateString();
}
