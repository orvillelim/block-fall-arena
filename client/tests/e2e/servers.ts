/** Runs the Worker with the built page, as it will be deployed. */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** A free port, so runs from two checkouts at once don't use each other's server. */
const PORT = await new Promise<number>((resolve, reject) => {
  const server = createServer().once('error', reject);
  server.listen(0, () => {
    const { port } = server.address() as AddressInfo;
    server.close(() => resolve(port));
  });
});
export const SITE = `http://localhost:${PORT}/`;

const folder = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export class Servers {
  private gameServer: ChildProcess | null = null;

  private constructor(private readonly saved: string) {}

  static async start(): Promise<Servers> {
    const servers = new Servers(await mkdtemp(join(tmpdir(), 'arena-e2e-')));
    await servers.startGameServer();
    return servers;
  }

  async startGameServer(): Promise<void> {
    const server = spawn(
      folder('../../../server/node_modules/.bin/wrangler'),
      ['dev', '--port', String(PORT), '--persist-to', this.saved],
      // In a group of its own, so the processes it starts can be stopped with it.
      { cwd: folder('../../../server'), stdio: 'ignore', detached: true },
    );
    this.gameServer = server;
    for (let i = 0; i < 150; i++) {
      const isUp = await fetch(`${SITE}api/health`).then(({ ok }) => ok, () => false);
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
    await rm(this.saved, { recursive: true, force: true });
  }
}
