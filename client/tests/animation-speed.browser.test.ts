import { afterEach, describe, expect, it } from 'vitest';
import { settings } from '../src/config';
import { FALL_MS } from '../../shared/src/game/constants';
import { BoardAnimation } from '../src/render/animation';
import { createBackdrop } from '../src/ui/backdrop';
import { showGame } from '../src/ui/gameScreen';
import { press, startGame } from './helpers/game';
import { matchView } from './helpers/session';

const normalSpeed = settings.animationSpeed;
let cleanUp = () => {};
afterEach(() => {
  settings.animationSpeed = normalSpeed;
  cleanUp();
  cleanUp = () => {};
  document.body.replaceChildren();
});

/** Drops an I into a gap, which starts the bounce and line-clear animations. */
function animateLineClear() {
  const game = startGame('I', ['J.........', 'JJJ....JJJ']);
  const animation = new BoardAnimation(game);
  press(game, 'hardDrop');
  return { game, animation };
}

/** Everything the animation is showing at this moment. */
const shown = (animation: BoardAnimation) => ({
  bounce: animation.bounce.toFixed(6),
  clearing: animation.clearing?.strength.toFixed(6),
  lift: animation.lift(0, 19).toFixed(6),
});

describe('animation speed setting', () => {
  it('is normal unless changed', () => {
    expect(normalSpeed).toBe(1);
  });

  it.each([0.5, 2, 4])('runs board animations at %d times the speed', (speed) => {
    for (const normalMs of [40, 120, 240, 320]) {
      settings.animationSpeed = 1;
      const normal = animateLineClear().animation;
      normal.advance(normalMs);

      settings.animationSpeed = speed;
      const changed = animateLineClear().animation;
      changed.advance(normalMs / speed);
      expect(shown(changed)).toEqual(shown(normal));
    }
  });

  it('takes effect during an animation', () => {
    const { animation } = animateLineClear();
    animation.advance(100);
    expect(animation.clearing).not.toBeNull();
    settings.animationSpeed = 10;
    animation.advance(10);
    expect(animation.clearing).toBeNull();
  });

  it('changes the menu background', () => {
    const seconds = () =>
      [...createBackdrop().querySelectorAll<HTMLElement>('.backdrop-piece')].map((piece) =>
        parseFloat(piece.style.animationDuration),
      );
    const normal = seconds();
    settings.animationSpeed = 2;
    expect(seconds()).toEqual(normal.map((duration) => duration / 2));
  });

  it('changes the countdown animation on the game screen', () => {
    const countdownMs = () => {
      cleanUp();
      document.body.replaceChildren();
      const session = matchView({ status: 'playing', startsInMs: 3000 });
      cleanUp = showGame(document.body, { session, onLeave() {} }).close!;
      const [animation] = document.querySelector('.countdown')!.getAnimations();
      return Number(animation.effect!.getTiming().duration);
    };
    const normal = countdownMs();
    settings.animationSpeed = 2;
    expect(countdownMs()).toBe(normal / 2);
  });

  it('does not change how fast pieces fall', () => {
    settings.animationSpeed = 10;
    const game = startGame('T');
    game.update(FALL_MS - 1);
    expect(game.board.piece!.y).toBe(0);
    game.update(1);
    expect(game.board.piece!.y).toBe(1);
  });
});
