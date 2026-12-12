import { describe, expect, it, vi } from 'vitest';
import { decideMode, detectEnv, isSoftwareRenderer, qualityProfile, renderPolicy } from '../../src/room/gate';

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
    const loseContext = vi.fn();
    const getExtension = vi.fn((name: string) => name === 'WEBGL_lose_context' ? { loseContext } : null);
    const getContext = vi.fn(() => ({ getExtension }));
    const { win, createElement, matchMedia } = mockWindow(getContext, true, true);

    expect(detectEnv(win)).toEqual({ hasWebGL: true, saveData: true, reducedData: true });
    expect(createElement).toHaveBeenCalledExactlyOnceWith('canvas');
    expect(getContext.mock.calls).toEqual([['webgl2']]);
    expect(getExtension.mock.calls).toEqual([['WEBGL_debug_renderer_info'], ['WEBGL_lose_context']]);
    expect(loseContext).toHaveBeenCalledTimes(1);
    expect(matchMedia).toHaveBeenCalledExactlyOnceWith('(prefers-reduced-data: reduce)');
  });

  it('keeps WebGL 1-only devices in list mode', () => {
    const getContext = vi.fn((kind: string) => kind === 'webgl' ? {} : null);
    const { win } = mockWindow(getContext, false, false);

    expect(detectEnv(win)).toEqual({ hasWebGL: false, saveData: false, reducedData: false });
    expect(getContext.mock.calls).toEqual([['webgl2']]);
  });

  it('detects SwiftShader on the probe context before releasing it', () => {
    const getParameter = vi.fn(() => 'ANGLE (Google, SwiftShader Device (Subzero))');
    const loseContext = vi.fn(() => expect(getParameter).toHaveBeenCalledWith(0x9246));
    const getExtension = vi.fn((name: string) => name === 'WEBGL_debug_renderer_info'
      ? { UNMASKED_RENDERER_WEBGL: 0x9246 }
      : { loseContext });
    const { win } = mockWindow(() => ({ getExtension, getParameter }), false, false);

    expect(detectEnv(win)).toMatchObject({ hasWebGL: true, softwareRenderer: true });
    expect(loseContext).toHaveBeenCalledOnce();
  });

  it('reports WebGL as unavailable when the probe throws', () => {
    const getContext = vi.fn(() => { throw new Error('WebGL denied'); });
    const { win } = mockWindow(getContext, true, false);

    expect(detectEnv(win)).toEqual({ hasWebGL: false, saveData: true, reducedData: false });
    expect(getContext.mock.calls).toEqual([['webgl2']]);
  });

  it('handles unavailable WebGL and absent data preference APIs', () => {
    const getContext = vi.fn(() => null);
    const win = {
      document: { createElement: () => ({ getContext }) },
      navigator: {},
    } as unknown as Window;

    expect(detectEnv(win)).toEqual({ hasWebGL: false, saveData: false, reducedData: false });
    expect(getContext.mock.calls).toEqual([['webgl2']]);
  });
});

describe('software renderer policy', () => {
  it.each([
    ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) ...)', true],
    ['llvmpipe (LLVM 15.0.7, 256 bits)', true],
    ['Mesa Softpipe', true],
    ['Microsoft Basic Render Driver', true],
    ['Apple Software Renderer', true],
    ['Mesa Intel(R) UHD Graphics', false],
    ['Mali-G52', false],
    ['Adreno (TM) 610', false],
    ['Apple GPU', false],
    ['ANGLE (NVIDIA ...)', false],
    ['', false],
    [null, false],
    [undefined, false],
  ])('classifies %s as software=%s', (renderer, expected) => {
    expect(isSoftwareRenderer(renderer)).toBe(expected);
  });

  it.each([
    [{ hardwareConcurrency: 8 }, true, { pixelRatioMax: 1, shadows: false, antialias: false, onDemand: true }],
    [{ hardwareConcurrency: 4 }, true, { pixelRatioMax: 1, shadows: false, antialias: false, onDemand: true }],
    [{ hardwareConcurrency: 8 }, false, { pixelRatioMax: 2, shadows: true, antialias: true, onDemand: false }],
    [{ hardwareConcurrency: 4 }, false, { pixelRatioMax: 1.5, shadows: false, antialias: false, onDemand: false }],
  ])('uses the selected quality and scheduling policy for %j (software=%s)', (hardware, software, expected) => {
    expect(renderPolicy(hardware, software)).toEqual(expected);
  });
});

describe('qualityProfile', () => {
  it.each([
    [{ hardwareConcurrency: 4 }, { pixelRatioMax: 1.5, shadows: false }],
    [{ deviceMemory: 2 }, { pixelRatioMax: 1.5, shadows: false }],
    [{ hardwareConcurrency: 5 }, { pixelRatioMax: 2, shadows: true }],
    [{ deviceMemory: 5 }, { pixelRatioMax: 2, shadows: true }],
    [{ hardwareConcurrency: 8, deviceMemory: 8 }, { pixelRatioMax: 2, shadows: true }],
    [{}, { pixelRatioMax: 2, shadows: true }],
  ])('chooses a rendering profile for %j', (hardware, expected) => {
    expect(qualityProfile(hardware)).toEqual(expected);
  });
});
