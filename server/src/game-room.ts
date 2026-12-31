import { DurableObject } from 'cloudflare:workers';
import * as limits from './limits';
import { RoomStore, type PrivateMatch, type RoomRecord } from './room-store';
import { missedPayloads, playPiece, waitingGarbage, type IllegalMove } from './session-router';
import { topUpShapes } from './shape-queue';
import {
  ClientMessageSchema,
  CLOSE,
  MAX_MESSAGE_LENGTH,
  PING,
  PONG,
  type ClientMessage,
  type ErrorCode,
  type FallingPiece,
  type Join,
  type PieceLocked,
  type ServerMessage,
} from '../../shared/src/protocol';
import {
  otherPlayer,
  PLAYER_IDS,
  PROTOCOL_VERSION,
  type GameRoomState,
  type PerPlayer,
  type PlayerId,
  type Reason,
  type Status,
} from '../../shared/src/room-state';
import { assertTransition } from './transitions';

/** Added when a match is restored, so revisions sent since the last save are never reused. */
const RESTORE_REVISION_JUMP = 1000;

/** Kept on the connection itself, so it survives hibernation. */
interface Attachment {
  playerId: PlayerId;
  joinedAt: number;
}

/** What a connection has been sending. Starts again after hibernation, which does no harm. */
interface Traffic {
  allowance: number;
  at: number;
  bad: number;
  /** The last resend request. */
  asked?: { afterSeq: number; at: number };
}

interface JoinCredentials {
  /** Sent to a new player, and never saved. */
  token: string;
  tokenHash: string;
  /** Hash of the token the player sent, if they are coming back. */
  givenHash: string | null;
}

const EMPTY_BOARD = '.'.repeat(200);

const both = <T>(make: () => T): PerPlayer<T> => ({ player1: make(), player2: make() });

/** One room: its connections and the only trusted copy of its state. */
export class GameRoom extends DurableObject<Env> {
  /** Replaced in tests. */
  now = (): number => Date.now();

  private readonly store: RoomStore;
  private record: RoomRecord | null = null;
  private savedAt = 0;
  private hasUnsaved = false;
  private alarmAt: number | null = null;
  private wokeAt = 0;
  private readonly traffic = new WeakMap<WebSocket, Traffic>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new RoomStore(ctx.storage.sql);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
    ctx.blockConcurrencyWhile(async () => {
      this.alarmAt = await ctx.storage.getAlarm();
      this.guard(() => this.restore());
    });
  }

  /** Returns false if the room ID is already in use. */
  create(roomId: string): boolean {
    if (this.record) return false;
    this.record = newRecord(roomId, this.now());
    this.commit();
    return true;
  }

  /** Why a new player can't join, or null if they can. */
  refusal(): ErrorCode | null {
    if (!this.record) return 'room_not_found';
    const { state } = this.record;
    if (state.reason === 'restore_failed') return 'room_unavailable';
    const isFull = PLAYER_IDS.every((id) => state.players[id] !== null);
    return isFull || this.inMatch() ? 'room_full' : null;
  }

  override fetch(_request: Request): Response {
    const { 0: client, 1: server } = new WebSocketPair();
    this.closeIdleConnections();
    // The tag says when it was opened. Unlike a field, it survives hibernation.
    this.ctx.acceptWebSocket(server, [String(this.now())]);
    // Browsers can't read a refused upgrade, so problems are reported over the socket.
    if (!this.record) this.reject(server, 'room_not_found', CLOSE.roomNotFound);
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    if (!this.withinRate(ws)) {
      ws.close(CLOSE.policy, 'too many messages');
      return;
    }
    const message = parseMessage(data);
    if (!message) {
      this.badMessage(ws);
      return;
    }
    if (message.type === 'join') {
      const credentials = await prepareJoin(message);
      this.guard(() => this.join(ws, message, credentials));
    } else {
      this.guard(() => this.handle(ws, message));
    }
  }

  override webSocketClose(ws: WebSocket): void {
    this.guard(() => this.connectionLost(ws));
  }

  override webSocketError(ws: WebSocket): void {
    this.guard(() => this.connectionLost(ws));
  }

  override alarm(): void {
    this.alarmAt = null;
    this.guard(() => {
      if (!this.record) return;
      if (this.applyDeadlines()) {
        this.commit();
        return;
      }
      if (this.hasUnsaved) this.save();
      this.scheduleAlarm();
    });
  }

  private handle(ws: WebSocket, message: Exclude<ClientMessage, Join>): void {
    const playerId = attachmentOf(ws)?.playerId;
    if (!playerId || !this.record?.state.players[playerId]) {
      this.send(ws, { type: 'error', code: 'not_joined' });
      return;
    }
    switch (message.type) {
      case 'ready':
        return this.ready(playerId);
      case 'connection':
        return this.setConnection(playerId, message.status);
      case 'piece_locked':
        return this.pieceLocked(ws, playerId, message);
      case 'falling_piece':
        return this.fallingPiece(playerId, message);
      case 'leave':
        return this.leave(ws, playerId);
    }
  }

  // --- Joining and leaving ---

  private join(
    ws: WebSocket,
    message: Join,
    { token, tokenHash, givenHash }: JoinCredentials,
  ): void {
    // It can close while the token is being hashed. A seat given to it now would never be freed.
    if (ws.readyState !== WebSocket.OPEN) return;
    const { record } = this;
    if (!record) return this.reject(ws, 'room_not_found', CLOSE.roomNotFound);
    if (message.version !== PROTOCOL_VERSION) return this.reject(ws, 'version_unsupported', CLOSE.policy);
    if (attachmentOf(ws)) return this.badMessage(ws);

    const returning = PLAYER_IDS.find((id) => givenHash !== null && record.tokenHashes[id] === givenHash);
    if (returning) return this.rejoin(ws, returning, message);

    const refusal = this.refusal();
    if (refusal) return this.reject(ws, refusal, CLOSE.roomFull);
    // After a match, whoever stayed goes back to the lobby with the new player.
    this.backToWaiting();
    const { state } = record;
    const free = PLAYER_IDS.find((id) => state.players[id] === null)!;

    state.players[free] = { name: message.name, score: 0, ready: false, connection: 'connected' };
    record.tokenHashes[free] = tokenHash;
    if (PLAYER_IDS.every((id) => state.players[id])) this.setStatus('ready');
    this.attach(ws, free);
    this.send(ws, { type: 'joined', playerId: free, token, lastSeq: 0 });
    this.commit();
  }

  private rejoin(ws: WebSocket, playerId: PlayerId, { name, token, ackSeq }: Join): void {
    const record = this.record!;
    this.closeSockets(playerId, CLOSE.replaced, 'replaced');
    const player = record.state.players[playerId]!;
    player.name = name;
    if (this.inMatch()) {
      // Even a quick reconnect may have cost the client its game, so play
      // waits until the client says it is ready to go on.
      this.markMissing(playerId, this.now());
    } else {
      player.connection = 'connected';
      record.missingSince[playerId] = null;
      // The other player may have got ready in the meantime. Comes before the
      // answer below, which must not have the board of the match before.
      this.startIfReady();
    }
    this.attach(ws, playerId);
    const mine = record.match?.latest[playerId];
    const enemy = record.match?.latest[otherPlayer(playerId)];
    // Without `ackSeq`, the client has no game any more and continues from the server's copy.
    const resume =
      mine && enemy && ackSeq === undefined
        ? { myBoard: mine.board, enemyBoard: enemy.board, enemySeq: mine.ackSeq }
        : undefined;
    this.send(ws, { type: 'joined', playerId, token: token!, lastSeq: mine?.seq ?? 0, resume });
    this.commit();
    if (this.inMatch()) {
      for (const payload of missedPayloads(record.match!, playerId, ackSeq ?? mine!.ackSeq)) this.send(ws, payload);
    }
  }

  private leave(ws: WebSocket, playerId: PlayerId): void {
    const record = this.record!;
    ws.serializeAttachment(null);
    ws.close(CLOSE.normal, 'left');
    record.tokenHashes[playerId] = null;
    if (this.inMatch()) {
      // The seat is held a little longer, so the winner still sees who they beat.
      this.markMissing(playerId, this.now());
      this.finish(otherPlayer(playerId), 'left');
    } else {
      this.releaseSeat(playerId);
    }
    if (PLAYER_IDS.every((id) => record.tokenHashes[id] === null)) this.close('abandoned');
    else this.commit();
  }

  private releaseSeat(playerId: PlayerId): void {
    const { state, tokenHashes, missingSince } = this.record!;
    state.players[playerId] = null;
    tokenHashes[playerId] = null;
    missingSince[playerId] = null;
    // Someone waiting to play again now needs a new opponent.
    if (state.status === 'ready' || state.players[otherPlayer(playerId)]?.ready) this.backToWaiting();
  }

  private backToWaiting(): void {
    const record = this.record!;
    const { state } = record;
    if (state.status === 'waiting') return;
    this.setStatus('waiting');
    record.match = null;
    state.matchId = null;
    state.nextShapes = { startIndex: 0, queue: [] };
    for (const id of PLAYER_IDS) {
      const player = state.players[id];
      if (player) Object.assign(player, { score: 0, ready: false });
    }
  }

  // --- Connectivity ---

  private connectionLost(ws: WebSocket): void {
    const attachment = attachmentOf(ws);
    // No attachment means it never joined, left, or was replaced.
    if (!attachment) return;
    ws.serializeAttachment(null);
    if (!this.record?.state.players[attachment.playerId]) return;
    this.markMissing(attachment.playerId, this.now());
    this.commit();
  }

  /** A player writing their own connectivity. */
  private setConnection(playerId: PlayerId, connection: 'connected' | 'disconnected'): void {
    const record = this.record!;
    const player = record.state.players[playerId]!;
    if (player.connection === connection) return;

    if (!this.inMatch()) {
      // They still hold a socket, so their seat is safe while they look away.
      player.connection = connection;
      this.startIfReady();
    } else if (connection === 'disconnected') {
      this.markMissing(playerId, this.now());
    } else if (this.now() >= reconnectDeadline(record)) {
      // Too late: the time ran out just before the alarm did its work.
      this.applyDeadlines();
    } else {
      record.match!.pauseUsedMs[playerId] += this.now() - record.missingSince[playerId]!;
      record.missingSince[playerId] = null;
      player.connection = 'connected';
      if (PLAYER_IDS.every((id) => record.missingSince[id] === null)) this.startCountdown();
    }
    this.commit();
  }

  /** Pauses the match if there is one. */
  private markMissing(playerId: PlayerId, since: number): void {
    const { state, missingSince } = this.record!;
    state.players[playerId]!.connection = 'disconnected';
    missingSince[playerId] ??= since;
    if (state.status !== 'playing') return;
    this.record!.match!.playedMs = this.playedMs();
    this.setStatus('connection_error');
  }

  /** The last sign of life from a player: a ping, a message, or joining. */
  private lastSeen(playerId: PlayerId): number {
    const times = this.socketsOf(playerId).map((ws) =>
      Math.max(
        attachmentOf(ws)!.joinedAt,
        this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0,
        this.traffic.get(ws)?.at ?? 0,
      ),
    );
    return Math.max(this.wokeAt, ...times);
  }

  // --- Playing ---

  private ready(playerId: PlayerId): void {
    const { state } = this.record!;
    if (!['ready', 'finished', 'failed'].includes(state.status)) return;
    state.players[playerId]!.ready = true;
    if (state.players[otherPlayer(playerId)] === null) this.backToWaiting();
    else this.startIfReady();
    this.commit();
  }

  private startIfReady(): void {
    const record = this.record!;
    const { state } = record;
    if (!['ready', 'finished', 'failed'].includes(state.status)) return;
    if (!PLAYER_IDS.every((id) => state.players[id]?.ready && state.players[id].connection === 'connected')) return;

    if (state.status !== 'ready') this.setStatus('ready');
    const [seed] = crypto.getRandomValues(new Int32Array(1));
    record.match = {
      startsAt: 0,
      playedMs: 0,
      shapeRandom: { state: seed },
      latest: both(() => ({ seq: 0, ackSeq: 0, board: EMPTY_BOARD, lockedAt: 0 })),
      undelivered: both(() => []),
      pauseUsedMs: both(() => 0),
    };
    state.matchId = crypto.randomUUID();
    state.nextShapes = { startIndex: 0, queue: [] };
    for (const id of PLAYER_IDS) state.players[id]!.score = 0;
    this.topUpShapes(record.match);
    this.startCountdown();
  }

  private startCountdown(): void {
    this.record!.match!.startsAt = this.now() + limits.COUNTDOWN_MS;
    this.setStatus('playing');
  }

  private pieceLocked(ws: WebSocket, playerId: PlayerId, message: PieceLocked): void {
    const { state, match } = this.record!;
    if (!this.isCurrentMatch(message.matchId)) return;
    const player = state.players[playerId]!;
    const { startIndex, queue } = state.nextShapes;
    const played = playPiece(
      match!,
      playerId,
      message,
      { score: player.score, shapeAt: (index) => queue[index - startIndex] },
      this.playedMs(),
    );
    if (played.result === 'gap') this.askForResend(ws, playerId);
    if (played.result === 'illegal') this.stopForReview(playerId, message, played.check);
    if (played.result !== 'accepted') return;

    const { payload, lost } = played;
    player.score = payload.enemyScore;
    this.hasUnsaved = true;
    // Saved before anyone sees it, so a restart can't pick other gaps.
    if (payload.garbage.length > 0) this.save();
    for (const enemy of this.socketsOf(otherPlayer(playerId))) this.send(enemy, payload);

    if (lost) this.finish(otherPlayer(playerId), 'topped_out');
    if (lost || this.topUpShapes(match!)) {
      this.commit();
    } else {
      if (this.now() >= this.savedAt + limits.SAVE_EVERY_MS) this.save();
      this.scheduleAlarm();
    }
  }

  /**
   * Stops the match without a winner. It can be cheating or a bug in the game, so a
   * person has to decide. Search the logs for `illegal_move`; see docs/deploy.md.
   */
  private stopForReview(playerId: PlayerId, { seq, ackSeq, rotation, x, y }: PieceLocked, check: IllegalMove): void {
    const { state, match } = this.record!;
    const { startIndex, queue } = state.nextShapes;
    console.error({
      event: 'illegal_move',
      check,
      roomId: state.roomId,
      matchId: state.matchId,
      playerId,
      seq,
      shape: queue[seq - 1 - startIndex],
      rotation,
      x,
      y,
      ackSeq,
      playedMs: this.playedMs(),
      garbage: waitingGarbage(match!, playerId, ackSeq),
      undelivered: match!.undelivered[playerId].map(({ sentAt, payload }) => ({
        seq: payload.seq,
        garbage: payload.garbage,
        sentAt,
      })),
      boardBefore: match!.latest[playerId].board.match(/.{10}/g),
    });
    this.fail('illegal_move');
    this.commit();
  }

  /** Only for show, so it changes nothing in the room and is never saved. */
  private fallingPiece(playerId: PlayerId, message: FallingPiece): void {
    const { state } = this.record!;
    if (state.status !== 'playing' || state.matchId !== message.matchId) return;
    for (const enemy of this.socketsOf(otherPlayer(playerId))) this.send(enemy, message);
  }

  /** Time in play since the match started, without pauses and countdowns. */
  private playedMs(): number {
    const { state, match } = this.record!;
    return match!.playedMs + (state.status === 'playing' ? Math.max(0, this.now() - match!.startsAt) : 0);
  }

  private isCurrentMatch(matchId: string): boolean {
    return this.inMatch() && this.record!.state.matchId === matchId;
  }

  /**
   * Asks once for each gap. Pieces already on their way also arrive out of order,
   * and answering a request for each of them would put the client over its message limit.
   */
  private askForResend(ws: WebSocket, playerId: PlayerId): void {
    const afterSeq = this.record!.match!.latest[playerId].seq;
    const traffic = this.trafficOf(ws);
    const now = this.now();
    if (traffic.asked?.afterSeq === afterSeq && now < traffic.asked.at + limits.RESEND_RETRY_MS) return;
    traffic.asked = { afterSeq, at: now };
    this.send(ws, { type: 'resend', afterSeq });
  }

  private topUpShapes({ latest, shapeRandom }: PrivateMatch): boolean {
    const { player1, player2 } = latest;
    return topUpShapes(this.record!.state.nextShapes, shapeRandom, {
      leading: Math.max(player1.seq, player2.seq),
      trailing: Math.min(player1.seq, player2.seq),
    });
  }

  private finish(winner: PlayerId, reason: Reason): void {
    this.endMatch();
    this.setStatus('finished', { winner, reason });
  }

  private endMatch(): void {
    const { state, missingSince } = this.record!;
    for (const id of PLAYER_IDS) {
      const player = state.players[id];
      if (player) player.ready = false;
      // From here on only a lost connection counts, and the seat is held from now.
      if (missingSince[id] !== null) missingSince[id] = this.socketsOf(id).length > 0 ? null : this.now();
    }
  }

  // --- Deadlines ---

  /** Applies every deadline that has passed. Safe to repeat. Returns true if there is something to commit. */
  private applyDeadlines(): boolean {
    const record = this.record!;
    const { state, missingSince, match } = record;
    const now = this.now();

    if (this.inMatch()) {
      if (state.status === 'connection_error' && now >= reconnectDeadline(record)) {
        const missing = missingPlayers(record);
        if (missing.length === PLAYER_IDS.length) this.fail('both_disconnected');
        else this.finish(otherPlayer(missing[0]), 'disconnected');
        return true;
      }
      const silent = PLAYER_IDS.filter(
        (id) => missingSince[id] === null && now >= this.lastSeen(id) + limits.PING_TIMEOUT_MS,
      );
      for (const id of silent) {
        this.markMissing(id, this.lastSeen(id));
        this.closeSockets(id, CLOSE.silent, 'no pings received');
      }
      if (silent.length > 0) return true;
      const [slowest] = [...PLAYER_IDS].sort((a, b) => match!.latest[a].lockedAt - match!.latest[b].lockedAt);
      if (state.status !== 'playing' || this.playedMs() < match!.latest[slowest].lockedAt + limits.PIECE_LIMIT_MS) return false;
      this.finish(otherPlayer(slowest), 'too_slow');
      return true;
    }

    if (now >= expiresAt(record)) {
      this.close('expired');
      return false;
    }
    const released = missingPlayers(record).filter((id) => now >= missingSince[id]! + limits.SEAT_HELD_MS);
    for (const id of released) this.releaseSeat(id);
    return released.length > 0;
  }

  private nextDeadline(): number {
    const record = this.record!;
    const { state, missingSince, match } = record;
    if (!this.inMatch()) {
      return Math.min(
        expiresAt(record),
        ...missingPlayers(record).map((id) => missingSince[id]! + limits.SEAT_HELD_MS),
      );
    }
    const pings = PLAYER_IDS.filter((id) => missingSince[id] === null).map(
      (id) => this.lastSeen(id) + limits.PING_TIMEOUT_MS,
    );
    const slowest = Math.min(...PLAYER_IDS.map((id) => match!.latest[id].lockedAt));
    return Math.min(
      ...pings,
      state.status === 'playing' ? match!.startsAt - match!.playedMs + slowest + limits.PIECE_LIMIT_MS : Infinity,
      state.status === 'connection_error' ? reconnectDeadline(record) : Infinity,
      this.hasUnsaved ? this.savedAt + limits.SAVE_EVERY_MS : Infinity,
    );
  }

  /**
   * A room has only one alarm. An alarm that comes too early does no harm, so it
   * is only moved earlier: moving it with every message would cost a write each time.
   */
  private scheduleAlarm(): void {
    if (!this.record) return;
    const at = this.nextDeadline();
    if (this.alarmAt !== null && this.alarmAt <= at) return;
    this.alarmAt = at;
    void this.ctx.storage.setAlarm(at);
  }

  // --- State changes ---

  /** The only place the status changes. */
  private setStatus(status: Status, result: { winner?: PlayerId; reason?: Reason } = {}): void {
    const record = this.record!;
    assertTransition(record.state.status, status);
    record.state.status = status;
    record.state.winner = result.winner ?? null;
    record.state.reason = result.reason ?? null;
    record.statusSince = this.now();
  }

  private inMatch(): boolean {
    const status = this.record?.state.status;
    return status === 'playing' || status === 'connection_error';
  }

  /** Finishes a change to the shared state: new revision, saved, and sent to both players. */
  private commit(): void {
    if (!this.record) return;
    this.record.state.revision++;
    this.save();
    this.broadcast();
    this.scheduleAlarm();
  }

  private save(): void {
    this.store.save(this.record!);
    this.savedAt = this.now();
    this.hasUnsaved = false;
  }

  private broadcast(): void {
    const state = toGameRoomState(this.record!, this.now());
    for (const ws of this.ctx.getWebSockets()) {
      if (attachmentOf(ws)) this.send(ws, state);
    }
  }

  private close(reason: Reason): void {
    this.setStatus('closed', { reason });
    this.record!.state.revision++;
    this.broadcast();
    for (const ws of this.ctx.getWebSockets()) {
      ws.serializeAttachment(null);
      ws.close(CLOSE.normal, reason);
    }
    this.record = null;
    this.hasUnsaved = false;
    this.alarmAt = null;
    this.store.clear();
    void this.ctx.storage.deleteAlarm();
  }

  private fail(reason: Reason): void {
    this.endMatch();
    this.setStatus('failed', { reason });
  }

  /** Runs a handler. An unexpected error ends the match as failed rather than leaving it stuck. */
  private guard(handler: () => void): void {
    try {
      handler();
    } catch (error) {
      console.error('Room error', this.record?.state.roomId, error);
      if (!this.record) return;
      try {
        if (!['finished', 'failed', 'closed'].includes(this.record.state.status)) this.fail('internal_error');
        this.commit();
      } catch (second) {
        // Most likely saving itself is broken. Tell the players, then let them go.
        console.error('Could not save the failed room', second);
        this.broadcast();
        for (const ws of this.ctx.getWebSockets()) ws.close(CLOSE.serverError, 'server error');
      }
    }
  }

  /** Loads the room after hibernation or a restart. */
  private restore(): void {
    const now = this.now();
    this.wokeAt = now;
    this.savedAt = now;
    try {
      this.record = this.store.load();
    } catch (error) {
      console.error('The saved room is unusable', error);
      this.record = newRecord(this.ctx.id.name ?? '', now);
      // The real revision is lost. The time is certain to be higher.
      this.record.state.revision = now;
      this.setStatus('failed', { reason: 'restore_failed' });
      this.commit();
      return;
    }
    if (!this.record) return;

    const { state, missingSince } = this.record;
    const lost = PLAYER_IDS.filter(
      (id) => state.players[id] && missingSince[id] === null && this.socketsOf(id).length === 0,
    );
    if (this.inMatch()) {
      // Nobody could play while the server was gone, for an unknown time.
      const { latest, undelivered } = this.record.match!;
      for (const id of PLAYER_IDS) {
        latest[id].lockedAt = this.playedMs();
        for (const item of undelivered[id]) item.sentAt = this.playedMs();
      }
    }
    for (const id of lost) this.markMissing(id, now);
    if (this.inMatch()) {
      state.revision += RESTORE_REVISION_JUMP;
      // The save can be a few seconds old, so newer pieces may be missing.
      for (const id of PLAYER_IDS) for (const ws of this.socketsOf(id)) this.askForResend(ws, id);
    }
    if (this.inMatch() || lost.length > 0) this.commit();
  }

  // --- Connections ---

  /**
   * Makes space for one more connection by closing the oldest ones that never
   * joined. Players are never closed, so idle connections can't keep them out.
   */
  private closeIdleConnections(): void {
    const open = this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN);
    const excess = open.length + 1 - limits.MAX_CONNECTIONS;
    if (excess <= 0) return;
    const openedAt = (ws: WebSocket) => Number(this.ctx.getTags(ws)[0]);
    const idle = open.filter((ws) => !attachmentOf(ws)).sort((a, b) => openedAt(a) - openedAt(b));
    for (const ws of idle.slice(0, excess)) ws.close(CLOSE.silent, 'never joined');
  }

  private attach(ws: WebSocket, playerId: PlayerId): void {
    const attachment: Attachment = { playerId, joinedAt: this.now() };
    ws.serializeAttachment(attachment);
  }

  private socketsOf(playerId: PlayerId): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => attachmentOf(ws)?.playerId === playerId);
  }

  private closeSockets(playerId: PlayerId, code: number, reason: string): void {
    for (const ws of this.socketsOf(playerId)) {
      ws.serializeAttachment(null);
      ws.close(code, reason);
    }
  }

  private send(ws: WebSocket, message: ServerMessage): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // The connection is closing. Its close event deals with the player.
    }
  }

  private reject(ws: WebSocket, code: ErrorCode, closeCode: number): void {
    this.send(ws, { type: 'error', code });
    ws.close(closeCode, code);
  }

  private badMessage(ws: WebSocket): void {
    this.send(ws, { type: 'error', code: 'bad_message' });
    if (++this.trafficOf(ws).bad >= limits.MAX_BAD_MESSAGES) ws.close(CLOSE.policy, 'too many bad messages');
  }

  private withinRate(ws: WebSocket): boolean {
    const traffic = this.trafficOf(ws);
    const now = this.now();
    const refill = ((now - traffic.at) / 1000) * limits.MESSAGES_PER_SECOND;
    traffic.allowance = Math.min(limits.MESSAGE_BURST, traffic.allowance + refill) - 1;
    traffic.at = now;
    return traffic.allowance >= 0;
  }

  private trafficOf(ws: WebSocket): Traffic {
    let traffic = this.traffic.get(ws);
    if (!traffic) {
      traffic = { allowance: limits.MESSAGE_BURST, at: this.now(), bad: 0 };
      this.traffic.set(ws, traffic);
    }
    return traffic;
  }
}

function newRecord(roomId: string, now: number): RoomRecord {
  return {
    state: {
      type: 'game_room_state',
      version: PROTOCOL_VERSION,
      revision: 0,
      roomId,
      matchId: null,
      status: 'waiting',
      players: { player1: null, player2: null },
      nextShapes: { startIndex: 0, queue: [] },
      winner: null,
      reason: null,
    },
    statusSince: now,
    tokenHashes: both(() => null),
    missingSince: both(() => null),
    match: null,
  };
}

/** Clients get time left rather than times, so their clocks don't matter. */
function toGameRoomState(record: RoomRecord, now: number): GameRoomState {
  const { state, match } = record;
  return {
    ...state,
    startsInMs: state.status === 'playing' ? Math.max(0, match!.startsAt - now) : null,
    reconnectWithinMs: state.status === 'connection_error' ? Math.max(0, reconnectDeadline(record) - now) : null,
  };
}

function missingPlayers(record: RoomRecord): PlayerId[] {
  return PLAYER_IDS.filter((id) => record.missingSince[id] !== null);
}

/** When the first missing player runs out of time. */
function reconnectDeadline(record: RoomRecord): number {
  const { missingSince, match } = record;
  return Math.min(
    ...missingPlayers(record).map((id) => missingSince[id]! + limits.PAUSE_ALLOWANCE_MS - match!.pauseUsedMs[id]),
  );
}

function expiresAt({ state, statusSince }: RoomRecord): number {
  return statusSince + (state.status === 'waiting' ? limits.WAITING_EXPIRES_MS : limits.IDLE_EXPIRES_MS);
}

function attachmentOf(ws: WebSocket): Attachment | null {
  return ws.deserializeAttachment() as Attachment | null;
}

function parseMessage(data: string | ArrayBuffer): ClientMessage | null {
  if (typeof data !== 'string' || data.length > MAX_MESSAGE_LENGTH) return null;
  try {
    return ClientMessageSchema.safeParse(JSON.parse(data)).data ?? null;
  } catch {
    return null;
  }
}

/**
 * Makes the token for a new seat, and hashes the one a returning player sent.
 *
 * Why hash: a token works like a password for a seat. Only its hash is saved, so
 * nobody who reads the saved room can use it to take a player's seat. To check a
 * returning player, the room compares hashes.
 *
 * Why here, before `join`: hashing is async, and other messages can arrive while it
 * runs. With it already done, `join` never has to wait, so nothing can change the
 * room halfway through, such as two players taking the same seat.
 */
async function prepareJoin(message: Join): Promise<JoinCredentials> {
  const token = randomHex(32);
  const [tokenHash, givenHash] = await Promise.all([
    hash(token),
    message.token === undefined ? null : hash(message.token),
  ]);
  return { token, tokenHash, givenHash };
}

function randomHex(bytes: number): string {
  return crypto.getRandomValues(new Uint8Array(bytes)).toHex();
}

async function hash(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return new Uint8Array(digest).toHex();
}
