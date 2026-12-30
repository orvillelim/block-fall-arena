import type { Browser } from 'playwright';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { openLobby, Player, startMatch, until } from './player';
import { openBrowser, Servers } from './servers';

let servers: Servers;
let browser: Browser;

beforeAll(async () => {
  [servers, browser] = await Promise.all([Servers.start(), openBrowser()]);
}, 60_000);
afterEach(async () => {
  await Promise.all(browser.contexts().map((context) => context.close()));
  servers.relay.restore();
});
afterAll(async () => {
  await browser?.close();
  await servers?.stop();
});

const scoreOf = (player: Player, side: 'you' | 'opponent') => player.page.locator(`.${side} .score`).textContent();

it('loses no piece when a player’s network stops working', async () => {
  const { ana, ben } = await startMatch(browser, servers.relay.site);
  const { matchId } = ana.state;
  await Promise.all([ana.placePiece(), ben.placePiece()]);
  await until(() => ana.received.length === 1 && ben.received.length === 1, 'the first pieces');

  // Both play on, because nobody can tell yet.
  servers.relay.cut();
  await Promise.all([ana, ben].map(async (player) => {
    await player.placePiece();
    await player.placePiece();
  }));
  await Promise.all([ana.sees('Ben is away.', 15_000), ben.sees('Reconnecting…', 15_000)]);
  expect([ana.received.length, ben.received.length]).toEqual([1, 1]);

  servers.relay.restore();
  await Promise.all([ana.canPlay(), ben.canPlay()]);
  for (const [player, enemy] of [[ana, ben], [ben, ana]]) {
    const last = enemy.results.at(-1)!;
    await until(() => player.received.at(-1)?.seq === last.seq, 'the missed pieces');
    expect(player.received.at(-1)!.enemyBoard).toBe(last.myBoard);
    await expect.poll(() => scoreOf(player, 'opponent')).toBe(await scoreOf(enemy, 'you'));
  }

  const next = await ben.placePiece();
  expect(next).toMatchObject({ matchId, seq: 4, myBoard: ben.plannedBoard });
  await until(() => ana.received.at(-1)?.seq === 4, 'Ben’s next piece');
  expect([...ana.problems, ...ben.problems]).toEqual([]);
}, 60_000);

it('starts the match when a player who was ready comes back to the lobby', async () => {
  const { ana, ben } = await openLobby(browser);
  await ben.click('Ready');
  await ana.page.locator('.opponent').getByText('Ready', { exact: true }).waitFor();
  await ben.page.close();
  await ana.sees('Away');
  await ana.click('Ready');
  await ana.sees('Waiting for Ben…');

  // Nobody asks for his name again.
  await ben.openTab();
  await Promise.all([ana.canPlay(), ben.canPlay()]);
  expect((await ben.placePiece()).seq).toBe(1);
  expect([...ana.problems, ...ben.problems]).toEqual([]);
}, 60_000);

it('starts the next match from nothing when a player who wanted it comes back', async () => {
  const { ana, ben } = await startMatch(browser);
  const { matchId } = ben.state;
  await ana.placePiece();
  await ben.topOut();
  await ben.click('Play again');
  await ana.sees('Ben wants to play again.');
  await ben.page.close();
  await until(() => ana.state.players.player2?.connection === 'disconnected', 'Ben to be away');
  await ana.click('Play again');
  await ana.sees('Waiting for Ben…');

  await ben.openTab();
  await Promise.all([ana.canPlay(), ben.canPlay()]);
  expect(ben.state.matchId).not.toBe(matchId);
  for (const player of [ana, ben]) {
    expect(await player.page.locator('.score').allTextContents()).toEqual(['0', '0']);
    // The plan starts from an empty board, so a match means nothing was left from before.
    expect(await player.placePiece()).toMatchObject({ seq: 1, myBoard: player.plannedBoard });
  }
  expect([...ana.problems, ...ben.problems]).toEqual([]);
}, 60_000);

it('moves the match to a second tab, and tells the first one', async () => {
  const { ana, ben } = await startMatch(browser);
  const { matchId } = ben.state;
  const { seq } = await ben.placePiece();
  const oldTab = ben.page;
  await ben.openTab();
  await oldTab.getByText('You opened this room in another tab.').waitFor();
  await Promise.all([ana.canPlay(), ben.canPlay()]);
  expect(await ben.placePiece()).toMatchObject({ matchId, seq: seq + 1, myBoard: ben.plannedBoard });
  expect([...ana.problems, ...ben.problems]).toEqual([]);
}, 60_000);

it('turns away a third player', async () => {
  const { ana, ben } = await openLobby(browser);
  const cleo = await Player.open(browser, ana.page.url());
  await cleo.sees('That room is full');
  await cleo.sees('Create game room');
  expect([...ana.problems, ...ben.problems, ...cleo.problems]).toEqual([]);
}, 30_000);
