import { runInDurableObject } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import type { RoomRecord } from '../src/room-store';
import { COLS } from '../../shared/src/game/constants';
import {
  boardFromText,
  boardToText,
  fits,
  gridFromText,
  landingPosition,
  settlePiece,
  type Grid,
} from '../../shared/src/game/grid';
import { spawnPiece, type Piece, type Rotation } from '../../shared/src/game/shapes';
import { ServerMessageSchema, type PieceLocked, type ServerMessage } from '../../shared/src/protocol';
import { PROTOCOL_VERSION, type GameRoomState, type Shape } from '../../shared/src/room-state';

type MessageOf<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;

export const EMPTY_BOARD = '.'.repeat(200);

let addresses = 0;
/** Each request comes from someone else, so tests don't run into the rate limits. */
export const fromNewAddress = () => ({ 'CF-Connecting-IP': `test-${addresses++}` });

export async function createRoom(): Promise<string> {
  const response = await exports.default.fetch('https://game.test/api/rooms', {
    method: 'POST',
    headers: fromNewAddress(),
  });
  return ((await response.json()) as { roomId: string }).roomId;
}

export const roomStub = (roomId: string) => env.GAME_ROOM.getByName(roomId);

/** Moves the room's clock forward. Lasts until the room is evicted. */
export async function advance(roomId: string, ms: number): Promise<void> {
  await runInDurableObject(roomStub(roomId), (room) => {
    const now = room.now;
    room.now = () => now() + ms;
  });
}

export class TestClient {
  readonly received: ServerMessage[] = [];
  closeCode: number | null = null;
  /** Lets a test answer messages the way a real client would. */
  onMessage: (message: ServerMessage) => void = () => {};
  token = '';
  private read = 0;
  /** The client's own game, played by the same rules as the server's copy. */
  private game: { matchId: string | null; grid: Grid; ackSeq: number; moves: PieceLocked[]; firstSeq: number } = newGame();
  private readonly shapes = new Map<number, Shape>();

  private constructor(private readonly ws: WebSocket) {
    ws.accept();
    ws.addEventListener('message', ({ data }) => {
      if (data === 'pong') return;
      // Every message the server sends must match its schema.
      const message = ServerMessageSchema.parse(JSON.parse(data as string));
      this.received.push(message);
      this.follow(message);
      this.onMessage(message);
    });
    ws.addEventListener('close', ({ code }) => (this.closeCode = code));
  }

  static async open(roomId: string): Promise<TestClient> {
    const response = await exports.default.fetch(`https://game.test/ws/${roomId}`, {
      headers: { Upgrade: 'websocket', ...fromNewAddress() },
    });
    return new TestClient(response.webSocket!);
  }

  static async join(roomId: string, extra: { name?: string; token?: string; ackSeq?: number } = {}) {
    const client = await TestClient.open(roomId);
    client.send({ type: 'join', version: PROTOCOL_VERSION, name: 'Tester', ...extra });
    const joined = await client.next('joined');
    client.token = joined.token;
    return Object.assign(client, { joined });
  }

  send(message: unknown): void {
    this.ws.send(typeof message === 'string' ? message : JSON.stringify(message));
  }

  close(): void {
    this.ws.close(1000);
  }

  /** The next unread message of this type that passes the check. Skips others. */
  async next<T extends ServerMessage['type']>(
    type: T,
    check: (message: MessageOf<T>) => boolean = () => true,
  ): Promise<MessageOf<T>> {
    return until(() => {
      while (this.read < this.received.length) {
        const message = this.received[this.read++];
        if (message.type === type && check(message as MessageOf<T>)) return message as MessageOf<T>;
      }
      return null;
    }, `${type} message`);
  }

  state(status: GameRoomState['status'], check: (state: GameRoomState) => boolean = () => true) {
    return this.next('game_room_state', (state) => state.status === status && check(state));
  }

  closed(): Promise<number> {
    return until(() => this.closeCode, 'close');
  }

  /** Waits until the server has handled everything sent so far. Leaves messages unread. */
  async settle(): Promise<void> {
    const from = this.received.length;
    this.send({ type: 'unknown' });
    await until(() => this.received.slice(from).find(({ type }) => type === 'error') ?? null, 'settle');
  }

  /** Places a piece in this match, or sends the same one again. */
  lock(matchId: string, seq: number, choice: Choice = {}): void {
    this.send({ ...this.move(seq, choice), matchId });
  }

  /** The message for a piece. Without a choice, it goes where the board stays lowest. */
  move(seq: number, { x, rotation, ackSeq = this.game.ackSeq }: Choice = {}): PieceLocked {
    const { game } = this;
    const at = seq - game.firstSeq;
    if (at < game.moves.length) return game.moves[at];
    if (at > game.moves.length) this.move(seq - 1);
    const landed = bestLanding(game.grid, this.shapes.get(seq - 1)!, { x, rotation });
    const garbage = this.received.flatMap((message) =>
      message.type === 'session_payload' && message.matchId === game.matchId && message.seq > game.ackSeq && message.seq <= ackSeq
        ? message.garbage
        : [],
    );
    game.grid = settlePiece(game.grid, landed, garbage).grid;
    game.ackSeq = ackSeq;
    const move: PieceLocked = {
      type: 'piece_locked',
      matchId: game.matchId!,
      seq,
      ackSeq,
      rotation: landed.rotation,
      x: landed.x,
      y: landed.y,
    };
    game.moves.push(move);
    return move;
  }

  /** The client's board after its last piece. */
  get board(): string {
    return boardToText(this.game.grid);
  }

  /** Starts over from another board. */
  useBoard(board: string): void {
    this.game.grid = boardFromText(board);
  }

  private follow(message: ServerMessage): void {
    if (message.type === 'joined' && message.resume) {
      const { myBoard, enemySeq } = message.resume;
      this.game = { ...newGame(myBoard), ackSeq: enemySeq, firstSeq: message.lastSeq + 1 };
    }
    if (message.type !== 'game_room_state' || !message.matchId) return;
    const { matchId, nextShapes } = message;
    if (this.game.matchId && this.game.matchId !== matchId) this.game = newGame();
    this.game.matchId = matchId;
    nextShapes.queue.forEach((shape, i) => this.shapes.set(nextShapes.startIndex + i, shape));
  }
}

export interface Choice {
  x?: number;
  rotation?: Rotation;
  ackSeq?: number;
}

const newGame = (board = EMPTY_BOARD) => ({
  matchId: null as string | null,
  grid: boardFromText(board),
  ackSeq: 0,
  moves: [] as PieceLocked[],
  firstSeq: 1,
});

/** Drops the piece straight down in every allowed place, and picks the one that leaves the lowest, flattest board. */
function bestLanding(grid: Grid, shape: Shape, { x, rotation }: Choice): Piece {
  let best: Piece | null = null;
  let lowest = Infinity;
  for (const turned of rotation === undefined ? ([0, 1, 2, 3] as const) : [rotation]) {
    for (let column = x ?? -2; column <= (x ?? COLS); column++) {
      const start: Piece = { ...spawnPiece(shape), rotation: turned, x: column };
      if (!fits(grid, start)) continue;
      const landed = landingPosition(grid, start);
      const { grid: after } = settlePiece(grid, landed, []);
      const cost = after.reduce((sum, row, y) => sum + row.filter((cell, i) => cell || after.slice(0, y).some((above) => above[i])).length * (20 - y), 0);
      if (cost < lowest) [best, lowest] = [landed, cost];
    }
  }
  if (!best) throw new Error(`No room for ${shape}`);
  return best;
}

export async function until<T>(get: () => T | null, what: string): Promise<T> {
  for (let i = 0; i < 200; i++) {
    const value = get();
    if (value !== null) return value;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

/** The bottom rows of each player's board, and the first shapes, if a test needs certain ones. */
export interface Setup {
  one?: readonly string[];
  two?: readonly string[];
  shapes?: string;
}

export async function startMatch({ one: rowsOne = [], two: rowsTwo = [], shapes = '' }: Setup = {}) {
  const roomId = await createRoom();
  const one = await TestClient.join(roomId, { name: 'One' });
  const two = await TestClient.join(roomId, { name: 'Two' });
  one.send({ type: 'ready' });
  two.send({ type: 'ready' });
  let state = await one.state('playing');
  await two.state('playing');
  if (rowsOne.length + rowsTwo.length + shapes.length > 0) {
    const boards = [rowsOne, rowsTwo].map((rows) => boardToText(gridFromText(rows)));
    await runInDurableObject(roomStub(roomId), (room) => {
      const { record, commit } = room as unknown as { record: RoomRecord; commit(): void };
      [record.match!.latest.player1.board, record.match!.latest.player2.board] = boards;
      record.state.nextShapes.queue.splice(0, shapes.length, ...([...shapes] as Shape[]));
      commit.call(room);
    });
    state = await one.state('playing');
    await two.state('playing');
    one.useBoard(boards[0]);
    two.useBoard(boards[1]);
  }
  return { roomId, one, two, state, matchId: state.matchId! };
}
