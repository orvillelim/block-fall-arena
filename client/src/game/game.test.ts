import { describe, expect, it } from 'vitest';
import { COLS, FALL_MS, LOCK_DELAY_MS, MAX_LOCK_RESETS, ROWS } from './constants';
import { clearLines, emptyGrid, fits, gridFromText, landingPosition, lockPiece } from './grid';
import { Game, type Action } from './main';
import { PieceBag } from './pieceBag';
import { pointsForLines } from './scoring';
import { pieceCells, SHAPE_NAMES, spawnPiece, turnCandidates, type Piece, type Rotation } from './shapes';

const press = (game: Game, action: Action, times = 1) => {
  for (let i = 0; i < times; i++) game.dispatch(action);
};

describe('shapes', () => {
  it.each(SHAPE_NAMES)('%s has four distinct cells in every rotation', (shape) => {
    for (const rotation of [0, 1, 2, 3] as Rotation[]) {
      const cells = pieceCells({ shape, rotation, x: 0, y: 0 });
      expect(new Set(cells.map(String)).size).toBe(4);
    }
  });

  it.each(SHAPE_NAMES)('%s starts on the top row and fits an empty board', (shape) => {
    const piece = spawnPiece(shape);
    expect(Math.min(...pieceCells(piece).map(([, y]) => y))).toBe(0);
    expect(fits(emptyGrid(), piece)).toBe(true);
  });

  it.each(SHAPE_NAMES)('%s returns to where it started after turning back', (shape) => {
    const start: Piece = { shape, rotation: 0, x: 4, y: 8 };
    turnCandidates(start, 1).forEach((turned, i) => {
      expect(turnCandidates(turned, -1)[i]).toEqual(start);
    });
  });

  it('nudges a vertical I off the wall when it turns', () => {
    const againstWall: Piece = { shape: 'I', rotation: 1, x: -2, y: 5 };
    expect(fits(emptyGrid(), againstWall)).toBe(true);
    const [plain, ...nudged] = turnCandidates(againstWall, 1);
    expect(fits(emptyGrid(), plain)).toBe(false);
    expect(nudged.some((piece) => fits(emptyGrid(), piece))).toBe(true);
  });
});

describe('piece bag', () => {
  it('deals every shape once per set', () => {
    const bag = new PieceBag();
    for (let set = 0; set < 5; set++) {
      const dealt = Array.from({ length: 7 }, () => bag.next());
      expect(dealt.sort()).toEqual([...SHAPE_NAMES].sort());
    }
  });
});

describe('grid', () => {
  it('blocks walls, floor and filled cells but allows space above the top', () => {
    const o = (x: number, y: number): Piece => ({ shape: 'O', rotation: 0, x, y });
    const grid = gridFromText(['TT........']);
    expect(fits(grid, o(-1, 5))).toBe(false);
    expect(fits(grid, o(COLS - 1, 5))).toBe(false);
    expect(fits(grid, o(5, ROWS - 1))).toBe(false);
    expect(fits(grid, o(0, ROWS - 2))).toBe(false);
    expect(fits(grid, o(5, ROWS - 2))).toBe(true);
    expect(fits(grid, o(0, -1))).toBe(true);
  });

  it('lands on the highest block below an uneven stack', () => {
    const grid = gridFromText(['....L.....', '....L.....', 'JJJ.L.....']);
    expect(landingPosition(grid, { shape: 'O', rotation: 0, x: 4, y: 0 }).y).toBe(ROWS - 5);
    expect(landingPosition(grid, { shape: 'O', rotation: 0, x: 2, y: 0 }).y).toBe(ROWS - 3);
    expect(landingPosition(grid, { shape: 'O', rotation: 0, x: 6, y: 0 }).y).toBe(ROWS - 2);
  });

  it('clears separated rows and moves the rows above down', () => {
    const full = 'IIIIIIIIII';
    const { grid, clearedRows } = clearLines(gridFromText(['T.........', full, '.S........', full, '..Z.......']));
    expect(clearedRows).toEqual([ROWS - 4, ROWS - 2]);
    expect(grid).toEqual(gridFromText(['T.........', '.S........', '..Z.......']));
    expect(grid).toHaveLength(ROWS);
  });

  it('leaves a board without full rows alone', () => {
    const grid = gridFromText(['IIIIIIIII.']);
    expect(clearLines(grid)).toEqual({ grid, clearedRows: [] });
  });
});

describe('scoring', () => {
  it('rewards clearing more rows at once', () => {
    expect([0, 1, 2, 3, 4].map(pointsForLines)).toEqual([0, 100, 300, 500, 800]);
  });
});

/** Starts matches until the first piece is the wanted shape. */
function gameStartingWith(shape: string, rows: string[] = []): Game {
  for (let i = 0; i < 1000; i++) {
    const game = new Game({ grid: gridFromText(rows) });
    game.start();
    if (game.board.piece?.shape === shape) return game;
  }
  throw new Error(`never dealt ${shape}`);
}

/** Lets the piece fall until it rests, without starting the lock delay. */
function fallToRest(game: Game): void {
  while (game.board.piece!.y < game.board.shadow!.y) game.update(FALL_MS);
}

describe('game', () => {
  it('stops at the walls', () => {
    const game = gameStartingWith('O');
    press(game, 'left', 20);
    expect(game.board.piece?.x).toBe(0);
    press(game, 'right', 20);
    expect(game.board.piece?.x).toBe(COLS - 2);
  });

  it('drops instantly onto the shadow', () => {
    const game = gameStartingWith('T', ['JJJ.L.....']);
    press(game, 'rotateClockwise');
    press(game, 'left', 2);
    const { grid, shadow } = game.board;
    game.dispatch('hardDrop');
    expect(game.board.grid).toEqual(lockPiece(grid, shadow!));
  });

  it('falls over time and locks after resting', () => {
    const game = gameStartingWith('O');
    game.update(FALL_MS);
    expect(game.board.piece?.y).toBe(1);
    fallToRest(game);
    let locked = false;
    game.on('locked', () => (locked = true));
    game.update(LOCK_DELAY_MS - 1);
    expect(locked).toBe(false);
    game.update(1);
    expect(locked).toBe(true);
  });

  it('cannot be kept from locking by moving forever', () => {
    const game = gameStartingWith('O');
    let locked = false;
    game.on('locked', () => (locked = true));
    fallToRest(game);
    let moves = 0;
    while (!locked && moves < 100) {
      game.dispatch(moves++ % 2 ? 'left' : 'right');
      game.update(LOCK_DELAY_MS / 2);
    }
    // Moving does delay the lock, but only for a limited number of moves.
    expect(moves).toBeGreaterThan(MAX_LOCK_RESETS);
    expect(moves).toBeLessThan(MAX_LOCK_RESETS + 5);
  });

  it('clears four rows for 800 points', () => {
    const game = gameStartingWith('I', Array(4).fill('JJJJJJJJJ.'));
    const scores: number[] = [];
    game.on('scoreChanged', ({ score }) => scores.push(score));
    press(game, 'rotateClockwise');
    press(game, 'right', 10);
    press(game, 'hardDrop');
    expect(scores).toEqual([800]);
    expect(game.score).toBe(800);
    expect(game.board.grid).toEqual(emptyGrid());
  });

  it('is lost once when the stack reaches the top', () => {
    const game = new Game();
    const results: string[] = [];
    game.on('ended', ({ result }) => results.push(result));
    game.start();
    press(game, 'hardDrop', 50);
    expect(results).toEqual(['lost']);
    expect(game.result).toBe('lost');
    expect(game.board.piece).toBeNull();
  });

  it('is won when the opponent tops out, and stays won', () => {
    const game = new Game();
    game.start();
    game.opponentToppedOut();
    press(game, 'hardDrop', 50);
    expect(game.result).toBe('won');
  });
});
