import { BoxGeometry, Group, Mesh, MeshStandardMaterial, type PerspectiveCamera, Vector3 } from 'three';
import { ease, type CameraPose } from './camera';
import { HOUSE } from './house';
import { disposeObject } from './resources';

const seenKey = 'room-intro-seen';
const duration = 1_800;
const minCameraHeight = HOUSE.height + 0.6;

export function shouldPlayIntro(storage: Storage, reduced: boolean): boolean {
  if (reduced) return false;
  try { return storage.getItem(seenKey) === null; }
  catch { return false; }
}

export function markIntroSeen(storage: Storage): void {
  try { storage.setItem(seenKey, '1'); }
  catch { /* Nếu storage bị chặn, bỏ qua lần giới thiệu. */ }
}

function makeBox() {
  const box = new Group();
  box.name = 'room-intro-box';
  const cardboard = new MeshStandardMaterial({ color: '#ac7846', roughness: 0.92 });
  const panel = (width: number, height: number, depth: number, x: number, y: number, z: number) => {
    const mesh = new Mesh(new BoxGeometry(width, height, depth), cardboard);
    mesh.position.set(x, y, z);
    return mesh;
  };
  box.add(panel(1.16, 0.06, 1, 0, 0.03, 0));
  for (const side of [-1, 1]) {
    box.add(panel(0.05, 0.64, 1, side * 0.555, 0.32, 0));
    box.add(panel(1.06, 0.64, 0.05, 0, 0.32, side * 0.475));
  }
  const lid = new Group();
  lid.name = 'room-intro-lid';
  lid.position.set(0, 0.64, -0.5);
  lid.add(panel(1.16, 0.055, 1, 0, 0.0275, 0.5));
  box.add(lid);
  return { box, lid };
}

export function startRoomIntro({ stage, duck, camera, target, reduced, onSkip, endPose }: {
  stage: HTMLElement;
  duck: Group;
  camera: PerspectiveCamera;
  target: Vector3;
  reduced: boolean;
  onSkip(): void;
  endPose: CameraPose;
}) {
  const [x, y, z] = endPose.position;
  const landing = new Vector3(x, Math.max(y, minCameraHeight), z);
  const landingTarget = new Vector3(...endPose.target);
  const aimCamera = () => {
    camera.lookAt(target);
    camera.updateMatrixWorld(true);
  };
  const land = () => {
    camera.position.copy(landing);
    target.copy(landingTarget);
    aimCamera();
  };
  if (reduced) {
    land();
    return;
  }

  const parent = duck.parent;
  if (!parent) return;
  const doc = stage.ownerDocument;
  try {
    const storage = doc.defaultView?.localStorage;
    if (!storage || !shouldPlayIntro(storage, reduced)) return;
    markIntroSeen(storage);
    if (storage.getItem(seenKey) !== '1') return;
  } catch { return; }

  const anchor = duck.getWorldPosition(new Vector3());
  const high = landing.clone().add(new Vector3(0, HOUSE.height, 0));
  const highTarget = anchor.clone().add(new Vector3(0, 0.55, 0));
  const { box, lid } = makeBox();
  box.position.copy(duck.position);
  const liftStart = parent.worldToLocal(anchor.clone().add(new Vector3(0, -0.43, 0))).sub(duck.position);
  // Nhấc cả nhóm theo trục đứng thế giới để không đổi tư thế gốc của vịt.
  const lift = new Group();
  lift.add(duck);
  parent.add(lift, box);

  const skip = doc.createElement('button');
  skip.id = 'room-intro-skip';
  skip.type = 'button';
  skip.textContent = 'Skip intro';
  Object.assign(skip.style, {
    position: 'absolute', inset: 'auto 1rem 1rem auto', zIndex: '1',
    minHeight: '2.75rem', padding: '0.5rem 0.75rem', borderRadius: '0.5rem',
    color: 'var(--text)', background: 'var(--bg-soft)', border: '1px solid var(--stroke-strong)',
    font: 'inherit', cursor: 'pointer',
  });
  skip.addEventListener('click', onSkip);
  // Giữ nút bỏ qua trước các chip khi điều hướng bằng Tab.
  stage.prepend(skip);

  let elapsed = 0;
  const update = (dt: number) => {
    elapsed += dt;
    const progress = elapsed / duration;
    if (progress >= 1) land();
    else {
      const cameraProgress = ease(progress);
      camera.position.lerpVectors(high, landing, cameraProgress);
      target.lerpVectors(highTarget, landingTarget, cameraProgress);
      aimCamera();
    }
    lid.rotation.x = (-Math.PI / 2) * ease(progress / 0.42);
    lift.position.copy(liftStart).multiplyScalar(1 - ease((progress - 0.16) / 0.59));
    box.scale.setScalar(1 - ease((progress - 0.73) / 0.27));
    return progress < 1;
  };
  update(0);
  return {
    update,
    finish(landCamera: boolean, restoreFocus: boolean) {
      if (landCamera) land();
      parent.add(duck);
      duck.updateWorldMatrix(true, true);
      parent.remove(lift, box);
      disposeObject(box);
      if (restoreFocus && doc.activeElement === skip) {
        stage.parentElement?.querySelector<HTMLElement>('#room-loading a')?.focus({ preventScroll: true });
      }
      skip.removeEventListener('click', onSkip);
      skip.remove();
    },
  };
}
