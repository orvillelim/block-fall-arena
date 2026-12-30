import { exports } from 'cloudflare:workers';
import { expect, it } from 'vitest';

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

it('refuses bad requests', async () => {
  expect((await request('/api/rooms')).status).toBe(405);
  expect((await request('/ws/ABCDEF')).status).toBe(426);
  expect((await request('/ws/nope', { headers: { Upgrade: 'websocket' } })).status).toBe(400);
  expect((await request('/other')).status).toBe(404);
});
