/** One match against another player: the local game, and what has been sent and received. */
import { PAYLOADS_KEPT, type ClientMessage, type IncomingPayload, type OutgoingPayload } from '../../../shared/src/protocol';
import type { Shape } from '../../../shared/src/room-state';
import { boardToText, emptyGrid } from '../game/grid';
import { Game } from '../game/main';
import { garbageForLines } from '../game/scoring';
import type { Enemy, SavedMatch } from './savedMatch';

export interface MatchOptions {
  matchId: string;
  shapeAt(index: number): Shape | null;
  send(message: ClientMessage): void;
  /** Called with every change that must survive a reload, and always before it is sent. */
  save(match: SavedMatch): void;
  /** Continues an earlier match. */
  saved?: SavedMatch;
}

export class OnlineMatch {
  readonly matchId: string;
  readonly game: Game;
  enemy: Enemy;
  /** The player has lost here. The server decides who lost first. */
  toppedOut: boolean;
  private sent: OutgoingPayload[];

  constructor(private readonly options: MatchOptions) {
    const { matchId, shapeAt, saved } = options;
    this.matchId = matchId;
    this.game = new Game({ shapeAt, from: saved?.game });
    this.enemy = saved?.enemy ?? { seq: 0, score: 0, board: boardToText(emptyGrid()) };
    this.toppedOut = saved?.toppedOut ?? false;
    this.sent = saved?.sent ?? [];

    this.game.on('settled', ({ seq, clearedLines, score, grid }) => {
      const payload: OutgoingPayload = {
        type: 'session_payload',
        matchId,
        seq,
        ackSeq: this.enemy.seq,
        myScore: score,
        currentClearedLines: clearedLines,
        myBoard: boardToText(grid),
      };
      this.sent = [...this.sent, payload].slice(-PAYLOADS_KEPT);
      this.save();
      options.send(payload);
    });
    this.game.on('toppedOut', () => {
      this.toppedOut = true;
      this.save();
      this.sendToppedOut();
    });
  }

  receive({ matchId, seq, enemyScore, enemyClearedLines, enemyBoard }: IncomingPayload): void {
    // The server sends payloads again when it isn't sure they arrived.
    if (matchId !== this.matchId || seq <= this.enemy.seq) return;
    this.enemy = { seq, score: enemyScore, board: enemyBoard };
    this.game.addGarbage(garbageForLines(enemyClearedLines));
    this.save();
  }

  /** Sends everything the server is missing. */
  sendAfter(seq: number): void {
    for (const payload of this.sent) if (payload.seq > seq) this.options.send(payload);
    if (this.toppedOut) this.sendToppedOut();
  }

  toSaved(): SavedMatch {
    const { matchId, enemy, sent, toppedOut } = this;
    return { matchId, game: this.game.snapshot(), enemy, sent, toppedOut };
  }

  private save(): void {
    this.options.save(this.toSaved());
  }

  private sendToppedOut(): void {
    this.options.send({ type: 'topped_out', matchId: this.matchId, seq: this.game.snapshot().seq });
  }
}
