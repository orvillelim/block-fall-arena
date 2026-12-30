/**
 * Entry point for the game. Everything outside this folder starts a match, sends
 * actions and reads state through `Game`, and only `Game` changes that state.
 */
import { COLS, FALL_MS, LOCK_DELAY_MS, MAX_LOCK_RESETS, SOFT_FALL_MS } from './constants';
import {
  addGarbageRows,
  boardFromText,
  boardToText,
  clearAndDrop,
  emptyGrid,
  fits,
  landingPosition,
  lockPiece,
  type ClearedBlock,
  type Grid,
} from './grid';
import { garbageForLines, pointsForLines } from './scoring';
import { pieceCells, spawnPiece, turnCandidates, type Piece, type ShapeName, type Turn } from './shapes';

export type Action =
  | 'left'
  | 'right'
  | 'rotateClockwise'
  | 'rotateAnticlockwise'
  | 'softDropStart'
  | 'softDropStop'
  | 'hardDrop';

/** What a board needs to be drawn. */
export interface BoardState {
  readonly grid: Grid;
  readonly piece: Piece | null;
  /** Where the piece will land. */
  readonly shadow: Piece | null;
}

export interface GameEvents {
  spawned: { piece: Piece };
  moved: { piece: Piece; previous: Piece };
  dropped: { piece: Piece; rows: number };
  locked: { piece: Piece };
  /** `rows` were filled by the piece. `blocks` also has those in rows that falling blocks filled. */
  linesCleared: { rows: number[]; blocks: ClearedBlock[]; fell: number[][] };
  scoreChanged: { score: number };
  /** Garbage waiting to land has changed. */
  garbageChanged: { waiting: number };
  /** Garbage rows have pushed the board up. */
  garbageAdded: { rows: number };
  /** The board after each locked piece, with lines cleared and garbage added. Even the losing piece. */
  settled: { seq: number; clearedLines: number; score: number; grid: Grid };
  /** The player has lost. */
  toppedOut: { seq: number };
}

type Listener<K extends keyof GameEvents> = (event: GameEvents[K]) => void;

/** Enough to continue a match after the page reloads. The falling piece starts again from the top. */
export interface GameSnapshot {
  board: string;
  score: number;
  seq: number;
  waitingGarbage: number;
}

export interface GameOptions {
  /** The shape at a position in the match's sequence, or null if it hasn't arrived yet. */
  shapeAt: (index: number) => ShapeName | null;
  /** Continues an earlier match. */
  from?: GameSnapshot;
  /** Picks the gap in each garbage row. */
  random?: () => number;
}

export class Game {
  private readonly shapeAt: GameOptions['shapeAt'];
  private readonly random: () => number;
  private readonly listeners = new Map<keyof GameEvents, Set<Listener<never>>>();
  private grid: Grid;
  private piece: Piece | null = null;
  private shadow: Piece | null = null;
  private currentScore: number;
  /** Pieces locked so far, which is also the position of the current shape. */
  private seq: number;
  private garbageWaiting: number;
  private started = false;
  private lost = false;

  private softDropping = false;
  private fallTimer = 0;
  private lockTimer = 0;
  private lockResets = 0;
  private lowestRow = 0;

  constructor({ shapeAt, from, random = Math.random }: GameOptions) {
    this.shapeAt = shapeAt;
    this.random = random;
    this.grid = from ? boardFromText(from.board) : emptyGrid();
    this.currentScore = from?.score ?? 0;
    this.seq = from?.seq ?? 0;
    this.garbageWaiting = from?.waitingGarbage ?? 0;
  }

  get board(): BoardState {
    return { grid: this.grid, piece: this.piece, shadow: this.shadow };
  }

  /** The shape after the falling one, or the first one before the match starts. Null if it hasn't arrived yet. */
  get nextShape(): ShapeName | null {
    return this.shapeAt(this.seq + (this.piece ? 1 : 0));
  }

  get score(): number {
    return this.currentScore;
  }

  get waitingGarbage(): number {
    return this.garbageWaiting;
  }

  get isLost(): boolean {
    return this.lost;
  }

  snapshot(): GameSnapshot {
    return {
      board: boardToText(this.grid),
      score: this.currentScore,
      seq: this.seq,
      waitingGarbage: this.garbageWaiting,
    };
  }

  on<K extends keyof GameEvents>(event: K, listener: Listener<K>): () => void {
    const set = this.listeners.get(event) ?? new Set();
    this.listeners.set(event, set);
    set.add(listener as Listener<never>);
    return () => set.delete(listener as Listener<never>);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.spawn();
  }

  /** Advances the match by the time since the last call. */
  update(elapsedMs: number): void {
    // The next shape hadn't arrived when the last piece locked.
    if (this.started && !this.piece && !this.lost) this.spawn();
    if (!this.piece) return;

    if (this.isLanded(this.piece)) {
      this.fallTimer = 0;
      this.lockTimer += elapsedMs;
      if (this.lockTimer >= LOCK_DELAY_MS) this.lock();
      return;
    }

    this.fallTimer += elapsedMs;
    const interval = this.softDropping ? SOFT_FALL_MS : FALL_MS;
    while (this.fallTimer >= interval && !this.isLanded(this.piece)) {
      this.fallTimer -= interval;
      this.place({ ...this.piece, y: this.piece.y + 1 });
    }
  }

  dispatch(action: Action): void {
    // Tracked even between pieces, so a held or released key is never missed.
    if (action === 'softDropStart' || action === 'softDropStop') {
      this.softDropping = action === 'softDropStart';
      this.fallTimer = 0;
      return;
    }
    if (!this.piece) return;

    switch (action) {
      case 'left':
        this.tryPlace([{ ...this.piece, x: this.piece.x - 1 }]);
        break;
      case 'right':
        this.tryPlace([{ ...this.piece, x: this.piece.x + 1 }]);
        break;
      case 'rotateClockwise':
        this.turn(1);
        break;
      case 'rotateAnticlockwise':
        this.turn(-1);
        break;
      case 'hardDrop':
        this.hardDrop();
        break;
    }
  }

  /** Garbage waits until the current piece locks, so the board never moves under it. */
  addGarbage(rows: number): void {
    if (rows > 0) this.setWaitingGarbage(this.garbageWaiting + rows);
  }

  private turn(turn: Turn): void {
    if (this.piece) this.tryPlace(turnCandidates(this.piece, turn));
  }

  private tryPlace(candidates: Piece[]): void {
    const next = candidates.find((candidate) => fits(this.grid, candidate));
    if (!next) return;
    if (this.lockTimer > 0 && this.lockResets < MAX_LOCK_RESETS) {
      this.lockTimer = 0;
      this.lockResets++;
    }
    this.place(next);
  }

  private place(next: Piece): void {
    const previous = this.piece!;
    this.piece = next;
    this.shadow = landingPosition(this.grid, next);
    if (next.y > this.lowestRow) {
      this.lowestRow = next.y;
      this.lockTimer = 0;
      this.lockResets = 0;
    }
    this.emit('moved', { piece: next, previous });
  }

  private hardDrop(): void {
    const from = this.piece!;
    const landed = this.shadow!;
    this.piece = landed;
    this.emit('dropped', { piece: landed, rows: landed.y - from.y });
    this.lock();
  }

  private isLanded(piece: Piece): boolean {
    return this.shadow?.y === piece.y;
  }

  private lock(): void {
    const piece = this.piece!;
    this.piece = null;
    this.shadow = null;
    const locked = lockPiece(this.grid, piece);
    this.grid = locked;
    this.seq++;
    this.emit('locked', { piece });

    let clearedLines = 0;
    let lost = pieceCells(piece).some(([, y]) => y < 0);
    if (!lost) {
      clearedLines = this.clearFullRows();
      lost = this.landGarbage(clearedLines);
    }
    this.emit('settled', { seq: this.seq, clearedLines, score: this.currentScore, grid: this.grid });
    if (lost) this.topOut();
    else this.spawn();
  }

  private clearFullRows(): number {
    const { grid, clearedRows, clearedBlocks, fell } = clearAndDrop(this.grid);
    if (clearedRows.length > 0) {
      this.grid = grid;
      this.currentScore += pointsForLines(clearedRows.length);
      this.emit('linesCleared', { rows: clearedRows, blocks: clearedBlocks, fell });
      this.emit('scoreChanged', { score: this.currentScore });
    }
    return clearedRows.length;
  }

  /** Cleared lines cancel waiting garbage first. Returns true if the rest pushed blocks off the top. */
  private landGarbage(clearedLines: number): boolean {
    const rows = Math.max(0, this.garbageWaiting - garbageForLines(clearedLines));
    this.setWaitingGarbage(0);
    if (rows === 0) return false;
    const gaps = Array.from({ length: rows }, () => Math.floor(this.random() * COLS));
    const { grid, overflowed } = addGarbageRows(this.grid, gaps);
    this.grid = grid;
    this.emit('garbageAdded', { rows });
    return overflowed;
  }

  private setWaitingGarbage(waiting: number): void {
    if (waiting === this.garbageWaiting) return;
    this.garbageWaiting = waiting;
    this.emit('garbageChanged', { waiting });
  }

  private spawn(): void {
    const shape = this.shapeAt(this.seq);
    if (!shape) return;
    const piece = spawnPiece(shape);
    if (!fits(this.grid, piece)) {
      this.topOut();
      return;
    }
    this.piece = piece;
    this.shadow = landingPosition(this.grid, piece);
    this.fallTimer = 0;
    this.lockTimer = 0;
    this.lockResets = 0;
    this.lowestRow = piece.y;
    this.emit('spawned', { piece });
  }

  private topOut(): void {
    this.lost = true;
    this.piece = null;
    this.shadow = null;
    this.emit('toppedOut', { seq: this.seq });
  }

  private emit<K extends keyof GameEvents>(event: K, payload: GameEvents[K]): void {
    for (const listener of this.listeners.get(event) ?? []) (listener as Listener<K>)(payload);
  }
}
