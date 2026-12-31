import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { COLS, ROWS } from '../../shared/src/game/constants';
import { emptyGrid, gridFromText } from '../../shared/src/game/grid';
import { mountBoard, picture, type MountedBoard } from './helpers/board';
import { press, startGame } from './helpers/game';

const STACK = [
  '........T.',
  'OOLL.SSTT.',
  'OOLLSSZZT.',
  'LLLLOOJZZ.',
  'IIIIOOJJJ.',
];

const boards: MountedBoard[] = [];
const mount = (width?: number, height?: number) => {
  const board = mountBoard(width, height);
  boards.push(board);
  return board;
};
afterEach(() => boards.splice(0).forEach((board) => board.unmount()));

const only = (grid: ReturnType<typeof emptyGrid>) => ({ grid, piece: null, shadow: null });

describe('grid rendering', () => {
  it('is 10 squares wide and 20 tall', async () => {
    const board = mount();
    const drawn = board.draw(only(emptyGrid()));
    expect([COLS, ROWS]).toEqual([10, 20]);
    expect(drawn).toEqual(picture());
    await expect(page.elementLocator(board.element)).toMatchScreenshot('empty');
  });

  it('draws every locked block in its own square and colour', async () => {
    const board = mount();
    expect(board.draw(only(gridFromText(STACK)))).toEqual(picture(...STACK));
    await expect(page.elementLocator(board.element)).toMatchScreenshot('stack');
  });

  it('draws all 200 squares, including the corners', () => {
    const rows = Array.from({ length: ROWS }, (_, y) => (y % 2 ? 'IOTSZJLIOT' : 'LJZSTOILJZ'));
    expect(mount().draw(only(gridFromText(rows)))).toEqual(rows);
  });

  it('shows an empty square surrounded by blocks as empty', () => {
    const rows = ['OOOOOOOOOO', 'IIII.IIIII', 'OOOOOOOOOO'];
    expect(mount().draw(only(gridFromText(rows)))).toEqual(picture(...rows));
  });

  it('draws the landing shadow on top of the stack', async () => {
    const board = mount();
    const game = startGame('T', STACK);
    press(game, 'left', 3);
    const drawn = board.draw(game.board);
    expect(drawn).toEqual([
      '.T........',
      'TTT.......',
      ...picture('.t........', 'ttt.......', ...STACK.slice(1)).slice(2, -6),
      '.t........',
      'ttt.....T.',
      ...STACK.slice(1),
    ]);
    await expect(page.elementLocator(board.element)).toMatchScreenshot('stack-with-shadow');
  });

  it('removes old blocks when the board changes', () => {
    const board = mount();
    board.draw(only(gridFromText(STACK)));
    expect(board.draw(only(emptyGrid()))).toEqual(picture());
  });

  it('hides the part of a piece that is above the top', () => {
    const piece = { shape: 'I', rotation: 1, x: 3, y: -2 } as const;
    const drawn = mount().draw({ grid: emptyGrid(), piece, shadow: null });
    expect(drawn.slice(0, 3)).toEqual(['.....I....', '.....I....', '..........']);
  });

  it.each([
    ['narrow', 200, 640],
    ['wide', 760, 500],
  ])('shows the whole grid in a %s space', (_name, width, height) => {
    expect(mount(width, height).draw(only(gridFromText(STACK)))).toEqual(picture(...STACK));
  });

  it('redraws the whole grid when its space changes size', async () => {
    const board = mount();
    board.element.style.width = '240px';
    const canvas = board.element.querySelector('canvas')!;
    await expect.poll(() => canvas.width).toBe(240);
    expect(board.draw(only(gridFromText(STACK)))).toEqual(picture(...STACK));
  });

  it('keeps two boards separate and removes both canvases', () => {
    const [mine, opponent] = [mount(300), mount(300)];
    expect(mine.draw(only(gridFromText(STACK)))).toEqual(picture(...STACK));
    expect(opponent.draw(only(emptyGrid()))).toEqual(picture());
    boards.splice(0).forEach((board) => board.unmount());
    expect(document.querySelectorAll('canvas')).toHaveLength(0);
  });
});
