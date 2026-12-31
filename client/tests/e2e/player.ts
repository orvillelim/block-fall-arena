/** A player in a real browser, who plays with the keyboard. */
import type { Browser, Page } from 'playwright';
import { boardFromText, boardToText, settlePiece } from '../../../shared/src/game/grid';
import { pointsForLines } from '../../../shared/src/game/scoring';
import type { FallingPiece, PieceLocked, SessionPayload } from '../../../shared/src/protocol';
import type { GameRoomState } from '../../../shared/src/room-state';
import type { Action } from '../../src/game/main';
import { planPiece } from './plan';
import { SITE } from './servers';

const EMPTY_BOARD = '.'.repeat(200);
const KEYS: Partial<Record<Action, string>> = {
  rotateClockwise: 'ArrowUp',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  hardDrop: 'Space',
};

/** What a locked piece led to, worked out here from the messages alone. The server has to agree. */
export interface Result {
  matchId: string;
  seq: number;
  /** The enemy's pieces whose garbage is on the board. */
  ackSeq: number;
  clearedLines: number;
  score: number;
  board: string;
}

export class Player {
  /** Everything that went over the player's connection, read from the browser. */
  state!: GameRoomState;
  private allResults: Result[] = [];
  received: SessionPayload[] = [];
  /** Where the enemy's falling piece was, each time that arrived. */
  enemyPieces: FallingPiece[] = [];
  /** Times the match started or resumed, and how many of those the test has waited for. */
  private starts = 0;
  private startsSeen = 0;
  /** What the last placed piece should have led to, without garbage. */
  plannedBoard = '';
  readonly problems: string[] = [];

  private constructor(public page: Page) {
    this.watch(page);
  }

  private watch(page: Page): void {
    page.on('pageerror', (error) => this.problems.push(error.message));
    page.on('console', (message) => {
      if (message.text().includes('Content Security Policy')) this.problems.push(message.text());
    });
    page.on('websocket', (socket) => {
      const read = (data: string | Buffer, own: boolean) => {
        const text = String(data);
        if (!text.startsWith('{')) return;
        const message = JSON.parse(text);
        if (message.type === 'game_room_state') {
          if (message.status === 'playing' && this.state?.status !== 'playing') this.starts++;
          this.state = message;
        }
        if (message.type === 'error') this.problems.push(message.code);
        if (message.type === 'falling_piece' && !own) this.enemyPieces.push(message);
        if (message.type === 'piece_locked') this.replay(message);
        if (message.type === 'session_payload') this.receive(message);
      };
      socket.on('framesent', ({ payload }) => read(payload, true));
      socket.on('framereceived', ({ payload }) => read(payload, false));
    });
  }

  /** The server sends payloads again when it isn't sure they arrived. */
  private receive(payload: SessionPayload): void {
    if (!this.received.some(({ matchId, seq }) => matchId === payload.matchId && seq === payload.seq)) {
      this.received.push(payload);
    }
  }

  private replay({ matchId, seq, ackSeq, rotation, x, y }: PieceLocked): void {
    const last = this.results.at(-1);
    // Sent again after a reconnect.
    if (last && seq <= last.seq) return;
    const { startIndex, queue } = this.state.nextShapes;
    const landedSeq = last?.ackSeq ?? 0;
    const garbage = this.received.flatMap((payload) =>
      payload.matchId === matchId && payload.seq > landedSeq && payload.seq <= ackSeq ? payload.garbage : [],
    );
    const shape = queue[seq - 1 - startIndex];
    const { grid, clear } = settlePiece(boardFromText(last?.board ?? EMPTY_BOARD), { shape, rotation, x, y }, garbage);
    const clearedLines = clear?.clearedRows.length ?? 0;
    const score = (last?.score ?? 0) + pointsForLines(clearedLines);
    this.allResults.push({ matchId, seq, ackSeq, clearedLines, score, board: boardToText(grid) });
  }

  static async open(browser: Browser, url: string): Promise<Player> {
    // Each context has its own storage, like a separate computer.
    const context = await browser.newContext({ viewport: { width: 1100, height: 800 } });
    const player = new Player(await context.newPage());
    await player.page.goto(url);
    return player;
  }

  /** Opens the same address in a new tab, and goes on there. The old tab may be closed already. */
  async openTab(): Promise<void> {
    const url = this.page.url();
    this.page = await this.page.context().newPage();
    this.watch(this.page);
    await this.page.goto(url);
  }

  async setName(name: string): Promise<void> {
    await this.page.getByLabel('Your name').fill(name);
  }

  click(button: string): Promise<void> {
    return this.page.getByRole('button', { name: button, exact: true }).click();
  }

  sees(text: string | RegExp, timeout = 10_000): Promise<void> {
    return this.page.getByText(text).first().waitFor({ timeout });
  }

  /** Waits for the match to start or resume, once for each time that happens. */
  async canPlay(): Promise<void> {
    await until(() => this.starts > this.startsSeen, 'the match to start', 20_000);
    this.startsSeen = this.starts;
    // Drawing without a graphics card is slow to begin, so the countdown itself may never be seen.
    await new Promise((resolve) => setTimeout(resolve, this.state.startsInMs ?? 0));
    await this.page.waitForFunction(() => document.querySelector('.countdown')?.textContent === '');
  }

  /** The player's own pieces in the current match. */
  get results(): Result[] {
    return this.allResults.filter(({ matchId }) => matchId === this.state.matchId);
  }

  /** Locks one piece where it helps most, and returns what it led to. */
  async placePiece(): Promise<Result> {
    const last = this.results.at(-1);
    const seq = last?.seq ?? 0;
    // The test plays faster than the server can add shapes, and keys do nothing until the page has one.
    await until(() => shapesLeft(this.state, seq) > 7, 'more shapes');
    const { startIndex, queue } = this.state.nextShapes;
    const { actions, board } = planPiece(last?.board ?? EMPTY_BOARD, queue[seq - startIndex]);
    this.plannedBoard = board;
    for (const action of actions) await this.page.keyboard.press(KEYS[action]!);
    return until(() => this.results.find((result) => result.seq === seq + 1) ?? null, `piece ${seq + 1} to lock`);
  }

  /** Drops pieces in the middle until the stack reaches the top. */
  async topOut(): Promise<void> {
    for (let i = 0; i < 40 && this.state.status === 'playing'; i++) {
      await this.page.keyboard.press('Space');
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
  }
}

/** Ana creates a room, and Ben follows her link. `benSite` is where he reaches the game. */
export async function openLobby(browser: Browser, benSite = SITE): Promise<{ ana: Player; ben: Player }> {
  const ana = await Player.open(browser, SITE);
  await ana.setName('Ana');
  await ana.click('Create game room');
  await ana.sees('Waiting for opponent…');

  const ben = await Player.open(browser, ana.page.url().replace(SITE, benSite));
  await ben.setName('Ben');
  await ben.click('Join');
  await Promise.all([ana.sees('Ben'), ben.sees('Ana')]);
  return { ana, ben };
}

/** The same, and then both get ready. */
export async function startMatch(browser: Browser, benSite?: string): Promise<{ ana: Player; ben: Player }> {
  const { ana, ben } = await openLobby(browser, benSite);
  await ana.click('Ready');
  await ana.sees('Waiting for Ben…');
  await ben.click('Ready');
  await Promise.all([ana.canPlay(), ben.canPlay()]);
  return { ana, ben };
}

const shapesLeft = ({ nextShapes }: GameRoomState, seq: number) =>
  nextShapes.startIndex + nextShapes.queue.length - seq;

export async function until<T>(get: () => T | null | false, what: string, timeoutMs = 5000): Promise<T> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const value = get();
    if (value !== null && value !== false) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${what}`);
}
