/** Sample opponent. Live data from the server will replace this later. */
import type { BoardState } from '../game/main';
import { gridFromText } from '../game/grid';

export interface Opponent {
  name: string;
  score: number;
  board: BoardState;
}

export const SAMPLE_GRID = gridFromText([
  '........T.',
  'OOLL.SSTT.',
  'OOLLSSZZT.',
  'LLLLOOJZZ.',
  'IIIIOOJJJ.',
]);

export function sampleOpponent(): Opponent {
  return {
    name: 'Opponent',
    score: 980,
    board: { grid: SAMPLE_GRID, piece: null, shadow: null },
  };
}
