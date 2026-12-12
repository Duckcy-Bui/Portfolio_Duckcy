import { describe, expect, it } from 'vitest';
import { doorPoint, HOUSE, HOUSE_DOOR_HEIGHT, objectRoom, obstacleRects, roomOf, viewPoint, type Rect } from '../../src/room/house';
import { ROOM_OBJECTS } from '../../src/room/registry';

const epsilon = 1e-9;
const gridStep = 0.1;
const radius = 0.3;

function contains(rect: Rect, x: number, z: number) {
  return x >= rect.minX && x <= rect.maxX && z >= rect.minZ && z <= rect.maxZ;
}

function clearance(rect: Rect, x: number, z: number) {
  return Math.hypot(Math.max(rect.minX - x, x - rect.maxX, 0), Math.max(rect.minZ - z, z - rect.maxZ, 0));
}

function footprint({ position: [x, , z], rotationY, size: [width, , depth] }: (typeof ROOM_OBJECTS)[number]): Rect {
  const cos = Math.abs(Math.cos(rotationY));
  const sin = Math.abs(Math.sin(rotationY));
  const hx = (width * cos + depth * sin) / 2;
  const hz = (width * sin + depth * cos) / 2;
  return { minX: x - hx, maxX: x + hx, minZ: z - hz, maxZ: z + hz };
}

function rectClearance(a: Rect, b: Rect) {
  return Math.hypot(
    Math.max(a.minX - b.maxX, b.minX - a.maxX, 0),
    Math.max(a.minZ - b.maxZ, b.minZ - a.maxZ, 0),
  );
}

const belongsTo = [
  ['hall', 'Hall', ['theme-lamp']],
  ['duckcy', "Duckcy's room", ['duck', 'bookshelf', 'contact', 'cv']],
  ['skills', 'Skills', ['skill-devops', 'skill-languages', 'skill-data', 'skill-practices']],
  ['projects', 'Projects', ['project-sblt-cup', 'project-classes369', 'project-investor-ai', 'arcade']],
  ['experience', 'Experience', ['exp-nestscale', 'exp-utc', 'exp-sfit', 'certificate']],
] as const;

function wallRects() {
  const footprints = ROOM_OBJECTS.map(footprint);
  return obstacleRects().filter((rect) => !footprints.some((prop) =>
    rect.minX === prop.minX && rect.maxX === prop.maxX && rect.minZ === prop.minZ && rect.maxZ === prop.maxZ));
}

describe('house', () => {
  it('every object lies inside its own room and at least 0.05 m from every wall face', () => {
    expect(HOUSE.rooms.map(({ id, label, objectIds }) => [id, label, objectIds])).toEqual(belongsTo);
    expect(obstacleRects()).toEqual(expect.arrayContaining(ROOM_OBJECTS.map(footprint)));
    const walls = wallRects();

    for (const object of ROOM_OBJECTS) {
      const { id, position: [x, y, z] } = object;
      const rect = footprint(object);
      const room = objectRoom(id);
      expect(y, id).toBe(0);
      expect(roomOf(x, z), id).toBe(room);
      for (const px of [rect.minX, rect.maxX]) {
        for (const pz of [rect.minZ, rect.maxZ]) expect(roomOf(px, pz), id).toBe(room);
      }
      expect(Math.min(...walls.map((wall) => rectClearance(rect, wall))), id).toBeGreaterThanOrEqual(0.05 - epsilon);
    }
  });

  it('no two object footprints overlap', () => {
    for (const [index, first] of ROOM_OBJECTS.entries()) {
      const a = footprint(first);
      for (const second of ROOM_OBJECTS.slice(index + 1)) {
        const b = footprint(second);
        const overlap = a.minX < b.maxX && b.minX < a.maxX && a.minZ < b.maxZ && b.minZ < a.maxZ;
        expect(overlap, first.id + ' / ' + second.id).toBe(false);
      }
    }
  });

  it('each room has exactly one door to the hall and the hall has four', () => {
    expect(HOUSE.height).toBe(2.6);
    expect(HOUSE.wallThickness).toBe(0.15);
    expect(HOUSE_DOOR_HEIGHT).toBe(2.1);
    expect(HOUSE.spawn).toEqual({ x: 0, z: 1, yaw: 0 });
    expect(HOUSE.doors).toHaveLength(4);
    expect(doorPoint('hall')).toEqual(HOUSE.spawn);

    const walls = wallRects();
    for (const room of HOUSE.rooms.filter(({ id }) => id !== 'hall')) {
      const doors = HOUSE.doors.filter(({ between }) => between.includes(room.id));
      expect(doors).toHaveLength(1);
      const [door] = doors;
      const [x, z] = door.center;
      expect(door.between).toContain('hall');
      expect(door.width).toBe(1.2);
      expect(HOUSE.walls.find(({ id }) => id === door.wallId)?.between).toEqual(door.between);

      for (const sign of [-1, 1]) {
        const offset = door.width / 2;
        const at = (distance: number) => [x + (door.axis === 'x' ? distance : 0), z + (door.axis === 'z' ? distance : 0)] as const;
        expect(walls.some((wall) => contains(wall, ...at(sign * (offset - 0.01))))).toBe(false);
        expect(walls.some((wall) => contains(wall, ...at(sign * (offset + 0.01))))).toBe(true);
      }

      const entry = doorPoint(room.id);
      expect(roomOf(entry.x, entry.z)).toBe(room.id);
      const dx = -Math.sin(entry.yaw);
      const dz = -Math.cos(entry.yaw);
      const straightInside = (entry.x - x) * dx + (entry.z - z) * dz;
      expect(straightInside).toBeGreaterThan(0);
      expect(straightInside).toBeLessThan(1);
      expect(Math.min(...obstacleRects().map((rect) => clearance(rect, entry.x, entry.z)))).toBeGreaterThanOrEqual(radius);
    }
  });

  it("every viewPoint has at least 0.35 m clearance from every obstacle rect, lies in the object's room, is 1.0–1.9 m from the object, and has an unobstructed segment to it", () => {
    const walls = wallRects();
    const obstacles = obstacleRects();
    for (const { id, position: [x, , z], rotationY } of ROOM_OBJECTS) {
      const view = viewPoint(id);
      const dx = view.x - x;
      const dz = view.z - z;
      const distance = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz) - rotationY;
      const degrees = Math.atan2(Math.sin(angle), Math.cos(angle)) * 180 / Math.PI;
      expect(roomOf(view.x, view.z), id).toBe(objectRoom(id));
      expect(distance, id).toBeGreaterThanOrEqual(1 - epsilon);
      expect(distance, id).toBeLessThanOrEqual(1.9 + epsilon);
      expect(distance * 10, id).toBeCloseTo(Math.round(distance * 10));
      expect(Math.abs(degrees), id).toBeLessThanOrEqual(60 + epsilon);
      expect(degrees / 10, id).toBeCloseTo(Math.round(degrees / 10));
      expect(Math.min(...obstacles.map((rect) => clearance(rect, view.x, view.z))), id).toBeGreaterThanOrEqual(0.35 - epsilon);
      expect(Math.sin(view.yaw), id).toBeCloseTo(dx / distance);
      expect(Math.cos(view.yaw), id).toBeCloseTo(dz / distance);

      for (let step = 0; step <= 100; step++) {
        expect(walls.some((rect) => contains(rect, x + dx * step / 100, z + dz * step / 100)), id).toBe(false);
      }
    }

    const duckView = viewPoint('duck');
    expect(duckView.x).toBeCloseTo(0.8);
    expect(duckView.z).toBeCloseTo(-3.2);
    expect(() => viewPoint('missing')).toThrow();
  });

  it('every object is reachable from the spawn on a 0.1 m grid with a 0.3 m radius', () => {
    const obstacles = obstacleRects();
    const walkable = (x: number, z: number) => roomOf(x, z) !== null &&
      obstacles.every((rect) => clearance(rect, x, z) >= radius - epsilon);
    const key = (x: number, z: number) => x + ',' + z;
    const start = [Math.round(HOUSE.spawn.x / gridStep), Math.round(HOUSE.spawn.z / gridStep)] as const;
    expect(walkable(HOUSE.spawn.x, HOUSE.spawn.z)).toBe(true);
    const seen = new Set([key(...start)]);
    const queue: [number, number][] = [[...start]];
    for (let index = 0; index < queue.length; index++) {
      const [x, z] = queue[index];
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const nz = z + dz;
        const next = key(nx, nz);
        if (seen.has(next) || !walkable(nx * gridStep, nz * gridStep)
          || !walkable((x + dx / 2) * gridStep, (z + dz / 2) * gridStep)) continue;
        seen.add(next);
        queue.push([nx, nz]);
      }
    }

    for (const { id } of ROOM_OBJECTS) {
      const point = viewPoint(id);
      const x = Math.round(point.x / gridStep);
      const z = Math.round(point.z / gridStep);
      expect(seen.has(key(x, z)), id).toBe(true);
      expect(walkable((x * gridStep + point.x) / 2, (z * gridStep + point.z) / 2), id).toBe(true);
    }
  });

  it('roomOf returns null outside the house and for a wall interior', () => {
    for (const [x, z] of [[7.7, 0], [-5, -5], [5, 5], [2.5, -1], [0, -7.5]]) expect(roomOf(x, z)).toBeNull();
    expect(roomOf(0, -2.49)).toBe('hall');
    expect(roomOf(0, -2.51)).toBe('duckcy');
    expect(roomOf(5, 0)).toBe('skills');
    expect(roomOf(0, 5)).toBe('projects');
    expect(roomOf(-5, 0)).toBe('experience');
  });

  it('HOUSE.bounds contains every wall', () => {
    expect(HOUSE.rooms.map(({ bounds }) => [bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ])).toEqual([
      [-2.5, 2.5, -2.5, 2.5], [-2.5, 2.5, -7.5, -2.5], [2.5, 7.5, -2.5, 2.5],
      [-2.5, 2.5, 2.5, 7.5], [-7.5, -2.5, -2.5, 2.5],
    ]);
    expect(HOUSE.walls).toHaveLength(16);
    for (const { rect, height } of HOUSE.walls) {
      expect(height).toBe(HOUSE.height);
      expect(Math.min(rect.maxX - rect.minX, rect.maxZ - rect.minZ)).toBeCloseTo(0.15);
      expect(contains(HOUSE.bounds, rect.minX, rect.minZ)).toBe(true);
      expect(contains(HOUSE.bounds, rect.maxX, rect.maxZ)).toBe(true);
    }
  });
});
