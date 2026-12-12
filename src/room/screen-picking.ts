import { Box3, Vector3, type Camera, type Object3D } from 'three';
import { createRoomHitTest, type PickingCamera } from './picking';

interface ScreenPoint { x: number; y: number }

const gridSize = 9;

function toScreen(point: Vector3, camera: Camera, rect: DOMRectReadOnly): ScreenPoint {
  point.project(camera);
  return { x: rect.left + (point.x + 1) * rect.width / 2, y: rect.top + (1 - point.y) * rect.height / 2 };
}

export function projectedGrid(bounds: Box3, camera: Camera, rect: DOMRectReadOnly): ScreenPoint[] {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const corner = new Vector3();
  for (const x of [bounds.min.x, bounds.max.x]) {
    for (const y of [bounds.min.y, bounds.max.y]) {
      for (const z of [bounds.min.z, bounds.max.z]) {
        const point = toScreen(corner.set(x, y, z), camera, rect);
        left = Math.min(left, point.x);
        top = Math.min(top, point.y);
        right = Math.max(right, point.x);
        bottom = Math.max(bottom, point.y);
      }
    }
  }

  // Lấy mẫu tại tâm mỗi ô và làm tròn về pixel dùng để bấm.
  return Array.from({ length: gridSize * gridSize }, (_, index) => ({
    x: Math.round(left + (right - left) * (index % gridSize + 0.5) / gridSize),
    y: Math.round(top + (bottom - top) * (Math.floor(index / gridSize) + 0.5) / gridSize),
  }));
}

export function createScreenPicker(
  canvas: HTMLCanvasElement, camera: PickingCamera, objects: ReadonlyMap<string, Object3D>, roots: Object3D[],
  firstHit = createRoomHitTest(camera, roots),
) {
  return {
    firstHitAt: (x: number, y: number) => firstHit(canvas.getBoundingClientRect(), x, y),
    screenPoint(id: string): ScreenPoint | null {
      const object = objects.get(id);
      if (!object) return null;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      firstHit.prepare();
      camera.updateWorldMatrix(true, false);
      const bounds = new Box3().setFromObject(object);
      const centre = toScreen(bounds.getCenter(new Vector3()), camera, rect);
      const hits = ({ x, y }: ScreenPoint) => firstHit(rect, x, y) === id;

      // Giữ tâm cũ khi tia vẫn trúng sau khi trình duyệt làm tròn tọa độ.
      const rounded = { x: Math.round(centre.x), y: Math.round(centre.y) };
      if (hits(centre) && hits({ x: Math.floor(centre.x), y: Math.floor(centre.y) }) && hits(rounded)) return centre;

      const distance = ({ x, y }: ScreenPoint) => (x - centre.x) ** 2 + (y - centre.y) ** 2;
      return projectedGrid(bounds, camera, rect).sort((a, b) => distance(a) - distance(b)).find(hits) ?? null;
    },
  };
}
