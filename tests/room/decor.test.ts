import { Box3, BoxGeometry, Group, Mesh, MeshStandardMaterial, PerspectiveCamera, Raycaster, Scene, Vector3, type Object3D } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { overviewPose, wallsToHide } from '../../src/room/camera';
import { createDecor } from '../../src/room/decor';
import { DECOR_LAYOUT, decorColliders, type DecorPlacement } from '../../src/room/decor-layout';
import { createEffects } from '../../src/room/effects';
import { HOUSE, objectRoom, viewPoint } from '../../src/room/house';
import { createRoomHitTest, idFromObject } from '../../src/room/picking';
import { ROOM_OBJECTS } from '../../src/room/registry';
import { applyThemeScene, createScene, disposeScene, setWallCutaway } from '../../src/room/scene';
import { createScreenPicker } from '../../src/room/screen-picking';
import { themeScene } from '../../src/room/theme-scene';

const cleanups: Array<() => void> = [];
const quality = { shadows: false, pixelRatioMax: 1 };
afterEach(() => cleanups.splice(0).reverse().forEach((dispose) => dispose()));

function furnished() {
  const parts = createScene({ quality, theme: themeScene('dark') });
  cleanups.push(() => disposeScene(parts.scene));
  const walls = new Map(parts.walls.map(({ id, mesh }) => [id, mesh]));
  const decor = createDecor({ scene: parts.scene, walls, placements: DECOR_LAYOUT, showWallDecor: true });
  parts.scene.updateMatrixWorld(true);
  return { parts, decor, walls };
}

function aim(camera: PerspectiveCamera, x: number, y: number, z: number, target: Vector3) {
  camera.position.set(x, y, z);
  camera.lookAt(target);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}

describe('room decor', () => {
  it('blocks visible decor rays and ignores nested models on a hidden wall', () => {
    const scene = new Scene();
    cleanups.push(() => disposeScene(scene));
    const wall = new Mesh(new BoxGeometry(3, 3, 0.1), new MeshStandardMaterial());
    wall.position.z = -1;
    wall.raycast = (ray, hits) => { if (wall.visible) Mesh.prototype.raycast.call(wall, ray, hits); };
    const target = new Mesh(new BoxGeometry(0.4, 0.4, 0.4), new MeshStandardMaterial());
    target.userData.roomId = 'bookshelf';
    scene.add(wall, target);
    const shelf: DecorPlacement = {
      id: 'test-shelf', model: 'wall-shelf', room: 'duckcy', position: [0, 0, 1], yaw: 0,
      size: [0.6, 0.4, 0.32], wallId: 'test-wall',
    };
    const { floorOccluders, roots } = createDecor({
      scene, walls: new Map([['test-wall', wall]]), placements: [shelf], showWallDecor: true,
    });
    expect(floorOccluders).toEqual([]);
    const root = roots.get(shelf.id)!;
    expect(root.parent).toBe(wall);
    const mesh = root.children[0];
    const nested = new Group();
    nested.add(mesh);
    root.add(nested);
    expect(idFromObject(mesh)).toBeNull();
    scene.updateMatrixWorld(true);

    const camera = new PerspectiveCamera(60, 1, 0.08, 90);
    aim(camera, 0, 0, 4, new Vector3());
    const hit = createRoomHitTest(camera, [wall, target]);
    const rect = new DOMRect(0, 0, 800, 800);
    expect(hit(rect, 400, 400)).toBeNull();
    wall.visible = false;
    expect(hit(rect, 400, 400)).toBe('bookshelf');
    wall.visible = true;
    expect(hit(rect, 400, 400)).toBeNull();
  });

  it('keeps all envelopes clear of props, matches floor colliders and leaves the window open', () => {
    const { parts, decor, walls } = furnished();
    expect(decor.roots.size).toBe(13);
    expect(decor.floorOccluders).toHaveLength(7);
    expect(parts.objects.size).toBe(17);
    const furniture = DECOR_LAYOUT.map((placement) => {
      const root = decor.roots.get(placement.id)!;
      expect(root.parent).toBe(placement.wallId ? walls.get(placement.wallId) : parts.scene);
      if (placement.wallId) {
        const wall = HOUSE.walls.find(({ id }) => id === placement.wallId)!;
        expect(wall.between).toContain(placement.room);
      }
      return { placement, bounds: new Box3().setFromObject(root) };
    });
    for (const [i, { placement, bounds }] of furniture.entries()) {
      for (const { id } of ROOM_OBJECTS) {
        const prop = new Box3().setFromObject(parts.objects.get(id)!);
        expect(bounds.intersectsBox(prop), `${placement.id} / ${id}`).toBe(false);
      }
      for (const { bounds: other } of furniture.slice(i + 1)) {
        expect(bounds.intersectsBox(other), placement.id).toBe(false);
      }
      if (!placement.wallId) {
        const [expected] = decorColliders([placement]);
        expect(bounds.min.y, placement.id).toBeCloseTo(0);
        expect(bounds.min.x, placement.id).toBeCloseTo(expected.minX, 7);
        expect(bounds.max.x, placement.id).toBeCloseTo(expected.maxX, 7);
        expect(bounds.min.z, placement.id).toBeCloseTo(expected.minZ, 7);
        expect(bounds.max.z, placement.id).toBeCloseTo(expected.maxZ, 7);
      }
    }
    const frame = decor.roots.get('duckcy-window-frame')!;
    const pane = new Box3().setFromObject(parts.pane);
    const z = pane.max.z + 0.5;
    const cast = (x: number, y: number) => new Raycaster(new Vector3(x, y, z), new Vector3(0, 0, -1)).intersectObject(frame);
    for (const x of [pane.min.x + 0.001, 0, pane.max.x - 0.001]) {
      for (const y of [pane.min.y + 0.001, 1.86, pane.max.y - 0.001]) expect(cast(x, y)).toHaveLength(0);
    }
    expect(cast(0.65, 1.86).length).toBeGreaterThan(0);
  });

  it('keeps all prop rays reachable from the existing Walk stops and room overviews', () => {
    const { parts, decor } = furnished();
    const { camera, objects, occluders } = parts;
    const rect = new DOMRect(0, 0, 1200, 800);
    const canvas = document.createElement('canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(rect);
    const picker = createScreenPicker(canvas, camera, objects, [...objects.values(), ...occluders, ...decor.floorOccluders]);
    const visible = (id: string, mode: string) => {
      const point = picker.screenPoint(id);
      expect(point, `${mode} / ${id}`).not.toBeNull();
      expect(picker.firstHitAt(point!.x, point!.y), `${mode} / ${id}`).toBe(id);
    };
    camera.aspect = rect.width / rect.height;
    for (const { id } of ROOM_OBJECTS) {
      setWallCutaway(parts, new Set());
      const point = viewPoint(id);
      camera.fov = 70;
      aim(camera, point.x, 1.55, point.z, new Box3().setFromObject(objects.get(id)!).getCenter(new Vector3()));
      visible(id, 'Walk');

      const room = objectRoom(id);
      const { position, target } = overviewPose(room);
      const focus = new Vector3(...target);
      camera.fov = 52;
      aim(camera, ...position, focus);
      setWallCutaway(parts, wallsToHide(camera.position, focus, room, new Set()));
      visible(id, 'Overview');
    }
  });

  it('leaves space around nearby decor for the prop effect paths in both modes', async () => {
    const { parts, decor } = furnished();
    const effects = createEffects({
      scene: parts.scene, objects: parts.objects, camera: parts.camera, reduced: () => false,
      requestFrame: () => {}, sendDuck: () => {}, tags: () => ['A', 'B', 'C'],
    });
    cleanups.push(() => effects.dispose());
    const furniture = DECOR_LAYOUT.map(({ id, room }) => ({ id, room, bounds: new Box3().setFromObject(decor.roots.get(id)!) }));
    for (const { id } of ROOM_OBJECTS) {
      const root = parts.objects.get(id)!;
      const room = objectRoom(id);
      const nearby = furniture.filter((item) => item.room === room);
      const view = viewPoint(id);
      const target = new Box3().setFromObject(root).getCenter(new Vector3());
      const overview = overviewPose(room);
      for (const mode of ['walk', 'overview']) {
        if (mode === 'walk') aim(parts.camera, view.x, 1.55, view.z, target);
        else aim(parts.camera, ...overview.position, new Vector3(...overview.target));
        const check = (object: Object3D) => {
          if (!(object instanceof Mesh)) return;
          const bounds = new Box3().setFromObject(object);
          for (const decor of nearby) {
            expect(bounds.intersectsBox(decor.bounds), `${mode} / ${id} / ${decor.id}`).toBe(false);
          }
        };
        const checkPath = () => {
          for (let frame = 0; frame < 60; frame++) {
            const animating = effects.update(20);
            parts.scene.updateMatrixWorld(true);
            root.traverseVisible(check);
            parts.scene.getObjectByName(`room-effect-${id}`)?.traverseVisible(check);
            if (!animating) return;
          }
          throw new Error(`Effect did not settle: ${id}`);
        };
        const done = effects.play(id);
        expect(effects.active()).toBe(id);
        checkPath();
        await done;
        const returned = effects.finish();
        checkPath();
        await returned;
      }
    }
  });

  it('keeps neutral materials across themes and disposes shared geometry and materials once', () => {
    const { parts, decor } = furnished();
    const resources = new Set<{ dispose(): void }>();
    const meshes: Mesh[] = [];
    for (const root of decor.roots.values()) root.traverse((child) => {
      if (!(child instanceof Mesh)) return;
      meshes.push(child);
      resources.add(child.geometry);
      resources.add(child.material as MeshStandardMaterial);
    });
    const colors = () => meshes.map(({ material }) => (material as MeshStandardMaterial).color.getHexString());
    const before = colors();
    for (const name of ['light', 'forest', 'ocean', 'sunset', 'dark']) {
      applyThemeScene(parts, themeScene(name));
      expect(colors()).toEqual(before);
    }
    const disposals = [...resources].map((resource) => vi.spyOn(resource, 'dispose'));
    disposeScene(parts.scene);
    for (const dispose of disposals) expect(dispose).toHaveBeenCalledOnce();
  });
});
