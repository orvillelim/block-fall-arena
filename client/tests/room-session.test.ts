// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameRoomState, PlayerId } from '../../shared/src/room-state';
import { FALL_MS } from '../src/game/constants';
import {
  claimSeat,
  deleteOldSeats,
  loadSeat,
  PIECE_SEND_MS,
  RoomSession,
  type ClaimedSeat,
} from '../src/services/roomSession';
import { FakeLocks } from './helpers/fakeLocks';
import { FakeSocket } from './helpers/fakeSocket';
import { press } from './helpers/game';
import { enemyPayload, player, roomState } from './helpers/session';

const ROOM = 'ABCDEF';
const onEnd = vi.fn();
const onChange = vi.fn();
let sessions: RoomSession[] = [];
let revision = 0;
let locks: FakeLocks;

const savedSeat = () => loadSeat(ROOM, 'player1');

function openSession(seat: ClaimedSeat | null = null, name = 'Ana'): RoomSession {
  const session = new RoomSession({ roomId: ROOM, name, seat, onChange, onEnd });
  sessions.push(session);
  return session;
}

/** Lets the session join, then sends it the room's state. */
function serve({
  lastSeq = 0,
  token = 'secret',
  playerId = 'player1',
  ...state
}: Partial<GameRoomState> & { lastSeq?: number; token?: string; playerId?: PlayerId } = {}) {
  const socket = FakeSocket.last;
  socket.open();
  socket.receive({ type: 'joined', playerId, token, lastSeq });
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
async function reload(): Promise<RoomSession> {
  FakeSocket.last.readyState = 3;
  locks.closeTab(...locks.names);
  return openSession(await claimSeat(ROOM));
}

function setHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
  FakeSocket.all = [];
  locks = new FakeLocks();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
  sessionStorage.clear();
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
    expect(socket.sent).toEqual([{ type: 'join', version: 1, name: 'Ana', ackSeq: 0 }]);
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
    expect(savedSeat()).toBeNull();
  });

  it('says goodbye when leaving, and forgets the seat', () => {
    const session = startPlaying();
    session.leave();
    expect(FakeSocket.last.sentOf('leave')).toHaveLength(1);
    expect(savedSeat()).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(1);
    expect(onEnd).not.toHaveBeenCalled();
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

  it('is saved before it is sent', () => {
    const { match } = startPlaying();
    let savedSeq: number | undefined;
    const socket = FakeSocket.last;
    const send = socket.send.bind(socket);
    socket.send = (data) => {
      savedSeq ??= savedSeat()!.match!.game.seq;
      send(data);
    };
    press(match!.game, 'hardDrop');
    expect(savedSeq).toBe(1);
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
    expect(savedSeat()!.match!.matchId).toBe('m2');
  });

  it('goes back to an empty room when the opponent has gone', () => {
    const session = startPlaying();
    tell({ status: 'waiting', matchId: null, players: { player1: player('Ana'), player2: null } });
    expect(session.match).toBeNull();
    expect(savedSeat()!.match).toBeNull();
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

  it('are not kept for a reload', () => {
    const { match } = startPlaying();
    FakeSocket.last.receive(falling);
    press(match!.game, 'hardDrop');
    expect(savedSeat()!.match).not.toHaveProperty('enemyPiece');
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

  it('continues the same game after a reload', async () => {
    const before = startPlaying().match!;
    FakeSocket.last.receive(enemyPayload(1, { enemyClearedLines: 2, enemyBoard: 'Z'.repeat(200) }));
    press(before.game, 'hardDrop', 2);
    FakeSocket.last.receive(enemyPayload(2, { enemyClearedLines: 4 }));
    before.game.update(FALL_MS);

    const session = await reload();
    const socket = serve({ ...PAUSED, lastSeq: 2 });
    expect(socket.sent[0]).toMatchObject({ token: 'secret', ackSeq: 2 });
    expect(session.match!.game.snapshot()).toEqual(before.game.snapshot());
    expect(session.match!.enemy).toEqual(before.enemy);
    expect(socket.sentOf('connection')).toHaveLength(1);
    // The same payload again changes nothing.
    socket.receive(enemyPayload(2, { enemyClearedLines: 4 }));
    expect(session.match!.game.waitingGarbage).toBe(4);
  });

  it('repeats that the player has lost', async () => {
    const before = startPlaying();
    press(before.match!.game, 'hardDrop', 50);
    const { seq } = before.match!.game.snapshot();
    const session = await reload();
    const socket = serve({ ...PAUSED, lastSeq: seq - 1 });
    expect(socket.sent.slice(1, 3)).toMatchObject([
      { type: 'session_payload', seq },
      { type: 'topped_out', seq },
    ]);
    tell({ startsInMs: 0 });
    expect(session.isPlaying).toBe(false);
  });

  it('shows the finished match again after a reload', async () => {
    const before = startPlaying().match!;
    press(before.game, 'hardDrop', 2);
    const session = await reload();
    serve({ status: 'finished', winner: 'player1', reason: 'left', lastSeq: 2 });
    expect(session.match!.game.snapshot()).toEqual(before.game.snapshot());
    expect(session.hasWon).toBe(true);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('gives up the match if the game can’t be restored', async () => {
    startPlaying();
    // Holding the seat saves it once more.
    await vi.advanceTimersByTimeAsync(0);
    localStorage.setItem(`arena.seat.${ROOM}.player1`, JSON.stringify({ ...savedSeat(), match: null }));
    await reload();
    const socket = serve({ ...PAUSED, lastSeq: 5 });
    expect(socket.sentOf('leave')).toHaveLength(1);
    expect(socket.sentOf('connection')).toHaveLength(0);
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('couldn’t be restored'));
  });

  it('joins again if a new match began while the connection was dying', () => {
    const session = startPlaying();
    FakeSocket.last.receive(enemyPayload(30));
    reconnect(session);
    serve({ ...PAUSED, matchId: 'm2' });
    // The server was told 30 payloads had arrived, but those were from the first match.
    const again = FakeSocket.last;
    expect(FakeSocket.all).toHaveLength(3);
    serve({ ...PAUSED, matchId: 'm2' });
    expect(again.sent[0]).toMatchObject({ ackSeq: 0 });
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
    expect(savedSeat()).toMatchObject({ token: 'other', match: null });
  });
});

describe('the saved seat', () => {
  const seatName = (playerId: PlayerId) => `arena.seat.${ROOM}.${playerId}`;
  const LOBBY = { status: 'waiting', matchId: null } as const;

  /** Joins as a new player, and waits until the seat is held. */
  async function sit(playerId: PlayerId, name: string, token: string = playerId): Promise<RoomSession> {
    const session = openSession(null, name);
    serve({ ...LOBBY, playerId, token });
    await vi.waitFor(() => expect(locks.names).toContain(seatName(playerId)));
    return session;
  }

  it('can be taken back in a new tab once the old one is closed', async () => {
    await sit('player2', 'Ben');
    sessionStorage.clear();
    expect(await claimSeat(ROOM)).toBeNull();
    locks.closeTab(seatName('player2'));
    openSession(await claimSeat(ROOM), 'Someone');
    FakeSocket.last.open();
    expect(FakeSocket.last.sent[0]).toMatchObject({ name: 'Ben', token: 'player2' });
  });

  it.each(['player1', 'player2'] as const)('is the same one when two windows reload, for %s', async (own) => {
    await sit('player1', 'Ana');
    await sit('player2', 'Ben');
    sessionStorage.setItem(`arena.seat.${ROOM}`, own);
    locks.closeTab(...locks.names);
    expect(await claimSeat(ROOM)).toMatchObject({ playerId: own, saved: { token: own } });
  });

  it('is claimed as soon as the old page lets go', async () => {
    await sit('player1', 'Ana');
    const claim = claimSeat(ROOM);
    locks.closeTab(seatName('player1'));
    expect(await claim).toMatchObject({ playerId: 'player1' });
  });

  it('is left to the other tab if this one is a copy of it', async () => {
    await sit('player1', 'Ana');
    const wait = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(wait.signal);
    const claim = claimSeat(ROOM);
    wait.abort();
    expect(await claim).toBeNull();
    expect(locks.names).toEqual([seatName('player1')]);
  });

  it('belongs to the newest player the server gave it to', async () => {
    const old = await sit('player1', 'Ana', 'old');
    await sit('player1', 'Ben', 'new');
    await vi.waitFor(() => expect(savedSeat()).toMatchObject({ name: 'Ben', token: 'new' }));
    old.leave();
    expect(savedSeat()).toMatchObject({ name: 'Ben', token: 'new' });
    expect(locks.names).toEqual([seatName('player1')]);
  });

  it('stays saved when another tab takes over the connection', async () => {
    await sit('player1', 'Ana');
    FakeSocket.last.drop(4001);
    expect(savedSeat()).toMatchObject({ token: 'player1' });
    await vi.waitFor(() => expect(locks.names).toEqual([]));
  });

  it('is let go when leaving, even before it was held', async () => {
    const session = openSession();
    serve(LOBBY);
    session.leave();
    await vi.waitFor(() => expect(locks.names).toEqual([]));
    expect(savedSeat()).toBeNull();
  });

  it('only survives a reload in a browser without locks', async () => {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    openSession();
    serve(LOBBY);
    expect(await claimSeat(ROOM)).toMatchObject({ playerId: 'player1', saved: { token: 'secret' } });
    sessionStorage.clear();
    expect(await claimSeat(ROOM)).toBeNull();
  });

  it('is deleted after an hour, or when it can’t be read', async () => {
    await sit('player1', 'Ana');
    localStorage.setItem(seatName('player2'), 'broken');
    localStorage.setItem('arena.other', 'broken');
    deleteOldSeats();
    expect(savedSeat()).not.toBeNull();
    expect(localStorage.getItem(seatName('player2'))).toBeNull();
    vi.advanceTimersByTime(60 * 60 * 1000 + 1);
    deleteOldSeats();
    expect(savedSeat()).toBeNull();
    expect(localStorage.getItem('arena.other')).toBe('broken');
  });
});
