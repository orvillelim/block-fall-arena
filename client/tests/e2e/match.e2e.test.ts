import { chromium, type Browser } from 'playwright';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { garbageForLines } from '../../src/game/scoring';
import { Player, until } from './player';
import { Servers, SITE } from './servers';

let servers: Servers;
let browser: Browser;
let players: Player[] = [];

beforeAll(async () => {
  [servers, browser] = await Promise.all([
    Servers.start(),
    chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }),
  ]);
}, 60_000);
afterEach(async () => {
  await Promise.all(players.map((player) => player.close()));
  players = [];
});
afterAll(async () => {
  await browser?.close();
  await servers?.stop();
});

/** Ana creates a room, Ben follows her link, and both get ready. */
async function startMatch({ inOneBrowser = false } = {}): Promise<{ ana: Player; ben: Player }> {
  const ana = await Player.open(browser, SITE);
  players.push(ana);
  await ana.setName('Ana');
  await ana.click('Create game room');
  await ana.sees('Waiting for opponent…');

  const ben = await Player.open(browser, ana.page.url(), inOneBrowser ? ana : undefined);
  players.push(ben);
  await ben.setName('Ben');
  await ben.click('Join');
  await Promise.all([ana.sees('Ben'), ben.sees('Ana')]);
  await ana.click('Ready');
  await ana.sees('Waiting for Ben…');
  await ben.click('Ready');
  await Promise.all([ana.canPlay(), ben.canPlay()]);
  return { ana, ben };
}

const garbageRows = (board: string) => board.match(/.{10}/g)!.filter((row) => row.includes('X'));
const enemyBoardOf = (player: Player) => player.page.locator('.opponent .board').screenshot();

it('plays a match from the invite to a rematch', async () => {
  const { ana, ben } = await startMatch();
  const { matchId } = ana.state;

  // Ben sees Ana's piece move before it locks, and the shape after it.
  await until(() => ben.enemyPieces.length > 0, 'Ana’s piece');
  const before = await enemyBoardOf(ben);
  const { x } = ben.enemyPieces.at(-1)!;
  await ana.page.keyboard.press('ArrowLeft');
  await until(() => ben.enemyPieces.at(-1)!.x === x - 1, 'Ana’s move');
  await expect.poll(async () => (await enemyBoardOf(ben)).equals(before)).toBe(false);
  expect(ana.results).toEqual([]);
  const next = `Next shape: ${ana.state.nextShapes.queue[1]}`;
  await ben.page.locator('.opponent').getByLabel(next, { exact: true }).waitFor();
  await ana.page.locator('.you').getByLabel(next, { exact: true }).waitFor();
  await ana.page.keyboard.press('ArrowRight');

  // Ana stacks until one piece clears several lines.
  let attack = await ana.placePiece();
  while (attack.currentClearedLines < 2 && attack.seq < 40) attack = await ana.placePiece();
  expect(attack.currentClearedLines).toBeGreaterThanOrEqual(2);

  // Ben sees her score and board, and gets the garbage with his next piece.
  const news = await until(() => ben.received.find(({ seq }) => seq === attack.seq) ?? null, 'Ana’s result');
  expect(news.enemyBoard).toBe(attack.myBoard);
  await ben.page.locator('.opponent .score').getByText(attack.myScore.toLocaleString('en')).waitFor();
  await ben.page.locator('.garbage-bar').waitFor();
  await ben.placePiece();
  const rows = garbageRows(ben.results.at(-1)!.myBoard);
  expect(rows).toHaveLength(garbageForLines(attack.currentClearedLines));
  for (const row of rows) expect(row).toMatch(/^X*\.X*$/);
  await until(() => ana.received.at(-1)?.enemyBoard === ben.results.at(-1)!.myBoard, 'Ben’s board');

  // Ben reloads the page. Ana waits, and he goes on where he was.
  const last = ben.results.at(-1)!;
  await ben.page.reload();
  await ana.sees('Ben is away.');
  await Promise.all([ana.canPlay(), ben.canPlay()]);
  const placed = await ben.placePiece();
  expect(placed.seq).toBe(last.seq + 1);
  // The plan starts from the board before the reload, so a match means nothing was lost.
  expect(placed.myBoard).toBe(ben.plannedBoard);
  expect(ben.state.matchId).toBe(matchId);

  await ben.topOut();
  await Promise.all([ana.sees('You won'), ana.sees('Ben’s blocks reached the top.'), ben.sees('You lost')]);

  await ben.click('Play again');
  await ana.sees('Ben wants to play again.');
  await ana.click('Play again');
  await Promise.all([ana.canPlay(), ben.canPlay()]);
  expect(ana.state.matchId).not.toBe(matchId);
  expect(await ana.page.locator('.score').allTextContents()).toEqual(['0', '0']);
  expect((await ana.placePiece()).seq).toBe(1);

  await ana.click('Leave game');
  await ana.sees('Create game room');
  await ben.sees('Ana left the match.');
  expect([...ana.problems, ...ben.problems]).toEqual([]);
}, 120_000);

it('continues the match in a new tab after the old one was closed', async () => {
  const { ana, ben } = await startMatch();
  const { matchId } = ben.state;
  const { seq } = await ben.placePiece();
  await ben.reopenTab();
  await Promise.all([ana.canPlay(), ben.canPlay()]);
  const next = await ben.placePiece();
  expect(next).toMatchObject({ matchId, seq: seq + 1, myBoard: ben.plannedBoard });
  expect([...ana.problems, ...ben.problems]).toEqual([]);
}, 60_000);

it('keeps two windows in one browser apart, also when both reload', async () => {
  const { ana, ben } = await startMatch({ inOneBrowser: true });
  const pieces = [await ana.placePiece(), await ben.placePiece()];
  await Promise.all([ana.page.reload(), ben.page.reload()]);
  await Promise.all([ana.canPlay(), ben.canPlay()]);
  const names = [ana, ben].map((player) => player.page.locator('.you .player-name').textContent());
  expect(await Promise.all(names)).toEqual(['Ana', 'Ben']);
  expect([(await ana.placePiece()).seq, (await ben.placePiece()).seq]).toEqual(pieces.map(({ seq }) => seq + 1));
  expect([...ana.problems, ...ben.problems]).toEqual([]);
}, 60_000);

it('never opens the lobby of a room that doesn’t exist', async () => {
  const ana = await Player.open(browser, SITE);
  players.push(ana);
  // Notes every screen that opens, even for a moment.
  await ana.page.addInitScript(() => {
    const seen = ((window as unknown as { seen: string[] }).seen = []) as string[];
    new MutationObserver(() => {
      const name = document.querySelector('main')?.className;
      if (name && seen.at(-1) !== name) seen.push(name);
    }).observe(document, { childList: true, subtree: true });
  });
  const seen = () => ana.page.evaluate(() => (window as unknown as { seen: string[] }).seen);

  await ana.page.goto(`${SITE}?room=ZZZZZZ`);
  await ana.sees('That room doesn’t exist');
  expect(await seen()).toEqual(['loading', 'menu']);

  await ana.page.goto(SITE);
  await ana.page.getByLabel('Enter room ID').fill('ZZZZZZ');
  await ana.click('Join');
  await ana.sees('That room doesn’t exist');
  expect(await seen()).toEqual(['menu']);
}, 30_000);

it('survives a hidden tab and a server that restarts', async () => {
  const { ana, ben } = await startMatch();
  await ana.placePiece();

  const hide = (hidden: boolean) =>
    ben.page.evaluate((value) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await hide(true);
  await ana.sees('Ben is away.');
  const { seq } = ana.results.at(-1)!;
  await ana.page.keyboard.press('Space');
  await hide(false);
  await Promise.all([ana.canPlay(), ben.canPlay()]);
  // The key pressed during the pause did nothing.
  expect(ana.results.at(-1)!.seq).toBe(seq);

  // Two pieces the server hasn't saved yet are lost with it, and have to be sent again.
  const { matchId } = ana.state;
  await ana.placePiece();
  const last = await ana.placePiece();
  await servers.stopGameServer();
  await Promise.all([ana.sees('Reconnecting…'), ben.sees('Reconnecting…')]);
  await servers.startGameServer();
  await Promise.all([ana.canPlay(), ben.canPlay()]);
  expect(ana.state.matchId).toBe(matchId);
  const after = await ana.placePiece();
  expect(after.seq).toBe(last.seq + 1);
  await until(() => ben.received.at(-1)?.seq === after.seq, 'Ana’s next piece');
  expect(ben.received.at(-1)!.enemyBoard).toBe(after.myBoard);
  expect([...ana.problems, ...ben.problems]).toEqual([]);
}, 120_000);
