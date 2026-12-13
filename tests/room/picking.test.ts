import { Box3, BoxGeometry, Group, Mesh, MeshStandardMaterial, Object3D, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { HOUSE } from '../../src/room/house';
import { createPicker, createRoomHitTest, idFromObject } from '../../src/room/picking';
import { createScene, disposeScene, highlightRoomObject } from '../../src/room/scene';
import { themeScene } from '../../src/room/theme-scene';

describe('room picking', () => {
  it('finds the nearest room id through nested groups', () => {
    const root = new Group();
    const group = new Group();
    const object = new Object3D();
    root.userData.roomId = 'duck';
    root.add(group);
    group.add(object);

    expect(idFromObject(object)).toBe('duck');
    group.userData.roomId = 'arcade';
    expect(idFromObject(object)).toBe('arcade');
    expect(idFromObject(new Object3D())).toBeNull();
  });

  it.each([
    { depths: [0.075, 0.98], expected: 'prop-2' },
    { depths: [0.09, 0.98], expected: 'prop-1' },
    { depths: [0.075, 1.05], expected: null },
  ])('only hits props inside the camera depth range at depths $depths', ({ depths, expected }) => {
    const camera = new PerspectiveCamera(70, 1, 0.08, 1);
    const geometry = new BoxGeometry(0.01, 0.01, 0.004);
    const material = new MeshStandardMaterial();
    const roots = depths.map((depth, index) => {
      const mesh = new Mesh(geometry, material);
      mesh.position.set(depth / 2, 0, -depth);
      mesh.userData.roomId = `prop-${index + 1}`;
      mesh.updateMatrixWorld();
      return mesh;
    });
    const rect = new DOMRect(0, 0, 400, 400);
    const projected = roots[0].position.clone().project(camera);
    try {
      expect(createRoomHitTest(camera, roots)(rect, (projected.x + 1) * rect.width / 2, rect.height / 2)).toBe(expected);
    } finally {
      geometry.dispose();
      material.dispose();
    }
  });

  function setup(canPick?: (event: PointerEvent) => boolean) {
    const canvas = document.createElement('canvas');
    const object = new Object3D();
    object.userData.roomId = 'duck';
    const raycast = vi.fn<() => Object3D | null>(() => object);
    const onSelect = vi.fn();
    const onHover = vi.fn();
    const onMiss = vi.fn();
    const picker = createPicker({
      canvas, camera: new PerspectiveCamera(), roots: [object], raycast, canPick, onSelect, onHover, onMiss,
    });
    const pointer = (type: string, x: number, time: number, pointerType = 'mouse', { id = 1, primary = true, button = 0 } = {}) => {
      const event = new MouseEvent(type, { clientX: x, clientY: 20, button, cancelable: true });
      Object.defineProperties(event, {
        pointerId: { value: id }, isPrimary: { value: primary }, pointerType: { value: pointerType }, timeStamp: { value: time },
      });
      canvas.dispatchEvent(event);
      return event;
    };
    return { canvas, picker, pointer, onSelect, onHover, onMiss, raycast };
  }

  it('selects on a short mouse click and a touch tap, even at the inclusive limits', () => {
    const { picker, pointer, onSelect } = setup();
    pointer('pointerdown', 20, 0);
    pointer('pointerup', 25, 250);
    pointer('pointerdown', 20, 300, 'touch');
    pointer('pointerup', 20, 350, 'touch');

    expect(onSelect.mock.calls).toEqual([['duck'], ['duck']]);
    picker.dispose();
  });

  it('suppresses compatibility mouse focus only for a touch that can select', () => {
    const canPick = vi.fn(() => false);
    const { picker, pointer, onSelect } = setup(canPick);
    try {
      expect(pointer('pointerdown', 20, 0, 'touch').defaultPrevented).toBe(false);
      canPick.mockReturnValue(true);
      pointer('pointerup', 20, 30, 'touch');
      expect(onSelect).not.toHaveBeenCalled();

      const touch = pointer('pointerdown', 20, 100, 'touch');
      pointer('pointerup', 20, 130, 'touch');
      expect(onSelect).toHaveBeenCalledExactlyOnceWith('duck');
      expect(touch.defaultPrevented).toBe(true);
      expect(pointer('pointerdown', 20, 200).defaultPrevented).toBe(false);
    } finally {
      picker.dispose();
    }
  });

  it('stops retargeted compatibility clicks until expiry or a fresh touch', () => {
    vi.useFakeTimers();
    const { canvas, picker, pointer, onSelect } = setup();
    document.body.append(canvas);
    const link = document.createElement('a');
    link.href = '/';
    const activate = vi.fn((event: Event) => event.preventDefault());
    link.addEventListener('click', activate);
    onSelect.mockImplementation(() => document.body.append(link));
    const click = () => {
      const event = new MouseEvent('click', { clientX: 20, clientY: 20, detail: 1, bubbles: true, cancelable: true });
      Object.defineProperty(event, 'sourceCapabilities', { value: { firesTouchEvents: true } });
      link.dispatchEvent(event);
      return event;
    };
    try {
      pointer('pointerdown', 20, 10, 'touch');
      pointer('pointerup', 20, 40, 'touch');
      expect(onSelect).toHaveBeenCalledExactlyOnceWith('duck');
      expect(click().defaultPrevented).toBe(true);
      expect(activate).not.toHaveBeenCalled();

      pointer('pointerdown', 20, 50, 'touch');
      pointer('pointerup', 20, 80, 'touch');
      vi.advanceTimersByTime(401);
      click();
      expect(activate).toHaveBeenCalledOnce();

      pointer('pointerdown', 20, 90, 'touch');
      pointer('pointerup', 20, 120, 'touch');
      link.dispatchEvent(Object.assign(new MouseEvent('pointerdown', { bubbles: true }), {
        pointerType: 'touch', pointerId: 21,
      }));
      click();
      expect(activate).toHaveBeenCalledTimes(2);
    } finally {
      picker.dispose();
      canvas.remove();
      link.remove();
      vi.useRealTimers();
    }
  });

  it('lets a retargeted click through after 400 ms even when the timeout is still queued', () => {
    const now = vi.spyOn(window.performance, 'now').mockReturnValue(100);
    const timer = vi.spyOn(window, 'setTimeout').mockReturnValue(17);
    const cancel = vi.spyOn(window, 'clearTimeout').mockImplementation(() => {});
    const { canvas, picker, pointer, onSelect } = setup();
    document.body.append(canvas);
    const link = document.createElement('a');
    link.href = '/';
    const activate = vi.fn((event: Event) => event.preventDefault());
    link.addEventListener('click', activate);
    onSelect.mockImplementation(() => document.body.append(link));
    try {
      pointer('pointerdown', 20, 80, 'touch');
      pointer('pointerup', 20, 100, 'touch');
      expect(onSelect).toHaveBeenCalledExactlyOnceWith('duck');
      expect(timer).toHaveBeenCalledWith(expect.any(Function), 400);

      now.mockReturnValue(501);
      const click = Object.assign(new MouseEvent('click', { clientX: 20, clientY: 20, detail: 1, bubbles: true, cancelable: true }), {
        pointerId: 1, pointerType: 'touch',
      });
      link.dispatchEvent(click);
      expect(activate).toHaveBeenCalledOnce();
      expect(cancel).toHaveBeenCalledWith(17);
    } finally {
      picker.dispose();
      canvas.remove();
      link.remove();
      vi.restoreAllMocks();
    }
  });

  it('rejects a drag, a drag back to the origin, a long press, and a cancelled tap', () => {
    const { picker, pointer, onSelect, onMiss } = setup();
    pointer('pointerdown', 20, 0);
    pointer('pointerup', 26, 50);
    pointer('pointerdown', 20, 100);
    pointer('pointermove', 26, 120);
    pointer('pointerup', 20, 150);
    pointer('pointerdown', 20, 200);
    pointer('pointerup', 20, 451);
    pointer('pointerdown', 20, 600);
    pointer('pointercancel', 20, 610);
    pointer('pointerup', 20, 620);

    expect(onSelect).not.toHaveBeenCalled();
    expect(onMiss).not.toHaveBeenCalled();
    picker.dispose();
  });

  it.each([
    { moved: true, secondFirst: true },
    { moved: true, secondFirst: false },
    { moved: false, secondFirst: true },
    { moved: false, secondFirst: false },
  ])('rejects a two-finger gesture (moved: $moved, second lifted first: $secondFirst)', ({ moved, secondFirst }) => {
    const { picker, pointer, onSelect, onMiss } = setup();
    const second = { id: 2, primary: false };
    pointer('pointerdown', 20, 0, 'touch');
    pointer('pointerdown', 40, 10, 'touch', second);
    const secondX = moved ? 90 : 40;
    if (moved) pointer('pointermove', secondX, 20, 'touch', second);
    if (secondFirst) {
      pointer('pointerup', secondX, 30, 'touch', second);
      pointer('pointerup', 20, 40, 'touch');
    } else {
      pointer('pointerup', 20, 30, 'touch');
      pointer('pointerup', secondX, 40, 'touch', second);
    }
    expect(onSelect).not.toHaveBeenCalled();
    expect(onMiss).not.toHaveBeenCalled();

    pointer('pointerdown', 20, 50, 'touch');
    pointer('pointerup', 20, 60, 'touch');
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('duck');
    picker.dispose();
  });

  it.each([1, 2])('ignores mouse button %i and a standalone non-primary touch', (button) => {
    const { picker, pointer, onSelect, onMiss } = setup();
    pointer('pointerdown', 20, 0, 'mouse', { button });
    pointer('pointerup', 20, 10, 'mouse', { button });
    pointer('pointerdown', 20, 20, 'touch', { id: 2, primary: false });
    pointer('pointerup', 20, 30, 'touch', { id: 2, primary: false });
    expect(onSelect).not.toHaveBeenCalled();
    expect(onMiss).not.toHaveBeenCalled();
    picker.dispose();
  });

  it.each(['pointercancel', 'lostpointercapture', 'webglcontextlost'])('clears the tap candidate on %s', (event) => {
    const { canvas, picker, pointer, onSelect, onMiss } = setup();
    pointer('pointerdown', 20, 0, 'touch');
    if (event === 'webglcontextlost') canvas.dispatchEvent(new Event(event));
    else pointer(event, 20, 10, 'touch');
    pointer('pointerup', 20, 20, 'touch');
    expect(onSelect).not.toHaveBeenCalled();
    expect(onMiss).not.toHaveBeenCalled();

    pointer('pointerdown', 20, 30, 'touch');
    pointer('pointerup', 20, 40, 'touch');
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('duck');
    picker.dispose();
  });

  it('reports hover transitions and empty clicks and removes listeners on dispose', () => {
    const { picker, pointer, onHover, onSelect, onMiss, raycast } = setup();
    pointer('pointermove', 20, 0);
    pointer('pointermove', 21, 1);
    pointer('pointerleave', 21, 2);
    expect(onHover.mock.calls).toEqual([['duck'], [null]]);

    raycast.mockReturnValue(null);
    pointer('pointerdown', 20, 20);
    pointer('pointerup', 20, 30);
    expect(onMiss).toHaveBeenCalledTimes(1);

    picker.dispose();
    pointer('pointermove', 20, 40);
    pointer('pointerdown', 20, 50);
    pointer('pointerup', 20, 60);
    expect(onHover).toHaveBeenCalledTimes(2);
    expect(onMiss).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it.each([352, 1100])('picks every real prop at its projected centre on a %i px wide canvas', (width) => {
    const { camera, scene, objects, occluders } = createScene({ quality: { pixelRatioMax: 1.5, shadows: false }, theme: themeScene('dark') });
    const canvas = document.createElement('canvas');
    const rect = new DOMRect(20, 60, width, 550);
    canvas.getBoundingClientRect = () => rect;
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    const { minX, maxX, minZ, maxZ } = HOUSE.bounds;
    camera.position.set(0, Math.hypot(maxX - minX, maxZ - minZ), 0.1);
    camera.lookAt(0, 0, 0);
    camera.aspect = rect.width / rect.height;
    camera.zoom = Math.min(1, camera.aspect);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    scene.updateMatrixWorld(true);
    const onSelect = vi.fn();
    const picker = createPicker({ canvas, camera, roots: [...objects.values(), ...occluders], onSelect, onHover: vi.fn() });
    try {
      for (const [id, object] of objects) {
        const projected = new Box3().setFromObject(object).getCenter(new Vector3()).project(camera);
        const clientX = Math.round(rect.left + (projected.x + 1) * rect.width / 2);
        const clientY = Math.round(rect.top + (1 - projected.y) * rect.height / 2);
        for (const type of ['pointerdown', 'pointerup']) {
          canvas.dispatchEvent(new MouseEvent(type, { clientX, clientY, button: 0 }));
        }
        expect(onSelect, id).toHaveBeenLastCalledWith(id);
      }
      expect(onSelect).toHaveBeenCalledTimes(17);
    } finally {
      picker.dispose();
      disposeScene(scene);
    }
  });

  it('returns each room ID when a ray hits its floor', () => {
    const { camera, scene, occluders } = createScene({ quality: { pixelRatioMax: 1.5, shadows: false }, theme: themeScene('dark') });
    const rect = new DOMRect(0, 0, 400, 400);
    const hitTest = createRoomHitTest(camera, occluders);
    scene.updateMatrixWorld(true);
    try {
      for (const { id, bounds } of HOUSE.rooms) {
        const x = (bounds.minX + bounds.maxX) / 2;
        const z = (bounds.minZ + bounds.maxZ) / 2;
        camera.position.set(x, 3, z + 0.1);
        camera.lookAt(x, 0, z);
        expect(hitTest(rect, 200, 200)).toBe(id);
      }
    } finally {
      disposeScene(scene);
    }
  });

  it('restores the original emissive material after highlighting a shared mesh', () => {
    const material = new MeshStandardMaterial({ color: '#e6aa45' });
    const selected = new Mesh(undefined, material);
    const other = new Mesh(undefined, material);
    const root = new Group().add(selected);
    const restore = highlightRoomObject(root);
    const clone = selected.material;
    const dispose = vi.spyOn(clone, 'dispose');

    expect(clone).not.toBe(material);
    expect(clone.emissive.getHex()).not.toBe(material.emissive.getHex());
    expect(other.material).toBe(material);
    restore();
    expect(selected.material).toBe(material);
    expect(material.emissive.getHex()).toBe(0);
    expect(dispose).toHaveBeenCalledTimes(1);
    selected.geometry.dispose();
    other.geometry.dispose();
    material.dispose();
  });
});
