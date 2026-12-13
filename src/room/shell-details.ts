import {
  BoxGeometry, CanvasTexture, Color, DataTexture, DynamicDrawUsage, Float32BufferAttribute,
  Group, LinearFilter, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry,
  SRGBColorSpace, type BufferGeometry, type Material, type Scene,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { FurnishingOptions } from './furnishing';
import { doorPieces, doorPoint, HOUSE, HOUSE_DOOR_HEIGHT, type HouseRoom, type HouseWall, type Rect, type RoomId } from './house';
import { isVisibleInScene } from './resources';
import { ROOM_FINISHES, type ThemeScene } from './theme-scene';

export interface ShellDetails {
  applyTheme(theme: ThemeScene): void;
  setCutaway(hidden: ReadonlySet<string>): void;
  setWalkVisible(visible: boolean): void;
  visibleCeilingRooms(): RoomId[];
  visibleWalkDetails(): { ceilings: RoomId[]; panels: RoomId[]; floorGlows: RoomId[] };
  visibleTrimWalls(): string[];
}

interface ShellOptions {
  scene: Scene;
  floors: ReadonlyMap<RoomId, Mesh>;
  walls: ReadonlyMap<string, Mesh>;
  theme: ThemeScene;
  furnishing: FurnishingOptions;
  createCanvas?: () => HTMLCanvasElement;
}

type Pattern = (typeof ROOM_FINISHES)[RoomId]['floor'];
const quadrant = 256;
const atlasSize = quadrant * 2;
const gutter = 12;
const patchSize = quadrant - 2 * gutter;
const patches = {
  plank: {
    x: 0, y: 0, color: [229, 221, 205],
    shade: (x: number, y: number) => y % 58 < 2 || (x + (Math.floor(y / 58) % 2) * 77) % 154 < 2
      ? -39 : 5 * Math.sin(y * 1.7 + Math.sin(x * 0.06)),
  },
  plaster: {
    x: quadrant, y: 0, color: [221, 223, 225],
    shade: (x: number, y: number) => 3 * Math.sin(x * 0.11) * Math.cos(y * 0.09),
  },
  tile: {
    x: 0, y: quadrant, color: [240, 239, 231],
    shade: (x: number, y: number) => x % 58 < 2 || y % 58 < 2
      ? -48 : ((Math.floor(x / 58) + Math.floor(y / 58)) % 2) * -6,
  },
  fabric: {
    x: quadrant, y: quadrant, color: [209, 204, 205],
    shade: (x: number, y: number) => x % 4 < 2 ? y % 4 * 3 : -8,
  },
} satisfies Record<Pattern, { x: number; y: number; color: [number, number, number]; shade(x: number, y: number): number }>;

function createAtlas(createCanvas?: () => HTMLCanvasElement) {
  const canvas = createCanvas?.() ?? (typeof CanvasRenderingContext2D === 'function' ? globalThis.document?.createElement('canvas') : undefined);
  if (canvas) canvas.width = canvas.height = atlasSize;
  const context = canvas?.getContext('2d');
  const image = typeof context?.createImageData === 'function' ? context.createImageData(atlasSize, atlasSize) : undefined;
  const pixels = image?.data ?? new Uint8Array(atlasSize * atlasSize * 4);
  for (const { x, y, color: [red, green, blue], shade } of Object.values(patches)) {
    for (let row = 0; row < quadrant; row++) {
      const v = Math.max(0, Math.min(patchSize - 1, row - gutter));
      for (let column = 0; column < quadrant; column++) {
        const u = Math.max(0, Math.min(patchSize - 1, column - gutter));
        const noise = ((u * 29 ^ v * 47) & 7) - 3;
        const detail = Math.round(shade(u, v)) + noise;
        const index = ((y + row) * atlasSize + x + column) * 4;
        pixels[index] = red + detail;
        pixels[index + 1] = green + detail;
        pixels[index + 2] = blue + detail;
        pixels[index + 3] = 255;
      }
    }
  }
  if (image) context!.putImageData(image, 0, 0);
  const texture = image ? new CanvasTexture(canvas!) : new DataTexture(pixels, atlasSize, atlasSize);
  texture.name = 'room-shell-atlas';
  texture.flipY = false;
  texture.colorSpace = SRGBColorSpace;
  texture.magFilter = LinearFilter;
  // Các mip thô của atlas có thể lấy màu từ ô bên cạnh dù có lề.
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

function mapToPatch(geometry: BufferGeometry, pattern: Pattern) {
  const uv = geometry.getAttribute('uv');
  const { x, y } = patches[pattern];
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (x + gutter + 0.5 + uv.getX(i) * (patchSize - 1)) / atlasSize,
      (y + gutter + 0.5 + uv.getY(i) * (patchSize - 1)) / atlasSize);
  }
  uv.needsUpdate = true;
}

function wallAlongX({ minX, maxX, minZ, maxZ }: Rect) {
  return maxX - minX > maxZ - minZ;
}

function onPositiveSide(room: Rect, wall: Rect, alongX: boolean) {
  return alongX ? room.minZ + room.maxZ > wall.minZ + wall.maxZ : room.minX + room.maxX > wall.minX + wall.maxX;
}

function colorPartition(geometry: BufferGeometry, wall: HouseWall, hallBounds: Rect, wallColors: ReadonlyMap<RoomId, Color>) {
  const alongX = wallAlongX(wall.rect);
  const hallOnPositiveSide = onPositiveSide(hallBounds, wall.rect, alongX);
  const centre = alongX ? (wall.rect.minZ + wall.rect.maxZ) / 2 : (wall.rect.minX + wall.rect.maxX) / 2;
  const other = wall.between[1];
  if (other === 'outside') return;
  const hall = wallColors.get('hall')!;
  const neighbor = wallColors.get(other)!;
  const points = geometry.getAttribute('position');
  let colors = geometry.getAttribute('color');
  if (!colors) {
    colors = new Float32BufferAttribute(points.count * 3, 3);
    geometry.setAttribute('color', colors);
  }
  for (let i = 0; i < points.count; i++) {
    const positive = (alongX ? points.getZ(i) : points.getX(i)) > centre;
    const tint = positive === hallOnPositiveSide ? hall : neighbor;
    colors.setXYZ(i, tint.r, tint.g, tint.b);
  }
  colors.needsUpdate = true;
}

function box(rect: Rect, bottom: number, top: number) {
  const { minX, maxX, minZ, maxZ } = rect;
  return new BoxGeometry(maxX - minX, top - bottom, maxZ - minZ)
    .translate((minX + maxX) / 2, (top + bottom) / 2, (minZ + maxZ) / 2);
}

function mergePieces(pieces: BufferGeometry[], groups = false) {
  try {
    const merged = mergeGeometries(pieces, groups);
    if (!merged) throw new Error('Cannot merge room finishing geometry.');
    return merged;
  } finally {
    for (const piece of pieces) piece.dispose();
  }
}

const trimDepth = 0.034;
const baseHeight = 0.095;
const crownHeight = 0.09;
const wallHalf = HOUSE.wallThickness / 2;
const doorsByWall = new Map(HOUSE.doors.map((door) => [door.wallId, door]));

function insideTrim(segment: Rect, room: Rect, alongX: boolean, positive: boolean): Rect {
  if (alongX) {
    const face = positive ? segment.maxZ : segment.minZ;
    return {
      minX: Math.max(segment.minX, room.minX + wallHalf), maxX: Math.min(segment.maxX, room.maxX - wallHalf),
      minZ: positive ? face : face - trimDepth, maxZ: positive ? face + trimDepth : face,
    };
  }
  const face = positive ? segment.maxX : segment.minX;
  // Thanh dọc gặp thanh ngang ở góc mà không chồng mặt lên nhau.
  return {
    minX: positive ? face : face - trimDepth, maxX: positive ? face + trimDepth : face,
    minZ: Math.max(segment.minZ, room.minZ + wallHalf + trimDepth),
    maxZ: Math.min(segment.maxZ, room.maxZ - wallHalf - trimDepth),
  };
}

function makeTrim(room: HouseRoom, scene: Scene, { baseboards, crownMolding }: FurnishingOptions) {
  const pieces: BoxGeometry[] = [];
  const ranges: { id: string; start: number; end: number }[] = [];
  const heights: Array<[number, number]> = [];
  if (baseboards) heights.push([0, baseHeight]);
  if (crownMolding) heights.push([HOUSE.height - crownHeight, HOUSE.height]);
  let end = 0;
  for (const wall of HOUSE.walls) {
    if (!wall.between.includes(room.id)) continue;
    const door = doorsByWall.get(wall.id);
    const segments = door ? doorPieces(wall, door).filter((_, index) => index !== 1) : [wall.rect];
    const alongX = wallAlongX(wall.rect);
    const positive = onPositiveSide(room.bounds, wall.rect, alongX);
    const start = end;
    for (const segment of segments) {
      const rect = insideTrim(segment, room.bounds, alongX, positive);
      for (const [bottom, top] of heights) {
        const piece = box(rect, bottom, top);
        pieces.push(piece);
        end += piece.getIndex()!.count;
      }
    }
    ranges.push({ id: wall.id, start, end });
  }
  const geometry = mergePieces(pieces);
  const index = geometry.getIndex()!.setUsage(DynamicDrawUsage);
  const source = index.array.slice();
  geometry.setDrawRange(0, index.count);
  const material = new MeshStandardMaterial({ roughness: 0.84 });
  const mesh = new Mesh(geometry, material);
  mesh.name = `room-trim-${room.id}`;
  mesh.raycast = () => {};
  mesh.receiveShadow = true;
  scene.add(mesh);

  let visibleMask = (1 << ranges.length) - 1;
  return {
    material,
    visibleWalls() {
      if (!isVisibleInScene(mesh, scene) || !material.visible) return [];
      const { start, count } = geometry.drawRange;
      // Các phần phào được gộp có dải đỉnh riêng. Kiểm buffer đang được vẽ.
      const drawn = new Set(index.array.subarray(start, start + count));
      return ranges.filter(({ start, end }) => source.subarray(start, end).some((vertex) => drawn.has(vertex)))
        .map(({ id }) => id);
    },
    setCutaway(hidden: ReadonlySet<string>) {
      let mask = 0;
      for (let i = 0; i < ranges.length; i++) if (!hidden.has(ranges[i].id)) mask |= 1 << i;
      if (mask === visibleMask) return;
      visibleMask = mask;
      let written = 0;
      for (let i = 0; i < ranges.length; i++) {
        if (!(mask & (1 << i))) continue;
        const { start, end } = ranges[i];
        index.array.set(source.subarray(start, end), written);
        written += end - start;
      }
      index.needsUpdate = true;
      geometry.setDrawRange(0, written);
    },
  };
}

function addDoorFrames(walls: ReadonlyMap<string, Mesh>) {
  let material: MeshStandardMaterial | undefined;
  const rim = 0.065;
  const depth = 0.035;
  for (const door of HOUSE.doors) {
    const wall = HOUSE.walls.find(({ id }) => id === door.wallId)!;
    const [, opening] = doorPieces(wall, door);
    const alongX = door.axis === 'x';
    const start = alongX ? opening.minX : opening.minZ;
    const end = alongX ? opening.maxX : opening.maxZ;
    const frameRect = (min: number, max: number): Rect => alongX
      ? { minX: min, maxX: max, minZ: opening.minZ - depth, maxZ: opening.maxZ + depth }
      : { minX: opening.minX - depth, maxX: opening.maxX + depth, minZ: min, maxZ: max };
    const geometry = mergePieces([
      box(frameRect(start - rim, start), 0, HOUSE_DOOR_HEIGHT),
      box(frameRect(end, end + rim), 0, HOUSE_DOOR_HEIGHT),
      box(frameRect(start - rim, end + rim), HOUSE_DOOR_HEIGHT, HOUSE_DOOR_HEIGHT + rim),
    ]);
    material ??= new MeshStandardMaterial({ roughness: 0.76 });
    const frame = new Mesh(geometry, material);
    frame.name = `room-door-frame-${door.id}`;
    frame.raycast = () => {};
    frame.receiveShadow = true;
    walls.get(door.wallId)!.add(frame);
  }
  return material;
}

function walkLayer(scene: Scene, name: string) {
  const group = new Group();
  group.name = name;
  group.visible = false;
  scene.add(group);
  return group;
}

const panelDistances = [2.05, 3] as const;
const duckcyGlowInset = 0.8;

function panelAnchor({ id, bounds }: HouseRoom) {
  const entry = doorPoint(id);
  // Neo tấm xa của Duckcy ngay trên dải sàn trống giữa thảm và tường Bắc.
  if (id === 'duckcy') entry.z = bounds.minZ + duckcyGlowInset + panelDistances[1];
  return entry;
}

function walkDetail(group: Group, name: string, geometry: BufferGeometry, material: Material, x: number, y: number, z: number) {
  const mesh = new Mesh(geometry, material);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.raycast = () => {};
  group.add(mesh);
  return mesh;
}

function addCeilings(scene: Scene) {
  const group = walkLayer(scene, 'room-ceilings');
  const materials = new Map<RoomId, MeshStandardMaterial>();
  const panels = new MeshStandardMaterial({ roughness: 0.85 });
  const panelGeometry = mergePieces(panelDistances.map((distance) => new PlaneGeometry(0.84, 0.48)
    .rotateX(Math.PI / 2).applyMatrix4(new Matrix4().makeTranslation(0, 0, -distance))), true);
  for (const room of HOUSE.rooms) {
    const { id, bounds: { minX, minZ, maxX, maxZ } } = room;
    const material = new MeshStandardMaterial({ roughness: 0.96, emissive: '#e9e2d6' });
    materials.set(id, material);
    const geometry = new PlaneGeometry(maxX - minX, maxZ - minZ).rotateX(Math.PI / 2);
    walkDetail(group, `room-ceiling-${id}`, geometry, material, (minX + maxX) / 2, HOUSE.height, (minZ + maxZ) / 2);
    const { x, z, yaw } = panelAnchor(room);
    const pair = walkDetail(group, `room-ceiling-panels-${id}`, panelGeometry, panels, x, HOUSE.height - 0.012, z);
    pair.rotation.y = yaw;
  }
  return { group, materials, panels };
}

function addFloorGlows(scene: Scene) {
  const size = 64;
  const pixels = new Uint8Array(size * size * 4);
  for (let row = 0; row < size; row++) {
    const z = (row + 0.5) * 2 / size - 1;
    for (let column = 0; column < size; column++) {
      const x = (column + 0.5) * 2 / size - 1;
      const index = (row * size + column) * 4;
      // alphaMap của Three.js đọc kênh xanh lá.
      pixels[index + 1] = Math.round(255 * Math.max(0, 1 - x * x - z * z) ** 2);
    }
  }
  const alphaMap = new DataTexture(pixels, size, size);
  alphaMap.magFilter = alphaMap.minFilter = LinearFilter;
  alphaMap.needsUpdate = true;
  const material = new MeshBasicMaterial({ alphaMap, transparent: true, depthWrite: false });
  const group = walkLayer(scene, 'room-floor-glows');
  const geometry = new PlaneGeometry(2.2, 2.2).rotateX(-Math.PI / 2);
  const duckcyGeometry = new PlaneGeometry(1.26, 1.26).rotateX(-Math.PI / 2);
  for (const room of HOUSE.rooms) {
    const { x, z, yaw } = panelAnchor(room);
    const duckcy = room.id === 'duckcy';
    const distance = panelDistances[duckcy ? 1 : 0];
    walkDetail(group, `room-floor-glow-${room.id}`, duckcy ? duckcyGeometry : geometry, material,
      x - distance * Math.sin(yaw), 0.004, z - distance * Math.cos(yaw));
  }
  return { group, material };
}

function finishSurface(mesh: Mesh | undefined, id: string) {
  if (!mesh || !(mesh.material instanceof MeshStandardMaterial) || !mesh.geometry.hasAttribute('uv')) {
    throw new Error(`Missing room shell surface: ${id}`);
  }
  return { geometry: mesh.geometry, material: mesh.material };
}

export function createShellDetails({ scene, floors, walls, theme, furnishing, createCanvas }: ShellOptions): ShellDetails {
  const floorSurfaces = HOUSE.rooms.map(({ id }) => ({ id, ...finishSurface(floors.get(id), id) }));
  const wallSurfaces = HOUSE.walls.map((wall) => ({ wall, ...finishSurface(walls.get(wall.id), wall.id) }));
  const atlas = createAtlas(createCanvas);
  for (const { id, geometry, material } of floorSurfaces) {
    material.map = atlas;
    mapToPatch(geometry, ROOM_FINISHES[id].floor);
  }
  const hall = HOUSE.rooms.find(({ id }) => id === 'hall')!.bounds;
  const wallFinishes = new Map<MeshStandardMaterial, RoomId | undefined>();
  const partitions = wallSurfaces.filter(({ wall }) => wall.between[1] !== 'outside');
  for (const { wall, geometry, material } of wallSurfaces) {
    material.map = atlas;
    mapToPatch(geometry, 'plaster');
    wallFinishes.set(material, wall.between[1] === 'outside' ? wall.between[0] : undefined);
  }

  const trims = furnishing.baseboards || furnishing.crownMolding
    ? HOUSE.rooms.map((room) => ({ ...makeTrim(room, scene, furnishing), id: room.id }))
    : [];
  const frames = furnishing.doorFrames ? addDoorFrames(walls) : undefined;
  const ceilings = furnishing.ceiling ? addCeilings(scene) : undefined;
  const floorGlows = furnishing.lightDecals ? addFloorGlows(scene) : undefined;
  const wallColors = new Map(HOUSE.rooms.map(({ id }) => [id, new Color()]));
  const floorColor = new Color();
  const wallColor = new Color();
  const trimLight = new Color('#d8cfc1');
  const ceilingLight = new Color('#c7c2b6');
  const tint = new Color();
  const visibleRooms = (prefix: string) => HOUSE.rooms.filter(({ id }) => {
    const mesh = scene.getObjectByName(`${prefix}-${id}`);
    return mesh instanceof Mesh && isVisibleInScene(mesh, scene);
  }).map(({ id }) => id);
  const shell: ShellDetails = {
    applyTheme(next) {
      const palette = next.shell;
      floorColor.set(palette?.floor ?? next.floor);
      wallColor.set(palette?.wall ?? next.wall);
      for (const { id, material } of floorSurfaces) {
        const finish = ROOM_FINISHES[id];
        const paint = wallColors.get(id)!;
        if (palette) {
          material.color.set(finish.darkFloor).lerp(floorColor, 0.22);
          paint.set(finish.darkWall).lerp(wallColor, 0.22);
        } else {
          material.color.copy(floorColor).multiply(tint.set(finish.floorTint));
          paint.set(finish.wallTint);
        }
      }
      for (const [material, id] of wallFinishes) {
        material.color.copy(wallColor);
        if (id) {
          const paint = wallColors.get(id)!;
          if (palette) material.color.copy(paint);
          else material.color.multiply(paint);
        } else if (palette) {
          // Tông hai mặt của tường chung đã mang đủ màu ở từng đỉnh.
          material.color.set(0xffffff);
        }
      }
      for (const { wall, geometry } of partitions) colorPartition(geometry, wall, hall, wallColors);
      for (const { material, id } of trims) {
        const paint = wallColors.get(id)!;
        if (palette) material.color.copy(paint).lerp(trimLight, 0.16);
        else material.color.copy(wallColor).lerp(floorColor, 0.5).multiply(paint);
      }
      const accent = tint.set(next.windowGlow);
      frames?.color.set(next.wall).lerp(accent, 0.32);
      if (ceilings) {
        for (const [id, material] of ceilings.materials) {
          material.color.copy(wallColors.get(id)!);
          if (!palette) material.color.multiply(wallColor);
          material.color.lerp(ceilingLight, 0.45);
          material.emissiveIntensity = palette ? 0.08 : 0.025;
        }
        ceilings.panels.color.set('#d7d0c6').lerp(accent, 0.12);
        ceilings.panels.emissive.set('#fff4df').lerp(accent, 0.1);
        ceilings.panels.emissiveIntensity = palette ? 0.64 : 0.32;
      }
      if (floorGlows) {
        floorGlows.material.color.set('#fff0d1').lerp(accent, 0.18);
        floorGlows.material.opacity = palette ? 0.22 : 0.075;
      }
    },
    setCutaway(hidden) {
      for (const trim of trims) trim.setCutaway(hidden);
    },
    setWalkVisible(visible) {
      if (ceilings) ceilings.group.visible = visible;
      if (floorGlows) floorGlows.group.visible = visible;
    },
    visibleCeilingRooms() {
      return visibleRooms('room-ceiling');
    },
    visibleWalkDetails() {
      return { ceilings: visibleRooms('room-ceiling'), panels: visibleRooms('room-ceiling-panels'), floorGlows: visibleRooms('room-floor-glow') };
    },
    visibleTrimWalls() {
      return [...new Set(trims.flatMap((trim) => trim.visibleWalls()))];
    },
  };
  shell.applyTheme(theme);
  return shell;
}
