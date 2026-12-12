import { describe, expect, it } from 'vitest';
import { themeScene } from '../../src/room/theme-scene';

const palette = [
  ['dark', '#05070f', '#f7d154'],
  ['light', '#f0f2f8', '#d4a800'],
  ['forest', '#0a1a0f', '#4ade80'],
  ['ocean', '#020b18', '#22d3ee'],
  ['sunset', '#0f0a05', '#f97316'],
] as const;

describe('themeScene', () => {
  it('uses a distinct sky and the site accent for every theme', () => {
    const skies = palette.map(([theme, sky, accent]) => {
      const scene = themeScene(theme);
      expect(scene.sky).toBe(sky);
      expect(scene.windowGlow).toBe(accent);
      return scene.sky;
    });
    expect(new Set(skies).size).toBe(palette.length);
  });

  it.each(['unknown', 'constructor'])('falls back to dark for %s', (unknown) => {
    expect(themeScene(unknown)).toEqual(themeScene('dark'));
  });

  it('uses six-digit hex colors throughout the scene', () => {
    for (const [theme] of palette) {
      const { sky, fog, ambient, key, windowGlow, floor, wall } = themeScene(theme);
      for (const color of [sky, fog, ambient.color, key.color, windowGlow, floor, wall]) {
        expect(color).toMatch(/^#[0-9a-f]{6}$/i);
      }
    }
  });

  it('uses a brighter key light in Daylight', () => {
    const intensity = themeScene('light').key.intensity;
    for (const [theme] of palette) {
      if (theme !== 'light') expect(intensity).toBeGreaterThan(themeScene(theme).key.intensity);
    }
  });
});
