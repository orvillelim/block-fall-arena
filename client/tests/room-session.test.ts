// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Resume } from '../../shared/src/protocol';
import type { GameRoomState } from '../../shared/src/room-state';
import { loadToken, PIECE_SEND_MS, RoomSession } from '../src/services/roomSession';
import { FakeSocket } from './helpers/fakeSocket';
import { press } from './helpers/game';
import { enemyPayload, player, roomState } from './helpers/session';

const ROOM = 'ABCDEF';
const onEnd = vi.fn();
const onChange = vi.fn();
let sessions: RoomSession[] = [];
let revision = 0;

function openSession(): RoomSession {
  const session = new RoomSession({ roomId: ROOM, name: 'Ana', onChange, onEnd });
  sessions.push(session);
  return session;
}

/** Lets the session join, then sends it the room's state. */
function serve({
  lastSeq = 0,
  token = 'secret',
  resume,
  ...state
}: Partial<GameRoomState> & { lastSeq?: number; token?: string; resume?: Resume } = {}) {
  const socket = FakeSocket.last;
  socket.open();
  socket.receive({ type: 'joined', playerId: 'player1', token, lastSeq, resume });
  tell(state);
  return socket;
}

const tell = (state: Partial<GameRoomState>) => FakeSocket.last.receive(roomState({ revision: ++revision, ...state }));

const away = { player1: player('Ana', { connection: 'disconnected' }), player2: player('Ben') };
/** What the server says right after a player comes back during a match. */
const PAUSED = { status: 'connection_error', players: away, reconnectWithinMs: 50_000 } as const;

function startPlaying(): RoomSession {
  const session = openSession();
  serve();
  session.match!.game.start();
  return session;
}

/** The connection breaks, and the next attempt starts. */
function reconnect(session: RoomSession): void {
  FakeSocket.last.drop();
  expect(session.online).toBe(false);
  vi.advanceTimersByTime(500);
}

/** The page goes away without a word, and a new one opens. */
function reload(): RoomSession {
  FakeSocket.last.readyState = 3;
  return openSession();
}

function setHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
  FakeSocket.all = [];
  localStorage.clear();
  onEnd.mockReset();
  onChange.mockReset();
  revision = 0;
});
afterEach(() => {
  setHidden(false);
  sessions.forEach((session) => session.leave());
  sessions = [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('joining', () => {
  it('sends the name, and becomes online with the first state', () => {
    const session = openSession();
    expect(session.online).toBe(false);
    const socket = serve({ status: 'waiting', matchId: null });
    expect(socket.sent).toEqual([{ type: 'join', version: 1, name: 'Ana' }]);
    expect(session.online).toBe(true);
    expect(session.me!.name).toBe('Ana');
    expect(session.enemy!.name).toBe('Ben');
    expect(session.match).toBeNull();
  });

  it('ignores a state older than the one it has', () => {
    const session = openSession();
    serve({ status: 'ready', matchId: null, revision: 9 });
    tell({ status: 'waiting', matchId: null, revision: 8 });
    expect(session.state!.status).toBe('ready');
  });

  it.each([
    ['room_not_found', 4004, 'doesn’t exist'],
    ['room_full', 4003, 'full'],
    ['version_unsupported', 1008, 'Reload'],
  ] as const)('explains when refused with %s', (code, closeCode, text) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    openSession();
    FakeSocket.last.open();
    FakeSocket.last.receive({ type: 'error', code });
    FakeSocket.last.drop(closeCode);
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(text));
  });

  it('ends when another tab takes the seat, or the room expires', () => {
    openSession();
    serve({ status: 'waiting', matchId: null }).drop(4001);
    expect(onEnd).toHaveBeenLastCalledWith(expect.stringContaining('another tab'));
    openSession();
    serve({ status: 'closed', matchId: null, reason: 'expired' }).drop(1000);
    expect(onEnd).toHaveBeenLastCalledWith(expect.stringContaining('10 minutes'));
    expect(loadToken(ROOM)).toBeNull();
  });

  it('says goodbye when leaving, and forgets the seat', () => {
    const session = startPlaying();
    session.leave();
    expect(FakeSocket.last.sentOf('leave')).toHaveLength(1);
    expect(loadToken(ROOM)).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(1);
    expect(onEnd).not.toHaveBeenCalled();
  });
});

describe('the saved token', () => {
  it('stays when another tab takes over', () => {
    startPlaying();
    FakeSocket.last.drop(4001);
    expect(loadToken(ROOM)).toBe('secret');
  });

  it('only counts for its own room', () => {
    const session = startPlaying();
    localStorage.setItem('arena.token', JSON.stringify({ roomId: 'QKRTAB', token: 'other' }));
    expect(loadToken(ROOM)).toBeNull();
    session.leave();
    expect(loadToken('QKRTAB')).toBe('other');
  });
});

describe('playing', () => {
  it('waits for the countdown', () => {
    const session = openSession();
    serve({ startsInMs: 3000 });
    vi.advanceTimersByTime(2999);
    expect(session.isPlaying).toBe(false);
    vi.advanceTimersByTime(1);
    expect(session.isPlaying).toBe(true);
  });

  it('reports every locked piece, with the board and the newest enemy payload', () => {
    const { match } = startPlaying();
    FakeSocket.last.receive(enemyPayload(1));
    press(match!.game, 'hardDrop');
    expect(FakeSocket.last.sentOf('session_payload')).toEqual([
      {
        type: 'session_payload',
        matchId: 'm1',
        seq: 1,
        ackSeq: 1,
        myScore: 0,
        currentClearedLines: 0,
        myBoard: '.'.repeat(180) + '....OO........OO....',
      },
    ]);
  });

  it('takes garbage once for each enemy payload', () => {
    const { match } = startPlaying();
    const payload = enemyPayload(1, { enemyClearedLines: 3, enemyBoard: 'T'.repeat(200) });
    FakeSocket.last.receive(payload);
    FakeSocket.last.receive(payload);
    FakeSocket.last.receive(enemyPayload(2, { matchId: 'old', enemyClearedLines: 4 }));
    expect(match!.game.waitingGarbage).toBe(2);
    expect(match!.enemy).toEqual({ seq: 1, score: 100, board: 'T'.repeat(200) });
  });

  it('answers a request for missing payloads', () => {
    const { match } = startPlaying();
    press(match!.game, 'hardDrop', 4);
    FakeSocket.last.sent.length = 0;
    FakeSocket.last.receive({ type: 'resend', afterSeq: 2 });
    expect(FakeSocket.last.sentOf('session_payload').map(({ seq }) => seq)).toEqual([3, 4]);
  });

  it('sends topped_out after the last payload, and leaves the result to the server', () => {
    const session = startPlaying();
    press(session.match!.game, 'hardDrop', 50);
    const { sent } = FakeSocket.last;
    const last = FakeSocket.last.sentOf('session_payload').at(-1)!;
    expect(sent.slice(-2)).toEqual([last, { type: 'topped_out', matchId: 'm1', seq: last.seq }]);
    expect(session.isPlaying).toBe(false);
    expect(session.hasWon).toBeNull();
    // The enemy topped out as well, and the server heard them first.
    tell({ status: 'finished', winner: 'player1', reason: 'topped_out' });
    expect(session.hasWon).toBe(true);
  });

  it('starts from nothing in a rematch', () => {
    const session = startPlaying();
    const first = session.match!;
    FakeSocket.last.receive(enemyPayload(1, { enemyClearedLines: 4 }));
    press(first.game, 'hardDrop', 2);
    tell({ status: 'finished', winner: 'player2', reason: 'topped_out' });
    session.ready();
    expect(FakeSocket.last.sentOf('ready')).toHaveLength(1);
    tell({ matchId: 'm2', startsInMs: 3000 });
    expect(session.match).not.toBe(first);
    expect(session.match!.game.snapshot()).toEqual({ board: '.'.repeat(200), score: 0, seq: 0, waitingGarbage: 0 });
    FakeSocket.last.receive(enemyPayload(1, { matchId: 'm2' }));
    expect(session.match!.enemy.seq).toBe(1);
  });

  it('goes back to an empty room when the opponent has gone', () => {
    const session = startPlaying();
    tell({ status: 'waiting', matchId: null, players: { player1: player('Ana'), player2: null } });
    expect(session.match).toBeNull();
  });
});

describe('falling pieces', () => {
  const falling = { type: 'falling_piece', matchId: 'm1', seq: 0, rotation: 0, x: 4, y: 5 } as const;

  it('are sent at most once per interval, with the newest position', () => {
    const { match } = startPlaying();
    const socket = FakeSocket.last;
    press(match!.game, 'left', 2);
    expect(socket.sentOf('falling_piece')).toEqual([]);
    vi.advanceTimersByTime(PIECE_SEND_MS);
    expect(socket.sentOf('falling_piece')).toEqual([{ ...falling, x: 2, y: 0 }]);
    // Nothing moved, so there is nothing to say.
    vi.advanceTimersByTime(PIECE_SEND_MS * 5);
    expect(socket.sentOf('falling_piece')).toHaveLength(1);
    press(match!.game, 'hardDrop');
    vi.advanceTimersByTime(PIECE_SEND_MS);
    expect(socket.sentOf('falling_piece').at(-1)).toMatchObject({ seq: 1, y: 0 });
  });

  it('are shown on the enemy’s board until they lock', () => {
    const { match } = startPlaying();
    const socket = FakeSocket.last;
    socket.receive(falling);
    expect(match!.enemyPiece).toEqual({ shape: 'O', rotation: 0, x: 4, y: 5 });
    socket.receive(enemyPayload(1));
    expect(match!.enemyPiece).toBeNull();
    socket.receive({ ...falling, seq: 1 });
    expect(match!.enemyPiece!.shape).toBe('J');
  });

  it('are ignored when they don’t belong on the enemy’s board', () => {
    const { match } = startPlaying();
    const socket = FakeSocket.last;
    socket.receive({ ...falling, matchId: 'old' });
    socket.receive({ ...falling, seq: 1 });
    socket.receive({ ...falling, x: 9 });
    expect(match!.enemyPiece).toBeNull();
    socket.receive(enemyPayload(1, { enemyBoard: 'T'.repeat(200) }));
    socket.receive({ ...falling, seq: 1 });
    expect(match!.enemyPiece).toBeNull();
  });

  it('are not sent to a server that doesn’t know them, until the next connection', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const session = startPlaying();
    const old = FakeSocket.last;
    vi.advanceTimersByTime(PIECE_SEND_MS);
    old.receive({ type: 'error', code: 'bad_message' });
    press(session.match!.game, 'left');
    vi.advanceTimersByTime(PIECE_SEND_MS);
    expect(old.sentOf('falling_piece')).toHaveLength(1);

    reconnect(session);
    const updated = serve();
    press(session.match!.game, 'left');
    vi.advanceTimersByTime(PIECE_SEND_MS);
    expect(updated.sentOf('falling_piece')).toHaveLength(1);
  });
});

describe('hiding the tab', () => {
  it('pauses, and resumes when the player is back', () => {
    const session = startPlaying();
    setHidden(true);
    expect(session.isPlaying).toBe(false);
    expect(FakeSocket.last.sentOf('connection')).toEqual([{ type: 'connection', status: 'disconnected' }]);
    tell(PAUSED);
    expect(FakeSocket.last.sentOf('connection')).toHaveLength(1);
    setHidden(false);
    expect(FakeSocket.last.sentOf('connection').at(-1)).toEqual({ type: 'connection', status: 'connected' });
    expect(session.isPlaying).toBe(false);
    tell({ startsInMs: 0 });
    expect(session.isPlaying).toBe(true);
  });

  it('is put right when the player was back before the server answered', () => {
    startPlaying();
    setHidden(true);
    setHidden(false);
    expect(FakeSocket.last.sentOf('connection')).toHaveLength(1);
    tell(PAUSED);
    expect(FakeSocket.last.sentOf('connection').at(-1)!.status).toBe('connected');
  });

  it('does not resume the match from a hidden tab after a reconnect', () => {
    const session = startPlaying();
    setHidden(true);
    reconnect(session);
    serve(PAUSED);
    expect(FakeSocket.last.sentOf('connection')).toEqual([]);
    setHidden(false);
    expect(FakeSocket.last.sentOf('connection')).toEqual([{ type: 'connection', status: 'connected' }]);
  });
});

describe('coming back', () => {
  it('takes the seat back and sends what the server missed, before saying it is back', () => {
    const session = startPlaying();
    const { match } = session;
    FakeSocket.last.receive(enemyPayload(1));
    press(match!.game, 'hardDrop', 3);
    reconnect(session);
    const { sent } = serve({ ...PAUSED, lastSeq: 1 });
    expect(sent.map((message) => ('seq' in message ? message.seq : message.type))).toEqual(['join', 2, 3, 'connection']);
    expect(sent[0]).toMatchObject({ token: 'secret', ackSeq: 1 });
    expect(session.match).toBe(match);
  });

  const [mine, theirs] = ['I', 'S'].map((block) => '.'.repeat(199) + block);
  const scores = { player1: player('Ana', { score: 800 }), player2: player('Ben', { score: 300 }) };
  const resume = { myBoard: mine, enemyBoard: theirs, enemySeq: 4 };

  it('continues from the server’s copy after a reload', () => {
    startPlaying();
    const session = reload();
    const players = { ...scores, player1: { ...scores.player1, connection: 'disconnected' as const } };
    const socket = serve({ ...PAUSED, players, lastSeq: 7, resume });
    // Without `ackSeq`, the server knows that the game is gone.
    expect(socket.sent[0]).toEqual({ type: 'join', version: 1, name: 'Ana', token: 'secret' });
    expect(session.match!.game.snapshot()).toEqual({ board: mine, score: 800, seq: 7, waitingGarbage: 0 });
    expect(session.match!.enemy).toEqual({ seq: 4, score: 300, board: theirs });
    expect(socket.sentOf('connection')).toHaveLength(1);

    socket.receive(enemyPayload(4, { enemyClearedLines: 4 }));
    expect(session.match!.game.waitingGarbage).toBe(0);
    socket.receive(enemyPayload(5, { enemyClearedLines: 4 }));
    expect(session.match!.game.waitingGarbage).toBe(4);
    session.match!.game.start();
    press(session.match!.game, 'hardDrop');
    expect(socket.sentOf('session_payload')).toMatchObject([{ seq: 8, ackSeq: 5 }]);
  });

  it('shows the finished match again after a reload', () => {
    startPlaying();
    const session = reload();
    serve({ status: 'finished', winner: 'player1', reason: 'left', players: scores, lastSeq: 7, resume });
    expect(session.match!.game.snapshot()).toMatchObject({ board: mine, score: 800 });
    expect(session.hasWon).toBe(true);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('joins again if a new match began while the connection was dying', () => {
    const session = startPlaying();
    FakeSocket.last.receive(enemyPayload(30));
    reconnect(session);
    serve({ ...PAUSED, matchId: 'm2' });
    // The server was told this client still has its match, but that was the first one.
    const again = FakeSocket.last;
    expect(FakeSocket.all).toHaveLength(3);
    serve({ ...PAUSED, matchId: 'm2' });
    expect(again.sent[0]).not.toHaveProperty('ackSeq');
    expect(session.match!.matchId).toBe('m2');
    expect(again.sentOf('connection')).toHaveLength(1);
  });

  it('starts over when the old seat is gone', () => {
    const session = startPlaying();
    press(session.match!.game, 'hardDrop');
    reconnect(session);
    const shown: unknown[] = [];
    onChange.mockImplementation(() => shown.push(session.state?.status ?? null));
    serve({ token: 'other', status: 'waiting', matchId: null, revision: 1 });
    // The old game is closed first, because it can't be drawn without a state.
    expect(shown).toEqual([null, 'waiting']);
    expect(session.state!.status).toBe('waiting');
    expect(session.match).toBeNull();
    expect(loadToken(ROOM)).toBe('other');
  });
});
