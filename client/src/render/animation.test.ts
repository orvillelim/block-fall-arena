import { describe, expect, it } from 'vitest';
import { gridFromText } from '../game/grid';
import { Game } from '../game/main';
import { BoardAnimation, rowsFallen } from './animation';

it('knows how far each row fell when separated rows are cleared', () => {
  // Rows 2 and 4 go: row 3 falls one, rows 0 and 1 fall two, row 5 stays.
  expect(rowsFallen([2, 4], 6)).toEqual([0, 0, 2, 2, 1, 0]);
});

/** Plays until a vertical I clears all four rows. */
function clearFourRows(): { game: Game; animation: BoardAnimation } {
  const game = new Game({ grid: gridFromText(Array(4).fill('JJJJJJJJJ.')) });
  const animation = new BoardAnimation(game);
  let cleared = false;
  game.on('linesCleared', () => (cleared = true));
  game.start();
  // Only a vertical I fits the gap, so stack the other pieces on the left.
  while (!cleared) {
    const isI = game.board.piece!.shape === 'I';
    if (isI) game.dispatch('rotateClockwise');
    for (let i = 0; i < 10; i++) game.dispatch(isI ? 'right' : 'left');
    game.dispatch('hardDrop');
  }
  return { game, animation };
}

const lifts = (animation: BoardAnimation) =>
  Array.from({ length: 20 }, (_, y) => animation.rowLift(y));

describe('after clearing rows', () => {
  it('fades the cleared rows, then settles on the real board', () => {
    const { animation } = clearFourRows();
    expect(animation.clearing?.cells).toHaveLength(40);
    expect(animation.rowLift(19)).toBe(4);

    animation.advance(5000);
    expect(animation.clearing).toBeNull();
    expect(animation.bounce).toBeCloseTo(0);
    expect(lifts(animation)).toEqual(Array(20).fill(0));
  });

  it('draws rows in place as soon as the next piece locks', () => {
    const { game, animation } = clearFourRows();
    game.dispatch('hardDrop');
    expect(animation.clearing).toBeNull();
    expect(lifts(animation)).toEqual(Array(20).fill(0));
  });
});
