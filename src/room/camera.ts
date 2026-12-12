import { MathUtils, type PerspectiveCamera, Vector3 } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { getObject } from './registry';
import type { RoomObjectDef } from './types';

interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
}

const overview: CameraPose = { position: [0, 6.8, 2.8], target: [0, 0.25, 0] };
const flightDuration = 600;

export function ease(t: number): number {
  const progress = MathUtils.clamp(t, 0, 1);
  return progress * progress * (3 - 2 * progress);
}

export function flightTarget(def: RoomObjectDef): CameraPose {
  const [x, y, z] = def.position;
  const [width, height, depth] = def.size;
  const target: CameraPose['target'] = [x, y + height / 2, z];
  const distance = Math.max(0.85, 1.6 * Math.max(width, depth));
  const approach = new Vector3(-x, 0, -z);
  if (approach.lengthSq() === 0) approach.z = 1;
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
  controls.minDistance = 0.8;
  controls.maxDistance = 10;
  controls.minPolarAngle = 0.12;
  controls.maxPolarAngle = Math.PI / 2 - 0.08;
  controls.listenToKeyEvents(domElement);

  const snap = (pose: CameraPose) => {
    camera.position.fromArray(pose.position);
    controls.target.fromArray(pose.target);
    controls.update();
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
      controls.dispose();
    },
  };
}
