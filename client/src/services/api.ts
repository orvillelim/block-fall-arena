/** Requests to the game server, other than the match itself. Errors have a message for the player. */
import type { ErrorCode } from '../../../shared/src/protocol';
import { REFUSED } from './roomSession';

/** Creates a room and returns its ID. */
export async function createRoom(): Promise<string> {
  const response = await request('/api/rooms', { method: 'POST' });
  if (response.status === 429) throw new Error('Too many new rooms. Try again in a minute.');
  if (!response.ok) throw new Error('Couldn’t create a room. Try again.');
  return ((await response.json()) as { roomId: string }).roomId;
}

/** Throws an error if a new player can't join the room. */
export async function checkRoom(roomId: string): Promise<void> {
  const response = await request(`/api/rooms/${roomId}`);
  if (response.ok) return;
  if (response.status === 429) throw new Error('Too many tries. Try again in a minute.');
  const { error } = (await response.json().catch(() => ({}))) as { error?: ErrorCode };
  throw new Error((error && REFUSED[error]) ?? 'Couldn’t open the room. Try again.');
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(path, init);
  } catch {
    throw new Error('Can’t reach the game server. Check your connection and try again.');
  }
}
