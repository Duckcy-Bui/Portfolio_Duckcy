import { Box3, Raycaster, Vector3 } from 'three';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HOUSE, HOUSE_DOOR_HEIGHT } from '../../src/room/house';
import { applyThemeScene, createScene, disposeScene, ROOM_WALL_HEIGHT, setWallCutaway, WINDOW_PANE_NAME } from '../../src/room/scene';
import { themeScene } from '../../src/room/theme-scene';

describe('house scene', () => {
  let parts: ReturnType<typeof createScene>;

  beforeEach(() => {
    parts = createScene({ quality: { pixelRatioMax: 2, shadows: true }, theme: themeScene('dark') });
    parts.scene.updateMatrixWorld(true);
  });

  afterEach(() => disposeScene(parts.scene));

  it('builds one floor per room and a wall mesh per HouseWall', () => {
    expect(ROOM_WALL_HEIGHT).toBe(HOUSE.height);
    expect([...parts.rooms.keys()]).toEqual(HOUSE.rooms.map(({ id }) => id));
    expect(parts.walls.map(({ id, rect }) => ({ id, rect }))).toEqual(HOUSE.walls.map(({ id, rect }) => ({ id, rect })));
    expect(new Set(parts.walls.map(({ mesh }) => mesh)).size).toBe(HOUSE.walls.length);
    for (const { id, bounds } of HOUSE.rooms) {
      const floor = parts.rooms.get(id)!;
      const box = new Box3().setFromObject(floor);
      expect(floor.userData.roomId).toBe(id);
      expect(parts.occluders).toContain(floor);
      expect([box.min.x, box.max.x, box.min.z, box.max.z]).toEqual([bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ]);
      expect(box.max.y).toBeCloseTo(0);
    }
    for (const { mesh } of parts.walls) {
      expect(parts.occluders).toContain(mesh);
      expect(mesh.userData.roomId).toBeUndefined();
    }
  });

  it('walls have door gaps (no wall mesh intersects a door opening)', () => {
    for (const { wallId, center: [x, z], axis, width } of HOUSE.doors) {
      const mesh = parts.walls.find(({ id }) => id === wallId)!.mesh;
      const alongX = axis === 'x';
      const across = new Vector3(alongX ? 0 : 1, 0, alongX ? 1 : 0);
      const cast = (offset: number, y: number) => {
        const origin = new Vector3(x + (alongX ? offset : 0), y, z + (alongX ? 0 : offset)).sub(across);
        return new Raycaster(origin, across, 0, 2).intersectObject(mesh);
      };
      for (const offset of [0, -width / 2 + 0.01, width / 2 - 0.01]) {
        for (const y of [0.05, 1.55, HOUSE_DOOR_HEIGHT - 0.01]) expect(cast(offset, y), wallId).toEqual([]);
      }
      expect(cast(0, HOUSE_DOOR_HEIGHT + 0.05), wallId).not.toHaveLength(0);
      expect(cast(-width / 2 - 0.05, 1), wallId).not.toHaveLength(0);
      expect(cast(width / 2 + 0.05, 1), wallId).not.toHaveLength(0);
    }
  });

  it('setWallCutaway hides exactly the requested walls and restores them', () => {
    const first = parts.walls[0];
    const second = parts.walls[1];
    const ray = new Raycaster(new Vector3(1.5, 1, -1.5), new Vector3(0, 0, -1));
    expect(ray.intersectObject(first.mesh)).not.toHaveLength(0);
    setWallCutaway(parts, new Set([first.id, 'unknown']));
    expect(parts.walls.filter(({ mesh }) => !mesh.visible).map(({ id }) => id)).toEqual([first.id]);
    expect(ray.intersectObject(first.mesh)).toHaveLength(0);
    setWallCutaway(parts, new Set([second.id]));
    expect(parts.walls.filter(({ mesh }) => !mesh.visible).map(({ id }) => id)).toEqual([second.id]);
    expect([...parts.rooms.values()].every(({ visible }) => visible)).toBe(true);
    setWallCutaway(parts, new Set());
    expect(parts.walls.every(({ mesh }) => mesh.visible)).toBe(true);
    expect(ray.intersectObject(first.mesh)).not.toHaveLength(0);
  });

  it('the window pane exists in the Duckcy room and follows the theme', () => {
    const north = HOUSE.rooms.find(({ id }) => id === 'duckcy')!.bounds.minZ;
    const pane = parts.scene.getObjectByName(WINDOW_PANE_NAME);
    expect(pane).toBe(parts.pane);
    expect(parts.pane.getWorldPosition(new Vector3()).z).toBeGreaterThan(north + HOUSE.wallThickness / 2);
    expect(parts.pane.getWorldPosition(new Vector3()).z).toBeLessThan(north + HOUSE.wallThickness);
    expect(parts.pane.material.color.getHexString()).toBe(themeScene('dark').windowGlow.slice(1));
    applyThemeScene(parts, themeScene('ocean'));
    expect(parts.pane.material.color.getHexString()).toBe(themeScene('ocean').windowGlow.slice(1));
  });

  it('shadow camera bounds cover the whole house', () => {
    const { minX, maxX, minZ, maxZ } = HOUSE.bounds;
    for (const theme of ['dark', 'light', 'forest', 'ocean', 'sunset']) {
      applyThemeScene(parts, themeScene(theme));
      parts.scene.updateMatrixWorld(true);
      parts.key.shadow.updateMatrices(parts.key);
      for (const x of [minX, maxX]) for (const z of [minZ, maxZ]) for (const y of [0, HOUSE.height]) {
        const projected = new Vector3(x, y, z).project(parts.key.shadow.camera);
        expect(Math.max(Math.abs(projected.x), Math.abs(projected.y), Math.abs(projected.z)), theme).toBeLessThanOrEqual(1);
      }
    }
  });

  it('fog and camera far plane cover the house diagonal', () => {
    const { minX, maxX, minZ, maxZ } = HOUSE.bounds;
    const diagonal = Math.hypot(maxX - minX, maxZ - minZ);
    expect(parts.fog.near).toBeGreaterThanOrEqual(diagonal);
    expect(parts.fog.far).toBeGreaterThan(parts.fog.near);
    expect(parts.camera.far).toBeGreaterThanOrEqual(parts.fog.far);
  });
});
