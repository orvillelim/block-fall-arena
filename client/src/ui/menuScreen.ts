import { DISPLAY_NAME } from '../config';
import { ROOM_ID_LENGTH } from '../../../shared/src/room-id';
import { parseRoomId } from '../util';
import { createBackdrop } from './backdrop';
import { setColorLetters } from './colorLetters';
import { createUsernameField } from './usernameField';

export interface MenuOptions {
  /** A problem to show, such as a bad invite link or a room that has closed. */
  error?: string;
  /** An error it throws is shown to the player. */
  onCreate(): Promise<void>;
  /** The same goes for this one. */
  onJoin(roomId: string): Promise<void>;
}

export function showMenu(root: HTMLElement, { error, onCreate, onJoin }: MenuOptions): void {
  const screen = document.createElement('main');
  screen.className = 'menu';
  screen.innerHTML = `
    <h1 class="title"></h1>
    <div class="menu-actions">
      <button type="button" class="button primary create">Create game room</button>
      <form class="field" novalidate>
        <label for="room-id">Enter room ID</label>
        <div class="field-row">
          <input id="room-id" class="room-input" type="text" maxlength="${ROOM_ID_LENGTH}"
            autocomplete="off" autocapitalize="characters" spellcheck="false" aria-describedby="room-error" />
          <button type="submit" class="button">Join</button>
        </div>
        <p id="room-error" class="error" role="alert"></p>
      </form>
    </div>`;

  setColorLetters(screen.querySelector('.title')!, DISPLAY_NAME);
  screen.querySelector('.menu-actions')!.prepend(createUsernameField());

  const input = screen.querySelector<HTMLInputElement>('#room-id')!;
  const message = screen.querySelector('.error')!;
  const showError = (text: string, isAboutInput = text !== '') => {
    message.textContent = text;
    input.setAttribute('aria-invalid', String(isAboutInput));
  };
  if (error) showError(error, false);

  const create = screen.querySelector<HTMLButtonElement>('.create')!;
  const join = screen.querySelector<HTMLButtonElement>('[type=submit]')!;
  /** Waits for the server, and shows what went wrong. */
  const attempt = async (action: () => Promise<void>) => {
    create.disabled = join.disabled = input.readOnly = true;
    showError('');
    try {
      await action();
    } catch (problem) {
      showError((problem as Error).message, false);
    }
    create.disabled = join.disabled = input.readOnly = false;
  };
  create.addEventListener('click', () => attempt(onCreate));

  input.addEventListener('input', () => {
    const cursor = input.selectionStart;
    input.value = input.value.toUpperCase();
    input.setSelectionRange(cursor, cursor);
    showError('');
  });
  screen.querySelector('form')!.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (join.disabled) return;
    const roomId = parseRoomId(input.value);
    if (roomId) {
      join.textContent = 'Checking…';
      await attempt(() => onJoin(roomId));
      join.textContent = 'Join';
    } else {
      showError(`Room IDs are ${ROOM_ID_LENGTH} letters, like QKRTAB.`);
      input.focus();
    }
  });

  root.append(createBackdrop(), screen);
}
