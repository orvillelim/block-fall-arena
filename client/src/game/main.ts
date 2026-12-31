/**
 * Entry point for the game. Everything outside this folder starts a match, sends
 * actions and reads state through `Game`, and only `Game` changes that state.
 */
import { FALL_MS, LOCK_DELAY_MS, MAX_LOCK_RESETS, SOFT_FALL_MS } from '../../../shared/src/game/constants';
import {
  boardFromText,
  boardToText,
  emptyGrid,
  fits,
  landingPosition,
  settlePiece,
  type ClearedBlock,
  type Grid,
} from '../../../shared/src/game/grid';
import { pointsForLines } from '../../../shared/src/game/scoring';
import { spawnPiece, turnCandidates, type Piece, type ShapeName, type Turn } from '../../../shared/src/game/shapes';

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
  settled: { piece: Piece; seq: number; clearedLines: number; score: number; grid: Grid };
  /** The player has lost. */
  toppedOut: { seq: number };
}

type Listener<K extends keyof GameEvents> = (event: GameEvents[K]) => void;

/** Enough to continue a match after the page reloads. The falling piece starts again from the top. */
export interface GameSnapshot {
  board: string;
  score: number;
  seq: number;
}

export interface GameOptions {
  /** The shape at a position in the match's sequence, or null if it hasn't arrived yet. */
  shapeAt: (index: number) => ShapeName | null;
  /** Continues an earlier match. */
  from?: GameSnapshot;
}

export class Game {
  private readonly shapeAt: GameOptions['shapeAt'];
  private readonly listeners = new Map<keyof GameEvents, Set<Listener<never>>>();
  private grid: Grid;
  private piece: Piece | null = null;
  private shadow: Piece | null = null;
  private currentScore: number;
  /** Pieces locked so far, which is also the position of the current shape. */
  private seq: number;
  /** The gap of each garbage row that waits to land. */
  private garbage: readonly number[] = [];
  private started = false;
  private lost = false;

  private softDropping = false;
  private fallTimer = 0;
  private lockTimer = 0;
  private lockResets = 0;
  private lowestRow = 0;

  constructor({ shapeAt, from }: GameOptions) {
    this.shapeAt = shapeAt;
    this.grid = from ? boardFromText(from.board) : emptyGrid();
    this.currentScore = from?.score ?? 0;
    this.seq = from?.seq ?? 0;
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
    return this.garbage.length;
  }

  get isLost(): boolean {
    return this.lost;
  }

  snapshot(): GameSnapshot {
    return {
      board: boardToText(this.grid),
      score: this.currentScore,
      seq: this.seq,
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
  addGarbage(gaps: readonly number[]): void {
    this.setGarbage([...this.garbage, ...gaps]);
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
    const { grid, clear, garbageRows, lost } = settlePiece(this.grid, piece, this.garbage);
    const rows = clear?.clearedRows ?? [];
    this.grid = grid;
    this.seq++;
    this.emit('locked', { piece });
    if (clear && rows.length > 0) {
      this.currentScore += pointsForLines(rows.length);
      this.emit('linesCleared', { rows, blocks: clear.clearedBlocks, fell: clear.fell });
      this.emit('scoreChanged', { score: this.currentScore });
    }
    this.setGarbage([]);
    if (garbageRows > 0) this.emit('garbageAdded', { rows: garbageRows });
    this.emit('settled', { piece, seq: this.seq, clearedLines: rows.length, score: this.currentScore, grid });
    if (lost) this.topOut();
    else this.spawn();
  }

  private setGarbage(gaps: readonly number[]): void {
    if (gaps.length === this.garbage.length) return;
    this.garbage = gaps;
    this.emit('garbageChanged', { waiting: gaps.length });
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
