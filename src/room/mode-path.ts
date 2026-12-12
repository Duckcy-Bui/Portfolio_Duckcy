import { ease } from './camera';

type Point = { x: number; y: number; z: number };

export function modePath(from: Point, to: Point, t: number, safeHeight: number): Point {
  const height = Math.max(from.y, to.y, safeHeight);
  const lift = from.y < height;
  const lower = to.y < height;
  // Nếu đổi chế độ giữa chừng dưới mái, cần nâng lên rồi mới hạ xuống đích mới.
  const horizontalStart = lift ? (lower ? 0.25 : 0.5) : 0;
  const horizontalEnd = lower ? (lift ? 0.75 : 0.5) : 1;
  if (t <= 0) return { ...from };
  if (t >= 1) return { ...to };
  if (t < horizontalStart) {
    return { ...from, y: from.y + (height - from.y) * ease(t / horizontalStart) };
  }
  if (t >= horizontalEnd) {
    return { ...to, y: height + (to.y - height) * ease((t - horizontalEnd) / (1 - horizontalEnd)) };
  }
  const progress = ease((t - horizontalStart) / (horizontalEnd - horizontalStart));
  return {
    x: from.x + (to.x - from.x) * progress,
    y: height,
    z: from.z + (to.z - from.z) * progress,
  };
}
