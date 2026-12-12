import { describe, expect, it, vi } from 'vitest';
import { markIntroSeen, shouldPlayIntro } from '../../src/room/intro';

const key = 'room-intro-seen';

function storage(initial: string | null = null): Storage {
  let value = initial;
  return {
    length: 0,
    clear: () => { value = null; },
    getItem: vi.fn(() => value),
    key: () => null,
    removeItem: () => { value = null; },
    setItem: vi.fn((_key, next) => { value = next; }),
  };
}

describe('first-visit room intro', () => {
  it.each([
    [null, false, true],
    ['1', false, false],
    ['', false, false],
    [null, true, false],
  ] as const)('checks the seen key %j and reduced motion %s', (seen, reduced, expected) => {
    const local = storage(seen);
    expect(shouldPlayIntro(local, reduced)).toBe(expected);
    if (reduced) expect(local.getItem).not.toHaveBeenCalled();
    else expect(local.getItem).toHaveBeenCalledWith(key);
    expect(local.setItem).not.toHaveBeenCalled();
  });

  it('stores the seen key and never plays again for the same storage', () => {
    const local = storage();
    markIntroSeen(local);
    expect(local.getItem(key)).toBe('1');
    expect(shouldPlayIntro(local, false)).toBe(false);
  });

  it('treats denied reads as already seen and absorbs denied writes', () => {
    const local = storage();
    const blocked = () => { throw new DOMException('Blocked', 'SecurityError'); };
    vi.mocked(local.getItem).mockImplementation(blocked);
    vi.mocked(local.setItem).mockImplementation(blocked);
    expect(shouldPlayIntro(local, false)).toBe(false);
    expect(() => markIntroSeen(local)).not.toThrow();
  });
});
