import '@fontsource-variable/fredoka';
import './ui/theme.css';
import { DISPLAY_NAME } from './config';
import { sampleOpponent } from './services/opponent';
import { createRoomId, parseRoomId, roomParam, roomUrl } from './services/room';
import { loadUsername } from './services/username';
import { showGame } from './ui/gameScreen';
import { showLobby } from './ui/lobbyScreen';
import { showMenu } from './ui/menuScreen';

const root = document.querySelector<HTMLElement>('#app')!;
let closeScreen = () => {};

function show(open: () => void | (() => void)): void {
  closeScreen();
  root.replaceChildren();
  closeScreen = open() ?? (() => {});
}

/** Shows the lobby if the address has a room in it, otherwise the menu. */
function showFromAddress(): void {
  const param = roomParam(location.href);
  const roomId = param === null ? null : parseRoomId(param);
  if (roomId) {
    show(() => showLobby(root, { roomId, onStart: play, onLeave: () => goTo(null) }));
    return;
  }
  if (param !== null) history.replaceState(null, '', roomUrl(location.href, null));
  show(() =>
    showMenu(root, {
      error: param === null ? undefined : 'That invite link has a room ID that isn’t valid.',
      onCreate: () => goTo(createRoomId()),
      onJoin: goTo,
    }),
  );
}

function goTo(roomId: string | null): void {
  history.pushState(null, '', roomUrl(location.href, roomId));
  showFromAddress();
}

function play(): void {
  show(() =>
    showGame(root, {
      username: loadUsername(),
      opponent: sampleOpponent(),
      onPlayAgain: play,
      onMenu: () => goTo(null),
    }),
  );
}

document.title = DISPLAY_NAME;
window.addEventListener('popstate', showFromAddress);
showFromAddress();
