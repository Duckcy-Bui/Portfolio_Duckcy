import { Raycaster, Vector2, Vector3, type Object3D, type OrthographicCamera, type PerspectiveCamera } from 'three';

export type PickingCamera = PerspectiveCamera | OrthographicCamera;

export function idFromObject(object: Object3D): string | null {
  for (let current: Object3D | null = object; current; current = current.parent) {
    if (typeof current.userData.roomId === 'string') return current.userData.roomId;
  }
  return null;
}

export function createRoomHitTest(camera: PickingCamera, roots: Object3D[]) {
  const ray = new Raycaster();
  const point = new Vector2();
  const viewPoint = new Vector3();
  return (rect: DOMRectReadOnly, x: number, y: number): string | null => {
    if (!rect.width || !rect.height || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    point.set(((x - rect.left) / rect.width) * 2 - 1, 1 - ((y - rect.top) / rect.height) * 2);
    if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1) return null;
    camera.updateWorldMatrix(true, false);
    ray.setFromCamera(point, camera);
    const hit = ray.intersectObjects(roots, true).find(({ point: hitPoint }) => {
      // Mặt cắt dùng độ sâu theo trục nhìn của camera, khác khoảng cách dọc tia.
      const depth = -viewPoint.copy(hitPoint).applyMatrix4(camera.matrixWorldInverse).z;
      return depth >= camera.near && depth <= camera.far;
    });
    return hit ? idFromObject(hit.object) : null;
  };
}

interface PickerOptions {
  canvas: HTMLCanvasElement;
  camera: PickingCamera;
  roots: Object3D[];
  onHover(id: string | null): void;
  onSelect(id: string): void;
  onMiss?(): void;
  raycast?(event: PointerEvent): Object3D | null;
}

export function createPicker({ canvas, camera, roots, onHover, onSelect, onMiss, raycast }: PickerOptions): { dispose(): void } {
  const firstHit = createRoomHitTest(camera, roots);
  const pick = (event: PointerEvent) => {
    if (!raycast) return firstHit(canvas.getBoundingClientRect(), event.clientX, event.clientY);
    const hit = raycast(event);
    return hit ? idFromObject(hit) : null;
  };
  const activePointers = new Set<number>();
  let down: PointerEvent | undefined;
  let hovered: string | null = null;
  const hover = (id: string | null) => {
    if (id === hovered) return;
    hovered = id;
    onHover(id);
  };
  const distance = (start: PointerEvent, end: PointerEvent) => Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY);

  const onDown = (event: PointerEvent) => {
    activePointers.add(event.pointerId);
    if (activePointers.size > 1) {
      down = undefined;
      return;
    }
    if (event.button === 0 && event.isPrimary !== false) down = event;
  };
  const onMove = (event: PointerEvent) => {
    if (down && down.pointerId === event.pointerId && distance(down, event) > 5) down = undefined;
    if (event.pointerType !== 'touch') hover(pick(event));
  };
  const onUp = (event: PointerEvent) => {
    const onlyPointer = activePointers.size === 1 && activePointers.has(event.pointerId);
    activePointers.delete(event.pointerId);
    if (!down || down.pointerId !== event.pointerId) return;
    const start = down;
    down = undefined;
    if (!onlyPointer || event.timeStamp - start.timeStamp > 250 || distance(start, event) > 5) return;
    const id = pick(event);
    if (id !== null) onSelect(id);
    else onMiss?.();
  };
  const onCancel = (event: PointerEvent) => {
    if (activePointers.delete(event.pointerId)) down = undefined;
    hover(null);
  };
  const onLeave = (event: PointerEvent) => {
    if (!canvas.hasPointerCapture?.(event.pointerId)) onCancel(event);
    else hover(null);
  };
  const onContextLost = () => {
    activePointers.clear();
    down = undefined;
    hover(null);
  };

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('lostpointercapture', onCancel);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('webglcontextlost', onContextLost);
  return {
    dispose() {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('lostpointercapture', onCancel);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('webglcontextlost', onContextLost);
    },
  };
}
