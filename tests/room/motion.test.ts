import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { motionReduced, onMotionChange } from '../../src/room/motion';

let media: EventTarget & { matches: boolean };
const mediaQuery = '(prefers-reduced-motion: reduce)';
const cleanups: Array<() => void> = [];

beforeEach(() => {
  media = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal('matchMedia', vi.fn(() => media));
});

afterEach(() => {
  cleanups.splice(0).reverse().forEach((cleanup) => cleanup());
  for (const key of ['data-motion-preference', 'data-motion-state', 'data-effects-paused']) {
    document.documentElement.removeAttribute(key);
  }
  vi.unstubAllGlobals();
});

describe('motionReduced', () => {
  it('respects the system preference', () => {
    media.matches = true;

    expect(motionReduced(document, window)).toBe(true);
    expect(window.matchMedia).toHaveBeenCalledWith(mediaQuery);
  });

  it('respects an explicit pause', () => {
    document.documentElement.dataset.motionPreference = 'paused';

    expect(motionReduced()).toBe(true);
  });

  it('does not reduce motion for a temporary effects pause', () => {
    document.documentElement.dataset.effectsPaused = 'true';

    expect(motionReduced()).toBe(false);
  });
});

describe('onMotionChange', () => {
  it('reports changes to the motion attributes and ignores a temporary effects pause', async () => {
    const notify = vi.fn();
    cleanups.push(onMotionChange(notify));

    document.documentElement.dataset.effectsPaused = 'true';
    await Promise.resolve();
    expect(notify).not.toHaveBeenCalled();

    document.documentElement.dataset.motionPreference = 'paused';
    await Promise.resolve();
    expect(notify.mock.calls).toEqual([[true]]);

    document.documentElement.dataset.motionState = 'paused';
    await Promise.resolve();
    expect(notify.mock.calls).toEqual([[true], [true]]);
  });

  it('reports system preference changes and stops observing both sources on cleanup', async () => {
    const notify = vi.fn();
    const cleanup = onMotionChange(notify, document, window);
    cleanups.push(cleanup);

    media.matches = true;
    media.dispatchEvent(new Event('change'));
    expect(notify.mock.calls).toEqual([[true]]);

    cleanup();
    media.matches = false;
    media.dispatchEvent(new Event('change'));
    document.documentElement.dataset.motionPreference = 'paused';
    await Promise.resolve();
    expect(notify.mock.calls).toEqual([[true]]);
  });
});
