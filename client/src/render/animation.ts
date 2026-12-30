/**
 * Visual effects for a board, driven by game events. Effects only change how the
 * board is drawn; the game state has always moved on already.
 */
import { settings } from '../config';
import type { Game } from '../game/main';
import type { BlockName, Grid } from '../game/grid';
import { pieceCells, type Point } from '../game/shapes';

const GLIDE_MS = 35;
const BOUNCE_MS = 70;
const POP_MS = 200;
const CLEAR_FLASH_MS = 160;
const CLEAR_FALL_MS = 170;

/** A drop from this many rows or more gives the full bounce. */
const FULL_BOUNCE_ROWS = 14;
const BOUNCE_DEPTH = 0.45;

export const prefersReducedMotion = (): boolean =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** How long an animation should take at the current animation speed. */
export const animationMs = (normalMs: number): number => normalMs / settings.animationSpeed;

export interface ClearingCell {
  x: number;
  y: number;
  shape: BlockName;
}

interface LineClear {
  age: number;
  cells: ClearingCell[];
  /** For each row of the new grid, how many rows it fell. */
  fell: number[];
}

/** How far each row of the grid fell after `rows` were removed. */
export function rowsFallen(rows: readonly number[], rowCount: number): number[] {
  const kept = Array.from({ length: rowCount }, (_, y) => y).filter((y) => !rows.includes(y));
  return Array.from({ length: rowCount }, (_, y) =>
    y < rows.length ? 0 : y - kept[y - rows.length],
  );
}

function cellsInRows(grid: Grid, rows: readonly number[]): ClearingCell[] {
  return rows.flatMap((y) => grid[y].flatMap((shape, x) => (shape ? [{ x, y, shape }] : [])));
}

export class BoardAnimation {
  /** Where to draw the falling piece, relative to its real position. */
  pieceOffset = { x: 0, y: 0 };
  /** How far the whole board is pushed down, in squares. */
  bounce = 0;

  private pop: { age: number; cells: readonly Point[] } | null = null;
  private clear: LineClear | null = null;
  private readonly unsubscribe: (() => void)[];

  constructor(game: Game) {
    this.unsubscribe = [
      game.on('spawned', () => {
        this.pieceOffset = { x: 0, y: 0 };
      }),
      game.on('moved', ({ piece, previous }) => {
        // Turning changes the piece's outline, so gliding would look wrong.
        if (piece.rotation !== previous.rotation) return;
        this.pieceOffset.x += previous.x - piece.x;
        this.pieceOffset.y += previous.y - piece.y;
      }),
      game.on('dropped', ({ rows }) => {
        this.bounce = BOUNCE_DEPTH * Math.min(1, rows / FULL_BOUNCE_ROWS);
      }),
      game.on('locked', ({ piece }) => {
        this.pop = { age: 0, cells: pieceCells(piece) };
        // Rows still falling from the last clear would carry the new blocks with them.
        this.clear = null;
      }),
      game.on('linesCleared', ({ rows, before }) => {
        // The locked piece's squares have moved, so its pop no longer lines up.
        this.pop = null;
        this.clear = { age: 0, cells: cellsInRows(before, rows), fell: rowsFallen(rows, before.length) };
      }),
      game.on('garbageAdded', ({ rows }) => this.moveUp(rows)),
    ];
  }

  advance(realMs: number): void {
    const elapsedMs = realMs * settings.animationSpeed;
    const glide = Math.exp(-elapsedMs / GLIDE_MS);
    this.pieceOffset.x *= glide;
    this.pieceOffset.y *= glide;
    this.bounce *= Math.exp(-elapsedMs / BOUNCE_MS);

    if (this.pop && (this.pop.age += elapsedMs) >= POP_MS) this.pop = null;
    if (this.clear && (this.clear.age += elapsedMs) >= CLEAR_FLASH_MS + CLEAR_FALL_MS) this.clear = null;
  }

  /** 1 when the square has just locked, fading to 0. */
  popStrength(x: number, y: number): number {
    return this.pop?.cells.some(([px, py]) => px === x && py === y) ? 1 - this.pop.age / POP_MS : 0;
  }

  /** How many squares above its real position to draw a row. */
  rowLift(y: number): number {
    if (!this.clear) return 0;
    const progress = Math.max(0, this.clear.age - CLEAR_FLASH_MS) / CLEAR_FALL_MS;
    return this.clear.fell[y] * (1 - progress * progress);
  }

  /** Squares of rows being cleared, and how far they have faded from 1 to 0. */
  get clearing(): { cells: ClearingCell[]; strength: number } | null {
    if (!this.clear || this.clear.age >= CLEAR_FLASH_MS) return null;
    return { cells: this.clear.cells, strength: 1 - this.clear.age / CLEAR_FLASH_MS };
  }

  /** Keeps running effects in line with a board that garbage has pushed up. */
  private moveUp(rows: number): void {
    if (this.pop) this.pop.cells = this.pop.cells.map(([x, y]) => [x, y - rows]);
    if (this.clear) {
      this.clear.cells = this.clear.cells.flatMap((cell) => (cell.y >= rows ? [{ ...cell, y: cell.y - rows }] : []));
      this.clear.fell = [...this.clear.fell.slice(rows), ...Array<number>(rows).fill(0)];
    }
  }

  dispose(): void {
    this.unsubscribe.forEach((stop) => stop());
  }
}
