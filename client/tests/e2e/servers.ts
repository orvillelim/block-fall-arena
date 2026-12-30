/** Runs the Worker with the built page, as it will be deployed. */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer().once('error', reject);
    server.listen(0, () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });

/** Free ports, so runs from two checkouts at once don't use each other's server. */
const PORT = await freePort();
/** For debugging tools. Wrangler's own choice can clash with another server that starts at the same moment. */
const INSPECTOR_PORT = await freePort();
export const SITE = `http://localhost:${PORT}/`;

const folder = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export const openBrowser = (): Promise<Browser> =>
  chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

/** Another way to the game server, for a player whose network can stop working. */
class Relay {
  private isCut = false;
  private readonly sockets = new Set<Socket>();
  private readonly server = createServer((player) => {
    this.add(player);
    // Without a network, nothing answers.
    if (this.isCut) return;
    const game = this.add(connect(PORT, 'localhost'));
    this.pass(player, game);
    this.pass(game, player);
  });

  static async start(): Promise<Relay> {
    const relay = new Relay();
    await new Promise<void>((resolve, reject) => {
      relay.server.once('error', reject).listen(0, resolve);
    });
    return relay;
  }

  get site(): string {
    return `http://localhost:${(this.server.address() as AddressInfo).port}/`;
  }

  /** Loses everything from now on. Connections stay open, so neither side is told. */
  cut(): void {
    this.isCut = true;
  }

  /** New connections work again. The old ones are gone. */
  restore(): void {
    this.closeAll();
    this.isCut = false;
  }

  async stop(): Promise<void> {
    const stopped = new Promise((resolve) => this.server.close(resolve));
    this.closeAll();
    await stopped;
  }

  private add(socket: Socket): Socket {
    this.sockets.add(socket);
    // A 'close' always follows, so there is nothing more to do here.
    socket.on('error', () => {});
    return socket.on('close', () => this.sockets.delete(socket));
  }

  private pass(from: Socket, to: Socket): void {
    from.on('data', (data) => {
      if (!this.isCut) to.write(data);
    });
    from.on('close', () => {
      if (!this.isCut) to.destroy();
    });
  }

  private closeAll(): void {
    for (const socket of this.sockets) socket.destroy();
  }
}

export class Servers {
  private gameServer: ChildProcess | null = null;

  private constructor(
    private readonly saved: string,
    readonly relay: Relay,
  ) {}

  static async start(): Promise<Servers> {
    const servers = new Servers(await mkdtemp(join(tmpdir(), 'arena-e2e-')), await Relay.start());
    await servers.startGameServer();
    return servers;
  }

  async startGameServer(): Promise<void> {
    const server = spawn(
      folder('../../../server/node_modules/.bin/wrangler'),
      [
        'dev',
        ...['--port', String(PORT), '--inspector-port', String(INSPECTOR_PORT)],
        ...['--persist-to', this.saved],
        // The page's address when it is opened through the relay.
        ...['--var', `ALLOWED_ORIGINS:${new URL(this.relay.site).origin}`],
      ],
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
    await this.relay.stop();
    await this.stopGameServer();
    await rm(this.saved, { recursive: true, force: true });
  }
}
