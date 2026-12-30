/** Room IDs and invite links. The server will take over creating rooms later. */
export const ROOM_ID_LENGTH = 6;

/** I, L and O are left out because they are easy to misread. */
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
const ROOM_PARAM = 'room';

export function createRoomId(): string {
  // Bytes past the last full multiple would make some letters more likely.
  const limit = 256 - (256 % LETTERS.length);
  let id = '';
  while (id.length < ROOM_ID_LENGTH) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    if (byte < limit) id += LETTERS[byte % LETTERS.length];
  }
  return id;
}

/** Returns the room ID in capitals, or null if the text isn't one. */
export function parseRoomId(text: string): string | null {
  // Checked before capitalising, because "ß" would turn into the two letters "SS".
  const id = text.trim();
  return /^[A-Za-z]{6}$/.test(id) ? id.toUpperCase() : null;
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
