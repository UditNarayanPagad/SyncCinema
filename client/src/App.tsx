import { useCallback, useEffect, useState } from 'react';
import type { RoomPublicInfo } from '@shared/types';
import { fetchRoomInfo } from './lib/api';
import type { LocalMovieInspection } from './lib/capabilities';
import { findRoomHistory, type RoomHistoryItem } from './lib/roomHistory';
import { CreateRoomPage } from './pages/CreateRoomPage';
import { LandingPage } from './pages/LandingPage';
import { PreJoinLobby, type LobbyJoinConfig } from './pages/PreJoinLobby';
import { WatchRoomPage } from './pages/WatchRoomPage';

type AppRoute =
  | { view: 'landing' }
  | { view: 'create'; initialRoomName?: string }
  | {
      view: 'lobby';
      roomInfo: RoomPublicInfo;
      hostToken?: string;
      participantId?: string;
      initialLocalMovie: LocalMovieInspection | null;
    }
  | {
      view: 'room';
      roomId: string;
      hostToken?: string;
      participantId?: string;
      joinConfig: LobbyJoinConfig;
      initialLocalMovie: LocalMovieInspection | null;
    };

function readStoredProfile(): { displayName: string; avatarId: string } {
  try {
    const raw = localStorage.getItem('synccinema.profile');
    if (raw) {
      const parsed = JSON.parse(raw) as { displayName?: string; avatarId?: string };
      return {
        displayName: parsed.displayName || '',
        avatarId: parsed.avatarId || 'violet',
      };
    }
  } catch {
    // ignore storage errors
  }
  return { displayName: '', avatarId: 'violet' };
}

export function App() {
  const initialProfile = readStoredProfile();
  const [displayName, setDisplayName] = useState(initialProfile.displayName);
  const [avatarId, setAvatarId] = useState(initialProfile.avatarId);
  const [route, setRoute] = useState<AppRoute>({ view: 'landing' });
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [loadingRoom, setLoadingRoom] = useState(false);

  const handleChangeProfile = useCallback((name: string, avatar: string) => {
    setDisplayName(name);
    setAvatarId(avatar);
    try {
      localStorage.setItem(
        'synccinema.profile',
        JSON.stringify({ displayName: name, avatarId: avatar })
      );
    } catch {
      // ignore
    }
  }, []);

  const navigateToRoomLobby = useCallback(
    async (idOrCode: string, explicitHistory?: RoomHistoryItem) => {
      setGlobalError(null);
      setLoadingRoom(true);
      try {
        const info = await fetchRoomInfo(idOrCode);
        // Automatically recover stored hostToken & participantId from history so refreshing or rejoining restores Host status!
        const stored = explicitHistory ?? findRoomHistory(info.roomId) ?? findRoomHistory(idOrCode);
        window.history.pushState({}, '', `/room/${info.roomId}`);
        setRoute({
          view: 'lobby',
          roomInfo: info,
          hostToken: stored?.hostToken,
          participantId: stored?.participantId,
          initialLocalMovie: null,
        });
      } catch (err) {
        setGlobalError(err instanceof Error ? err.message : 'Invalid room code or link.');
        window.history.replaceState({}, '', '/');
        setRoute({ view: 'landing' });
      } finally {
        setLoadingRoom(false);
      }
    },
    []
  );

  // Handle direct invite link opens or browser refreshes on /room/<roomId>
  useEffect(() => {
    const syncFromUrl = () => {
      const match = /^\/room\/([a-zA-Z0-9_-]+)/.exec(window.location.pathname);
      if (match) {
        void navigateToRoomLobby(match[1]);
      } else if (window.location.pathname === '/create') {
        setRoute({ view: 'create' });
      } else {
        setRoute({ view: 'landing' });
      }
    };

    syncFromUrl();
    window.addEventListener('popstate', syncFromUrl);
    return () => window.removeEventListener('popstate', syncFromUrl);
  }, [navigateToRoomLobby]);

  if (loadingRoom) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#09090B] text-white">
        <div className="h-9 w-9 animate-spin rounded-full border-2 border-white/15 border-t-[#8B5CF6]" />
        <p className="mt-4 text-sm text-zinc-400">Checking room availability…</p>
      </div>
    );
  }

  if (route.view === 'create') {
    return (
      <CreateRoomPage
        displayName={displayName}
        avatarId={avatarId}
        initialRoomName={route.initialRoomName}
        onChangeProfile={handleChangeProfile}
        onBack={() => {
          window.history.pushState({}, '', '/');
          setRoute({ view: 'landing' });
        }}
        onEnterLobby={({ roomId, roomCode, roomName, hostToken, participantId, initialMovie }) => {
          window.history.pushState({}, '', `/room/${roomId}`);
          setRoute({
            view: 'lobby',
            roomInfo: {
              roomId,
              roomCode,
              name: roomName,
              hasPassword: false,
              locked: false,
              requireApproval: false,
              participantCount: 0,
              activeShareMode: 'none',
              movieTitle: initialMovie?.title ?? null,
              transportMode: 'mesh',
            },
            hostToken,
            participantId,
            initialLocalMovie: initialMovie,
          });
        }}
      />
    );
  }

  if (route.view === 'lobby') {
    return (
      <PreJoinLobby
        roomInfo={route.roomInfo}
        isHost={Boolean(route.hostToken)}
        displayName={displayName}
        avatarId={avatarId}
        onChangeProfile={handleChangeProfile}
        onBack={() => {
          window.history.pushState({}, '', '/');
          setRoute({ view: 'landing' });
        }}
        onJoinNow={(joinConfig) => {
          handleChangeProfile(joinConfig.displayName, joinConfig.avatarId);
          setRoute({
            view: 'room',
            roomId: route.roomInfo.roomId,
            hostToken: route.hostToken,
            participantId: route.participantId,
            joinConfig,
            initialLocalMovie: route.initialLocalMovie,
          });
        }}
      />
    );
  }

  if (route.view === 'room') {
    return (
      <WatchRoomPage
        roomId={route.roomId}
        hostToken={route.hostToken}
        initialParticipantId={route.participantId}
        joinConfig={route.joinConfig}
        initialLocalMovie={route.initialLocalMovie}
        onExitRoom={(reason) => {
          if (reason) setGlobalError(reason);
          window.history.pushState({}, '', '/');
          setRoute({ view: 'landing' });
        }}
      />
    );
  }

  return (
    <LandingPage
      displayName={displayName}
      avatarId={avatarId}
      onChangeProfile={handleChangeProfile}
      onOpenCreateRoom={(initialRoomName) => {
        setGlobalError(null);
        window.history.pushState({}, '', '/create');
        setRoute({ view: 'create', initialRoomName });
      }}
      onJoinRoomCode={(code) => void navigateToRoomLobby(code)}
      onRejoinHistory={(item) => void navigateToRoomLobby(item.roomId, item)}
      joinError={globalError}
    />
  );
}

export default App;
