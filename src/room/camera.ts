import { MathUtils, type PerspectiveCamera, Vector3 } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { getObject, ROOM_OBJECTS } from './registry';
import { ROOM_WALL_HEIGHT } from './scene';
import type { RoomObjectDef } from './types';

interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
}

const overview: CameraPose = { position: [0, 6.8, 2.8], target: [0, 0.25, 0] };
const flightDuration = 600;
const halfOrbit = Math.PI / 2;
const cameraRoomLimit = 2.8;
const clearance = 0.15;
const alternateAzimuths = Array.from({ length: 25 }, (_, index) => (index - 12) * Math.PI / 24);
const elevations = [Math.atan(0.35), Math.PI / 6, Math.PI / 4, Math.PI / 3, 5 * Math.PI / 12, 4 * Math.PI / 9];
export const MIN_CAMERA_DISTANCE = 0.85;

export function ease(t: number): number {
  const progress = MathUtils.clamp(t, 0, 1);
  return progress * progress * (3 - 2 * progress);
}

function getFootprint(def: RoomObjectDef) {
  const [x, y, z] = def.position;
  const [width, height, depth] = def.size;
  const cos = Math.abs(Math.cos(def.rotationY));
  const sin = Math.abs(Math.sin(def.rotationY));
  const halfWidth = (width * cos + depth * sin) / 2;
  const halfDepth = (depth * cos + width * sin) / 2;
  return { id: def.id, minX: x - halfWidth, maxX: x + halfWidth, minZ: z - halfDepth, maxZ: z + halfDepth, top: y + height };
}

type Footprint = ReturnType<typeof getFootprint>;
const roomFootprints = ROOM_OBJECTS.map(getFootprint);

function insideClearance([x, y, z]: CameraPose['position'], box: Footprint): boolean {
  return y <= box.top + clearance
    && x >= box.minX - clearance && x <= box.maxX + clearance
    && z >= box.minZ - clearance && z <= box.maxZ + clearance;
}

function blocksLookAt(from: CameraPose['position'], target: CameraPose['target'], box: Footprint): boolean {
  if (box.top < target[1]) return false;

  // Chỉ kiểm phần đoạn nhìn thấp hơn mặt trên, kể cả khi máy ảnh cao hơn vật cản.
  let enter = Math.max(0, (from[1] - box.top) / (from[1] - target[1]));
  let exit = 1;
  for (const [axis, min, max] of [[0, box.minX, box.maxX], [2, box.minZ, box.maxZ]] as const) {
    const delta = target[axis] - from[axis];
    if (Math.abs(delta) < 1e-10) {
      if (from[axis] < min || from[axis] > max) return false;
    } else {
      const first = (min - from[axis]) / delta;
      const last = (max - from[axis]) / delta;
      enter = Math.max(enter, Math.min(first, last));
      exit = Math.min(exit, Math.max(first, last));
      if (enter > exit) return false;
    }
  }
  return enter <= exit;
}

function signedAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export function flightTarget(def: RoomObjectDef, approachAzimuth = def.rotationY): CameraPose {
  const [x, y, z] = def.position;
  const [width, height, depth] = def.size;
  const target: CameraPose['target'] = [x, y + height / 2, z];
  const distance = Math.max(MIN_CAMERA_DISTANCE, 1.6 * Math.max(width, depth));
  const preferred = signedAngle(approachAzimuth);
  const facing = signedAngle(def.rotationY);
  const alternatives = [...alternateAzimuths].sort((a, b) => Math.abs(signedAngle(a - preferred)) - Math.abs(signedAngle(b - preferred)));
  const azimuths = new Set([preferred, facing, ...alternatives].map((angle) => Math.max(-halfOrbit, Math.min(halfOrbit, angle))));
  const ownFootprint = getFootprint(def);
  const others = roomFootprints.filter(({ id }) => id !== def.id);

  // Giữ bán kính bay và thử góc cao hơn nếu các điểm thấp bị che hoặc sát tường.
  for (const elevation of elevations) {
    const radius = Math.cos(elevation) * distance;
    const cameraY = target[1] + Math.sin(elevation) * distance;
    for (const azimuth of azimuths) {
      const position: CameraPose['position'] = [x + Math.sin(azimuth) * radius, cameraY, z + Math.cos(azimuth) * radius];
      if (Math.abs(position[0]) > cameraRoomLimit || Math.abs(position[2]) > cameraRoomLimit) continue;
      if (insideClearance(position, ownFootprint)) continue;
      if (others.some((box) => insideClearance(position, box) || blocksLookAt(position, target, box))) continue;
      return { position, target };
    }
  }
  throw new Error(`No clear camera position for room object ${def.id}.`);
}

export interface CameraRig {
  flyTo(id: string | null): Promise<void>;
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
  controls.maxDistance = 8;
  controls.minPolarAngle = 0.12;
  controls.maxPolarAngle = Math.PI / 2 - 0.08;
  controls.minAzimuthAngle = -halfOrbit;
  controls.maxAzimuthAngle = halfOrbit;
  controls.listenToKeyEvents(domElement);

  const minTarget = new Vector3(-3, 0, -3);
  const maxTarget = new Vector3(3, ROOM_WALL_HEIGHT, 3);
  const correction = new Vector3();
  // Zoom theo con trỏ có thể lệch ở đúng mép sàn; Task 10 xử lý phần tinh chỉnh này.
  const clampTarget = () => {
    if (!controls.enabled) return;
    correction.copy(controls.target).negate();
    controls.target.clamp(minTarget, maxTarget);
    camera.position.add(correction.add(controls.target));
  };
  controls.addEventListener('change', clampTarget);

  const snap = (pose: CameraPose) => {
    camera.position.fromArray(pose.position);
    controls.target.fromArray(pose.target);
    const wasEnabled = controls.enabled;
    controls.enabled = false;
    try {
      controls.update();
    } finally {
      controls.enabled = wasEnabled;
    }
  };
  snap(overview);

  let disposed = false;
  let stopFlight: ((complete: boolean) => void) | undefined;

  return {
    controls,
    isFlying: () => stopFlight !== undefined,
    async flyTo(id) {
      if (disposed) return;
      const object = id === null ? undefined : getObject(id);
      if (id !== null && !object) return;
      stopFlight?.(false);
      const wasEnabled = controls.enabled;
      const restoreControls = () => {
        controls.enabled = wasEnabled;
        controls.enableDamping = !reduced;
      };

      const fromPosition = camera.position.clone();
      const fromQuaternion = camera.quaternion.clone();
      const fromUp = camera.up.clone();
      const fromZoom = camera.zoom;
      const fromTarget = controls.target.clone();
      // Xả quán tính rồi khôi phục tư thế vừa hiển thị trước khi chọn điểm dừng.
      controls.enabled = false;
      controls.enableDamping = false;
      let pose: CameraPose;
      try {
        controls.update();
        camera.position.copy(fromPosition);
        camera.quaternion.copy(fromQuaternion);
        camera.up.copy(fromUp);
        camera.zoom = fromZoom;
        controls.target.copy(fromTarget);
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        pose = object
          ? flightTarget(object, Math.atan2(fromPosition.x - object.position[0], fromPosition.z - object.position[2]))
          : overview;
        if (reduced || !win) {
          snap(pose);
          restoreControls();
          return;
        }
      } catch (error) {
        restoreControls();
        throw error;
      }

      const toPosition = new Vector3(...pose.position);
      const toTarget = new Vector3(...pose.target);

      await new Promise<void>((resolve, reject) => {
        let frame = 0;
        const start = win.performance.now();
        stopFlight = (complete) => {
          win.cancelAnimationFrame(frame);
          stopFlight = undefined;
          try {
            if (complete) snap(pose);
            resolve();
          } catch (error) {
            reject(error);
          } finally {
            restoreControls();
          }
        };
        const update = (now: number) => {
          const progress = (now - start) / flightDuration;
          if (progress >= 1) {
            stopFlight?.(true);
            return;
          }
          camera.position.lerpVectors(fromPosition, toPosition, ease(progress));
          controls.target.lerpVectors(fromTarget, toTarget, ease(progress));
          controls.update();
          frame = win.requestAnimationFrame(update);
        };
        frame = win.requestAnimationFrame(update);
      });
    },
    setReduced(value) {
      if (disposed || value === reduced) return;
      reduced = value;
      if (value && stopFlight) stopFlight(true);
      else controls.enableDamping = !value;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stopFlight?.(false);
      controls.removeEventListener('change', clampTarget);
      controls.dispose();
    },
  };
}
