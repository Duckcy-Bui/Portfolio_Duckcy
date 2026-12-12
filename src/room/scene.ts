import {
  AmbientLight, BoxGeometry, type BufferGeometry, Color, DirectionalLight, Fog, Group, type Material,
  Mesh, MeshStandardMaterial, PCFShadowMap, PerspectiveCamera, Scene, Texture,
} from 'three';
import type { Quality } from './gate';
import { makePlaceholder, WINDOW_PANE_NAME } from './placeholders';
import { ROOM_OBJECTS } from './registry';
import type { ThemeScene } from './theme-scene';

export const ROOM_WALL_HEIGHT = 2.45;

interface SceneParts {
  scene: Scene;
  camera: PerspectiveCamera;
  rendererConfig: { shadows: boolean; shadowType: typeof PCFShadowMap };
  objects: Map<string, Group>;
  occluders: Mesh[];
  sky: Color;
  fog: Fog;
  ambient: AmbientLight;
  key: DirectionalLight;
  floor: MeshStandardMaterial;
  rug: MeshStandardMaterial;
  wall: MeshStandardMaterial;
  pane: MeshStandardMaterial;
}

export function createScene({ quality, theme }: { quality: Quality; theme: ThemeScene }): SceneParts {
  const scene = new Scene();
  try {
    const sky = new Color();
    const fog = new Fog(0, 9, 18);
    scene.background = sky;
    scene.fog = fog;

    const ambient = new AmbientLight();
    const key = new DirectionalLight();
    key.castShadow = quality.shadows;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -4.5, right: 4.5, top: 4.5, bottom: -4.5, near: 0.5, far: 16 });
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.normalBias = 0.025;
    scene.add(ambient, key, key.target);

    const floor = new MeshStandardMaterial({ roughness: 0.9 });
    const wall = new MeshStandardMaterial({ roughness: 0.88 });
    const rug = new MeshStandardMaterial({ roughness: 1 });
    const occluders: Mesh[] = [];
    const addBox = (width: number, height: number, depth: number, x: number, y: number, z: number, material: MeshStandardMaterial) => {
      const mesh = new Mesh(new BoxGeometry(width, height, depth), material);
      mesh.position.set(x, y, z);
      mesh.receiveShadow = true;
      scene.add(mesh);
      occluders.push(mesh);
    };
    // Mặt trên của sàn ở y = 0. Cạnh trước để mở cho góc nhìn toàn phòng.
    addBox(6, 0.16, 6, 0, -0.08, 0, floor);
    addBox(6.24, ROOM_WALL_HEIGHT, 0.12, 0, ROOM_WALL_HEIGHT / 2, -3.06, wall);
    for (const side of [-1, 1]) addBox(0.12, ROOM_WALL_HEIGHT, 6, side * 3.06, ROOM_WALL_HEIGHT / 2, 0, wall);
    addBox(2.75, 0.012, 2.05, 0, 0.006, 0, rug);

    const objects = new Map<string, Group>();
    for (const def of ROOM_OBJECTS) {
      const object = makePlaceholder(def);
      object.position.fromArray(def.position);
      object.rotation.y = def.rotationY;
      objects.set(def.id, object);
      scene.add(object);
    }
    const windowPane = objects.get('theme-lamp')?.getObjectByName(WINDOW_PANE_NAME);
    if (!(windowPane instanceof Mesh) || !(windowPane.material instanceof MeshStandardMaterial)) {
      throw new Error('Room window pane is missing.');
    }

    const parts = {
      scene, camera: new PerspectiveCamera(52, 1, 0.08, 30),
      rendererConfig: { shadows: quality.shadows, shadowType: PCFShadowMap },
      objects, occluders, sky, fog, ambient, key, floor, rug, wall, pane: windowPane.material,
    } satisfies SceneParts;
    applyThemeScene(parts, theme);
    return parts;
  } catch (error) {
    disposeScene(scene);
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
  parts.key.position.fromArray(theme.key.direction);
  parts.floor.color.set(theme.floor);
  parts.wall.color.set(theme.wall);
  parts.pane.emissive.set(theme.windowGlow);
  parts.pane.color.set(theme.windowGlow);
  parts.rug.color.set(theme.floor).lerp(parts.pane.emissive, 0.28);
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

export function disposeScene(scene: Scene): void {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  scene.traverse((object) => {
    if (object instanceof DirectionalLight) object.shadow.dispose();
    if (!(object instanceof Mesh)) return;
    geometries.add(object.geometry);
    if (Array.isArray(object.material)) object.material.forEach((material) => materials.add(material));
    else materials.add(object.material);
  });
  if (scene.background instanceof Texture) textures.add(scene.background);
  if (scene.environment) textures.add(scene.environment);
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof Texture) textures.add(value);
    material.dispose();
  }
  for (const geometry of geometries) geometry.dispose();
  for (const texture of textures) texture.dispose();
  scene.clear();
}
