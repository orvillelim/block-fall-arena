import { describe, expect, it } from 'vitest';
import { COLS, ROWS } from '../../shared/src/game/constants';
import { emptyGrid, fits, gridFromText, landingPosition, lockPiece } from '../../shared/src/game/grid';
import { pieceCells, SHAPE_NAMES, turnCandidates, type Piece, type Rotation } from '../../shared/src/game/shapes';
import { press, startGame } from './helpers/game';

const square = (x: number, y: number): Piece => ({ shape: 'O', rotation: 0, x, y });
const everyPiece = SHAPE_NAMES.flatMap((shape) =>
  ([0, 1, 2, 3] as Rotation[]).map((rotation) => [shape, rotation] as const),
);

describe('walls and floor', () => {
  it.each(everyPiece)('stop %s in rotation %i exactly at the edge', (shape, rotation) => {
    const grid = emptyGrid();
    const slide = (dx: number, dy: number) => {
      let piece: Piece = { shape, rotation, x: 3, y: 8 };
      for (;;) {
        const next = { ...piece, x: piece.x + dx, y: piece.y + dy };
        if (!fits(grid, next)) return pieceCells(piece);
        piece = next;
      }
    };
    expect(Math.min(...slide(-1, 0).map(([x]) => x))).toBe(0);
    expect(Math.max(...slide(1, 0).map(([x]) => x))).toBe(COLS - 1);
    expect(Math.max(...slide(0, 1).map(([, y]) => y))).toBe(ROWS - 1);
  });

  it('leave the space above the board open, but not beside it', () => {
    expect(fits(emptyGrid(), square(4, -2))).toBe(true);
    expect(fits(emptyGrid(), square(-1, -2))).toBe(false);
    expect(fits(emptyGrid(), square(COLS - 1, -2))).toBe(false);
  });

  it('stop the player moving off either side', () => {
    const game = startGame('O');
    press(game, 'left', 20);
    expect(game.board.piece!.x).toBe(0);
    press(game, 'right', 20);
    expect(game.board.piece!.x).toBe(COLS - 2);
  });
});

describe('locked blocks', () => {
  it('collide when any one square overlaps', () => {
    const grid = gridFromText(['.....T....', '..........']);
    for (const [x, y] of [[4, 17], [5, 17], [4, 18], [5, 18]]) {
      expect(fits(grid, square(x, y))).toBe(false);
    }
    for (const [x, y] of [[3, 18], [6, 18], [4, 16], [5, 16]]) {
      expect(fits(grid, square(x, y))).toBe(true);
    }
  });

  it('stop sideways movement', () => {
    const wall = Array<string>(ROWS - 2).fill('...J....J.');
    const game = startGame('O', wall);
    while (game.board.piece!.y < 5) game.update(800);
    press(game, 'left', 10);
    expect(game.board.piece!.x).toBe(4);
    press(game, 'right', 10);
    expect(game.board.piece!.x).toBe(6);
  });

  it('catch a falling piece on the highest block below it', () => {
    const grid = gridFromText(['....L.....', '....L.....', 'JJJ.L.....']);
    expect(landingPosition(grid, square(4, 0)).y).toBe(ROWS - 5);
    expect(landingPosition(grid, square(2, 0)).y).toBe(ROWS - 3);
    expect(landingPosition(grid, square(6, 0)).y).toBe(ROWS - 2);
  });

  it('do not let a piece fall through an overhang', () => {
    const grid = gridFromText(['JJJJ......', '..........', '..........', '..........']);
    expect(landingPosition(grid, square(0, 0)).y).toBe(ROWS - 6);
  });

  it('let a piece slide under an overhang', () => {
    const grid = gridFromText(['JJJJ......', '..........', '..........']);
    expect(fits(grid, square(0, ROWS - 2))).toBe(true);
  });

  it('are never overwritten by an instant drop', () => {
    const rows = ['JJJ.L.....'];
    const game = startGame('T', rows);
    press(game, 'left', 2);
    const { grid, shadow } = game.board;
    press(game, 'hardDrop');
    expect(game.board.grid).toEqual(lockPiece(grid, shadow!));
    expect(game.board.grid.flat().filter(Boolean)).toHaveLength(4 + 4);
  });
});

describe('turning next to something', () => {
  it('nudges a vertical I off the wall', () => {
    const againstWall: Piece = { shape: 'I', rotation: 1, x: -2, y: 5 };
    expect(fits(emptyGrid(), againstWall)).toBe(true);
    const [plain, ...nudged] = turnCandidates(againstWall, 1);
    expect(fits(emptyGrid(), plain)).toBe(false);
    expect(nudged.some((piece) => fits(emptyGrid(), piece))).toBe(true);
  });

  it.each(SHAPE_NAMES)('never leaves %s overlapping a wall or block', (shape) => {
    const rows = Array.from({ length: ROWS - 4 }, (_, y) => (y % 5 ? '..........' : 'J..J..J..J'));
    for (const side of ['left', 'right'] as const) {
      const game = startGame(shape, rows);
      for (let step = 0; step < 60 && game.board.piece; step++) {
        press(game, step % 3 ? 'rotateClockwise' : 'rotateAnticlockwise');
        press(game, side);
        const { grid, piece } = game.board;
        if (piece) expect(fits(grid, piece)).toBe(true);
        game.update(200);
      }
    }
  });

  it('is refused when no nudge fits', () => {
    // A one-square-wide shaft: a vertical I has no room to lie down.
    const shaft = Array<string>(ROWS - 4).fill('JJJJJ.JJJJ');
    const game = startGame('I', shaft);
    press(game, 'rotateClockwise');
    while (game.board.piece!.y < 8) game.update(800);
    const before = game.board.piece;
    press(game, 'rotateClockwise');
    press(game, 'rotateAnticlockwise');
    expect(game.board.piece).toEqual(before);
  });
});

it('ends the match when a new piece has no room to enter', () => {
  const game = startGame('O', Array<string>(ROWS - 2).fill('JJJJJJJJJ.'));
  press(game, 'hardDrop');
  expect(game.isLost).toBe(true);
});
