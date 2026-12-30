import { runInDurableObject } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import { ServerMessageSchema, type ServerMessage } from '../../shared/src/protocol';
import type { GameRoomState } from '../../shared/src/room-state';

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

  private constructor(private readonly ws: WebSocket) {
    ws.accept();
    ws.addEventListener('message', ({ data }) => {
      if (data === 'pong') return;
      // Every message the server sends must match its schema.
      const message = ServerMessageSchema.parse(JSON.parse(data as string));
      this.received.push(message);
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
    client.send({ type: 'join', version: 1, name: 'Tester', ...extra });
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

  lock(
    matchId: string,
    seq: number,
    more: { ackSeq?: number; score?: number; lines?: number; board?: string } = {},
  ): void {
    this.send({
      type: 'session_payload',
      matchId,
      seq,
      ackSeq: more.ackSeq ?? 0,
      myScore: more.score ?? 0,
      currentClearedLines: more.lines ?? 0,
      myBoard: more.board ?? EMPTY_BOARD,
    });
  }
}

export async function until<T>(get: () => T | null, what: string): Promise<T> {
  for (let i = 0; i < 200; i++) {
    const value = get();
    if (value !== null) return value;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

export async function startMatch() {
  const roomId = await createRoom();
  const one = await TestClient.join(roomId, { name: 'One' });
  const two = await TestClient.join(roomId, { name: 'Two' });
  one.send({ type: 'ready' });
  two.send({ type: 'ready' });
  const state = await one.state('playing');
  await two.state('playing');
  return { roomId, one, two, state, matchId: state.matchId! };
}
