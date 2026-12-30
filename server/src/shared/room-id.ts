/** Room IDs. Same letters and length as the client's `services/room.ts`. */
export const ROOM_ID_LENGTH = 6;

/** I, L and O are left out because they are easy to misread. */
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';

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

export function isRoomId(text: string): boolean {
  return /^[A-Z]{6}$/.test(text);
}
