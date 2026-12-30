import { env, exports } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import worker from '../src/index';

const request = (path: string, init?: RequestInit) => exports.default.fetch(`https://game.test${path}`, init);

it('creates rooms with IDs the client accepts', async () => {
  const response = await request('/api/rooms', { method: 'POST' });
  expect(response.status).toBe(201);
  expect(((await response.json()) as { roomId: string }).roomId).toMatch(/^[A-Z]{6}$/);
});

it('allows the client’s site and refuses others', async () => {
  const from = (origin: string) => request('/api/rooms', { method: 'POST', headers: { Origin: origin } });
  const allowed = await from('http://localhost:5173');
  expect(allowed.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
  expect((await from('https://game.test')).status).toBe(201);
  expect((await from('https://other.test')).status).toBe(403);
});

it('only allows its own site once deployed', async () => {
  const from = (origin: string) =>
    worker.fetch(
      new Request('https://game.test/api/health', { headers: { Origin: origin } }) as Parameters<typeof worker.fetch>[0],
      { ...env, ALLOWED_ORIGINS: '' },
    );
  expect((await from('https://game.test')).status).toBe(200);
  expect((await from('http://localhost:5173')).status).toBe(403);
});

it.each([
  ['creating rooms', 10, '/api/rooms', { method: 'POST' }, 201],
  ['connecting', 60, '/ws/ABCDEF', { headers: { Upgrade: 'websocket' } }, 101],
] as const)('limits %s for each address', async (_what, limit, path, init, accepted) => {
  const from = async (address: string) => {
    const headers = { ...('headers' in init ? init.headers : {}), 'CF-Connecting-IP': address };
    const response = await request(path, { ...init, headers });
    response.webSocket?.accept();
    response.webSocket?.close();
    return response.status;
  };
  // A new minute can begin halfway, so this is enough to pass the limit on one side of it.
  const statuses: number[] = [];
  for (let i = 0; i < 2 * limit + 1; i++) statuses.push(await from('busy'));
  expect(statuses.slice(0, limit)).toEqual(Array(limit).fill(accepted));
  expect(statuses).toContain(429);
  expect(await from('someone else')).toBe(accepted);
});

it('refuses bad requests', async () => {
  expect((await request('/api/rooms')).status).toBe(405);
  expect((await request('/ws/ABCDEF')).status).toBe(426);
  expect((await request('/ws/nope', { headers: { Upgrade: 'websocket' } })).status).toBe(400);
  expect((await request('/other')).status).toBe(404);
});
