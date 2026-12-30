import { gridFromText } from '../../src/game/grid';
import { Game, type Action } from '../../src/game/main';
import { SHAPE_NAMES, type ShapeName } from '../../src/game/shapes';

/** Starts a match on the given bottom rows with a known first piece. */
export function startGame(firstShape: ShapeName, bottomRows: readonly string[] = []): Game {
  // The first draw picks which shape is dealt first. The rest leave the order alone.
  const draws = [(SHAPE_NAMES.indexOf(firstShape) + 0.5) / SHAPE_NAMES.length];
  const game = new Game({ grid: gridFromText(bottomRows), random: () => draws.shift() ?? 0.999 });
  game.start();
  return game;
}

export function press(game: Game, action: Action, times = 1): void {
  for (let i = 0; i < times; i++) game.dispatch(action);
}
