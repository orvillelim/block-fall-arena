import { roomUrl } from '../services/room';
import { createBackdrop } from './backdrop';
import { setColorLetters } from './colorLetters';
import { createUsernameField } from './usernameField';

export interface LobbyOptions {
  roomId: string;
  onStart(): void;
  onLeave(): void;
}

export function showLobby(root: HTMLElement, { roomId, onStart, onLeave }: LobbyOptions): void {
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
      <div class="player-slot you"></div>
      <span class="versus" aria-hidden="true">VS</span>
      <div class="player-slot waiting">Waiting for opponent…</div>
    </div>
    <div class="lobby-actions">
      <button type="button" class="button quiet leave">Leave</button>
      <button type="button" class="button primary start">Start</button>
    </div>`;

  setColorLetters(screen.querySelector('.room-id')!, roomId);
  screen.querySelector('.you')!.append(createUsernameField());
  screen.querySelector('.start')!.addEventListener('click', onStart);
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

  root.append(createBackdrop(), screen);
}
