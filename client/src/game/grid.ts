import { COLS, ROWS } from './constants';
import { pieceCells, type Piece, type ShapeName } from './shapes';

/** A square of a garbage row. */
export const GARBAGE = 'X';
export type BlockName = ShapeName | typeof GARBAGE;
export type Cell = BlockName | null;
/** Rows from top to bottom, each with `COLS` cells. */
export type Grid = readonly (readonly Cell[])[];

const emptyRow = (): Cell[] => Array<Cell>(COLS).fill(null);

export function emptyGrid(): Grid {
  return Array.from({ length: ROWS }, emptyRow);
}

/** Builds a grid from its bottom rows, written as text with "." for an empty cell. */
export function gridFromText(bottomRows: readonly string[]): Grid {
  const filled = bottomRows.map((row) => [...row].map((c) => (c === '.' ? null : (c as BlockName))));
  return [...emptyGrid().slice(filled.length), ...filled];
}

/** The whole grid as one line of text, in the format sent to the other player. */
export function boardToText(grid: Grid): string {
  return grid.map((row) => row.map((cell) => cell ?? '.').join('')).join('');
}

export function boardFromText(text: string): Grid {
  return gridFromText(Array.from({ length: ROWS }, (_, y) => text.slice(y * COLS, (y + 1) * COLS)));
}

/** True if the piece is inside the walls and floor and overlaps nothing. Above the top is allowed. */
export function fits(grid: Grid, piece: Piece): boolean {
  return pieceCells(piece).every(
    ([x, y]) => x >= 0 && x < COLS && y < ROWS && (y < 0 || grid[y][x] === null),
  );
}

/** Where the piece would come to rest if it fell straight down. */
export function landingPosition(grid: Grid, piece: Piece): Piece {
  let landed = piece;
  for (;;) {
    const below = { ...landed, y: landed.y + 1 };
    if (!fits(grid, below)) return landed;
    landed = below;
  }
}

/** Adds the piece to the grid. Cells above the top are dropped. */
export function lockPiece(grid: Grid, piece: Piece): Grid {
  const next = grid.map((row) => [...row]);
  for (const [x, y] of pieceCells(piece)) {
    if (y >= 0) next[y][x] = piece.shape;
  }
  return next;
}

/** Removes full rows and moves the rows above them down. */
export function clearLines(grid: Grid): { grid: Grid; clearedRows: number[] } {
  const clearedRows = grid.flatMap((row, y) => (row.every((cell) => cell !== null) ? [y] : []));
  if (clearedRows.length === 0) return { grid, clearedRows };
  const kept = grid.filter((_, y) => !clearedRows.includes(y));
  return { grid: [...clearedRows.map(emptyRow), ...kept], clearedRows };
}

/**
 * Pushes garbage rows in from the bottom, each with a gap in the given column.
 * `overflowed` is true if blocks were pushed off the top.
 */
export function addGarbageRows(grid: Grid, gaps: readonly number[]): { grid: Grid; overflowed: boolean } {
  const garbage = gaps.map((gap) => emptyRow().map((_, x) => (x === gap ? null : GARBAGE)));
  const pushedOff = grid.slice(0, gaps.length);
  return {
    grid: [...grid.slice(gaps.length), ...garbage].slice(-ROWS),
    overflowed: pushedOff.some((row) => row.some((cell) => cell !== null)),
  };
}
