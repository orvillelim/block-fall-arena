// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Connection, PONG_TIMEOUT_MS } from '../src/services/connection';
import { FakeSocket } from './helpers/fakeSocket';
import { roomState } from './helpers/session';

const handlers = { onOpen: vi.fn(), onMessage: vi.fn(), onLost: vi.fn(), onEnded: vi.fn() };
let connection: Connection;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
  FakeSocket.all = [];
  Object.values(handlers).forEach((handler) => handler.mockReset());
  connection = new Connection('ABCDEF', handlers);
});
afterEach(() => {
  connection.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('connection', () => {
  it('goes to the room at the page’s own address', () => {
    expect(FakeSocket.last.url).toBe('ws://localhost:3000/ws/ABCDEF');
  });

  it('stays open while pings are answered', () => {
    FakeSocket.last.open();
    vi.advanceTimersByTime(60_000);
    expect(handlers.onLost).not.toHaveBeenCalled();
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('gives up on a silent connection at once, and ignores it afterwards', () => {
    const silent = FakeSocket.last;
    silent.answersPings = false;
    silent.open();
    vi.advanceTimersByTime(PONG_TIMEOUT_MS - 1);
    expect(handlers.onLost).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    // The old socket is still closing, and may never finish.
    expect(silent.readyState).toBe(2);
    expect(handlers.onLost).toHaveBeenCalledOnce();

    vi.advanceTimersByTime(500);
    expect(FakeSocket.all).toHaveLength(2);
    silent.receive(roomState());
    silent.drop();
    expect(handlers.onMessage).not.toHaveBeenCalled();
    expect(handlers.onLost).toHaveBeenCalledOnce();
  });

  it.each([
    ['is closed', () => connection.close()],
    ['is ended by the server', () => FakeSocket.last.drop(1000)],
  ])('leaves no timers or listeners behind when it %s', (_how, end) => {
    const listen = vi.spyOn(FakeSocket.prototype, 'addEventListener');
    connection.restart();
    FakeSocket.last.open();
    const signals = listen.mock.calls.map(([, , options]) => (options as AddEventListenerOptions).signal!);
    expect(signals).toHaveLength(3);
    end();
    expect(vi.getTimerCount()).toBe(0);
    expect(signals.every(({ aborted }) => aborted)).toBe(true);
    listen.mockRestore();
  });

  it('cleans up even if closing the socket fails', () => {
    const socket = FakeSocket.last;
    socket.open();
    vi.spyOn(socket, 'close').mockImplementation(() => {
      throw new Error('broken');
    });
    expect(() => connection.close()).toThrow('broken');
    expect(vi.getTimerCount()).toBe(0);
    socket.receive(roomState());
    expect(handlers.onMessage).not.toHaveBeenCalled();
  });

  it('gives up on a connection that never opens', () => {
    vi.advanceTimersByTime(10_500);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('waits longer after each failure, up to 5 seconds, until it has joined', () => {
    vi.spyOn(Math, 'random').mockReturnValue(1);
    const waits: number[] = [];
    for (let i = 0; i < 6; i++) {
      const count = FakeSocket.all.length;
      FakeSocket.last.open();
      FakeSocket.last.drop(1011);
      let ms = 0;
      for (; FakeSocket.all.length === count; ms += 100) vi.advanceTimersByTime(100);
      waits.push(ms);
    }
    expect(waits).toEqual([500, 1000, 2000, 4000, 5000, 5000]);

    FakeSocket.last.open();
    FakeSocket.last.receive({ type: 'joined', playerId: 'player1', token: 't', lastSeq: 0 });
    FakeSocket.last.drop();
    const count = FakeSocket.all.length;
    vi.advanceTimersByTime(500);
    expect(FakeSocket.all).toHaveLength(count + 1);
  });

  it('can skip the wait', () => {
    FakeSocket.last.drop();
    connection.retryNow();
    connection.retryNow();
    expect(FakeSocket.all).toHaveLength(2);
    vi.advanceTimersByTime(5000);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it.each([1000, 1008, 4001, 4003, 4004])('ends for good after close code %i', (code) => {
    FakeSocket.last.open();
    FakeSocket.last.drop(code);
    vi.advanceTimersByTime(60_000);
    expect(handlers.onEnded).toHaveBeenCalledExactlyOnceWith(code);
    expect(handlers.onLost).not.toHaveBeenCalled();
    expect(FakeSocket.all).toHaveLength(1);
  });

  it.each([1001, 1006, 1011, 1012, 4008])('comes back after close code %i', (code) => {
    FakeSocket.last.open();
    FakeSocket.last.drop(code);
    vi.advanceTimersByTime(500);
    expect(handlers.onLost).toHaveBeenCalledOnce();
    expect(handlers.onEnded).not.toHaveBeenCalled();
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('skips messages it doesn’t understand', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    FakeSocket.last.open();
    FakeSocket.last.receive({ type: 'new_thing' } as never);
    expect(handlers.onMessage).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
  });
});
