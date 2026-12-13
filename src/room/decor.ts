import { Box3, BoxGeometry, Group, Matrix4, Mesh, MeshStandardMaterial, Raycaster, SkinnedMesh, Vector3, type BufferGeometry, type Intersection, type Scene } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { DecorPlacement } from './decor-layout';
import type { DecorModelId } from './furnishing';
import { disposeOtherScenes } from './resources';

type DecorState = 'glb' | 'placeholder';

export interface DecorParts {
  readonly floorOccluders: readonly Group[];
  readonly roots: ReadonlyMap<string, Group>;
  replaceModel(id: DecorModelId, model: Group): void;
  modelState(): Readonly<Record<string, DecorState>>;
}

const colors: Record<DecorModelId, string> = {
  'hall-bench': '#796a58',
  planter: '#647063',
  'window-frame': '#b4a38a',
  'wall-shelf': '#93816e',
  'desk-console': '#68737b',
  'display-plinth': '#a39a8b',
  'wall-display': '#7d827d',
};

function mergePieces(pieces: BoxGeometry[]): BufferGeometry {
  try {
    const geometry = mergeGeometries(pieces);
    if (!geometry) throw new Error('Cannot merge room decor geometry.');
    return geometry;
  } finally {
    for (const piece of pieces) piece.dispose();
  }
}

function placeholderGeometry({ model, size: [w, h, d], wallId }: DecorPlacement): BufferGeometry {
  if (model === 'window-frame') {
    const rail = Math.min(0.08, w / 4, h / 4);
    return mergePieces([
      new BoxGeometry(rail, h, d).translate((-w + rail) / 2, 0, 0),
      new BoxGeometry(rail, h, d).translate((w - rail) / 2, 0, 0),
      new BoxGeometry(w - 2 * rail, rail, d).translate(0, (-h + rail) / 2, 0),
      new BoxGeometry(w - 2 * rail, rail, d).translate(0, (h - rail) / 2, 0),
    ]);
  }
  if (model === 'hall-bench' || model === 'desk-console') {
    const top = h * (model === 'hall-bench' ? 0.28 : 0.16);
    const base = h - top;
    return mergePieces([
      new BoxGeometry(w, top, d).translate(0, h - top / 2, 0),
      new BoxGeometry(w * 0.18, base, d * 0.86).translate(-w * 0.39, base / 2, 0),
      new BoxGeometry(w * 0.18, base, d * 0.86).translate(w * 0.39, base / 2, 0),
    ]);
  }
  if (model === 'planter') {
    return mergePieces([
      new BoxGeometry(w * 0.78, h * 0.46, d * 0.78).translate(0, h * 0.23, 0),
      new BoxGeometry(w, h * 0.54, d).translate(0, h * 0.73, 0),
    ]);
  }
  return new BoxGeometry(w, h, d).translate(0, wallId === null ? h / 2 : 0, 0);
}

function guardWallMesh(mesh: Mesh, wall: Mesh) {
  const raycast = mesh.raycast;
  mesh.raycast = (ray, hits) => { if (wall.visible) raycast.call(mesh, ray, hits); };
}

function requireWindowOpening(model: Group, bounds: Box3, root: Group, fit: Group, pane: Mesh) {
  pane.geometry.computeBoundingBox();
  const glass = pane.geometry.boundingBox!;
  pane.updateWorldMatrix(true, false);
  root.updateWorldMatrix(true, false);
  fit.updateMatrix();
  // Đưa mặt kính về hệ tọa độ của donor khi nó vẫn đứng riêng.
  const paneToModel = new Matrix4().multiplyMatrices(root.matrixWorld, fit.matrix).invert().multiply(pane.matrixWorld);
  const normal = new Vector3(0, 0, 1).transformDirection(paneToModel);
  const front = glass.getCenter(new Vector3());
  front.z = glass.max.z;
  front.applyMatrix4(paneToModel);
  const half = bounds.getSize(new Vector3()).multiplyScalar(0.5);
  const reach = Math.max(1, 1 + bounds.getCenter(new Vector3()).sub(front).dot(normal)
    + half.x * Math.abs(normal.x) + half.y * Math.abs(normal.y) + half.z * Math.abs(normal.z));
  const ray = new Raycaster(front, normal.clone().negate(), 0, reach);
  // Lưới dày dùng trong kiểm thử tài sản. Khi đổi GLB chỉ lấy 121 mẫu vùng giữa kính.
  const samples = 11;
  const hits: Intersection[] = [];
  let blocked = 0;
  for (let row = 0; row < samples; row++) {
    const v = 0.17 + (row + 0.5) / samples * 0.66;
    for (let column = 0; column < samples; column++) {
      // Chừa lề để vành khung có thể phủ mép kính.
      const u = 0.21 + (column + 0.5) / samples * 0.58;
      ray.ray.origin.set(glass.min.x + u * (glass.max.x - glass.min.x), glass.min.y + v * (glass.max.y - glass.min.y), glass.max.z)
        .applyMatrix4(paneToModel).addScaledVector(normal, reach);
      ray.intersectObject(model, true, hits);
      if (hits.length && hits[0].distance < reach) blocked++;
      hits.length = 0;
    }
  }
  if (blocked / (samples * samples) >= 0.05) throw new Error('Window-frame model blocks the opening.');
}

export function createDecor({ scene, walls, placements, showWallDecor, pane }: {
  scene: Scene;
  walls: ReadonlyMap<string, Mesh>;
  placements: readonly DecorPlacement[];
  showWallDecor: boolean;
  pane?: Mesh;
}): DecorParts {
  const roots = new Map<string, Group>();
  const floorOccluders: Group[] = [];
  const mounts = new Map<DecorModelId, Array<{ placement: DecorPlacement; root: Group; wall?: Mesh }>>();
  const states = new Map<string, DecorState>();
  const geometries = new Map<string, BufferGeometry>();
  const materials = new Map<DecorModelId, MeshStandardMaterial>();
  for (const placement of placements) {
    const { id, model, wallId, position, yaw, size } = placement;
    if (wallId !== null && !showWallDecor) continue;
    const wall = wallId === null ? undefined : walls.get(wallId);
    if (wallId !== null && !wall) throw new Error('Missing wall for room decor: ' + id);

    const shape = [model, ...size].join(':');
    let geometry = geometries.get(shape);
    if (!geometry) {
      geometry = placeholderGeometry(placement);
      geometries.set(shape, geometry);
    }
    let material = materials.get(model);
    if (!material) {
      material = new MeshStandardMaterial({ color: colors[model], roughness: 0.82 });
      materials.set(model, material);
    }
    const mesh = new Mesh(geometry, material);
    mesh.receiveShadow = true;
    if (wall) guardWallMesh(mesh, wall);

    const root = new Group();
    root.name = 'room-decor-' + id;
    root.position.fromArray(position);
    root.rotation.y = yaw;
    if (wall) root.raycast = () => wall.visible ? undefined : false;
    root.add(mesh);
    scene.add(root);
    if (wall) wall.attach(root);
    else floorOccluders.push(root);
    roots.set(id, root);
    states.set(id, 'placeholder');
    let copies = mounts.get(model);
    if (!copies) mounts.set(model, copies = []);
    copies.push({ placement, root, wall });
  }

  function replaceModel(id: DecorModelId, model: Group): void {
    const targets = mounts.get(id);
    if (!targets?.length || model.parent) throw new Error('Decor model has no available mount.');
    let hasMesh = false;
    model.traverse((node) => {
      if (node instanceof SkinnedMesh) throw new Error('Decor model must be static.');
      if (node instanceof Mesh) hasMesh = true;
    });
    const bounds = new Box3().setFromObject(model, true);
    const dimensions = bounds.getSize(new Vector3()).toArray();
    if (!hasMesh || bounds.isEmpty() || !dimensions.every(Number.isFinite)) throw new Error('Decor model has no usable bounds.');
    const centre = bounds.getCenter(new Vector3());
    const normalized = targets.map(({ placement, root }) => {
      const scale = Math.min(...dimensions.map((edge, axis) => placement.size[axis] / edge));
      if (!Number.isFinite(scale) || scale <= 0) throw new Error('Decor model has no usable bounds.');
      if (placement.wallId === null && dimensions[1] * scale < 0.01) throw new Error('Floor decor model has no usable height.');
      const group = new Group();
      group.scale.setScalar(scale);
      group.position.set(-centre.x * scale, -(placement.wallId === null ? bounds.min.y : centre.y) * scale, -centre.z * scale);
      if (id === 'window-frame') {
        if (!pane) throw new Error('Window-frame model has no pane to validate.');
        requireWindowOpening(model, bounds, root, group, pane);
      }
      return group;
    });

    const copies = [model];
    try {
      for (let index = 1; index < targets.length; index++) copies.push(model.clone(true));
    } catch (error) {
      disposeOtherScenes(model, copies.slice(1));
      throw error;
    }

    const retired = new Group();
    targets.forEach(({ placement, root, wall }, index) => {
      const copy = copies[index];
      copy.traverse((node) => {
        delete node.userData.roomId;
        if (!(node instanceof Mesh)) return;
        node.receiveShadow = true;
        // Raycaster vẫn đi xuống con của tường đã bị ẩn.
        if (wall) guardWallMesh(node, wall);
      });
      normalized[index].add(copy);
      retired.add(...root.children);
      root.add(normalized[index]);
      root.updateWorldMatrix(true, true);
      states.set(placement.id, 'glb');
    });
    // Tài nguyên của placeholder hoặc GLB có thể còn dùng ở một placement khác.
    disposeOtherScenes(scene, [retired]);
  }

  return { floorOccluders, roots, replaceModel, modelState: () => Object.fromEntries(states) };
}
