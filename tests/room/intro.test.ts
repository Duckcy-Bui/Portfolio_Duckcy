import { Box3, Group, Mesh, PerspectiveCamera, Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { overviewPose, type CameraPose } from '../../src/room/camera';
import { HOUSE } from '../../src/room/house';
import { markIntroSeen, shouldPlayIntro, startRoomIntro } from '../../src/room/intro';

const key = 'room-intro-seen';

function storage(initial: string | null = null): Storage {
  let value = initial;
  return {
    length: 0,
    clear: () => { value = null; },
    getItem: vi.fn(() => value),
    key: () => null,
    removeItem: () => { value = null; },
    setItem: vi.fn((_key, next) => { value = next; }),
  };
}

describe('first-visit room intro', () => {
  it.each([
    [null, false, true],
    ['1', false, false],
    ['', false, false],
    [null, true, false],
  ] as const)('checks the seen key %j and reduced motion %s', (seen, reduced, expected) => {
    const local = storage(seen);
    expect(shouldPlayIntro(local, reduced)).toBe(expected);
    if (reduced) expect(local.getItem).not.toHaveBeenCalled();
    else expect(local.getItem).toHaveBeenCalledWith(key);
    expect(local.setItem).not.toHaveBeenCalled();
  });

  it('stores the seen key and never plays again for the same storage', () => {
    const local = storage();
    markIntroSeen(local);
    expect(local.getItem(key)).toBe('1');
    expect(shouldPlayIntro(local, false)).toBe(false);
  });

  it('treats denied reads as already seen and absorbs denied writes', () => {
    const local = storage();
    const blocked = () => { throw new DOMException('Blocked', 'SecurityError'); };
    vi.mocked(local.getItem).mockImplementation(blocked);
    vi.mocked(local.setItem).mockImplementation(blocked);
    expect(shouldPlayIntro(local, false)).toBe(false);
    expect(() => markIntroSeen(local)).not.toThrow();
  });
});

function introFixture(endPose: CameraPose = overviewPose(null)) {
  const local = storage();
  vi.spyOn(window, 'localStorage', 'get').mockReturnValue(local);
  document.body.innerHTML = '<main><div id="room-loading"><a href="/">Back</a></div><div id="room-stage"></div></main>';
  const stage = document.getElementById('room-stage')!;
  const parent = new Group();
  parent.position.set(1, 0.75, -1.2);
  parent.rotation.set(0.2, 0.4, 0.1);
  parent.scale.set(1.25, 1.5, 0.8);
  const duck = new Group();
  duck.position.set(0.8, 0, -4.6);
  duck.rotation.y = 0.5;
  duck.scale.setScalar(1.2);
  parent.add(duck);
  const camera = new PerspectiveCamera(52, 1, 0.08, 90);
  camera.position.set(-2, 8, 4);
  const target = new Vector3(-1, 0.2, 0.4);
  const options = { stage, duck, camera, target, reduced: false, onSkip: vi.fn(), endPose };
  return { ...options, options, parent, local };
}

describe('house intro scene', () => {
  afterEach(() => vi.restoreAllMocks());

  it('centres the box and lid on Duckcy’s current world position and lifts the duck vertically', () => {
    const { options, parent, duck } = introFixture();
    const anchor = duck.getWorldPosition(new Vector3());
    const rotation = duck.quaternion.clone();
    const scale = duck.scale.clone();
    const intro = startRoomIntro(options)!;
    expect(intro).toBeDefined();
    try {
      const box = parent.getObjectByName('room-intro-box')!;
      const lid = parent.getObjectByName('room-intro-lid')!;
      expect(box.getWorldPosition(new Vector3()).distanceTo(anchor)).toBeCloseTo(0, 9);
      expect(lid.parent).toBe(box);
      intro.update(0);
      const lowered = duck.getWorldPosition(new Vector3());
      expect(lowered.x).toBeCloseTo(anchor.x, 9);
      expect(lowered.z).toBeCloseTo(anchor.z, 9);
      expect(lowered.y - anchor.y).toBeCloseTo(-0.43, 9);
    } finally {
      intro.finish(true, false);
    }
    expect(duck.parent).toBe(parent);
    expect(duck.getWorldPosition(new Vector3()).distanceTo(anchor)).toBeCloseTo(0, 9);
    expect(duck.quaternion.angleTo(rotation)).toBeCloseTo(0, 7);
    expect(duck.scale.toArray()).toEqual(scale.toArray());
    expect(parent.getObjectByName('room-intro-box')).toBeUndefined();
  });

  it.each([
    { name: 'overview', endPose: overviewPose(null) },
    { name: 'minimum clearance', endPose: { position: [2, HOUSE.height + 0.6, 0], target: [1, 1, -2] } satisfies CameraPose },
    { name: 'below the floor limit', endPose: { position: [2, -2, 0], target: [1, 1, -2] } satisfies CameraPose },
  ])('keeps 0.6 m clearance above the house throughout the descent to a pose at $name', ({ endPose }) => {
    const { options, camera, target, duck } = introFixture(endPose);
    const anchor = duck.getWorldPosition(new Vector3());
    const minHeight = HOUSE.height + 0.6;
    const endHeight = Math.max(endPose.position[1], minHeight);
    const { minX, maxX, minZ, maxZ } = HOUSE.bounds;
    const houseVolume = new Box3(new Vector3(minX, 0, minZ), new Vector3(maxX, HOUSE.height, maxZ));
    const intro = startRoomIntro(options)!;
    expect(intro).toBeDefined();
    try {
      intro.update(0);
      let previous = camera.position.y;
      expect(previous).toBeGreaterThan(endHeight);
      expect(houseVolume.containsPoint(camera.position)).toBe(false);
      expect(target.x).toBeCloseTo(anchor.x, 9);
      expect(target.z).toBeCloseTo(anchor.z, 9);
      for (let step = 1; step <= 30; step++) {
        expect(intro.update(60)).toBe(step < 30);
        expect(camera.position.y).toBeGreaterThanOrEqual(minHeight);
        expect(houseVolume.containsPoint(camera.position)).toBe(false);
        expect(camera.position.y).toBeLessThanOrEqual(previous);
        const viewDirection = camera.getWorldDirection(new Vector3());
        expect(viewDirection.dot(target.clone().sub(camera.position).normalize())).toBeCloseTo(1, 9);
        previous = camera.position.y;
      }
      expect(camera.position.toArray()).toEqual([endPose.position[0], endHeight, endPose.position[2]]);
      expect(target.toArray()).toEqual(endPose.target);
    } finally {
      intro.finish(true, false);
    }
  });

  it('disposes every box geometry and the shared material on finish', () => {
    const { options, parent } = introFixture();
    const intro = startRoomIntro(options)!;
    expect(intro).toBeDefined();
    const box = parent.getObjectByName('room-intro-box')!;
    const meshes: Mesh[] = [];
    box.traverse((node) => { if (node instanceof Mesh) meshes.push(node); });
    expect(meshes).toHaveLength(6);
    const geometries = meshes.map(({ geometry }) => vi.spyOn(geometry, 'dispose'));
    const materials = new Set(meshes.flatMap(({ material }) => material));
    expect(materials.size).toBe(1);
    const disposals = [...materials].map((material) => vi.spyOn(material, 'dispose'));
    intro.finish(true, false);
    for (const dispose of [...geometries, ...disposals]) expect(dispose).toHaveBeenCalledOnce();
  });

  it('uses the supplied end pose on Skip and returns focus to the back link', () => {
    const { options, stage, camera, target, local, endPose } = introFixture();
    const onSkip = vi.fn(() => intro.finish(true, true));
    const intro = startRoomIntro({ ...options, onSkip })!;
    const skip = stage.querySelector<HTMLButtonElement>('#room-intro-skip')!;
    skip.focus();
    skip.click();
    expect(onSkip).toHaveBeenCalledOnce();
    expect(camera.position.toArray()).toEqual(endPose.position);
    expect(target.toArray()).toEqual(endPose.target);
    expect(document.activeElement).toBe(document.querySelector('#room-loading a'));
    expect(local.getItem(key)).toBe('1');
    expect(stage.querySelector('#room-intro-skip')).toBeNull();
  });

  it('applies endPose immediately under reduced motion without storage access or scene changes', () => {
    const { options, camera, target, local, stage, parent, duck, endPose } = introFixture();
    expect(startRoomIntro({ ...options, reduced: true })).toBeUndefined();
    expect(camera.position.toArray()).toEqual(endPose.position);
    expect(target.toArray()).toEqual(endPose.target);
    expect(parent.children).toEqual([duck]);
    expect(stage.querySelector('#room-intro-skip')).toBeNull();
    expect(local.getItem).not.toHaveBeenCalled();
    expect(local.setItem).not.toHaveBeenCalled();
  });
});
