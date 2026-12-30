/**
 * The player's place in a room: their seat, the room's latest state, and the match
 * against the other player. It comes back after a lost connection or a page reload.
 */
import {
  CLOSE,
  PAYLOADS_KEPT,
  type ErrorCode,
  type IncomingPayload,
  type OutgoingPayload,
  type ServerMessage,
} from '../../../shared/src/protocol';
import {
  otherPlayer,
  PROTOCOL_VERSION,
  type GameRoomState,
  type Player,
  type PlayerId,
  type Shape,
} from '../../../shared/src/room-state';
import { boardToText, emptyGrid } from '../game/grid';
import { Game, type GameEvents, type GameSnapshot } from '../game/main';
import { garbageForLines } from '../game/scoring';
import { Connection } from './connection';

const REFUSED: Partial<Record<ErrorCode, string>> = {
  room_not_found: 'That room doesn’t exist, or it has closed.',
  room_full: 'That room is full, or its match has already started.',
  room_unavailable: 'That room has stopped working. Create a new one.',
  version_unsupported: 'The game has been updated. Reload the page to keep playing.',
};

/** Both sides of one match. The player's own game runs here; the enemy's only arrives as results. */
export interface Match {
  readonly matchId: string;
  readonly game: Game;
  /** From the enemy's newest payload. */
  enemy: { seq: number; score: number; board: string };
  /** The newest payloads sent, in case the server asks for them again. */
  sent: OutgoingPayload[];
  /** The player has lost here. The server decides who lost first. */
  toppedOut: boolean;
}

type SavedMatch = Omit<Match, 'game'> & { game: GameSnapshot };

/** What a tab needs to take its seat back after a reload. Kept per room, and gone when the tab closes. */
interface SavedSeat {
  /** Works like a password for the seat. */
  token: string;
  match: SavedMatch | null;
}

export interface SessionOptions {
  roomId: string;
  name: string;
  onChange(): void;
  /** The player is no longer in the room. `reason` is for them to read. */
  onEnd(reason: string): void;
}

export class RoomSession {
  /** Null until the room has been joined. */
  state: GameRoomState | null = null;
  match: Match | null = null;
  /** False while the connection is lost, so the game must wait. */
  online = false;
  /** When play starts or resumes, on this page's clock. */
  startsAt = 0;
  /** When a paused match ends, on this page's clock. */
  reconnectBy = 0;

  private playerId: PlayerId = 'player1';
  private token: string | undefined;
  private saved: SavedMatch | null;
  /** Set from `joined` until the first state after it. */
  private rejoined: { lastSeq: number; ackSeq: number } | null = null;
  private ackSeqSent = 0;
  private refusedBecause: ErrorCode | null = null;
  private readonly connection: Connection;

  constructor(private readonly options: SessionOptions) {
    const seat = loadSeat(options.roomId);
    this.token = seat?.token;
    this.saved = seat?.match ?? null;
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.connection = new Connection(options.roomId, {
      onOpen: () => this.join(),
      onMessage: (message) => this.receive(message),
      onLost: () => {
        this.online = false;
        this.options.onChange();
      },
      onEnded: (code) => this.end(this.whyEnded(code)),
    });
  }

  get me(): Player | null {
    return this.state?.players[this.playerId] ?? null;
  }

  get enemy(): Player | null {
    return this.state?.players[otherPlayer(this.playerId)] ?? null;
  }

  /** Null if there is no winner. */
  get hasWon(): boolean | null {
    const winner = this.state?.winner ?? null;
    return winner && winner === this.playerId;
  }

  /** Whether pieces fall and keys work right now. */
  get isPlaying(): boolean {
    return (
      this.online &&
      !document.hidden &&
      this.state?.status === 'playing' &&
      performance.now() >= this.startsAt &&
      this.match?.toppedOut === false
    );
  }

  ready(): void {
    this.connection.send({ type: 'ready' });
  }

  /** Gives up the seat. Loses the match if one is running. */
  leave(): void {
    this.connection.send({ type: 'leave' });
    this.stop();
  }

  private stop(): void {
    this.connection.close();
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.clearSeat();
  }

  private end(reason: string): void {
    this.stop();
    this.options.onEnd(reason);
  }

  private join(): void {
    this.refusedBecause = null;
    this.ackSeqSent = this.match?.enemy.seq ?? this.saved?.enemy.seq ?? 0;
    this.connection.send({
      type: 'join',
      version: PROTOCOL_VERSION,
      name: this.options.name,
      token: this.token,
      ackSeq: this.ackSeqSent,
    });
  }

  private receive(message: ServerMessage): void {
    switch (message.type) {
      case 'joined':
        if (message.token !== this.token) this.forgetSeat();
        this.token = message.token;
        this.playerId = message.playerId;
        this.rejoined = { lastSeq: message.lastSeq, ackSeq: this.ackSeqSent };
        this.saveSeat();
        return;
      case 'game_room_state':
        return this.receiveState(message);
      case 'session_payload':
        this.receivePayload(message);
        return this.options.onChange();
      case 'resend':
        return this.sendPayloadsAfter(message.afterSeq);
      case 'error':
        this.refusedBecause = message.code;
        console.warn('The server refused a message:', message.code);
    }
  }

  private receiveState(state: GameRoomState): void {
    if (this.state && state.revision < this.state.revision) return;
    this.state = state;
    if (!this.me) return this.end(REFUSED.room_unavailable!);
    this.startsAt = performance.now() + (state.startsInMs ?? 0);
    this.reconnectBy = performance.now() + (state.reconnectWithinMs ?? 0);

    const { rejoined } = this;
    this.rejoined = null;
    if (!this.findMatch(state, rejoined)) return;
    if (rejoined) this.sendPayloadsAfter(rejoined.lastSeq);
    this.online = true;
    this.reportConnection();
    this.options.onChange();
  }

  /** Makes sure `match` is the room's match. Returns false if this state can't be used. */
  private findMatch(state: GameRoomState, rejoined: { lastSeq: number; ackSeq: number } | null): boolean {
    const { matchId } = state;
    if (this.match?.matchId === matchId) return true;
    const saved = this.saved?.matchId === matchId ? this.saved : undefined;
    this.saved = null;
    this.match = matchId ? this.createMatch(matchId, saved) : null;
    this.saveSeat();
    if (saved || !rejoined || !isRunning(state)) return true;

    if (rejoined.lastSeq > 0) {
      this.connection.send({ type: 'leave' });
      this.end('Your game couldn’t be restored, so you lost the match.');
      return false;
    }
    if (rejoined.ackSeq > 0) {
      // That number was from an earlier match, so the server may have held back payloads from this one.
      this.connection.restart();
      return false;
    }
    return true;
  }

  // --- The match ---

  private createMatch(matchId: string, saved?: SavedMatch): Match {
    const match: Match = {
      matchId,
      game: new Game({ shapeAt: (index) => this.shapeAt(index), from: saved?.game }),
      enemy: saved?.enemy ?? { seq: 0, score: 0, board: boardToText(emptyGrid()) },
      sent: saved?.sent ?? [],
      toppedOut: saved?.toppedOut ?? false,
    };
    match.game.on('settled', (result) => this.sendPayload(match, result));
    match.game.on('toppedOut', () => {
      match.toppedOut = true;
      this.saveSeat();
      this.sendToppedOut(match);
    });
    return match;
  }

  private shapeAt(index: number): Shape | null {
    const { startIndex, queue } = this.state!.nextShapes;
    return queue[index - startIndex] ?? null;
  }

  /** Saved before it is sent, so a reload can't lose something the server already has. */
  private sendPayload(match: Match, { seq, clearedLines, score, grid }: GameEvents['settled']): void {
    const payload: OutgoingPayload = {
      type: 'session_payload',
      matchId: match.matchId,
      seq,
      ackSeq: match.enemy.seq,
      myScore: score,
      currentClearedLines: clearedLines,
      myBoard: boardToText(grid),
    };
    match.sent = [...match.sent, payload].slice(-PAYLOADS_KEPT);
    this.saveSeat();
    this.connection.send(payload);
  }

  private receivePayload({ matchId, seq, enemyScore, enemyClearedLines, enemyBoard }: IncomingPayload): void {
    const { match } = this;
    // The server sends payloads again when it isn't sure they arrived.
    if (!match || matchId !== match.matchId || seq <= match.enemy.seq) return;
    match.enemy = { seq, score: enemyScore, board: enemyBoard };
    match.game.addGarbage(garbageForLines(enemyClearedLines));
    this.saveSeat();
  }

  /** Sends everything the server is missing. */
  private sendPayloadsAfter(seq: number): void {
    const { match } = this;
    if (!match) return;
    for (const payload of match.sent) if (payload.seq > seq) this.connection.send(payload);
    if (match.toppedOut) this.sendToppedOut(match);
  }

  private sendToppedOut({ matchId, game }: Match): void {
    this.connection.send({ type: 'topped_out', matchId, seq: game.snapshot().seq });
  }

  // --- The seat ---

  private saveSeat(): void {
    if (!this.token) return;
    const match = this.match ? { ...this.match, game: this.match.game.snapshot() } : this.saved;
    const seat: SavedSeat = { token: this.token, match };
    try {
      sessionStorage.setItem(seatKey(this.options.roomId), JSON.stringify(seat));
    } catch {
      // Storage can be blocked or full. The match goes on, but can't survive a reload.
    }
  }

  private clearSeat(): void {
    try {
      sessionStorage.removeItem(seatKey(this.options.roomId));
    } catch {
      // Nothing was saved either.
    }
  }

  /** The old seat is gone, and everything about it. This is a new one. */
  private forgetSeat(): void {
    this.state = null;
    this.match = null;
    this.saved = null;
  }

  private readonly onVisibilityChange = (): void => {
    if (!document.hidden) this.connection.retryNow();
    if (this.online) this.reportConnection();
    this.options.onChange();
  };

  /** The server marks a player as gone in several cases, and waits for them to say they are back. */
  private reportConnection(): void {
    const status = document.hidden ? 'disconnected' : 'connected';
    if (this.me?.connection !== status) this.connection.send({ type: 'connection', status });
  }

  private whyEnded(code: number): string {
    if (code === CLOSE.replaced) return 'You opened this room in another tab.';
    if (this.state?.reason === 'expired') return 'The room closed because nothing happened for 10 minutes.';
    return (this.refusedBecause && REFUSED[this.refusedBecause]) ?? 'The connection to the room was closed.';
  }
}

const seatKey = (roomId: string) => `arena.seat.${roomId}`;

/** The seat this tab has in a room, or null if it has none. */
export function loadSeat(roomId: string): SavedSeat | null {
  try {
    return JSON.parse(sessionStorage.getItem(seatKey(roomId)) ?? 'null') as SavedSeat | null;
  } catch {
    return null;
  }
}

const isRunning = ({ status }: GameRoomState) => status === 'playing' || status === 'connection_error';
