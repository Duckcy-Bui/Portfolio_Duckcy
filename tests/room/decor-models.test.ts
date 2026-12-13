import { readFile } from 'node:fs/promises';
import { Box3, BoxGeometry, Group, Mesh, MeshStandardMaterial, PlaneGeometry, Raycaster, Texture, Vector3, type Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, expect, it, vi } from 'vitest';
import { overviewPose, wallsToHide } from '../../src/room/camera';
import { createDecor } from '../../src/room/decor';
import { DECOR_LAYOUT } from '../../src/room/decor-layout';
import { HOUSE, viewPoint } from '../../src/room/house';
import { loadModels } from '../../src/room/loader';
import { idFromObject } from '../../src/room/picking';
import { getObject, ROOM_OBJECTS } from '../../src/room/registry';
import { disposeObject } from '../../src/room/resources';
import { applyThemeScene, createScene, replaceRoomModel, setWallCutaway } from '../../src/room/scene';
import { createScreenPicker } from '../../src/room/screen-picking';
import { themeScene } from '../../src/room/theme-scene';
import { eyeHeight, walkFov } from '../../src/room/walk';
import { roomGlb } from '../e2e/fixtures/room-glb';

const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).reverse().forEach((cleanup) => cleanup());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function furnished(placements = DECOR_LAYOUT) {
  const parts = createScene({ quality: { shadows: false, pixelRatioMax: 1 }, theme: themeScene('dark') });
  const dispose = vi.fn(() => disposeObject(parts.scene));
  cleanups.push(() => { if (!dispose.mock.calls.length) dispose(); });
  const decor = createDecor({
    scene: parts.scene, walls: new Map(parts.walls.map(({ id, mesh }) => [id, mesh])), pane: parts.pane, placements, showWallDecor: true,
  });
  parts.scene.updateMatrixWorld(true);
  return { parts, decor, dispose };
}

function meshGroup(material = new MeshStandardMaterial({ color: '#b36c43', map: new Texture() })) {
  const mesh = new Mesh(new BoxGeometry(2, 3, 1), material);
  mesh.position.set(5, -1, 4);
  mesh.userData.roomId = 'metadata-id';
  const child = new Group().add(mesh);
  child.position.set(-1, 2, -3);
  return { root: new Group().add(child), mesh, material };
}

function scanPane(pane: Box3, frame: Object3D) {
  const front = Math.max(pane.max.z, new Box3().setFromObject(frame, true).max.z) + 1;
  const ray = new Raycaster(new Vector3(0, 0, front), new Vector3(0, 0, -1), 0, front - pane.max.z);
  let checked = 0;
  let blocked = 0;
  // Chọn 47 × 53 ô giữa từ lưới 81 × 81 trên mặt kính thật.
  for (let row = 14; row < 67; row++) for (let column = 17; column < 64; column++) {
    ray.ray.origin.set(
      pane.min.x + (column + 0.5) / 81 * (pane.max.x - pane.min.x),
      pane.min.y + (row + 0.5) / 81 * (pane.max.y - pane.min.y),
      front,
    );
    checked++;
    if (ray.intersectObject(frame).length) blocked++;
  }
  return { checked, blocked };
}

it('normalizes a nested off-centre mesh and keeps its stable raycasting root', () => {
  const { parts, decor } = furnished();
  const planter = decor.roots.get('hall-planter')!;
  const shelf = decor.roots.get('skills-wall-shelf')!;
  const plan = DECOR_LAYOUT.find(({ id }) => id === 'hall-planter')!;
  const shelfPlan = DECOR_LAYOUT.find(({ id }) => id === 'skills-wall-shelf')!;
  const model = meshGroup();
  const wallModel = meshGroup();
  decor.replaceModel('planter', model.root);
  decor.replaceModel('wall-shelf', wallModel.root);

  expect(decor.roots.get(plan.id)).toBe(planter);
  expect(decor.roots.get(shelfPlan.id)).toBe(shelf);
  expect(decor.floorOccluders).toContain(planter);
  expect(idFromObject(model.mesh)).toBeNull();
  expect(idFromObject(wallModel.mesh)).toBeNull();
  expect(decor.modelState()[plan.id]).toBe('glb');
  expect(decor.modelState()[shelfPlan.id]).toBe('glb');
  const floorBounds = new Box3().setFromObject(planter, true);
  const wallBounds = new Box3().setFromObject(shelf, true);
  expect(floorBounds.min.y).toBeCloseTo(0);
  expect(floorBounds.getCenter(new Vector3()).x).toBeCloseTo(plan.position[0]);
  expect(floorBounds.getCenter(new Vector3()).z).toBeCloseTo(plan.position[2]);
  wallBounds.getCenter(new Vector3()).toArray().forEach((centre, i) => expect(centre).toBeCloseTo(shelfPlan.position[i]));
  for (const [bounds, placement] of [[floorBounds, plan], [wallBounds, shelfPlan]] as const) {
    bounds.getSize(new Vector3()).toArray().forEach((edge, i) => expect(edge).toBeLessThanOrEqual(placement.size[i] + 1e-9));
  }
  const color = model.material.color.getHex();
  const texture = model.material.map;
  for (const theme of ['dark', 'light', 'forest', 'ocean', 'sunset']) {
    applyThemeScene(parts, themeScene(theme));
    expect(model.mesh.material.color.getHex()).toBe(color);
    expect(model.mesh.material.map).toBe(texture);
  }

  const centre = wallBounds.getCenter(new Vector3());
  const ray = new Raycaster(centre.clone().add(new Vector3(0, 0, -2)), new Vector3(0, 0, 1));
  expect(ray.intersectObject(shelf).length).toBeGreaterThan(0);
  setWallCutaway(parts, new Set([shelfPlan.wallId!]));
  expect(ray.intersectObject(shelf)).toEqual([]);
});

it('shares resources across all three copies and retires old placeholders exactly once', () => {
  const { decor, dispose } = furnished();
  const planters = DECOR_LAYOUT.filter(({ model }) => model === 'planter').map(({ id }) => decor.roots.get(id)!);
  const old = planters.map((root) => root.children[0] as Mesh);
  const oldGeometry = [...new Set(old.map(({ geometry }) => geometry))].map((geometry) => vi.spyOn(geometry, 'dispose'));
  const oldMaterial = vi.spyOn(old[0].material as MeshStandardMaterial, 'dispose');
  const { root, mesh, material } = meshGroup();
  const resources = [mesh.geometry, material, material.map!].map((value) => vi.spyOn(value, 'dispose'));
  decor.replaceModel('planter', root);
  const newMeshes: Mesh[] = [];
  for (const group of planters) group.traverse((node) => { if (node instanceof Mesh) newMeshes.push(node); });
  expect(newMeshes).toHaveLength(3);
  expect(new Set(newMeshes)).toHaveLength(3);
  expect(newMeshes.every((copy) => copy.geometry === mesh.geometry && copy.material === material)).toBe(true);
  [...oldGeometry, oldMaterial].forEach((spy) => expect(spy).toHaveBeenCalledOnce());
  resources.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  dispose();
  [...resources, ...oldGeometry, oldMaterial].forEach((spy) => expect(spy).toHaveBeenCalledOnce());
});

it('keeps a material also used by a different placeholder alive during both swaps', () => {
  const { decor, dispose } = furnished();
  const bench = decor.roots.get('hall-bench')!.children[0] as Mesh;
  const shared = bench.material as MeshStandardMaterial;
  const released = vi.spyOn(shared, 'dispose');
  const planter = meshGroup(shared);
  decor.replaceModel('planter', planter.root);
  expect(released).not.toHaveBeenCalled();
  const replacement = meshGroup();
  decor.replaceModel('hall-bench', replacement.root);
  expect(released).not.toHaveBeenCalled();
  expect(planter.mesh.material).toBe(shared);
  dispose();
  expect(released).toHaveBeenCalledOnce();
});

it('rejects a solid window donor before transferring ownership or changing the placeholder', () => {
  const { decor } = furnished();
  const frame = decor.roots.get('duckcy-window-frame')!;
  const original = frame.children[0];
  const donor = meshGroup();
  const release = vi.spyOn(donor.mesh.geometry, 'dispose');
  expect(() => decor.replaceModel('window-frame', donor.root)).toThrow(/opening/i);
  expect(frame.children).toEqual([original]);
  expect(decor.modelState()['duckcy-window-frame']).toBe('placeholder');
  expect(donor.root.parent).toBeNull();
  expect(release).not.toHaveBeenCalled();
  disposeObject(donor.root);
  expect(release).toHaveBeenCalledOnce();
});

it('rejects four window slats that cover the pane between the old sample rays', () => {
  const { parts, decor } = furnished();
  const root = decor.roots.get('duckcy-window-frame')!;
  const original = root.children[0];
  const donor = new Group();
  const material = new MeshStandardMaterial();
  for (const [bottom, top] of [[-0.365, -0.19], [-0.175, -0.0075], [0.0075, 0.175], [0.19, 0.365]]) {
    const bar = new Mesh(new BoxGeometry(1.36, top - bottom, 0.18), material);
    bar.position.y = (top + bottom) / 2;
    donor.add(bar);
  }
  const release = vi.spyOn(material, 'dispose');
  const rays = vi.spyOn(Raycaster.prototype, 'intersectObject');
  try {
    expect(() => decor.replaceModel('window-frame', donor)).toThrow(/opening/i);
    expect(rays.mock.calls.length).toBeLessThanOrEqual(150);
    expect(root.children).toEqual([original]);
    expect(decor.modelState()['duckcy-window-frame']).toBe('placeholder');
    expect(donor.parent).toBeNull();
    expect(release).not.toHaveBeenCalled();
    rays.mockRestore();
    // Donor đã có đúng kích thước mount. Gắn tạm để đo tại vị trí của khung.
    root.add(donor);
    root.updateWorldMatrix(true, true);
    const { checked, blocked } = scanPane(new Box3().setFromObject(parts.pane, true), donor);
    expect(checked).toBe(2491);
    expect(blocked / checked).toBeGreaterThanOrEqual(0.05);
  } finally {
    if (donor.parent === root) donor.removeFromParent();
    if (!donor.parent) disposeObject(donor);
  }
});

it('allows a donor behind the actual pane front', () => {
  const { parts, decor } = furnished();
  parts.pane.position.z += 0.25;
  const donor = meshGroup();
  const rays = vi.spyOn(Raycaster.prototype, 'intersectObject');
  try {
    decor.replaceModel('window-frame', donor.root);
    expect(decor.modelState()['duckcy-window-frame']).toBe('glb');
    expect(rays.mock.calls.length).toBeLessThanOrEqual(150);
  } finally {
    if (!donor.root.parent) disposeObject(donor.root);
  }
});

it.each([
  ['plane', () => new PlaneGeometry(1, 1).rotateX(-Math.PI / 2)],
  ['thin slab', () => new BoxGeometry(1, 0.001, 1)],
] as const)('keeps the planter placeholders when a %s has negligible height', (_kind, makeGeometry) => {
  const { decor } = furnished();
  const planters = ['hall-planter', 'duckcy-planter', 'skills-planter'].map((id) => decor.roots.get(id)!);
  const placeholders = planters.map((root) => root.children[0]);
  const geometry = makeGeometry();
  const donor = new Group().add(new Mesh(geometry, new MeshStandardMaterial()));
  const release = vi.spyOn(geometry, 'dispose');
  try {
    expect(() => decor.replaceModel('planter', donor)).toThrow(/height/i);
    expect(decor.modelState()).toMatchObject({
      'hall-planter': 'placeholder', 'duckcy-planter': 'placeholder', 'skills-planter': 'placeholder',
    });
    planters.forEach((root, index) => expect(root.children).toEqual([placeholders[index]]));
    expect(donor.parent).toBeNull();
    expect(release).not.toHaveBeenCalled();
  } finally {
    if (!donor.parent) disposeObject(donor);
  }
});

it('keeps the pane and all interactive picks with the approved real GLBs', async () => {
  const { parts, decor } = furnished();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:window-frame-fixture'; }
    static revokeObjectURL() {}
  });
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }));
  const modelIds = ROOM_OBJECTS.map(({ id }) => id);
  const propUrls = Object.fromEntries(ROOM_OBJECTS.map(({ id, model }) => [id, `${model}.glb`]));
  const decorIds = [...new Set(DECOR_LAYOUT.map(({ model }) => model))];
  const decorUrls = Object.fromEntries(decorIds.map((id) => [id, `decor/decor-${id}.glb`]));
  const urls = new Set([...Object.values(propUrls), ...Object.values(decorUrls)]);
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === 'blob:window-frame-fixture') return new Response(new Uint8Array(1));
    if (!urls.has(url)) throw new Error('Unexpected model resource request');
    return new Response(Uint8Array.from(await readFile('src/room/models/' + url)));
  });
  expect(await loadModels(modelIds, propUrls, {
    onProgress() {},
    onModel: (id, model) => replaceRoomModel(parts, getObject(id)!, model),
  })).toEqual({ loaded: modelIds, failed: [] });
  const { loadDecorModels } = await import('../../src/room/decor-models');
  expect(await loadDecorModels({
    decor, placements: DECOR_LAYOUT, urls: decorUrls, signal: new AbortController().signal, onChange() {},
  })).toEqual({ loaded: decorIds, failed: [] });
  expect(decor.modelState()).toEqual(Object.fromEntries(DECOR_LAYOUT.map(({ id }) => [id, 'glb'])));
  const pane = new Box3().setFromObject(parts.pane, true);
  const frame = decor.roots.get('duckcy-window-frame')!;
  const bounds = new Box3().setFromObject(frame, true);
  expect(bounds.min.x).toBeLessThan(pane.min.x);
  expect(bounds.max.x).toBeGreaterThan(pane.max.x);
  expect(bounds.min.y).toBeLessThan(pane.min.y);
  expect(bounds.max.y).toBeGreaterThan(pane.max.y);
  for (const u of [0.2, 0.5, 0.8]) for (const v of [0.2, 0.5, 0.8]) {
    const x = pane.min.x + u * (pane.max.x - pane.min.x);
    const y = pane.min.y + v * (pane.max.y - pane.min.y);
    const ray = new Raycaster(new Vector3(x, y, bounds.max.z + 1), new Vector3(0, 0, -1));
    expect(ray.intersectObject(frame)).toEqual([]);
    expect(ray.ray.intersectBox(pane, new Vector3())).not.toBeNull();
  }
  expect(scanPane(pane, frame)).toEqual({ checked: 2491, blocked: 0 });

  const { camera, objects, occluders } = parts;
  const canvas = document.createElement('canvas');
  const picker = createScreenPicker(canvas, camera, objects, [...objects.values(), ...occluders, ...decor.floorOccluders]);
  const aim = (position: Vector3, target: Vector3) => {
    camera.position.copy(position);
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  };
  const assertPick = (id: string, context: string) => {
    const point = picker.screenPoint(id);
    expect(point, `${context}/${id}`).not.toBeNull();
    expect(picker.firstHitAt(point!.x, point!.y), `${context}/${id}`).toBe(id);
  };
  const rect = vi.spyOn(canvas, 'getBoundingClientRect');
  for (const [width, height] of [[1100, 700], [390, 844]]) {
    rect.mockReturnValue(new DOMRect(0, 0, width, height));
    camera.aspect = width / height;
    camera.fov = 52;
    camera.zoom = Math.min(1.6, camera.aspect / 0.5);
    const hidden = new Set<string>();
    for (const focus of [null, ...HOUSE.rooms.map(({ id }) => id)]) {
      const pose = overviewPose(focus);
      const target = new Vector3(...pose.target);
      aim(new Vector3(...pose.position), target);
      setWallCutaway(parts, wallsToHide(camera.position, target, focus, hidden));
      for (const id of HOUSE.rooms.find(({ id }) => id === focus)?.objectIds ?? modelIds) assertPick(id, `Overview ${width}/${focus}`);
    }
    setWallCutaway(parts, new Set());
    camera.fov = walkFov;
    camera.zoom = 1;
    for (const id of modelIds) {
      const view = viewPoint(id);
      const centre = new Box3().setFromObject(objects.get(id)!).getCenter(new Vector3());
      aim(new Vector3(view.x, eyeHeight, view.z), centre);
      assertPick(id, `Walk ${width}`);
    }
  }
});

it('loads visible enabled decor ids once and preserves placeholders for missing or failed URLs', async () => {
  const placements = DECOR_LAYOUT.filter(({ model }) => model !== 'wall-display');
  const { decor } = furnished(placements);
  const fetchModel = vi.fn(async (url: string) => url === '/bench.glb'
    ? new Response(null, { status: 404 }) : new Response(Uint8Array.from(roomGlb())));
  vi.stubGlobal('fetch', fetchModel);
  vi.spyOn(GLTFLoader.prototype, 'parse').mockImplementation((_bytes, _path, ready) => {
    ready({ scene: meshGroup().root, animations: [] } as never);
  });
  const { loadDecorModels } = await import('../../src/room/decor-models');
  const onChange = vi.fn();
  const report = await loadDecorModels({
    decor, placements,
    urls: { 'hall-bench': '/bench.glb', planter: '/planter.glb', 'wall-display': '/disabled.glb' },
    signal: new AbortController().signal, onChange,
  });
  expect(fetchModel.mock.calls.map(([url]) => url)).toEqual(['/bench.glb', '/planter.glb']);
  expect(report).toEqual({ loaded: ['planter'], failed: [{ id: 'hall-bench', reason: 'load-error' }] });
  expect(onChange).toHaveBeenCalledOnce();
  expect(decor.modelState()).toMatchObject({
    'hall-planter': 'glb', 'skills-planter': 'glb', 'duckcy-planter': 'glb',
    'hall-bench': 'placeholder', 'skills-wall-shelf': 'placeholder',
  });
  expect(decor.modelState()).not.toHaveProperty('projects-wall-display');
});

it('discards late decor after dispose without swapping or disposing shared resources twice', async () => {
  const { decor, dispose } = furnished();
  const donor = meshGroup();
  donor.root.add(donor.mesh.clone());
  const resources = [donor.mesh.geometry, donor.material, donor.material.map!].map((value) => vi.spyOn(value, 'dispose'));
  const parsed = Promise.withResolvers<() => void>();
  vi.spyOn(GLTFLoader.prototype, 'parse').mockImplementation((_bytes, _path, ready) => {
    parsed.resolve(() => ready({ scene: donor.root, animations: [] } as never));
  });
  vi.stubGlobal('fetch', async () => new Response(Uint8Array.from(roomGlb())));
  const replaceModel = vi.spyOn(decor, 'replaceModel');
  const { loadDecorModels } = await import('../../src/room/decor-models');
  const lifetime = new AbortController();
  const onChange = vi.fn();
  const pending = loadDecorModels({
    decor, placements: DECOR_LAYOUT, urls: { planter: '/late.glb' }, signal: lifetime.signal, onChange,
  });
  const finishParse = await parsed.promise;
  lifetime.abort();
  dispose();
  finishParse();
  expect(await pending).toEqual({ loaded: [], failed: [] });
  expect(replaceModel).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
  resources.forEach((spy) => expect(spy).toHaveBeenCalledOnce());
});
