import { Box3, BufferGeometry, Color, Material, Mesh, MeshStandardMaterial, Raycaster, Scene, Texture, Vector3, type Object3D } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as house from '../../src/room/house';
import { OVERVIEW_CAMERA_FAR, OVERVIEW_FOG_NEAR } from '../../src/room/camera';
import * as placeholders from '../../src/room/placeholders';
import { applyThemeScene, createScene, disposeScene, ROOM_WALL_HEIGHT, setWallCutaway, WINDOW_PANE_NAME } from '../../src/room/scene';
import { ROOM_FINISHES, themeScene } from '../../src/room/theme-scene';
import { fullFurnishing } from './furnishing-fixture';

const { HOUSE, HOUSE_DOOR_HEIGHT } = house;

describe('house scene', () => {
  let parts: ReturnType<typeof createScene>;

  beforeEach(() => {
    parts = createScene({ quality: { pixelRatioMax: 2, shadows: true }, theme: themeScene('dark'), furnishing: fullFurnishing });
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
      expect(box.min.x, id).toBeCloseTo(bounds.minX, 5);
      expect(box.max.x, id).toBeCloseTo(bounds.maxX, 5);
      expect(box.min.z, id).toBeCloseTo(bounds.minZ, 5);
      expect(box.max.z, id).toBeCloseTo(bounds.maxZ, 5);
      expect(box.max.y).toBeCloseTo(0);
    }
    for (const { id, rect, height } of HOUSE.walls) {
      const { mesh, rect: sceneRect } = parts.walls.find((entry) => entry.id === id)!;
      expect(sceneRect, id).not.toBe(rect);
      expect(mesh.name, id).toBe(id);
      mesh.geometry.computeBoundingBox();
      const { min, max } = mesh.geometry.boundingBox!;
      expect(min.x, id).toBeCloseTo(rect.minX, 5);
      expect(max.x, id).toBeCloseTo(rect.maxX, 5);
      expect(min.z, id).toBeCloseTo(rect.minZ, 5);
      expect(max.z, id).toBeCloseTo(rect.maxZ, 5);
      expect(min.y, id).toBeCloseTo(0, 5);
      expect(max.y, id).toBeCloseTo(height, 5);
      expect(parts.occluders).toContain(mesh);
      expect(mesh.userData.roomId).toBeUndefined();
    }
  });

  it('walls have door gaps (no wall mesh intersects a door opening)', () => {
    const meshes = parts.walls.map(({ mesh }) => mesh);
    for (const { wallId, center: [x, z], axis, width } of HOUSE.doors) {
      const alongX = axis === 'x';
      const across = new Vector3(alongX ? 0 : 1, 0, alongX ? 1 : 0);
      const cast = (offset: number, y: number) => {
        const origin = new Vector3(x + (alongX ? offset : 0), y, z + (alongX ? 0 : offset)).sub(across);
        return new Raycaster(origin, across, 0, 2).intersectObjects(meshes).map(({ object }) => object.name);
      };
      for (const offset of [0, -width / 2 + 0.01, width / 2 - 0.01]) {
        for (const y of [0.05, 1.55, HOUSE_DOOR_HEIGHT - 0.01]) expect(cast(offset, y), wallId).toEqual([]);
      }
      expect(cast(0, HOUSE_DOOR_HEIGHT + 0.05), wallId).toContain(wallId);
      expect(cast(-width / 2 - 0.05, 1), wallId).toContain(wallId);
      expect(cast(width / 2 + 0.05, 1), wallId).toContain(wallId);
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

  it('parents the window pane to the Duckcy north wall without blocking rays after cutaway', () => {
    const bounds = HOUSE.rooms.find(({ id }) => id === 'duckcy')!.bounds;
    const northWall = parts.walls.find(({ id }) => id === 'duckcy-north')!.mesh;
    expect(parts.scene.getObjectByName(WINDOW_PANE_NAME)).toBe(parts.pane);
    expect(parts.pane.parent).toBe(northWall);

    const panePosition = parts.pane.getWorldPosition(new Vector3());
    expect(panePosition.x).toBeGreaterThan(bounds.minX);
    expect(panePosition.x).toBeLessThan(bounds.maxX);
    expect(panePosition.z).toBeGreaterThan(bounds.minZ + HOUSE.wallThickness / 2);
    expect(panePosition.z).toBeLessThan(bounds.minZ + HOUSE.wallThickness);

    const origin = panePosition.clone().add(new Vector3(0, 0, 0.5));
    const ray = new Raycaster(origin, new Vector3(0, 0, -1), 0, 1);
    expect(ray.intersectObjects(parts.occluders, true).map(({ object }) => object)).toContain(northWall);
    setWallCutaway(parts, new Set(['duckcy-north']));
    expect(ray.intersectObjects(parts.occluders, true)).toHaveLength(0);
  });

  it('keeps the named rug inside the Duckcy room', () => {
    const rug = parts.scene.getObjectByName('room-rug');
    expect(rug).toBeInstanceOf(Mesh);
    expect((rug as Mesh).material).toBe(parts.rug);
    const box = new Box3().setFromObject(rug!);
    const room = HOUSE.rooms.find(({ id }) => id === 'duckcy')!.bounds;
    expect(box.min.x).toBeGreaterThan(room.minX);
    expect(box.max.x).toBeLessThan(room.maxX);
    expect(box.min.z).toBeGreaterThan(room.minZ);
    expect(box.max.z).toBeLessThan(room.maxZ);
  });

  it('restores the original Light finishes after a darker theme', () => {
    const light = themeScene('light');
    const finishes = () => HOUSE.rooms.map(({ id }) => {
      const floor = parts.rooms.get(id)!.material as MeshStandardMaterial;
      const trim = parts.scene.getObjectByName(`room-trim-${id}`) as Mesh<BufferGeometry, MeshStandardMaterial>;
      const wall = HOUSE.walls.find(({ between: [from, to] }) => from === id && to === 'outside');
      const paint = wall ? parts.walls.find((entry) => entry.id === wall.id)!.mesh.material as MeshStandardMaterial : undefined;
      return [floor.color.getHexString(), paint?.color.getHexString(), trim.material.color.getHexString()];
    });
    const expected = [
      ['b9bab7', undefined, 'cdc8c1'],
      ['af9a83', 'dfc9af', 'cdbba4'],
      ['84a2bc', 'b4d1e0', 'a5c2d3'],
      ['9ca8be', 'c5c5e2', 'b5b7d4'],
      ['85706a', 'c8b2b2', 'b8a5a8'],
    ];
    applyThemeScene(parts, light);
    expect(finishes()).toEqual(expected);
    applyThemeScene(parts, themeScene('sunset'));
    expect(finishes()).not.toEqual(expected);
    applyThemeScene(parts, light);
    expect(finishes()).toEqual(expected);
  });

  it('preserves the door frame, window and rug colors when switching themes', () => {
    for (const key of ['dark', 'light', 'forest', 'ocean', 'sunset']) {
      const theme = themeScene(key);
      applyThemeScene(parts, theme);
      for (const { id } of HOUSE.doors) {
        const frame = parts.scene.getObjectByName(`room-door-frame-${id}`) as Mesh<BufferGeometry, MeshStandardMaterial>;
        expect(frame.material.color).toEqual(new Color(theme.wall).lerp(new Color(theme.windowGlow), 0.32));
      }
      expect(parts.pane.material.color.getHexString(), key).toBe(theme.windowGlow.slice(1));
      expect(parts.rug.color.getHexString(), key).toBe(new Color(theme.floor).lerp(new Color(theme.windowGlow), 0.28).getHexString());
    }
  });

  it.each(['dark', 'light'])('keeps the two finishes of each shared wall in one mesh and one material in %s', (key) => {
    const theme = themeScene(key);
    applyThemeScene(parts, theme);
    for (const { wallId, axis, between: [hall, room], center: [x, z] } of HOUSE.doors) {
      const wall = parts.walls.find(({ id }) => id === wallId)!.mesh;
      expect(wall.material).toBeInstanceOf(MeshStandardMaterial);
      const material = wall.material as MeshStandardMaterial;
      expect(material.vertexColors).toBe(true);
      const colors = wall.geometry.getAttribute('color');
      const points = wall.geometry.getAttribute('position');
      const normals = wall.geometry.getAttribute('normal');
      const roomCenter = HOUSE.rooms.find(({ id }) => id === room)!.bounds;
      const roomOnPositive = axis === 'x'
        ? (roomCenter.minZ + roomCenter.maxZ) / 2 > z : (roomCenter.minX + roomCenter.maxX) / 2 > x;
      const checked = new Set<string>();
      for (let i = 0; i < points.count; i++) {
        const normal = axis === 'x' ? normals.getZ(i) : normals.getX(i);
        if (!normal) continue;
        const facing = (normal > 0) === roomOnPositive ? room : hall;
        const finish = ROOM_FINISHES[facing];
        const expected = theme.shell
          ? new Color(finish.darkWall).lerp(new Color(theme.shell.wall), 0.22)
          : new Color(theme.wall).multiply(new Color(finish.wallTint));
        const rendered = new Color().fromBufferAttribute(colors, i).multiply(material.color);
        expect(rendered.r, wallId).toBeCloseTo(expected.r, 6);
        expect(rendered.g, wallId).toBeCloseTo(expected.g, 6);
        expect(rendered.b, wallId).toBeCloseTo(expected.b, 6);
        checked.add(facing);
      }
      expect(checked).toEqual(new Set([hall, room]));
    }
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

  it('uses the Overview fog and far plane from the first scene frame', () => {
    const { minX, maxX, minZ, maxZ } = HOUSE.bounds;
    const diagonal = Math.hypot(maxX - minX, maxZ - minZ);
    expect(parts.fog.near).toBeGreaterThanOrEqual(diagonal);
    expect(parts.fog.near).toBe(OVERVIEW_FOG_NEAR);
    expect(parts.fog.far).toBeGreaterThan(parts.fog.near);
    expect(parts.fog.far).toBe(OVERVIEW_CAMERA_FAR);
    expect(parts.camera.far).toBe(parts.fog.far);
  });
});

it('centres the shadow target and light offset on asymmetric house bounds', async () => {
  vi.resetModules();
  vi.doMock('../../src/room/house', () => ({
    ...house,
    HOUSE: { ...HOUSE, bounds: { minX: -8, maxX: 15, minZ: -14, maxZ: 9 } },
  }));
  try {
    const { createScene } = await import('../../src/room/scene');
    const theme = themeScene('dark');
    const { scene, key } = createScene({ quality: { pixelRatioMax: 2, shadows: true }, theme });
    try {
      expect(key.target.position.toArray()).toEqual([3.5, 0, -2.5]);
      const offset = key.position.clone().sub(key.target.position).normalize();
      expect(offset.distanceTo(new Vector3(...theme.key.direction).normalize())).toBeCloseTo(0, 9);
    } finally {
      disposeScene(scene);
    }
  } finally {
    vi.doUnmock('../../src/room/house');
    vi.resetModules();
  }
});

function meshResources(root: Object3D) {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    geometries.add(object.geometry);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material);
      if (material instanceof MeshStandardMaterial && material.map) textures.add(material.map);
    }
  });
  return { geometries, materials, textures };
}

describe('house scene disposal', () => {
  const options = { quality: { pixelRatioMax: 2, shadows: true }, theme: themeScene('dark'), furnishing: fullFurnishing };
  afterEach(() => vi.restoreAllMocks());

  it('disposes temporary doorway pieces and every geometry and material in the scene', () => {
    const translated = vi.spyOn(BufferGeometry.prototype, 'translate');
    const geometriesDisposed = vi.spyOn(BufferGeometry.prototype, 'dispose');
    const materialsDisposed = vi.spyOn(Material.prototype, 'dispose');
    const { scene } = createScene({
      ...options, furnishing: { ...fullFurnishing, baseboards: false, crownMolding: false, doorFrames: false },
    });
    const { geometries, materials } = meshResources(scene);
    const temporaryPieces = translated.mock.contexts.filter((geometry) => !geometries.has(geometry));
    const disposedBeforeTeardown = [...geometriesDisposed.mock.contexts];
    disposeScene(scene);

    expect(temporaryPieces).toHaveLength(HOUSE.doors.length * 3);
    for (const piece of temporaryPieces) expect(disposedBeforeTeardown).toContain(piece);
    for (const geometry of geometries) expect(geometriesDisposed.mock.contexts).toContain(geometry);
    for (const material of materials) expect(materialsDisposed.mock.contexts).toContain(material);
  });

  it('disposes the shared atlas and all attached shell resources exactly once', () => {
    const { scene } = createScene(options);
    const { geometries, materials, textures } = meshResources(scene);
    expect(textures.size).toBe(1);
    const listeners = [...geometries, ...materials, ...textures].map((resource) => {
      const dispose = vi.fn();
      resource.addEventListener('dispose', dispose);
      return dispose;
    });
    disposeScene(scene);
    for (const listener of listeners) expect(listener).toHaveBeenCalledTimes(1);
  });

  it('disposes the partially built scene when makePlaceholder throws', () => {
    const sceneAdd = vi.spyOn(Scene.prototype, 'add');
    const geometriesDisposed = vi.spyOn(BufferGeometry.prototype, 'dispose');
    const materialsDisposed = vi.spyOn(Material.prototype, 'dispose');
    const failure = new Error('placeholder failed');
    const snapshots: ReturnType<typeof meshResources>[] = [];
    const makePlaceholder = placeholders.makePlaceholder;
    vi.spyOn(placeholders, 'makePlaceholder')
      .mockImplementationOnce(makePlaceholder)
      .mockImplementationOnce(() => {
        snapshots.push(meshResources(sceneAdd.mock.contexts[0]));
        throw failure;
      });

    expect(() => createScene(options)).toThrow(failure);
    expect(snapshots).toHaveLength(1);
    const [{ geometries, materials }] = snapshots;
    expect(geometries.size).toBeGreaterThan(HOUSE.rooms.length + HOUSE.walls.length);
    expect(materials.size).toBeGreaterThan(3);
    for (const geometry of geometries) expect(geometriesDisposed.mock.contexts).toContain(geometry);
    for (const material of materials) expect(materialsDisposed.mock.contexts).toContain(material);
  });
});
