import { COLS, ROWS } from './constants';
import { garbageForLines } from './scoring';
import { pieceCells, type Piece, type ShapeName } from './shapes';

/** A square of a garbage row. */
export const GARBAGE = 'X';
export type BlockName = ShapeName | typeof GARBAGE;
export type Cell = BlockName | null;
/** Rows from top to bottom, each with `COLS` cells. */
export type Grid = Rows<BlockName>;
type Rows<T> = readonly (readonly (T | null)[])[];

/** A block that a cleared line removed, where it was before. */
export interface ClearedBlock {
  x: number;
  y: number;
  shape: BlockName;
}

const emptyRow = <T = BlockName>(): (T | null)[] => Array<T | null>(COLS).fill(null);

export function emptyGrid(): Grid {
  return Array.from({ length: ROWS }, () => emptyRow());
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
export function clearLines<T>(grid: Rows<T>): { grid: Rows<T>; clearedRows: number[] } {
  const clearedRows = grid.flatMap((row, y) => (row.every((cell) => cell !== null) ? [y] : []));
  if (clearedRows.length === 0) return { grid, clearedRows };
  const kept = grid.filter((_, y) => !clearedRows.includes(y));
  return { grid: [...clearedRows.map(() => emptyRow<T>()), ...kept], clearedRows };
}

/** Blocks that touch form a group. A group with no connection to the floor falls until it lands on something. */
function dropLooseBlocks<T>(grid: Rows<T>): Rows<T> {
  const next = grid.map((row) => [...row]);
  const unseen = grid.map((row) => [...row]);
  const takeGroup = (x: number, y: number): { x: number; y: number; block: T }[] => {
    const block = unseen[y]?.[x];
    if (!block) return [];
    unseen[y][x] = null;
    return [{ x, y, block }, ...takeGroup(x - 1, y), ...takeGroup(x + 1, y), ...takeGroup(x, y - 1), ...takeGroup(x, y + 1)];
  };
  for (let x = 0; x < COLS; x++) takeGroup(x, ROWS - 1);
  let loose = unseen.flatMap((row, y) => row.map((_, x) => takeGroup(x, y))).filter((group) => group.length > 0);
  for (const { x, y } of loose.flat()) next[y][x] = null;

  while (loose.length > 0) {
    const landed = loose.find((group) => group.some(({ x, y }) => y === ROWS - 1 || next[y + 1][x] !== null));
    if (landed) {
      for (const { x, y, block } of landed) next[y][x] = block;
      loose = loose.filter((group) => group !== landed);
    } else {
      for (const cell of loose.flat()) cell.y++;
    }
  }
  return next;
}

/** Clears full rows and drops what they held up, until no row is full and nothing floats. */
export function clearAndDrop(before: Grid): {
  grid: Grid;
  /** Rows that were full at the start. Falling blocks can fill more, which aren't counted. */
  clearedRows: number[];
  clearedBlocks: ClearedBlock[];
  /** For each square of the new grid, how many rows its block fell. */
  fell: number[][];
} {
  // Each block remembers where it came from.
  let grid: Rows<ClearedBlock> = before.map((row, y) => row.map((shape, x) => shape && { x, y, shape }));
  const clearedBlocks: ClearedBlock[] = [];
  const first = clearLines(grid).clearedRows;
  for (let rows = first; rows.length > 0; rows = clearLines(grid).clearedRows) {
    clearedBlocks.push(...rows.flatMap((y) => grid[y].filter((block) => block !== null)));
    grid = dropLooseBlocks(clearLines(grid).grid);
  }
  return {
    grid: grid.map((row) => row.map((block) => block && block.shape)),
    clearedRows: first,
    clearedBlocks,
    fell: grid.map((row, y) => row.map((block) => (block ? y - block.y : 0))),
  };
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

export interface Settled {
  /** The board for the next piece. */
  grid: Grid;
  /** What happened to the lines, or null if the piece stuck out above the top. */
  clear: ReturnType<typeof clearAndDrop> | null;
  /** Garbage rows that landed. */
  garbageRows: number;
  /** Blocks are above the top. */
  lost: boolean;
}

/**
 * Everything that happens when a piece locks. `garbage` has the gap of each waiting row.
 * Cleared lines cancel waiting rows first, and the rest land.
 */
export function settlePiece(before: Grid, piece: Piece, garbage: readonly number[]): Settled {
  const locked = lockPiece(before, piece);
  if (pieceCells(piece).some(([, y]) => y < 0)) return { grid: locked, clear: null, garbageRows: 0, lost: true };
  const clear = clearAndDrop(locked);
  const garbageRows = Math.max(0, garbage.length - garbageForLines(clear.clearedRows.length));
  const { grid, overflowed } = addGarbageRows(clear.grid, garbage.slice(0, garbageRows));
  return { grid, clear, garbageRows, lost: overflowed };
}
