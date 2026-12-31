import { describe, expect, it } from 'vitest';
import { ROWS } from '../../shared/src/game/constants';
import { addGarbageRows, boardFromText, boardToText, emptyGrid, gridFromText } from '../../shared/src/game/grid';
import { garbageForLines } from '../../shared/src/game/scoring';
import { BoardAnimation } from '../src/render/animation';
import { press, startGame } from './helpers/game';

/** Random numbers that put the gaps in the given columns. */
const gapsAt = (...columns: number[]) => () => (columns.shift()! + 0.5) / 10;

/** Drops an upright I into the last column. */
function dropRight(game: ReturnType<typeof startGame>): void {
  press(game, 'rotateClockwise');
  press(game, 'right', 10);
  press(game, 'hardDrop');
}

describe('board text', () => {
  it('goes there and back', () => {
    const grid = gridFromText(['IOTSZJL...', 'XXXX.XXXXX']);
    const text = boardToText(grid);
    expect(text).toBe('.'.repeat(180) + 'IOTSZJL...XXXX.XXXXX');
    expect(boardFromText(text)).toEqual(grid);
  });
});

describe('garbage', () => {
  it.each([
    [0, 0],
    [1, 0],
    [2, 1],
    [3, 2],
    [4, 4],
  ])('for %i lines is %i rows', (lines, rows) => expect(garbageForLines(lines)).toBe(rows));

  it('waits for the current piece to lock, then pushes the board up', () => {
    const game = startGame('O', ['TTT.......'], gapsAt(3, 7));
    game.addGarbage(1);
    game.addGarbage(1);
    expect(game.waitingGarbage).toBe(2);
    expect(game.board.grid).toEqual(gridFromText(['TTT.......']));
    press(game, 'hardDrop');
    // One gap in every row, each in its own column.
    expect(game.board.grid).toEqual(
      gridFromText(['....OO....', 'TTT.OO....', 'XXX.XXXXXX', 'XXXXXXX.XX']),
    );
    expect(game.waitingGarbage).toBe(0);
  });

  it('is reported with the piece that let it in', () => {
    const game = startGame('O', [], gapsAt(0));
    const settled: unknown[] = [];
    game.on('settled', (event) => settled.push(event));
    game.addGarbage(1);
    press(game, 'hardDrop');
    const grid = gridFromText(['....OO....', '....OO....', '.XXXXXXXXX']);
    expect(settled).toEqual([{ seq: 1, clearedLines: 0, score: 0, grid }]);
  });

  it('clears and scores like any other row once its gap is filled', () => {
    const game = startGame('I', ['XXXXXXXXX.', 'XXXXXXXXX.']);
    dropRight(game);
    expect(game.score).toBe(300);
    expect(game.board.grid).toEqual(gridFromText(['.........I', '.........I']));
  });

  it.each([
    ['part of it', 3, 1],
    ['exactly all of it', 2, 0],
    ['more than there is', 1, 0],
  ])('is cancelled by cleared lines: %s', (_, waiting, left) => {
    const game = startGame('I', Array(3).fill('JJJJJJJJJ.'), gapsAt(0, 0, 0));
    let cleared = 0;
    game.on('settled', ({ clearedLines }) => (cleared = clearedLines));
    game.addGarbage(waiting);
    dropRight(game);
    // Three lines cancel two rows. The enemy still hears about all three.
    expect(cleared).toBe(3);
    expect(game.waitingGarbage).toBe(0);
    expect(game.board.grid).toEqual(gridFromText(['.........I', ...Array(left).fill('.XXXXXXXXX')]));
  });

  it('loses the match when it pushes blocks off the top', () => {
    const { grid, overflowed } = addGarbageRows(gridFromText(Array(ROWS).fill('T.........')), [2]);
    expect(overflowed).toBe(true);
    expect(grid).toHaveLength(ROWS);
    expect(addGarbageRows(emptyGrid(), Array(25).fill(0)).grid).toHaveLength(ROWS);

    const game = startGame('O', Array(ROWS - 2).fill('T.........'));
    let lost = 0;
    game.on('toppedOut', () => lost++);
    game.addGarbage(3);
    press(game, 'hardDrop');
    expect(lost).toBe(1);
    expect(game.board.piece).toBeNull();
  });

  it('moves the line-clear effect up with the board', () => {
    const game = startGame('I', ['T.........', ...Array(3).fill('JJJJJJJJJ.')], gapsAt(0, 0));
    const animation = new BoardAnimation(game);
    game.addGarbage(4);
    dropRight(game);
    // Two rows were left to land, so everything is two rows higher.
    expect(new Set(animation.clearing!.cells.map(({ y }) => y))).toEqual(new Set([15, 16, 17]));
    expect(animation.lift(0, 17)).toBe(3);
    expect(animation.lift(0, 18)).toBe(0);
    expect(animation.lift(0, 19)).toBe(0);
  });
});
