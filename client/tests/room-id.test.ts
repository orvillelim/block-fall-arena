// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoomId } from '../../shared/src/room-id';
import { parseRoomId, roomParam, roomUrl } from '../src/util';
import { FakeLocks } from './helpers/fakeLocks';
import { FakeSocket } from './helpers/fakeSocket';
import { player, roomState } from './helpers/session';

const SITE = 'http://localhost:3000/';

/** Text that must never be accepted as a room ID. */
const INVALID = [
  ['nothing', ''],
  ['only spaces', '      '],
  ['five letters', 'ABCDE'],
  ['seven letters', 'ABCDEFG'],
  ['digits', 'ABC123'],
  ['a space inside', 'ABC EF'],
  ['punctuation', 'ABC-EF'],
  ['accented letters', 'ÀBCDEF'],
  ['a letter that becomes two when capitalised', 'abcdß'],
  ['markup', '<b>abc'],
] as const;

/** Opens the app at an address, as if in a new tab. */
async function openApp(url = SITE): Promise<void> {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
  document.body.innerHTML = '<div id="app"></div>';
  vi.resetModules();
  await import('../src/app');
}

const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const roomShown = () => document.querySelector('.room-id .visually-hidden')?.textContent ?? null;
const error = () => find('#room-error').textContent;

function type(text: string): void {
  const input = find<HTMLInputElement>('#room-id');
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function join(text: string): void {
  type(text);
  find('.menu form').dispatchEvent(new Event('submit', { cancelable: true }));
}

const submit = () => find('form').dispatchEvent(new Event('submit', { cancelable: true }));
const sees = (selector: string) => vi.waitFor(() => expect(find(selector)).not.toBeNull());

/** The server gives the player a seat in an empty room. */
function seat(): void {
  FakeSocket.last.open();
  FakeSocket.last.receive({ type: 'joined', playerId: 'player1', token: 'secret', lastSeq: 0 });
  const players = { player1: player('Ana'), player2: null };
  FakeSocket.last.receive(roomState({ status: 'waiting', matchId: null, players }));
}

/** Clicks Create and waits for the lobby. */
async function create(): Promise<string> {
  find('.create').click();
  await sees('.loading');
  seat();
  await sees('.lobby');
  return roomShown()!;
}

/** Another browser has nothing saved. */
function useNewBrowser(): void {
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal('navigator', { clipboard: { writeText: copyLink }, locks: new FakeLocks() });
  FakeSocket.all = [];
}

let answer: () => Promise<Response>;
/** What the server says about a room before it is opened. */
let roomAnswer: () => Promise<Response>;
let copyLink: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>;
beforeEach(() => {
  copyLink = vi.fn(async () => {});
  useNewBrowser();
  vi.stubGlobal('WebSocket', FakeSocket);
  answer = async () => Response.json({ roomId: createRoomId() }, { status: 201 });
  roomAnswer = async () => Response.json({ roomId: 'ABCDEF' });
  vi.stubGlobal('fetch', (path: string) => (path === '/api/rooms' ? answer() : roomAnswer()));
});
afterEach(() => vi.unstubAllGlobals());

describe('room ID text', () => {
  it('is created as six letters, without ones that are easily misread', () => {
    for (let i = 0; i < 500; i++) {
      const id = createRoomId();
      expect(id).toMatch(/^[A-Z]{6}$/);
      expect(id).not.toMatch(/[ILO]/);
      expect(parseRoomId(id)).toBe(id);
    }
  });

  it('is different each time', () => {
    expect(new Set(Array.from({ length: 200 }, createRoomId)).size).toBe(200);
  });

  it.each([
    ['ABCDEF', 'ABCDEF'],
    ['abcdef', 'ABCDEF'],
    ['  aBcDeF ', 'ABCDEF'],
    ['ILOILO', 'ILOILO'],
  ])('accepts "%s"', (text, id) => expect(parseRoomId(text)).toBe(id));

  it.each(INVALID)('rejects %s', (_reason, text) => expect(parseRoomId(text)).toBeNull());

  it('goes into the link and comes back out', () => {
    const link = roomUrl('https://example.test/play/?old=1#top', 'ABCDEF');
    expect(link).toBe('https://example.test/play/?room=ABCDEF');
    expect(roomParam(link)).toBe('ABCDEF');
    expect(roomUrl(link, null)).toBe('https://example.test/play/');
    expect(roomParam('https://example.test/')).toBeNull();
  });
});

describe('creating a room', () => {
  it('shows the same ID in the lobby, the address and the invite link', async () => {
    await openApp();
    const id = await create();
    expect(parseRoomId(id)).toBe(id);
    expect(FakeSocket.last.url).toMatch(new RegExp(`/ws/${id}$`));
    expect(location.href).toBe(`${SITE}?room=${id}`);

    find('.invite-button').click();
    await vi.waitFor(() => expect(find('.invite-status').textContent).toContain('Link copied'));
    expect(copyLink).toHaveBeenCalledExactlyOnceWith(`${SITE}?room=${id}`);
  });

  it('shows the link to copy by hand when copying is blocked', async () => {
    copyLink.mockRejectedValue(new Error('blocked'));
    await openApp(`${SITE}?room=ABCDEF`);
    await sees('.join');
    submit();
    seat();
    const field = find<HTMLInputElement>('.invite-link');
    expect(field.hidden).toBe(true);
    find('.invite-button').click();
    await vi.waitFor(() => expect(field.hidden).toBe(false));
    expect(field.value).toBe(`${SITE}?room=ABCDEF`);
  });

  it('goes back to a clean menu after leaving', async () => {
    await openApp();
    await create();
    find('.leave').click();
    expect(find('.menu')).not.toBeNull();
    expect(location.href).toBe(SITE);
  });

  it('gives up the seat when the player uses the Back button', async () => {
    await openApp();
    await create();
    history.replaceState(null, '', SITE);
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(FakeSocket.last.sentOf('leave')).toHaveLength(1);
    expect(find('.menu')).not.toBeNull();
  });

  it.each([
    ['the server is too busy', async () => new Response(null, { status: 429 }), 'in a minute'],
    ['the server fails', async () => new Response(null, { status: 503 }), 'Try again'],
    ['there is no connection', () => Promise.reject(new TypeError('failed')), 'Can’t reach'],
  ])('explains when %s, and can be tried again', async (_reason, failure, text) => {
    await openApp();
    answer = failure;
    find('.create').click();
    expect(find<HTMLButtonElement>('.create').disabled).toBe(true);
    await vi.waitFor(() => expect(error()).toContain(text));
    expect(find<HTMLButtonElement>('.create').disabled).toBe(false);
    expect(location.href).toBe(SITE);
  });
});

describe('matching a room ID', () => {
  it('takes a friend to the same room by link or by typing the ID', async () => {
    await openApp();
    const id = await create();
    const link = location.href;

    // A friend gets to pick a name before joining.
    useNewBrowser();
    await openApp(link);
    await sees('.join');
    expect(roomShown()).toBe(id);
    expect(find('#username')).not.toBeNull();
    expect(FakeSocket.all).toHaveLength(0);
    submit();
    expect(FakeSocket.all).toHaveLength(1);
    expect(find('.loading')).not.toBeNull();
    seat();
    expect(find('.lobby')).not.toBeNull();

    useNewBrowser();
    await openApp();
    join(id.toLowerCase());
    await sees('.loading');
    expect(roomShown()).toBe(id);
    expect(location.href).toBe(link);
  });

  it('shows what is typed in capitals', async () => {
    await openApp();
    type('qkr');
    expect(find<HTMLInputElement>('#room-id').value).toBe('QKR');
  });

  // Typing capitalises straight away, so "ß" is already "SS" in the field.
  it.each(INVALID.filter(([, text]) => !text.includes('ß')))(
    'stays on the menu and explains when given %s',
    async (_reason, text) => {
      await openApp();
      join(text);
      expect(roomShown()).toBeNull();
      expect(error()).toContain('6 letters');
      expect(find('#room-id').getAttribute('aria-invalid')).toBe('true');
      expect(location.href).toBe(SITE);
    },
  );

  it('clears the message once the player types again', async () => {
    await openApp();
    join('ABC');
    type('ABCD');
    expect(error()).toBe('');
    expect(find('#room-id').getAttribute('aria-invalid')).toBe('false');
  });

  it.each(INVALID)('turns away an invite link with %s', async (_reason, text) => {
    await openApp(`${SITE}?room=${encodeURIComponent(text)}`);
    expect(roomShown()).toBeNull();
    expect(error()).toContain('invite link');
    expect(location.href).toBe(SITE);
  });
});

describe('opening a room', () => {
  const LINK = `${SITE}?room=ABCDEF`;
  const refuse = (status: number, code?: string) => async () => Response.json({ error: code }, { status });
  const PROBLEMS = [
    ['the room doesn’t exist', refuse(404, 'room_not_found'), 'doesn’t exist'],
    ['the room is full', refuse(409, 'room_full'), 'full'],
    ['the room has stopped working', refuse(409, 'room_unavailable'), 'stopped working'],
    ['there were too many tries', refuse(429), 'in a minute'],
    ['the server fails', async () => new Response('oops', { status: 503 }), 'Try again'],
    ['there is no connection', () => Promise.reject(new TypeError('failed')), 'Can’t reach'],
  ] as const;

  it.each(PROBLEMS)('goes from an invite link to the menu when %s', async (_reason, failure, text) => {
    let shown: string | null = null;
    roomAnswer = () => {
      shown = find('.loading [role=status]').textContent;
      return failure();
    };
    await openApp(LINK);
    await sees('.menu');
    expect(shown).toBe('Looking for room…');
    expect(error()).toContain(text);
    expect(location.href).toBe(SITE);
    expect(FakeSocket.all).toHaveLength(0);
  });

  it.each(PROBLEMS)('stays on the menu when %s, and can be tried again', async (_reason, failure, text) => {
    await openApp();
    const menu = find('.menu');
    const button = find<HTMLButtonElement>('.menu [type=submit]');
    roomAnswer = failure;
    join('ABCDEF');
    expect([button.textContent, button.disabled]).toEqual(['Checking…', true]);
    await vi.waitFor(() => expect(error()).toContain(text));
    await vi.waitFor(() => expect([button.textContent, button.disabled]).toEqual(['Join', false]));
    expect(find('.menu')).toBe(menu);
    expect(location.href).toBe(SITE);
    expect(FakeSocket.all).toHaveLength(0);
  });

  it('ignores the answer once the player has cancelled', async () => {
    let reply!: (response: Response) => void;
    const answered = new Promise<Response>((resolve) => (reply = resolve));
    const asked = vi.fn(() => answered);
    roomAnswer = asked;
    await openApp(LINK);
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    find('.cancel').click();
    reply(await refuse(404, 'room_not_found')());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(find('.menu')).not.toBeNull();
    expect(error()).toBe('');
  });

  it('takes the player back to their seat after the tab was closed, even if the room is full', async () => {
    await openApp();
    await create();
    const link = location.href;
    sessionStorage.clear();
    const { locks } = navigator as unknown as { locks: FakeLocks };
    await vi.waitFor(() => expect(locks.names).toHaveLength(1));
    locks.closeTab(...locks.names);
    roomAnswer = refuse(409, 'room_full');
    FakeSocket.all = [];
    await openApp(link);
    await vi.waitFor(() => expect(FakeSocket.all).toHaveLength(1));
    FakeSocket.last.open();
    expect(FakeSocket.last.sent[0]).toMatchObject({ type: 'join', token: 'secret' });
    expect(find('.lobby')).toBeNull();
  });

  it('says so when the connection is lost before the room opens', async () => {
    await openApp(LINK);
    await sees('.join');
    submit();
    expect(find('.loading [role=status]').textContent).toBe('Entering room…');
    FakeSocket.last.drop();
    expect(find('.loading [role=status]').textContent).toContain('Reconnecting');
    find('.cancel').click();
    expect(find('.menu')).not.toBeNull();
  });
});
