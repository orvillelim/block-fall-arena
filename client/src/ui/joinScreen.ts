import { createBackdrop } from './backdrop';
import { setColorLetters } from './colorLetters';
import { createUsernameField } from './usernameField';

export interface JoinOptions {
  roomId: string;
  onJoin(): void;
  onBack(): void;
}

/** Shown to someone opening an invite link, so they can pick a name before taking a seat. */
export function showJoin(root: HTMLElement, { roomId, onJoin, onBack }: JoinOptions): void {
  const screen = document.createElement('main');
  screen.className = 'join';
  screen.innerHTML = `
    <h1 class="lobby-heading">You’re invited to room</h1>
    <p class="room-id"></p>
    <form class="menu-actions" novalidate>
      <div class="lobby-actions">
        <button type="button" class="button quiet back">Main menu</button>
        <button type="submit" class="button primary">Join</button>
      </div>
    </form>`;

  setColorLetters(screen.querySelector('.room-id')!, roomId);
  const form = screen.querySelector('form')!;
  form.prepend(createUsernameField());
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    onJoin();
  });
  screen.querySelector('.back')!.addEventListener('click', onBack);
  root.append(createBackdrop(), screen);
}
