import { describe, expect, it, vi } from 'vitest';
import { DECOR_LAYOUT, decorColliders, isDecorModelId } from '../../src/room/decor-layout';
import { doorPoint, HOUSE, HOUSE_DOOR_HEIGHT, objectRoom, obstacleRects, roomOf, viewPoint, type Rect } from '../../src/room/house';
import { ROOM_OBJECTS } from '../../src/room/registry';
import type { RoomObjectDef } from '../../src/room/types';
import { BASE_VIEW_POINTS } from './fixtures/view-points-d6b87b2';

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

function rect([minX, maxX, minZ, maxZ]: readonly [number, number, number, number]): Rect {
  return { minX, maxX, minZ, maxZ };
}

const expectedWalls = [
  ['hall-north', [-2.5, 2.5, -2.575, -2.425], ['hall', 'duckcy']],
  ['duckcy-north', [-2.575, 2.575, -7.575, -7.425], ['duckcy', 'outside']],
  ['duckcy-east', [2.425, 2.575, -7.575, -2.425], ['duckcy', 'outside']],
  ['duckcy-west', [-2.575, -2.425, -7.575, -2.425], ['duckcy', 'outside']],
  ['hall-east', [2.425, 2.575, -2.5, 2.5], ['hall', 'skills']],
  ['skills-north', [2.425, 7.575, -2.575, -2.425], ['skills', 'outside']],
  ['skills-east', [7.425, 7.575, -2.575, 2.575], ['skills', 'outside']],
  ['skills-south', [2.425, 7.575, 2.425, 2.575], ['skills', 'outside']],
  ['hall-south', [-2.5, 2.5, 2.425, 2.575], ['hall', 'projects']],
  ['projects-east', [2.425, 2.575, 2.425, 7.575], ['projects', 'outside']],
  ['projects-south', [-2.575, 2.575, 7.425, 7.575], ['projects', 'outside']],
  ['projects-west', [-2.575, -2.425, 2.425, 7.575], ['projects', 'outside']],
  ['hall-west', [-2.575, -2.425, -2.5, 2.5], ['hall', 'experience']],
  ['experience-north', [-7.575, -2.425, -2.575, -2.425], ['experience', 'outside']],
  ['experience-south', [-7.575, -2.425, 2.425, 2.575], ['experience', 'outside']],
  ['experience-west', [-7.575, -7.425, -2.575, 2.575], ['experience', 'outside']],
] as const;

const splitWalls = new Map<string, Rect[]>([
  ['hall-north', [rect([-2.5, -0.6, -2.575, -2.425]), rect([0.6, 2.5, -2.575, -2.425])]],
  ['hall-east', [rect([2.425, 2.575, -2.5, -0.6]), rect([2.425, 2.575, 0.6, 2.5])]],
  ['hall-south', [rect([-2.5, -0.6, 2.425, 2.575]), rect([0.6, 2.5, 2.425, 2.575])]],
  ['hall-west', [rect([-2.575, -2.425, -2.5, -0.6]), rect([-2.575, -2.425, 0.6, 2.5])]],
]);
const expectedWallSegments = expectedWalls.flatMap(([id, bounds]) => splitWalls.get(id) ?? [rect(bounds)]);

function wallRects() {
  return obstacleRects().slice(0, expectedWallSegments.length);
}

function fixture(id: string, x: number, z: number, width = 0.04, depth = 0.04, rotationY = 0): RoomObjectDef {
  const original = ROOM_OBJECTS.find((object) => object.id === id)!;
  return { ...original, position: [x, 0, z], size: [width, original.size[1], depth], rotationY };
}

async function withRegistry(objects: RoomObjectDef[], run: (house: typeof import('../../src/room/house')) => void) {
  vi.resetModules();
  vi.doMock('../../src/room/registry', () => ({
    ROOM_OBJECTS: objects,
    getObject: (id: string) => objects.find((object) => object.id === id),
  }));
  try {
    run(await import('../../src/room/house'));
  } finally {
    vi.doUnmock('../../src/room/registry');
    vi.resetModules();
  }
}

function expectViewOffset(view: ReturnType<typeof viewPoint>, target: RoomObjectDef, distance: number, degrees: number) {
  const [x, , z] = target.position;
  const dx = view.x - x;
  const dz = view.z - z;
  expect(Math.hypot(dx, dz)).toBeCloseTo(distance, 9);
  const angle = Math.atan2(dx, dz) - target.rotationY;
  expect(Math.atan2(Math.sin(angle), Math.cos(angle)) * 180 / Math.PI).toBeCloseTo(degrees, 9);
}

describe('house', () => {
  it('every object lies inside its own room and at least 0.05 m from every wall face', () => {
    expect(HOUSE.rooms.map(({ id, label, objectIds }) => [id, label, objectIds])).toEqual(belongsTo);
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
    expect(HOUSE.doors).toHaveLength(4);
    expect(HOUSE.doors.map(({ id, wallId, axis, center }) => [id, wallId, axis, center])).toEqual([
      ['door-duckcy', 'hall-north', 'x', [0, -2.5]],
      ['door-skills', 'hall-east', 'z', [2.5, 0]],
      ['door-projects', 'hall-south', 'x', [0, 2.5]],
      ['door-experience', 'hall-west', 'z', [-2.5, 0]],
    ]);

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
      expect(straightInside).toBeCloseTo(0.425, 9);
      expect(Math.hypot(entry.x - x, entry.z - z)).toBeCloseTo(0.425, 9);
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
    expect(() => viewPoint('missing')).toThrow('Unknown room object: missing');
  });

  it('uses distance before angle and breaks an angle tie toward the negative side', async () => {
    const duck = fixture('duck', 0.8, -4.6);
    // Điểm thẳng ở 1,0 m trống, nhưng ở 1,4 m chỉ các góc từ ±20° trở lên trống.
    await withRegistry([duck, fixture('contact', 0.8, -3.2)], (house) => {
      expectViewOffset(house.viewPoint('duck'), duck, 1.4, -20);
    });
  });

  it('uses the positive angle when the negative angle is also blocked', async () => {
    const duck = fixture('duck', 0.8, -4.6);
    const movedContact = fixture('contact', 0.8, -3.2, 0.75, 0.65, Math.PI / 2);
    await withRegistry([duck, movedContact], (house) => {
      expectViewOffset(house.viewPoint('duck'), duck, 1.4, -30);
    });
    await withRegistry([duck, movedContact, fixture('cv', 0.1, -3.39)], (house) => {
      expectViewOffset(house.viewPoint('duck'), duck, 1.4, 30);
    });
  });

  it('chooses 1.3 m when 1.4 m is blocked and both 1.3 m and 1.5 m have a candidate', async () => {
    const duck = fixture('duck', 0, -5.2);
    // Mép gần bên trái chừa điểm -60° ở 1,3 m; mép phải chừa +60° ở 1,5 m.
    await withRegistry([duck, fixture('contact', -1.1, -3.89, 1, 0.58), fixture('cv', 0.15, -4.125, 1.5, 0.85)], (house) => {
      expectViewOffset(house.viewPoint('duck'), duck, 1.3, -60);
    });
  });

  it('includes the 1.0 m and 60° limits but rejects shorter distances and wider angles', async () => {
    const atLimit = fixture('duck', -1.55, -5, 0.04, 0.04, -Math.PI / 2);
    const nearerWall = fixture('duck', -1.6, -5, 0.04, 0.04, -Math.PI / 2);
    await withRegistry([atLimit], (house) => expectViewOffset(house.viewPoint('duck'), atLimit, 1, -60));
    // Tường tây để lại 0,475 m: 0,9 m ở 60° và 1,0 m ở 70° lọt qua, nhưng đều ngoài lưới.
    await withRegistry([nearerWall], (house) => {
      expect(() => house.viewPoint('duck')).toThrow('No clear view point for room object: duck');
    });
  });

  it('includes 1.9 m but rejects candidates farther than 1.9 m', async () => {
    const atLimit = fixture('duck', 0, -5.2, 4, 3);
    const tooDeep = fixture('duck', 0, -5.2, 4, 3.2);
    await withRegistry([atLimit], (house) => expectViewOffset(house.viewPoint('duck'), atLimit, 1.9, 0));
    // Footprint sâu hơn chỉ để lại điểm trống từ 2,0 m.
    await withRegistry([tooDeep], (house) => {
      expect(() => house.viewPoint('duck')).toThrow('No clear view point for room object: duck');
    });
  });

  it('rejects a straight point 0.25 m from an obstacle and keeps the 0.35 m clearance', async () => {
    const duck = fixture('duck', 0.8, -4.6);
    await withRegistry([duck, fixture('contact', 1.07, -3.2)], (house) => {
      expectViewOffset(house.viewPoint('duck'), duck, 1.4, -10);
    });
  });

  it('rejects a clear point reached through a doorway in another room', async () => {
    // Từ vịt, các điểm trên lưới đều qua ngưỡng cửa hoặc đến đúng đường biên của hall.
    await withRegistry([fixture('duck', 0, -2.99)], (house) => {
      expect(() => house.viewPoint('duck')).toThrow('No clear view point for room object: duck');
    });
  });

  it('rejects a clear point in the right room when the return segment crosses a wall', async () => {
    // Cố ý chuyển vật sang hall nhưng giữ id ở phòng vịt để tách bộ lọc đoạn nhìn khỏi lọc điểm.
    await withRegistry([fixture('duck', 1.8, -2, 0.04, 0.04, Math.PI)], (house) => {
      expect(() => house.viewPoint('duck')).toThrow('No clear view point for room object: duck');
    });
  });

  it('preserves the 17 view points from d6b87b2 and reaches each through the furnished house', () => {
    const points = ROOM_OBJECTS.map(({ id }) => [id, viewPoint(id)] as const);
    expect(Object.fromEntries(points)).toEqual(BASE_VIEW_POINTS);
    expect(DECOR_LAYOUT).toHaveLength(13);
    expect(new Set(DECOR_LAYOUT.map(({ id }) => id)).size).toBe(13);
    expect(new Set(DECOR_LAYOUT.map(({ model }) => model)).size).toBe(7);
    expect(DECOR_LAYOUT.every(({ model }) => isDecorModelId(model))).toBe(true);
    expect(isDecorModelId('duck')).toBe(false);
    const floor = DECOR_LAYOUT.filter(({ wallId }) => wallId === null);
    const colliders = decorColliders(DECOR_LAYOUT);
    expect(colliders).toHaveLength(7);
    const passages = HOUSE.doors.map(({ center: [x, z] }) => rect([x - 0.6, x + 0.6, z - 0.6, z + 0.6]));
    const obstacles = obstacleRects(colliders);
    expect(obstacles).toEqual([...obstacleRects(), ...colliders]);
    expect(obstacles.at(-1)).not.toBe(colliders.at(-1));
    for (const [index, collider] of colliders.entries()) {
      const { room, id } = floor[index];
      const { bounds } = HOUSE.rooms.find(({ id }) => id === room)!;
      expect(contains(bounds, collider.minX, collider.minZ), id).toBe(true);
      expect(contains(bounds, collider.maxX, collider.maxZ), id).toBe(true);
      for (const solid of [...obstacleRects(), ...colliders.slice(index + 1), ...passages]) {
        expect(rectClearance(collider, solid), id).toBeGreaterThan(0);
      }
      for (const [object, { x, z }] of points) {
        expect(clearance(collider, x, z), `${id} / ${object}`).toBeGreaterThanOrEqual(0.35);
      }
    }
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

    const stops = [...points, ...HOUSE.rooms.map(({ id }) => [id, doorPoint(id)] as const)];
    const reached = new Set<string>();
    for (const [id, point] of stops) {
      const x = Math.round(point.x / gridStep);
      const z = Math.round(point.z / gridStep);
      if (seen.has(key(x, z)) && [0.25, 0.5, 0.75, 1].every((t) =>
        walkable(x * gridStep * (1 - t) + point.x * t, z * gridStep * (1 - t) + point.z * t))) reached.add(id);
    }
    expect(reached).toEqual(new Set([...ROOM_OBJECTS.map(({ id }) => id), ...HOUSE.doors.map(({ between }) => between[1]), 'hall']));
  });

  it('projects a rotated floor placement to its AABB and excludes wall mounts', () => {
    const bench = DECOR_LAYOUT.find(({ id }) => id === 'hall-bench')!;
    const shelf = DECOR_LAYOUT.find(({ id }) => id === 'skills-wall-shelf')!;
    const [turned] = decorColliders([{
      ...bench, position: [1.6, 0, -2.12], size: [1.10, 0.58, 0.48], yaw: Math.PI / 2,
    }, shelf]);
    expect(decorColliders([shelf])).toEqual([]);
    expect(turned.minX).toBeCloseTo(1.36);
    expect(turned.maxX).toBeCloseTo(1.84);
    expect(turned.minZ).toBeCloseTo(-2.67);
    expect(turned.maxZ).toBeCloseTo(-1.57);
  });

  it('roomOf returns null outside the house and for a wall interior', () => {
    for (const [x, z] of [[7.7, 0], [-5, -5], [5, 5], [2.5, -1], [0, -7.5]]) expect(roomOf(x, z)).toBeNull();
    expect(roomOf(0, -2.49)).toBe('hall');
    expect(roomOf(0, -2.5)).toBe('hall');
    expect(roomOf(0, -2.51)).toBe('duckcy');
    expect(roomOf(5, 0)).toBe('skills');
    expect(roomOf(0, 5)).toBe('projects');
    expect(roomOf(-5, 0)).toBe('experience');
  });

  it('exposes the house constants and the hall spawn', () => {
    expect(HOUSE.height).toBe(2.6);
    expect(HOUSE.wallThickness).toBe(0.15);
    expect(HOUSE_DOOR_HEIGHT).toBe(2.1);
    expect(HOUSE.spawn).toEqual({ x: 0, z: 1, yaw: 0 });
    expect(doorPoint('hall')).toEqual(HOUSE.spawn);
  });

  it('pins the house bounds, wall centrelines, closed corners and adjacency', () => {
    expect(HOUSE.bounds).toEqual(rect([-7.575, 7.575, -7.575, 7.575]));
    expect(HOUSE.rooms.map(({ bounds }) => [bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ])).toEqual([
      [-2.5, 2.5, -2.5, 2.5], [-2.5, 2.5, -7.5, -2.5], [2.5, 7.5, -2.5, 2.5],
      [-2.5, 2.5, 2.5, 7.5], [-7.5, -2.5, -2.5, 2.5],
    ]);
    expect(HOUSE.walls).toEqual(expectedWalls.map(([id, bounds, between]) => ({ id, rect: rect(bounds), height: 2.6, between })));
  });

  it('returns exactly 20 door-gapped wall segments and 17 footprints', () => {
    const obstacles = obstacleRects();
    expect(obstacles).toHaveLength(37);
    expect(obstacles.slice(0, 20)).toEqual(expectedWallSegments);
    expect(obstacles.slice(20)).toEqual(ROOM_OBJECTS.map(footprint));
  });

  it('pins the rotated DevOps and lamp footprints', () => {
    const footprints = obstacleRects().slice(20);
    const expected = [
      ['skill-devops', rect([6.575, 7.225, -2.2, -1.4])],
      ['theme-lamp', rect([1.3050252532, 2.2949747468, 1.3050252532, 2.2949747468])],
    ] as const;
    for (const [id, bounds] of expected) {
      const actual = footprints[ROOM_OBJECTS.findIndex((object) => object.id === id)];
      for (const key of ['minX', 'maxX', 'minZ', 'maxZ'] as const) expect(actual[key], id).toBeCloseTo(bounds[key], 9);
    }
  });

  it('returns independent obstacle rects on every call', () => {
    const snapshot = obstacleRects().map((bounds) => ({ ...bounds }));
    for (const bounds of obstacleRects()) bounds.minX -= 1;
    expect(obstacleRects()).toEqual(snapshot);
  });

  it('keeps the collision rect independent of the outer wall in HOUSE', () => {
    const { rect: north } = HOUSE.walls.find(({ id }) => id === 'duckcy-north')!;
    const minX = north.minX;
    const snapshot = obstacleRects();
    try {
      north.minX -= 1;
      expect(obstacleRects()).toEqual(snapshot);
    } finally {
      north.minX = minX;
    }
  });
});
