import type { SessionPayload } from '../../../shared/src/protocol';
import { PROTOCOL_VERSION, type GameRoomState, type Player, type Shape } from '../../../shared/src/room-state';
import { Game } from '../../src/game/main';
import type { Match } from '../../src/services/roomSession';
import type { MatchView } from '../../src/ui/matchText';
import { shapesFrom } from './game';

export const player = (name: string, more: Partial<Player> = {}): Player => ({
  name,
  score: 0,
  ready: false,
  connection: 'connected',
  ...more,
});

const SHAPES: Shape[] = Array.from({ length: 60 }, (_, index) => shapesFrom('O')(index));

/** A room state with both players in it. The player under test is player1. */
export function roomState(more: Partial<GameRoomState> = {}): GameRoomState {
  return {
    type: 'game_room_state',
    version: PROTOCOL_VERSION,
    revision: 1,
    roomId: 'ABCDEF',
    matchId: 'm1',
    status: 'playing',
    players: { player1: player('Ana'), player2: player('Ben') },
    nextShapes: { startIndex: 0, queue: SHAPES },
    winner: null,
    reason: null,
    startsInMs: more.status === undefined || more.status === 'playing' ? 0 : null,
    reconnectWithinMs: null,
    ...more,
  };
}

export const enemyPayload = (seq: number, more: Partial<SessionPayload> = {}): SessionPayload => ({
  type: 'session_payload',
  matchId: 'm1',
  seq,
  enemyScore: seq * 100,
  enemyBoard: '.'.repeat(200),
  garbage: [],
  ...more,
});

/** What the game screen needs, without a connection. */
export function matchView(more: Partial<GameRoomState>): MatchView & { ready(): void } {
  const state = roomState(more);
  const match: Match = {
    matchId: 'm1',
    game: new Game({ shapeAt: shapesFrom('O') }),
    enemy: { seq: 0, score: 0, board: '.'.repeat(200) },
    enemyPiece: null,
    sent: [],
    toppedOut: false,
  };
  return {
    state,
    match,
    me: state.players.player1,
    enemy: state.players.player2,
    online: true,
    startsAt: performance.now() + (state.startsInMs ?? 0),
    reconnectBy: performance.now() + (state.reconnectWithinMs ?? 0),
    isPlaying: false,
    hasWon: state.winner && state.winner === 'player1',
    ready() {},
  };
}
