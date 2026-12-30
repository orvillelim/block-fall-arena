/** Requests to the game server, other than the match itself. */

/** Creates a room and returns its ID. Throws an error with a message for the player. */
export async function createRoom(): Promise<string> {
  let response: Response;
  try {
    response = await fetch('/api/rooms', { method: 'POST' });
  } catch {
    throw new Error('Can’t reach the game server. Check your connection and try again.');
  }
  if (response.status === 429) throw new Error('Too many new rooms. Try again in a minute.');
  if (!response.ok) throw new Error('Couldn’t create a room. Try again.');
  return ((await response.json()) as { roomId: string }).roomId;
}
