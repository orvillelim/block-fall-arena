import type { Action } from '../game/main';

const REPEAT_DELAY_MS = 170;
const REPEAT_EVERY_MS = 50;

interface KeyBinding {
  press: Action;
  release?: Action;
  repeats?: boolean;
}

const KEYS: Record<string, KeyBinding> = {
  ArrowLeft: { press: 'left', repeats: true },
  ArrowRight: { press: 'right', repeats: true },
  ArrowDown: { press: 'softDropStart', release: 'softDropStop' },
  ArrowUp: { press: 'rotateClockwise' },
  KeyX: { press: 'rotateClockwise' },
  KeyZ: { press: 'rotateAnticlockwise' },
  Space: { press: 'hardDrop' },
};

/** Sends key presses as game actions until the returned function is called. */
export function listenToKeyboard(dispatch: (action: Action) => void): () => void {
  const held = new Set<string>();
  let repeatTimer: number | undefined;
  let repeatingKey: string | undefined;

  const stopRepeating = () => {
    clearTimeout(repeatTimer);
    repeatingKey = undefined;
  };

  const startRepeating = (code: string, action: Action) => {
    stopRepeating();
    repeatingKey = code;
    const repeat = () => {
      dispatch(action);
      repeatTimer = window.setTimeout(repeat, REPEAT_EVERY_MS);
    };
    repeatTimer = window.setTimeout(repeat, REPEAT_DELAY_MS);
  };

  const release = (code: string) => {
    if (!held.delete(code)) return;
    if (repeatingKey === code) stopRepeating();
    const action = KEYS[code].release;
    if (action) dispatch(action);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const binding = KEYS[event.code];
    if (!binding || event.metaKey || event.ctrlKey || event.altKey) return;
    // Stops Space from scrolling the page or clicking a focused button.
    event.preventDefault();
    if (held.has(event.code)) return;
    held.add(event.code);
    dispatch(binding.press);
    if (binding.repeats) startRepeating(event.code, binding.press);
  };

  const onKeyUp = (event: KeyboardEvent) => {
    if (!KEYS[event.code]) return;
    event.preventDefault();
    release(event.code);
  };

  // Key-up events are lost while the window is not focused.
  const releaseAll = () => [...held].forEach(release);

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', releaseAll);
  return () => {
    releaseAll();
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', releaseAll);
  };
}
