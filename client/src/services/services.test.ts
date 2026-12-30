import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRoomId, parseRoomId, roomParam, roomUrl } from './room';
import { generateUsername, loadUsername, MAX_USERNAME_LENGTH, parseUsername, saveUsername } from './username';

afterEach(() => vi.unstubAllGlobals());

describe('room', () => {
  it('creates valid IDs without easily misread letters', () => {
    for (let i = 0; i < 500; i++) {
      const id = createRoomId();
      expect(parseRoomId(id)).toBe(id);
      expect(id).not.toMatch(/[ILO]/);
    }
  });

  it('accepts any six letters in either case', () => {
    expect(parseRoomId(' abcilo ')).toBe('ABCILO');
    for (const bad of ['', 'ABCDE', 'ABCDEFG', 'ABC123', 'ABC EF']) expect(parseRoomId(bad)).toBeNull();
  });

  it('puts the room in the link and reads it back', () => {
    const link = roomUrl('https://example.test/play/?old=1#top', 'ABCDEF');
    expect(link).toBe('https://example.test/play/?room=ABCDEF');
    expect(roomParam(link)).toBe('ABCDEF');
    expect(roomUrl(link, null)).toBe('https://example.test/play/');
    expect(roomParam('https://example.test/')).toBeNull();
  });
});

describe('username', () => {
  it('generates names that are valid', () => {
    for (let i = 0; i < 500; i++) {
      const name = generateUsername();
      expect(parseUsername(name)).toBe(name);
    }
  });

  it('tidies spaces and rejects empty or long names', () => {
    expect(parseUsername('  Ana   B ')).toBe('Ana B');
    expect(parseUsername('   ')).toBeNull();
    expect(parseUsername('x'.repeat(MAX_USERNAME_LENGTH + 1))).toBeNull();
  });

  it('keeps the same name between visits', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    });
    const first = loadUsername();
    expect(loadUsername()).toBe(first);
    saveUsername('Ana');
    expect(loadUsername()).toBe('Ana');
  });

  it('still gives a name when storage is blocked', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
    expect(parseUsername(loadUsername())).not.toBeNull();
  });
});
