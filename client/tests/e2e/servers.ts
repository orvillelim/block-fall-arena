/** Starts the real game server and the page, on ports that don't clash with a running `npm run dev`. */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const PAGE_PORT = 5199;
const GAME_PORT = 8799;
export const SITE = `http://localhost:${PAGE_PORT}/`;

const folder = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export class Servers {
  private gameServer: ChildProcess | null = null;

  private constructor(
    private readonly saved: string,
    private readonly closePage: () => Promise<void>,
  ) {}

  static async start(): Promise<Servers> {
    const page = await createServer({
      root: folder('../..'),
      logLevel: 'error',
      server: {
        port: PAGE_PORT,
        strictPort: true,
        proxy: {
          '/api': `http://localhost:${GAME_PORT}`,
          '/ws': { target: `ws://localhost:${GAME_PORT}`, ws: true },
        },
      },
    });
    await page.listen();
    const servers = new Servers(await mkdtemp(join(tmpdir(), 'arena-e2e-')), () => page.close());
    await servers.startGameServer();
    return servers;
  }

  async startGameServer(): Promise<void> {
    const server = spawn(
      folder('../../../server/node_modules/.bin/wrangler'),
      ['dev', '--port', String(GAME_PORT), '--persist-to', this.saved, '--var', `ALLOWED_ORIGINS:${SITE.slice(0, -1)}`],
      // In a group of its own, so the processes it starts can be stopped with it.
      { cwd: folder('../../../server'), stdio: 'ignore', detached: true },
    );
    this.gameServer = server;
    for (let i = 0; i < 150; i++) {
      const isUp = await fetch(`http://localhost:${GAME_PORT}/api/health`).then(({ ok }) => ok, () => false);
      if (isUp) return;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error('The game server did not start');
  }

  /** Stops it without warning, like a crash. Saved rooms are kept. */
  async stopGameServer(): Promise<void> {
    const server = this.gameServer;
    this.gameServer = null;
    if (!server || server.exitCode !== null) return;
    const stopped = new Promise((resolve) => server.once('exit', resolve));
    process.kill(-server.pid!, 'SIGKILL');
    await stopped;
  }

  async stop(): Promise<void> {
    await this.stopGameServer();
    await this.closePage();
    await rm(this.saved, { recursive: true, force: true });
  }
}
