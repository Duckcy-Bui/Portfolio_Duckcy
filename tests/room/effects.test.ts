import { Box3, BoxGeometry, Group, Light, Mesh, MeshStandardMaterial, type Object3D, PerspectiveCamera, Scene, Sprite, Texture, Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDuckController } from '../../src/room/duck';
import { createEffects, EFFECT_FOR, type EffectOptions, type Effects } from '../../src/room/effects';
import { HOUSE } from '../../src/room/house';
import { makePlaceholder } from '../../src/room/placeholders';
import { ROOM_OBJECTS } from '../../src/room/registry';
import { disposeObject } from '../../src/room/resources';
import { highlightRoomObject } from '../../src/room/scene';

const constructed = vi.hoisted(() => ({ count: 0 }));
vi.mock('three', async (importOriginal) => {
  const original = await importOriginal<typeof import('three')>();
  const track = <T extends new (...args: never[]) => unknown>(Constructor: T): T => new Proxy(Constructor, {
    construct(target, args, newTarget) {
      constructed.count++;
      return Reflect.construct(target, args, newTarget);
    },
  });
  return {
    ...original,
    Vector3: track(original.Vector3),
    Quaternion: track(original.Quaternion),
    Matrix4: track(original.Matrix4),
    Euler: track(original.Euler),
    Box3: track(original.Box3),
    Group: track(original.Group),
    Mesh: track(original.Mesh),
    Sprite: track(original.Sprite),
    CanvasTexture: track(original.CanvasTexture),
  };
});

const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).reverse().forEach((cleanup) => cleanup());
  vi.restoreAllMocks();
});

function pose(object: Group) {
  return { position: object.position.toArray(), quaternion: object.quaternion.toArray(), scale: object.scale.toArray() };
}

function fixture(ids: string[], reduced = false, tags: readonly string[] = ['First', 'Second'], customize?: (objects: Map<string, Group>) => void) {
  const scene = new Scene();
  const camera = new PerspectiveCamera(52, 1, 0.08, 80);
  camera.position.set(0, 16, 10);
  camera.lookAt(0, 0, 0);
  const objects = new Map(ROOM_OBJECTS.filter(({ id }) => ids.includes(id)).map((def) => {
    const object = makePlaceholder(def);
    object.position.fromArray(def.position);
    object.rotation.y = def.rotationY;
    return [def.id, object] as const;
  }));
  scene.add(...objects.values());
  customize?.(objects);
  const requestFrame = vi.fn();
  const sendDuck = vi.fn();
  const motion = { reduced };
  const options: EffectOptions = { scene, objects, camera, requestFrame, sendDuck, reduced: () => motion.reduced, tags: () => tags };
  const effects: Effects = createEffects(options);
  cleanups.push(() => disposeObject(scene), effects.dispose);
  const helpers = () => scene.children.filter((child) => !objects.has(child.name));
  return { effects, scene, camera, objects, requestFrame, sendDuck, motion, helpers };
}

describe('room effects', () => {
  it('maps every registry ID to its specified effect', () => {
    expect(Object.keys(EFFECT_FOR).sort()).toEqual(ROOM_OBJECTS.map(({ id }) => id).sort());
    expect(EFFECT_FOR).toEqual({
      duck: 'duck-wave', bookshelf: 'pull-book', contact: 'open-lid', cv: 'pull-paper',
      'skill-devops': 'lift-tags', 'skill-languages': 'lift-tags', 'skill-data': 'lift-tags', 'skill-practices': 'lift-tags',
      'project-sblt-cup': 'lift-cup', 'project-classes369': 'lift-screen', 'project-investor-ai': 'lift-screen',
      arcade: 'screen-on', 'exp-nestscale': 'lift-sign', 'exp-utc': 'lift-sign', 'exp-sfit': 'lift-sign',
      certificate: 'frame-out', 'theme-lamp': 'lamp-on',
    });
  });

  it.each(ROOM_OBJECTS)('presents $id inside its room and restores its exact pose on finish and cancel', async ({ id }) => {
    const { effects, objects, helpers, sendDuck } = fixture([id]);
    const object = objects.get(id)!;
    const rest = pose(object);
    const { bounds } = HOUSE.rooms.find(({ objectIds }) => objectIds.includes(id))!;
    const checkBoundaries = () => {
      const box = new Box3().setFromObject(object, true);
      for (const helper of helpers()) box.expandByObject(helper, true);
      expect(box.min.x).toBeGreaterThanOrEqual(bounds.minX + HOUSE.wallThickness / 2 - 1e-6);
      expect(box.max.x).toBeLessThanOrEqual(bounds.maxX - HOUSE.wallThickness / 2 + 1e-6);
      expect(box.min.z).toBeGreaterThanOrEqual(bounds.minZ + HOUSE.wallThickness / 2 - 1e-6);
      expect(box.max.z).toBeLessThanOrEqual(bounds.maxZ - HOUSE.wallThickness / 2 + 1e-6);
      expect(box.max.y).toBeLessThanOrEqual(HOUSE.height);
      expect(object.position.y - rest.position[1]).toBeLessThanOrEqual(0.43);
    };

    const entering = effects.play(id);
    expect(effects.active()).toBe(id);
    for (let t = 100; t <= 800; t += 100) {
      expect(effects.update(100)).toBe(t < 800);
      checkBoundaries();
      helpers().forEach((helper) => helper.traverse((node) => expect(node).not.toBeInstanceOf(Light)));
    }
    await entering;
    expect(effects.active()).toBe(id);
    const kind = EFFECT_FOR[id];
    if (kind === 'duck-wave') expect(sendDuck).toHaveBeenCalledExactlyOnceWith({ type: 'click' });
    else if (kind !== 'lift-cup' && kind !== 'frame-out') expect(helpers()).toHaveLength(1);
    if (kind.startsWith('lift-')) {
      expect(object.position.y - rest.position[1]).toBeGreaterThan(0.1);
      expect(object.position.y - rest.position[1]).toBeLessThanOrEqual(0.43);
      expect(object.quaternion.toArray()).not.toEqual(rest.quaternion);
    }
    expect(effects.update(16)).toBe(false);

    const leaving = effects.finish();
    expect(effects.update(180)).toBe(true);
    checkBoundaries();
    expect(effects.update(220)).toBe(false);
    await leaving;
    expect(effects.active()).toBeNull();
    expect(pose(object)).toEqual(rest);
    expect(helpers()).toEqual([]);

    const interrupted = effects.play(id);
    effects.update(190);
    effects.cancel();
    await interrupted;
    expect(pose(object)).toEqual(rest);
    expect(effects.active()).toBeNull();
    expect(helpers()).toEqual([]);
    expect(effects.update(16)).toBe(false);
  });

  it('replaces an effect without keeping the previous helpers or a pending promise', async () => {
    const { effects, objects, helpers } = fixture(['skill-data', 'bookshelf']);
    const rest = pose(objects.get('skill-data')!);
    const first = effects.play('skill-data');
    effects.update(310);
    const previousHelper = helpers()[0];
    const next = effects.play('bookshelf');
    await first;
    expect(effects.active()).toBe('bookshelf');
    expect(pose(objects.get('skill-data')!)).toEqual(rest);
    expect(previousHelper.parent).toBeNull();
    expect(helpers()).toHaveLength(1);
    effects.cancel();
    await next;
  });

  it('deduplicates a repeated play and repeated finish', async () => {
    const { effects, helpers, requestFrame } = fixture(['bookshelf']);
    const first = effects.play('bookshelf');
    effects.update(210);
    const helper = helpers()[0];
    expect(effects.play('bookshelf')).toBe(first);
    expect(helpers()).toEqual([helper]);
    expect(requestFrame).toHaveBeenCalledOnce();
    effects.update(590);
    await first;
    expect(effects.play('bookshelf')).toBe(first);
    const leaving = effects.finish();
    expect(effects.finish()).toBe(leaving);
    effects.cancel();
    await leaving;
  });

  it('keeps the existing procedural wave while turning the stand-in toward the camera', async () => {
    const { effects, camera, objects, sendDuck } = fixture(['duck']);
    const object = objects.get('duck')!;
    camera.position.copy(object.position).add(new Vector3(2, 1.55, 0));
    const duck = createDuckController(object, [], () => false);
    cleanups.push(duck.dispose);
    sendDuck.mockImplementation(duck.send);
    const play = effects.play('duck');
    duck.update(0.8);
    const waveYaw = object.rotation.y;
    expect(waveYaw).toBeGreaterThan(0);
    expect(effects.update(800)).toBe(false);
    await play;
    const facingYaw = () => {
      const direction = new Vector3(0, 0, 1).applyQuaternion(object.quaternion);
      return Math.atan2(direction.x, direction.z);
    };
    expect(facingYaw()).toBeCloseTo(Math.PI / 2 + waveYaw);
    duck.update(0.1);
    const nextWaveYaw = object.rotation.y;
    expect(effects.update(100)).toBe(false);
    expect(facingYaw()).toBeCloseTo(Math.PI / 2 + nextWaveYaw);
    effects.cancel();
    expect(duck.snapshot().state).toBe('idle');
    expect(object.rotation.y).toBeCloseTo(0);
  });

  it('pulls the book out first, then opens its hinged cover', async () => {
    const { effects, helpers } = fixture(['bookshelf']);
    const play = effects.play('bookshelf');
    const book = helpers()[0].getObjectByName('effect-book')!;
    const cover = book.getObjectByName('effect-book-cover')!;
    const start = book.position.clone();
    effects.update(220);
    expect(book.position.distanceTo(start)).toBeGreaterThan(0.1);
    expect(cover.rotation.y).toBeCloseTo(0);
    effects.update(580);
    await play;
    expect(cover.rotation.y).toBeLessThan(-Math.PI / 2);
  });

  it('keeps the closed contact lid over the box and sweeps it open at its hinge', async () => {
    const { effects, objects, helpers } = fixture(['contact']);
    const play = effects.play('contact');
    const hinge = helpers()[0].getObjectByName('effect-contact-hinge')!;
    const box = new Box3().setFromObject(objects.get('contact')!);
    const lid = new Box3().setFromObject(hinge);
    for (const axis of ['x', 'z'] as const) {
      expect(lid.min[axis]).toBeGreaterThanOrEqual(box.min[axis] - 1e-6);
      expect(lid.max[axis]).toBeLessThanOrEqual(box.max[axis] + 1e-6);
    }
    const closed = hinge.quaternion.clone();
    effects.update(800);
    await play;
    expect(hinge.quaternion.angleTo(closed)).toBeGreaterThan(0.9);
  });

  const skillIds = Object.keys(EFFECT_FOR).filter((id) => EFFECT_FOR[id] === 'lift-tags');
  it.each(skillIds.flatMap((id) => [4, 8].map((count) => [id, count] as const)))(
    'presents %s with %i readable tags in front of its lifted body',
    async (id, count) => {
      const { effects, objects, helpers } = fixture([id], true, Array.from({ length: count }, (_, i) => 'Tag ' + i));
      const object = objects.get(id)!;
      const forward = object.getWorldDirection(new Vector3());
      await effects.play(id);
      const bounds = new Box3().setFromObject(object, true);
      const tags = helpers()[0].children as Sprite[];
      expect(tags).toHaveLength(count);
      for (const tag of tags) {
        const centre = tag.getWorldPosition(new Vector3());
        expect(bounds.containsPoint(centre), tag.name).toBe(false);
        expect(centre.clone().sub(object.position).dot(forward), tag.name).toBeGreaterThan(0.4);
        expect(tag.material.depthTest).toBe(false);
      }
    },
  );

  it.each(['arcade', 'project-classes369', 'project-investor-ai'])('turns on the screen for %s without intersecting a lifted project', async (id) => {
    const { effects, objects, helpers } = fixture([id], true);
    const object = objects.get(id)!;
    const forward = object.getWorldDirection(new Vector3());
    await effects.play(id);
    const screen = helpers()[0].getObjectByName('effect-screen')! as Mesh<BoxGeometry, MeshStandardMaterial>;
    expect(screen.material.emissiveIntensity).toBeGreaterThan(0);
    if (id !== 'arcade') {
      expect(screen.getWorldPosition(new Vector3()).sub(object.position).dot(forward)).toBeLessThan(0);
      expect(new Box3().setFromObject(screen, true).intersectsBox(new Box3().setFromObject(object, true))).toBe(false);
    }
  });

  it('pulls the CV page flat from the tray before presenting it to the overview camera', async () => {
    const { effects, objects, helpers, camera } = fixture(['cv']);
    const tray = new Box3().setFromObject(objects.get('cv')!, true);
    const play = effects.play('cv');
    const page = helpers()[0].getObjectByName('effect-paper')!;
    const start = page.getWorldPosition(new Vector3());
    expect(tray.containsPoint(start.clone().setY(tray.max.y))).toBe(true);
    expect(start.y - tray.max.y).toBeCloseTo(0.01);
    expect(page.getWorldDirection(new Vector3()).y).toBeGreaterThan(0.9);
    effects.update(220);
    expect(page.getWorldPosition(new Vector3()).y).toBeGreaterThan(tray.max.y);
    effects.update(580);
    await play;
    expect(page.getWorldDirection(new Vector3()).dot(camera.position.clone().sub(page.position).normalize())).toBeGreaterThan(0.9);
  });

  it('pulls the certificate away from the wall and faces its +Z towards the visitor', async () => {
    const { effects, objects, camera } = fixture(['certificate'], true);
    const object = objects.get('certificate')!;
    const start = object.position.clone();
    camera.position.set(-3.8, 1.5, -0.6);
    camera.lookAt(start.x, 0.8, start.z);
    await effects.play('certificate');
    const center = new Box3().setFromObject(object, true).getCenter(new Vector3());
    expect(object.position.distanceTo(start)).toBeGreaterThan(0.27);
    expect(object.getWorldDirection(new Vector3()).dot(camera.position.clone().sub(center).normalize())).toBeGreaterThan(0.9);
  });

  it('keeps a distant in-room camera outside the 3.5 m book reach', async () => {
    const distance = fixture(['bookshelf'], true);
    const overview = fixture(['bookshelf'], true);
    const object = distance.objects.get('bookshelf')!;
    const anchor = object.position.clone().add(new Vector3(0, 1.18, 0));
    distance.camera.position.set(-1.5, 1.45, -2.85);
    distance.camera.lookAt(anchor);
    expect(distance.camera.position.distanceTo(anchor)).toBeGreaterThan(4);
    expect(distance.camera.position.distanceTo(anchor)).toBeLessThan(6);
    const { bounds } = HOUSE.rooms.find(({ id }) => id === 'duckcy')!;
    expect(distance.camera.position.z).toBeGreaterThan(bounds.minZ);
    expect(distance.camera.position.z).toBeLessThan(bounds.maxZ);
    await distance.effects.play('bookshelf');
    await overview.effects.play('bookshelf');
    const book = (root: Object3D) =>
      root.getObjectByName('effect-book')!.getWorldPosition(new Vector3()).toArray();
    expect(book(distance.helpers()[0])).toEqual(book(overview.helpers()[0]));
  });

  it('keeps east-wall tags and all helpers in the room while the camera flies', () => {
    const id = 'skill-languages';
    const { effects, objects, helpers, camera } = fixture([id], false, Array.from({ length: 8 }, (_, i) => String(i)));
    const object = objects.get(id)!;
    const { bounds } = HOUSE.rooms.find(({ id }) => id === 'skills')!;
    void effects.play(id);
    for (let frame = 0; frame <= 50; frame++) {
      camera.position.set(8.5 - 4 * frame / 50, 12 - 10.45 * frame / 50, frame / 50);
      camera.lookAt(object.position);
      effects.update(16);
      const box = new Box3().setFromObject(object, true).expandByObject(helpers()[0], true);
      expect(box.max.x).toBeLessThanOrEqual(bounds.maxX - HOUSE.wallThickness / 2 + 1e-6);
      expect(box.min.z).toBeGreaterThanOrEqual(bounds.minZ + HOUSE.wallThickness / 2 - 1e-6);
      expect(box.max.z).toBeLessThanOrEqual(bounds.maxZ - HOUSE.wallThickness / 2 + 1e-6);
      expect(box.max.y).toBeLessThanOrEqual(HOUSE.height);
    }
  });

  it('snaps to the same presented pose and straight back under reduced motion', async () => {
    const normal = fixture(['project-classes369']);
    const reduced = fixture(['project-classes369'], true);
    const normalPlay = normal.effects.play('project-classes369');
    normal.effects.update(800);
    await normalPlay;
    const object = reduced.objects.get('project-classes369')!;
    const rest = pose(object);
    const playDone = vi.fn();
    const pending = reduced.effects.play('project-classes369').then(playDone);
    expect(pose(object)).toEqual(pose(normal.objects.get('project-classes369')!));
    expect(reduced.effects.update(0)).toBe(false);
    await pending;
    expect(playDone).toHaveBeenCalledOnce();
    await reduced.effects.finish();
    expect(pose(object)).toEqual(rest);
    expect(reduced.helpers()).toEqual([]);
    expect(reduced.effects.active()).toBeNull();
  });

  it('settles a running entry and return when reduced motion is enabled mid-effect', async () => {
    const { effects, helpers, motion } = fixture(['bookshelf']);
    const entering = effects.play('bookshelf');
    effects.update(250);
    motion.reduced = true;
    expect(effects.update(0)).toBe(false);
    await entering;
    expect(helpers()).toHaveLength(1);
    motion.reduced = false;
    const leaving = effects.finish();
    effects.update(130);
    motion.reduced = true;
    expect(effects.update(0)).toBe(false);
    await leaving;
    expect(helpers()).toEqual([]);
  });

  it('uses up to eight canvas tags and disposes their textures and materials midway', async () => {
    const tags = Array.from({ length: 10 }, (_, index) => 'Tag ' + index);
    const { effects, helpers, objects } = fixture(['skill-devops'], false, tags);
    const object = objects.get('skill-devops')!;
    const rest = pose(object);
    const play = effects.play('skill-devops');
    const sprites: Sprite[] = [];
    helpers()[0].traverse((node) => { if (node instanceof Sprite) sprites.push(node); });
    expect(sprites).toHaveLength(8);
    expect(sprites.map(({ name }) => name)).toEqual(tags.slice(0, 8));
    const sharedGeometryDispose = vi.spyOn(sprites[0].geometry, 'dispose');
    const spriteDisposals = sprites.flatMap(({ material }) => {
      expect(material.map).toBeInstanceOf(Texture);
      return [vi.spyOn(material, 'dispose'), vi.spyOn(material.map!, 'dispose')];
    });
    const ownMesh = object.children[0] as Mesh;
    const ownGeometry = vi.spyOn(ownMesh.geometry, 'dispose');
    effects.update(250);
    effects.dispose();
    await play;
    effects.dispose();
    expect(pose(object)).toEqual(rest);
    expect(helpers()).toEqual([]);
    expect(effects.active()).toBeNull();
    for (const dispose of spriteDisposals) expect(dispose).toHaveBeenCalledOnce();
    expect(sharedGeometryDispose).not.toHaveBeenCalled();
    expect(ownGeometry).not.toHaveBeenCalled();
    await effects.play('skill-devops');
    expect(helpers()).toEqual([]);
  });

  it.each(['finish', 'cancel', 'dispose'] as const)('brightens a clone of the lamp surface and restores it on %s', async (stop) => {
    const { effects, helpers, objects, scene } = fixture(['theme-lamp'], true);
    const lamp = objects.get('theme-lamp')!;
    const actual = lamp.children[0] as Mesh<BoxGeometry, MeshStandardMaterial>;
    const base = actual.material;
    const emissive = base.emissive.clone();
    const intensity = base.emissiveIntensity;
    const texture = base.map = new Texture();
    const disposeBase = vi.spyOn(base, 'dispose');
    const disposeTexture = vi.spyOn(texture, 'dispose');
    const disposeGeometry = vi.spyOn(actual.geometry, 'dispose');
    const endHighlight = highlightRoomObject(lamp);
    await effects.play('theme-lamp');
    endHighlight();
    effects.update(16);
    let lit: Mesh<BoxGeometry, MeshStandardMaterial> | undefined;
    scene.traverse((node) => {
      expect(node).not.toBeInstanceOf(Light);
      if (node instanceof Mesh && node.geometry === actual.geometry && node.material !== base && node.visible) lit = node;
    });
    expect(lit?.material.emissiveIntensity).toBeGreaterThan(intensity);
    expect(lit?.material.emissive.equals(emissive)).toBe(false);
    expect(base.emissive.equals(emissive)).toBe(true);
    expect(base.emissiveIntensity).toBe(intensity);
    const disposeCopy = vi.spyOn(lit!.material, 'dispose');
    const glow = helpers()[0].getObjectByName('effect-lamp-glow') as Mesh;
    const disposeGlow = vi.spyOn(glow.geometry, 'dispose');
    await effects[stop]();
    expect(actual.visible).toBe(true);
    expect(actual.material).toBe(base);
    expect(disposeCopy).toHaveBeenCalledOnce();
    expect(disposeGlow).toHaveBeenCalledOnce();
    expect(disposeGeometry).not.toHaveBeenCalled();
    expect(disposeBase).not.toHaveBeenCalled();
    expect(disposeTexture).not.toHaveBeenCalled();
    expect(helpers()).toEqual([]);
  });

  it.each(['project-sblt-cup', 'project-classes369', 'project-investor-ai', 'theme-lamp'])(
    'restores the exact authored Euler and quaternion for %s',
    async (id) => {
      const { effects, objects } = fixture([id], true, [], (objects) => { objects.get(id)!.rotation.y = Math.PI; });
      const mesh = objects.get(id)!;
      const rotation = mesh.rotation.toArray();
      const rest = pose(mesh);
      await effects.play(id);
      await effects.finish();
      expect(mesh.rotation.toArray()).toEqual(rotation);
      expect(pose(mesh)).toEqual(rest);
    },
  );

  it('moves the lamp lighting to the replacement asset without retaining the old mesh', async () => {
    const id = 'theme-lamp';
    const { effects, objects, helpers } = fixture([id], true);
    const lamp = objects.get(id)!;
    await effects.play(id);
    const old = lamp.children[0] as Mesh;
    const oldSurface = helpers()[0].children.find((node) => node instanceof Mesh && node.geometry === old.geometry) as Mesh<BoxGeometry, MeshStandardMaterial>;
    const release = vi.spyOn(oldSurface.material, 'dispose');
    disposeObject(lamp);
    const model = new Mesh(new BoxGeometry(0.3, 0.5, 0.3), new MeshStandardMaterial());
    lamp.add(new Group().add(model));
    effects.update(16);
    expect(oldSurface.parent).toBeNull();
    expect(release).toHaveBeenCalledOnce();
    expect(helpers()[0].children.some((node) => node instanceof Mesh && node.geometry === model.geometry)).toBe(true);
    await effects.finish();
    expect(model.visible).toBe(true);
  });

  it('ignores invalid deltas, accepts a huge update and requests frames for finish and cancel', async () => {
    const id = 'project-sblt-cup';
    const { effects, objects, requestFrame } = fixture([id]);
    const object = objects.get(id)!;
    const rest = pose(object);
    const entering = effects.play(id);
    effects.update(140);
    const inFlight = pose(object);
    expect(effects.update(NaN)).toBe(true);
    expect(effects.update(-1)).toBe(true);
    expect(pose(object)).toEqual(inFlight);
    expect(effects.update(1e9)).toBe(false);
    await entering;
    expect(object.position.y).toBeGreaterThan(rest.position[1]);
    requestFrame.mockClear();
    const leaving = effects.finish();
    expect(requestFrame).toHaveBeenCalledOnce();
    requestFrame.mockClear();
    effects.cancel();
    expect(requestFrame).toHaveBeenCalledOnce();
    await leaving;
    expect(pose(object)).toEqual(rest);
  });

  it.each(['bookshelf', 'cv', 'certificate'])('keeps %s inside its room and only flies toward a camera in reach', async (id) => {
    const near = fixture([id], true);
    const far = fixture([id], true);
    const object = near.objects.get(id)!;
    const { bounds } = HOUSE.rooms.find(({ objectIds }) => objectIds.includes(id))!;
    const approach = id === 'certificate' ? new Vector3(-3.8, 1.5, -0.6)
      : id === 'bookshelf' ? new Vector3(-0.8, 1.55, -5.25) : new Vector3(0.9, 1.55, -5.1);
    near.camera.position.copy(approach);
    near.camera.lookAt(object.position.x, 0.8, object.position.z);
    far.camera.position.copy(approach).add(new Vector3(0, 9, 8));
    far.camera.lookAt(object.position.x, 0.8, object.position.z);
    await near.effects.play(id);
    await far.effects.play(id);
    const nearRoot = near.helpers()[0] ?? object;
    const farRoot = far.helpers()[0] ?? far.objects.get(id)!;
    const nearBox = new Box3().setFromObject(nearRoot, true);
    const farBox = new Box3().setFromObject(farRoot, true);
    const nearPoint = nearBox.getCenter(new Vector3());
    const nearDistance = approach.distanceTo(nearPoint);
    const farPoint = farBox.getCenter(new Vector3());
    expect(nearDistance, `near centre ${nearPoint.toArray()} vs far centre ${farPoint.toArray()}`).toBeLessThan(approach.distanceTo(farPoint));
    expect(nearPoint.clone().sub(approach).dot(near.camera.getWorldDirection(new Vector3()))).toBeGreaterThan(0);
    for (const { min, max } of [nearBox, farBox]) {
      expect(min.x).toBeGreaterThan(bounds.minX + HOUSE.wallThickness / 2 - 1e-6);
      expect(max.x).toBeLessThan(bounds.maxX - HOUSE.wallThickness / 2 + 1e-6);
      expect(min.z).toBeGreaterThan(bounds.minZ + HOUSE.wallThickness / 2 - 1e-6);
      expect(max.z).toBeLessThan(bounds.maxZ - HOUSE.wallThickness / 2 + 1e-6);
      expect(max.y).toBeLessThan(HOUSE.height);
    }
  });

  it('animates the same group after a nested model replaces its stand-in', async () => {
    const { effects, objects } = fixture(['project-sblt-cup']);
    const object = objects.get('project-sblt-cup')!;
    disposeObject(object);
    const asset = new Group();
    asset.position.set(0.1, 0.2, 0.05);
    const mesh = new Mesh(new BoxGeometry(0.3, 0.5, 0.4), new MeshStandardMaterial());
    asset.add(new Group().add(mesh));
    object.add(asset);
    asset.updateMatrix();
    const local = asset.matrix.clone();
    const rest = pose(object);
    void effects.play('project-sblt-cup');
    effects.update(800);
    expect(object.position.y).toBeGreaterThan(rest.position[1]);
    expect(asset.matrix.equals(local)).toBe(true);
    expect(asset.parent).toBe(object);
    effects.cancel();
    expect(pose(object)).toEqual(rest);
  });

  it('does not allocate Three objects or add helpers during moving frames', () => {
    const { effects, scene, camera } = fixture(ROOM_OBJECTS.map(({ id }) => id));
    const add = vi.spyOn(scene, 'add');
    for (const { id, position: [x, , z] } of ROOM_OBJECTS) {
      void effects.play(id);
      add.mockClear();
      const initial = constructed.count;
      for (let i = 0; i < 20; i++) {
        camera.position.set(x + i * 0.03, 1.55, z + 0.8);
        camera.lookAt(x, 1, z);
        effects.update(16);
      }
      expect(constructed.count, id).toBe(initial);
      expect(add, id).not.toHaveBeenCalled();
      effects.cancel();
    }
  });

  it('does not drift over 100 play and finish cycles and accepts a cancel while idle', async () => {
    const { effects, objects, helpers, requestFrame } = fixture(['project-sblt-cup'], false, [], (objects) => {
      const object = objects.get('project-sblt-cup')!;
      object.rotation.y += 0.14;
      object.scale.set(0.91, 0.97, 1.08);
    });
    const rest = pose(objects.get('project-sblt-cup')!);
    effects.cancel();
    await effects.finish();
    expect(requestFrame).not.toHaveBeenCalled();
    for (let count = 0; count < 100; count++) {
      const play = effects.play('project-sblt-cup');
      effects.update(800);
      await play;
      const finish = effects.finish();
      effects.update(400);
      await finish;
      expect(pose(objects.get('project-sblt-cup')!)).toEqual(rest);
      expect(helpers()).toEqual([]);
    }
  });
});
