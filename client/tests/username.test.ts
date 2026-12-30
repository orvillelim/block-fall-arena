import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_NAME_LENGTH } from '../../shared/src/protocol';
import { generateUsername, loadUsername, parseUsername, saveUsername } from '../src/services/username';

afterEach(() => vi.unstubAllGlobals());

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
    expect(parseUsername('x'.repeat(MAX_NAME_LENGTH + 1))).toBeNull();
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
