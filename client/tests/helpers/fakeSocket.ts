import type { ClientMessage, ServerMessage } from '../../../shared/src/protocol';

/** Stands in for the browser's WebSocket. The test plays the server. */
export class FakeSocket extends EventTarget {
  static readonly OPEN = 1;
  static all: FakeSocket[] = [];
  static get last(): FakeSocket {
    return FakeSocket.all.at(-1)!;
  }

  readyState = 0;
  /** Whether the server answers pings. */
  answersPings = true;
  readonly sent: ClientMessage[] = [];
  readonly url: string;

  constructor(url: string | URL) {
    super();
    this.url = String(url);
    FakeSocket.all.push(this);
  }

  send(data: string): void {
    if (data !== 'ping') this.sent.push(JSON.parse(data));
    else if (this.answersPings) this.emit('pong');
  }

  /** Like a dead network: closing starts, but the close event doesn't come. */
  close(): void {
    this.readyState = 2;
  }

  open(): void {
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
  }

  receive(message: ServerMessage): void {
    this.emit(JSON.stringify(message));
  }

  /** The server closes the connection, or it breaks. */
  drop(code = 1006): void {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event('close'), { code }));
  }

  /** Messages of one type sent so far. */
  sentOf<T extends ClientMessage['type']>(type: T): Extract<ClientMessage, { type: T }>[] {
    return this.sent.filter((message) => message.type === type) as Extract<ClientMessage, { type: T }>[];
  }

  private emit(data: string): void {
    this.dispatchEvent(Object.assign(new Event('message'), { data }));
  }
}
