/** The WebSocket to a room. It notices when the connection is lost and opens a new one. */
import {
  CLOSE,
  PING,
  PING_INTERVAL_MS,
  PONG,
  ServerMessageSchema,
  type ClientMessage,
  type ServerMessage,
} from '../../../shared/src/protocol';

/** Silence after a ping that means the connection is lost. */
export const PONG_TIMEOUT_MS = 5000;
const CONNECT_TIMEOUT_MS = 10_000;
const FIRST_RETRY_MS = 500;
const LONGEST_RETRY_MS = 5000;

/** Trying again after these would only be refused again. */
const FINAL_CODES: readonly number[] = [
  CLOSE.normal,
  CLOSE.policy,
  CLOSE.replaced,
  CLOSE.roomFull,
  CLOSE.roomNotFound,
];

export interface ConnectionHandlers {
  /** A new connection is open. Happens again after each reconnect. */
  onOpen(): void;
  onMessage(message: ServerMessage): void;
  /** The connection is lost, and another attempt is on its way. */
  onLost(): void;
  /** The server closed the connection for good. */
  onEnded(code: number): void;
}

export class Connection {
  private socket: WebSocket | null = null;
  private ended = false;
  private failures = 0;
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private silenceTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly roomId: string,
    private readonly handlers: ConnectionHandlers,
  ) {
    this.open();
  }

  /** Does nothing while disconnected. Whoever sends has to catch up after a reconnect. */
  send(message: ClientMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  /** Closes for good, without calling any handler. */
  close(): void {
    this.ended = true;
    clearTimeout(this.retryTimer);
    this.dropSocket();
  }

  /** Skips the wait before the next attempt, for example when the player comes back to the tab. */
  retryNow(): void {
    if (!this.ended && !this.socket) this.open();
  }

  /** Swaps the connection for a new one. */
  restart(): void {
    this.dropSocket();
    this.handlers.onLost();
    this.retryNow();
  }

  private open(): void {
    clearTimeout(this.retryTimer);
    const url = new URL(`/ws/${this.roomId}`, location.href);
    url.protocol = url.protocol.replace('http', 'ws');
    const socket = new WebSocket(url);
    this.socket = socket;
    this.expectAnswer(CONNECT_TIMEOUT_MS);

    // A socket that was given up on can still send events much later. They are ignored.
    const listen = <K extends keyof WebSocketEventMap>(type: K, listener: (event: WebSocketEventMap[K]) => void) =>
      socket.addEventListener(type, (event) => {
        if (this.socket === socket) listener(event);
      });
    listen('open', () => {
      this.answered();
      this.ping();
      this.pingTimer = setInterval(() => this.ping(), PING_INTERVAL_MS);
      this.handlers.onOpen();
    });
    listen('message', ({ data }) => this.receive(data as string));
    listen('close', ({ code }) => {
      if (FINAL_CODES.includes(code)) {
        this.close();
        this.handlers.onEnded(code);
      } else {
        this.lost();
      }
    });
  }

  private receive(data: string): void {
    this.answered();
    if (data === PONG) return;
    const message = ServerMessageSchema.safeParse(JSON.parse(data)).data;
    if (!message) {
      console.warn('Unknown message from the server', data);
      return;
    }
    if (message.type === 'joined') this.failures = 0;
    this.handlers.onMessage(message);
  }

  private ping(): void {
    this.socket?.send(PING);
    if (this.silenceTimer === undefined) this.expectAnswer(PONG_TIMEOUT_MS);
  }

  private expectAnswer(withinMs: number): void {
    this.silenceTimer = setTimeout(() => this.lost(), withinMs);
  }

  private answered(): void {
    clearTimeout(this.silenceTimer);
    this.silenceTimer = undefined;
  }

  private lost(): void {
    this.dropSocket();
    const longest = Math.min(FIRST_RETRY_MS * 2 ** this.failures++, LONGEST_RETRY_MS);
    // Slightly random, so everyone doesn't come back at the same moment.
    this.retryTimer = setTimeout(() => this.open(), longest * (0.5 + Math.random() / 2));
    this.handlers.onLost();
  }

  /** Doesn't wait for the socket to finish closing, which can take a long time on a dead network. */
  private dropSocket(): void {
    clearInterval(this.pingTimer);
    this.answered();
    const { socket } = this;
    this.socket = null;
    socket?.close();
  }
}
