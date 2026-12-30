/** Small helpers for room links and the player's name. */
import { MAX_NAME_LENGTH } from '../../shared/src/protocol';
import { isRoomId } from '../../shared/src/room-id';

// --- Room IDs and invite links ---

const ROOM_PARAM = 'room';

/** Returns the room ID in capitals, or null if the text isn't one. */
export function parseRoomId(text: string): string | null {
  const id = text.trim();
  // Only plain letters, because capitalising "ß" would turn it into the two letters "SS".
  if (!/^[A-Za-z]*$/.test(id)) return null;
  const capitals = id.toUpperCase();
  return isRoomId(capitals) ? capitals : null;
}

/** The raw room value in a page address, or null if there isn't one. */
export function roomParam(href: string): string | null {
  return new URL(href).searchParams.get(ROOM_PARAM);
}

/** The page address for a room, or for the menu when there is no room. */
export function roomUrl(href: string, roomId: string | null): string {
  const url = new URL(href);
  url.search = '';
  url.hash = '';
  if (roomId) url.searchParams.set(ROOM_PARAM, roomId);
  return url.href;
}

// --- The player's name, kept in this browser ---

const USERNAME_KEY = 'arena.username';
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
  const saved = parseUsername(readUsername() ?? '');
  if (saved) return saved;
  const name = generateUsername();
  saveUsername(name);
  return name;
}

export function saveUsername(name: string): void {
  try {
    localStorage.setItem(USERNAME_KEY, name);
  } catch {
    // Storage can be blocked or full. The name still works until the page closes.
  }
}

function readUsername(): string | null {
  try {
    return localStorage.getItem(USERNAME_KEY);
  } catch {
    return null;
  }
}
