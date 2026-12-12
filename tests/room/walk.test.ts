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
  document.body.innerHTML = `<div id="room-stage"><canvas id="room-canvas"></canvas>
    <div id="room-walk-joystick"><span data-joystick-knob></span></div>
    <div id="room-walk-look"></div><p id="room-walk-hint" hidden></p></div>
    <aside id="room-panel" hidden></aside>`;
  const stage = document.querySelector<HTMLElement>('#room-stage')!;
  const canvas = stage.querySelector('canvas')!;
  const joystick = stage.querySelector<HTMLElement>('#room-walk-joystick')!;
  const look = stage.querySelector<HTMLElement>('#room-walk-look')!;
  const hint = stage.querySelector<HTMLElement>('#room-walk-hint')!;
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
  return { controller, canvas, joystick, look, hint, camera, doors, onExit, onSelect, pick, wake };
}

function key(code: string, type = 'keydown', target: EventTarget = document) {
  const event = new KeyboardEvent(type, { code, key: code, bubbles: true, cancelable: true });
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

  it('selects a visible object within reach, but shows Get closer for a distant one', () => {
    const { controller, canvas, onSelect, pick, hint } = fixture(true);
    pick.mockReturnValue('duck');
    pointer(canvas, 'pointerdown', 1, 200, 300, 'mouse');
    pointer(canvas, 'pointerup', 1, 200, 300, 'mouse');
    expect(onSelect).not.toHaveBeenCalled();
    expect(hint.hidden).toBe(false);
    expect(hint.textContent).toBe('Get closer');

    pick.mockReturnValue('theme-lamp');
    key('Enter');
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('theme-lamp');
    expect(hint.hidden).toBe(true);
    controller.setInputEnabled(false);
    key('Enter');
    expect(onSelect).toHaveBeenCalledOnce();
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
