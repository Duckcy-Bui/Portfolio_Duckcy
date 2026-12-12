import { Box3, Mesh, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { makePlaceholder } from '../../src/room/placeholders';
import { ROOM_OBJECTS } from '../../src/room/registry';

it.each(ROOM_OBJECTS)('fits $id to its base-centred dimensions and tags every mesh', (object) => {
  const group = makePlaceholder(object);
  const bounds = new Box3().setFromObject(group);
  const size = bounds.getSize(new Vector3()).toArray();
  expect(group.userData.roomId).toBe(object.id);
  expect(group.position.toArray()).toEqual([0, 0, 0]);
  expect(bounds.min.y).toBeCloseTo(0, 5);
  const center = bounds.getCenter(new Vector3());
  expect(center.x).toBeCloseTo(0, 5);
  expect(center.z).toBeCloseTo(0, 5);
  object.size.forEach((dimension, index) => {
    expect(size[index]).toBeGreaterThanOrEqual(0.95 * dimension);
    expect(size[index]).toBeLessThanOrEqual(1.05 * dimension);
  });

  let meshes = 0;
  group.traverse((child) => {
    if (child instanceof Mesh) {
      meshes++;
      expect(child.userData.roomId).toBe(object.id);
    }
  });
  expect(meshes).toBeGreaterThan(0);
});
