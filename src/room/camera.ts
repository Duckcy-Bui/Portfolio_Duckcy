import { MathUtils, type PerspectiveCamera, Vector3 } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { getObject } from './registry';
import { ROOM_WALL_HEIGHT } from './scene';
import type { RoomObjectDef } from './types';

interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
}

const overview: CameraPose = { position: [0, 6.8, 2.8], target: [0, 0.25, 0] };
const flightDuration = 600;
export const MIN_CAMERA_DISTANCE = 0.85;

export function ease(t: number): number {
  const progress = MathUtils.clamp(t, 0, 1);
  return progress * progress * (3 - 2 * progress);
}

export function flightTarget(def: RoomObjectDef): CameraPose {
  const [x, y, z] = def.position;
  const [width, height, depth] = def.size;
  const target: CameraPose['target'] = [x, y + height / 2, z];
  const distance = Math.max(MIN_CAMERA_DISTANCE, 1.6 * Math.max(width, depth));
  // Mặt trước mở về +Z. Với vật ở mép trước, máy ảnh tiếp cận từ bên cạnh.
  const approach = new Vector3(-x, 0, Math.max(0, -z));
  if (approach.lengthSq() === 0) {
    if (z > 0) approach.x = 1;
    else approach.z = 1;
  }
  approach.normalize().setY(0.35).normalize().multiplyScalar(distance);

  return {
    position: [MathUtils.clamp(x + approach.x, -2.9, 2.9), target[1] + approach.y, MathUtils.clamp(z + approach.z, -2.9, 2.9)],
    target,
  };
}

export interface CameraRig {
  flyTo(id: string | null): Promise<void>;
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
  controls.minAzimuthAngle = -Math.PI / 2;
  controls.maxAzimuthAngle = Math.PI / 2;
  controls.listenToKeyEvents(domElement);

  const minTarget = new Vector3(-3, 0, -3);
  const maxTarget = new Vector3(3, ROOM_WALL_HEIGHT, 3);
  const correction = new Vector3();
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
    async flyTo(id) {
      if (disposed) return;
      const object = id === null ? undefined : getObject(id);
      if (id !== null && !object) return;
      const pose = object ? flightTarget(object) : overview;
      stopFlight?.(false);
      if (reduced || !win) {
        snap(pose);
        return;
      }

      const fromPosition = camera.position.clone();
      const fromTarget = controls.target.clone();
      const toPosition = new Vector3(...pose.position);
      const toTarget = new Vector3(...pose.target);
      const wasEnabled = controls.enabled;
      controls.enabled = false;

      await new Promise<void>((resolve) => {
        let frame = 0;
        const start = win.performance.now();
        stopFlight = (complete) => {
          win.cancelAnimationFrame(frame);
          stopFlight = undefined;
          controls.enabled = wasEnabled;
          if (complete) snap(pose);
          resolve();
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
      controls.enableDamping = !value;
      if (value) stopFlight?.(true);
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
