import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createCameraRig, ease, flightTarget, MIN_CAMERA_DISTANCE } from '../../src/room/camera';
import { ROOM_OBJECTS } from '../../src/room/registry';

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
    expect(distance).toBeGreaterThanOrEqual(MIN_CAMERA_DISTANCE);
    expect(distance).toBeCloseTo(Math.max(MIN_CAMERA_DISTANCE, 1.6 * Math.max(width, depth)), 1);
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
      expect(camera.position.z).toBeGreaterThan(rig.controls.target.z);
      expect(rig.controls.getAzimuthalAngle()).toBeCloseTo(0);
      const small = flightTarget({ ...ROOM_OBJECTS[0], size: [0.1, 0.1, 0.1] });
      expect(new Vector3(...small.position).distanceTo(new Vector3(...small.target))).toBeCloseTo(MIN_CAMERA_DISTANCE, 8);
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

      request.mock.lastCall![0](1150);
      expect(camera.position.distanceTo(from.clone().lerp(to, 0.15625))).toBeCloseTo(0, 6);
      request.mock.lastCall![0](1300);
      expect(camera.position.distanceTo(from.clone().lerp(to, 0.5))).toBeCloseTo(0, 6);
      request.mock.lastCall![0](1600);

      expect(request).toHaveBeenCalledTimes(3);
      expect(rig.controls.enabled).toBe(true);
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
      rig.dispose();

      expect(cancel).toHaveBeenCalledExactlyOnceWith(29);
      await expect(flight).resolves.toBeUndefined();
    } finally {
      rig.dispose();
      request.mockRestore();
      cancel.mockRestore();
      clock.mockRestore();
    }
  });

  it('keeps the front-row flight in the allowed half-orbit', async () => {
    const camera = new PerspectiveCamera(52, 1, 0.1, 30);
    const rig = createCameraRig(camera, document.createElement('canvas'), true);
    try {
      const cv = ROOM_OBJECTS.find(({ id }) => id === 'cv')!;
      const { position } = flightTarget(cv);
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
