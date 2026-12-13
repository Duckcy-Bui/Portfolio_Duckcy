import { Group, Mesh, PerspectiveCamera, Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWalk } from '../../src/room/walk';
import * as house from '../../src/room/house';

const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).reverse().forEach((cleanup) => cleanup());
  vi.restoreAllMocks();
});

function fixture(reduced = false, from = { x: 0, z: 1, yaw: 0 }) {
  document.body.innerHTML = `<div id="room-stage" tabindex="-1"><canvas id="room-canvas"></canvas>
    <button data-room-mode="overview">Overview</button><p id="room-walk-status" role="status"></p>
    <div id="room-walk-joystick"><span data-joystick-knob></span></div>
    <div id="room-walk-look"></div><p id="room-walk-hint" role="status"></p></div>
    <aside id="room-panel" hidden></aside>`;
  const stage = document.querySelector<HTMLElement>('#room-stage')!;
  const canvas = stage.querySelector('canvas')!;
  const joystick = stage.querySelector<HTMLElement>('#room-walk-joystick')!;
  const look = stage.querySelector<HTMLElement>('#room-walk-look')!;
  const hint = stage.querySelector<HTMLElement>('#room-walk-hint')!;
  const status = stage.querySelector<HTMLElement>('#room-walk-status')!;
  for (const element of [canvas, joystick, look]) {
    element.setPointerCapture = vi.fn();
    element.releasePointerCapture = vi.fn();
  }
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 600));
  vi.spyOn(joystick, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 80, 80));
  const camera = new PerspectiveCamera(52, 1, 0.08, 90);
  const doors = new Group();
  const onExit = vi.fn();
  const onSelect = vi.fn<(id: string) => void>();
  const pick = vi.fn<() => string | null>().mockReturnValue(null);
  const wake = vi.fn();
  const controller = createWalk({
    stage, canvas, camera, reduced, quality: { shadows: false, pixelRatioMax: 1.5 }, onExit, onSelect, pick, reach: 3.5,
  }, { doors, wake });
  cleanups.push(controller.dispose);
  controller.enter(from);
  return { controller, stage, canvas, joystick, look, hint, status, camera, doors, onExit, onSelect, pick, wake };
}

function key(code: string, type = 'keydown', target: EventTarget = document, modifiers: KeyboardEventInit = {}) {
  const event = new KeyboardEvent(type, { code, key: code, bubbles: true, cancelable: true, ...modifiers });
  target.dispatchEvent(event);
  return event;
}

function pointer(target: HTMLElement, type: string, id: number, x: number, y: number, pointerType = 'touch') {
  const event = Object.assign(new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true }), {
    pointerId: id, pointerType,
  });
  target.dispatchEvent(event);
}

describe('Walk controller', () => {
  it.each([0, Math.PI / 2])('moves WASD forward in facing direction %s', (yaw) => {
    const obstacles = vi.spyOn(house, 'obstacleRects');
    const { controller, camera, wake } = fixture(false, { x: 0, z: 1, yaw });
    expect(camera.fov).toBe(70);
    expect(key('KeyW').defaultPrevented).toBe(true);
    expect(wake).toHaveBeenCalled();
    expect(controller.update(200)).toBe(true);
    expect(controller.position().x).toBeCloseTo(-0.36 * Math.sin(yaw));
    expect(controller.position().z).toBeCloseTo(1 - 0.36 * Math.cos(yaw));
    expect(camera.position.y).not.toBe(1.55);
    key('KeyW', 'keyup');
    controller.update(200);
    expect(obstacles).toHaveBeenCalledOnce();
  });

  it('maps joystick magnitude to speed and releases capture on pointercancel', () => {
    const { controller, joystick } = fixture(true);
    pointer(joystick, 'pointerdown', 2, 40, 40);
    pointer(joystick, 'pointermove', 2, 40, 20);
    controller.update(200);
    const moved = controller.position();
    expect(moved.x).toBeCloseTo(0);
    expect(moved.z).toBeCloseTo(0.82);
    pointer(joystick, 'pointercancel', 2, 40, 20);
    expect(joystick.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(2);
    controller.update(200);
    expect(controller.position()).toEqual(moved);
  });

  it('moves and looks with two simultaneous captured pointers', () => {
    const { controller, joystick, look, onSelect } = fixture(true);
    pointer(joystick, 'pointerdown', 11, 40, 40);
    pointer(joystick, 'pointermove', 11, 40, 0);
    pointer(look, 'pointerdown', 22, 220, 180);
    pointer(look, 'pointermove', 22, 270, 180);
    controller.update(200);
    expect(joystick.setPointerCapture).toHaveBeenCalledWith(11);
    expect(look.setPointerCapture).toHaveBeenCalledWith(22);
    expect(controller.position().yaw).toBeLessThan(0);
    expect(controller.position().x).toBeGreaterThan(0);
    expect(controller.position().z).toBeLessThan(1);
    pointer(look, 'pointerup', 22, 270, 180);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('releases both gestures on viewport resize and uses the actual point for a Look-zone tap', () => {
    const { controller, joystick, look, pick, onSelect } = fixture(true);
    pointer(joystick, 'pointerdown', 11, 40, 40);
    pointer(joystick, 'pointermove', 11, 40, 0);
    pointer(look, 'pointerdown', 22, 260, 310);
    window.dispatchEvent(new Event('resize'));
    expect(joystick.releasePointerCapture).toHaveBeenCalledWith(11);
    expect(look.releasePointerCapture).toHaveBeenCalledWith(22);
    controller.update(200);
    expect(controller.position().z).toBe(1);
    pick.mockReturnValue('theme-lamp');
    pointer(look, 'pointerdown', 33, 320, 251);
    pointer(look, 'pointerup', 33, 320, 251);
    expect(pick).toHaveBeenLastCalledWith(320, 251);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('theme-lamp');
  });

  it.each(['touch', 'pen'])('blocks only the click from a %s tap that opened the Walk panel', (pointerType) => {
    const { look, onSelect, pick } = fixture(true, { x: 1.5, z: -5.5, yaw: 0 });
    const panel = document.querySelector<HTMLElement>('#room-panel')!;
    const link = document.createElement('a');
    link.href = '/';
    panel.append(link);
    const activate = vi.fn((event: Event) => event.preventDefault());
    link.addEventListener('click', activate);
    pick.mockReturnValue('cv');
    onSelect.mockImplementation(() => { panel.hidden = false; });

    pointer(look, 'pointerdown', 33, 320, 251, pointerType);
    pointer(look, 'pointerup', 33, 320, 251, pointerType);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('cv');
    expect(panel.hidden).toBe(false);

    const click = (type: string, id: number, detail = 1) => {
      const event = Object.assign(new MouseEvent('click', { clientX: 320, clientY: 251, detail, cancelable: true, bubbles: true }), {
        pointerType: type, pointerId: id,
      });
      link.dispatchEvent(event);
      return event;
    };
    click('mouse', 1);
    click('', -1, 0);
    click(pointerType, 34);
    expect(activate).toHaveBeenCalledTimes(3);
    const generated = click(pointerType, 33);
    expect(generated.defaultPrevented).toBe(true);
    expect(activate).toHaveBeenCalledTimes(3);
    click(pointerType, 33);
    expect(activate).toHaveBeenCalledTimes(4);
  });

  it('selects a visible object within reach, but shows Get closer for a distant one', () => {
    const { controller, stage, canvas, onSelect, pick, hint } = fixture(true);
    expect(hint.getAttribute('role')).toBe('status');
    expect(hint.hidden).toBe(false);
    pick.mockReturnValue('duck');
    pointer(canvas, 'pointerdown', 1, 200, 300, 'mouse');
    pointer(canvas, 'pointerup', 1, 200, 300, 'mouse');
    expect(onSelect).not.toHaveBeenCalled();
    expect(hint.hidden).toBe(false);
    expect(hint.textContent).toBe('Get closer');

    pick.mockReturnValue('theme-lamp');
    const overview = stage.querySelector('button')!;
    overview.focus();
    expect(key('Enter', 'keydown', overview).defaultPrevented).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();
    stage.focus();
    expect(document.activeElement).toBe(stage);
    expect(key('Enter', 'keydown', stage).defaultPrevented).toBe(true);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('theme-lamp');
    expect(hint.hidden).toBe(false);
    expect(hint.textContent).toBe('');
    controller.setInputEnabled(false);
    key('Enter', 'keydown', stage);
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('shows keyboard controls once and clears the hint on the first movement input', () => {
    const { controller, status } = fixture(true);
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent).toBe('WASD or arrows to move, drag to look, Esc for Overview');
    const changes = new MutationObserver(() => {});
    changes.observe(status, { childList: true });
    try {
      controller.update(600);
      expect(changes.takeRecords()).toHaveLength(0);
      key('KeyW');
      expect(status.textContent).toBe('');
      expect(changes.takeRecords()).toHaveLength(1);
      key('KeyW');
      expect(changes.takeRecords()).toHaveLength(0);
    } finally { changes.disconnect(); }
  });

  it('times out touch instructions after eight seconds and clears the timer on dispose', () => {
    vi.useFakeTimers();
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query === '(pointer: coarse)',
    }) as MediaQueryList);
    try {
      const first = fixture(true);
      expect(first.status.textContent).toBe('Drag the pad to move, swipe to look');
      vi.advanceTimersByTime(7_999);
      expect(first.status.textContent).toBe('Drag the pad to move, swipe to look');
      vi.advanceTimersByTime(1);
      expect(first.status.textContent).toBe('');
      first.controller.dispose();
      const second = fixture(true);
      expect(vi.getTimerCount()).toBe(1);
      second.controller.dispose();
      expect(second.status.textContent).toBe('');
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it('gives Escape to game and panel before requesting exit', () => {
    const { onExit } = fixture(true);
    const panel = document.querySelector<HTMLElement>('#room-panel')!;
    document.body.classList.add('cr-game-open');
    expect(key('Escape').defaultPrevented).toBe(false);
    document.body.classList.remove('cr-game-open');
    panel.hidden = false;
    expect(key('Escape').defaultPrevented).toBe(false);
    expect(onExit).not.toHaveBeenCalled();
    panel.hidden = true;
    expect(key('Escape').defaultPrevented).toBe(true);
    expect(onExit).toHaveBeenCalledOnce();
  });

  it.each([false, true])('opens doors over 400 ms or instantly for reduced=%s', (reduced) => {
    const { controller, camera, doors } = fixture(reduced, { x: 0, z: -1.25, yaw: 0 });
    const north = doors.getObjectByName('door-duckcy') as Mesh;
    expect(north).toBeInstanceOf(Mesh);
    if (!reduced) {
      expect(north.position.x).toBeCloseTo(0);
      controller.update(200);
      expect(north.position.x).toBeCloseTo(0.6);
    }
    controller.update(200);
    expect(north.position.x).toBeCloseTo(1.2);
    if (reduced) {
      key('KeyW');
      controller.update(100);
      expect(camera.position.y).toBe(1.55);
    }
    const dispose = vi.spyOn(north.geometry, 'dispose');
    controller.dispose();
    expect(doors.children).toHaveLength(0);
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('keeps the hitbox at the closed door and walks through once open', async () => {
    const { controller } = fixture(false, { x: 0, z: -0.8, yaw: 0 });
    key('KeyW');
    controller.update(1_000);
    expect(controller.position().z).toBeCloseTo(-2.125);
    controller.update(400);
    expect(house.roomOf(0, controller.position().z)).toBe('duckcy');
  });

  it('interpolates teleport yaw along the short arc and cancels on disposal', async () => {
    const start = { x: 0, z: 1, yaw: 179 * Math.PI / 180 };
    const { controller } = fixture(false, start);
    const flight = controller.teleport({ x: 0, z: 0, yaw: -start.yaw }, true);
    controller.update(300);
    expect(Math.abs(controller.position().yaw)).toBeCloseTo(Math.PI);
    expect(controller.position().z).toBeCloseTo(0.5);
    controller.dispose();
    await flight;
    expect(controller.update(300)).toBe(false);
  });

  it('lands exactly at the animated destination across a wall', async () => {
    const { controller, camera } = fixture(false, { x: 0, z: 1, yaw: 0 });
    const destination = house.doorPoint('skills');
    const flight = controller.teleport(destination, true);
    controller.update(300);
    expect(controller.position()).not.toEqual(destination);
    controller.update(300);
    await flight;
    expect(controller.position()).toEqual(destination);
    expect(camera.position.toArray()).toEqual([destination.x, 1.55, destination.z]);
  });

  it('eases the look pitch toward an object and retains it on door teleports', async () => {
    const { controller, camera } = fixture();
    const target = { x: 0, z: 0.5, yaw: 0 };
    const centre = new Vector3(0, 0.6, -0.9);
    const flight = controller.teleport(target, true, centre);
    controller.update(300);
    const halfwayPitch = camera.rotation.x;
    expect(halfwayPitch).toBeLessThan(0);
    controller.update(300);
    await flight;
    expect(camera.rotation.x).toBeLessThan(halfwayPitch);
    expect(controller.position()).toEqual(target);
    expect(centre.clone().project(camera).y).toBeGreaterThan(0.15);
    const arrivalPitch = camera.rotation.x;
    const roomFlight = controller.teleport(house.doorPoint('skills'), true);
    controller.update(300);
    expect(camera.rotation.x).toBe(arrivalPitch);
    controller.update(300);
    await roomFlight;
    await controller.teleport(house.doorPoint('hall'), false);
    expect(camera.rotation.x).toBe(arrivalPitch);
  });

  it('limits the object aim pitch even when the camera teleports without animation', async () => {
    const { controller, camera } = fixture(true);
    await controller.teleport({ x: 0, z: 1, yaw: 0 }, false, new Vector3(0, -100, 0.9));
    expect(camera.rotation.x).toBeCloseTo(-Math.PI / 2 + 0.12);
  });

  it('rejects movement, selection and look input during a teleport', async () => {
    const { controller, canvas, onSelect, pick } = fixture(false);
    pick.mockReturnValue('theme-lamp');
    const target = { x: 0, z: 0, yaw: 0 };
    const flight = controller.teleport(target, true);
    expect(key('KeyW').defaultPrevented).toBe(false);
    expect(key('Enter').defaultPrevented).toBe(false);
    pointer(canvas, 'pointerdown', 2, 150, 150);
    pointer(canvas, 'pointerup', 2, 150, 150);
    expect(onSelect).not.toHaveBeenCalled();
    controller.update(600);
    await flight;
    controller.update(100);
    expect(controller.position()).toEqual(target);
  });

  it('releases held keys and both pointers when input is disabled', () => {
    const { controller, joystick, look } = fixture(true);
    key('KeyW');
    pointer(joystick, 'pointerdown', 11, 40, 0);
    pointer(look, 'pointerdown', 22, 200, 180);
    const before = controller.position();
    controller.setInputEnabled(false);
    expect(joystick.releasePointerCapture).toHaveBeenCalledWith(11);
    expect(look.releasePointerCapture).toHaveBeenCalledWith(22);
    controller.setInputEnabled(true);
    controller.update(100);
    expect(controller.position()).toEqual(before);
  });

  it.each(['input', 'textarea', 'select', 'editable'])('ignores Walk commands from %s', (tag) => {
    const { controller, onExit, onSelect, pick } = fixture(true);
    pick.mockReturnValue('theme-lamp');
    const field = document.createElement(tag === 'editable' ? 'div' : tag);
    if (tag === 'editable') field.setAttribute('contenteditable', 'true');
    document.body.append(field);
    for (const code of ['KeyW', 'Escape', 'Enter']) expect(key(code, 'keydown', field).defaultPrevented).toBe(false);
    controller.update(100);
    expect(controller.position().z).toBe(1);
    expect(onExit).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it.each(['ctrlKey', 'altKey', 'metaKey'] as const)('ignores shortcuts with %s held', (modifier) => {
    const { controller, onExit, onSelect, pick } = fixture(true);
    pick.mockReturnValue('theme-lamp');
    for (const code of ['KeyW', 'Escape', 'Enter']) {
      expect(key(code, 'keydown', document, { [modifier]: true }).defaultPrevented).toBe(false);
    }
    controller.update(100);
    expect(controller.position().z).toBe(1);
    expect(onExit).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it.each([['KeyQ', 0.36], ['KeyE', -0.36]] as const)('turns %s in the expected direction', (code, yaw) => {
    const { controller } = fixture(true);
    key(code);
    controller.update(200);
    expect(controller.position()).toEqual({ x: 0, z: 1, yaw: expect.closeTo(yaw) });
  });

  it('normalizes diagonal walking speed', () => {
    const { controller } = fixture(true);
    key('KeyW');
    key('KeyD');
    controller.update(200);
    const { x, z } = controller.position();
    expect(x).toBeCloseTo(0.36 / Math.SQRT2);
    expect(1 - z).toBeCloseTo(x);
  });

  it('clamps large finite frame intervals to one second', () => {
    const { controller } = fixture(true);
    key('KeyQ');
    controller.update(10_000);
    expect(controller.position().yaw).toBeCloseTo(1.8);
  });

  it.each([NaN, Infinity, -Infinity])('ignores non-finite frame interval %s', (dt) => {
    const { controller, camera, doors, pick } = fixture(false, { x: 0, z: -1.25, yaw: 0 });
    const door = doors.getObjectByName('door-duckcy')!;
    const start = camera.position.clone();
    key('KeyQ');
    expect(controller.update(dt)).toBe(false);
    expect(camera.position.equals(start)).toBe(true);
    expect(controller.position().yaw).toBe(0);
    expect(door.position.x).toBe(0);
    expect(pick).not.toHaveBeenCalled();
    controller.update(200);
    expect(door.position.x).toBeCloseTo(0.6);
  });

  it('clears held input when the document becomes hidden', () => {
    const { controller, look } = fixture(true);
    const visibility = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    key('KeyW');
    pointer(look, 'pointerdown', 22, 200, 180);
    visibility.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    visibility.mockReturnValue(false);
    controller.update(100);
    expect(look.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(22);
    expect(controller.position().z).toBe(1);
  });

  it('returns to eye height when walking stops', () => {
    const { controller, camera } = fixture();
    key('KeyW');
    controller.update(100);
    expect(camera.position.y).not.toBe(1.55);
    key('KeyW', 'keyup');
    controller.update(100);
    expect(camera.position.y).toBe(1.55);
  });

  it('releases the captured look gesture on pointerup', () => {
    const { controller, look } = fixture(true);
    pointer(look, 'pointerdown', 22, 200, 180);
    pointer(look, 'pointermove', 22, 240, 180);
    pointer(look, 'pointerup', 22, 240, 180);
    expect(look.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(22);
    const { yaw } = controller.position();
    pointer(look, 'pointermove', 22, 280, 180);
    expect(controller.position().yaw).toBe(yaw);
  });

  it('throttles stationary crosshair checks, checks new aim immediately and refreshes bounds on resize', () => {
    const { controller, canvas, pick } = fixture(true);
    const rect = vi.mocked(canvas.getBoundingClientRect);
    key('KeyQ');
    for (let frame = 0; frame < 10; frame++) controller.update(10);
    expect(pick).toHaveBeenCalledExactlyOnceWith(200, 300);
    controller.update(10);
    expect(pick).toHaveBeenCalledTimes(2);
    expect(rect).toHaveBeenCalledOnce();

    pointer(canvas, 'pointermove', 1, 110, 120);
    controller.update(10);
    expect(pick).toHaveBeenLastCalledWith(110, 120);
    rect.mockReturnValue(new DOMRect(10, 20, 200, 100));
    window.dispatchEvent(new Event('resize'));
    controller.update(10);
    expect(rect).toHaveBeenCalledTimes(2);
    expect(pick).toHaveBeenLastCalledWith(110, 70);
  });

  it('blocks open dialogs added after Walk starts without querying on every frame', () => {
    const { controller } = fixture(true);
    const query = vi.spyOn(document, 'querySelector');
    const dialog = document.createElement('dialog');
    key('KeyW');
    document.body.append(dialog);
    dialog.open = true;
    controller.update(100);
    expect(controller.position().z).toBe(1);
    dialog.remove();
    controller.update(100);
    expect(controller.position().z).toBeCloseTo(0.82);
    expect(query).not.toHaveBeenCalled();
  });

  it('releases pointers and removes keyboard input when disposed', () => {
    const { controller, joystick, look, camera, onExit } = fixture(true);
    pointer(joystick, 'pointerdown', 11, 40, 40);
    pointer(look, 'pointerdown', 22, 230, 100);
    controller.dispose();
    expect(joystick.releasePointerCapture).toHaveBeenCalledWith(11);
    expect(look.releasePointerCapture).toHaveBeenCalledWith(22);
    expect(key('KeyW').defaultPrevented).toBe(false);
    key('Escape');
    expect(onExit).not.toHaveBeenCalled();
    expect(camera.getWorldDirection(new Vector3()).z).toBeCloseTo(-1);
    expect(camera.fov).toBe(52);
  });
});
