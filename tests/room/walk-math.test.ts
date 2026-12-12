import { describe, expect, it } from 'vitest';
import { HOUSE, obstacleRects, roomOf, type Rect } from '../../src/room/house';
import { eyeHeight, headBob, moveWithCollision, stepSpeed } from '../../src/room/walk-math';

const rects = obstacleRects();
const radius = 0.3;
const tolerance = 1e-9;

function clearance({ x, z }: { x: number; z: number }, rect: Rect): number {
  const nearestX = Math.min(rect.maxX, Math.max(rect.minX, x));
  const nearestZ = Math.min(rect.maxZ, Math.max(rect.minZ, z));
  return Math.hypot(x - nearestX, z - nearestZ);
}

describe('Walk collision', () => {
  it.each([NaN, Infinity, -Infinity])('keeps the position for non-finite delta %s', (bad) => {
    const start = { x: 0, z: 1 };
    expect(moveWithCollision(start, { x: bad, z: 0.5 }, radius, rects)).toEqual(start);
    expect(moveWithCollision(start, { x: 0.5, z: bad }, radius, rects)).toEqual(start);
  });

  it('bounds the substeps for an enormous delta and still clips against a wall', () => {
    const wall = { minX: 1, maxX: 2, minZ: -20, maxZ: 20 };
    let probes = 0;
    const next = moveWithCollision({ x: 0, z: 0 }, { x: 1e9, z: 0 }, radius, [{
      ...wall,
      get minX() {
        if (++probes > 200) throw new Error('Too many collision substeps');
        return wall.minX;
      },
    }]);
    expect(next.x).toBeCloseTo(0.7);
    expect(next.z).toBe(0);
  });

  it.each([0.2, 1])('does not cross the Duckcy west wall with a %ss step', (seconds) => {
    const start = { x: -2.1, z: -5 };
    const next = moveWithCollision(start, { x: -stepSpeed * seconds, z: 0 }, radius, rects);

    expect(next.x).toBeCloseTo(-2.125, 9);
    expect(next.z).toBe(start.z);
    expect(roomOf(next.x, next.z)).toBe('duckcy');
  });

  it('slides along a wall on a diagonal move without losing the parallel distance', () => {
    const next = moveWithCollision({ x: -2.1, z: -5 }, { x: -0.45, z: -0.45 }, radius, rects);

    expect(next.x).toBeCloseTo(-2.125, 9);
    expect(next.z).toBeCloseTo(-5.45, 9);
  });

  it('stays inside when moving diagonally into the exterior corner between two rooms', () => {
    const length = stepSpeed / Math.SQRT2;
    let next = { x: -2, z: -2 };
    for (let step = 0; step < 4; step++) {
      next = moveWithCollision(next, { x: -length, z: -length }, radius, rects);
      expect(roomOf(next.x, next.z)).toBe('hall');
      expect(next.x).toBeCloseTo(-2.125, 9);
      expect(next.z).toBeCloseTo(-2.125, 9);
    }
  });

  it('cannot escape through the outer southwest corner of Projects', () => {
    const start = { x: -2, z: 5.8 };
    const length = stepSpeed / Math.SQRT2;
    const next = moveWithCollision(start, { x: -length, z: length }, radius, rects);

    expect(roomOf(next.x, next.z)).toBe('projects');
    expect(next.x).toBeCloseTo(-2.125, 9);
    expect(next.z).toBeGreaterThan(start.z);
    expect(Math.min(...rects.map((rect) => clearance(next, rect)))).toBeGreaterThanOrEqual(radius - tolerance);
  });

  it('escapes a corner without sticking when turning along one wall, then away', () => {
    const corner = moveWithCollision({ x: -2, z: -2 }, { x: -0.7, z: -0.7 }, radius, rects);
    const along = moveWithCollision(corner, { x: 0.7, z: -0.2 }, radius, rects);
    const away = moveWithCollision(along, { x: 0, z: 0.6 }, radius, rects);

    expect(along.x).toBeCloseTo(-1.425, 9);
    expect(along.z).toBeCloseTo(-2.125, 9);
    expect(away.z).toBeCloseTo(-1.525, 9);
  });

  it('passes through the 1.2 m door gap with radius 0.3, but clips against the adjacent jamb', () => {
    const northDoor = HOUSE.doors.find(({ id }) => id === 'door-duckcy');
    expect(northDoor?.width).toBe(1.2);
    const delta = { x: 0, z: -stepSpeed };
    const passage = moveWithCollision({ x: 0.15, z: -1.7 }, delta, radius, rects);
    expect(passage.z).toBeCloseTo(-3.5, 9);
    expect(roomOf(passage.x, passage.z)).toBe('duckcy');

    const jamb = moveWithCollision({ x: 0.36, z: -1.7 }, delta, radius, rects);
    expect(jamb.z).toBeCloseTo(-2.245, 9);
    expect(roomOf(jamb.x, jamb.z)).toBe('hall');
  });

  it('can resume motion on a blocked axis after a later sub-step clears a prop corner', () => {
    const prop = { minX: 0, maxX: 1, minZ: 0, maxZ: 1 };
    const next = moveWithCollision({ x: -0.5, z: 0.8 }, { x: 0.8, z: 0.8 }, radius, [prop]);

    expect(next.x).toBeGreaterThan(-0.2);
    expect(next.z).toBeCloseTo(1.6, 9);
    expect(clearance(next, prop)).toBeGreaterThan(radius);
  });

  it('keeps wall clearance and stays inside the house over 2,000 seeded moves from spawn', () => {
    let seed = 0x5a2026;
    const sample = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    let position = { x: HOUSE.spawn.x, z: HOUSE.spawn.z };
    const visited = new Set();
    for (let index = 0; index < 2_000; index++) {
      const heading = sample() * 2 * Math.PI;
      const length = stepSpeed * sample();
      position = moveWithCollision(position, { x: length * Math.sin(heading), z: length * Math.cos(heading) }, radius, rects);
      const room = roomOf(position.x, position.z);
      expect(room, String(index)).not.toBeNull();
      visited.add(room);
      const gap = Math.min(...rects.map((rect) => clearance(position, rect)));
      expect(gap, String(index)).toBeGreaterThanOrEqual(radius - tolerance);
    }
    expect(visited.size).toBeGreaterThanOrEqual(3);
  });

  it('returns a fresh position without mutating the movement or obstacle inputs', () => {
    const position = Object.freeze({ x: 0, z: 1 });
    const delta = Object.freeze({ x: 0.1, z: 0 });
    const obstacles = Object.freeze(rects.map((rect) => Object.freeze({ ...rect })));

    const next = moveWithCollision(position, delta, radius, obstacles);
    expect(next).toEqual({ x: 0.1, z: 1 });
    expect(next).not.toBe(position);
  });
});

describe('Walk motion', () => {
  it('uses the specified eye height and walking speed', () => {
    expect(eyeHeight).toBe(1.55);
    expect(stepSpeed).toBe(1.8);
  });

  it('keeps head bob subtle and uses no offset at rest or under reduced motion', () => {
    expect(headBob(0, false)).toBe(0);
    expect(Math.abs(headBob(0.15, false))).toBeGreaterThan(0);
    expect(Math.abs(headBob(0.15, false))).toBeLessThan(0.05);
    for (const distance of [0, 0.15, 0.4, 1, 100]) expect(headBob(distance, true)).toBe(0);
  });
});
