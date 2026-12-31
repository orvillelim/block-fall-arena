/** What the game screen tells the player about pauses and results. */
import type { RoomSession } from '../services/roomSession';
import type { Result } from './resultOverlay';

export type MatchView = Pick<
  RoomSession,
  'state' | 'me' | 'enemy' | 'match' | 'online' | 'startsAt' | 'reconnectBy' | 'isPlaying' | 'hasWon'
>;

/** For an opponent whose seat is already empty. */
const NO_NAME = 'Your opponent';

/** Why the game stands still, or null if it doesn't need explaining. */
export function pauseText({ state, me, enemy, match, online, reconnectBy }: MatchView, now: number): string | null {
  if (!online) return 'Connection lost. Reconnecting…';
  if (state?.status === 'connection_error') {
    const seconds = Math.max(0, Math.ceil((reconnectBy - now) / 1000));
    if (enemy?.connection === 'disconnected') return `${enemy.name} is away. The match ends in ${seconds} s.`;
    if (me?.connection === 'disconnected') return 'Coming back…';
  }
  if (match?.toppedOut && state?.status === 'playing') return 'Waiting for the result…';
  return null;
}

export function matchResult({ state, enemy, hasWon }: MatchView): { result: Result; reason: string } {
  const name = enemy?.name ?? NO_NAME;
  if (hasWon === null) {
    if (state?.reason === 'both_disconnected') return { result: 'stopped', reason: 'Both players lost their connection.' };
    // Doesn't say who, because it can also be a bug in the game.
    if (state?.reason === 'illegal_move') {
      return { result: 'stopped', reason: 'The match was stopped because a move didn’t follow the rules.' };
    }
    return { result: 'stopped', reason: 'Something went wrong on the server.' };
  }
  if (hasWon) {
    if (state?.reason === 'left') return { result: 'won', reason: `${name} left the match.` };
    if (state?.reason === 'disconnected') return { result: 'won', reason: `${name} was away for too long.` };
    if (state?.reason === 'too_slow') return { result: 'won', reason: `${name} took too long to place a piece.` };
    return { result: 'won', reason: `${name}’s blocks reached the top.` };
  }
  if (state?.reason === 'disconnected') return { result: 'lost', reason: 'You were away for too long.' };
  if (state?.reason === 'too_slow') return { result: 'lost', reason: 'You took too long to place a piece.' };
  return { result: 'lost', reason: 'Your blocks reached the top.' };
}

/** What the other player is doing about another match. */
export function rematchText({ me, enemy, online }: MatchView): string {
  if (!online) return 'Connection lost. Reconnecting…';
  if (!enemy) return `${NO_NAME} has left.`;
  if (me?.ready) return `Waiting for ${enemy.name}…`;
  if (enemy.ready) return `${enemy.name} wants to play again.`;
  return enemy.connection === 'disconnected' ? `${enemy.name} is away.` : '';
}
