import { describe, expect, it } from 'vitest';
import { FALL_MS, LOCK_DELAY_MS, MAX_LOCK_RESETS } from '../src/game/constants';
import { Game } from '../src/game/main';
import { PieceBag } from '../src/game/pieceBag';
import { SHAPE_NAMES } from '../src/game/shapes';
import { press, startGame } from './helpers/game';

describe('piece bag', () => {
  it('deals every shape once per set', () => {
    const bag = new PieceBag();
    for (let set = 0; set < 5; set++) {
      const dealt = Array.from({ length: 7 }, () => bag.next());
      expect(dealt.sort()).toEqual([...SHAPE_NAMES].sort());
    }
  });
});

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
