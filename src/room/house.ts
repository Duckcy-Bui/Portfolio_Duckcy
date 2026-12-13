import { getObject, ROOM_OBJECTS } from './registry';

export type RoomId = 'hall' | 'duckcy' | 'skills' | 'projects' | 'experience';

export interface Rect { minX: number; maxX: number; minZ: number; maxZ: number }

export interface HouseRoom {
  id: RoomId;
  label: string;
  bounds: Rect;
  objectIds: readonly string[];
}

export interface HouseWall {
  id: string;
  rect: Rect;
  height: number;
  between: readonly [RoomId, RoomId | 'outside'];
}

export interface HouseDoor {
  id: string;
  wallId: string;
  center: [number, number];
  width: number;
  axis: 'x' | 'z';
  between: readonly [RoomId, RoomId];
}

const halfRoom = 2.5;
const roomWidth = 2 * halfRoom;
const height = 2.6;
const wallThickness = 0.15;
const halfWall = wallThickness / 2;
const doorWidth = 1.2;
const doorInset = 0.425;
// Dùng để đặt phần tường phía trên ô cửa.
export const HOUSE_DOOR_HEIGHT = 2.1;

const directions = {
  north: [0, -1],
  east: [1, 0],
  south: [0, 1],
  west: [-1, 0],
} as const;
type Side = keyof typeof directions;
type Edge = { axis: HouseDoor['axis']; fixed: number; min: number; max: number };

const arms = [
  { id: 'duckcy', side: 'north', label: "Duckcy's room", objectIds: ['duck', 'bookshelf', 'contact', 'cv'] },
  { id: 'skills', side: 'east', label: 'Skills', objectIds: ['skill-devops', 'skill-languages', 'skill-data', 'skill-practices'] },
  { id: 'projects', side: 'south', label: 'Projects', objectIds: ['project-sblt-cup', 'project-classes369', 'project-investor-ai', 'arcade'] },
  { id: 'experience', side: 'west', label: 'Experience', objectIds: ['exp-nestscale', 'exp-utc', 'exp-sfit', 'certificate'] },
] as const;

function roomBounds(x: number, z: number): Rect {
  return { minX: x - halfRoom, maxX: x + halfRoom, minZ: z - halfRoom, maxZ: z + halfRoom };
}

function edges(bounds: Rect): Record<Side, Edge> {
  const { minX, maxX, minZ, maxZ } = bounds;
  return {
    north: { axis: 'x', fixed: minZ, min: minX, max: maxX },
    east: { axis: 'z', fixed: maxX, min: minZ, max: maxZ },
    south: { axis: 'x', fixed: maxZ, min: minX, max: maxX },
    west: { axis: 'z', fixed: minX, min: minZ, max: maxZ },
  };
}

function wallRect({ axis, fixed, min, max }: Edge): Rect {
  return axis === 'x'
    ? { minX: min, maxX: max, minZ: fixed - halfWall, maxZ: fixed + halfWall }
    : { minX: fixed - halfWall, maxX: fixed + halfWall, minZ: min, maxZ: max };
}

const hall: HouseRoom = { id: 'hall', label: 'Hall', bounds: roomBounds(0, 0), objectIds: ['theme-lamp'] };
const rooms: HouseRoom[] = [hall];
const walls: HouseWall[] = [];
const doors: HouseDoor[] = [];
const hallEdges = edges(hall.bounds);

for (const { id, side, label, objectIds } of arms) {
  const [dx, dz] = directions[side];
  const bounds = roomBounds(dx * roomWidth, dz * roomWidth);
  rooms.push({ id, label, bounds, objectIds });

  const shared = hallEdges[side];
  const wallId = 'hall-' + side;
  const between = ['hall', id] as const;
  walls.push({ id: wallId, rect: wallRect(shared), height, between });
  const center = (shared.min + shared.max) / 2;
  doors.push({
    id: 'door-' + id, wallId, width: doorWidth, axis: shared.axis, between,
    center: shared.axis === 'x' ? [center, shared.fixed] : [shared.fixed, center],
  });

  for (const [edgeName, edge] of Object.entries(edges(bounds))) {
    if (edge.axis === shared.axis && edge.fixed === shared.fixed) continue;
    // Nối kín góc ngoài bằng cách kéo dài mỗi đầu tường thêm nửa bề dày.
    const rect = wallRect({ ...edge, min: edge.min - halfWall, max: edge.max + halfWall });
    walls.push({ id: id + '-' + edgeName, rect, height, between: [id, 'outside'] });
  }
}

export const HOUSE: {
  height: number;
  wallThickness: number;
  rooms: readonly HouseRoom[];
  walls: readonly HouseWall[];
  doors: readonly HouseDoor[];
  bounds: Rect;
  spawn: { x: number; z: number; yaw: number };
} = {
  height, wallThickness, rooms, walls, doors,
  bounds: {
    minX: Math.min(...walls.map(({ rect }) => rect.minX)),
    maxX: Math.max(...walls.map(({ rect }) => rect.maxX)),
    minZ: Math.min(...walls.map(({ rect }) => rect.minZ)),
    maxZ: Math.max(...walls.map(({ rect }) => rect.maxZ)),
  },
  spawn: { x: 0, z: 1, yaw: 0 },
};

export function doorPieces({ rect }: HouseWall, door: HouseDoor): [left: Rect, opening: Rect, right: Rect] {
  const halfWidth = door.width / 2;
  const [x, z] = door.center;
  if (door.axis === 'x') {
    const minX = x - halfWidth;
    const maxX = x + halfWidth;
    return [{ ...rect, maxX: minX }, { ...rect, minX, maxX }, { ...rect, minX: maxX }];
  }
  const minZ = z - halfWidth;
  const maxZ = z + halfWidth;
  return [{ ...rect, maxZ: minZ }, { ...rect, minZ, maxZ }, { ...rect, minZ: maxZ }];
}

const doorsByWall = new Map(doors.map((door) => [door.wallId, door]));
const wallSegments = walls.flatMap((wall): Rect[] => {
  const door = doorsByWall.get(wall.id);
  if (!door) return [{ ...wall.rect }];
  // HOUSE giữ tường liền theo ID; va chạm trên mặt sàn dùng hai đoạn hai bên cửa.
  const [left, , right] = doorPieces(wall, door);
  return [left, right];
});

const objectFootprints = ROOM_OBJECTS.map(({ position: [x, , z], size: [width, , depth], rotationY }) => {
  const cos = Math.abs(Math.cos(rotationY));
  const sin = Math.abs(Math.sin(rotationY));
  const hx = (width * cos + depth * sin) / 2;
  const hz = (width * sin + depth * cos) / 2;
  return { minX: x - hx, maxX: x + hx, minZ: z - hz, maxZ: z + hz };
});
const baseObstacles = [...wallSegments, ...objectFootprints];
const roomsByObject = new Map(rooms.flatMap(({ id, objectIds }) => objectIds.map((objectId) => [objectId, id] as const)));

function contains(rect: Rect, x: number, z: number): boolean {
  return x >= rect.minX && x <= rect.maxX && z >= rect.minZ && z <= rect.maxZ;
}

export function roomOf(x: number, z: number): RoomId | null {
  for (const rect of wallSegments) if (contains(rect, x, z)) return null;
  // Nếu điểm nằm đúng ngưỡng cửa chung, hall đứng đầu nên được chọn.
  for (const { id, bounds } of rooms) if (contains(bounds, x, z)) return id;
  return null;
}

export function objectRoom(id: string): RoomId {
  const room = roomsByObject.get(id);
  if (!room) throw new Error('Unknown room object: ' + id);
  return room;
}

export function obstacleRects(decor: readonly Rect[] = []): Rect[] {
  return [...baseObstacles, ...decor].map((rect) => ({ ...rect }));
}

function clearance(rect: Rect, x: number, z: number): number {
  return Math.hypot(Math.max(rect.minX - x, x - rect.maxX, 0), Math.max(rect.minZ - z, z - rect.maxZ, 0));
}

function segmentIntersects(rect: Rect, x: number, z: number, dx: number, dz: number): boolean {
  let enter = 0;
  let exit = 1;
  for (const [from, delta, min, max] of [[x, dx, rect.minX, rect.maxX], [z, dz, rect.minZ, rect.maxZ]]) {
    if (delta === 0) {
      if (from < min || from > max) return false;
      continue;
    }
    const first = (min - from) / delta;
    const last = (max - from) / delta;
    enter = Math.max(enter, Math.min(first, last));
    exit = Math.min(exit, Math.max(first, last));
    if (enter > exit) return false;
  }
  return true;
}

const viewClearance = 0.35;
const minViewTenths = 10;
const maxViewTenths = 19;
const preferredViewTenths = 14;
const maxViewDegrees = 60;
const viewDegreeStep = 10;
const polarGrid = Array.from({ length: maxViewTenths - minViewTenths + 1 }, (_, distanceStep) =>
  Array.from({ length: 2 * maxViewDegrees / viewDegreeStep + 1 }, (_, angleStep) => ({
    tenths: minViewTenths + distanceStep,
    degrees: angleStep * viewDegreeStep - maxViewDegrees,
  })))
  .flat()
  // Ưu tiên khoảng cách gần 1,4 m rồi góc gần 0°; nếu hòa giữ khoảng cách ngắn và góc âm trước.
  .sort((a, b) => Math.abs(a.tenths - preferredViewTenths) - Math.abs(b.tenths - preferredViewTenths)
    || Math.abs(a.degrees) - Math.abs(b.degrees));

export function viewPoint(id: string): { x: number; z: number; yaw: number } {
  const room = roomsByObject.get(id);
  const object = getObject(id);
  if (!room || !object) throw new Error('Unknown room object: ' + id);
  const [x, , z] = object.position;
  for (const { tenths, degrees } of polarGrid) {
    const angle = object.rotationY + degrees * Math.PI / 180;
    const dx = Math.sin(angle) * tenths / 10;
    const dz = Math.cos(angle) * tenths / 10;
    const px = x + dx;
    const pz = z + dz;
    // Điểm xem là pose đã duyệt theo bố cục gốc.
    if (roomOf(px, pz) !== room || baseObstacles.some((rect) => clearance(rect, px, pz) < viewClearance)
      || wallSegments.some((rect) => segmentIntersects(rect, x, z, dx, dz))) continue;
    // Yaw camera bằng 0 nhìn theo -Z, ngược quy ước hướng trước của vật mẫu.
    return { x: px, z: pz, yaw: Math.atan2(dx, dz) };
  }
  throw new Error('No clear view point for room object: ' + id);
}

export function doorPoint(roomId: RoomId): { x: number; z: number; yaw: number } {
  // Hall có bốn cửa, dùng điểm xuất phát khi không tập trung vào phòng nào.
  if (roomId === 'hall') return { ...HOUSE.spawn };
  const arm = arms.find(({ id }) => id === roomId);
  const door = doors.find(({ between }) => between[1] === roomId);
  if (!arm || !door) throw new Error('Unknown house door for room: ' + roomId);
  const [dx, dz] = directions[arm.side];
  const [x, z] = door.center;
  return { x: x + dx * doorInset, z: z + dz * doorInset, yaw: Math.atan2(0 - dx, 0 - dz) };
}
