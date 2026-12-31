/**
 * The player's place in a room: their seat, the room's latest state, and the match
 * against the other player. It comes back after a lost connection or a page reload.
 */
import {
  CLOSE,
  PAYLOADS_KEPT,
  type ErrorCode,
  type FallingPiece,
  type IncomingPayload,
  type OutgoingPayload,
  type Resume,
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
import { boardFromText, boardToText, emptyGrid, fits } from '../../../shared/src/game/grid';
import { Game, type GameEvents } from '../game/main';
import { garbageForLines } from '../../../shared/src/game/scoring';
import type { Piece } from '../../../shared/src/game/shapes';
import { Connection } from './connection';

/** Shortest time between two messages about the falling piece. */
export const PIECE_SEND_MS = 100;

/** For the player to read. */
export const REFUSED: Partial<Record<ErrorCode, string>> = {
  room_not_found: 'That room doesn’t exist, or it has closed.',
  room_full: 'That room is full, or its match has already started.',
  room_unavailable: 'That room has stopped working. Create a new one.',
  version_unsupported: 'The game has been updated. Reload the page to keep playing.',
};

/** Both sides of one match. The player's own game runs here; the enemy's only arrives as messages. */
export interface Match {
  readonly matchId: string;
  readonly game: Game;
  /** From the enemy's newest payload. */
  enemy: { seq: number; score: number; board: string };
  /** The enemy's falling piece, where it was last seen. */
  enemyPiece: Piece | null;
  /** The newest payloads sent, in case the server asks for them again. */
  sent: OutgoingPayload[];
  /** The player has lost here. The server decides who lost first. */
  toppedOut: boolean;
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
  /** Waiting for another attempt to connect. */
  isReconnecting = false;
  /** When play starts or resumes, on this page's clock. */
  startsAt = 0;
  /** When a paused match ends, on this page's clock. */
  reconnectBy = 0;

  private playerId: PlayerId = 'player1';
  /** Works like a password for the seat. */
  private token: string | undefined;
  /** Set from `joined` until the first state after it. */
  private joined: { lastSeq: number; resume?: Resume } | null = null;
  private refusedBecause: ErrorCode | null = null;
  /** Runs while a new position of the falling piece waits to be sent. */
  private pieceTimer: ReturnType<typeof setTimeout> | undefined;
  /** False if this room's server is too old to know about falling pieces. */
  private canSendPiece = true;
  private readonly connection: Connection;

  constructor(private readonly options: SessionOptions) {
    this.token = loadToken(options.roomId) ?? undefined;
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.connection = new Connection(options.roomId, {
      onOpen: () => {
        this.isReconnecting = false;
        this.join();
      },
      onMessage: (message) => this.receive(message),
      onLost: () => {
        this.online = false;
        this.isReconnecting = true;
        this.options.onChange();
      },
      // The tab that took over uses the saved token now.
      onEnded: (code) => this.end(this.whyEnded(code), code === CLOSE.replaced),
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

  private stop(keepToken = false): void {
    clearTimeout(this.pieceTimer);
    this.connection.close();
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    if (!keepToken) deleteToken(this.options.roomId);
  }

  private end(reason: string, keepToken = false): void {
    this.stop(keepToken);
    this.options.onEnd(reason);
  }

  private join(): void {
    this.refusedBecause = null;
    this.canSendPiece = true;
    this.connection.send({
      type: 'join',
      version: PROTOCOL_VERSION,
      name: this.options.name,
      token: this.token,
      // Without a match here, the server sends its own copy.
      ackSeq: this.match?.enemy.seq,
    });
  }

  private receive(message: ServerMessage): void {
    switch (message.type) {
      case 'joined':
        if (message.token !== this.token) this.forgetMatch();
        this.token = message.token;
        this.playerId = message.playerId;
        this.joined = message;
        saveToken(this.options.roomId, message.token);
        return;
      case 'game_room_state':
        return this.receiveState(message);
      case 'session_payload':
        this.receivePayload(message);
        return this.options.onChange();
      case 'falling_piece':
        return this.receivePiece(message);
      case 'resend':
        return this.sendPayloadsAfter(message.afterSeq);
      case 'error':
        this.refusedBecause = message.code;
        // After a deploy, a running match stays on the old server for a while. It closes
        // the connection for good after several messages it doesn't know.
        if (message.code === 'bad_message') this.canSendPiece = false;
        console.warn('The server refused a message:', message.code);
    }
  }

  private receiveState(state: GameRoomState): void {
    if (this.state && state.revision < this.state.revision) return;
    this.state = state;
    if (!this.me) return this.end(REFUSED.room_unavailable!);
    this.startsAt = performance.now() + (state.startsInMs ?? 0);
    this.reconnectBy = performance.now() + (state.reconnectWithinMs ?? 0);

    const { joined } = this;
    this.joined = null;
    if (this.match?.matchId !== state.matchId) {
      if (joined && this.match && state.matchId) {
        // The server sent no copy, because it thought this client still had the match.
        this.match = null;
        this.connection.restart();
        return;
      }
      this.match = state.matchId ? this.createMatch(state.matchId, joined) : null;
    }
    if (joined) this.sendPayloadsAfter(joined.lastSeq);
    this.online = true;
    this.reportConnection();
    this.options.onChange();
  }

  // --- The match ---

  private createMatch(matchId: string, joined: { lastSeq: number; resume?: Resume } | null): Match {
    const { myBoard, enemyBoard, enemySeq } = joined?.resume ?? {
      myBoard: EMPTY_BOARD,
      enemyBoard: EMPTY_BOARD,
      enemySeq: 0,
    };
    const match: Match = {
      matchId,
      game: new Game({
        shapeAt: (index) => shapeAt(this.state!, index),
        // No garbage waits: it lands with each piece, and the server sends any later payloads again.
        from: { board: myBoard, score: this.me?.score ?? 0, seq: joined?.lastSeq ?? 0, waitingGarbage: 0 },
      }),
      enemy: { seq: enemySeq, score: this.enemy?.score ?? 0, board: enemyBoard },
      enemyPiece: null,
      sent: [],
      toppedOut: false,
    };
    match.game.on('spawned', () => this.sendPieceSoon());
    match.game.on('moved', () => this.sendPieceSoon());
    match.game.on('settled', (result) => this.sendPayload(match, result));
    match.game.on('toppedOut', () => {
      match.toppedOut = true;
      this.sendToppedOut(match);
    });
    return match;
  }

  /** Sends only the newest position when the piece moves often. */
  private sendPieceSoon(): void {
    this.pieceTimer ??= setTimeout(() => {
      this.pieceTimer = undefined;
      const piece = this.match?.game.board.piece;
      if (!piece || !this.canSendPiece) return;
      const { matchId, game } = this.match!;
      const { rotation, x, y } = piece;
      this.connection.send({ type: 'falling_piece', matchId, seq: game.snapshot().seq, rotation, x, y });
    }, PIECE_SEND_MS);
  }

  private receivePiece({ matchId, seq, rotation, x, y }: FallingPiece): void {
    const { match } = this;
    // Without the enemy's newest board, the piece would be drawn on the wrong one.
    if (!match || matchId !== match.matchId || seq !== match.enemy.seq) return;
    const shape = shapeAt(this.state!, seq);
    const piece = shape && { shape, rotation, x, y };
    if (!piece || !fits(boardFromText(match.enemy.board), piece)) return;
    match.enemyPiece = piece;
    this.options.onChange();
  }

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
    this.connection.send(payload);
  }

  private receivePayload({ matchId, seq, enemyScore, enemyClearedLines, enemyBoard }: IncomingPayload): void {
    const { match } = this;
    // The server sends payloads again when it isn't sure they arrived.
    if (!match || matchId !== match.matchId || seq <= match.enemy.seq) return;
    match.enemy = { seq, score: enemyScore, board: enemyBoard };
    match.enemyPiece = null;
    match.game.addGarbage(garbageForLines(enemyClearedLines));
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

  /** The old seat is gone, and its match with it. This is a new one. */
  private forgetMatch(): void {
    this.state = null;
    this.match = null;
    // Closes the old game before it is drawn again, which needs the room's state.
    this.options.onChange();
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

const EMPTY_BOARD = boardToText(emptyGrid());

/** Holds the last room and its token, which every tab of the browser shares. */
const TOKEN_KEY = 'arena.token';

/** The player's token for a room, or null if they have none. The server decides if it still works. */
export function loadToken(roomId: string): string | null {
  try {
    const saved = JSON.parse(localStorage.getItem(TOKEN_KEY) ?? 'null') as { roomId: string; token: string } | null;
    return saved?.roomId === roomId ? saved.token : null;
  } catch {
    return null;
  }
}

function saveToken(roomId: string, token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, JSON.stringify({ roomId, token }));
  } catch {
    // Storage can be blocked or full. The match goes on, but can't survive a reload.
  }
}

function deleteToken(roomId: string): void {
  // Another tab may have joined another room since.
  if (loadToken(roomId) !== null) localStorage.removeItem(TOKEN_KEY);
}

/** The shape at a position in the match's sequence, or null if the room doesn't hold it. */
export function shapeAt({ nextShapes: { startIndex, queue } }: GameRoomState, index: number): Shape | null {
  return queue[index - startIndex] ?? null;
}
