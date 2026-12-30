import { createBackdrop } from './backdrop';
import { setColorLetters } from './colorLetters';
import type { Screen } from './screen';

export interface LoadingOptions {
  roomId: string;
  /** What the player is waiting for. */
  getText(): string;
  onCancel(): void;
}

/** Shown until the server has answered, so a room only opens if the player is really in it. */
export function showLoading(root: HTMLElement, { roomId, getText, onCancel }: LoadingOptions): Screen {
  const screen = document.createElement('main');
  screen.className = 'loading';
  screen.innerHTML = `
    <h1 class="lobby-heading">Room ID</h1>
    <p class="room-id"></p>
    <div class="spinner" aria-hidden="true"></div>
    <p class="lobby-notice" role="status"></p>
    <button type="button" class="button quiet cancel">Cancel</button>`;

  setColorLetters(screen.querySelector('.room-id')!, roomId);
  screen.querySelector('.cancel')!.addEventListener('click', onCancel);
  const update = () => {
    screen.querySelector('.lobby-notice')!.textContent = getText();
  };
  update();
  root.append(createBackdrop(), screen);
  return { update };
}
