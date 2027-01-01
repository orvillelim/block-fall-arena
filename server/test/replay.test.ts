/** The checks must never stop an honest player, so these games are played by the client's own code. */
import { expect, it } from 'vitest';
import { Game, type Action } from '../../client/src/game/main';
import { boardToText, gridFromText } from '../../shared/src/game/grid';
import { SHAPE_NAMES } from '../../shared/src/game/shapes';
import { otherPlayer, PLAYER_IDS, type PerPlayer } from '../../shared/src/room-state';
import { illegalLanding } from '../src/replay';
import type { PrivateMatch } from '../src/room-store';
import { playPiece } from '../src/session-router';

const ACTIONS: Action[] = ['left', 'right', 'rotateClockwise', 'rotateAnticlockwise', 'hardDrop'];
/** Puts an upright I in the last column, which clears lines on most of these boards. */
const ATTACK: Action[] = ['rotateClockwise', ...Array<Action>(9).fill('right'), 'hardDrop'];

it('agrees with the client’s own game, whatever the player does', () => {
  let seed = 7;
  const below = (limit: number) => (seed = (seed * 48271) % 2147483647) % limit;
  let pieces = 0;
  let garbageRows = 0;
  for (let round = 0; round < 600; round++) {
    const shapes = Array.from({ length: 400 }, () => (below(3) ? SHAPE_NAMES[below(7)] : 'I'));
    const shapeAt = (index: number) => shapes[index];
    // Nearly full rows, so random play clears lines and sends garbage too.
    const row = below(4) ? 'JJJJJJJJJ.' : 'JJJ....JJJ';
    const board = boardToText(gridFromText(Array<string>(below(13)).fill(row)));
    const both = <T>(make: () => T): PerPlayer<T> => ({ player1: make(), player2: make() });
    const match = {
      latest: both(() => ({ seq: 0, ackSeq: 0, board, lockedAt: 0 })),
      undelivered: both(() => []),
    } as unknown as PrivateMatch;
    const scores = both(() => 0);
    const games = both(() => new Game({ shapeAt, from: { board, score: 0, seq: 0 } }));
    const received = both(() => 0);
    let isOver = false;

    for (const id of PLAYER_IDS) {
      games[id].on('settled', ({ piece, seq }) => {
        const { score, board } = games[id];
        const { rotation, x, y } = piece;
        const played = playPiece(
          match,
          id,
          { type: 'piece_locked', matchId: 'm1', seq, ackSeq: received[id], rotation, x, y },
          { score: scores[id], shapeAt },
          seq * 1000,
        );
        if (played.result !== 'accepted') throw new Error(`Refused an honest piece: ${JSON.stringify({ played, piece })}`);
        const { payload, lost } = played;
        expect(payload).toMatchObject({ enemyBoard: boardToText(board.grid), enemyScore: score });
        scores[id] = score;
        pieces++;
        garbageRows += payload.garbage.length;
        const enemy = otherPlayer(id);
        received[enemy] = seq;
        games[enemy].addGarbage(payload.garbage);
        isOver = lost;
      });
      games[id].start();
    }
    while (!isOver) {
      const id = PLAYER_IDS[below(2)];
      if (below(3) === 0) games[id].update(below(900));
      else if (below(5) === 0) for (const action of ATTACK) games[id].dispatch(action);
      else games[id].dispatch(ACTIONS[below(40) === 0 ? 4 : below(4)]);
      // Both must notice a loss at the same piece.
      expect(PLAYER_IDS.some((player) => games[player].isLost)).toBe(isOver);
    }
  }
  expect(pieces).toBeGreaterThan(5000);
  expect(garbageRows).toBeGreaterThan(500);
});

it('finds every place a piece can’t get to, and no others', () => {
  const grid = gridFromText(['TTTT......', 'T.........', 'T..TTTTTTT']);
  // Pushed in sideways, under the roof.
  expect(illegalLanding(grid, { shape: 'I', rotation: 0, x: 1, y: 17 })).toBeNull();
  expect(illegalLanding(grid, { shape: 'I', rotation: 0, x: 5, y: 14 })).toBe('floating');
  expect(illegalLanding(gridFromText(['TTTTTTTTTT', '..........']), { shape: 'I', rotation: 0, x: 0, y: 18 })).toBe('unreachable');
  expect(illegalLanding(grid, { shape: 'O', rotation: 0, x: 9, y: 15 })).toBe('overlaps');
});
