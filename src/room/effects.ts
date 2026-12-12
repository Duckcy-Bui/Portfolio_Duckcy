// update(dt) dùng mili giây, còn duck.update dùng giây.
import {
  Box3, BoxGeometry, Euler, MathUtils, Matrix4, Mesh, MeshStandardMaterial, Group, Quaternion,
  Vector3, type Object3D, type PerspectiveCamera, type Scene,
} from 'three';
import { ease } from './camera';
import type { DuckEvent } from './duck';
import { disposeHelper, makeBook, makeLampSurface, makePaper, makeSign, makeTagSprite } from './effect-helpers';
import { HOUSE, objectRoom } from './house';
import { getObject } from './registry';
import type { RoomObjectDef } from './types';

export type EffectKind = 'duck-wave' | 'pull-book' | 'open-lid' | 'pull-paper' | 'lift-tags' | 'lift-cup'
  | 'lift-screen' | 'screen-on' | 'lift-sign' | 'frame-out' | 'lamp-on';

export const EFFECT_FOR: Record<string, EffectKind> = {
  duck: 'duck-wave',
  bookshelf: 'pull-book',
  contact: 'open-lid',
  cv: 'pull-paper',
  'skill-devops': 'lift-tags',
  'skill-languages': 'lift-tags',
  'skill-data': 'lift-tags',
  'skill-practices': 'lift-tags',
  'project-sblt-cup': 'lift-cup',
  'project-classes369': 'lift-screen',
  'project-investor-ai': 'lift-screen',
  arcade: 'screen-on',
  'exp-nestscale': 'lift-sign',
  'exp-utc': 'lift-sign',
  'exp-sfit': 'lift-sign',
  certificate: 'frame-out',
  'theme-lamp': 'lamp-on',
};

const presentTime = 760;
const returnTime = 360;
const maxLift = 0.43;
const reachSquared = 3.5 ** 2;
const lidOpenAngle = 1.2;
const tagArcAngle = 0.78;
const tagFrontGap = 0.55;
const tagRowsGap = 0.22;
const tagBoundsRadius = Math.hypot(0.23, 0.0575);
const screenHalfThickness = 0.014;
const projectLiftPull = 0.14;
const up = new Vector3(0, 1, 0);
const paperTilt = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);

type Apply = (amount: number, trackCamera: boolean) => void;

interface RestPose {
  position: Vector3;
  rotation: Euler;
  quaternion: Quaternion;
  scale: Vector3;
}

export interface EffectOptions {
  scene: Scene;
  objects: Map<string, Group>;
  camera: PerspectiveCamera;
  reduced(): boolean;
  requestFrame(): void;
  sendDuck(event: DuckEvent): void;
  tags?(id: string): readonly string[];
}

export interface Effects {
  play(id: string): Promise<void>;
  finish(): Promise<void>;
  cancel(): void;
  active(): string | null;
  /** @param dt Thời gian từ khung trước, tính bằng mili giây. */
  update(dt: number): boolean;
  dispose(): void;
}

function roomVolume(id: string): Box3 {
  const roomId = objectRoom(id);
  const room = HOUSE.rooms.find((room) => room.id === roomId)!;
  const { minX, maxX, minZ, maxZ } = room.bounds;
  const wallMargin = HOUSE.wallThickness / 2 + 0.015;
  return new Box3(
    new Vector3(minX + wallMargin, 0, minZ + wallMargin),
    new Vector3(maxX - wallMargin, HOUSE.height - 0.02, maxZ - wallMargin),
  );
}

function clampMarker(point: Vector3, volume: Box3, radius: number): Vector3 {
  return point.set(
    MathUtils.clamp(point.x, volume.min.x + radius, volume.max.x - radius),
    MathUtils.clamp(point.y, volume.min.y + radius, volume.max.y - radius),
    MathUtils.clamp(point.z, volume.min.z + radius, volume.max.z - radius),
  );
}

function approachCamera(camera: PerspectiveCamera, anchor: Vector3, volume: Box3, radius: number, fallback: Vector3) {
  const eye = new Vector3();
  const direction = new Vector3();
  const goal = new Vector3();
  const towardsGoal = new Vector3();
  const facing = new Quaternion();
  const look = new Matrix4();

  return {
    goal,
    facing,
    update() {
      camera.getWorldPosition(eye);
      goal.copy(fallback);
      if (eye.distanceToSquared(anchor) <= reachSquared
        && eye.x >= volume.min.x && eye.x <= volume.max.x && eye.z >= volume.min.z && eye.z <= volume.max.z) {
        camera.getWorldDirection(direction);
        clampMarker(goal.copy(eye).addScaledVector(direction, 0.95), volume, radius);
        if (towardsGoal.subVectors(goal, eye).dot(direction) < 0.1) goal.copy(fallback);
      }
      facing.setFromRotationMatrix(look.lookAt(eye, goal, up));
    },
  };
}

function prepareEffect(
  kind: EffectKind, def: RoomObjectDef, object: Group, helpers: Group, camera: PerspectiveCamera, tags: readonly string[],
  cleanup: Array<() => void>,
): Apply {
  const volume = roomVolume(def.id);
  const origin = object.getWorldPosition(new Vector3());
  const orientation = object.getWorldQuaternion(new Quaternion());
  const front = new Vector3(0, 0, 1).applyQuaternion(orientation);
  const scale = object.getWorldScale(new Vector3());
  const [width, height, depth] = def.size;
  const offset = (x: number, y: number, z: number) => new Vector3(x, y, z).multiply(scale).applyQuaternion(orientation).add(origin);

  const bodyBox = new Box3(new Vector3(-width / 2, 0, -depth / 2), new Vector3(width / 2, height, depth / 2));
  const worldBox = new Box3();
  const bodyMatrix = new Matrix4();
  const parentRotation = new Quaternion();
  if (object.parent) object.parent.getWorldQuaternion(parentRotation).invert();
  const constrainBody = (position: Vector3, rotation: Quaternion) => {
    // Giữ toàn bộ vùng bao của vật trong phòng, kể cả khi đang xoay.
    bodyMatrix.compose(position, rotation, scale);
    worldBox.copy(bodyBox).applyMatrix4(bodyMatrix);
    const { min, max } = worldBox;
    object.position.set(
      position.x + MathUtils.clamp(0, volume.min.x - min.x, volume.max.x - max.x),
      position.y + MathUtils.clamp(0, volume.min.y - min.y, Math.min(volume.max.y - max.y, origin.y + maxLift - position.y)),
      position.z + MathUtils.clamp(0, volume.min.z - min.z, volume.max.z - max.z),
    );
    object.parent?.worldToLocal(object.position);
  };
  const placeBody = (position: Vector3, rotation: Quaternion) => {
    constrainBody(position, rotation);
    object.quaternion.copy(rotation).premultiply(parentRotation);
  };

  const spinLift = (lift: number, turn: number, pull = 0) => {
    const end = origin.clone().addScaledVector(front, pull);
    end.y += lift;
    const finalRotation = new Quaternion().setFromAxisAngle(up, turn).multiply(orientation);
    const position = new Vector3();
    const rotation = new Quaternion();
    return (amount: number) => {
      position.lerpVectors(origin, end, amount);
      rotation.slerpQuaternions(orientation, finalRotation, amount);
      placeBody(position, rotation);
    };
  };

  const marker = (node: Object3D, start: Vector3, end: Vector3) => {
    const size = node.scale.clone();
    helpers.add(node);
    return (amount: number) => {
      node.position.lerpVectors(start, end, amount);
      node.scale.copy(size).multiplyScalar(amount);
      node.visible = amount > 0;
    };
  };

  const flyingPage = (node: Mesh, radius: number, shelfHeight: number, quarterTurn: boolean): Apply => {
    const start = clampMarker(offset(0, shelfHeight, 0), volume, radius);
    const pulled = clampMarker(offset(0, shelfHeight + 0.08, depth / 2 + 0.29), volume, radius);
    const target = approachCamera(camera, start, volume, radius, pulled);
    target.update();
    const initialRotation = orientation.clone();
    if (quarterTurn) initialRotation.multiply(paperTilt);
    const cover = node.getObjectByName('effect-book-cover');
    helpers.add(node);
    return (amount, trackCamera) => {
      if (trackCamera) target.update();
      if (amount < 0.34) node.position.lerpVectors(start, pulled, ease(amount / 0.34));
      else node.position.lerpVectors(pulled, target.goal, ease((amount - 0.34) / 0.66));
      node.quaternion.slerpQuaternions(initialRotation, target.facing, ease((amount - 0.3) / 0.7));
      if (cover) cover.rotation.y = -2.35 * ease((amount - 0.65) / 0.35);
      node.visible = amount > 0;
    };
  };

  const screen = (behind: boolean) => {
    const material = new MeshStandardMaterial({ color: '#142638', emissive: '#42bcff', emissiveIntensity: 0 });
    const mesh = new Mesh(new BoxGeometry(width * 0.72, height * 0.34, 2 * screenHalfThickness), material);
    mesh.name = 'effect-screen';
    mesh.quaternion.copy(orientation);
    const point = offset(0, behind ? height + 0.36 : height * 0.73, (depth / 2 + 0.08) * (behind ? -1 : 1));
    if (behind) {
      // Chỉ kẹp theo trục dày để màn hình ở sát tường phía sau.
      for (const axis of ['x', 'z'] as const) {
        const margin = Math.abs(front[axis]) * screenHalfThickness;
        if (margin > 1e-8) point[axis] = MathUtils.clamp(point[axis], volume.min[axis] + margin, volume.max[axis] - margin);
      }
    } else {
      clampMarker(point, volume, Math.hypot(width * 0.36, height * 0.17, screenHalfThickness));
    }
    helpers.add(mesh);
    mesh.position.copy(point);
    return (amount: number) => {
      const light = ease((amount - 0.2) / 0.8);
      material.emissiveIntensity = light * 1.45;
      mesh.visible = light > 0;
    };
  };

  switch (kind) {
    case 'duck-wave': {
      const eye = new Vector3();
      const baseYaw = Math.atan2(front.x, front.z);
      const rest = object.rotation.clone();
      const localRotation = new Euler();
      const worldRotation = new Quaternion();
      const parentWorldRotation = parentRotation.clone().invert();
      let turn = 0;
      let wave = 0;
      let lastYaw = rest.y;
      return (amount, trackCamera) => {
        if (trackCamera) {
          camera.getWorldPosition(eye);
          const offset = Math.atan2(eye.x - origin.x, eye.z - origin.z) - baseYaw;
          turn = Math.atan2(Math.sin(offset), Math.cos(offset));
        }
        // Wave của hình giữ chỗ ghi yaw cục bộ. Cộng phần vẫy lên góc quay về phía khách.
        const drawnYaw = object.rotation.y;
        if (drawnYaw !== lastYaw) wave = drawnYaw - rest.y;
        lastYaw = rest.y + wave + turn * amount;
        localRotation.set(rest.x, lastYaw, rest.z, rest.order);
        worldRotation.setFromEuler(localRotation).premultiply(parentWorldRotation);
        constrainBody(origin, worldRotation);
        object.rotation.copy(localRotation);
      };
    }
    case 'pull-book':
      return flyingPage(makeBook('#3e73a6'), 0.27, height * 0.62, false);
    case 'pull-paper':
      return flyingPage(makePaper(), 0.2, height + 0.01, true);
    case 'open-lid': {
      const hinge = new Group();
      hinge.name = 'effect-contact-hinge';
      const lid = new Mesh(new BoxGeometry(width * 0.83, 0.034, depth * 0.76), new MeshStandardMaterial({ color: def.placeholder.color }));
      lid.position.z = depth * 0.38;
      // Bản lề ở mép hộp, vùng quét của nắp nằm trong phòng.
      hinge.position.copy(offset(0, height + 0.01, -depth * 0.38));
      hinge.add(lid);
      helpers.add(hinge);
      const icons = ['@', '↗', '↔'].map((symbol, index) => {
        const icon = makeTagSprite(symbol);
        icon.scale.set(0.17, 0.17, 1);
        const start = offset(0, height * 0.82, depth * 0.35);
        const end = clampMarker(offset((index - 1) * width * 0.35, height + 0.33 + (index % 2) * 0.09, depth * 0.67), volume, 0.13);
        return marker(icon, start, end);
      });
      return (amount) => {
        hinge.quaternion.copy(orientation);
        // Nắp xoay quanh mép sau, các biểu tượng nhô ra sau khi nắp mở.
        hinge.rotateX(-lidOpenAngle * ease(amount / 0.65));
        hinge.visible = amount > 0;
        for (const update of icons) update(ease((amount - 0.25) / 0.75));
      };
    }
    case 'lift-tags': {
      const lift = spinLift(0.31, 0.53);
      const radius = Math.hypot(width, depth) / 2 + tagFrontGap;
      const start = offset(0, height * 0.65, 0);
      const updateTags = tags.slice(0, 8).map((text, index, all) => {
        const columns = Math.min(all.length, 4);
        const row = Math.floor(index / columns);
        const count = Math.min(columns, all.length - row * columns);
        const angle = count === 1 ? 0 : tagArcAngle * (2 * (index % columns) / (count - 1) - 1);
        const end = clampMarker(offset(Math.sin(angle) * radius, height * 0.78 + 0.25 + row * tagRowsGap,
          Math.cos(angle) * radius), volume, tagBoundsRadius);
        const tag = makeTagSprite(text);
        tag.material.depthTest = false;
        tag.material.depthWrite = false;
        return marker(tag, start, end);
      });
      return (amount) => {
        lift(amount);
        for (const update of updateTags) update(ease((amount - 0.18) / 0.82));
      };
    }
    case 'lift-cup':
      return spinLift(0.41, 1.2);
    case 'lift-screen': {
      const lift = spinLift(0.28, 0.47, projectLiftPull);
      const light = screen(true);
      return (amount) => { lift(amount); light(amount); };
    }
    case 'screen-on':
      return screen(false);
    case 'lift-sign': {
      const lift = spinLift(0.29, 0.37);
      const sign = makeSign(def.label);
      const start = offset(0, height * 0.85, 0);
      const end = clampMarker(offset(0, height + 0.45, depth * 0.24), volume, 0.38);
      // Biển tên giữ ở trên vật và chỉ đổi hướng theo camera.
      const look = new Matrix4();
      const eye = new Vector3();
      const float = marker(sign, start, end);
      return (amount, trackCamera) => {
        lift(amount);
        float(ease((amount - 0.2) / 0.8));
        if (trackCamera) sign.quaternion.setFromRotationMatrix(look.lookAt(camera.getWorldPosition(eye), end, up));
      };
    }
    case 'frame-out': {
      const pulled = offset(0, 0.28, depth / 2 + 0.1);
      const centre = offset(0, height / 2, 0);
      const fallback = pulled.clone().add(new Vector3(0, height * scale.y / 2, 0));
      const target = approachCamera(camera, centre, volume, 0.52, fallback);
      target.update();
      const position = new Vector3();
      const rotation = new Quaternion();
      const goal = new Vector3();
      const halfHeight = height * scale.y / 2;
      return (amount, trackCamera) => {
        if (trackCamera) target.update();
        rotation.slerpQuaternions(orientation, target.facing, ease((amount - 0.37) / 0.63));
        goal.set(0, halfHeight, 0).applyQuaternion(rotation).negate().add(target.goal);
        goal.y = MathUtils.clamp(goal.y, origin.y + 0.27, origin.y + maxLift);
        if (amount < 0.37) position.lerpVectors(origin, pulled, ease(amount / 0.37));
        else position.lerpVectors(pulled, goal, ease((amount - 0.37) / 0.63));
        placeBody(position, rotation);
      };
    }
    case 'lamp-on': {
      const material = new MeshStandardMaterial({ color: '#ffe0a0', emissive: '#ffc360', emissiveIntensity: 0 });
      const glow = new Mesh(new BoxGeometry(width * 0.38, height * 0.12, 0.035), material);
      glow.name = 'effect-lamp-glow';
      glow.quaternion.copy(orientation);
      glow.position.copy(clampMarker(offset(0, height * 0.57, depth * 0.44), volume, width * 0.25));
      const surface = makeLampSurface(object, helpers);
      cleanup.push(surface.dispose);
      helpers.add(glow);
      return (amount) => {
        glow.visible = amount > 0;
        material.emissiveIntensity = 1.9 * amount;
        surface.update(amount);
      };
    }
  }
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

interface PlayingEffect {
  id: string;
  kind: EffectKind;
  object: Group;
  rest: RestPose;
  helpers: Group;
  cleanup: Array<() => void>;
  apply: Apply;
  play: ReturnType<typeof deferred>;
  finish?: ReturnType<typeof deferred>;
  phase: 'entering' | 'presented' | 'leaving';
  elapsed: number;
  amount: number;
  returnFrom: number;
}

export function createEffects({ scene, objects, camera, reduced, requestFrame, sendDuck, tags }: EffectOptions): Effects {
  const rests = new Map<string, RestPose>();
  for (const [id, object] of objects) {
    rests.set(id, {
      position: object.position.clone(), rotation: object.rotation.clone(), quaternion: object.quaternion.clone(), scale: object.scale.clone(),
    });
  }
  let current: PlayingEffect | undefined;
  let disposed = false;

  const clear = () => {
    const effect = current;
    if (!effect) return;
    current = undefined;
    effect.object.position.copy(effect.rest.position);
    effect.object.rotation.copy(effect.rest.rotation);
    // Tránh chuẩn hóa Euler về góc tương đương khi quaternion đã khớp.
    if (!effect.object.quaternion.equals(effect.rest.quaternion)) effect.object.quaternion.copy(effect.rest.quaternion);
    effect.object.scale.copy(effect.rest.scale);
    for (const release of effect.cleanup) release();
    disposeHelper(effect.helpers);
    if (effect.kind === 'duck-wave') sendDuck({ type: 'waveDone' });
    effect.play.resolve();
    effect.finish?.resolve();
  };
  const present = (effect: PlayingEffect) => {
    effect.amount = 1;
    effect.apply(1, true);
    effect.phase = 'presented';
    effect.play.resolve();
  };

  return {
    play(id: string): Promise<void> {
      const object = objects.get(id);
      const rest = rests.get(id);
      const def = getObject(id);
      if (disposed || !object || !rest || !def || !Object.hasOwn(EFFECT_FOR, id)) return Promise.resolve();
      if (current?.id === id && current.phase !== 'leaving') return current.play.promise;
      clear();
      const kind = EFFECT_FOR[id];
      const helpers = new Group();
      helpers.name = 'room-effect-' + id;
      const cleanup: Array<() => void> = [];
      const apply = prepareEffect(kind, def, object, helpers, camera, kind === 'lift-tags' ? tags?.(id) ?? [] : [], cleanup);
      const play = deferred();
      current = { id, kind, object, rest, helpers, cleanup, apply, play, phase: 'entering', elapsed: 0, amount: 0, returnFrom: 0 };
      if (helpers.children.length) scene.add(helpers);
      if (kind === 'duck-wave') sendDuck({ type: 'click' });
      if (reduced()) present(current);
      else apply(0, true);
      requestFrame();
      return play.promise;
    },
    finish(): Promise<void> {
      const effect = current;
      if (!effect) return Promise.resolve();
      if (effect.finish) return effect.finish.promise;
      if (reduced() || effect.amount === 0) {
        clear();
        requestFrame();
        return Promise.resolve();
      }
      effect.play.resolve();
      effect.phase = 'leaving';
      effect.elapsed = 0;
      effect.returnFrom = effect.amount;
      const finish = deferred();
      effect.finish = finish;
      requestFrame();
      return finish.promise;
    },
    cancel(): void {
      if (!current) return;
      clear();
      requestFrame();
    },
    active(): string | null {
      return current?.id ?? null;
    },
    update(dt: number): boolean {
      const effect = current;
      if (!effect) return false;
      if (effect.phase === 'presented') {
        // duck.update chạy trước effects.update mỗi khung, kể cả khi nhánh này trả false.
        // Giữ góc vẫy và chặn bob nhàn rỗi 0,035 m trong lúc vịt được trình bày.
        if (effect.kind === 'duck-wave' || effect.kind === 'lamp-on') effect.apply(1, false);
        return false;
      }
      if (Number.isFinite(dt) && dt > 0) effect.elapsed += dt;
      if (effect.phase === 'entering') {
        if (reduced() || effect.elapsed >= presentTime) {
          present(effect);
          return false;
        }
        effect.amount = ease(effect.elapsed / presentTime);
        effect.apply(effect.amount, true);
      } else {
        if (reduced() || effect.elapsed >= returnTime) {
          clear();
          return false;
        }
        effect.amount = effect.returnFrom * (1 - ease(effect.elapsed / returnTime));
        effect.apply(effect.amount, false);
      }
      return true;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      clear();
    },
  };
}
