import { Group, Mesh, MeshStandardMaterial } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it, vi } from 'vitest';
import { WINDOW_PANE_NAME } from '../../src/room/placeholders';
import { getObject } from '../../src/room/registry';
import { applyThemeScene, createScene, disposeScene, replaceRoomModel } from '../../src/room/scene';
import { themeScene } from '../../src/room/theme-scene';
import { roomGlb } from '../e2e/fixtures/room-glb';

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

  it.each(['one primitive', 'two primitives', 'nested group', 'material array'])('themes every material in a replacement pane with %s', async (shape) => {
    const color = [0.2, 0.3, 0.4, 1];
    const primitive = { attributes: { POSITION: 0 }, indices: 1 };
    const twoPrimitives = shape === 'two primitives' || shape === 'nested group';
    const glb = roomGlb({
      nodes: [{ name: WINDOW_PANE_NAME, mesh: 0 }],
      materials: [{ pbrMetallicRoughness: { baseColorFactor: color } }, {}],
      meshes: [{ primitives: twoPrimitives ? [{ ...primitive, material: 0 }, { ...primitive, material: 1 }] : [{ ...primitive, material: 0 }] }],
    });
    const { scene: model } = await new GLTFLoader().parseAsync(Uint8Array.from(glb).buffer, '');
    const pane = model.getObjectByName(WINDOW_PANE_NAME)!;
    if (twoPrimitives) expect(pane).toBeInstanceOf(Group);
    if (shape === 'nested group') pane.add(new Group().add(pane.children[0]));
    if (shape === 'material array') {
      const mesh = pane as Mesh;
      mesh.material = [mesh.material as MeshStandardMaterial, new MeshStandardMaterial()];
    }
    const materialsInPane = () => {
      const materials: MeshStandardMaterial[] = [];
      pane.traverse((node) => { if (node instanceof Mesh) materials.push(...[node.material].flat()); });
      return materials;
    };
    const originals = materialsInPane();
    const originalColors = originals.map(({ color, emissive }) => [color.getHex(), emissive.getHex()]);
    const initial = themeScene('dark');
    const parts = createScene({ theme: initial, quality: { shadows: false, pixelRatioMax: 1.5 } });
    let releases: ReturnType<typeof vi.fn>[] = [];
    try {
      replaceRoomModel(parts, getObject('theme-lamp')!, model, initial);
      const materials = materialsInPane();
      expect(materials).toHaveLength(shape === 'one primitive' ? 1 : 2);
      materials.forEach((material, index) => expect(material).not.toBe(originals[index]));
      releases = materials.map((material) => {
        const release = vi.fn();
        material.addEventListener('dispose', release);
        return release;
      });
      for (const name of ['ocean', 'sunset'] as const) {
        const theme = themeScene(name);
        applyThemeScene(parts, theme);
        for (const material of materials) {
          expect.soft(`#${material.color.getHexString()}`).toBe(theme.windowGlow);
          expect.soft(`#${material.emissive.getHexString()}`).toBe(theme.windowGlow);
        }
      }
      expect(originals.map(({ color, emissive }) => [color.getHex(), emissive.getHex()])).toEqual(originalColors);
    } finally {
      disposeScene(parts.scene);
    }
    for (const release of releases) expect(release).toHaveBeenCalledTimes(1);
  });
});
