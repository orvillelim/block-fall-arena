import { describe, expect, it } from 'vitest';
import { COLS, ROWS } from '../../shared/src/game/constants';
import { clearLines, emptyGrid, gridFromText, type Grid } from '../../shared/src/game/grid';
import { BoardAnimation } from '../src/render/animation';
import { press, startGame } from './helpers/game';

const FULL = 'IIIIIIIIII';

describe('clearLines', () => {
  it('leaves a board without full rows alone', () => {
    const grid = gridFromText(['IIIIIIIII.', '.OOOOOOOOO']);
    expect(clearLines(grid)).toEqual({ grid, clearedRows: [] });
  });

  it('moves the rows above down and keeps the board 20 rows tall', () => {
    const { grid, clearedRows } = clearLines(gridFromText(['T.........', '.S........', FULL]));
    expect(clearedRows).toEqual([ROWS - 1]);
    expect(grid).toEqual(gridFromText(['T.........', '.S........']));
    expect(grid).toHaveLength(ROWS);
  });

  it('clears separated rows and keeps the rows between them', () => {
    const { grid, clearedRows } = clearLines(
      gridFromText(['T.........', FULL, '.S........', FULL, '..Z.......']),
    );
    expect(clearedRows).toEqual([ROWS - 4, ROWS - 2]);
    expect(grid).toEqual(gridFromText(['T.........', '.S........', '..Z.......']));
  });

  it('clears a full row at the very top', () => {
    const rows = [FULL, ...Array(ROWS - 1).fill('T.........')];
    const { grid, clearedRows } = clearLines(gridFromText(rows));
    expect(clearedRows).toEqual([0]);
    expect(grid).toEqual(gridFromText(rows.slice(1)));
  });

  it('does not change the grid it is given', () => {
    const before = gridFromText([FULL]);
    clearLines(before);
    expect(before).toEqual(gridFromText([FULL]));
  });
});

describe('clearing lines in a match', () => {
  it.each([
    [1, 100],
    [2, 300],
    [3, 500],
    [4, 800],
  ])('clears %i at once for %i points', (count, points) => {
    const game = startGame('I', Array(count).fill('JJJJJJJJJ.'));
    const cleared: number[][] = [];
    const scores: number[] = [];
    game.on('linesCleared', ({ rows }) => cleared.push(rows));
    game.on('scoreChanged', ({ score }) => scores.push(score));
    press(game, 'rotateClockwise');
    press(game, 'right', 10);
    press(game, 'hardDrop');

    expect(cleared).toEqual([Array.from({ length: count }, (_, i) => ROWS - count + i)]);
    expect(scores).toEqual([points]);
    expect(game.score).toBe(points);
    // Whatever is left of the I drops to the bottom.
    expect(game.board.grid).toEqual(gridFromText(Array(4 - count).fill('.........I')));
  });

  it('scores nothing when a piece locks without filling a row', () => {
    const game = startGame('O');
    press(game, 'hardDrop');
    expect(game.score).toBe(0);
    expect(game.board.grid).not.toEqual(emptyGrid());
  });

  it('adds up the score of separate clears', () => {
    // The I fills the upper gap. That opens the lower one for the J dealt next.
    const game = startGame('I', ['TTT....TTT', 'SSS...SSSS']);
    press(game, 'hardDrop');
    expect(game.score).toBe(100);
    expect(game.board.piece!.shape).toBe('J');
    press(game, 'hardDrop');
    expect(game.score).toBe(200);
    expect(game.board.grid).toEqual(gridFromText(['...J......']));
  });
});

describe('blocks left without support by a cleared line', () => {
  /** Drops a flat I into columns 3 to 6. */
  function dropI(rows: readonly string[]) {
    const game = startGame('I', rows);
    const results: { clearedLines: number; score: number }[] = [];
    game.on('settled', ({ clearedLines, score }) => results.push({ clearedLines, score }));
    press(game, 'hardDrop');
    return { grid: game.board.grid, result: results[0] };
  }

  it.each([
    ['one block falls into the hole', ['.T........', 'TTT....TTT', 'O.OOOOOOO.'], ['OTOOOOOOO.']],
    ['two blocks fall together', ['.......SS.', 'TTT....TTT', 'O.OOOOO..O'], ['O.OOOOOSSO']],
    [
      'blocks land on other blocks',
      ['.......SS.', 'TTT....TTT', 'OOOOOO...O', 'OOOOOO.O.O'],
      ['OOOOOO.SSO', 'OOOOOO.O.O'],
    ],
    [
      'a block falls past others beside it, to the bottom of a deep hole',
      ['.T........', 'TTT....TTT', 'O.OOOOOO.O', 'O.OOOO.OOO'],
      ['O.OOOOOO.O', 'OTOOOO.OOO'],
    ],
    [
      'blocks land on top of each other',
      ['.S........', '..........', '.T........', 'TTT....TTT', 'O.OOOOOO.O', 'O.OOOO.OOO'],
      ['OSOOOOOO.O', 'OTOOOO.OOO'],
    ],
    [
      'a block that is still attached stays over the hole',
      ['LL........', 'TTT....TTT', 'O.OOOOOOO.'],
      ['LL........', 'O.OOOOOOO.'],
    ],
  ])('%s', (_, before, after) => expect(dropI(before).grid).toEqual(gridFromText(after)));

  it('clears a row they fill, without a reward', () => {
    const { grid, result } = dropI(['.T........', 'TTT....TTT', 'O.OOOOOOOO']);
    expect(grid).toEqual(emptyGrid());
    expect(result).toEqual({ clearedLines: 1, score: 100 });
  });

  it('draws every block falling from where it was', () => {
    const game = startGame('I', ['.T.......S', 'TTT....TTT', 'O.O.OOOOOO', 'O.OOOO.OOO']);
    const animation = new BoardAnimation(game);
    press(game, 'hardDrop');
    expect(game.board.grid).toEqual(gridFromText(['.........S', 'O.O.OOOOOO', 'OTOOOO.OOO']));
    expect(animation.lift(1, 19)).toBe(3);
    expect(animation.lift(9, 17)).toBe(1);
    expect(animation.lift(0, 19)).toBe(0);
  });

  it('never leaves a floating block or a full row, on 300 random boards', () => {
    let seed = 1;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const cells = (count: number, filled: number) =>
      Array.from({ length: count }, () => (random() < filled ? 'O' : '.')).join('');
    let cleared = 0;
    for (let i = 0; i < 300; i++) {
      const above = Array.from({ length: 3 }, () => `${cells(3, 0.5)}....${cells(3, 0.5)}`);
      const below = Array.from({ length: 5 }, () => `.${cells(9, 0.8)}`);
      const { grid, result } = dropI([...above, 'TTT....TTT', ...below]);
      if (result.clearedLines === 0) continue;
      cleared++;
      expect(floatingBlocks(grid)).toEqual([]);
      expect(clearLines(grid).clearedRows).toEqual([]);
    }
    expect(cleared).toBeGreaterThan(250);
  });
});

/** Blocks with no path to the floor through other blocks. */
function floatingBlocks(grid: Grid): string[] {
  const all = new Set(grid.flatMap((row, y) => row.flatMap((cell, x) => (cell ? [`${x},${y}`] : []))));
  const visit = (x: number, y: number) => {
    if (!all.delete(`${x},${y}`)) return;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) visit(x + dx, y + dy);
  };
  for (let x = 0; x < COLS; x++) visit(x, ROWS - 1);
  return [...all];
}
