import { createRoomId, isRoomId } from '../../shared/src/room-id';

export { GameRoom } from './game-room';

const CREATE_ATTEMPTS = 5;

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    if (origin !== null && !isAllowedOrigin(origin, url, env.ALLOWED_ORIGINS)) {
      return Response.json({ error: 'origin_not_allowed' }, { status: 403 });
    }

    if (url.pathname === '/api/health') return Response.json({ ok: true });
    if (url.pathname === '/api/rooms') return withCors(await createRoom(request, env), origin);
    if (url.pathname.startsWith('/api/rooms/')) return checkRoom(request, env, url.pathname.slice('/api/rooms/'.length));
    if (url.pathname.startsWith('/ws/')) return connect(request, env, url.pathname.slice('/ws/'.length));
    return Response.json({ error: 'not_found' }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;

async function createRoom(request: Request, env: Env): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204 });
  if (request.method !== 'POST') return Response.json({ error: 'method_not_allowed' }, { status: 405 });
  if (!(await isWithin(env.ROOM_LIMIT, request))) return tooManyRequests();

  // IDs are short enough to type, so a new one can already be in use.
  for (let i = 0; i < CREATE_ATTEMPTS; i++) {
    const roomId = createRoomId();
    if (await env.GAME_ROOM.getByName(roomId).create(roomId)) {
      return Response.json({ roomId }, { status: 201 });
    }
  }
  return Response.json({ error: 'try_again' }, { status: 503 });
}

/** Whether a new player can join, so the client can tell them before opening the room. */
async function checkRoom(request: Request, env: Env, roomId: string): Promise<Response> {
  if (request.method !== 'GET') return Response.json({ error: 'method_not_allowed' }, { status: 405 });
  if (!isRoomId(roomId)) return Response.json({ error: 'bad_room_id' }, { status: 400 });
  if (!(await isWithin(env.CONNECT_LIMIT, request))) return tooManyRequests();
  const error = await env.GAME_ROOM.getByName(roomId).refusal();
  const headers = { 'Cache-Control': 'no-store' };
  if (error === null) return Response.json({ roomId }, { headers });
  return Response.json({ error }, { status: error === 'room_not_found' ? 404 : 409, headers });
}

async function connect(request: Request, env: Env, roomId: string): Promise<Response> {
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
    return Response.json({ error: 'websocket_required' }, { status: 426 });
  }
  if (!isRoomId(roomId)) return Response.json({ error: 'bad_room_id' }, { status: 400 });
  // Also slows down guessing room IDs.
  if (!(await isWithin(env.CONNECT_LIMIT, request))) return tooManyRequests();
  return env.GAME_ROOM.getByName(roomId).fetch(request);
}

/** Checked before any room is reached, so a flood of requests can't wake up rooms. */
async function isWithin(limit: RateLimit, request: Request): Promise<boolean> {
  const { success } = await limit.limit({ key: request.headers.get('CF-Connecting-IP') ?? 'unknown' });
  return success;
}

function tooManyRequests(): Response {
  return Response.json({ error: 'too_many_requests' }, { status: 429, headers: { 'Retry-After': '60' } });
}

/** Browsers always send Origin on WebSockets, so this stops other sites using a visitor's browser. */
function isAllowedOrigin(origin: string, url: URL, allowed: string): boolean {
  return origin === url.origin || allowed.split(',').some((item) => item.trim() === origin);
}

function withCors(response: Response, origin: string | null): Response {
  if (origin === null) return response;
  response.headers.set('Access-Control-Allow-Origin', origin);
  response.headers.set('Access-Control-Allow-Methods', 'POST');
  response.headers.set('Vary', 'Origin');
  return response;
}
