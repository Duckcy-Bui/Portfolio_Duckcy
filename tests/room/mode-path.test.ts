import { expect, it } from 'vitest';
import { overviewPose } from '../../src/room/camera';
import { doorPoint, HOUSE } from '../../src/room/house';
import { modePath } from '../../src/room/mode-path';
import { eyeHeight } from '../../src/room/walk-math';

const safeHeight = HOUSE.height + 0.6;
const rooms = [null, ...HOUSE.rooms.map(({ id }) => id)];

it.each(rooms)('keeps both mode paths above walls during horizontal travel for %s', (room) => {
  const [x, y, z] = overviewPose(room).position;
  const entry = room === null ? HOUSE.spawn : doorPoint(room);
  const walk = { x: entry.x, y: eyeHeight, z: entry.z };

  for (const height of [3.2, 3.2000001, 4.5, y]) {
    const overview = { x, y: height, z };
    const aboveWalk = { x: walk.x, y: height, z: walk.z };
    expect(modePath(overview, walk, 0, safeHeight)).toEqual(overview);
    expect(modePath(overview, walk, 0.5, safeHeight)).toEqual(aboveWalk);
    expect(modePath(overview, walk, 1, safeHeight)).toEqual(walk);
    expect(modePath(walk, overview, 0, safeHeight)).toEqual(walk);
    expect(modePath(walk, overview, 0.5, safeHeight)).toEqual(aboveWalk);
    expect(modePath(walk, overview, 1, safeHeight)).toEqual(overview);

    const intersectsWall = ({ x, y, z }: typeof overview) => HOUSE.walls.some(({ rect, height }) =>
      y >= 0 && y <= height && x >= rect.minX && x <= rect.maxX && z >= rect.minZ && z <= rect.maxZ,
    );
    for (let frame = 0; frame <= 1_000; frame++) {
      const progress = frame / 1_000;
      const down = modePath(overview, walk, progress, safeHeight);
      const up = modePath(walk, overview, progress, safeHeight);
      if (intersectsWall(down) || intersectsWall(up)) throw new Error(`Wall intersection at height ${height}, frame ${frame}`);
      const horizontal = progress <= 0.5 ? down : up;
      const vertical = progress <= 0.5 ? up : down;
      if (horizontal.y < safeHeight || vertical.x !== walk.x || vertical.z !== walk.z) {
        throw new Error(`Invalid phase at height ${height}, frame ${frame}`);
      }
    }
  }
});

it('lifts without moving sideways when a second mode change starts below the roof', () => {
  const from = { x: -1, y: 2, z: -1 };
  const to = { x: 1, y: eyeHeight, z: 1 };
  expect(modePath(from, to, 0.125, safeHeight)).toEqual({ ...from, y: (from.y + safeHeight) / 2 });
  expect(modePath(from, to, 0.5, safeHeight)).toEqual({ x: 0, y: safeHeight, z: 0 });
  expect(modePath(from, to, 0.875, safeHeight)).toEqual({ ...to, y: (to.y + safeHeight) / 2 });
});
