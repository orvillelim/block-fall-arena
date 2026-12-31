/** Picks good moves, so that a test player clears two or more lines at once and sends garbage. */
import { COLS, ROWS } from '../../../shared/src/game/constants';
import { boardToText, type Grid } from '../../../shared/src/game/grid';
import { Game, type Action } from '../../src/game/main';
import type { ShapeName } from '../../../shared/src/game/shapes';

export interface Plan {
  actions: Action[];
  /** The board afterwards, if no garbage is waiting. */
  board: string;
  score: number;
}

/** Tries every rotation and column with the game's own rules, and returns the best one. */
export function planPiece(board: string, shape: ShapeName): Plan {
  let best = tryOut(board, shape, ['hardDrop']);
  for (let turns = 0; turns < 4; turns++) {
    for (let steps = 0; steps < COLS; steps++) {
      const actions: Action[] = [
        ...Array<Action>(turns).fill('rotateClockwise'),
        ...Array<Action>(6).fill('left'),
        ...Array<Action>(steps).fill('right'),
        'hardDrop',
      ];
      const plan = tryOut(board, shape, actions);
      if (plan.score > best.score) best = plan;
    }
  }
  return best;
}

function tryOut(board: string, shape: ShapeName, actions: Action[]): Plan {
  const game = new Game({ shapeAt: () => shape, from: { board, score: 0, seq: 0, waitingGarbage: 0 } });
  const plan: Plan = { actions, board, score: -Infinity };
  game.on('settled', ({ clearedLines, grid }) => {
    plan.score = rate(clearedLines, grid);
    plan.board = boardToText(grid);
  });
  game.start();
  for (const action of actions) game.dispatch(action);
  if (game.isLost) plan.score = -Infinity;
  return plan;
}

/** Keeps the last column free until a piece there clears several rows. */
function rate(clearedLines: number, grid: Grid): number {
  const heights = Array.from({ length: COLS }, (_, x) => {
    const top = grid.findIndex((row) => row[x] !== null);
    return top === -1 ? 0 : ROWS - top;
  });
  const holes = heights.reduce(
    (sum, height, x) => sum + grid.slice(ROWS - height).filter((row) => row[x] === null).length,
    0,
  );
  const stack = heights.slice(0, -1);
  const steps = stack.slice(1).reduce((sum, height, x) => sum + Math.abs(height - stack[x]), 0);
  const total = heights.reduce((sum, height) => sum + height, 0);
  const usesLastColumn = clearedLines < 2 && heights[COLS - 1] > 0;
  return (clearedLines >= 2 ? 1000 * clearedLines : 0) - 60 * holes - 4 * steps - 3 * total - (usesLastColumn ? 300 : 0);
}
