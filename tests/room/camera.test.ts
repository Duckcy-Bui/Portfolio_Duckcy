import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createCameraRig, ease, flightTarget } from '../../src/room/camera';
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
    expect(distance).toBeGreaterThanOrEqual(0.8);
    expect(distance).toBeCloseTo(Math.max(0.8, 1.6 * Math.max(width, depth)), 1);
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
