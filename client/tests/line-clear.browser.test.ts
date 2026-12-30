import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import type { Game } from '../src/game/main';
import { BoardAnimation } from '../src/render/animation';
import { mountBoard, picture, type MountedBoard } from './helpers/board';
import { press, startGame } from './helpers/game';

/** The rows flash, and only then do the rows above fall. */
const FLASH_MS = 160;
const FALL_MS = 170;

let board: MountedBoard;
beforeEach(() => {
  board = mountBoard();
});
afterEach(() => board.unmount());

/** Drops an I into the gap at the bottom of a small stack. */
function clearBottomRow(): { game: Game; animation: BoardAnimation; draw(): string[] } {
  const game = startGame('I', ['T.......SS', 'TT......SS', 'JJJ....LLL']);
  const animation = new BoardAnimation(game);
  press(game, 'hardDrop');
  // The next piece would be in the way of reading the rows.
  const draw = () => board.draw({ grid: game.board.grid, piece: null, shadow: null }, animation);
  return { game, animation, draw };
}

const settle = (animation: BoardAnimation) => {
  animation.bounce = 0;
};

describe('line clear animation', () => {
  it('flashes the cleared row white while the rows above wait', async () => {
    const { animation, draw } = clearBottomRow();
    settle(animation);
    expect(draw()).toEqual(picture('T.......SS', 'TT......SS', '##########'));
    await expect(page.elementLocator(board.element)).toMatchScreenshot('flash');
  });

  it('shrinks the flashing blocks', () => {
    const { animation } = clearBottomRow();
    const strengths = [0, 40, 40, 40].map((ms) => {
      animation.advance(ms);
      return animation.clearing!.strength;
    });
    expect(strengths).toEqual([1, 0.75, 0.5, 0.25]);
  });

  it('empties the row before the rows above fall', () => {
    const { animation, draw } = clearBottomRow();
    animation.advance(FLASH_MS);
    settle(animation);
    expect(animation.clearing).toBeNull();
    expect(draw()).toEqual(picture('T.......SS', 'TT......SS', '..........'));
  });

  it('drops the rows above into place without going back up', () => {
    const { animation, draw } = clearBottomRow();
    animation.advance(FLASH_MS);
    let lift = animation.lift(0, 19);
    expect(lift).toBe(1);
    for (let ms = 0; ms < FALL_MS; ms += 10) {
      animation.advance(10);
      expect(animation.lift(0, 19)).toBeLessThan(lift);
      lift = animation.lift(0, 19);
    }
    expect(lift).toBe(0);
    settle(animation);
    expect(draw()).toEqual(picture('T.......SS', 'TT......SS'));
  });

  it('drops a block the row held up into the hole below', () => {
    const game = startGame('I', ['.T........', 'TTT....TTT', 'O.OOOOOOO.']);
    const animation = new BoardAnimation(game);
    press(game, 'hardDrop');
    const draw = () => board.draw({ grid: game.board.grid, piece: null, shadow: null }, animation);
    animation.advance(FLASH_MS);
    settle(animation);
    expect(draw()).toEqual(picture('.T........', '..........', 'O.OOOOOOO.'));
    animation.advance(FALL_MS);
    settle(animation);
    expect(draw()).toEqual(picture('OTOOOOOOO.'));
  });

  it('changes only the picture: the match has already moved on', () => {
    const { game } = clearBottomRow();
    expect(game.score).toBe(100);
    expect(game.board.piece).not.toBeNull();
    expect(game.board.grid[19].join('')).toBe('TTSS');
  });

  it('draws rows in place as soon as the next piece locks', () => {
    const { game, animation } = clearBottomRow();
    press(game, 'hardDrop');
    expect(animation.clearing).toBeNull();
    for (let y = 0; y < 20; y++) expect(animation.lift(0, y)).toBe(0);
  });
});
