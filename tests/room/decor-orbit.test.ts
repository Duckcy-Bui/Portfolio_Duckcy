import { readFile } from 'node:fs/promises';
import { Box3, Frustum, Group, Matrix4, Mesh, SkinnedMesh, Spherical, Vector3, type Intersection } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createCameraRig, overviewPose, wallsToHide } from '../../src/room/camera';
import { createDecor } from '../../src/room/decor';
import { DECOR_LAYOUT } from '../../src/room/decor-layout';
import { HOUSE, objectRoom, type RoomId } from '../../src/room/house';
import { createRoomHitTest } from '../../src/room/picking';
import { ROOM_OBJECTS } from '../../src/room/registry';
import { createScene, disposeScene, replaceRoomModel, setWallCutaway } from '../../src/room/scene';
import { createScreenPicker } from '../../src/room/screen-picking';
import { themeScene } from '../../src/room/theme-scene';

function comparison() {
  const options = { quality: { shadows: false, pixelRatioMax: 1 }, theme: themeScene('dark') };
  const bare = createScene(options);
  const furnished = createScene(options);
  const { camera, objects } = furnished;
  const decor = createDecor({
    scene: furnished.scene, placements: DECOR_LAYOUT, showWallDecor: true,
    walls: new Map(furnished.walls.map(({ id, mesh }) => [id, mesh])),
  });
  const canvas = document.createElement('canvas');
  const rig = createCameraRig(camera, canvas, true);
  const boxes = new Map<string, Box3>();
  const props = new Group();
  furnished.scene.add(props);
  props.add(...objects.values());
  const roots = [...objects.values(), ...furnished.occluders, ...decor.floorOccluders];
  const propHits = new Map<string, Intersection[]>();
  // Mỗi pose giữ nguyên lưới GLB. Tính tia vào vật một lần rồi để picker thật xử lý tường và decor theo focus.
  props.raycast = (raycaster, hits) => {
    const { x, y, z } = raycaster.ray.direction;
    const key = `${x},${y},${z}`;
    let saved = propHits.get(key);
    if (!saved) {
      const candidates = props.children.filter((object) => raycaster.ray.intersectsBox(boxes.get(object.userData.roomId)!));
      saved = raycaster.intersectObjects(candidates);
      propHits.set(key, saved);
    }
    hits.push(...saved);
    return false;
  };
  const before = createRoomHitTest(camera, [props, ...bare.occluders]);
  const after = createRoomHitTest(camera, [props, ...furnished.occluders, ...decor.floorOccluders]);
  const decorBoxes = [...decor.roots.values()].map((root) => ({
    root, bounds: new Box3().setFromObject(root),
  }));
  const hidden = new Set<string>();
  return {
    camera, canvas, before, after, objects, roots, boxes, decorBoxes, controls: rig.controls,
    async load() {
      const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
      for (const def of ROOM_OBJECTS) {
        const bytes = await readFile(`src/room/models/${def.model}.glb`);
        const { scene } = await loader.parseAsync(Uint8Array.from(bytes).buffer, '');
        replaceRoomModel(furnished, def, scene);
      }
      furnished.scene.updateMatrixWorld(true);
      bare.scene.updateMatrixWorld(true);
      before.refreshSkins();
      after.refreshSkins();
      before.prepare();
      after.prepare();
      const vertex = new Vector3();
      for (const [id, object] of objects) {
        object.traverse((node) => {
          if (node instanceof Mesh && !node.geometry.boundingBox) node.geometry.computeBoundingBox();
          if (node instanceof SkinnedMesh) {
            // Trong phép quét Overview rig đứng yên, nên mỗi đỉnh chỉ cần skin một lần.
            const count = node.geometry.attributes.position.count;
            const posed = new Float64Array(count * 3);
            for (let index = 0; index < count; index++) node.getVertexPosition(index, vertex).toArray(posed, index * 3);
            node.getVertexPosition = (index, target) => target.fromArray(posed, index * 3);
          }
        });
        boxes.set(id, new Box3().setFromObject(object));
      }
    },
    setCamera(position: Vector3, target: Vector3) {
      propHits.clear();
      camera.position.copy(position);
      rig.controls.target.copy(target);
      rig.controls.update();
      camera.updateMatrixWorld(true);
    },
    cutaway(focus: RoomId | null) {
      wallsToHide(camera.position, rig.controls.target, focus, hidden);
      setWallCutaway(bare, hidden);
      setWallCutaway(furnished, hidden);
      return furnished.walls.map(({ mesh }) => mesh.visible ? '1' : '0').join('');
    },
    dispose() {
      rig.dispose();
      disposeScene(bare.scene);
      disposeScene(furnished.scene);
    },
  };
}

let scene: ReturnType<typeof comparison>;
beforeAll(async () => {
  // Giải mã hình học thật bằng Meshopt. Raycaster không đọc texel của ảnh.
  let blob = 0;
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return `blob:room-orbit-${++blob}`; }
    static revokeObjectURL() {}
  });
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }));
  vi.stubGlobal('fetch', async (url: string) => {
    if (!url.startsWith('blob:room-orbit-')) throw new Error('Unexpected GLB resource request');
    return new Response(new Uint8Array(1));
  });
  scene = comparison();
  await scene.load();
});
afterAll(() => {
  scene?.dispose();
  vi.unstubAllGlobals();
});

type PixelBounds = { left: number; right: number; top: number; bottom: number; near: number; far: number };
type Pixel = { x: number; y: number };

function projector(rect: DOMRect) {
  const { camera } = scene;
  const frustum = new Frustum();
  frustum.setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const view = new Vector3();
  const point = new Vector3();
  function project(box: Box3): PixelBounds | null {
    if (!frustum.intersectsBox(box)) return null;
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity, near = Infinity, far = -Infinity;
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      view.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
      near = Math.min(near, -view.z);
      far = Math.max(far, -view.z);
      if (-view.z < camera.near) continue;
      point.copy(view).applyMatrix4(camera.projectionMatrix);
      const px = (point.x + 1) * rect.width / 2;
      const py = (1 - point.y) * rect.height / 2;
      left = Math.min(left, px); right = Math.max(right, px);
      top = Math.min(top, py); bottom = Math.max(bottom, py);
    }
    // Vùng bao cắt qua mặt phẳng gần dùng cả viewport để tránh loại tia hợp lệ.
    if (near < camera.near) {
      return { left: 0, right: rect.width - 1, top: 0, bottom: rect.height - 1, near, far };
    }
    return {
      left: Math.max(0, Math.floor(left)), right: Math.min(rect.width - 1, Math.ceil(right)),
      top: Math.max(0, Math.floor(top)), bottom: Math.min(rect.height - 1, Math.ceil(bottom)), near, far,
    };
  }
  return project;
}

function* allPixels({ left, right, top, bottom }: PixelBounds): Generator<Pixel> {
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) yield { x, y };
}

const defaultOrder = [4, 3, 5, 2, 6, 1, 7, 0, 8];
const orbitOrder = [2, 1, 3, 0, 4];
function* samplePixels(bounds: PixelBounds, isDefault: boolean): Generator<Pixel> {
  const { left, right, top, bottom } = bounds;
  const width = right - left + 1;
  const height = bottom - top + 1;
  const order = isDefault ? defaultOrder : orbitOrder;
  const seen = new Set<number>();
  const pixels = function* () {
    for (const row of order) for (const column of order) {
      yield { x: left + Math.floor((column + 0.5) * width / order.length),
        y: top + Math.floor((row + 0.5) * height / order.length) };
    }
    if (width * height <= 128) yield* allPixels(bounds);
  };
  for (const { x, y } of pixels()) {
    const key = x - left + (y - top) * width;
    if (seen.has(key)) continue;
    seen.add(key);
    yield { x, y };
  }
}

function viewport(width: number, height: number) {
  const rect = new DOMRect(0, 0, width, height);
  scene.camera.aspect = width / height;
  scene.camera.zoom = Math.min(1.6, scene.camera.aspect / 0.5);
  scene.camera.updateProjectionMatrix();
  return rect;
}

const cvEye = [6.9398402613, 3.2, 41.9838624075] as const;
const cvTarget = [1.5, 1.3, -6.9] as const;

it('keeps the panned CV GLB selectable at the exact pose from review', () => {
  const rect = viewport(1100, 700);
  scene.setCamera(new Vector3(...cvEye), new Vector3(...cvTarget));
  scene.cutaway(null);
  const bounds = projector(rect)(scene.boxes.get('cv')!)!;
  const pixels = [...allPixels(bounds)];
  const bare = pixels.filter(({ x, y }) => scene.before(rect, x, y) === 'cv');
  const furnished = bare.filter(({ x, y }) => scene.after(rect, x, y) === 'cv');
  if (process.env.ROOM_DECOR_ORBIT_STATS) console.info('Panned CV pixels', bare.length, furnished.length);
  expect(bare).toHaveLength(34);
  expect(furnished.length).toBeGreaterThan(0);
  vi.spyOn(scene.canvas, 'getBoundingClientRect').mockReturnValue(rect);
  try {
    const picker = createScreenPicker(scene.canvas, scene.camera, scene.objects, scene.roots);
    const point = picker.screenPoint('cv');
    expect(point).not.toBeNull();
    expect(picker.firstHitAt(point!.x, point!.y)).toBe('cv');
  } finally {
    vi.restoreAllMocks();
  }
});

function overlaps(prop: PixelBounds, decor: PixelBounds) {
  return decor.near <= prop.far
    && decor.left <= prop.right && decor.right >= prop.left
    && decor.top <= prop.bottom && decor.bottom >= prop.top;
}

it.each([[1100, 700], [390, 844]])('preserves GLB selection across Overview orbit and pan at %i×%i', (width, height) => {
  const rect = viewport(width, height);
  const { controls } = scene;
  const focuses = [null, ...HOUSE.rooms.map(({ id }) => id)];
  const distances = [controls.minDistance, 12, 24, controls.maxDistance];
  const inclinations = [controls.minPolarAngle, Math.PI / 3, 5 * Math.PI / 12, controls.maxPolarAngle];
  const azimuths = Array.from({ length: 8 }, (_, i) => i * Math.PI / 4 - Math.PI);
  const offset = new Vector3();
  const spherical = new Spherical();
  const losses: string[] = [];
  const defaultLosses: string[] = [];
  const stats = { poses: 0, disjoint: 0, selectable: 0, lost: 0, defaultRays: 0, defaultLostRays: 0 };
  const panTargets = new Map<string, Vector3>();
  function addPan(x: number, z: number) {
    panTargets.set(`${x},${z}`, new Vector3(x, HOUSE.height / 2, z));
  }
  for (const focus of focuses) {
    const { target: [x, , z] } = overviewPose(focus);
    addPan(x, z);
  }
  for (const x of [-6.9, 0, 6.9]) for (const z of [-6.9, 0, 6.9]) addPan(x, z);
  addPan(cvTarget[0], cvTarget[2]);
  const covered = new Set<string>();
  const crossRoom = new Set<string>();

  function sample(position: Vector3, target: Vector3, activeFocuses: readonly (RoomId | null)[], isDefault: boolean) {
    scene.setCamera(position, target);
    const project = projector(rect);
    const furniture = scene.decorBoxes.flatMap(({ root, bounds }) => {
      const projected = project(bounds);
      return projected ? [{ root, projected }] : [];
    });
    const props = [...scene.boxes].flatMap(([id, bounds]) => {
      const projected = project(bounds);
      if (!projected) return [];
      const blockers = furniture.filter((decor) => overlaps(projected, decor.projected));
      if (!isDefault && !blockers.length) {
        stats.disjoint += activeFocuses.length;
        return [];
      }
      return [{ id, projected, blockers }];
    });
    stats.poses += activeFocuses.length;
    if (!props.length) return;
    const byCutaway = new Map<string, Map<string, { bare: number; furnished: number }>>();
    for (const focus of activeFocuses) {
      const mask = scene.cutaway(focus);
      let checked = byCutaway.get(mask);
      if (!checked) byCutaway.set(mask, checked = new Map());
      for (const { id, projected, blockers } of props) {
        const visibleBlockers = blockers.filter(({ root }) => root.parent?.visible);
        if (!isDefault && !visibleBlockers.length) {
          stats.disjoint++;
          continue;
        }
        let counts = checked.get(id);
        if (!counts) {
          counts = { bare: 0, furnished: 0 };
          for (const { x, y } of samplePixels(projected, isDefault)) {
            if (scene.before(rect, x, y) !== id) continue;
            counts.bare++;
            const canBlock = visibleBlockers.some(({ projected: { left, right, top, bottom } }) =>
              x >= left && x <= right && y >= top && y <= bottom);
            if ((!isDefault && !canBlock) || scene.after(rect, x, y) === id) counts.furnished++;
            if (!isDefault && counts.furnished) break;
          }
          const area = (projected.right - projected.left + 1) * (projected.bottom - projected.top + 1);
          if (!isDefault && counts.bare && !counts.furnished && area > 128 && area <= 4096) {
            // Một điểm sát mép có thể lọt giữa các ô lấy mẫu lúc vật ở xa.
            for (const { x, y } of allPixels(projected)) {
              if (scene.after(rect, x, y) !== id) continue;
              counts.furnished++;
              break;
            }
          }
          checked.set(id, counts);
        }
        const { bare, furnished } = counts;
        if (!bare) continue;
        covered.add(id);
        stats.selectable++;
        if (focus && objectRoom(id) !== focus) crossRoom.add(id);
        if (isDefault) stats.defaultRays += bare;
        const details = () => `${focus ?? 'house'}/${id} eye=${scene.camera.position.toArray()} target=${target.toArray()} rays=${bare}/${furnished} envelopes=${visibleBlockers.map(({ root }) => root.name)}`;
        if (isDefault && bare !== furnished) {
          stats.defaultLostRays += bare - furnished;
          defaultLosses.push(details());
        }
        if (!furnished) {
          stats.lost++;
          losses.push(details());
        }
      }
    }
  }

  for (const focus of focuses) {
    const pose = overviewPose(focus);
    sample(new Vector3(...pose.position), new Vector3(...pose.target), [focus], true);
  }
  for (const { id, position: [x, , z] } of ROOM_OBJECTS) {
    const target = new Vector3(x, HOUSE.height / 2, z);
    for (const focus of [null, objectRoom(id)]) {
      const pose = overviewPose(focus);
      const position = new Vector3(...pose.position).sub(new Vector3(...pose.target)).add(target);
      sample(position, target, [focus], true);
    }
  }
  for (const target of panTargets.values()) {
    for (const azimuth of azimuths) for (const polar of inclinations) for (const distance of distances) {
      offset.setFromSpherical(spherical.set(distance, polar, azimuth)).add(target);
      sample(offset, target, focuses, false);
    }
  }
  sample(new Vector3(...cvEye), new Vector3(...cvTarget), focuses, false);
  if (process.env.ROOM_DECOR_ORBIT_STATS) console.info(`${width}×${height}`, stats, { losses, defaultLosses });
  expect(covered.size).toBe(ROOM_OBJECTS.length);
  expect(crossRoom.size).toBeGreaterThan(0);
  expect(stats.defaultRays).toBeGreaterThan(0);
  expect(defaultLosses).toEqual([]);
  expect(losses).toEqual([]);
}, 120_000);
