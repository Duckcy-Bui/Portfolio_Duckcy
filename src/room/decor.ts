import { BoxGeometry, Group, Mesh, MeshStandardMaterial, type BufferGeometry, type Scene } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { DecorPlacement } from './decor-layout';
import type { DecorModelId } from './furnishing';

export interface DecorParts {
  readonly floorOccluders: readonly Group[];
  readonly roots: ReadonlyMap<string, Group>;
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

export function createDecor({ scene, walls, placements, showWallDecor }: {
  scene: Scene;
  walls: ReadonlyMap<string, Mesh>;
  placements: readonly DecorPlacement[];
  showWallDecor: boolean;
}): DecorParts {
  const roots = new Map<string, Group>();
  const floorOccluders: Group[] = [];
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
    if (wall) {
      // Raycaster vẫn đi xuống con của tường đã bị ẩn.
      mesh.raycast = (raycaster, hits) => { if (wall.visible) Mesh.prototype.raycast.call(mesh, raycaster, hits); };
    }

    const root = new Group();
    root.name = 'room-decor-' + id;
    root.position.fromArray(position);
    root.rotation.y = yaw;
    root.add(mesh);
    scene.add(root);
    if (wall) wall.attach(root);
    else floorOccluders.push(root);
    roots.set(id, root);
  }
  return { floorOccluders, roots };
}
