import { DirectionalLight, InstancedMesh, Line, Mesh, PointLight, Points, Scene, SkinnedMesh, Sprite, Texture, type Object3D } from 'three';

export function isVisibleInScene(object: Object3D, scene: Scene): boolean {
  for (let node: Object3D | null = object; node; node = node.parent) {
    if (!node.visible) return false;
    if (node === scene) return true;
  }
  return false;
}

function collectResources(roots: Object3D[]) {
  const resources = new Set<{ dispose(): void }>();
  const images = new Set<ImageBitmap>();
  const addTexture = (texture: Texture) => {
    resources.add(texture);
    if (typeof ImageBitmap !== 'undefined' && texture.image instanceof ImageBitmap) images.add(texture.image);
  };
  for (const root of roots) {
    root.traverse((object) => {
      if (object instanceof DirectionalLight || object instanceof PointLight) resources.add(object.shadow);
      if (object instanceof InstancedMesh) resources.add(object);
      if (object instanceof SkinnedMesh && object.skeleton) resources.add(object.skeleton);
      if (!(object instanceof Mesh || object instanceof Line || object instanceof Points || object instanceof Sprite)) return;
      // Three.js dùng chung geometry cho mọi Sprite, chỉ dọn material và texture của từng sprite.
      if (!(object instanceof Sprite)) resources.add(object.geometry);
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (resources.has(material)) continue;
        resources.add(material);
        for (const value of Object.values(material)) if (value instanceof Texture) addTexture(value);
      }
    });
    if (root instanceof Scene) {
      if (root.background instanceof Texture) addTexture(root.background);
      if (root.environment) addTexture(root.environment);
    }
  }
  return { resources, images };
}

function releaseResources(roots: Object3D[], retained?: ReturnType<typeof collectResources>): void {
  const { resources, images } = collectResources(roots);
  for (const root of new Set(roots)) root.clear();
  for (const resource of resources) if (!retained?.resources.has(resource)) resource.dispose();
  for (const image of images) if (!retained?.images.has(image)) image.close();
}

export function disposeObject(...roots: Object3D[]): void {
  releaseResources(roots);
}

export function disposeOtherScenes(main: Object3D, scenes: Object3D[]): void {
  const others = scenes.filter((scene) => scene !== main);
  if (others.length) releaseResources(others, collectResources([main]));
}
