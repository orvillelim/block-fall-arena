/**
 * Entry point for the game. Everything outside this folder starts a match, sends
 * actions and reads state through `Game`, and only `Game` changes that state.
 */
import { FALL_MS, LOCK_DELAY_MS, MAX_LOCK_RESETS, SOFT_FALL_MS } from './constants';
import { clearLines, emptyGrid, fits, landingPosition, lockPiece, type Grid } from './grid';
import { PieceBag } from './pieceBag';
import { pointsForLines } from './scoring';
import { pieceCells, spawnPiece, turnCandidates, type Piece, type Turn } from './shapes';

export type Action =
  | 'left'
  | 'right'
  | 'rotateClockwise'
  | 'rotateAnticlockwise'
  | 'softDropStart'
  | 'softDropStop'
  | 'hardDrop';

export type Result = 'won' | 'lost';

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
  /** `rows` are row numbers before removal; `before` still contains those rows. */
  linesCleared: { rows: number[]; before: Grid };
  scoreChanged: { score: number };
  ended: { result: Result; score: number };
}

type Listener<K extends keyof GameEvents> = (event: GameEvents[K]) => void;

export interface GameOptions {
  random?: () => number;
  grid?: Grid;
}

export class Game {
  private readonly bag: PieceBag;
  private readonly listeners = new Map<keyof GameEvents, Set<Listener<never>>>();
  private grid: Grid;
  private piece: Piece | null = null;
  private shadow: Piece | null = null;
  private currentScore = 0;
  private finalResult: Result | null = null;

  private softDropping = false;
  private fallTimer = 0;
  private lockTimer = 0;
  private lockResets = 0;
  private lowestRow = 0;

  constructor(options: GameOptions = {}) {
    this.bag = new PieceBag(options.random);
    this.grid = options.grid ?? emptyGrid();
  }

  get board(): BoardState {
    return { grid: this.grid, piece: this.piece, shadow: this.shadow };
  }

  get score(): number {
    return this.currentScore;
  }

  /** Null until the match has ended. */
  get result(): Result | null {
    return this.finalResult;
  }

  on<K extends keyof GameEvents>(event: K, listener: Listener<K>): () => void {
    const set = this.listeners.get(event) ?? new Set();
    this.listeners.set(event, set);
    set.add(listener as Listener<never>);
    return () => set.delete(listener as Listener<never>);
  }

  start(): void {
    if (!this.piece && !this.finalResult) this.spawn();
  }

  /** Advances the match by the time since the last call. */
  update(elapsedMs: number): void {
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

  /** Ends the match in the player's favour. */
  opponentToppedOut(): void {
    this.end('won');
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
    this.emit('locked', { piece });

    if (pieceCells(piece).some(([, y]) => y < 0)) {
      this.end('lost');
      return;
    }

    const { grid, clearedRows } = clearLines(locked);
    if (clearedRows.length > 0) {
      this.grid = grid;
      this.currentScore += pointsForLines(clearedRows.length);
      this.emit('linesCleared', { rows: clearedRows, before: locked });
      this.emit('scoreChanged', { score: this.currentScore });
    }
    this.spawn();
  }

  private spawn(): void {
    const piece = spawnPiece(this.bag.next());
    if (!fits(this.grid, piece)) {
      this.end('lost');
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

  private end(result: Result): void {
    if (this.finalResult) return;
    this.finalResult = result;
    this.piece = null;
    this.shadow = null;
    this.emit('ended', { result, score: this.currentScore });
  }

  private emit<K extends keyof GameEvents>(event: K, payload: GameEvents[K]): void {
    for (const listener of this.listeners.get(event) ?? []) (listener as Listener<K>)(payload);
  }
}
