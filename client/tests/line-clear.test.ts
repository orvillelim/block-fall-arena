import { describe, expect, it } from 'vitest';
import { ROWS } from '../src/game/constants';
import { clearLines, emptyGrid, gridFromText } from '../src/game/grid';
import { rowsFallen } from '../src/render/animation';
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

describe('rowsFallen', () => {
  it('counts the cleared rows below each row', () => {
    // Rows 2 and 4 go: row 3 falls one, rows 0 and 1 fall two, row 5 stays.
    expect(rowsFallen([2, 4], 6)).toEqual([0, 0, 2, 2, 1, 0]);
  });
});
