import type { Player } from '../../../shared/src/room-state';
import { roomUrl } from '../services/room';
import type { RoomSession } from '../services/roomSession';
import { createBackdrop } from './backdrop';
import { setColorLetters } from './colorLetters';
import type { Screen } from './screen';

export interface LobbyOptions {
  roomId: string;
  session: Pick<RoomSession, 'state' | 'me' | 'enemy' | 'online' | 'ready'>;
  onLeave(): void;
}

export function showLobby(root: HTMLElement, { roomId, session, onLeave }: LobbyOptions): Screen {
  const screen = document.createElement('main');
  screen.className = 'lobby';
  screen.innerHTML = `
    <h1 class="lobby-heading">Room ID</h1>
    <p class="room-id"></p>
    <div class="invite">
      <button type="button" class="button invite-button">Invite</button>
      <p class="invite-status" role="status"></p>
      <input class="invite-link" type="text" readonly hidden aria-label="Invite link" />
    </div>
    <div class="players">
      <div class="player-slot you"><p class="slot-name"></p><p class="slot-status"></p></div>
      <span class="versus" aria-hidden="true">VS</span>
      <div class="player-slot opponent"><p class="slot-name"></p><p class="slot-status"></p></div>
    </div>
    <p class="lobby-notice" role="status"></p>
    <div class="lobby-actions">
      <button type="button" class="button quiet leave">Leave</button>
      <button type="button" class="button primary ready">Ready</button>
    </div>`;

  setColorLetters(screen.querySelector('.room-id')!, roomId);
  const readyButton = screen.querySelector<HTMLButtonElement>('.ready')!;
  readyButton.addEventListener('click', () => session.ready());
  screen.querySelector('.leave')!.addEventListener('click', onLeave);

  const status = screen.querySelector('.invite-status')!;
  const linkField = screen.querySelector<HTMLInputElement>('.invite-link')!;
  screen.querySelector('.invite-button')!.addEventListener('click', async () => {
    const link = roomUrl(location.href, roomId);
    try {
      await navigator.clipboard.writeText(link);
      status.textContent = 'Link copied. Send it to a friend.';
      linkField.hidden = true;
    } catch {
      status.textContent = 'Copy this link and send it to a friend.';
      linkField.value = link;
      linkField.hidden = false;
      linkField.select();
    }
  });

  const showPlayer = (selector: string, player: Player | null, emptyText: string) => {
    const slot = screen.querySelector(selector)!;
    slot.classList.toggle('waiting', !player);
    slot.classList.toggle('is-ready', player?.ready === true);
    slot.querySelector('.slot-name')!.textContent = player?.name ?? '';
    slot.querySelector('.slot-status')!.textContent = player ? playerStatus(player) : emptyText;
  };

  const update = () => {
    const { state, me, enemy, online } = session;
    showPlayer('.you', me, 'Joining…');
    showPlayer('.opponent', enemy, 'Waiting for opponent…');
    screen.querySelector('.lobby-notice')!.textContent = notice(session);
    readyButton.disabled = !online || !enemy || me?.ready === true || state?.status === 'waiting';
  };
  update();
  root.append(createBackdrop(), screen);
  return { update };
}

function playerStatus({ connection, ready }: Player): string {
  if (connection === 'disconnected') return 'Away';
  return ready ? 'Ready' : 'Not ready';
}

function notice({ state, me, enemy, online }: LobbyOptions['session']): string {
  if (!state) return 'Connecting…';
  if (!online) return 'Connection lost. Reconnecting…';
  if (state.status === 'failed') return 'Something went wrong on the server. Press Ready to try again.';
  if (me?.ready && enemy) return `Waiting for ${enemy.name}…`;
  return enemy ? 'The match starts when you are both ready.' : '';
}
