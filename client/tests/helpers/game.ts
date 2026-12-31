import { boardToText, gridFromText } from '../../../shared/src/game/grid';
import { Game, type Action } from '../../src/game/main';
import { SHAPE_NAMES, type ShapeName } from '../../../shared/src/game/shapes';

/** The given shape first, then the others in a fixed order, over and over. */
export function shapesFrom(firstShape: ShapeName): (index: number) => ShapeName {
  const set = [...SHAPE_NAMES].reverse();
  const from = set.indexOf(firstShape);
  [set[0], set[from]] = [set[from], set[0]];
  return (index) => set[index % set.length];
}

/** Starts a match on the given bottom rows with a known first piece. */
export function startGame(
  firstShape: ShapeName,
  bottomRows: readonly string[] = [],
  random?: () => number,
): Game {
  const board = boardToText(gridFromText(bottomRows));
  const game = new Game({
    shapeAt: shapesFrom(firstShape),
    from: { board, score: 0, seq: 0, waitingGarbage: 0 },
    random,
  });
  game.start();
  return game;
}

export function press(game: Game, action: Action, times = 1): void {
  for (let i = 0; i < times; i++) game.dispatch(action);
}
