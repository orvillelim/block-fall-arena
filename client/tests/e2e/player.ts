/** A player in a real browser, who plays with the keyboard. */
import type { Browser, Page } from 'playwright';
import type { FallingPiece, IncomingPayload, OutgoingPayload } from '../../../shared/src/protocol';
import type { GameRoomState } from '../../../shared/src/room-state';
import type { Action } from '../../src/game/main';
import { planPiece } from './plan';

const EMPTY_BOARD = '.'.repeat(200);
const KEYS: Partial<Record<Action, string>> = {
  rotateClockwise: 'ArrowUp',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  hardDrop: 'Space',
};

export class Player {
  /** Everything that went over the player's connection, read from the browser. */
  state!: GameRoomState;
  sent: OutgoingPayload[] = [];
  received: IncomingPayload[] = [];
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
        if (message.type !== 'session_payload') return;
        if (own) this.sent.push(message);
        else this.received.push(message);
      };
      socket.on('framesent', ({ payload }) => read(payload, true));
      socket.on('framereceived', ({ payload }) => read(payload, false));
    });
  }

  static async open(browser: Browser, url: string): Promise<Player> {
    // Each context has its own storage, like a separate computer.
    const context = await browser.newContext({ viewport: { width: 1100, height: 800 } });
    const player = new Player(await context.newPage());
    await player.page.goto(url);
    return player;
  }

  /** Closes the tab, and opens the same address in a new one. */
  async reopenTab(): Promise<void> {
    const url = this.page.url();
    const context = this.page.context();
    await this.page.close();
    this.page = await context.newPage();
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

  /** The player's payloads in the current match. */
  get results(): OutgoingPayload[] {
    return this.sent.filter(({ matchId }) => matchId === this.state.matchId);
  }

  /** Locks one piece where it helps most, and returns what was sent to the enemy. */
  async placePiece(): Promise<OutgoingPayload> {
    const last = this.results.at(-1);
    const seq = last?.seq ?? 0;
    // The test plays faster than the server can add shapes, and keys do nothing until the page has one.
    await until(() => shapesLeft(this.state, seq) > 7, 'more shapes');
    const { startIndex, queue } = this.state.nextShapes;
    const { actions, board } = planPiece(last?.myBoard ?? EMPTY_BOARD, queue[seq - startIndex]);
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

  close(): Promise<void> {
    return this.page.context().close();
  }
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
