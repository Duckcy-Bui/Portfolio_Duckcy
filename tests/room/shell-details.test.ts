import { CanvasTexture, DataTexture, DoubleSide, Mesh, MeshBasicMaterial, MeshStandardMaterial, Raycaster, Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FURNISHING } from '../../src/room/furnishing';
import { HOUSE, HOUSE_DOOR_HEIGHT, type HouseDoor, type HouseRoom } from '../../src/room/house';
import { applyThemeScene, createScene, disposeScene, setWallCutaway } from '../../src/room/scene';
import { themeScene } from '../../src/room/theme-scene';

const cleanups: Array<() => void> = [];
const quality = { pixelRatioMax: 2, shadows: true };
afterEach(() => cleanups.splice(0).reverse().forEach((dispose) => dispose()));

function furnishedScene(options?: Partial<Parameters<typeof createScene>[0]>) {
  const parts = createScene({ quality, theme: themeScene('dark'), ...options });
  parts.scene.updateMatrixWorld(true);
  cleanups.push(() => disposeScene(parts.scene));
  return parts;
}

function meshAt(scene: ReturnType<typeof furnishedScene>['scene'], name: string) {
  const mesh = scene.getObjectByName(name);
  expect(mesh, name).toBeInstanceOf(Mesh);
  return mesh as Mesh;
}

function visibleTriangleWallIds(mesh: Mesh, room: HouseRoom, y: number) {
  return HOUSE.walls.filter(({ id, between, rect }) => {
    if (!between.includes(room.id)) return false;
    const alongX = rect.maxX - rect.minX > rect.maxZ - rect.minZ;
    const x = (rect.minX + rect.maxX) / 2;
    const z = (rect.minZ + rect.maxZ) / 2;
    const offset = HOUSE.doors.some(({ wallId }) => wallId === id) ? 1.25 : 0;
    const direction = alongX
      ? new Vector3(0, 0, room.bounds.minZ < z ? 1 : -1)
      : new Vector3(room.bounds.minX < x ? 1 : -1, 0, 0);
    const origin = new Vector3(x + (alongX ? offset : 0), y, z + (alongX ? 0 : offset));
    return new Raycaster(origin.addScaledVector(direction, -0.35), direction, 0, 0.4).intersectObject(mesh).length > 0;
  }).map(({ id }) => id).sort();
}

function doorwayRay(door: HouseDoor, offset: number, height: number) {
  const alongX = door.axis === 'x';
  const [x, z] = door.center;
  const direction = new Vector3(alongX ? 0 : 1, 0, alongX ? 1 : 0);
  const origin = new Vector3(x + (alongX ? offset : 0), height, z + (alongX ? 0 : offset));
  return new Raycaster(origin.addScaledVector(direction, -0.4), direction, 0, 0.8);
}

describe('shell finishing', () => {
  it('rebuilds visible trim indices across consecutive cutaways without crossing any doorway', () => {
    const parts = furnishedScene();
    const trims = parts.scene.children.filter((object): object is Mesh => object instanceof Mesh && object.name.startsWith('room-trim-'));
    expect(trims).toHaveLength(5);
    const material = new MeshBasicMaterial({ side: DoubleSide });
    cleanups.push(() => material.dispose());
    // Bắn vào geometry thật bằng raycast chuẩn để phép kiểm không bỏ qua phần trang trí.
    const probe = (mesh: Mesh) => {
      const target = new Mesh(mesh.geometry, material);
      target.applyMatrix4(mesh.matrixWorld);
      target.updateMatrixWorld(true);
      return target;
    };
    const rooms = HOUSE.rooms.map((room) => {
      const mesh = meshAt(parts.scene, `room-trim-${room.id}`);
      expect(mesh.material).toBeInstanceOf(MeshStandardMaterial);
      return { room, mesh: probe(mesh), initialIndexBuffer: mesh.geometry.getIndex()!.array };
    });
    for (const [a, b] of HOUSE.walls.map((wall, index, all) => [wall.id, all[(index + 1) % all.length].id])) {
      for (const hidden of [new Set([a]), new Set([b]), new Set<string>()]) {
        setWallCutaway(parts, hidden);
        for (const { room, mesh, initialIndexBuffer } of rooms) {
          const expectedWallIds = HOUSE.walls
            .filter(({ id, between }) => between.includes(room.id) && !hidden.has(id)).map(({ id }) => id).sort();
          expect(visibleTriangleWallIds(mesh, room, 0.05), room.id).toEqual(expectedWallIds);
          expect(visibleTriangleWallIds(mesh, room, HOUSE.height - 0.04), room.id).toEqual(expectedWallIds);
          expect(mesh.geometry.getIndex()!.array).toBe(initialIndexBuffer);
        }
      }
    }

    for (const door of HOUSE.doors) {
      const frame = meshAt(parts.scene, `room-door-frame-${door.id}`);
      const wall = parts.walls.find(({ id }) => id === door.wallId)!.mesh;
      expect(frame.parent).toBe(wall);
      const frameProbe = probe(frame);
      const geometry = [...trims.map(probe), frameProbe];
      for (const offset of [-door.width / 2 + 0.01, -0.3, 0, 0.3, door.width / 2 - 0.01]) {
        for (const y of [0.02, 0.08, 0.5, 1.55, HOUSE_DOOR_HEIGHT - 0.01]) {
          const ray = doorwayRay(door, offset, y);
          expect(ray.intersectObjects(geometry), door.id).toHaveLength(0);
        }
      }
      expect(doorwayRay(door, door.width / 2 + 0.025, 1).intersectObject(frameProbe).length).toBeGreaterThan(0);
      expect(doorwayRay(door, door.width / 2 + 0.025, 1).intersectObject(frame)).toHaveLength(0);
      setWallCutaway(parts, new Set([door.wallId]));
      expect(wall.visible).toBe(false);
      expect(frame.parent).toBe(wall);
      setWallCutaway(parts, new Set());
    }
  });

  it('uses one shared 512px atlas and five distinguishable room finishes in every theme', () => {
    const parts = furnishedScene();
    const floors = [...parts.rooms.values()].map(({ material }) => material as MeshStandardMaterial);
    const walls = parts.walls.map(({ mesh }) => mesh.material as MeshStandardMaterial);
    const textureMaps = [...floors, ...walls].map(({ map }) => map);
    expect(new Set(textureMaps).size).toBe(1);
    expect(textureMaps[0]).toBeInstanceOf(DataTexture);
    const { image } = textureMaps[0]!;
    expect(Math.max(image.width, image.height)).toBeLessThanOrEqual(512);
    const patchPixels = [64, 320].flatMap((y) => [64, 320].map((x) => {
      const offset = (y * image.width + x) * 4;
      return image.data.subarray(offset, offset + 3).join(',');
    }));
    expect(new Set(patchPixels).size).toBe(4);
    const colorsByTheme = [];
    for (const key of ['dark', 'light', 'forest', 'ocean', 'sunset']) {
      applyThemeScene(parts, themeScene(key));
      const floorColors = floors.map(({ color }) => color.getHexString());
      expect(new Set(floorColors).size, key).toBe(5);
      expect([...floors, ...walls].every(({ map }) => map === textureMaps[0]), key).toBe(true);
      colorsByTheme.push(floorColors.join(','));
    }
    expect(new Set(colorsByTheme).size).toBe(5);
  });

  it('writes the same pixel atlas to a supplied 2D canvas', () => {
    const image = { data: new Uint8ClampedArray(512 * 512 * 4) };
    const context = { createImageData: vi.fn(() => image), putImageData: vi.fn() };
    const canvas = { width: 0, height: 0, getContext: vi.fn(() => context) };
    const parts = furnishedScene({ createCanvas: () => canvas as unknown as HTMLCanvasElement });
    const { map } = parts.rooms.get('hall')!.material as MeshStandardMaterial;
    expect(map).toBeInstanceOf(CanvasTexture);
    expect(canvas.getContext).toHaveBeenCalledExactlyOnceWith('2d');
    expect(context.createImageData).toHaveBeenCalledExactlyOnceWith(512, 512);
    expect(context.putImageData).toHaveBeenCalledExactlyOnceWith(image, 0, 0);
    expect(image.data[3]).toBe(255);
  });

  it('supports switching the two trims and frames off independently', () => {
    expect([...Object.values(FURNISHING.models), FURNISHING.ceiling, FURNISHING.lightDecals].every(Boolean)).toBe(true);
    for (const feature of ['baseboards', 'crownMolding', 'doorFrames'] as const) {
      const { scene } = furnishedScene({ furnishing: { ...FURNISHING, [feature]: false } });
      const hall = meshAt(scene, 'room-trim-hall');
      hall.geometry.computeBoundingBox();
      expect(hall.geometry.boundingBox!.min.y > 1, feature).toBe(feature === 'baseboards');
      expect(hall.geometry.boundingBox!.max.y < 1, feature).toBe(feature === 'crownMolding');
      expect(Boolean(scene.getObjectByName('room-door-frame-door-duckcy')), feature).toBe(feature !== 'doorFrames');
    }
  });
});
