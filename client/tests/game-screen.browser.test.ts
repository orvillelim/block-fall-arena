import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import type { Piece } from '../../shared/src/game/shapes';
import '../src/ui/theme.css';
import { showGame } from '../src/ui/gameScreen';
import { matchView } from './helpers/session';

let cleanUp = () => {};
afterEach(async () => {
  cleanUp();
  document.body.replaceChildren();
  await page.viewport(800, 700);
});

function openGame() {
  const session = matchView({ status: 'playing', startsInMs: 0 });
  const screen = showGame(document.body, { session, onLeave() {} });
  cleanUp = screen.close!;
  return { match: session.match!, update: screen.update! };
}

const find = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const next = (side: string) => find(`${side} .next`).getAttribute('aria-label');
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** Middle of the bright pixels on the enemy's canvas, or null if every square is empty. */
function brightSpot(): { x: number; y: number } | null {
  const canvas = find('.opponent canvas') as HTMLCanvasElement;
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const context = copy.getContext('2d')!;
  // Has to happen right after drawing, before the browser clears the canvas.
  context.drawImage(canvas, 0, 0);
  const { data, width } = context.getImageData(0, 0, copy.width, copy.height);
  let [count, x, y] = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    if (Math.max(data[i], data[i + 1], data[i + 2]) < 150) continue;
    count++;
    x += (i / 4) % width;
    y += Math.floor(i / 4 / width);
  }
  return count === 0 ? null : { x: x / count, y: y / count };
}

describe('next shape', () => {
  it('is the first one during the countdown, then one ahead', async () => {
    const { match } = openGame();
    expect(next('.you')).toBe('Next shape: O');
    expect(find('.you .next').querySelectorAll('i')).toHaveLength(4);
    match.game.start();
    await nextFrame();
    await nextFrame();
    expect(next('.you')).toBe('Next shape: J');
  });

  it('follows the enemy too', () => {
    const { match, update } = openGame();
    expect(next('.opponent')).toBe('Next shape: O');
    match.enemyPiece = { shape: 'O', rotation: 0, x: 4, y: 0 };
    update();
    expect(next('.opponent')).toBe('Next shape: J');
    match.enemy = { ...match.enemy, seq: 1 };
    match.enemyPiece = null;
    update();
    expect(next('.opponent')).toBe('Next shape: J');
  });

  it.each([[1100, 800], [1920, 1080], [870, 700], [800, 700], [640, 800]])('covers nothing at %d x %d', async (width, height) => {
    await page.viewport(width, height);
    const { match, update } = openGame();
    match.enemy = { ...match.enemy, score: 123_456 };
    update();
    for (const side of ['.you', '.opponent']) {
      find(`${side} .player-name`).textContent = 'W'.repeat(16);
      const box = find(`${side} .next`).getBoundingClientRect();
      const score = document.createRange();
      score.selectNodeContents(find(`${side} .score`));
      for (const other of [score, find(`${side} .player-name`), find(`${side} .board`), find('.versus')]) {
        const rect = other.getBoundingClientRect();
        const apart =
          box.right <= rect.left || box.left >= rect.right || box.bottom <= rect.top || box.top >= rect.bottom;
        expect(apart).toBe(true);
      }
      const column = find(side).getBoundingClientRect();
      expect(box.right).toBeLessThanOrEqual(column.right);
      for (const cell of find(`${side} .next`).querySelectorAll('i')) {
        const { left, right, bottom } = cell.getBoundingClientRect();
        expect(left).toBeGreaterThan(box.left);
        expect(right).toBeLessThan(box.right);
        expect(bottom).toBeLessThan(box.bottom);
      }
    }
  });
});

it('draws the enemy’s falling piece where it is', () => {
  const { match, update } = openGame();
  const show = (piece: Piece | null) => {
    match.enemyPiece = piece;
    update();
    return brightSpot();
  };
  const piece: Piece = { shape: 'O', rotation: 0, x: 4, y: 3 };
  const start = show(piece)!;
  const left = show({ ...piece, x: 1 })!;
  expect(left.x).toBeLessThan(start.x - 20);
  expect(left.y).toBeCloseTo(start.y, 0);
  expect(show({ ...piece, y: 12 })!.y).toBeGreaterThan(start.y + 60);
  expect(show(null)).toBeNull();
});
