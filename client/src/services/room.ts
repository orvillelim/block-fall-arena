/** Room IDs and invite links. The server creates the rooms. */
import { isRoomId } from '../../../shared/src/room-id';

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
