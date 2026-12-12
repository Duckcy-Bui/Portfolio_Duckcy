import { readFileSync } from 'node:fs';
import { BoxGeometry, Color, Group, Mesh, MeshStandardMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { getObject } from '../../src/room/registry';
import { applyThemeScene, createScene, disposeScene, replaceRoomModel, WINDOW_PANE_NAME } from '../../src/room/scene';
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

  it('keeps the fixed pane after the actual lamp GLB without a pane swaps in', () => {
    const bytes = readFileSync('src/room/models/theme-lamp.glb');
    expect(bytes.toString('ascii', 0, 4)).toBe('glTF');
    const json = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
    const model = new Group();
    for (const { name, mesh } of json.nodes) {
      if (mesh === undefined) continue;
      const node = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial());
      node.name = name ?? '';
      model.add(node);
    }
    expect(model.children.length).toBeGreaterThan(0);
    expect(model.getObjectByName(WINDOW_PANE_NAME)).toBeUndefined();
    const initial = themeScene('dark');
    const parts = createScene({ theme: initial, quality: { shadows: false, pixelRatioMax: 1.5 } });
    try {
      const pane = parts.scene.getObjectByName(WINDOW_PANE_NAME) as Mesh<BoxGeometry, MeshStandardMaterial>;
      replaceRoomModel(parts, getObject('theme-lamp')!, model);
      expect(parts.scene.getObjectByName(WINDOW_PANE_NAME)).toBe(pane);
      for (const [name, , color] of palette) {
        applyThemeScene(parts, themeScene(name));
        expect(pane.material.color.getStyle()).toBe(new Color(color).getStyle());
      }
    } finally { disposeScene(parts.scene); }
  });
});
