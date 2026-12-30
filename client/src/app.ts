import '@fontsource-variable/fredoka';
import './ui/theme.css';
import { DISPLAY_NAME } from './config';
import { createRoom } from './services/api';
import { parseRoomId, roomParam, roomUrl } from './services/room';
import { RoomSession } from './services/roomSession';
import { loadSeat } from './services/savedMatch';
import { loadUsername } from './services/username';
import { showGame } from './ui/gameScreen';
import { showJoin } from './ui/joinScreen';
import { showLobby } from './ui/lobbyScreen';
import { showMenu } from './ui/menuScreen';
import type { Screen } from './ui/screen';

const root = document.querySelector<HTMLElement>('#app')!;
let screen: Screen = {};
let session: RoomSession | null = null;

function show(open: () => Screen | void): void {
  screen.close?.();
  root.replaceChildren();
  screen = open() ?? {};
}

/** Opens what the address asks for: the menu, or a room. */
function showFromAddress(): void {
  const param = roomParam(location.href);
  const roomId = param === null ? null : parseRoomId(param);
  if (!roomId) {
    goToMenu(param === null ? undefined : 'That invite link has a room ID that isn’t valid.');
  } else if (loadSeat(roomId)) {
    // The page was reloaded, so take the same seat back.
    enterRoom(roomId);
  } else {
    show(() => showJoin(root, { roomId, onJoin: () => enterRoom(roomId), onBack: () => visit(null) }));
  }
}

function goToMenu(error?: string): void {
  if (roomParam(location.href) !== null) history.replaceState(null, '', roomUrl(location.href, null));
  show(() =>
    showMenu(root, {
      error,
      async onCreate() {
        const menu = screen;
        const roomId = await createRoom();
        // The player may have gone somewhere else while waiting.
        if (screen !== menu) return;
        visit(roomId);
        enterRoom(roomId);
      },
      onJoin(roomId) {
        visit(roomId);
        enterRoom(roomId);
      },
    }),
  );
}

function visit(roomId: string | null): void {
  history.pushState(null, '', roomUrl(location.href, roomId));
  if (!roomId) goToMenu();
}

function leaveRoom(): void {
  session?.leave();
  session = null;
}

/** Joins the room. From here on, the room's state decides which screen is open. */
function enterRoom(roomId: string): void {
  let shown = '';
  const onLeave = () => {
    leaveRoom();
    visit(null);
  };
  const current = new RoomSession({
    roomId,
    name: loadUsername(),
    onChange() {
      const wanted = isGameShown(current) ? `game ${current.match!.matchId}` : 'lobby';
      if (wanted === shown) {
        screen.update?.();
        return;
      }
      shown = wanted;
      show(() =>
        wanted === 'lobby'
          ? showLobby(root, { roomId, session: current, onLeave })
          : showGame(root, { session: current, onLeave }),
      );
    },
    onEnd(reason) {
      session = null;
      goToMenu(reason);
    },
  });
  session = current;
  shown = 'lobby';
  show(() => showLobby(root, { roomId, session: current, onLeave }));
}

function isGameShown({ state, match }: RoomSession): boolean {
  // A room can also fail before its first match. The lobby deals with that.
  return match !== null && state !== null && state.status !== 'waiting' && state.status !== 'ready';
}

document.title = DISPLAY_NAME;
window.addEventListener('popstate', () => {
  leaveRoom();
  showFromAddress();
});
showFromAddress();
