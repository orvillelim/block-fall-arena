import { describe, expect, it } from 'vitest';
import { ClientMessageSchema } from '../../shared/src/protocol';

const locked = { type: 'piece_locked', matchId: 'm1', seq: 1, ackSeq: 0, rotation: 1, x: 7, y: 16 };
const falling = { type: 'falling_piece', matchId: 'm1', seq: 0, rotation: 3, x: -2, y: -1 };
const accepts = (message: unknown) => ClientMessageSchema.safeParse(message).success;

describe('client messages', () => {
  it.each([
    { type: 'join', version: 2, name: 'JollyPanda42' },
    { type: 'join', version: 2, name: 'JollyPanda42', token: 'abc', ackSeq: 3 },
    { type: 'ready' },
    { type: 'connection', status: 'disconnected' },
    locked,
    falling,
    { type: 'leave' },
  ])('accepts $type', (message) => expect(accepts(message)).toBe(true));

  it.each([
    ['a room state', { type: 'game_room_state', status: 'finished', winner: 'player1' }],
    ['a shape', { ...locked, shape: 'I' }],
    ['a score', { ...locked, myScore: 100 }],
    ['cleared lines', { ...locked, currentClearedLines: 4 }],
    ['a board', { ...locked, myBoard: '.'.repeat(200) }],
    ['a result', { type: 'session_payload', matchId: 'm1', seq: 1, enemyScore: 0, enemyBoard: '.'.repeat(200), garbage: [0] }],
    ['a status', { type: 'ready', status: 'playing' }],
    ['the enemy’s connectivity', { type: 'connection', status: 'disconnected', playerId: 'player2' }],
    ['text for a number', { ...locked, x: '1' }],
    ['a locked piece far below the board', { ...locked, y: 20 }],
    ['a piece far outside the board', { ...falling, x: 10 }],
    ['a piece below the board', { ...falling, y: 20 }],
    ['a fifth rotation', { ...falling, rotation: 4 }],
    ['a piece between squares', { ...falling, y: 0.5 }],
    ['a missing field', { ...locked, seq: undefined }],
    ['an empty name', { type: 'join', version: 2, name: '   ' }],
    ['a long name', { type: 'join', version: 2, name: 'x'.repeat(17) }],
  ])('rejects %s', (_, message) => expect(accepts(message)).toBe(false));
});
