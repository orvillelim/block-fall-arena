import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import { PROTOCOL_VERSION } from '../../shared/src/room-state';
import { advance, createRoom, EMPTY_BOARD, roomStub, startMatch, TestClient } from './helpers';

const MINUTE = 60_000;
const alarm = (roomId: string) => runDurableObjectAlarm(roomStub(roomId));

/** Four rows that an upright I in the last column clears, for 800 points and four rows of garbage. */
const FOUR_LINES = Array<string>(4).fill('JJJJJJJJJ.');
const UPRIGHT = { rotation: 1, x: 7 } as const;
/** An O in the middle clears one line. Then there is no room for a T, and the match is lost with 100 points. */
const LOSING = { rows: ['JJJJ..JJJJ', ...Array<string>(18).fill('....TT....')], shapes: 'OT', move: { x: 4 } };

describe('joining', () => {
  it('seats two players and refuses a third', async () => {
    const roomId = await createRoom();
    const one = await TestClient.join(roomId, { name: '  Jolly   Panda ' });
    expect(one.joined.playerId).toBe('player1');
    expect((await one.state('waiting')).players).toEqual({
      player1: { name: 'Jolly Panda', score: 0, ready: false, connection: 'connected' },
      player2: null,
    });
    const two = await TestClient.join(roomId);
    expect(two.joined.playerId).toBe('player2');
    await one.state('ready');

    const three = await TestClient.open(roomId);
    three.send({ type: 'join', version: PROTOCOL_VERSION, name: 'Third' });
    expect((await three.next('error')).code).toBe('room_full');
    expect(await three.closed()).toBe(4003);
  });

  it('takes a new player after a match, once a seat is empty', async () => {
    const { roomId, one, two, matchId } = await startMatch({ one: LOSING.rows, shapes: LOSING.shapes });
    one.lock(matchId, 1, LOSING.move);
    await two.state('finished');
    one.close();
    await two.state('finished', ({ players }) => players.player1!.connection === 'disconnected');
    await advance(roomId, 31_000);
    await alarm(roomId);
    await two.state('finished', ({ players }) => players.player1 === null);

    const three = await TestClient.join(roomId, { name: 'Three' });
    expect(three.joined.playerId).toBe('player1');
    const state = await two.state('ready');
    expect(state).toMatchObject({ matchId: null, winner: null, players: { player1: { name: 'Three' } } });
    expect(state.players.player2).toMatchObject({ ready: false, score: 0 });
  });

  it('refuses a room that was never created, without saving anything', async () => {
    const client = await TestClient.open('ZZZZZZ');
    expect((await client.next('error')).code).toBe('room_not_found');
    expect(await client.closed()).toBe(4004);
    const tables = await runInDurableObject(roomStub('ZZZZZZ'), (_, ctx) =>
      ctx.storage.sql.exec("SELECT name FROM sqlite_master WHERE name = 'room'").toArray(),
    );
    expect(tables).toEqual([]);
  });

  it('refuses other versions, and messages before joining', async () => {
    const roomId = await createRoom();
    const old = await TestClient.open(roomId);
    old.send({ type: 'ready' });
    expect((await old.next('error')).code).toBe('not_joined');
    old.send({ type: 'join', version: 99, name: 'Old' });
    expect((await old.next('error')).code).toBe('version_unsupported');
  });

  it('gives a seat back only to its token, and closes the old connection', async () => {
    const roomId = await createRoom();
    const one = await TestClient.join(roomId);
    const again = await TestClient.join(roomId, { token: one.token });
    expect(again.joined.playerId).toBe('player1');
    expect(await one.closed()).toBe(4001);
    const other = await TestClient.join(roomId, { token: 'wrong' });
    expect(other.joined.playerId).toBe('player2');
  });

  it('keeps a lost seat for 30 seconds, but not a hidden tab’s', async () => {
    const roomId = await createRoom();
    const one = await TestClient.join(roomId);
    const two = await TestClient.join(roomId);
    one.send({ type: 'connection', status: 'disconnected' });
    await two.state('ready', ({ players }) => players.player1?.connection === 'disconnected');
    two.close();
    await one.state('ready', ({ players }) => players.player2?.connection === 'disconnected');
    await advance(roomId, 31_000);
    await alarm(roomId);
    const state = await one.state('waiting');
    expect(state.players.player1).not.toBeNull();
    expect(state.players.player2).toBeNull();
  });
});

describe('coming back after pressing ready', () => {
  it('starts the match if the other player is ready too', async () => {
    const roomId = await createRoom();
    const one = await TestClient.join(roomId);
    const two = await TestClient.join(roomId);
    two.send({ type: 'ready' });
    await one.state('ready', ({ players }) => players.player2!.ready);
    two.close();
    await one.state('ready', ({ players }) => players.player2!.connection === 'disconnected');
    one.send({ type: 'ready' });
    await one.state('ready', ({ players }) => players.player1!.ready);
    const again = await TestClient.join(roomId, { token: two.token });
    const { matchId } = await one.state('playing');
    expect((await again.state('playing')).matchId).toBe(matchId);
  });

  it('starts a rematch from nothing', async () => {
    const { roomId, one, two, matchId } = await startMatch({ two: LOSING.rows, shapes: LOSING.shapes });
    two.lock(matchId, 1, LOSING.move);
    expect((await one.state('finished')).players.player2!.score).toBe(100);
    two.send({ type: 'ready' });
    await one.state('finished', ({ players }) => players.player2!.ready);
    two.close();
    await one.state('finished', ({ players }) => players.player2!.connection === 'disconnected');
    one.send({ type: 'ready' });
    await one.state('finished', ({ players }) => players.player1!.ready);
    const again = await TestClient.join(roomId, { token: two.token });
    const state = await again.state('playing');
    expect(state.matchId).not.toBe(matchId);
    expect(state.players.player2!.score).toBe(0);
    expect(again.joined).toMatchObject({
      lastSeq: 0,
      resume: { myBoard: EMPTY_BOARD, enemyBoard: EMPTY_BOARD, enemySeq: 0 },
    });
  });
});

describe('connections that never join', () => {
  const openIdle = (roomId: string) => Promise.all(Array.from({ length: 10 }, () => TestClient.open(roomId)));

  it('cannot keep a new player out', async () => {
    const roomId = await createRoom();
    await openIdle(roomId);
    expect((await TestClient.join(roomId)).joined.playerId).toBe('player1');
  });

  it('cannot keep a player from coming back to a match', async () => {
    const { roomId, one, two } = await startMatch();
    two.close();
    await one.state('connection_error');
    await openIdle(roomId);
    expect((await TestClient.join(roomId, { token: two.token })).joined.playerId).toBe('player2');
    expect(one.closeCode).toBeNull();
  });
});

it('gives no seat to a connection that closed while its token was being hashed', async () => {
  const roomId = await createRoom();
  const seats = await runInDurableObject(roomStub(roomId), async (room, ctx) => {
    room.fetch(new Request('https://game.test/ws'));
    const [ws] = ctx.getWebSockets();
    const joining = room.webSocketMessage(ws, JSON.stringify({ type: 'join', version: PROTOCOL_VERSION, name: 'Gone' }));
    ws.close(1000);
    room.webSocketClose(ws);
    await joining;
    const { data } = ctx.storage.sql.exec<{ data: string }>('SELECT data FROM room').one();
    return JSON.parse(data).state.players;
  });
  expect(seats).toEqual({ player1: null, player2: null });
});

describe('a match', () => {
  it('starts when both are ready, with the same state for both', async () => {
    const { one, two, state } = await startMatch();
    expect(state.matchId).toEqual(expect.any(String));
    expect(state.startsInMs).toBeGreaterThan(2000);
    expect(state.nextShapes.startIndex).toBe(0);
    expect(state.nextShapes.queue.length).toBeGreaterThan(14);
    const last = (client: TestClient) => client.received.findLast(({ type }) => type === 'game_room_state');
    expect(last(two)).toEqual(last(one));
  });

  it('routes a payload to the other player only', async () => {
    const { one, two, matchId } = await startMatch({ one: ['TT........', ...FOUR_LINES], shapes: 'I' });
    one.lock(matchId, 1, UPRIGHT);
    const gap = expect.toSatisfy((column: number) => column >= 0 && column <= 9);
    expect(await two.next('session_payload')).toEqual({
      type: 'session_payload',
      matchId,
      seq: 1,
      enemyScore: 800,
      enemyBoard: `${'.'.repeat(190)}TT........`,
      garbage: [gap, gap, gap, gap],
    });
    await one.settle();
    expect(one.received.some(({ type }) => type === 'session_payload')).toBe(false);
  });

  it('shows a falling piece to the other player only, and not from an old match or during a pause', async () => {
    const { one, two, matchId } = await startMatch();
    const falling = { type: 'falling_piece', matchId, seq: 0, rotation: 1, x: 3, y: 7 };
    one.send({ ...falling, matchId: 'old-match' });
    one.send(falling);
    expect(await two.next('falling_piece')).toEqual(falling);

    one.send({ type: 'connection', status: 'disconnected' });
    await two.state('connection_error');
    one.send(falling);
    await one.settle();
    await two.settle();
    const pieces = (client: TestClient) => client.received.filter(({ type }) => type === 'falling_piece');
    expect(pieces(two)).toHaveLength(1);
    expect(pieces(one)).toEqual([]);
  });

  it('ignores repeats and old matches, and asks for missing payloads', async () => {
    const { one, two, matchId } = await startMatch();
    one.lock(matchId, 1);
    one.send({ ...one.move(1), y: 0 });
    one.send({ ...one.move(2), y: 0, matchId: 'old-match' });
    one.lock(matchId, 3);
    expect((await one.next('resend')).afterSeq).toBe(1);
    one.lock(matchId, 2);
    one.lock(matchId, 3);
    await two.next('session_payload', ({ seq }) => seq === 3);
    const seqs = two.received.flatMap((message) => (message.type === 'session_payload' ? [message.seq] : []));
    expect(seqs).toEqual([1, 2, 3]);
  });

  it('adds shapes as the leader moves on, without changing the match', async () => {
    const { one, two, state, matchId } = await startMatch();
    for (let seq = 1; seq <= 10; seq++) one.lock(matchId, seq);
    const later = await two.state('playing', ({ nextShapes }) => nextShapes.queue.length > state.nextShapes.queue.length);
    expect(later.nextShapes.startIndex).toBe(0);
    expect(later.nextShapes.queue.slice(0, state.nextShapes.queue.length)).toEqual(state.nextShapes.queue);
    expect(later.matchId).toBe(matchId);
  });

  it.each([
    ['there is no room for the next shape', LOSING.rows, LOSING.shapes, LOSING.move, 100],
    ['a piece sticks out above the top', Array<string>(17).fill('.....T....'), 'I', { rotation: 1, x: 3 }, 0],
  ] as const)('ends when %s, without the client saying so', async (_, rows, shapes, move, score) => {
    const { one, two, matchId } = await startMatch({ one: rows, shapes });
    one.lock(matchId, 1, move);
    const state = await two.state('finished');
    expect(state).toMatchObject({ winner: 'player2', reason: 'topped_out', matchId });
    expect(state.players.player1!.score).toBe(score);
    // The winner sees the last piece, and playing on changes nothing.
    expect(two.received.findLast(({ type }) => type === 'session_payload')).toMatchObject({ enemyBoard: one.board });
    two.lock(matchId, 1);
    await two.settle();
    expect(one.received.some(({ type }) => type === 'session_payload')).toBe(false);
  });

  it('ends when garbage pushes blocks off the top', async () => {
    const { one, two, matchId } = await startMatch({
      one: FOUR_LINES,
      two: Array<string>(17).fill('T.........'),
      shapes: 'I',
    });
    one.lock(matchId, 1, UPRIGHT);
    await two.next('session_payload');
    two.lock(matchId, 1, { ...UPRIGHT, ackSeq: 1 });
    expect(await one.state('finished')).toMatchObject({ winner: 'player1', reason: 'topped_out' });
  });

  it('can be played again', async () => {
    const { one, two, matchId } = await startMatch({ one: LOSING.rows, shapes: LOSING.shapes });
    one.lock(matchId, 1, LOSING.move);
    await two.state('finished');
    one.send({ type: 'ready' });
    two.send({ type: 'ready' });
    const state = await two.state('playing');
    expect(state.matchId).not.toBe(matchId);
    expect(state).toMatchObject({ winner: null, reason: null });
    expect(state.players.player1!.score).toBe(0);
    two.lock(state.matchId!, 1);
    expect((await one.next('session_payload')).seq).toBe(1);
  });

  it('is lost by leaving, and the winner can wait for someone new', async () => {
    const { roomId, one, two } = await startMatch();
    one.send({ type: 'leave' });
    const state = await two.state('finished');
    expect(state).toMatchObject({ winner: 'player2', reason: 'left' });
    expect(state.players.player1!.name).toBe('One');
    two.send({ type: 'ready' });
    await two.state('finished', ({ players }) => players.player2!.ready);
    await advance(roomId, 31_000);
    await alarm(roomId);
    expect((await two.state('waiting')).matchId).toBeNull();
    expect((await TestClient.join(roomId)).joined.playerId).toBe('player1');
  });
});

describe('two matches at once', () => {
  it('keeps payloads, scores, pauses and results in their own room', async () => {
    const [a, b] = await Promise.all([
      startMatch({ one: ['JJJJJJJJJ.'], shapes: 'I' }),
      startMatch({ one: FOUR_LINES, two: FOUR_LINES.slice(2), shapes: 'I' }),
    ]);
    expect(a.roomId).not.toBe(b.roomId);
    expect(a.matchId).not.toBe(b.matchId);

    // The same seq in both rooms, with different results.
    a.one.lock(a.matchId, 1, UPRIGHT);
    b.one.lock(b.matchId, 1, UPRIGHT);
    expect(await a.two.next('session_payload')).toMatchObject({ matchId: a.matchId, enemyScore: 100 });
    expect(await b.two.next('session_payload')).toMatchObject({ matchId: b.matchId, enemyScore: 800 });

    // One match pauses and ends while the other goes on.
    a.two.close();
    await a.one.state('connection_error');
    b.two.lock(b.matchId, 1, { ...UPRIGHT, ackSeq: 1 });
    expect(await b.one.next('session_payload')).toMatchObject({ matchId: b.matchId, enemyScore: 300 });
    await advance(a.roomId, 61_000);
    await alarm(a.roomId);
    expect((await a.one.state('finished')).players.player1!.score).toBe(100);

    // A token from one room is worth nothing in the other.
    const intruder = await TestClient.open(b.roomId);
    intruder.send({ type: 'join', version: PROTOCOL_VERSION, name: 'Two', token: a.two.token });
    expect((await intruder.next('error')).code).toBe('room_full');

    await Promise.all([b.one.settle(), b.two.settle()]);
    for (const client of [b.one, b.two]) {
      const states = client.received.filter((message) => message.type === 'game_room_state');
      expect(states.every(({ roomId }) => roomId === b.roomId)).toBe(true);
      expect(states.at(-1)!.status).toBe('playing');
      const payloads = client.received.filter((message) => message.type === 'session_payload');
      expect(payloads.map(({ matchId }) => matchId)).toEqual([b.matchId]);
    }
  });
});

describe('disconnecting', () => {
  it('pauses, delivers what was missed, and resumes only when the player says so', async () => {
    const { roomId, one, two, matchId } = await startMatch({ one: FOUR_LINES, shapes: 'I' });
    two.close();
    const paused = await one.state('connection_error');
    expect(paused.players.player2!.connection).toBe('disconnected');
    expect(paused.reconnectWithinMs).toBeGreaterThan(59_000);
    one.lock(matchId, 1, UPRIGHT);
    await one.settle();

    const back = await TestClient.join(roomId, { name: 'Two', token: two.token, ackSeq: 0 });
    expect(back.joined).toMatchObject({ playerId: 'player2', lastSeq: 0 });
    expect(await back.next('session_payload')).toMatchObject({
      seq: 1,
      enemyScore: 800,
      garbage: { length: 4 },
    });
    expect(back.received.some((m) => m.type === 'game_room_state' && m.status === 'playing')).toBe(false);

    back.send({ type: 'connection', status: 'connected' });
    const resumed = await one.state('playing');
    expect(resumed.startsInMs).toBeGreaterThan(2000);
    expect(resumed.matchId).toBe(matchId);
  });

  it('does not deliver again what was confirmed', async () => {
    const { roomId, one, two, matchId } = await startMatch();
    one.lock(matchId, 1);
    one.lock(matchId, 2);
    await two.next('session_payload', ({ seq }) => seq === 2);
    two.lock(matchId, 1, { ackSeq: 1 });
    await one.next('session_payload');
    const back = await TestClient.join(roomId, { token: two.token });
    expect(back.joined.lastSeq).toBe(1);
    expect((await back.next('session_payload')).seq).toBe(2);
  });

  it('sends the game back to a player who lost it, and the garbage that wasn’t on their board yet', async () => {
    const { roomId, one, two, matchId } = await startMatch({
      one: FOUR_LINES,
      two: ['TTTT..TTTT', 'TTTT..TTTT', 'T...TT....'],
      shapes: 'OI',
    });
    one.lock(matchId, 1, { x: 0 });
    await two.next('session_payload');
    two.lock(matchId, 1, { x: 4, ackSeq: 1 });
    await one.next('session_payload');
    const mine = two.board;
    one.lock(matchId, 2, UPRIGHT);
    await two.next('session_payload');
    // This one never arrived in full: piece 2 is missing. It must not confirm anything.
    two.lock(matchId, 3, { ackSeq: 2 });
    await two.next('resend');
    two.close();
    await one.state('connection_error');

    const back = await TestClient.join(roomId, { token: two.token });
    expect(back.joined.lastSeq).toBe(1);
    expect(back.joined.resume).toEqual({ myBoard: mine, enemyBoard: one.board, enemySeq: 1 });
    expect((await back.state('connection_error')).players.player2!.score).toBe(300);
    expect(await back.next('session_payload')).toMatchObject({ seq: 2, garbage: { length: 4 } });
    // A client that still has its game says so, and keeps it.
    expect((await TestClient.join(roomId, { token: two.token, ackSeq: 2 })).joined.resume).toBeUndefined();
  });

  it('allows 60 seconds in total, not each time', async () => {
    const { roomId, one, two } = await startMatch();
    two.send({ type: 'connection', status: 'disconnected' });
    await one.state('connection_error');
    await advance(roomId, 40_000);
    // Both must look alive on the moved clock.
    two.send({ type: 'connection', status: 'connected' });
    await one.settle();
    await one.state('playing');
    two.send({ type: 'connection', status: 'disconnected' });
    const second = await one.state('connection_error');
    expect(second.reconnectWithinMs).toBeLessThanOrEqual(20_000);
    await advance(roomId, 20_000);
    await alarm(roomId);
    expect(await one.state('finished')).toMatchObject({ winner: 'player1', reason: 'disconnected' });
  });

  it('fails with no winner when both are gone, and can be restarted', async () => {
    const { roomId, one, two } = await startMatch();
    one.send({ type: 'connection', status: 'disconnected' });
    two.send({ type: 'connection', status: 'disconnected' });
    await one.state('connection_error', ({ players }) => players.player2!.connection === 'disconnected');
    await advance(roomId, 61_000);
    await alarm(roomId);
    expect(await one.state('failed')).toMatchObject({ winner: null, reason: 'both_disconnected' });
    for (const client of [one, two]) {
      client.send({ type: 'connection', status: 'connected' });
      client.send({ type: 'ready' });
    }
    await one.state('playing');
  });

  it('notices a player whose pings stop', async () => {
    const { roomId, one, two } = await startMatch();
    await advance(roomId, 6000);
    await one.settle();
    await alarm(roomId);
    const state = await one.state('connection_error');
    expect(state.players.player1!.connection).toBe('connected');
    expect(state.players.player2!.connection).toBe('disconnected');
    expect(await two.closed()).toBe(4008);
  });

  it('keeps a player who only pings', async () => {
    const { roomId, one, two } = await startMatch();
    await new Promise((resolve) => setTimeout(resolve, 300));
    one.send('ping');
    two.send('ping');
    await new Promise((resolve) => setTimeout(resolve, 50));
    await advance(roomId, 4800);
    await alarm(roomId);
    await one.settle();
    expect(one.received.some((m) => m.type === 'game_room_state' && m.status === 'connection_error')).toBe(false);
  });
});

describe('illegal moves', () => {
  /** A covered hole in the last column, three rows high. */
  const HOLE = ['.......TTT', ...Array<string>(3).fill('TTTTTTTTT.')];

  it.each([
    ['overlaps', { rotation: 0, x: 3, y: 18 }],
    ['floating', { rotation: 0, x: 0, y: 5 }],
    ['unreachable', { rotation: 1, x: 7, y: 16 }],
  ] as const)('stop the match for a person to check: %s', async (check, position) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const rows = check === 'unreachable' ? ['.......TTT', ...Array<string>(4).fill('TTTTTTTTT.')] : HOLE;
    const { roomId, one, two, matchId } = await startMatch({ one: rows, shapes: 'I' });
    const boardBefore = one.board.match(/.{10}/g);
    const move = { type: 'piece_locked', matchId, seq: 1, ackSeq: 0, ...position };
    one.send(move);
    for (const client of [one, two]) {
      expect(await client.state('failed')).toMatchObject({ winner: null, reason: 'illegal_move' });
    }
    expect(two.received.some(({ type }) => type === 'session_payload')).toBe(false);
    const { type, ...details } = move;
    expect(log.mock.calls).toEqual([
      [expect.objectContaining({ event: 'illegal_move', check, roomId, playerId: 'player1', shape: 'I', boardBefore, ...details })],
    ]);
    const logged = JSON.stringify(log.mock.calls);
    for (const secret of ['One', one.token]) expect(logged).not.toContain(secret);
    log.mockRestore();

    // It can be a bug, so nobody is locked out.
    for (const client of [one, two]) client.send({ type: 'ready' });
    await one.state('playing');
  });

  it('include placing pieces faster than anyone can', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { roomId, one, two, matchId } = await startMatch();
    // As if 30 pieces had been placed already.
    await runInDurableObject(roomStub(roomId), (room) => {
      const { record } = room as unknown as { record: { match: { latest: { player1: { seq: number } } } } };
      record.match.latest.player1.seq = 30;
      Object.assign(room, { record });
    });
    one.send({ type: 'piece_locked', matchId, seq: 31, ackSeq: 0, rotation: 0, x: 0, y: 18 });
    expect((await two.state('failed')).reason).toBe('illegal_move');
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ check: 'too_fast' }));
    log.mockRestore();
  });

  it('include leaving out garbage, but not in pieces that were already on their way', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { roomId, one, two, matchId } = await startMatch({ one: FOUR_LINES, shapes: 'I' });
    one.lock(matchId, 1, UPRIGHT);
    await two.next('session_payload');
    await advance(roomId, 3000 + 9000);
    two.lock(matchId, 1, { ackSeq: 0 });
    expect((await one.next('session_payload')).seq).toBe(1);
    await advance(roomId, 2000);
    two.lock(matchId, 2, { ackSeq: 0 });
    expect((await one.state('failed')).reason).toBe('illegal_move');
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ check: 'garbage_ignored', playerId: 'player2' }));
    log.mockRestore();
  });
});

describe('taking too long over a piece', () => {
  /** Lets time pass while both players stay connected. */
  async function wait({ roomId, one, two }: Awaited<ReturnType<typeof startMatch>>, ms: number) {
    await advance(roomId, ms);
    await Promise.all([one.settle(), two.settle()]);
    await alarm(roomId);
  }

  it('loses the match after 60 seconds, not counting the countdown', async () => {
    const match = await startMatch();
    const { one, two, matchId } = match;
    await wait(match, 3000 + 30_000);
    one.lock(matchId, 1);
    await two.next('session_payload');
    await wait(match, 29_000);
    expect(one.received.some((m) => m.type === 'game_room_state' && m.status === 'finished')).toBe(false);
    await wait(match, 2000);
    expect(await one.state('finished')).toMatchObject({ winner: 'player1', reason: 'too_slow' });
  });

  it('is not forgotten by pausing, and the pause doesn’t count', async () => {
    const match = await startMatch();
    const { one, two, matchId } = match;
    await wait(match, 3000 + 40_000);
    one.lock(matchId, 1);
    two.send({ type: 'connection', status: 'disconnected' });
    await one.state('connection_error');
    await wait(match, 30_000);
    two.send({ type: 'connection', status: 'connected' });
    await one.state('playing');
    await wait(match, 3000 + 19_000);
    expect(one.received.some((m) => m.type === 'game_room_state' && m.status === 'finished')).toBe(false);
    await wait(match, 2000);
    expect(await one.state('finished')).toMatchObject({ winner: 'player1', reason: 'too_slow' });
  });
});

describe('restarts', () => {
  it('continues after hibernation, recovering payloads that were not saved', async () => {
    const { roomId, one, two, matchId } = await startMatch();
    one.lock(matchId, 1);
    const before = await two.next('session_payload');
    const revision = one.received.findLast((m) => m.type === 'game_room_state')!.revision;
    await evictDurableObject(roomStub(roomId));
    // Any event wakes the room. It then asks for what it lost.
    two.send({ type: 'unknown' });
    expect((await one.next('resend')).afterSeq).toBe(0);
    one.lock(matchId, 1);
    one.lock(matchId, 2);
    expect((await two.next('session_payload', ({ seq }) => seq > before.seq)).enemyBoard).toBe(one.board);
    expect((await one.state('playing')).revision).toBeGreaterThan(revision);
  });

  it.each([1, 5, 10, 15])('recovers lost payloads while %i more are on their way', async (onTheirWay) => {
    const { roomId, one, two, matchId } = await startMatch();
    const lost = 10;
    for (let seq = 1; seq <= lost; seq++) one.lock(matchId, seq);
    await two.next('session_payload', ({ seq }) => seq === lost);
    // Go back to the save from the start of the match, as after a crash.
    await runInDurableObject(roomStub(roomId), (_, ctx) => {
      const { data } = ctx.storage.sql.exec<{ data: string }>('SELECT data FROM room').one();
      const record = JSON.parse(data);
      Object.assign(record.match.latest.player1, { seq: 0, board: EMPTY_BOARD });
      record.match.undelivered.player2 = [];
      ctx.storage.sql.exec('UPDATE room SET data = ?', JSON.stringify(record));
    });
    await evictDurableObject(roomStub(roomId));

    const last = lost + onTheirWay;
    let asked = 0;
    // What docs/session-protocol.md tells a client to do.
    one.onMessage = (message) => {
      if (message.type !== 'resend') return;
      asked++;
      for (let seq = message.afterSeq + 1; seq <= last; seq++) one.lock(matchId, seq);
    };
    for (let seq = lost + 1; seq <= last; seq++) one.lock(matchId, seq);
    await two.next('session_payload', ({ seq }) => seq === last);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect({ closeCode: one.closeCode, asked }).toEqual({ closeCode: null, asked: 1 });
  });

  it('keeps the same garbage, on the server and for both players', async () => {
    const { roomId, one, two, matchId } = await startMatch({ one: FOUR_LINES, shapes: 'I' });
    one.lock(matchId, 1, UPRIGHT);
    await two.next('session_payload');
    // Without anything else to save, as in a crash right after it was sent.
    await evictDurableObject(roomStub(roomId));
    two.lock(matchId, 1, { ackSeq: 1 });
    expect((await one.next('session_payload')).enemyBoard).toBe(two.board);
    expect(two.board).toContain('X');
  });

  it('pauses when a restart drops the connections', async () => {
    const { roomId, one, two, matchId } = await startMatch();
    await evictDurableObject(roomStub(roomId), { webSockets: 'close' });
    const first = await TestClient.join(roomId, { token: one.token });
    const second = await TestClient.join(roomId, { token: two.token });
    first.send({ type: 'connection', status: 'connected' });
    second.send({ type: 'connection', status: 'connected' });
    expect((await first.state('playing')).matchId).toBe(matchId);
  });

  it('fails safely when the saved room is unusable', async () => {
    const { roomId, one } = await startMatch();
    await runInDurableObject(roomStub(roomId), (_, ctx) => {
      ctx.storage.sql.exec("UPDATE room SET data = '{}'");
    });
    await evictDurableObject(roomStub(roomId));
    one.send({ type: 'ready' });
    expect(await one.state('failed')).toMatchObject({ reason: 'restore_failed', winner: null });
    const late = await TestClient.open(roomId);
    late.send({ type: 'join', version: PROTOCOL_VERSION, name: 'Late' });
    expect((await late.next('error')).code).toBe('room_unavailable');
  });
});

describe('failures', () => {
  it('turns an unexpected error into a failed match', async () => {
    const { roomId, one, two, matchId } = await startMatch();
    await runInDurableObject(roomStub(roomId), (room) => {
      Object.assign(room, {
        topUpShapes: () => {
          throw new Error('test error');
        },
      });
    });
    one.lock(matchId, 1);
    expect(await two.state('failed')).toMatchObject({ reason: 'internal_error', winner: null });
  });

  it('tells players even if saving is broken', async () => {
    const { roomId, one, two, matchId } = await startMatch({ one: LOSING.rows, shapes: LOSING.shapes });
    await runInDurableObject(roomStub(roomId), (room) => {
      Object.assign(room, {
        save: () => {
          throw new Error('test error');
        },
      });
    });
    one.lock(matchId, 1, LOSING.move);
    // The result was already decided, so it stands.
    expect((await two.state('finished')).winner).toBe('player2');
    expect(await two.closed()).toBe(1011);
  });

  it('closes a connection that keeps sending bad messages', async () => {
    const { one } = await startMatch();
    for (let i = 0; i < 10; i++) one.send('not json');
    expect(await one.closed()).toBe(1008);
  });
});

describe('closing', () => {
  it('expires after 10 minutes of waiting, and the ID stops working', async () => {
    const roomId = await createRoom();
    const one = await TestClient.join(roomId);
    await advance(roomId, 9 * MINUTE);
    await alarm(roomId);
    await one.settle();
    expect(one.closeCode).toBeNull();
    await advance(roomId, MINUTE);
    await alarm(roomId);
    expect((await one.state('closed')).reason).toBe('expired');
    expect(await one.closed()).toBe(1000);
    const late = await TestClient.open(roomId);
    expect((await late.next('error')).code).toBe('room_not_found');
  });

  it('closes when everyone leaves', async () => {
    const roomId = await createRoom();
    const one = await TestClient.join(roomId);
    one.send({ type: 'leave' });
    await one.closed();
    const late = await TestClient.open(roomId);
    expect((await late.next('error')).code).toBe('room_not_found');
  });
});

it('never sends private data', async () => {
  const { roomId, one, two, matchId } = await startMatch();
  one.lock(matchId, 1);
  await two.next('session_payload');
  const secrets = await runInDurableObject(roomStub(roomId), (_, ctx) => {
    const { data } = ctx.storage.sql.exec<{ data: string }>('SELECT data FROM room').one();
    const { tokenHashes, match } = JSON.parse(data);
    return [...Object.values(tokenHashes), String(match.shapeRandom.state)] as string[];
  });
  const sent = JSON.stringify(two.received);
  for (const secret of [...secrets, one.token]) expect(sent).not.toContain(secret);
});
