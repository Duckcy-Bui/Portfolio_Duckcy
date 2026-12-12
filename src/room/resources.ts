import { DirectionalLight, Line, Mesh, Points, Scene, SkinnedMesh, Texture, type BufferGeometry, type Material, type Object3D, type Skeleton } from 'three';

export function disposeObject(...roots: Object3D[]): void {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  const skeletons = new Set<Skeleton>();
  for (const root of new Set(roots)) {
    root.traverse((object) => {
      if (object instanceof DirectionalLight) object.shadow.dispose();
      if (object instanceof SkinnedMesh) skeletons.add(object.skeleton);
      if (!(object instanceof Mesh || object instanceof Line || object instanceof Points)) return;
      geometries.add(object.geometry);
      if (Array.isArray(object.material)) object.material.forEach((material) => materials.add(material));
      else materials.add(object.material);
    });
    if (root instanceof Scene) {
      if (root.background instanceof Texture) textures.add(root.background);
      if (root.environment) textures.add(root.environment);
    }
    root.clear();
  }
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof Texture) textures.add(value);
    material.dispose();
  }
  for (const geometry of geometries) geometry.dispose();
  for (const skeleton of skeletons) skeleton.dispose();
  const images = new Set<ImageBitmap>();
  for (const texture of textures) {
    if (typeof ImageBitmap !== 'undefined' && texture.image instanceof ImageBitmap) images.add(texture.image);
    texture.dispose();
  }
  for (const image of images) image.close();
}
