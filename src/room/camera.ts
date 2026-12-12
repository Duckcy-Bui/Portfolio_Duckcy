import { Box3, MathUtils, Matrix4, Quaternion, Ray, type PerspectiveCamera, Vector3 } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { HOUSE, type RoomId } from './house';
import { getObject } from './registry';
import type { RoomObjectDef } from './types';

export interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
}

const flightDuration = 600;
const minHeight = HOUSE.height + 0.6;
const targetMargin = 1;
const { minX, maxX, minZ, maxZ } = HOUSE.bounds;
const houseDiagonal = Math.hypot(maxX - minX, maxZ - minZ);
const overviewAngle = Math.atan(1 / 3);
const overviewRise = Math.cos(overviewAngle);
const overviewRun = Math.sin(overviewAngle);
const narrowAspect = 0.5;
// Dùng cùng trường nhìn thẳng đứng 52° của camera trong scene.ts.
const halfVerticalFov = MathUtils.degToRad(26);
const wallBoxes = HOUSE.walls.map(({ id, rect, height }) => ({
  id,
  box: new Box3(new Vector3(rect.minX, 0, rect.minZ), new Vector3(rect.maxX, height, rect.maxZ)),
}));
export const MIN_CAMERA_DISTANCE = minHeight - HOUSE.height / 2;

export function overviewPose(focus: RoomId | null): CameraPose {
  const { minX, maxX, minZ, maxZ } = HOUSE.rooms.find(({ id }) => id === focus)?.bounds ?? HOUSE.bounds;
  const target: CameraPose['target'] = [(minX + maxX) / 2, HOUSE.height / 2, (minZ + maxZ) / 2];
  const halfDepth = (maxZ - minZ) / 2;
  const halfHeight = HOUSE.height / 2;
  // Bù chiều sâu của góc gần nhất và chừa lề ở khung nhìn dọc.
  const depth = halfDepth * overviewRun + halfHeight * overviewRise;
  const verticalExtent = halfDepth * overviewRise + halfHeight * overviewRun;
  const horizontalExtent = (maxX - minX) / 2 / narrowAspect;
  const distance = depth + 1.08 * Math.max(verticalExtent, horizontalExtent) / Math.tan(halfVerticalFov);
  return {
    position: [target[0], target[1] + distance * overviewRise, target[2] + distance * overviewRun],
    target,
  };
}

export function clampOverviewCamera(position: Vector3, target: Vector3): void {
  const x = MathUtils.clamp(target.x, minX - targetMargin, maxX + targetMargin);
  const y = MathUtils.clamp(target.y, 0, HOUSE.height);
  const z = MathUtils.clamp(target.z, minZ - targetMargin, maxZ + targetMargin);
  position.x += x - target.x;
  position.y = Math.max(minHeight, position.y + y - target.y);
  position.z += z - target.z;
  target.set(x, y, z);
}

export function wallsToHide(camera: Vector3, focus: Vector3): Set<string> {
  const hidden = new Set<string>();
  const direction = new Vector3().subVectors(focus, camera);
  const length = direction.length();
  if (length === 0) return hidden;
  const ray = new Ray(camera, direction.divideScalar(length));
  const hit = new Vector3();
  for (const { id, box } of wallBoxes) {
    if (box.containsPoint(camera) || (ray.intersectBox(box, hit) && camera.distanceToSquared(hit) <= length * length)) hidden.add(id);
  }
  return hidden;
}

export function ease(t: number): number {
  const progress = MathUtils.clamp(t, 0, 1);
  return progress * progress * (3 - 2 * progress);
}

export function flightTarget(def: RoomObjectDef, approachAzimuth = def.rotationY): CameraPose {
  const [x, y, z] = def.position;
  const [width, height, depth] = def.size;
  const radius = Math.max(width, depth);
  return {
    position: [
      x + Math.sin(approachAzimuth) * radius,
      Math.max(minHeight + HOUSE.wallThickness, y + height + MIN_CAMERA_DISTANCE),
      z + Math.cos(approachAzimuth) * radius,
    ],
    target: [x, y + height / 2, z],
  };
}

export interface CameraRig {
  flyTo(id: string | null): Promise<void>;
  flyToRoom(room: RoomId | null): Promise<void>;
  setEnabled(enabled: boolean): void;
  isFlying(): boolean;
  setReduced(v: boolean): void;
  dispose(): void;
  controls: OrbitControls;
}

export function createCameraRig(camera: PerspectiveCamera, domElement: HTMLElement, reduced: boolean): CameraRig {
  const win = domElement.ownerDocument.defaultView;
  const controls = new OrbitControls(camera, domElement);
  controls.enableDamping = !reduced;
  controls.zoomToCursor = true;
  controls.minDistance = MIN_CAMERA_DISTANCE;
  controls.maxDistance = 2.6 * houseDiagonal;
  controls.minPolarAngle = Math.atan2(HOUSE.wallThickness, houseDiagonal);
  controls.maxPolarAngle = Math.atan2(houseDiagonal, minHeight - HOUSE.height);
  controls.listenToKeyEvents(domElement);

  let enabled = true;
  let disposed = false;
  let stopFlight: ((complete: boolean) => void) | undefined;
  const updateOrbit = controls.update.bind(controls);
  const constrainOrbit = () => {
    if (!controls.enabled) return;
    const { x, y, z } = camera.position;
    const { x: tx, y: ty, z: tz } = controls.target;
    clampOverviewCamera(camera.position, controls.target);
    if (camera.position.x !== x || camera.position.y !== y || camera.position.z !== z
      || controls.target.x !== tx || controls.target.y !== ty || controls.target.z !== tz) {
      camera.lookAt(controls.target);
      camera.updateMatrixWorld(true);
    }
  };
  controls.addEventListener('change', constrainOrbit);
  controls.update = (delta) => {
    // Khi đang bay hoặc Đi bộ sở hữu camera, OrbitControls không được sửa tư thế.
    if (!controls.enabled) return false;
    const changed = updateOrbit(delta);
    if (!changed) constrainOrbit();
    return changed;
  };

  const notifyPose = () => {
    camera.updateMatrixWorld(true);
    controls.dispatchEvent({ type: 'change' });
  };
  const snap = (pose: CameraPose) => {
    camera.position.fromArray(pose.position);
    controls.target.fromArray(pose.target);
    camera.lookAt(controls.target);
    notifyPose();
  };
  const restoreControls = () => {
    controls.enabled = enabled && !disposed;
    controls.enableDamping = !reduced;
  };
  const clearMomentum = () => {
    const position = camera.position.clone();
    const orientation = camera.quaternion.clone();
    const target = controls.target.clone();
    const zoom = camera.zoom;
    controls.enabled = false;
    controls.enableDamping = false;
    // Xả quán tính rồi trả lại đúng tư thế đang hiển thị, trước khi vẽ khung kế.
    try {
      updateOrbit();
    } finally {
      camera.position.copy(position);
      camera.quaternion.copy(orientation);
      controls.target.copy(target);
      if (camera.zoom !== zoom) {
        camera.zoom = zoom;
        camera.updateProjectionMatrix();
      }
      camera.updateMatrixWorld(true);
    }
  };

  snap(overviewPose(null));
  controls.saveState();

  const fly = async (pose: CameraPose) => {
    if (!enabled || disposed) return;
    stopFlight?.(false);
    constrainOrbit();
    clearMomentum();
    if (reduced || !win) {
      restoreControls();
      snap(pose);
      return;
    }

    const fromPosition = camera.position.clone();
    const fromTarget = controls.target.clone();
    const fromRotation = camera.quaternion.clone();
    const toPosition = new Vector3(...pose.position);
    const toTarget = new Vector3(...pose.target);
    const toRotation = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(toPosition, toTarget, camera.up));

    await new Promise<void>((resolve) => {
      let frame = 0;
      const start = win.performance.now();
      stopFlight = (complete) => {
        win.cancelAnimationFrame(frame);
        stopFlight = undefined;
        restoreControls();
        if (complete) snap(pose);
        resolve();
      };
      const update = (now: number) => {
        const progress = (now - start) / flightDuration;
        if (progress >= 1) {
          stopFlight?.(true);
          return;
        }
        const eased = ease(progress);
        camera.position.lerpVectors(fromPosition, toPosition, eased);
        controls.target.lerpVectors(fromTarget, toTarget, eased);
        // Slerp giữ cung xoay ngắn qua đường nối -π/π.
        camera.quaternion.slerpQuaternions(fromRotation, toRotation, eased);
        notifyPose();
        frame = win.requestAnimationFrame(update);
      };
      notifyPose();
      frame = win.requestAnimationFrame(update);
    });
  };

  const flyToRoom = (room: RoomId | null) => fly(overviewPose(room));
  return {
    controls,
    isFlying: () => stopFlight !== undefined,
    flyToRoom,
    async flyTo(id) {
      if (id === null) return flyToRoom(null);
      const object = getObject(id);
      if (object) {
        const [x, , z] = object.position;
        await fly(flightTarget(object, Math.atan2(camera.position.x - x, camera.position.z - z)));
      }
    },
    setEnabled(value) {
      if (disposed || value === enabled) return;
      enabled = value;
      if (!value) {
        if (stopFlight) stopFlight(false);
        else clearMomentum();
      }
      restoreControls();
      if (value) {
        constrainOrbit();
        notifyPose();
      }
    },
    setReduced(value) {
      if (disposed || value === reduced) return;
      reduced = value;
      if (value && stopFlight) stopFlight(true);
      else if (enabled) {
        if (value) clearMomentum();
        restoreControls();
        notifyPose();
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stopFlight?.(false);
      controls.enabled = false;
      controls.removeEventListener('change', constrainOrbit);
      controls.dispose();
    },
  };
}
