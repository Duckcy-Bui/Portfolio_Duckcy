import { describe, expect, it, vi } from 'vitest';
import { decideMode, detectEnv, qualityProfile } from '../../src/room/gate';

describe('decideMode', () => {
  it.each([
    [{ hasWebGL: true, saveData: false, reducedData: false }, 'three'],
    [{ hasWebGL: false, saveData: false, reducedData: false }, 'list'],
    [{ hasWebGL: true, saveData: true, reducedData: false }, 'list'],
    [{ hasWebGL: true, saveData: false, reducedData: true }, 'list'],
  ])('chooses the room mode for %j', (env, expected) => {
    expect(decideMode(env)).toBe(expected);
  });
});

describe('detectEnv', () => {
  const mockWindow = (getContext: (kind: string) => object | null, saveData: boolean, reducedData: boolean) => {
    const createElement = vi.fn(() => ({ getContext }));
    const matchMedia = vi.fn(() => ({ matches: reducedData }));
    const win = {
      document: { createElement },
      navigator: { connection: { saveData } },
      matchMedia,
    } as unknown as Window;
    return { win, createElement, matchMedia };
  };

  it('uses WebGL 2 and reads both data preferences from the supplied window', () => {
    const getContext = vi.fn(() => ({}));
    const { win, createElement, matchMedia } = mockWindow(getContext, true, true);

    expect(detectEnv(win)).toEqual({ hasWebGL: true, saveData: true, reducedData: true });
    expect(createElement).toHaveBeenCalledExactlyOnceWith('canvas');
    expect(getContext.mock.calls).toEqual([['webgl2']]);
    expect(matchMedia).toHaveBeenCalledExactlyOnceWith('(prefers-reduced-data: reduce)');
  });

  it('tries WebGL 1 if WebGL 2 is unavailable', () => {
    const getContext = vi.fn((kind: string) => kind === 'webgl' ? {} : null);
    const { win } = mockWindow(getContext, false, false);

    expect(detectEnv(win)).toEqual({ hasWebGL: true, saveData: false, reducedData: false });
    expect(getContext.mock.calls).toEqual([['webgl2'], ['webgl']]);
  });

  it('handles unavailable WebGL and absent data preference APIs', () => {
    const getContext = vi.fn(() => null);
    const win = {
      document: { createElement: () => ({ getContext }) },
      navigator: {},
    } as unknown as Window;

    expect(detectEnv(win)).toEqual({ hasWebGL: false, saveData: false, reducedData: false });
    expect(getContext.mock.calls).toEqual([['webgl2'], ['webgl']]);
  });
});

describe('qualityProfile', () => {
  it.each([
    [{ hardwareConcurrency: 4 }, { pixelRatioMax: 1.5, shadows: false }],
    [{ deviceMemory: 2 }, { pixelRatioMax: 1.5, shadows: false }],
    [{ hardwareConcurrency: 8, deviceMemory: 8 }, { pixelRatioMax: 2, shadows: true }],
    [{}, { pixelRatioMax: 2, shadows: true }],
  ])('chooses a rendering profile for %j', (hardware, expected) => {
    expect(qualityProfile(hardware)).toEqual(expected);
  });
});
