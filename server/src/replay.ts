/** Checks whether a piece could really have locked where the client says. */
import { COLS, ROWS } from '../../shared/src/game/constants';
import { fits, type Grid } from '../../shared/src/game/grid';
import { spawnPiece, turnCandidates, type Piece } from '../../shared/src/game/shapes';

export type IllegalLanding = 'overlaps' | 'floating' | 'unreachable';

export function illegalLanding(grid: Grid, piece: Piece): IllegalLanding | null {
  if (!fits(grid, piece)) return 'overlaps';
  if (fits(grid, down(piece))) return 'floating';
  return canReach(grid, piece) ? null : 'unreachable';
}

const down = (piece: Piece): Piece => ({ ...piece, y: piece.y + 1 });

/** Tries every way to move a new piece, with the same rules as the client's own game. */
function canReach(grid: Grid, target: Piece): boolean {
  const seen = new Set<number>();
  const open = [spawnPiece(target.shape)];
  for (let piece = open.pop(); piece; piece = open.pop()) {
    if (piece.x === target.x && piece.y === target.y && piece.rotation === target.rotation) return true;
    const moves = [
      { ...piece, x: piece.x - 1 },
      { ...piece, x: piece.x + 1 },
      turnCandidates(piece, 1).find((turned) => fits(grid, turned)),
      turnCandidates(piece, -1).find((turned) => fits(grid, turned)),
      // Last, so it is tried first: most pieces only fall from here.
      down(piece),
    ];
    for (const next of moves) {
      // Turning against a wall can lift a piece, so this also needs an end above the board.
      if (!next || next.y < -ROWS || !fits(grid, next)) continue;
      const key = ((next.y + ROWS) * 2 * COLS + next.x + COLS) * 4 + next.rotation;
      if (seen.has(key)) continue;
      seen.add(key);
      open.push(next);
    }
  }
  return false;
}
