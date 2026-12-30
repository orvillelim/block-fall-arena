/** What a tab needs to take its seat back after a reload. Kept per room, and gone when the tab closes. */
import type { OutgoingPayload } from '../../../shared/src/protocol';
import type { GameSnapshot } from '../game/main';

/** The enemy, as far as their results have arrived. */
export interface Enemy {
  /** Their newest payload. */
  seq: number;
  score: number;
  board: string;
}

export interface SavedMatch {
  matchId: string;
  game: GameSnapshot;
  enemy: Enemy;
  /** The newest payloads sent, in case the server asks for them again. */
  sent: OutgoingPayload[];
  toppedOut: boolean;
}

export interface SavedSeat {
  /** Works like a password for the seat. */
  token: string;
  match: SavedMatch | null;
}

const key = (roomId: string) => `arena.seat.${roomId}`;

export function loadSeat(roomId: string): SavedSeat | null {
  try {
    return JSON.parse(sessionStorage.getItem(key(roomId)) ?? 'null') as SavedSeat | null;
  } catch {
    return null;
  }
}

export function saveSeat(roomId: string, seat: SavedSeat): void {
  try {
    sessionStorage.setItem(key(roomId), JSON.stringify(seat));
  } catch {
    // Storage can be blocked or full. The match goes on, but can't survive a reload.
  }
}

export function clearSeat(roomId: string): void {
  try {
    sessionStorage.removeItem(key(roomId));
  } catch {
    // Nothing was saved either.
  }
}
