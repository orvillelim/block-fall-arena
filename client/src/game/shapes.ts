import { COLS } from './constants';

export const SHAPE_NAMES = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'] as const;
export type ShapeName = (typeof SHAPE_NAMES)[number];

/** Clockwise quarter turns from the starting position. */
export type Rotation = 0 | 1 | 2 | 3;
export type Turn = 1 | -1;
export type Point = readonly [x: number, y: number];

/** A shape at a position on the grid. y grows downwards and is negative above the board. */
export interface Piece {
  readonly shape: ShapeName;
  readonly rotation: Rotation;
  readonly x: number;
  readonly y: number;
}

/** Each shape in its starting position, inside a square box of the given size. */
const BASE: Record<ShapeName, { size: number; cells: Point[] }> = {
  I: { size: 4, cells: [[0, 1], [1, 1], [2, 1], [3, 1]] },
  O: { size: 2, cells: [[0, 0], [1, 0], [0, 1], [1, 1]] },
  T: { size: 3, cells: [[1, 0], [0, 1], [1, 1], [2, 1]] },
  S: { size: 3, cells: [[1, 0], [2, 0], [0, 1], [1, 1]] },
  Z: { size: 3, cells: [[0, 0], [1, 0], [1, 1], [2, 1]] },
  J: { size: 3, cells: [[0, 0], [0, 1], [1, 1], [2, 1]] },
  L: { size: 3, cells: [[2, 0], [0, 1], [1, 1], [2, 1]] },
};

function buildRotations(name: ShapeName): Point[][] {
  const { size, cells } = BASE[name];
  const rotations = [cells];
  for (let i = 1; i < 4; i++) {
    rotations.push(rotations[i - 1].map(([x, y]): Point => [size - 1 - y, x]));
  }
  return rotations;
}

const ROTATIONS = Object.fromEntries(
  SHAPE_NAMES.map((name) => [name, buildRotations(name)]),
) as Record<ShapeName, Point[][]>;

/**
 * Nudges to try, in order, when a clockwise turn does not fit (the standard SRS
 * tables). Indexed by the rotation being turned from. Here y grows upwards, as
 * in the published tables; `wallNudges` flips it.
 */
const NUDGES: Point[][] = [
  [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
];
const I_NUDGES: Point[][] = [
  [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
  [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
  [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
];

export function shapeCells(shape: ShapeName, rotation: Rotation): readonly Point[] {
  return ROTATIONS[shape][rotation];
}

/** Grid positions covered by a piece. */
export function pieceCells(piece: Piece): Point[] {
  return shapeCells(piece.shape, piece.rotation).map(([x, y]): Point => [piece.x + x, piece.y + y]);
}

export function spawnPiece(shape: ShapeName): Piece {
  const { size, cells } = BASE[shape];
  const top = Math.min(...cells.map(([, y]) => y));
  return { shape, rotation: 0, x: Math.floor((COLS - size) / 2), y: 0 - top };
}

/** Every position to try for a turn, best first. */
export function turnCandidates(piece: Piece, turn: Turn): Piece[] {
  const rotation = ((piece.rotation + turn + 4) % 4) as Rotation;
  if (piece.shape === 'O') return [{ ...piece, rotation }];

  const table = piece.shape === 'I' ? I_NUDGES : NUDGES;
  // An anticlockwise turn undoes the clockwise turn that starts where it ends.
  const nudges = turn === 1 ? table[piece.rotation] : table[rotation];
  return nudges.map(([dx, dy]) => ({
    ...piece,
    rotation,
    x: piece.x + dx * turn,
    y: piece.y - dy * turn,
  }));
}
