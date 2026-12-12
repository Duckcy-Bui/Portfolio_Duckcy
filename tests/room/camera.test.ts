import { Box3, PerspectiveCamera, Ray, Raycaster, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createCameraRig, ease, flightTarget, MIN_CAMERA_DISTANCE } from '../../src/room/camera';
import { ROOM_OBJECTS } from '../../src/room/registry';
import { createScene, disposeScene } from '../../src/room/scene';
import { themeScene } from '../../src/room/theme-scene';

const footprints = ROOM_OBJECTS.map(({ id, position: [x, y, z], size: [width, height, depth], rotationY }) => {
  const sideways = Math.abs(Math.sin(rotationY)) > 0.5;
  const halfWidth = (sideways ? depth : width) / 2;
  const halfDepth = (sideways ? width : depth) / 2;
  const footprint = new Box3(new Vector3(x - halfWidth, 0, z - halfDepth), new Vector3(x + halfWidth, 0, z + halfDepth));
  return { id, top: y + height, footprint };
});

const approachCases = ROOM_OBJECTS.flatMap((object) =>
  Array.from({ length: 8 }, (_, index) => ({ object, id: object.id, azimuth: index * Math.PI / 4 })),
);

function dragCamera(canvas: HTMLCanvasElement, pixels: number) {
  const pointer = (type: string, clientX: number) => Object.assign(
    new MouseEvent(type, { clientX, clientY: 100, button: 0, bubbles: true }),
    { pointerType: 'mouse', pointerId: 1 },
  );
  canvas.dispatchEvent(pointer('pointerdown', 400));
  document.dispatchEvent(pointer('pointermove', 400 + pixels));
  document.dispatchEvent(pointer('pointerup', 400 + pixels));
}

function dragCanvas() {
  const canvas = document.createElement('canvas');
  Object.defineProperty(canvas, 'clientHeight', { value: 400 });
  canvas.setPointerCapture = () => {};
  canvas.releasePointerCapture = () => {};
  return canvas;
}

function fakeFlightFrames() {
  let time = 1000;
  let frameId = 0;
  let callback: FrameRequestCallback | undefined;
  const clock = vi.spyOn(window.performance, 'now').mockImplementation(() => time);
  const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => {
    callback = frame;
    return ++frameId;
  });
  const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { callback = undefined; });
  const advance = (ms: number, draw?: () => void) => {
    time += ms;
    const next = callback;
    callback = undefined;
    draw?.();
    next?.(time);
  };
  return {
    request,
    advance,
    renderFlight(updateControls: () => void) {
      for (let frame = 0; frame < 36 && callback; frame++) {
        advance(1000 / 60);
        updateControls();
      }
      if (callback) {
        advance(1);
        updateControls();
      }
      expect(callback).toBeUndefined();
    },
    restore() {
      clock.mockRestore();
      request.mockRestore();
      cancel.mockRestore();
    },
  };
}

const dragCases = ['skill-practices', 'skill-devops', 'cv', 'project-classes369', 'theme-lamp', 'certificate']
  .flatMap((id) => [-320, -80, 80, 320].flatMap((pixels) => [false, true].map((reduced) => ({ id, pixels, reduced }))));
const animatedDragCases = dragCases.filter(({ reduced }) => !reduced);

describe('room camera', () => {
  it('eases monotonically between both endpoints', () => {
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    for (let step = 1; step <= 100; step++) {
      expect(ease(step / 100)).toBeGreaterThanOrEqual(ease((step - 1) / 100));
    }
  });

  it.each(ROOM_OBJECTS)('frames $id from inside the floor boundaries', (object) => {
    const { position: [x, y, z], target } = flightTarget(object);
    const [objectX, objectY, objectZ] = object.position;
    const [width, height, depth] = object.size;
    expect(Math.abs(x)).toBeLessThan(3);
    expect(Math.abs(z)).toBeLessThan(3);
    expect(y).toBeGreaterThan(0);
    expect(target).toEqual([objectX, objectY + height / 2, objectZ]);
    const distance = Math.hypot(x - target[0], y - target[1], z - target[2]);
    expect(distance).toBeGreaterThanOrEqual(0.8);
    expect(distance).toBeCloseTo(Math.max(MIN_CAMERA_DISTANCE, 1.6 * Math.max(width, depth)), 1);
  });

  it.each(approachCases)('finds a clear stop for $id from azimuth $azimuth', ({ object, azimuth }) => {
    const { position, target } = flightTarget(object, azimuth);
    const [x, y, z] = position;
    expect(Math.abs(x)).toBeLessThanOrEqual(2.8);
    expect(Math.abs(z)).toBeLessThanOrEqual(2.8);
    expect(z).toBeGreaterThanOrEqual(target[2] - 1e-10);
    expect(new Vector3(...position).distanceTo(new Vector3(...target))).toBeGreaterThanOrEqual(0.8);

    const origin = new Vector3(x, 0, z);
    const span = new Vector3(target[0], 0, target[2]).sub(origin);
    const line = new Ray(origin, span.clone().normalize());
    const collisions: string[] = [];
    const blockedViews: string[] = [];
    for (const other of footprints) {
      if (other.id === object.id) continue;
      if (y <= other.top + 0.15 && other.footprint.clone().expandByScalar(0.15).containsPoint(origin)) collisions.push(other.id);
      const hit = y < other.top && line.intersectBox(other.footprint, new Vector3());
      if (hit && origin.distanceTo(hit) <= span.length()) blockedViews.push(other.id);
    }
    expect({ collisions, blockedViews }).toEqual({ collisions: [], blockedViews: [] });
  });

  it('keeps every object the first mesh hit from the overview and the sampled approaches', async () => {
    const { scene, objects } = createScene({ quality: { pixelRatioMax: 1.5, shadows: false }, theme: themeScene('dark') });
    const camera = new PerspectiveCamera(52, 1, 0.1, 30);
    const rig = createCameraRig(camera, document.createElement('canvas'), true);
    try {
      scene.updateMatrixWorld(true);
      const meshes = [...objects.values()];
      const misses: Array<{ target: string; approach: number | 'overview'; firstHit: string }> = [];
      const cast = (id: string, approach: number | 'overview', position: Vector3, target: Vector3) => {
        const view = target.clone().sub(position);
        const ray = new Raycaster(position, view.clone().normalize(), 0, view.length());
        const firstHit = ray.intersectObjects(meshes, true)[0]?.object.userData.roomId;
        if (firstHit !== id) misses.push({ target: id, approach, firstHit: firstHit ?? 'none' });
      };
      for (const object of ROOM_OBJECTS) {
        await rig.flyTo(null);
        await rig.flyTo(object.id);
        cast(object.id, 'overview', camera.position, rig.controls.target);
      }
      for (const { object, azimuth } of approachCases) {
        const { position, target } = flightTarget(object, azimuth);
        cast(object.id, azimuth, new Vector3(...position), new Vector3(...target));
      }
      expect(misses).toEqual([]);
    } finally {
      rig.dispose();
      disposeScene(scene);
    }
  });

  it('keeps an unobstructed current approach instead of swinging to another side', async () => {
    const camera = new PerspectiveCamera(52, 1, 0.1, 30);
    const rig = createCameraRig(camera, document.createElement('canvas'), true);
    try {
      camera.position.set(-2, 1.6, 2);
      rig.controls.update();
      await rig.flyTo('duck');

      expect(rig.controls.getAzimuthalAngle()).toBeCloseTo(-Math.PI / 4, 6);
    } finally {
      rig.dispose();
    }
  });

  it('tries the object facing when the current approach would cross the room boundary', () => {
    const bookshelf = ROOM_OBJECTS.find(({ id }) => id === 'bookshelf')!;
    const { position, target } = flightTarget(bookshelf, -Math.PI / 2);

    expect(Math.atan2(position[0] - target[0], position[2] - target[2])).toBeCloseTo(bookshelf.rotationY, 6);
  });

  it('limits the normal orbit to the open front and enables damping and cursor zoom', () => {
    const camera = new PerspectiveCamera(52, 1, 0.1, 30);
    const rig = createCameraRig(camera, document.createElement('canvas'), false);
    try {
      expect(rig.controls).toMatchObject({
        minDistance: MIN_CAMERA_DISTANCE,
        maxDistance: 8,
        minPolarAngle: 0.12,
        maxPolarAngle: Math.PI / 2 - 0.08,
        minAzimuthAngle: -Math.PI / 2,
        maxAzimuthAngle: Math.PI / 2,
        zoomToCursor: true,
        enableDamping: true,
      });
      expect(rig.controls.minDistance).toBeGreaterThanOrEqual(0.8);
      expect(camera.position.z).toBeGreaterThan(rig.controls.target.z);
      expect(rig.controls.getAzimuthalAngle()).toBeCloseTo(0);
      const small = flightTarget({ ...ROOM_OBJECTS[0], size: [0.1, 0.1, 0.1] });
      expect(new Vector3(...small.position).distanceTo(new Vector3(...small.target))).toBeCloseTo(MIN_CAMERA_DISTANCE, 8);
      expect(new Vector3(...small.position).distanceTo(new Vector3(...small.target))).toBeGreaterThanOrEqual(0.8);
    } finally {
      rig.dispose();
    }
  });

  it('bounds an orbit pan to the room without changing the camera offset', () => {
    const camera = new PerspectiveCamera(52, 1, 0.1, 30);
    const rig = createCameraRig(camera, document.createElement('canvas'), true);
    try {
      const offset = camera.position.clone().sub(rig.controls.target);
      for (const [requested, bounded] of [
        [[5, -1, -6], [3, 0, -3]],
        [[-5, 9, 7], [-3, 2.45, 3]],
      ]) {
        rig.controls.target.fromArray(requested);
        camera.position.copy(rig.controls.target).add(offset);
        rig.controls.update();

        expect(rig.controls.target.toArray()).toEqual(bounded);
        expect(camera.position.clone().sub(rig.controls.target).distanceTo(offset)).toBeCloseTo(0);
      }

      rig.controls.enabled = false;
      const programmaticTarget = new Vector3(5, -1, -6);
      rig.controls.target.copy(programmaticTarget);
      camera.position.copy(programmaticTarget).add(offset);
      rig.controls.update();
      expect(rig.controls.target.distanceTo(programmaticTarget)).toBeCloseTo(0, 10);
    } finally {
      rig.dispose();
    }
  });

  it('pans with arrow keys on the canvas and ignores keys on a sibling', () => {
    const camera = new PerspectiveCamera(52, 1, 0.1, 30);
    const canvas = document.createElement('canvas');
    canvas.tabIndex = 0;
    Object.defineProperty(canvas, 'clientHeight', { value: 400 });
    const sibling = document.createElement('input');
    document.body.append(canvas, sibling);
    const rig = createCameraRig(camera, canvas, false);
    const pressArrow = (element: HTMLElement) => {
      element.focus();
      element.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowLeft', bubbles: true }));
    };
    try {
      const start = camera.position.clone();
      pressArrow(sibling);
      expect(camera.position.distanceTo(start)).toBeCloseTo(0, 10);
      pressArrow(canvas);
      expect(camera.position.distanceTo(start)).toBeGreaterThan(0.0001);
    } finally {
      rig.dispose();
      canvas.remove();
      sibling.remove();
    }
  });

  it('applies easing through the full flight and re-enables controls at the endpoint', async () => {
    let frame = 0;
    const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => ++frame);
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    const clock = vi.spyOn(window.performance, 'now').mockReturnValue(1000);
    const camera = new PerspectiveCamera(52, 1, 0.1, 30);
    const rig = createCameraRig(camera, document.createElement('canvas'), false);
    try {
      const from = camera.position.clone();
      const { position, target } = flightTarget(ROOM_OBJECTS[0]);
      const to = new Vector3(...position);
      const flight = rig.flyTo('duck');
      expect(rig.controls.enabled).toBe(false);
      expect.soft(rig.controls.enableDamping).toBe(false);

      request.mock.lastCall![0](1150);
      expect(camera.position.distanceTo(from.clone().lerp(to, 0.15625))).toBeCloseTo(0, 6);
      request.mock.lastCall![0](1300);
      expect(camera.position.distanceTo(from.clone().lerp(to, 0.5))).toBeCloseTo(0, 6);
      request.mock.lastCall![0](1600);

      expect(request).toHaveBeenCalledTimes(3);
      expect(rig.controls.enabled).toBe(true);
      expect(rig.controls.enableDamping).toBe(true);
      expect(camera.position.distanceTo(to)).toBeCloseTo(0, 6);
      expect(rig.controls.target.toArray()).toEqual(target);
      await expect(flight).resolves.toBeUndefined();
    } finally {
      rig.dispose();
      request.mockRestore();
      cancel.mockRestore();
      clock.mockRestore();
    }
  });

  it('cancels the pending frame and settles the flight when disposed mid-flight', async () => {
    const request = vi.spyOn(window, 'requestAnimationFrame').mockReturnValueOnce(13).mockReturnValueOnce(29);
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    const clock = vi.spyOn(window.performance, 'now').mockReturnValue(1000);
    const rig = createCameraRig(new PerspectiveCamera(52, 1, 0.1, 30), document.createElement('canvas'), false);
    try {
      const flight = rig.flyTo('duck');
      request.mock.lastCall![0](1150);
      expect.soft(rig.controls.enableDamping).toBe(false);
      rig.dispose();

      expect(cancel).toHaveBeenCalledExactlyOnceWith(29);
      expect(rig.controls.enableDamping).toBe(true);
      await expect(flight).resolves.toBeUndefined();
    } finally {
      rig.dispose();
      request.mockRestore();
      cancel.mockRestore();
      clock.mockRestore();
    }
  });

  it.each(animatedDragCases)('keeps the first three drawn frames smooth for $id after a $pixels px drag', async ({ id, pixels }) => {
    const frames = fakeFlightFrames();
    const canvas = dragCanvas();
    const camera = new PerspectiveCamera(52, 1, 0.1, 30);
    const rig = createCameraRig(camera, canvas, false);
    try {
      dragCamera(canvas, pixels);
      const previousPosition = camera.position.clone();
      const previousView = camera.getWorldDirection(new Vector3());
      const view = new Vector3();
      const flight = rig.flyTo(id);
      const deltas: Array<{ metres: number; degrees: number }> = [];
      for (let frame = 0; frame < 3; frame++) {
        frames.advance(1000 / 60, () => {
          rig.controls.update();
          camera.getWorldDirection(view);
          deltas.push({
            metres: camera.position.distanceTo(previousPosition),
            degrees: view.angleTo(previousView) * 180 / Math.PI,
          });
          previousPosition.copy(camera.position);
          previousView.copy(view);
        });
      }

      deltas.forEach(({ metres, degrees }, index) => {
        expect.soft(metres, `frame ${index + 1} position delta in metres`).toBeLessThanOrEqual(0.25);
        expect.soft(degrees, `frame ${index + 1} view delta in degrees`).toBeLessThanOrEqual(6);
      });
      rig.dispose();
      await flight;
    } finally {
      rig.dispose();
      frames.restore();
    }
  });

  it.each(dragCases)('keeps the stop for $id stable after a $pixels px drag (reduced: $reduced)', async ({ id, pixels, reduced }) => {
    const frames = fakeFlightFrames();
    const { scene, camera, objects } = createScene({ quality: { pixelRatioMax: 1.5, shadows: false }, theme: themeScene('dark') });
    const canvas = dragCanvas();
    const rig = createCameraRig(camera, canvas, false);
    try {
      const object = ROOM_OBJECTS.find((item) => item.id === id)!;
      const [x, , z] = object.position;
      dragCamera(canvas, pixels);
      const { position: expected } = flightTarget(object, Math.atan2(camera.position.x - x, camera.position.z - z));
      if (reduced) rig.setReduced(true);
      const fly = async () => {
        const motion = rig.flyTo(id);
        if (!reduced) frames.renderFlight(() => rig.controls.update());
        await motion;
      };
      await fly();
      const end = camera.position.clone();
      const lookAt = rig.controls.target.clone();
      let maxDeviation = 0;
      for (let update = 0; update < 120; update++) {
        rig.controls.update();
        maxDeviation = Math.max(maxDeviation, camera.position.distanceTo(end), rig.controls.target.distanceTo(lookAt));
      }

      const settled = camera.position.clone();
      const origin = settled.clone().setY(0);
      const collisions = footprints.filter(({ id: other, top, footprint }) =>
        other !== id && settled.y <= top + 0.15 && footprint.clone().expandByScalar(0.15).containsPoint(origin),
      ).map((other) => other.id);
      scene.updateMatrixWorld(true);
      const sightline = lookAt.sub(settled);
      const ray = new Raycaster(settled, sightline.clone().normalize(), 0, sightline.length());
      const firstHit = ray.intersectObjects([...objects.values()], true)[0]?.object.userData.roomId;

      expect.soft(maxDeviation, 'camera drifts during 120 extra control updates').toBeLessThan(1e-6);
      expect.soft(end.distanceTo(new Vector3(...expected)), 'stop differs from the pose planned at release').toBeLessThan(1e-6);
      expect.soft(Math.max(Math.abs(settled.x), Math.abs(settled.z))).toBeLessThanOrEqual(2.8 + 1e-9);
      expect.soft(collisions).toEqual([]);
      expect.soft(firstHit).toBe(id);
      expect.soft(rig.controls.enableDamping).toBe(!reduced);

      await fly();
      expect.soft(camera.position.distanceTo(settled), 'a repeated flight changes the settled stop').toBeLessThan(0.01);
      if (reduced) expect(frames.request).not.toHaveBeenCalled();
    } finally {
      rig.dispose();
      disposeScene(scene);
      frames.restore();
    }
  });

  it('restores normal damping after an instant snap when the canvas has no window', async () => {
    const camera = new PerspectiveCamera(52, 1, 0.1, 30);
    const canvas = document.implementation.createHTMLDocument().createElement('canvas');
    const rig = createCameraRig(camera, canvas, false);
    const dampingDuringSnap: boolean[] = [];
    const original = rig.controls.update.bind(rig.controls);
    const update = vi.spyOn(rig.controls, 'update').mockImplementation((delta) => {
      dampingDuringSnap.push(rig.controls.enableDamping);
      return original(delta);
    });
    try {
      await rig.flyTo('duck');
      expect(dampingDuringSnap).toEqual([false, false]);
      expect(rig.controls.enableDamping).toBe(true);
    } finally {
      update.mockRestore();
      rig.dispose();
    }
  });

  it('keeps damping off through an interruption and restores it when the replacement flight ends', async () => {
    const rig = createCameraRig(new PerspectiveCamera(52, 1, 0.1, 30), document.createElement('canvas'), false);
    const frames = fakeFlightFrames();
    try {
      const first = rig.flyTo('duck');
      frames.advance(150);
      const next = rig.flyTo('cv');
      await first;
      expect.soft(rig.controls.enableDamping).toBe(false);
      expect.soft(rig.controls.enabled).toBe(false);
      frames.renderFlight(() => rig.controls.update());
      await next;
      expect(rig.controls.enableDamping).toBe(true);
      expect(rig.controls.enabled).toBe(true);
    } finally {
      rig.dispose();
      frames.restore();
    }
  });

  it('keeps the front-row flight in the allowed half-orbit', async () => {
    const camera = new PerspectiveCamera(52, 1, 0.1, 30);
    const rig = createCameraRig(camera, document.createElement('canvas'), true);
    try {
      const cv = ROOM_OBJECTS.find(({ id }) => id === 'cv')!;
      const [x, , z] = cv.position;
      const azimuth = Math.atan2(camera.position.x - x, camera.position.z - z);
      const { position } = flightTarget(cv, azimuth);
      await rig.flyTo(cv.id);

      expect(camera.position.z).toBeGreaterThanOrEqual(rig.controls.target.z - 1e-10);
      expect(camera.position.distanceTo(new Vector3(...position))).toBeCloseTo(0, 6);
    } finally {
      rig.dispose();
    }
  });

  it('snaps back to the overview, even when reduced-motion state is repeated', async () => {
    const camera = new PerspectiveCamera(52, 1, 0.1, 30);
    const canvas = document.createElement('canvas');
    const rig = createCameraRig(camera, canvas, true);
    try {
      const overview = camera.position.toArray();
      const flight = flightTarget(ROOM_OBJECTS[0]);
      rig.setReduced(true);
      await rig.flyTo('duck');
      expect(camera.position.distanceTo(new Vector3(...flight.position))).toBeCloseTo(0);
      expect(rig.controls.target.toArray()).toEqual(flight.target);
      expect(rig.controls.enableDamping).toBe(false);
      expect(rig.controls.autoRotate).toBe(false);
      await rig.flyTo(null);
      expect(camera.position.toArray()).toEqual(overview);
    } finally {
      rig.dispose();
    }
  });

  it('keeps an active flight on duplicate notifications and snaps when reduced motion turns on', async () => {
    const request = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    const camera = new PerspectiveCamera(52, 1, 0.1, 30);
    const rig = createCameraRig(camera, document.createElement('canvas'), false);
    try {
      const flight = rig.flyTo('duck');
      rig.setReduced(false);
      expect(request).toHaveBeenCalledTimes(1);
      expect(cancel).not.toHaveBeenCalled();
      expect(rig.controls.enabled).toBe(false);

      rig.setReduced(true);
      rig.setReduced(true);
      await flight;
      expect(cancel).toHaveBeenCalledExactlyOnceWith(1);
      expect(camera.position.distanceTo(new Vector3(...flightTarget(ROOM_OBJECTS[0]).position))).toBeCloseTo(0);
      expect(rig.controls.enabled).toBe(true);
    } finally {
      rig.dispose();
      request.mockRestore();
      cancel.mockRestore();
    }
  });
});
