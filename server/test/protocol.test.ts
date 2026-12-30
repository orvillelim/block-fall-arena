import { describe, expect, it } from 'vitest';
import { ClientMessageSchema } from '../../shared/src/protocol';

const payload = {
  type: 'session_payload',
  matchId: 'm1',
  seq: 1,
  ackSeq: 0,
  myScore: 100,
  currentClearedLines: 1,
  myBoard: '.'.repeat(190) + 'IOTSZJLX..',
};
const falling = { type: 'falling_piece', matchId: 'm1', seq: 0, rotation: 3, x: -2, y: -1 };
const accepts = (message: unknown) => ClientMessageSchema.safeParse(message).success;

describe('client messages', () => {
  it.each([
    { type: 'join', version: 1, name: 'JollyPanda42' },
    { type: 'join', version: 1, name: 'JollyPanda42', token: 'abc', ackSeq: 3 },
    { type: 'ready' },
    { type: 'connection', status: 'disconnected' },
    payload,
    falling,
    { type: 'topped_out', matchId: 'm1', seq: 0 },
    { type: 'leave' },
  ])('accepts $type', (message) => expect(accepts(message)).toBe(true));

  it.each([
    ['a room state', { type: 'game_room_state', status: 'finished', winner: 'player1' }],
    ['shapes', { ...payload, nextShapes: { startIndex: 0, queue: ['I'] } }],
    ['a status', { type: 'ready', status: 'playing' }],
    ['the enemy’s connectivity', { type: 'connection', status: 'disconnected', playerId: 'player2' }],
    ['an enemy score', { ...payload, enemyScore: 0 }],
    ['text for a number', { ...payload, currentClearedLines: '1' }],
    ['five lines', { ...payload, currentClearedLines: 5 }],
    ['a negative score', { ...payload, myScore: -1 }],
    ['a board that is too short', { ...payload, myBoard: '.'.repeat(199) }],
    ['a board that is too long', { ...payload, myBoard: '.'.repeat(201) }],
    ['a board with unknown squares', { ...payload, myBoard: 'x'.repeat(200) }],
    ['an enemy board', { ...payload, enemyBoard: '.'.repeat(200) }],
    ['a piece far outside the board', { ...falling, x: 10 }],
    ['a piece below the board', { ...falling, y: 20 }],
    ['a fifth rotation', { ...falling, rotation: 4 }],
    ['a piece between squares', { ...falling, y: 0.5 }],
    ['a missing field', { ...payload, seq: undefined }],
    ['an empty name', { type: 'join', version: 1, name: '   ' }],
    ['a long name', { type: 'join', version: 1, name: 'x'.repeat(17) }],
  ])('rejects %s', (_, message) => expect(accepts(message)).toBe(false));
});
