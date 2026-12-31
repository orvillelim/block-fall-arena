import { describe, expect, it } from 'vitest';
import { FALL_MS, LOCK_DELAY_MS, MAX_LOCK_RESETS } from '../../shared/src/game/constants';
import { Game } from '../src/game/main';
import type { ShapeName } from '../../shared/src/game/shapes';
import { press, shapesFrom, startGame } from './helpers/game';

/** Lets the piece fall until it rests, without starting the lock delay. */
function fallToRest(game: Game): void {
  while (game.board.piece!.y < game.board.shadow!.y) game.update(FALL_MS);
}

describe('match', () => {
  it('falls over time and locks after resting', () => {
    const game = startGame('O');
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
    const game = startGame('O');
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

  it('is lost once when the stack reaches the top', () => {
    const game = startGame('T');
    const settled: number[] = [];
    const lostAt: number[] = [];
    game.on('settled', ({ seq }) => settled.push(seq));
    game.on('toppedOut', ({ seq }) => lostAt.push(seq));
    press(game, 'hardDrop', 50);
    // Every piece is reported, the losing one included, and nothing after it.
    expect(settled).toEqual(settled.map((_, i) => i + 1));
    expect(lostAt).toEqual([settled.length]);
    expect(game.isLost).toBe(true);
    expect(game.board.piece).toBeNull();
    game.update(FALL_MS);
    expect(game.board.piece).toBeNull();
  });
});

describe('shapes', () => {
  it('come from the shared sequence, one position per locked piece', () => {
    const asked: number[] = [];
    const game = new Game({ shapeAt: (index) => (asked.push(index), 'O') });
    game.start();
    press(game, 'hardDrop', 3);
    expect(asked).toEqual([0, 1, 2, 3]);
  });

  it('are waited for when they arrive late', () => {
    const shapes: ShapeName[] = ['O'];
    const game = new Game({ shapeAt: (index) => shapes[index] ?? null });
    game.start();
    press(game, 'hardDrop', 2);
    game.update(FALL_MS);
    expect(game.board.piece).toBeNull();
    expect(game.isLost).toBe(false);
    shapes.push('T');
    game.update(1);
    expect(game.board.piece?.shape).toBe('T');
  });

  it('can be seen one ahead, starting with the first', () => {
    const shapes: ShapeName[] = ['O', 'T'];
    const game = new Game({ shapeAt: (index) => shapes[index] ?? null });
    expect(game.nextShape).toBe('O');
    game.start();
    expect(game.nextShape).toBe('T');
    press(game, 'hardDrop');
    expect(game.nextShape).toBeNull();
    shapes.push('I');
    expect(game.nextShape).toBe('I');
  });
});

describe('snapshot', () => {
  it('continues the match with the same piece from the top', () => {
    const game = startGame('T', ['JJJ....JJJ']);
    press(game, 'hardDrop', 3);
    game.addGarbage(2);
    game.update(FALL_MS);

    const from = JSON.parse(JSON.stringify(game.snapshot()));
    const restored = new Game({ shapeAt: shapesFrom('T'), from });
    expect(restored.board.piece).toBeNull();
    restored.start();
    expect(restored.board.grid).toEqual(game.board.grid);
    expect(restored.score).toBe(game.score);
    expect(restored.waitingGarbage).toBe(2);
    expect(restored.board.piece).toMatchObject({ shape: game.board.piece!.shape, y: 0 });
    expect(restored.snapshot()).toEqual(from);
  });
});
