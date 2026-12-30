/** The player's place in a room: joins, comes back after a lost connection, and keeps the latest state. */
import { CLOSE, type ErrorCode, type ServerMessage } from '../../../shared/src/protocol';
import {
  otherPlayer,
  PROTOCOL_VERSION,
  type GameRoomState,
  type Player,
  type PlayerId,
} from '../../../shared/src/room-state';
import { Connection } from './connection';
import { OnlineMatch } from './onlineMatch';
import { clearSeat, loadSeat, saveSeat, type SavedMatch } from './savedMatch';

const REFUSED: Partial<Record<ErrorCode, string>> = {
  room_not_found: 'That room doesn’t exist, or it has closed.',
  room_full: 'That room is full, or its match has already started.',
  room_unavailable: 'That room has stopped working. Create a new one.',
  version_unsupported: 'The game has been updated. Reload the page to keep playing.',
};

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
  match: OnlineMatch | null = null;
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
    clearSeat(this.options.roomId);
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
        this.save();
        return;
      case 'game_room_state':
        return this.receiveState(message);
      case 'session_payload':
        this.match?.receive(message);
        return this.options.onChange();
      case 'resend':
        return this.match?.sendAfter(message.afterSeq);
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
    if (rejoined) this.match?.sendAfter(rejoined.lastSeq);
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
    this.save();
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

  private createMatch(matchId: string, saved?: SavedMatch): OnlineMatch {
    return new OnlineMatch({
      matchId,
      saved,
      shapeAt: (index) => {
        const { startIndex, queue } = this.state!.nextShapes;
        return queue[index - startIndex] ?? null;
      },
      send: (message) => this.connection.send(message),
      save: (match) => this.save(match),
    });
  }

  private save(match: SavedMatch | null = this.match?.toSaved() ?? this.saved): void {
    if (this.token) saveSeat(this.options.roomId, { token: this.token, match });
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

const isRunning = ({ status }: GameRoomState) => status === 'playing' || status === 'connection_error';
