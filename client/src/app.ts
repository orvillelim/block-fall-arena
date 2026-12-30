import '@fontsource-variable/fredoka';
import './ui/theme.css';
import { DISPLAY_NAME } from './config';
import { checkRoom, createRoom } from './services/api';
import { claimSeat, deleteOldSeats, RoomSession, type ClaimedSeat } from './services/roomSession';
import { showGame } from './ui/gameScreen';
import { showJoin } from './ui/joinScreen';
import { showLoading } from './ui/loadingScreen';
import { showLobby } from './ui/lobbyScreen';
import { showMenu } from './ui/menuScreen';
import type { Screen } from './ui/screen';
import { loadUsername, parseRoomId, roomParam, roomUrl } from './util';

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
  } else {
    void openLink(roomId);
  }
}

async function openLink(roomId: string): Promise<void> {
  const onBack = () => visit(null);
  show(() => showLoading(root, { roomId, getText: () => 'Looking for room…', onCancel: onBack }));
  const loading = screen;
  try {
    await findPlace(roomId, (seat) => {
      // Someone coming back has a name already.
      if (seat) enterRoom(roomId, seat);
      else show(() => showJoin(root, { roomId, onJoin: () => enterRoom(roomId, null), onBack }));
    });
  } catch (problem) {
    if (screen === loading) goToMenu((problem as Error).message);
  }
}

/**
 * Looks for the player's own seat, then for an empty one. Throws an error if there is neither.
 * `onFound` isn't called if the player has gone somewhere else in the meantime.
 */
async function findPlace(roomId: string, onFound: (seat: ClaimedSeat | null) => void): Promise<void> {
  const from = screen;
  const seat = await claimSeat(roomId);
  // The player's own seat can be what makes the room full.
  if (!seat && screen === from) await checkRoom(roomId);
  if (screen === from) onFound(seat);
  else seat?.hold.release();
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
        enterRoom(roomId, null);
      },
      onJoin: (roomId) =>
        findPlace(roomId, (seat) => {
          visit(roomId);
          enterRoom(roomId, seat);
        }),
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
function enterRoom(roomId: string, seat: ClaimedSeat | null): void {
  let shown = '';
  const onLeave = () => {
    leaveRoom();
    visit(null);
  };
  const getText = () => (current.isReconnecting ? 'Can’t reach the room. Reconnecting…' : 'Entering room…');
  const open = (name: string): Screen => {
    if (name === 'loading') return showLoading(root, { roomId, getText, onCancel: onLeave });
    if (name === 'lobby') return showLobby(root, { roomId, session: current, onLeave });
    return showGame(root, { session: current, onLeave });
  };
  const update = () => {
    const wanted = screenFor(current);
    if (wanted === shown) {
      screen.update?.();
      return;
    }
    shown = wanted;
    show(() => open(wanted));
  };
  const current = new RoomSession({
    roomId,
    name: loadUsername(),
    seat,
    onChange: update,
    onEnd(reason) {
      session = null;
      goToMenu(reason);
    },
  });
  session = current;
  update();
}

function screenFor({ state, match }: RoomSession): string {
  if (!state) return 'loading';
  // A room can also fail before its first match. The lobby deals with that.
  const isGame = match !== null && state.status !== 'waiting' && state.status !== 'ready';
  return isGame ? `game ${match.matchId}` : 'lobby';
}

deleteOldSeats();
document.title = DISPLAY_NAME;
window.addEventListener('popstate', () => {
  leaveRoom();
  showFromAddress();
});
showFromAddress();
