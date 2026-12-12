import type { Rect } from './house';

export const eyeHeight = 1.55;
export const stepSpeed = 1.8;
const maxSubsteps = 200;

function slideAxis(position: number, across: number, step: number, xAxis: boolean, radius: number, rects: readonly Rect[]): number {
  if (step === 0) return position;
  let end = position + step;
  const tolerance = radius * 1e-9;
  const radiusSquared = radius * radius;
  for (const rect of rects) {
    const acrossMin = xAxis ? rect.minZ : rect.minX;
    const acrossMax = xAxis ? rect.maxZ : rect.maxX;
    const gap = Math.max(acrossMin - across, across - acrossMax, 0);
    if (gap >= radius - tolerance) continue;
    // Cắt khoảng cấm của hình tròn theo trục đang đi, kể cả ở góc rect.
    const padding = Math.sqrt(radiusSquared - gap * gap);
    if (step > 0) {
      const edge = (xAxis ? rect.minX : rect.minZ) - padding;
      if (position <= edge + tolerance) end = Math.min(end, Math.max(position, edge));
    } else {
      const edge = (xAxis ? rect.maxX : rect.maxZ) + padding;
      if (position >= edge - tolerance) end = Math.max(end, Math.min(position, edge));
    }
  }
  return end;
}

export function moveWithCollision(
  position: { x: number; z: number },
  delta: { x: number; z: number },
  radius: number,
  rects: readonly Rect[],
): { x: number; z: number } {
  if (!Number.isFinite(radius) || radius <= 0 || !Number.isFinite(position.x) || !Number.isFinite(position.z)) {
    throw new RangeError('Walk movement requires finite coordinates and a positive radius.');
  }
  const result = { x: position.x, z: position.z };
  // Bỏ qua delta không hữu hạn. Mỗi bước vẫn quét dọc trục khi phải giới hạn số bước.
  if (!Number.isFinite(delta.x) || !Number.isFinite(delta.z)) return result;
  const steps = Math.min(maxSubsteps, Math.ceil(Math.hypot(delta.x, delta.z) / (radius / 2)));
  if (steps === 0) return result;

  const stepX = delta.x / steps;
  const stepZ = delta.z / steps;
  for (let index = 0; index < steps; index++) {
    result.x = slideAxis(result.x, result.z, stepX, true, radius, rects);
    result.z = slideAxis(result.z, result.x, stepZ, false, radius, rects);
  }
  return result;
}

const bobHeight = 0.025;
const bobCycle = 0.7;

export function headBob(distance: number, reduced: boolean): number {
  return reduced ? 0 : bobHeight * Math.sin(distance / bobCycle * 2 * Math.PI);
}
