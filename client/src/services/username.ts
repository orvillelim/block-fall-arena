/** The player's name, kept in this browser. */
import { MAX_NAME_LENGTH } from '../../../shared/src/protocol';

const STORAGE_KEY = 'arena.username';
const FIRST = ['Jolly', 'Happy', 'Sunny', 'Lucky', 'Zippy', 'Bouncy', 'Cosmic', 'Mighty', 'Snazzy', 'Peppy', 'Breezy', 'Dizzy'];
const SECOND = ['Panda', 'Otter', 'Koala', 'Tiger', 'Llama', 'Gecko', 'Puffin', 'Fox', 'Bunny', 'Yak', 'Moose', 'Dragon'];

const pick = (words: string[]) => words[Math.floor(Math.random() * words.length)];

export function generateUsername(): string {
  return `${pick(FIRST)}${pick(SECOND)}${10 + Math.floor(Math.random() * 90)}`;
}

/** Returns the tidied name, or null if it is empty or too long. */
export function parseUsername(text: string): string | null {
  const name = text.trim().replace(/\s+/g, ' ');
  return name.length >= 1 && name.length <= MAX_NAME_LENGTH ? name : null;
}

/** The saved name. The first visit generates and saves one. */
export function loadUsername(): string {
  const saved = parseUsername(readSaved() ?? '');
  if (saved) return saved;
  const name = generateUsername();
  saveUsername(name);
  return name;
}

export function saveUsername(name: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, name);
  } catch {
    // Storage can be blocked or full. The name still works until the page closes.
  }
}

function readSaved(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}
