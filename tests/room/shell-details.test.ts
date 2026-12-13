import {
  Box3, CanvasTexture, Color, DataTexture, DoubleSide, Light, LinearFilter, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, PerspectiveCamera, Raycaster, SRGBColorSpace, Vector3,
} from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { doorPoint, HOUSE, HOUSE_DOOR_HEIGHT, type HouseDoor, type HouseRoom } from '../../src/room/house';
import { isVisibleInScene } from '../../src/room/resources';
import { applyThemeScene, createScene, disposeScene, setWallCutaway } from '../../src/room/scene';
import { themeScene } from '../../src/room/theme-scene';
import { eyeHeight, walkFov } from '../../src/room/walk';
import { fullFurnishing } from './furnishing-fixture';

const cleanups: Array<() => void> = [];
const quality = { pixelRatioMax: 2, shadows: true };
afterEach(() => cleanups.splice(0).reverse().forEach((dispose) => dispose()));

function furnishedScene(options?: Partial<Parameters<typeof createScene>[0]>) {
  const parts = createScene({ quality, theme: themeScene('dark'), furnishing: fullFurnishing, ...options });
  parts.scene.updateMatrixWorld(true);
  cleanups.push(() => disposeScene(parts.scene));
  return parts;
}

function meshAt(scene: ReturnType<typeof furnishedScene>['scene'], name: string) {
  const mesh = scene.getObjectByName(name);
  expect(mesh, name).toBeInstanceOf(Mesh);
  return mesh as Mesh;
}

function panelCorners(mesh: Mesh): Vector3[][] {
  const { geometry } = mesh;
  const positions = geometry.getAttribute('position');
  const index = geometry.getIndex()!;
  return geometry.groups.map(({ start, count }) => {
    const vertices = new Set<number>();
    for (let i = start; i < start + count; i++) vertices.add(index.getX(i));
    return [...vertices].map((i) => new Vector3().fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld));
  });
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

function uvBounds(mesh: Mesh) {
  const uv = mesh.geometry.getAttribute('uv');
  const u = Array.from({ length: uv.count }, (_, i) => uv.getX(i));
  const v = Array.from({ length: uv.count }, (_, i) => uv.getY(i));
  return [Math.min(...u), Math.min(...v), Math.max(...u), Math.max(...v)] as const;
}

function averageSurfaceColor(mesh: Mesh) {
  const material = mesh.material as MeshStandardMaterial;
  const { data, width, height } = material.map!.image;
  const [uMin, vMin, uMax, vMax] = uvBounds(mesh);
  const average = new Color(0);
  const sample = new Color();
  let count = 0;
  for (let y = Math.floor(vMin * height); y <= Math.floor(vMax * height); y++) {
    for (let x = Math.floor(uMin * width); x <= Math.floor(uMax * width); x++) {
      const i = (y * width + x) * 4;
      average.add(sample.setRGB(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255, SRGBColorSpace));
      count++;
    }
  }
  return average.multiplyScalar(1 / count).multiply(material.color);
}

function luminance({ r, g, b }: Color) {
  return 0.2126729 * r + 0.7151522 * g + 0.0721750 * b;
}

function lab(color: Color) {
  const { r, g, b } = color;
  const f = (value: number) => value > (6 / 29) ** 3 ? Math.cbrt(value) : value / (3 * (6 / 29) ** 2) + 4 / 29;
  const x = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047);
  const y = f(luminance(color));
  const z = f((0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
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

  it.each(['dark', 'light', 'forest', 'ocean', 'sunset'])('keeps the five shell finishes legible and distinct in %s', (key) => {
    const parts = furnishedScene({ theme: themeScene(key) });
    const rooms = HOUSE.rooms.map(({ id }) => {
      const floor = averageSurfaceColor(parts.rooms.get(id)!);
      const { id: wallId, between } = HOUSE.walls.find(({ between: [room, neighbor] }) =>
        room === id && (id === 'hall' || neighbor === 'outside'))!;
      const wall = parts.walls.find((wall) => wall.id === wallId)!.mesh;
      const paint = averageSurfaceColor(wall);
      if (between[1] !== 'outside') {
        // Mặt trong của sảnh ở vách Bắc dùng màu đỉnh của nửa z dương.
        const normal = wall.geometry.getAttribute('normal');
        const colors = wall.geometry.getAttribute('color');
        const front = Array.from({ length: normal.count }, (_, i) => i).find((i) => normal.getZ(i) > 0)!;
        paint.multiply(new Color().fromBufferAttribute(colors, front));
      }
      const trim = (meshAt(parts.scene, `room-trim-${id}`).material as MeshStandardMaterial).color;
      expect.soft(luminance(floor), `${id}: sàn`).toBeGreaterThanOrEqual(0.02);
      expect.soft(luminance(paint), `${id}: tường`).toBeGreaterThanOrEqual(0.02);
      expect.soft(luminance(trim), `${id}: phào`).toBeGreaterThanOrEqual(0.02);
      expect.soft(luminance(trim) - luminance(paint), `${id}: phào - tường`).toBeGreaterThanOrEqual(0.012);
      return { id, floor: lab(floor), wall: lab(paint) };
    });
    for (const [i, first] of rooms.entries()) {
      for (const second of rooms.slice(i + 1)) {
        const pair = `${first.id}/${second.id}`;
        expect.soft(Math.hypot(...first.floor.map((value, j) => value - second.floor[j])), `${pair}: sàn`).toBeGreaterThanOrEqual(8);
        expect.soft(Math.hypot(...first.wall.map((value, j) => value - second.wall[j])), `${pair}: tường`).toBeGreaterThanOrEqual(6);
      }
    }
  });

  it('samples no neighboring texels at the inner edges and corners of any atlas patch', () => {
    const parts = furnishedScene();
    const hall = parts.rooms.get('hall')!;
    const map = (hall.material as MeshStandardMaterial).map!;
    const { width } = map.image;
    const plaster = uvBounds(parts.walls[0].mesh);
    const plank = uvBounds(parts.rooms.get('duckcy')!);
    const tile = uvBounds(hall);
    const fabric = [plaster[0], tile[1], plaster[2], tile[3]];
    const lastMip = map.minFilter === LinearFilter ? 0 : map.generateMipmaps
      ? Math.log2(width) : Math.max(0, map.mipmaps.length - 1);

    for (const [patch, bounds] of Object.entries({ plank, plaster, tile, fabric })) {
      const [uMin, vMin, uMax, vMax] = bounds;
      for (let mip = 0; mip <= lastMip; mip++) {
        const texels = width / 2 ** mip;
        // Bốn mẫu của bilinear phải cùng ô, kể cả footprint của mip ở xa.
        for (const [min, max] of [[uMin, uMax], [vMin, vMax]]) {
          const quadrant = Math.floor(2 * (min + max) / 2);
          const first = Math.max(0, Math.floor(min * texels - 0.5));
          const last = Math.min(texels - 1, Math.ceil(max * texels - 0.5));
          expect.soft(first / texels, `${patch} mip ${mip}: mép dưới`).toBeGreaterThanOrEqual(quadrant / 2);
          expect.soft((last + 1) / texels, `${patch} mip ${mip}: mép trên`).toBeLessThanOrEqual((quadrant + 1) / 2);
        }
      }
    }
  });

  it('writes the same pixel atlas to a supplied 2D canvas', () => {
    const image = { data: new Uint8ClampedArray(512 * 512 * 4) };
    const context = { createImageData: vi.fn(() => image), putImageData: vi.fn() };
    const canvas = { width: 0, height: 0, getContext: vi.fn(() => context) };
    const parts = furnishedScene({ createCanvas: () => canvas as unknown as HTMLCanvasElement });
    const { map } = parts.rooms.get('hall')!.material as MeshStandardMaterial;
    expect(map).toBeInstanceOf(CanvasTexture);
    expect(map?.minFilter).toBe(LinearFilter);
    expect(map?.generateMipmaps).toBe(false);
    expect(canvas.getContext).toHaveBeenCalledExactlyOnceWith('2d');
    expect(context.createImageData).toHaveBeenCalledExactlyOnceWith(512, 512);
    expect(context.putImageData).toHaveBeenCalledExactlyOnceWith(image, 0, 0);
    expect(image.data[3]).toBe(255);
  });

  it('uses two to four emissive panels per room with independent ceiling and floor-glow switches', () => {
    const roomIds = HOUSE.rooms.map(({ id }) => id);
    const lightNames = ({ scene }: ReturnType<typeof furnishedScene>) => {
      const names: string[] = [];
      scene.traverse((object) => { if (object instanceof Light) names.push(object.type); });
      return names;
    };
    const noCeiling = furnishedScene({ furnishing: { ...fullFurnishing, ceiling: false } });
    const noGlow = furnishedScene({ furnishing: { ...fullFurnishing, lightDecals: false } });
    const bare = furnishedScene({ furnishing: { ...fullFurnishing, ceiling: false, lightDecals: false } });
    const full = furnishedScene();
    expect(lightNames(full)).toEqual(lightNames(bare));
    expect(full.shell.visibleCeilingRooms()).toEqual([]);
    expect(full.shell.visibleWalkDetails()).toEqual({ ceilings: [], panels: [], floorGlows: [] });
    full.shell.setWalkVisible(true);
    noCeiling.shell.setWalkVisible(true);
    noGlow.shell.setWalkVisible(true);
    expect(full.shell.visibleCeilingRooms()).toEqual(roomIds);
    expect(full.shell.visibleWalkDetails()).toEqual({ ceilings: roomIds, panels: roomIds, floorGlows: roomIds });
    expect(noCeiling.shell.visibleCeilingRooms()).toEqual([]);
    expect(noCeiling.shell.visibleWalkDetails()).toEqual({ ceilings: [], panels: [], floorGlows: roomIds });
    expect(noGlow.shell.visibleCeilingRooms()).toEqual(roomIds);
    expect(noGlow.shell.visibleWalkDetails()).toEqual({ ceilings: roomIds, panels: roomIds, floorGlows: [] });
    expect(noCeiling.scene.getObjectByName('room-ceilings')).toBeUndefined();
    expect(noGlow.scene.getObjectByName('room-floor-glows')).toBeUndefined();
    expect(noCeiling.scene.getObjectByName('room-floor-glows')?.visible).toBe(true);
    expect(noGlow.scene.getObjectByName('room-ceilings')?.visible).toBe(true);

    const glowMaps = new Set();
    const ceilingColors = new Set<string>();
    for (const id of roomIds) {
      const ceiling = meshAt(full.scene, `room-ceiling-${id}`);
      expect(new Box3().setFromObject(ceiling).min.y).toBeCloseTo(HOUSE.height);
      const ceilingMaterial = ceiling.material as MeshStandardMaterial;
      expect(luminance(ceilingMaterial.color), id).toBeGreaterThan(luminance((full.rooms.get(id)!.material as MeshStandardMaterial).color));
      ceilingColors.add(ceilingMaterial.color.getHexString());
      const panel = meshAt(full.scene, `room-ceiling-panels-${id}`);
      expect(isVisibleInScene(ceiling, full.scene), ceiling.name).toBe(true);
      expect(isVisibleInScene(panel, full.scene), panel.name).toBe(true);
      expect(panel.geometry.groups.length, id).toBeGreaterThanOrEqual(2);
      expect(panel.geometry.groups.length, id).toBeLessThanOrEqual(4);
      const panelMaterial = panel.material as MeshStandardMaterial;
      expect(panelMaterial.emissiveIntensity).toBeGreaterThan(0);
      expect(luminance(panelMaterial.emissive)).toBeGreaterThan(0);
      const glow = meshAt(full.scene, `room-floor-glow-${id}`);
      const glowMaterial = glow.material as MeshBasicMaterial;
      glowMaps.add(glowMaterial.alphaMap);
      const point = glow.getWorldPosition(new Vector3());
      expect(point.y).toBeGreaterThan(0);
      expect(point.y).toBeLessThan(0.01);
      const down = new Raycaster(point.clone().setY(1.55), new Vector3(0, -1, 0));
      expect(down.intersectObjects([glow, full.rooms.get(id)!])[0]?.object).toBe(full.rooms.get(id));
    }
    expect(ceilingColors.size).toBe(5);
    expect(new Set([...full.rooms.values()].map(({ material }) => (material as MeshStandardMaterial).color.getHexString())).size).toBe(5);
    expect(glowMaps.size).toBe(1);
    const gradient = [...glowMaps][0] as DataTexture;
    expect(gradient).toBeInstanceOf(DataTexture);
    const { data, width, height } = gradient.image;
    expect(data[1]).toBe(0);
    expect(data[((height >> 1) * width + (width >> 1)) * 4 + 1]).toBeGreaterThan(240);
    const panel = meshAt(full.scene, 'room-ceiling-panels-hall').material as MeshStandardMaterial;
    const glow = meshAt(full.scene, 'room-floor-glow-hall').material as MeshBasicMaterial;
    const darkPanel = panel.emissiveIntensity;
    const darkGlow = glow.opacity;
    applyThemeScene(full, themeScene('light'));
    expect(panel.emissiveIntensity).toBeLessThan(darkPanel);
    expect(glow.opacity).toBeLessThan(darkGlow);
    applyThemeScene(full, themeScene('dark'));
    expect(panel.emissiveIntensity).toBe(darkPanel);
    expect(glow.opacity).toBe(darkGlow);
  });

  it.each([[1100, 700], [390, 844]])('shows an uncut ceiling panel on room entry at %i × %i', (width, height) => {
    const parts = furnishedScene();
    parts.shell.setWalkVisible(true);
    const camera = new PerspectiveCamera(walkFov, width / height, parts.camera.near, parts.camera.far);
    for (const { id } of HOUSE.rooms) {
      const entry = doorPoint(id);
      const door = HOUSE.doors.find(({ between }) => between[1] === id);
      const poses = [{ name: 'điểm đáp', ...entry }];
      if (door) {
        const [x, z] = door.center;
        const inset = HOUSE.wallThickness / 2 + 0.005;
        poses.push({
          name: 'vừa qua ô cửa', yaw: entry.yaw,
          x: x - inset * Math.sin(entry.yaw), z: z - inset * Math.cos(entry.yaw),
        });
      }
      const panels = panelCorners(meshAt(parts.scene, `room-ceiling-panels-${id}`));
      expect(panels).toHaveLength(2);
      for (const { name, x, z, yaw } of poses) {
        camera.position.set(x, eyeHeight, z);
        camera.rotation.set(0, yaw, 0, 'YXZ');
        camera.updateMatrixWorld(true);
        const projected = panels.map((panel) => panel.map((corner) => corner.clone().project(camera)));
        const fits = projected.map((panel) => panel.every(({ x, y, z }) =>
          Math.abs(x) <= 1 && Math.abs(y) <= 1 && Math.abs(z) <= 1));
        const bounds = projected.map((panel) => new Box3().setFromPoints(panel));
        expect.soft(fits.some(Boolean), `${id} / ${name}: ${JSON.stringify(bounds)}`).toBe(true);
      }
    }
  });

  it('keeps the full Duckcy floor glow on open floor clear of the raised rug', () => {
    const { scene } = furnishedScene();
    const glow = new Box3().setFromObject(meshAt(scene, 'room-floor-glow-duckcy'));
    const rug = new Box3().setFromObject(meshAt(scene, 'room-rug'));
    const room = HOUSE.rooms.find(({ id }) => id === 'duckcy')!;
    const centre = glow.getCenter(new Vector3());
    const radius = Math.max(glow.max.x - glow.min.x, glow.max.z - glow.min.z) / 2;
    const distanceToRug = Math.hypot(
      Math.max(rug.min.x - centre.x, centre.x - rug.max.x, 0),
      Math.max(rug.min.z - centre.z, centre.z - rug.max.z, 0),
    );
    const wall = HOUSE.wallThickness / 2;
    expect(glow.max.y).toBeLessThan(rug.max.y);
    expect(glow.min.x).toBeGreaterThan(room.bounds.minX + wall);
    expect(glow.max.x).toBeLessThan(room.bounds.maxX - wall);
    expect(glow.min.z).toBeGreaterThan(room.bounds.minZ + wall);
    expect(glow.max.z).toBeLessThan(room.bounds.maxZ - wall);
    expect(distanceToRug).toBeGreaterThan(radius);
  });

  it('casts through both panel centres with a real hit as the control', () => {
    const parts = furnishedScene();
    parts.shell.setWalkVisible(true);
    for (const { id } of HOUSE.rooms) {
      const panels = meshAt(parts.scene, `room-ceiling-panels-${id}`);
      const ceiling = meshAt(parts.scene, `room-ceiling-${id}`);
      const control = new Mesh(panels.geometry, panels.material);
      control.applyMatrix4(panels.matrixWorld);
      control.updateMatrixWorld(true);
      const footprints = panelCorners(panels);
      expect(footprints).toHaveLength(2);
      for (const [i, corners] of footprints.entries()) {
        const centre = new Box3().setFromPoints(corners).getCenter(new Vector3());
        const ray = new Raycaster(centre.clone().setY(eyeHeight), new Vector3(0, 1, 0));
        const [hit] = ray.intersectObject(control);
        expect(hit, `${id} / tấm ${i + 1}`).toBeDefined();
        expect(hit.point.distanceTo(centre)).toBeLessThan(1e-7);
        expect(ray.intersectObjects([panels, ceiling])).toHaveLength(0);
      }
    }
  });

  it('disposes overhead resources and the shared floor glow once even when hidden', () => {
    const { scene } = furnishedScene();
    const resources = new Set();
    for (const name of ['room-ceilings', 'room-floor-glows']) {
      const group = scene.getObjectByName(name)!;
      expect(group.visible).toBe(false);
      group.traverse((object) => {
        if (!(object instanceof Mesh)) return;
        resources.add(object.geometry);
        resources.add(object.material);
        if (object.material instanceof MeshBasicMaterial && object.material.alphaMap) resources.add(object.material.alphaMap);
      });
    }
    expect(resources.size).toBeGreaterThan(0);
    const disposals = [...resources].map((resource) => vi.spyOn(resource as { dispose(): void }, 'dispose'));
    disposeScene(scene);
    for (const dispose of disposals) expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('supports switching the two trims and frames off independently', () => {
    for (const feature of ['baseboards', 'crownMolding', 'doorFrames'] as const) {
      const { scene } = furnishedScene({ furnishing: { ...fullFurnishing, [feature]: false } });
      const hall = meshAt(scene, 'room-trim-hall');
      hall.geometry.computeBoundingBox();
      expect(hall.geometry.boundingBox!.min.y > 1, feature).toBe(feature === 'baseboards');
      expect(hall.geometry.boundingBox!.max.y < 1, feature).toBe(feature === 'crownMolding');
      expect(Boolean(scene.getObjectByName('room-door-frame-door-duckcy')), feature).toBe(feature !== 'doorFrames');
    }
  });
});
