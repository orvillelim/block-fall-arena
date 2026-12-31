import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { COLS, ROWS } from '../../shared/src/game/constants';
import { emptyGrid, lockPiece } from '../../shared/src/game/grid';
import { SHAPE_NAMES, spawnPiece, type Rotation } from '../../shared/src/game/shapes';
import { PIECE_COLORS } from '../src/render/style';
import { mountBoard, type MountedBoard } from './helpers/board';
import { press, startGame } from './helpers/game';
import { ROTATION_PICTURES } from './helpers/rotations';

const ROTATIONS = [0, 1, 2, 3] as const;

let board: MountedBoard;
beforeEach(() => {
  board = mountBoard();
});
afterEach(() => board.unmount());

/** An empty board with a small picture placed on it. */
function pictureAt(left: number, top: number, rows: string[]): string[] {
  return Array.from({ length: ROWS }, (_, y) =>
    (rows[y - top] ?? '').padStart((rows[y - top] ?? '').length + left, '.').padEnd(COLS, '.'),
  );
}

describe('how shapes look', () => {
  it('uses a different colour for each shape', () => {
    expect(new Set(Object.values(PIECE_COLORS)).size).toBe(SHAPE_NAMES.length);
  });

  it.each(SHAPE_NAMES)('%s matches its saved picture in all four rotations', async (shape) => {
    const grid = ROTATIONS.reduce(
      (all, rotation) => lockPiece(all, { shape, rotation, x: 3, y: 1 + rotation * 5 }),
      emptyGrid(),
    );
    board.draw({ grid, piece: null, shadow: null });
    await expect(page.elementLocator(board.element)).toMatchScreenshot(`shape-${shape}`);
  });

  it.each(SHAPE_NAMES)('%s enters at the top, above its landing shadow', (shape) => {
    const { piece, shadow } = startGame(shape).board;
    const rows = ROTATION_PICTURES[shape][0].filter((row) => /[A-Z]/.test(row));
    const { x } = spawnPiece(shape);
    const block = pictureAt(x, 0, rows);
    const landing = pictureAt(x, ROWS - rows.length, rows.map((row) => row.toLowerCase()));
    expect(board.draw({ grid: emptyGrid(), piece, shadow })).toEqual([
      ...block.slice(0, ROWS / 2),
      ...landing.slice(ROWS / 2),
    ]);
  });
});

describe('shape rotations', () => {
  const cases = SHAPE_NAMES.flatMap((shape) =>
    ROTATIONS.map((rotation): [typeof shape, number, Rotation] => [shape, rotation * 90, rotation]),
  );

  it.each(cases)('draws %s turned %i degrees', (shape, _degrees, rotation) => {
    const drawn = board.draw({ grid: emptyGrid(), piece: { shape, rotation, x: 3, y: 8 }, shadow: null });
    expect(drawn).toEqual(pictureAt(3, 8, ROTATION_PICTURES[shape][rotation]));
  });

  it.each(SHAPE_NAMES)('turns %s in both directions when the player rotates it', (shape) => {
    const game = startGame(shape);
    // Away from the top edge, so that every square of the piece is visible.
    while (game.board.piece!.y < 5) game.update(800);

    const drawTurned = () => board.draw({ ...game.board, shadow: null });
    const { x, y } = game.board.piece!;
    const expected = ROTATION_PICTURES[shape].map((rows) => pictureAt(x, y, rows));

    for (const next of [1, 2, 3, 0]) {
      press(game, 'rotateClockwise');
      expect(drawTurned()).toEqual(expected[next]);
    }
    for (const next of [3, 2, 1, 0]) {
      press(game, 'rotateAnticlockwise');
      expect(drawTurned()).toEqual(expected[next]);
    }
  });
});
