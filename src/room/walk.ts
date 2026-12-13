import { BoxGeometry, MathUtils, Mesh, MeshStandardMaterial, type Group, type Material, type PerspectiveCamera, type Vector3 } from 'three';
import { ease } from './camera';
import type { Quality } from './gate';
import { HOUSE, HOUSE_DOOR_HEIGHT, obstacleRects, type Rect } from './house';
import { getObject } from './registry';
import { createTapClickGuard } from './tap-click';
import { eyeHeight, headBob, moveWithCollision, stepSpeed } from './walk-math';

export { eyeHeight } from './walk-math';
export const walkFov = 70;

type WalkPoint = { x: number; z: number; yaw: number };

interface WalkOptions {
  stage: HTMLElement;
  canvas: HTMLCanvasElement;
  camera: PerspectiveCamera;
  reduced: boolean;
  quality: Quality;
  onExit(): void;
  onSelect(id: string): void;
  pick(clientX: number, clientY: number): string | null;
  reach: number;
}

interface WalkScene {
  doors?: Group;
  doorMaterial?: Material;
  obstacles?: readonly Rect[];
  wake?(): void;
  onHover?(id: string | null): void;
  onPosition?(x: number, z: number): void;
  isReduced?(): boolean;
}

interface WalkController {
  enter(from: { x: number; z: number; yaw: number }): void;
  update(dt: number): boolean;
  teleport(point: WalkPoint, animate: boolean, subject?: Vector3): Promise<void>;
  cancelTeleport(): void;
  clearAim(): void;
  setInputEnabled(enabled: boolean): void;
  position(): { x: number; z: number; yaw: number };
  dispose(): void;
}

const radius = 0.3;
const doorReach = 1.5;
const doorDuration = 400;
const teleportDuration = 600;
const aimInterval = 100;
const lookSensitivity = 0.005;
const pitchLimit = Math.PI / 2 - 0.12;
// Đặt tâm vật cao hơn tâm màn hình để chừa khoảng cho hàng chip ở đáy.
const objectPitchBias = Math.atan(0.2 * Math.tan(MathUtils.degToRad(walkFov / 2)));
const turnSpeed = 1.8;
const controlsHintDuration = 8_000;
const walkKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
const keyAliases: Record<string, string> = { w: 'KeyW', a: 'KeyA', s: 'KeyS', d: 'KeyD', q: 'KeyQ', e: 'KeyE' };

type Gesture = {
  id: number;
  element: HTMLElement;
  x: number;
  y: number;
  startX: number;
  startY: number;
  startedAt: number;
  dragged: boolean;
};

export function createWalk({
  stage, canvas, camera, reduced, quality, onExit, onSelect, pick, reach,
}: WalkOptions, environment: WalkScene = {}): WalkController {
  const doc = stage.ownerDocument;
  const tapClick = createTapClickGuard(doc);
  const win = doc.defaultView;
  const joystick = stage.querySelector<HTMLElement>('#room-walk-joystick');
  const knob = joystick?.querySelector<HTMLElement>('[data-joystick-knob]');
  const look = stage.querySelector<HTMLElement>('#room-walk-look');
  const hint = stage.querySelector<HTMLElement>('#room-walk-hint');
  const status = stage.querySelector<HTMLElement>('#room-walk-status');
  const panel = doc.getElementById('room-panel');
  const dialogs = doc.getElementsByTagName('dialog');
  const isReduced = environment.isReduced ?? (() => reduced);
  const wake = () => environment.wake?.();
  const doorRoot = environment.doors ?? camera.parent;
  const ownMaterial = environment.doorMaterial ? undefined : new MeshStandardMaterial({ color: '#786957', roughness: 0.88 });
  const material = environment.doorMaterial ?? ownMaterial!;
  const doors = HOUSE.doors.map(({ id, center: [x, z], width, axis }) => {
    const halfWidth = width / 2;
    const halfWall = HOUSE.wallThickness / 2;
    const alongX = axis === 'x';
    const mesh = new Mesh(new BoxGeometry(alongX ? width : HOUSE.wallThickness, HOUSE_DOOR_HEIGHT, alongX ? HOUSE.wallThickness : width), material);
    mesh.name = id;
    mesh.position.set(x, HOUSE_DOOR_HEIGHT / 2, z);
    mesh.castShadow = quality.shadows;
    mesh.receiveShadow = quality.shadows;
    doorRoot?.add(mesh);
    const rect = alongX
      ? { minX: x - halfWidth, maxX: x + halfWidth, minZ: z - halfWall, maxZ: z + halfWall }
      : { minX: x - halfWall, maxX: x + halfWall, minZ: z - halfWidth, maxZ: z + halfWidth };
    return { mesh, rect, x, z, axis, width, progress: 0 };
  });
  const obstacles = environment.obstacles?.map((rect) => ({ ...rect })) ?? obstacleRects();
  obstacles.push(...doors.map(({ rect }) => rect));

  const keys = new Set<string>();
  const cleanups: Array<() => void> = [];
  const position: WalkPoint = { ...HOUSE.spawn };
  const originalFov = camera.fov;
  const originalZoom = camera.zoom;
  const originalTouchAction = canvas.style.touchAction;
  let active = false;
  let disposed = false;
  let inputEnabled = true;
  let pitch = 0;
  let distance = 0;
  let joystickDrag: Gesture | undefined;
  let lookDrag: Gesture | undefined;
  let joystickX = 0;
  let joystickY = 0;
  let joystickRadius = 1;
  let aim: { x: number; y: number } | undefined;
  let aimSuspended = false;
  let aimDirty = true;
  let inspectedAim: typeof aim;
  let sinceInspect = aimInterval;
  let canvasRect: DOMRect;
  let hinted = false;
  let hovered: string | null = null;
  let controlsHint: string | undefined;
  let hintTimer: number | undefined;
  let flight: {
    from: WalkPoint; to: WalkPoint; yawDelta: number; fromPitch: number; toPitch: number; elapsed: number; resolve(): void;
  } | undefined;

  const blocked = () => {
    if (doc.hidden || doc.body.classList.contains('cr-game-open') || doc.body.classList.contains('nav-open')
      || (panel?.isConnected && !panel.hidden)) return true;
    for (const dialog of dialogs) if (dialog.open) return true;
    return false;
  };
  const acceptsInput = () => active && inputEnabled && !flight && !blocked();
  const clearControlsHint = () => {
    if (hintTimer !== undefined) win?.clearTimeout(hintTimer);
    hintTimer = undefined;
    if (controlsHint && status?.textContent === controlsHint) status.textContent = '';
    controlsHint = undefined;
  };
  const showControlsHint = () => {
    if (!status || !win) return;
    controlsHint = win.matchMedia?.('(pointer: coarse)').matches
      ? 'Drag the pad to move, swipe to look'
      : 'WASD or arrows to move, drag to look, Esc for Overview';
    status.textContent = controlsHint;
    hintTimer = win.setTimeout(clearControlsHint, controlsHintDuration);
  };

  const updateView = (moving = false) => {
    const y = eyeHeight + (moving ? headBob(distance, isReduced()) : 0);
    if (camera.position.x === position.x && camera.position.y === y && camera.position.z === position.z
      && camera.rotation.order === 'YXZ' && camera.rotation.x === pitch && camera.rotation.y === position.yaw && camera.rotation.z === 0) return;
    camera.position.set(position.x, y, position.z);
    camera.rotation.set(pitch, position.yaw, 0, 'YXZ');
    camera.updateMatrixWorld(true);
  };

  const updateDoors = (dt: number) => {
    let animating = false;
    for (const door of doors) {
      const goal = Math.hypot(position.x - door.x, position.z - door.z) <= doorReach ? 1 : 0;
      const progress = isReduced() ? goal : door.progress + MathUtils.clamp(goal - door.progress, -dt / doorDuration, dt / doorDuration);
      if (door.progress !== progress) {
        door.progress = progress;
        const offset = progress * door.width;
        door.mesh.position[door.axis] = (door.axis === 'x' ? door.x : door.z) + offset;
        door.mesh.updateWorldMatrix(true, false);
        // Chỉ phần lá cửa còn nằm trong ô cửa là vật cản bổ sung.
        if (door.axis === 'x') door.rect.minX = door.x - door.width / 2 + offset;
        else door.rect.minZ = door.z - door.width / 2 + offset;
        aimDirty = true;
      }
      if (progress !== goal) animating = true;
    }
    return animating;
  };

  const showAim = (id: string | null, outOfReach: boolean) => {
    if (hint && hinted !== outOfReach) {
      hint.textContent = outOfReach ? 'Get closer' : '';
    }
    hinted = outOfReach;
    if (id !== hovered) {
      hovered = id;
      environment.onHover?.(id);
    }
  };

  const inspect = (point: { x: number; y: number } | undefined, select = false, pointer?: PointerEvent) => {
    const id = pick(point?.x ?? canvasRect.left + canvasRect.width / 2, point?.y ?? canvasRect.top + canvasRect.height / 2);
    const object = id && getObject(id);
    if (!object || !id) { showAim(null, false); return; }
    const tooFar = Math.hypot(position.x - object.position[0], position.z - object.position[2]) > reach;
    showAim(tooFar ? null : id, tooFar);
    if (select && !tooFar) {
      if (pointer) tapClick.arm(pointer);
      onSelect(id);
    }
  };

  const release = (gesture: Gesture | undefined) => {
    if (!gesture) return;
    try {
      if (gesture.element.hasPointerCapture?.(gesture.id) !== false) gesture.element.releasePointerCapture?.(gesture.id);
    } catch { /* Con trỏ đã bị trình duyệt hủy. */ }
  };
  const resetJoystick = () => {
    const gesture = joystickDrag;
    joystickDrag = undefined;
    joystickX = joystickY = 0;
    if (knob) knob.style.transform = '';
    release(gesture);
  };
  const resetInput = () => {
    keys.clear();
    resetJoystick();
    const gesture = lookDrag;
    lookDrag = undefined;
    release(gesture);
    aim = undefined;
    aimDirty = true;
    sinceInspect = aimInterval;
    showAim(null, false);
  };

  const listen = (target: EventTarget | null | undefined, type: string, handler: (event: never) => void) => {
    target?.addEventListener(type, handler as EventListener);
    cleanups.push(() => target?.removeEventListener(type, handler as EventListener));
  };
  const startGesture = (event: PointerEvent, element: HTMLElement): Gesture => {
    try { element.setPointerCapture?.(event.pointerId); } catch { /* Con trỏ có thể đã được nhả. */ }
    event.preventDefault();
    return { id: event.pointerId, element, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, startedAt: event.timeStamp, dragged: false };
  };
  const steer = (event: PointerEvent) => {
    if (!joystickDrag || event.pointerId !== joystickDrag.id) return;
    joystickX = (event.clientX - joystickDrag.startX) / joystickRadius;
    joystickY = (event.clientY - joystickDrag.startY) / joystickRadius;
    const length = Math.max(1, Math.hypot(joystickX, joystickY));
    joystickX /= length;
    joystickY /= length;
    if (knob) knob.style.transform = `translate(${joystickX * joystickRadius}px, ${joystickY * joystickRadius}px)`;
    wake();
  };

  const attachLook = (element: HTMLElement) => {
    listen(element, 'pointerdown', (event: PointerEvent) => {
      if (!acceptsInput() || lookDrag || event.pointerId === joystickDrag?.id || event.button !== 0) return;
      clearControlsHint();
      aimSuspended = false;
      stage.focus({ preventScroll: true });
      lookDrag = startGesture(event, element);
      aim = { x: event.clientX, y: event.clientY };
      aimDirty = true;
      wake();
    });
    listen(element, 'pointermove', (event: PointerEvent) => {
      if (!acceptsInput()) return;
      const gesture = lookDrag;
      if (gesture && (gesture.id !== event.pointerId || gesture.element !== element)) return;
      aimSuspended = false;
      if (gesture) {
        const dragged = Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > 5;
        if (dragged || gesture.dragged) {
          position.yaw -= (event.clientX - gesture.x) * lookSensitivity;
          pitch = MathUtils.clamp(pitch - (event.clientY - gesture.y) * lookSensitivity, -pitchLimit, pitchLimit);
          gesture.dragged = true;
          gesture.x = event.clientX;
          gesture.y = event.clientY;
        }
      }
      aim = gesture?.dragged ? undefined : { x: event.clientX, y: event.clientY };
      aimDirty = true;
      wake();
    });
    const end = (event: PointerEvent) => {
      const gesture = lookDrag;
      if (!gesture || gesture.id !== event.pointerId || gesture.element !== element) return;
      lookDrag = undefined;
      release(gesture);
      if (event.type === 'pointerup' && !gesture.dragged && !joystickDrag && acceptsInput()
        && event.timeStamp - gesture.startedAt <= 250
        && Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) <= 5) {
        inspect({ x: event.clientX, y: event.clientY }, true, event);
      }
      aimDirty = true;
      wake();
    };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) listen(element, type, end);
  };

  const bindInput = () => {
    const keyCode = (event: KeyboardEvent) => event.code || keyAliases[event.key.toLowerCase()] || event.key;
    listen(doc, 'keydown', (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || blocked()) return;
      const element = event.target as Element | null;
      if (element?.closest?.('input, textarea, select, [contenteditable]')) return;
      const code = keyCode(event);
      if (code === 'Escape') {
        if (!inputEnabled) return;
        event.preventDefault();
        onExit();
      } else if (acceptsInput() && walkKeys.has(code)) {
        event.preventDefault();
        clearControlsHint();
        if (code === 'KeyQ' || code === 'KeyE') aimSuspended = false;
        keys.add(code);
        wake();
      } else if (code === 'Enter' && acceptsInput() && !event.repeat && !element?.closest?.('button, a[href]')) {
        event.preventDefault();
        clearControlsHint();
        aimSuspended = false;
        inspect(undefined, true);
        wake();
      }
    });
    listen(doc, 'keyup', (event: KeyboardEvent) => { if (keys.delete(keyCode(event))) wake(); });
    listen(win, 'blur', () => { resetInput(); wake(); });
    listen(win, 'resize', () => {
      canvasRect = canvas.getBoundingClientRect();
      resetInput();
      wake();
    });
    listen(doc, 'visibilitychange', () => { if (doc.hidden) resetInput(); });
    attachLook(canvas);
    if (look) attachLook(look);
    listen(canvas, 'pointerleave', () => {
      if (!lookDrag) { aim = undefined; aimDirty = true; wake(); }
    });
    if (joystick) {
      listen(joystick, 'pointerdown', (event: PointerEvent) => {
        if (!acceptsInput() || joystickDrag || event.pointerType === 'mouse' || event.pointerId === lookDrag?.id) return;
        clearControlsHint();
        joystickDrag = startGesture(event, joystick);
        const rect = joystick.getBoundingClientRect();
        joystickDrag.startX = rect.left + rect.width / 2;
        joystickDrag.startY = rect.top + rect.height / 2;
        joystickRadius = Math.max(1, Math.min(rect.width, rect.height) / 2);
        steer(event);
      });
      listen(joystick, 'pointermove', steer);
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        listen(joystick, type, (event: PointerEvent) => {
          if (event.pointerId === joystickDrag?.id) { resetJoystick(); wake(); }
        });
      }
    }
  };

  const settleFlight = () => {
    const stopped = flight;
    flight = undefined;
    stopped?.resolve();
  };
  const relocate = (point: WalkPoint, nextPitch: number) => {
    Object.assign(position, point);
    pitch = nextPitch;
    distance = 0;
    aimDirty = true;
    updateView();
    updateDoors(0);
    environment.onPosition?.(position.x, position.z);
  };
  const move = (x: number, z: number) => {
    const next = moveWithCollision(position, { x, z }, radius, obstacles);
    const travel = Math.hypot(next.x - position.x, next.z - position.z);
    position.x = next.x;
    position.z = next.z;
    if (travel > 0) environment.onPosition?.(position.x, position.z);
    return travel;
  };

  return {
    enter(from) {
      if (disposed) return;
      if (!active) {
        active = true;
        bindInput();
        canvas.style.touchAction = 'none';
        canvasRect = canvas.getBoundingClientRect();
        camera.fov = walkFov;
        camera.zoom = 1;
        camera.updateProjectionMatrix();
        showControlsHint();
      }
      settleFlight();
      resetInput();
      relocate(from, 0);
      wake();
    },
    update(dt) {
      if (!active || disposed || !Number.isFinite(dt)) return false;
      const elapsed = MathUtils.clamp(dt, 0, 1_000);
      sinceInspect += elapsed;
      const seconds = elapsed / 1000;
      let doorsMoving = updateDoors(elapsed);
      let moving = false;
      let continuing = false;
      if (flight) {
        const { from, to, yawDelta, fromPitch, toPitch } = flight;
        flight.elapsed += elapsed;
        const finished = isReduced() || flight.elapsed >= teleportDuration;
        if (finished) relocate(to, toPitch);
        else {
          const t = ease(flight.elapsed / teleportDuration);
          move(MathUtils.lerp(from.x, to.x, t) - position.x, MathUtils.lerp(from.z, to.z, t) - position.z);
          position.yaw = from.yaw + yawDelta * t;
          pitch = MathUtils.lerp(fromPitch, toPitch, t);
        }
        aimDirty = true;
        if (finished) settleFlight();
        else continuing = true;
        doorsMoving = updateDoors(0) || doorsMoving;
      } else if (acceptsInput()) {
        const right = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft')) + joystickX;
        const forward = Number(keys.has('KeyW') || keys.has('ArrowUp')) - Number(keys.has('KeyS') || keys.has('ArrowDown')) - joystickY;
        const turn = Number(keys.has('KeyQ')) - Number(keys.has('KeyE'));
        const stride = stepSpeed * seconds / Math.max(1, Math.hypot(right, forward));
        if (turn) position.yaw += turn * turnSpeed * seconds;
        if (right || forward) {
          const sin = Math.sin(position.yaw);
          const cos = Math.cos(position.yaw);
          const travel = move((right * cos - forward * sin) * stride, (-right * sin - forward * cos) * stride);
          moving = travel > 0;
          distance += travel;
          if (moving) doorsMoving = updateDoors(0) || doorsMoving;
        }
        if (moving || turn) aimDirty = true;
        continuing = moving || Boolean(turn) || (!elapsed && Boolean(right || forward));
      }
      updateView(moving);
      const pendingInspect = aimDirty && !aimSuspended && acceptsInput();
      const changedAim = aim?.x !== inspectedAim?.x || aim?.y !== inspectedAim?.y;
      if (pendingInspect && (changedAim || sinceInspect >= aimInterval)) {
        inspect(aim);
        inspectedAim = aim;
        sinceInspect = 0;
        aimDirty = false;
      }
      return continuing || doorsMoving || (pendingInspect && aimDirty);
    },
    teleport(point, animate, subject) {
      if (!active || disposed) return Promise.resolve();
      settleFlight();
      resetInput();
      const toPitch = subject
        ? MathUtils.clamp(Math.atan2(subject.y - eyeHeight, Math.hypot(subject.x - point.x, subject.z - point.z))
          - objectPitchBias, -pitchLimit, pitchLimit)
        : pitch;
      if (!animate || isReduced()) {
        relocate(point, toPitch);
        wake();
        return Promise.resolve();
      }
      const from = { ...position };
      const to = { ...point };
      const yawDelta = Math.atan2(Math.sin(to.yaw - from.yaw), Math.cos(to.yaw - from.yaw));
      return new Promise<void>((resolve) => {
        flight = { from, to, yawDelta, fromPitch: pitch, toPitch, elapsed: 0, resolve };
        wake();
      });
    },
    cancelTeleport() {
      if (!flight) return;
      settleFlight();
      wake();
    },
    clearAim() {
      // Đợi người dùng ngắm lại sau khi đóng bảng.
      aimSuspended = true;
      resetInput();
    },
    setInputEnabled(enabled) {
      if (enabled === inputEnabled) return;
      inputEnabled = enabled;
      if (!enabled) resetInput();
      else aimDirty = true;
      wake();
    },
    position: () => ({ ...position }),
    dispose() {
      if (disposed) return;
      disposed = true;
      tapClick.dispose();
      clearControlsHint();
      settleFlight();
      for (const cleanup of cleanups.splice(0)) cleanup();
      resetInput();
      for (const { mesh } of doors) {
        mesh.removeFromParent();
        mesh.geometry.dispose();
      }
      ownMaterial?.dispose();
      if (active) {
        canvas.style.touchAction = originalTouchAction;
        camera.fov = originalFov;
        camera.zoom = originalZoom;
        camera.updateProjectionMatrix();
      }
      active = false;
    },
  };
}
