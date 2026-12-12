import { Box3, Matrix4, PerspectiveCamera, Quaternion, Ray, Vector3 } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clampOverviewCamera, createCameraRig, ease, flightTarget, overviewPose, wallsToHide } from '../../src/room/camera';
import { HOUSE } from '../../src/room/house';
import { ROOM_OBJECTS } from '../../src/room/registry';

const minHeight = HOUSE.height + 0.6;
const wholeHouse = new Box3(
  new Vector3(HOUSE.bounds.minX, 0, HOUSE.bounds.minZ),
  new Vector3(HOUSE.bounds.maxX, HOUSE.height, HOUSE.bounds.maxZ),
);

function dragCamera(canvas: HTMLCanvasElement) {
  const pointer = (type: string, clientX: number, clientY: number) => Object.assign(
    new MouseEvent(type, { clientX, clientY, button: 0, bubbles: true }),
    { pointerType: 'mouse', pointerId: 1 },
  );
  canvas.dispatchEvent(pointer('pointerdown', 220, 150));
  document.dispatchEvent(pointer('pointermove', 110, 225));
  document.dispatchEvent(pointer('pointerup', 110, 225));
}

function fakeFlightFrames() {
  let time = 1_000;
  let frameId = 0;
  const pending = new Map<number, FrameRequestCallback>();
  vi.spyOn(window.performance, 'now').mockImplementation(() => time);
  const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => {
    pending.set(++frameId, frame);
    return frameId;
  });
  const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => { pending.delete(id); });
  const advance = (ms: number) => {
    time += ms;
    for (const [id, callback] of [...pending]) {
      if (pending.delete(id)) callback(time);
    }
  };
  return { request, cancel, advance, pending };
}

describe('Overview geometry', () => {
  it('clamps 25 azimuths × 12 elevations × 6 distances above the house and limits the target', () => {
    const { minX, maxX, minZ, maxZ } = HOUSE.bounds;
    for (let azimuth = 0; azimuth < 25; azimuth++) {
      const yaw = 2 * Math.PI * azimuth / 25;
      for (let elevation = 0; elevation < 12; elevation++) {
        const pitch = -Math.PI / 2 + Math.PI * elevation / 11;
        for (const radius of [0, 0.1, 1, 3, 12, 60]) {
          const target = new Vector3(radius < 3 ? 0 : 40, elevation - 3, azimuth < 12 ? -40 : 1);
          const position = target.clone().add(new Vector3(
            radius * Math.cos(pitch) * Math.sin(yaw),
            radius * Math.sin(pitch),
            radius * Math.cos(pitch) * Math.cos(yaw),
          ));
          clampOverviewCamera(position, target);
          expect(position.y).toBeGreaterThanOrEqual(minHeight);
          expect(wholeHouse.containsPoint(position)).toBe(false);
          expect(target.x).toBeGreaterThanOrEqual(minX - 1);
          expect(target.x).toBeLessThanOrEqual(maxX + 1);
          expect(target.y).toBeGreaterThanOrEqual(0);
          expect(target.y).toBeLessThanOrEqual(HOUSE.height);
          expect(target.z).toBeGreaterThanOrEqual(minZ - 1);
          expect(target.z).toBeLessThanOrEqual(maxZ + 1);
        }
      }
    }
  });

  it('keeps the camera offset when only the pan target needs clamping', () => {
    const target = new Vector3(20, 1, -30);
    const offset = new Vector3(1, 4, -3);
    const position = target.clone().add(offset);
    clampOverviewCamera(position, target);
    expect(target.toArray()).toEqual([HOUSE.bounds.maxX + 1, 1, HOUSE.bounds.minZ - 1]);
    expect(position.clone().sub(target).distanceTo(offset)).toBeCloseTo(0, 10);
  });

  it.each([1.78, 0.5])('projects the whole house into the viewport at aspect %s', (aspect) => {
    const camera = new PerspectiveCamera(52, aspect, 0.08, 100);
    camera.zoom = Math.min(1.6, aspect / 0.5);
    camera.updateProjectionMatrix();
    const { position, target } = overviewPose(null);
    expect(position[1]).toBeGreaterThan(minHeight);
    camera.position.fromArray(position);
    camera.lookAt(new Vector3(...target));
    camera.updateMatrixWorld(true);
    for (const x of [HOUSE.bounds.minX, HOUSE.bounds.maxX]) {
      for (const z of [HOUSE.bounds.minZ, HOUSE.bounds.maxZ]) {
        for (const y of [0, HOUSE.height]) {
          const ndc = new Vector3(x, y, z).project(camera);
          expect(Math.max(Math.abs(ndc.x), Math.abs(ndc.y), Math.abs(ndc.z))).toBeLessThan(1);
        }
      }
    }
  });

  it('focuses closer on every room and on the centre of every object', () => {
    const overview = overviewPose(null);
    const overviewDistance = new Vector3(...overview.position).distanceTo(new Vector3(...overview.target));
    for (const { id, bounds } of HOUSE.rooms) {
      const { position, target } = overviewPose(id);
      expect(target[0], id).toBeCloseTo((bounds.minX + bounds.maxX) / 2);
      expect(target[2], id).toBeCloseTo((bounds.minZ + bounds.maxZ) / 2);
      expect(new Vector3(...position).distanceTo(new Vector3(...target)), id).toBeLessThan(overviewDistance);
      expect(position[1], id).toBeGreaterThan(minHeight);
    }
    for (const object of ROOM_OBJECTS) {
      const { id, position: [x, y, z], size: [, height] } = object;
      const pose = flightTarget(object);
      expect(pose.target, id).toEqual([x, y + height / 2, z]);
      expect(pose.position[1], id).toBeGreaterThan(minHeight);
    }
  });

  it('keeps the far wall when cutting the near wall and leaves a clear high sightline alone', () => {
    const focus = new Vector3(4, 1.5, 0);
    const hidden = wallsToHide(new Vector3(12, 3.2, 0), focus);
    expect(hidden).toContain('skills-east');
    expect(hidden).not.toContain('hall-east');
    expect(wallsToHide(new Vector3(5, 30, 0), focus)).toEqual(new Set());
    expect(hidden).toContain('skills-east');
  });

  it.each([null, ...HOUSE.rooms.map(({ id }) => id)])('exposes all sampled floor and objects for %s over 16 azimuths and 20°–75°', (roomId) => {
    const pose = overviewPose(roomId);
    const target = new Vector3(...pose.target);
    const distance = new Vector3(...pose.position).distanceTo(target);
    const rooms = HOUSE.rooms.filter(({ id }) => roomId === null || id === roomId);
    const floor = rooms.flatMap(({ bounds }) => {
      const points: Vector3[] = [];
      for (let x = bounds.minX + 0.4; x < bounds.maxX - 0.3; x += 0.5) {
        for (let z = bounds.minZ + 0.4; z < bounds.maxZ - 0.3; z += 0.5) points.push(new Vector3(x, 0.05, z));
      }
      return points;
    });
    const objects = ROOM_OBJECTS.filter(({ id }) => rooms.some(({ objectIds }) => objectIds.includes(id)))
      .map(({ position: [x, y, z], size: [, h] }) => new Vector3(x, y + h / 2, z));
    const wallBoxes = HOUSE.walls.map(({ id, rect, height }) => ({
      id, box: new Box3(new Vector3(rect.minX, 0, rect.minZ), new Vector3(rect.maxX, height, rect.maxZ)),
    }));
    const ray = new Ray();
    const hit = new Vector3();
    const hidden = new Set<string>();
    const failures: string[] = [];
    for (const elevation of [20, 25, 30, 35, 40, 45, 60, 75]) {
      const pitch = elevation * Math.PI / 180;
      for (let step = 0; step < 16; step++) {
        const yaw = step * Math.PI / 8;
        const eye = new Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
          .multiplyScalar(distance).add(target);
        const result = wallsToHide(eye, target, roomId, hidden);
        const visible = wallBoxes.filter(({ id }) => !result.has(id));
        const blocked = (point: Vector3) => {
          ray.origin.copy(eye);
          ray.direction.subVectors(point, eye).normalize();
          const limit = eye.distanceTo(point) - 1e-6;
          return visible.some(({ box }) => ray.intersectBox(box, hit) && eye.distanceTo(hit) < limit);
        };
        const blockedFloor = floor.filter(blocked).length;
        const blockedObjects = objects.filter(blocked).length;
        if (blockedFloor || blockedObjects) failures.push(`${elevation}°/${step}: ${blockedFloor} floor, ${blockedObjects} objects`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('keeps a wall whose only intersections are samples inside its own thickness', () => {
    const target = new Vector3(...overviewPose('skills').target);
    const eye = new Vector3(5, 3.2, 0);
    const set = new Set<string>(['stale']);
    expect(wallsToHide(eye, target, 'skills', set)).toBe(set);
    expect(set).toEqual(new Set());
  });
});

describe('Overview rig', () => {
  let camera: PerspectiveCamera;
  let canvas: HTMLCanvasElement;
  let rig: ReturnType<typeof createCameraRig>;

  beforeEach(() => {
    camera = new PerspectiveCamera(52, 1, 0.08, 100);
    canvas = document.createElement('canvas');
    Object.defineProperty(canvas, 'clientHeight', { value: 400 });
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    rig = createCameraRig(camera, canvas, false);
  });

  afterEach(() => {
    rig.dispose();
    vi.restoreAllMocks();
  });

  it.each([false, true])('enables cursor zoom and sets initial damping for reduced=%s', (reduced) => {
    const created = createCameraRig(new PerspectiveCamera(), document.createElement('canvas'), reduced);
    try {
      expect(created.controls.zoomToCursor).toBe(true);
      expect(created.controls.enableDamping).toBe(!reduced);
    } finally {
      created.dispose();
    }
  });

  it('pans with arrow keys on the canvas and ignores keys on a sibling', () => {
    const sibling = document.createElement('input');
    canvas.tabIndex = 0;
    document.body.append(canvas, sibling);
    const start = camera.position.clone();
    const arrow = () => new KeyboardEvent('keydown', { code: 'ArrowLeft', bubbles: true });
    sibling.dispatchEvent(arrow());
    expect(camera.position.distanceTo(start)).toBeCloseTo(0, 10);
    canvas.dispatchEvent(arrow());
    expect(camera.position.distanceTo(start)).toBeGreaterThan(0.0001);
  });

  it('snaps without a window and restores damping', async () => {
    const detached = document.implementation.createHTMLDocument();
    const camera = new PerspectiveCamera();
    const { request } = fakeFlightFrames();
    const detachedRig = createCameraRig(camera, detached.createElement('canvas'), false);
    try {
      await detachedRig.flyTo('duck');
      expect(detachedRig.controls.target.toArray()).toEqual(flightTarget(ROOM_OBJECTS[0]).target);
      expect(camera.position.y).toBeCloseTo(flightTarget(ROOM_OBJECTS[0]).position[1]);
      expect(detachedRig.controls.enabled).toBe(true);
      expect(detachedRig.controls.enableDamping).toBe(true);
      expect(request).not.toHaveBeenCalled();
    } finally {
      detachedRig.dispose();
    }
  });

  it('ignores object, room and whole-house flights while disabled', async () => {
    const { advance, request } = fakeFlightFrames();
    rig.setEnabled(false);
    camera.position.set(1, 1.55, 0);
    const orientation = camera.quaternion.clone();
    const target = rig.controls.target.clone();
    const flights = [rig.flyTo('duck'), rig.flyToRoom('skills'), rig.flyToRoom(null)];
    advance(600);
    await Promise.all(flights);
    expect(request).not.toHaveBeenCalled();
    expect(camera.position.toArray()).toEqual([1, 1.55, 0]);
    expect(camera.quaternion.toArray()).toEqual(orientation.toArray());
    expect(rig.controls.target.toArray()).toEqual(target.toArray());
    expect(rig.controls.enabled).toBe(false);
    expect(rig.isFlying()).toBe(false);
  });

  it('removes its change listener on disposal', () => {
    const add = vi.spyOn(OrbitControls.prototype, 'addEventListener');
    const created = createCameraRig(new PerspectiveCamera(), document.createElement('canvas'), false);
    const listener = add.mock.calls.find(([type]) => type === 'change')![1];
    expect(created.controls.hasEventListener('change', listener)).toBe(true);
    created.dispose();
    expect(created.controls.hasEventListener('change', listener)).toBe(false);
  });

  it('eases monotonically with a smooth start and finish', () => {
    expect(ease(-0.2)).toBe(0);
    expect(ease(1.2)).toBe(1);
    expect(ease(0.25)).toBeLessThan(0.25);
    expect(ease(0.75)).toBeGreaterThan(0.75);
    for (let step = 1; step <= 100; step++) expect(ease(step / 100)).toBeGreaterThanOrEqual(ease((step - 1) / 100));
  });

  it('can orbit behind the house and stays above it during tilt, zoom and pan', () => {
    rig.setReduced(true);
    const { controls } = rig;
    controls.rotateLeft(Math.PI);
    expect(camera.position.z).toBeLessThan(controls.target.z);
    controls.rotateUp(-Math.PI / 2);
    controls.dollyIn(0.001);
    controls.pan(30_000, -30_000);
    expect(camera.position.y).toBeGreaterThanOrEqual(minHeight);
    expect(Math.abs(controls.target.x)).toBeLessThanOrEqual(HOUSE.bounds.maxX + 1);
    expect(Math.abs(controls.target.z)).toBeLessThanOrEqual(HOUSE.bounds.maxZ + 1);
    expect(camera.getWorldDirection(new Vector3()).dot(controls.target.clone().sub(camera.position).normalize())).toBeCloseTo(1, 9);
  });

  it('keeps all 20 samples of every object and room flight above the house', async () => {
    const { advance } = fakeFlightFrames();
    const destinations = [
      ...ROOM_OBJECTS.map(({ id }) => ({ id, room: false as const })),
      ...HOUSE.rooms.map(({ id }) => ({ id, room: true as const })),
      { id: null, room: true as const },
    ];
    for (const destination of destinations) {
      const start = camera.position.clone();
      const flight = destination.room ? rig.flyToRoom(destination.id) : rig.flyTo(destination.id);
      expect(rig.isFlying(), String(destination.id)).toBe(true);
      const samples: Vector3[] = [];
      for (let frame = 1; frame <= 20; frame++) {
        advance(30);
        rig.controls.update();
        expect(camera.position.y, String(destination.id)).toBeGreaterThanOrEqual(minHeight);
        expect(wholeHouse.containsPoint(camera.position), String(destination.id)).toBe(false);
        samples.push(camera.position.clone());
      }
      await flight;
      for (const [index, point] of samples.entries()) {
        expect(point.distanceTo(start.clone().lerp(camera.position, ease((index + 1) / 20))), String(destination.id)).toBeCloseTo(0, 7);
      }
      expect(rig.isFlying()).toBe(false);
    }
  });

  it('uses the short yaw arc across the ±π seam', async () => {
    const { advance } = fakeFlightFrames();
    const duck = ROOM_OBJECTS.find(({ id }) => id === 'duck')!;
    const [x, , z] = duck.position;
    camera.position.set(x - 0.01, 8, z - 3);
    rig.controls.target.set(x - 0.02, 2.5, z);
    camera.lookAt(rig.controls.target);
    const from = camera.quaternion.clone();
    const end = flightTarget(duck, Math.atan2(camera.position.x - x, camera.position.z - z));
    const to = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(new Vector3(...end.position), new Vector3(...end.target), camera.up));
    const yaw = () => {
      const direction = camera.getWorldDirection(new Vector3());
      return Math.atan2(-direction.x, -direction.z);
    };
    expect(yaw()).toBeGreaterThan(3);
    const flight = rig.flyTo('duck');
    for (let step = 1; step < 20; step++) {
      advance(30);
      expect(Math.abs(yaw())).toBeGreaterThan(3);
      const expected = from.clone().slerp(to, ease(step / 20));
      expect(Math.abs(camera.quaternion.dot(expected))).toBeCloseTo(1, 12);
    }
    advance(30);
    await flight;
    expect(yaw()).toBeLessThan(-3);
  });

  it('starts at the last drawn pose after damping and stays still at the stop', async () => {
    const { advance } = fakeFlightFrames();
    dragCamera(canvas);
    rig.controls.update();
    const before = camera.position.clone();
    const beforeRotation = camera.quaternion.clone();
    const beforeTarget = rig.controls.target.clone();
    const [x, , z] = ROOM_OBJECTS[0].position;
    const expected = new Vector3(...flightTarget(ROOM_OBJECTS[0], Math.atan2(before.x - x, before.z - z)).position);
    const flight = rig.flyTo(ROOM_OBJECTS[0].id);
    expect(camera.position.distanceTo(before)).toBeCloseTo(0, 9);
    expect(camera.quaternion.angleTo(beforeRotation)).toBeCloseTo(0, 7);
    expect(rig.controls.target.distanceTo(beforeTarget)).toBeCloseTo(0, 9);
    expect(rig.controls.enableDamping).toBe(false);
    for (let frame = 1; frame <= 3; frame++) {
      advance(16);
      rig.controls.update();
      expect(camera.position.distanceTo(before.clone().lerp(expected, ease(frame * 16 / 600)))).toBeCloseTo(0, 7);
    }
    advance(552);
    await flight;
    expect(rig.controls.enableDamping).toBe(true);
    for (let frame = 0; frame < 30; frame++) rig.controls.update();
    expect(camera.position.distanceTo(expected)).toBeCloseTo(0, 8);
  });

  it('cancels the pending frame on interruption and resolves both flights', async () => {
    const { advance, cancel, pending } = fakeFlightFrames();
    const previous = rig.flyTo('duck');
    advance(150);
    const mid = camera.position.clone();
    const next = rig.flyToRoom('skills');
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(camera.position.distanceTo(mid)).toBeCloseTo(0, 9);
    expect(rig.controls.enableDamping).toBe(false);
    await previous;
    advance(600);
    await next;
    expect(camera.position.distanceTo(new Vector3(...overviewPose('skills').position))).toBeCloseTo(0, 8);
    expect(rig.controls.enableDamping).toBe(true);
    expect(pending.size).toBe(0);
  });

  it('snaps on reduced motion and ignores duplicate motion notifications', async () => {
    const { request, cancel, pending } = fakeFlightFrames();
    const flight = rig.flyToRoom('duckcy');
    rig.setReduced(false);
    expect(rig.isFlying()).toBe(true);
    expect(cancel).not.toHaveBeenCalled();
    rig.setReduced(true);
    await flight;
    expect(camera.position.distanceTo(new Vector3(...overviewPose('duckcy').position))).toBeCloseTo(0, 8);
    expect(rig.controls.enableDamping).toBe(false);
    expect(pending.size).toBe(0);

    await rig.flyTo('duck');
    await rig.flyTo(null);
    expect(camera.position.distanceTo(new Vector3(...overviewPose(null).position))).toBeCloseTo(0, 8);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each(['disable', 'dispose'] as const)('cancels a hanging frame on %s and relinquishes the camera', async (action) => {
    const { advance, cancel, pending } = fakeFlightFrames();
    const flight = rig.flyTo('duck');
    advance(48);
    if (action === 'disable') rig.setEnabled(false);
    else rig.dispose();
    await flight;
    expect(cancel).toHaveBeenCalled();
    expect(pending.size).toBe(0);
    expect(rig.controls.enabled).toBe(false);

    const walkPosition = new Vector3(0, 1.55, 1);
    camera.position.copy(walkPosition);
    camera.lookAt(new Vector3(0, 1.55, 0));
    const walkRotation = camera.quaternion.clone();
    rig.controls.update();
    expect(camera.position.toArray()).toEqual(walkPosition.toArray());
    expect(camera.quaternion.angleTo(walkRotation)).toBeCloseTo(0, 8);
    if (action === 'disable') {
      rig.setEnabled(true);
      expect(rig.controls.enabled).toBe(true);
      expect(camera.position.y).toBeGreaterThanOrEqual(minHeight);
    }
  });
});
