import { expect, it } from 'vitest';
import type { GameRoomState } from '../../shared/src/room-state';
import { matchResult, pauseText, rematchText } from '../src/ui/matchText';
import { matchView, player } from './helpers/session';

it.each<[Partial<GameRoomState>, string, string]>([
  [{ winner: 'player1', reason: 'topped_out' }, 'won', 'Ben’s blocks reached the top.'],
  [{ winner: 'player1', reason: 'left' }, 'won', 'Ben left the match.'],
  [{ winner: 'player1', reason: 'disconnected' }, 'won', 'Ben was away for too long.'],
  [{ winner: 'player1', reason: 'too_slow' }, 'won', 'Ben took too long to place a piece.'],
  [{ winner: 'player2', reason: 'too_slow' }, 'lost', 'You took too long to place a piece.'],
  [{ winner: 'player2', reason: 'topped_out' }, 'lost', 'Your blocks reached the top.'],
  [{ winner: 'player2', reason: 'disconnected' }, 'lost', 'You were away for too long.'],
  [{ status: 'failed', reason: 'both_disconnected' }, 'stopped', 'Both players lost their connection.'],
  [
    { status: 'failed', reason: 'illegal_move' },
    'stopped',
    'The match was stopped because a move didn’t follow the rules.',
  ],
  [{ status: 'failed', reason: 'internal_error' }, 'stopped', 'Something went wrong on the server.'],
])('explains the result %o', (state, result, reason) => {
  expect(matchResult(matchView({ status: 'finished', ...state }))).toEqual({ result, reason });
});

it('explains a pause', () => {
  const away = player('Ben', { connection: 'disconnected' });
  const view = matchView({
    status: 'connection_error',
    players: { player1: player('Ana'), player2: away },
    reconnectWithinMs: 42_000,
  });
  expect(pauseText(view, view.reconnectBy - 41_500)).toBe('Ben is away. The match ends in 42 s.');
  expect(pauseText(view, view.reconnectBy + 500)).toBe('Ben is away. The match ends in 0 s.');
  expect(pauseText({ ...view, online: false }, 0)).toContain('Reconnecting');
  expect(pauseText(matchView({}), 0)).toBeNull();
  const lost = matchView({});
  lost.match!.toppedOut = true;
  expect(pauseText(lost, 0)).toBe('Waiting for the result…');
});

it('says what the other player does after a match', () => {
  const after = (me: object, enemy: object | null) =>
    rematchText(
      matchView({ status: 'finished', players: { player1: player('Ana', me), player2: enemy && player('Ben', enemy) } }),
    );
  expect(after({}, {})).toBe('');
  expect(after({ ready: true }, {})).toBe('Waiting for Ben…');
  expect(after({}, { ready: true })).toBe('Ben wants to play again.');
  expect(after({}, { connection: 'disconnected' })).toBe('Ben is away.');
  expect(after({}, null)).toBe('Your opponent has left.');
});
