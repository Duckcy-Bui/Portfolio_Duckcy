import {
  AmbientLight, Box3, BoxGeometry, Color, DirectionalLight, Fog, Group, type Material,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, PCFShadowMap, PerspectiveCamera, Scene, Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { OVERVIEW_CAMERA_FAR, OVERVIEW_FOG_NEAR } from './camera';
import { FURNISHING, type FurnishingOptions } from './furnishing';
import type { Quality } from './gate';
import { doorPieces, HOUSE, HOUSE_DOOR_HEIGHT, type HouseDoor, type HouseWall, type Rect, type RoomId } from './house';
import { makePlaceholder } from './placeholders';
import { ROOM_OBJECTS } from './registry';
import { disposeObject } from './resources';
import { createShellDetails, type ShellDetails } from './shell-details';
import type { ThemeScene } from './theme-scene';
import type { RoomObjectDef } from './types';

export { disposeObject as disposeScene } from './resources';

export const ROOM_WALL_HEIGHT = HOUSE.height;
export const WINDOW_PANE_NAME = 'room-window-pane';

const { minX: houseMinX, maxX: houseMaxX, minZ: houseMinZ, maxZ: houseMaxZ } = HOUSE.bounds;
const houseDiagonal = Math.hypot(houseMaxX - houseMinX, houseMaxZ - houseMinZ);
const shadowCenter = new Vector3((houseMinX + houseMaxX) / 2, 0, (houseMinZ + houseMaxZ) / 2);
const shadowRadius = Math.hypot(houseDiagonal / 2, ROOM_WALL_HEIGHT);
const lightDistance = 2 * shadowRadius;

export interface SceneParts {
  scene: Scene;
  camera: PerspectiveCamera;
  rendererConfig: { shadows: boolean; shadowType: typeof PCFShadowMap };
  objects: Map<string, Group>;
  rooms: Map<RoomId, Mesh>;
  walls: Array<{ id: string; mesh: Mesh; rect: Rect }>;
  occluders: Mesh[];
  sky: Color;
  fog: Fog;
  ambient: AmbientLight;
  key: DirectionalLight;
  rug: MeshStandardMaterial;
  pane: Mesh<BoxGeometry, MeshBasicMaterial>;
  shell: ShellDetails;
}

function box({ minX, maxX, minZ, maxZ }: Rect, bottom: number, top: number): BoxGeometry {
  return new BoxGeometry(maxX - minX, top - bottom, maxZ - minZ)
    .translate((minX + maxX) / 2, (bottom + top) / 2, (minZ + maxZ) / 2);
}

function wallGeometry(wall: HouseWall, door?: HouseDoor) {
  const { height } = wall;
  if (!door) return box(wall.rect, 0, height);

  const [left, opening, right] = doorPieces(wall, door);
  // Giữ một mesh cho mỗi ID tường, với hai trụ và lanh tô bao quanh cửa.
  const pieces = [box(left, 0, height), box(opening, HOUSE_DOOR_HEIGHT, height), box(right, 0, height)];
  try {
    const geometry = mergeGeometries(pieces);
    if (!geometry) throw new Error('Cannot merge the room doorway geometry.');
    return geometry;
  } finally {
    for (const piece of pieces) piece.dispose();
  }
}

const raycastVisibleWall: Mesh['raycast'] = function (this: Mesh, raycaster, intersects) {
  // Raycaster vẫn thử mesh ẩn; tường đã cắt không được chắn tia chọn.
  if (this.visible) Mesh.prototype.raycast.call(this, raycaster, intersects);
};

export function setWallCutaway(parts: SceneParts, hidden: ReadonlySet<string>): void {
  for (const { id, mesh } of parts.walls) mesh.visible = !hidden.has(id);
  parts.shell.setCutaway(hidden);
}

export function createScene({ quality, theme, furnishing = FURNISHING, createCanvas }: {
  quality: Quality;
  theme: ThemeScene;
  furnishing?: FurnishingOptions;
  createCanvas?: () => HTMLCanvasElement;
}): SceneParts {
  const scene = new Scene();
  try {
    const sky = new Color();
    const fog = new Fog(0, OVERVIEW_FOG_NEAR, OVERVIEW_CAMERA_FAR);
    scene.background = sky;
    scene.fog = fog;

    const ambient = new AmbientLight();
    const key = new DirectionalLight();
    key.target.position.copy(shadowCenter);
    key.castShadow = quality.shadows;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, {
      left: -shadowRadius, right: shadowRadius, top: shadowRadius, bottom: -shadowRadius,
      near: lightDistance - shadowRadius, far: lightDistance + shadowRadius,
    });
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.normalBias = 0.025;
    scene.add(ambient, key, key.target);

    const rooms = new Map<RoomId, Mesh>();
    for (const { id, bounds } of HOUSE.rooms) {
      // Mặt trên của sàn nằm ở y = 0.
      const mesh = new Mesh(box(bounds, -0.16, 0), new MeshStandardMaterial({ roughness: 0.9 }));
      mesh.userData.roomId = id;
      mesh.name = 'room-floor-' + id;
      mesh.receiveShadow = true;
      scene.add(mesh);
      rooms.set(id, mesh);
    }
    const doorsByWall = new Map(HOUSE.doors.map((door) => [door.wallId, door]));
    const wallMaterials = new Map<RoomId | 'shared', MeshStandardMaterial>();
    const walls = HOUSE.walls.map((def) => {
      const geometry = wallGeometry(def, doorsByWall.get(def.id));
      const shared = def.between[1] !== 'outside';
      const materialKey = shared ? 'shared' : def.between[0];
      let material = wallMaterials.get(materialKey);
      if (!material) {
        material = new MeshStandardMaterial({ roughness: 0.88, vertexColors: shared });
        wallMaterials.set(materialKey, material);
      }
      const mesh = new Mesh(geometry, material);
      mesh.name = def.id;
      mesh.receiveShadow = true;
      mesh.raycast = raycastVisibleWall;
      scene.add(mesh);
      return { id: def.id, mesh, rect: { ...def.rect } };
    });
    const occluders = [...rooms.values(), ...walls.map(({ mesh }) => mesh)];

    const duckRoom = HOUSE.rooms.find(({ id }) => id === 'duckcy');
    if (!duckRoom) throw new Error('Missing Duckcy room for the rug and window.');
    const northWall = walls.find(({ id }) => id === 'duckcy-north');
    if (!northWall) throw new Error('Missing Duckcy north wall for the window.');
    const duckBounds = duckRoom.bounds;
    const rug = new MeshStandardMaterial({ roughness: 1 });
    const carpet = new Mesh(new BoxGeometry(2.75, 0.012, 2.05), rug);
    carpet.name = 'room-rug';
    carpet.position.set((duckBounds.minX + duckBounds.maxX) / 2, 0.006, (duckBounds.minZ + duckBounds.maxZ) / 2);
    carpet.receiveShadow = true;
    scene.add(carpet);

    const objects = new Map<string, Group>();
    for (const def of ROOM_OBJECTS) {
      const object = makePlaceholder(def);
      object.position.fromArray(def.position);
      object.rotation.y = def.rotationY;
      objects.set(def.id, object);
      scene.add(object);
    }
    const pane = new Mesh(new BoxGeometry(1.18, 0.55, 0.02), new MeshBasicMaterial());
    pane.name = WINDOW_PANE_NAME;
    pane.position.set(carpet.position.x, 1.86, duckBounds.minZ + HOUSE.wallThickness / 2 + 0.02);
    // Ô kính là trang trí và ẩn cùng tường Bắc khi cắt tường.
    pane.raycast = () => {};
    northWall.mesh.add(pane);

    const shell = createShellDetails({
      scene, floors: rooms, walls: new Map(walls.map(({ id, mesh }) => [id, mesh])), theme, furnishing, createCanvas,
    });
    const parts = {
      scene, camera: new PerspectiveCamera(52, 1, 0.08, OVERVIEW_CAMERA_FAR),
      rendererConfig: { shadows: quality.shadows, shadowType: PCFShadowMap },
      objects, rooms, walls, occluders, sky, fog, ambient, key, rug, pane, shell,
    } satisfies SceneParts;
    applyThemeScene(parts, theme);
    return parts;
  } catch (error) {
    disposeObject(scene);
    throw error;
  }
}

export function applyThemeScene(parts: SceneParts, theme: ThemeScene): void {
  parts.sky.set(theme.sky);
  parts.fog.color.set(theme.fog);
  parts.ambient.color.set(theme.ambient.color);
  parts.ambient.intensity = theme.ambient.intensity;
  parts.key.color.set(theme.key.color);
  parts.key.intensity = theme.key.intensity;
  parts.key.position.fromArray(theme.key.direction).setLength(lightDistance).add(parts.key.target.position);
  parts.shell.applyTheme(theme);
  parts.pane.material.color.set(theme.windowGlow);
  parts.rug.color.set(theme.floor).lerp(new Color(theme.windowGlow), 0.28);
}

export function replaceRoomModel(parts: SceneParts, def: RoomObjectDef, model: Group): void {
  const object = parts.objects.get(def.id);
  if (!object) throw new Error('Room object is missing.');
  const bounds = new Box3().setFromObject(model, true);
  const size = bounds.getSize(new Vector3()).toArray();
  const scale = Math.min(...size.map((length, index) => def.size[index] / length));
  const meshes: Mesh[] = [];
  model.traverse((node) => { if (node instanceof Mesh) meshes.push(node); });
  if (!meshes.length || !Number.isFinite(scale) || scale <= 0) throw new Error('Room model has no usable bounds.');

  const materials = new Map<Material, Material>();
  const clone = (material: Material) => {
    let copy = materials.get(material);
    if (!copy) {
      copy = material.clone();
      materials.set(material, copy);
    }
    return copy;
  };
  const modelMaterials = meshes.map((mesh) => {
    const { material } = mesh;
    return Array.isArray(material) ? material.map(clone) : clone(material);
  });
  meshes.forEach((mesh, index) => {
    mesh.material = modelMaterials[index];
    mesh.userData.roomId = def.id;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  });
  // Bản sao dùng chung texture với material gốc của GLB.
  for (const material of materials.keys()) material.dispose();

  const normalized = new Group();
  const centre = bounds.getCenter(new Vector3());
  normalized.scale.setScalar(scale);
  normalized.position.set(-centre.x * scale, -bounds.min.y * scale, -centre.z * scale);
  normalized.add(model);

  // Giữ Group theo ID để picker, hook và highlight dùng cùng roots sau khi thay mesh.
  disposeObject(object);
  object.add(normalized);
  object.updateWorldMatrix(true, true);
}

export function highlightRoomObject(object: Group): () => void {
  const originals = new Map<Mesh, Mesh['material']>();
  const highlights = new Map<MeshStandardMaterial, MeshStandardMaterial>();
  const highlight = (material: Material) => {
    if (!(material instanceof MeshStandardMaterial)) return material;
    let copy = highlights.get(material);
    if (!copy) {
      copy = material.clone();
      copy.emissive.lerp(material.color, 0.45);
      copy.emissiveIntensity = Math.max(copy.emissiveIntensity, 0.75);
      highlights.set(material, copy);
    }
    return copy;
  };

  object.traverse((mesh) => {
    if (!(mesh instanceof Mesh)) return;
    originals.set(mesh, mesh.material);
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(highlight) : highlight(mesh.material);
  });
  return () => {
    originals.forEach((material, mesh) => { mesh.material = material; });
    highlights.forEach((material) => material.dispose());
  };
}
