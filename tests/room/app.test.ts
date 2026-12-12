import { Box3, BufferGeometry, Color, Material, Mesh, MeshStandardMaterial, Raycaster, Texture, Vector2, Vector3, type PerspectiveCamera, type Scene } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountRoom } from '../../src/room/app';
import * as roomCamera from '../../src/room/camera';
import { buildRoomContent } from '../../src/room/content';
import { idFromObject } from '../../src/room/picking';
import { ROOM_OBJECTS } from '../../src/room/registry';

const renderer = vi.hoisted(() => ({
  construct: vi.fn(),
  dispose: vi.fn(),
  forceContextLoss: vi.fn(),
  render: vi.fn<(scene: Scene, camera: PerspectiveCamera) => void>(),
  setAnimationLoop: vi.fn<(loop: (() => void) | null) => void>(),
  setPixelRatio: vi.fn(),
  setSize: vi.fn(),
  shadowMap: { enabled: false },
}));

vi.mock('three', async (original) => ({
  ...await original<typeof import('three')>(),
  WebGLRenderer: class {
    constructor(options: unknown) { renderer.construct(options); }
    dispose = renderer.dispose;
    forceContextLoss = renderer.forceContextLoss;
    render = renderer.render;
    setAnimationLoop = renderer.setAnimationLoop;
    setPixelRatio = renderer.setPixelRatio;
    setSize = renderer.setSize;
    shadowMap = renderer.shadowMap;
  },
}));

describe('mountRoom', () => {
  const cleanups: Array<() => void> = [];
  const loseContext = vi.fn();
  const isContextLost = vi.fn();
  let root: HTMLElement;
  let canvas: HTMLCanvasElement;
  let hidden: boolean;

  function sizeCanvas(width: number, height: number) {
    const stage = root.querySelector('#room-stage')!;
    Object.defineProperties(stage, { clientWidth: { value: width }, clientHeight: { value: height } });
    const rect = new DOMRect(0, 0, width, height);
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(rect);
    return rect;
  }

  beforeEach(() => {
    renderer.construct.mockReset();
    renderer.render.mockReset();
    document.documentElement.dataset.theme = 'dark';
    document.body.className = '';
    document.body.innerHTML = '<div id="room-root" class="room--3d"><div id="room-stage"><canvas id="room-canvas" tabindex="0"></canvas></div></div>';
    root = document.getElementById('room-root')!;
    canvas = document.querySelector('canvas')!;
    isContextLost.mockReturnValue(false);
    const gl = { getExtension: () => ({ loseContext }), isContextLost };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(gl as unknown as WebGL2RenderingContext);
    hidden = false;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    vi.spyOn(window.navigator, 'hardwareConcurrency', 'get').mockReturnValue(4);
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(3);
    history.replaceState(null, '', '/room/');
  });

  afterEach(() => {
    cleanups.splice(0).reverse().forEach((dispose) => dispose());
    delete document.documentElement.dataset.motionPreference;
    delete document.documentElement.dataset.motionState;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('uses the low-end profile, renders the first frame and reads the theme from html', async () => {
    cleanups.push((await mountRoom(root, {})).dispose);
    expect(renderer.construct).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ antialias: false, canvas }));
    expect(renderer.setPixelRatio).toHaveBeenCalledWith(1.5);
    expect(renderer.shadowMap.enabled).toBe(false);
    expect(root.dataset.roomReady).toBe('true');
    expect(window).not.toHaveProperty('__room');

    const scene = renderer.render.mock.calls[0][0];
    expect((scene.background as Color).getHexString()).toBe('05070f');
    document.documentElement.dataset.theme = 'ocean';
    document.dispatchEvent(new CustomEvent('portfolio:themechange', { detail: { theme: 'sunset' } }));
    expect((scene.background as Color).getHexString()).toBe('020b18');
  });

  it('pauses for either blocker, resumes after both clear, and cleans up on context loss', async () => {
    history.replaceState(null, '', '/room/?room-test');
    sizeCanvas(412, 915);
    cleanups.push((await mountRoom(root, {})).dispose);
    const hook = window.__room!;
    expect(hook.frames()).toBe(1);
    expect(hook.screenPoint('duck')).toEqual({ x: expect.any(Number), y: expect.any(Number) });
    const loop = renderer.setAnimationLoop.mock.lastCall![0]!;
    loop();
    expect(hook.frames()).toBe(2);

    document.body.classList.add('cr-game-open');
    await Promise.resolve();
    expect(renderer.setAnimationLoop).toHaveBeenLastCalledWith(null);
    loop();
    expect(hook.frames()).toBe(2);

    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    document.body.classList.remove('cr-game-open');
    await Promise.resolve();
    expect(renderer.setAnimationLoop).toHaveBeenLastCalledWith(null);

    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(renderer.setAnimationLoop).toHaveBeenLastCalledWith(expect.any(Function));
    renderer.setAnimationLoop.mock.lastCall![0]!();
    expect(hook.frames()).toBe(3);

    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    expect(root.dataset.roomReady).toBeUndefined();
    expect(root.classList.contains('room--3d')).toBe(false);
    expect(root.querySelector<HTMLElement>('#room-stage')?.hidden).toBe(true);
    expect(renderer.dispose).toHaveBeenCalledTimes(1);
    expect(window).not.toHaveProperty('__room');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(renderer.setAnimationLoop).toHaveBeenLastCalledWith(null);
  });

  it.each([[1440, 1000], [412, 915]])('projects a hittable screen point for every object on a %i × %i canvas', async (width, height) => {
    history.replaceState(null, '', '/room/?room-test');
    document.documentElement.dataset.motionPreference = 'paused';
    const rect = sizeCanvas(width, height);
    const createRig = vi.spyOn(roomCamera, 'createCameraRig');
    cleanups.push((await mountRoom(root, {})).dispose);
    const { flyTo } = createRig.mock.results[0].value as roomCamera.CameraRig;
    const [scene, camera] = renderer.render.mock.lastCall!;
    const hook = window.__room!;
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    const roots = scene.children;
    const ray = new Raycaster();
    const firstHit = (x: number, y: number) => {
      const point = new Vector2((x - rect.left) / width * 2 - 1, 1 - (y - rect.top) / height * 2);
      ray.setFromCamera(point, camera);
      const hit = ray.intersectObjects(roots, true)[0]?.object;
      return hit ? idFromObject(hit) : null;
    };

    const failuresForView = () => ROOM_OBJECTS.flatMap(({ id }) => {
      const point = hook.screenPoint(id);
      if (!point) return [{ id, hit: null }];
      const hit = firstHit(point.x, point.y);
      const pixelHit = firstHit(Math.floor(point.x), Math.floor(point.y));
      const roundedHit = firstHit(Math.round(point.x), Math.round(point.y));
      const hookHit = hook.firstHitAt(point.x, point.y);
      return hit === id && pixelHit === id && roundedHit === id && hookHit === id
        ? [] : [{ id, hit, pixelHit, roundedHit, hookHit }];
    });
    const duckCentre = new Box3().setFromObject(scene.getObjectByName('duck')!).getCenter(new Vector3()).project(camera);
    expect(hook.screenPoint('duck')).toEqual({ x: (duckCentre.x + 1) * width / 2, y: (1 - duckCentre.y) * height / 2 });
    expect(failuresForView(), 'overview').toEqual([]);

    camera.position.set(-2.8 * Math.sin(Math.PI / 3), 6.8, 1.4);
    camera.lookAt(0, 0.25, 0);
    camera.updateMatrixWorld(true);
    expect(failuresForView(), 'oblique view with overlapping props').toEqual([]);

    camera.rotateY(Math.PI);
    camera.updateMatrixWorld(true);
    expect(hook.screenPoint('duck')).toBeNull();

    for (const { id } of ROOM_OBJECTS) {
      await flyTo(null);
      await flyTo(id);
      const stopPoint = hook.screenPoint(id);
      expect(stopPoint, id).not.toBeNull();
      expect(firstHit(stopPoint!.x, stopPoint!.y), id).toBe(id);
    }
  });

  it('treats the side wall in front of UTC as empty space for both the picker and the hook', async () => {
    history.replaceState(null, '', '/room/?room-test');
    document.documentElement.dataset.motionPreference = 'paused';
    const rect = sizeCanvas(1200, 720);
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    canvas.insertAdjacentHTML('afterend', '<div id="room-hover-label" hidden></div>');
    root.insertAdjacentHTML('beforeend', `
      <ul id="room-list"><li><button type="button" data-room-id="duck">Duckcy</button></li></ul>
      <aside id="room-panel" hidden><h2 id="room-panel-title" tabindex="-1"></h2>
        <button id="room-panel-close" type="button">Close</button><div id="room-panel-body"></div>
        <div id="room-panel-links"></div><div id="room-game-slot" hidden></div>
      </aside>`);
    const createRig = vi.spyOn(roomCamera, 'createCameraRig');
    cleanups.push((await mountRoom(root, buildRoomContent())).dispose);
    const { controls, flyTo } = createRig.mock.results[0].value as roomCamera.CameraRig;
    const [scene, camera] = renderer.render.mock.lastCall!;
    const hook = window.__room!;
    scene.updateMatrixWorld(true);
    const sendPointer = (type: string, { x, y }: { x: number; y: number }) => {
      const event = new MouseEvent(type, { clientX: x, clientY: y, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      canvas.dispatchEvent(event);
    };
    const overviewPoint = hook.screenPoint('exp-utc')!;
    sendPointer('pointermove', overviewPoint);
    const label = root.querySelector<HTMLElement>('#room-hover-label')!;
    expect(label.hidden).toBe(false);

    const viewFromTheSide = () => {
      controls.rotateLeft(-Math.PI / 2);
      controls.rotateUp(-Math.PI / 2);
      camera.updateMatrixWorld(true);
      expect(controls.getAzimuthalAngle()).toBeCloseTo(Math.PI / 2);
      expect(controls.getPolarAngle()).toBeCloseTo(controls.maxPolarAngle);
    };
    viewFromTheSide();

    const centre = new Box3().setFromObject(scene.getObjectByName('exp-utc')!).getCenter(new Vector3()).project(camera);
    const blocked = { x: Math.round((centre.x + 1) * rect.width / 2), y: Math.round((1 - centre.y) * rect.height / 2) };
    const ray = new Raycaster();
    const trace = (x: number, y: number) => {
      ray.setFromCamera(new Vector2(x / rect.width * 2 - 1, 1 - y / rect.height * 2), camera);
      return ray.intersectObjects(scene.children, true)[0];
    };
    const wallHit = trace(blocked.x, blocked.y);
    expect(wallHit.point.x).toBeCloseTo(3.12);
    expect(idFromObject(wallHit.object)).toBeNull();
    const wallDepth = -wallHit.point.clone().applyMatrix4(camera.matrixWorldInverse).z;
    expect(wallDepth).toBeGreaterThan(camera.near);
    expect(wallDepth).toBeLessThan(camera.far);
    expect.soft(hook.firstHitAt(blocked.x, blocked.y)).toBeNull();
    const point = hook.screenPoint('exp-utc');
    if (point) expect.soft(idFromObject(trace(point.x, point.y).object)).toBe('exp-utc');
    sendPointer('pointermove', blocked);
    expect.soft(label.hidden).toBe(true);

    const clickWall = () => {
      for (const type of ['pointerdown', 'pointerup']) sendPointer(type, blocked);
    };
    clickWall();
    const panel = root.querySelector<HTMLElement>('#room-panel')!;
    expect.soft(panel.hidden).toBe(true);

    root.querySelector<HTMLButtonElement>('[data-room-id="duck"]')!.click();
    expect(panel.hidden).toBe(false);
    await flyTo(null);
    viewFromTheSide();
    clickWall();
    expect(panel.hidden).toBe(true);
  });

  it.each([
    { pose: 'reviewer pose', position: [3.14, 0.9, 0], target: [2.19, 0.8, 0], offAxis: false },
    { pose: 'higher and forward', position: [3.14, 1.05, 0.22], target: [2.19, 0.8, 0], offAxis: false },
    { pose: 'lower and back', position: [3.17, 0.84, -0.27], target: [2.22, 0.65, -0.32], offAxis: false },
    { pose: 'near-plane edge off axis', position: [3.194, 0.9, -0.45], target: [2.23, 0.8, -0.48], offAxis: true },
  ])('picks UTC through a near-clipped wall at the $pose', async ({ position, target, offAxis }) => {
    history.replaceState(null, '', '/room/?room-test');
    document.documentElement.dataset.motionPreference = 'paused';
    const rect = sizeCanvas(1200, 720);
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    root.insertAdjacentHTML('beforeend', `
      <aside id="room-panel" hidden><h2 id="room-panel-title" tabindex="-1"></h2>
        <button id="room-panel-close" type="button">Close</button><div id="room-panel-body"></div>
        <div id="room-panel-links"></div><div id="room-game-slot" hidden></div>
      </aside>`);
    const createRig = vi.spyOn(roomCamera, 'createCameraRig');
    const content = buildRoomContent();
    cleanups.push((await mountRoom(root, content)).dispose);
    const { controls } = createRig.mock.results[0].value as roomCamera.CameraRig;
    const [scene, camera] = renderer.render.mock.lastCall!;
    camera.position.fromArray(position);
    controls.target.fromArray(target);
    controls.update();
    camera.updateMatrixWorld(true);
    scene.updateMatrixWorld(true);
    const hook = window.__room!;
    hook.cameraPose().position.forEach((value, index) => expect(value).toBeCloseTo(position[index], 6));

    const centre = new Box3().setFromObject(scene.getObjectByName('exp-utc')!).getCenter(new Vector3()).project(camera);
    const x = Math.round((centre.x + 1) * rect.width / 2);
    const y = Math.round((1 - centre.y) * rect.height / 2);
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(x / rect.width * 2 - 1, 1 - y / rect.height * 2), camera);
    const [wallHit, propHit] = ray.intersectObjects(scene.children, true);
    expect(wallHit.point.x).toBeCloseTo(3.12);
    expect(idFromObject(wallHit.object)).toBeNull();
    expect(-wallHit.point.clone().applyMatrix4(camera.matrixWorldInverse).z).toBeLessThan(camera.near);
    if (offAxis) expect(wallHit.distance).toBeGreaterThan(camera.near);
    expect(idFromObject(propHit.object)).toBe('exp-utc');
    expect(-propHit.point.clone().applyMatrix4(camera.matrixWorldInverse).z).toBeGreaterThan(camera.near);

    expect.soft(hook.firstHitAt(x, y)).toBe('exp-utc');
    const point = hook.screenPoint('exp-utc');
    expect.soft(point).not.toBeNull();
    if (point) expect.soft(hook.firstHitAt(point.x, point.y)).toBe('exp-utc');

    for (const type of ['pointerdown', 'pointerup']) {
      const event = new MouseEvent(type, { clientX: x, clientY: y, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      canvas.dispatchEvent(event);
    }
    expect.soft(root.querySelector<HTMLElement>('#room-panel')!.hidden).toBe(false);
    expect(root.querySelector('#room-panel-title')?.textContent).toBe(content['exp-utc'].title);
  });

  it('disposes the renderer and its resources before rejecting a failed first render', async () => {
    const geometryDispose = vi.spyOn(BufferGeometry.prototype, 'dispose');
    const materialDispose = vi.spyOn(Material.prototype, 'dispose');
    const texture = new Texture();
    const textureDispose = vi.spyOn(texture, 'dispose');
    renderer.render.mockImplementationOnce((scene) => {
      const object = scene.children.find((child) => child instanceof Mesh) as Mesh<BufferGeometry, MeshStandardMaterial>;
      object.material.map = texture;
      throw new Error('first render failed');
    });

    await expect(mountRoom(root, {})).rejects.toThrow('first render failed');

    expect(root.dataset.roomReady).toBeUndefined();
    expect(geometryDispose).toHaveBeenCalled();
    expect(materialDispose).toHaveBeenCalled();
    expect(textureDispose).toHaveBeenCalledTimes(1);
    expect(renderer.dispose).toHaveBeenCalledTimes(1);
    expect(renderer.forceContextLoss).toHaveBeenCalledTimes(1);
  });

  it('releases the acquired context when the renderer constructor throws', async () => {
    renderer.construct.mockImplementationOnce(() => { throw new Error('renderer init failed'); });

    await expect(mountRoom(root, {})).rejects.toThrow('renderer init failed');

    expect(loseContext).toHaveBeenCalledTimes(1);
    expect(renderer.dispose).not.toHaveBeenCalled();
  });

  it('rejects an already-lost WebGL context before constructing the renderer', async () => {
    isContextLost.mockReturnValue(true);

    const result = mountRoom(root, {}).then((handle) => {
      cleanups.push(handle.dispose);
      return handle;
    });
    await expect(result).rejects.toThrow(/WebGL context is lost/);

    expect(renderer.construct).not.toHaveBeenCalled();
    expect(root.dataset.roomReady).toBeUndefined();
    expect(root.classList.contains('room--3d')).toBe(false);
  });

  it.each([
    ['paused', false, true],
    ['running', true, true],
    ['running', false, false],
  ] as const)('initializes and updates the rig with site preference %s and system reduction %s', async (preference, matches, initialReduced) => {
    const html = document.documentElement;
    html.dataset.motionPreference = preference;
    const media = Object.assign(new EventTarget(), { matches });
    vi.stubGlobal('matchMedia', vi.fn(() => media));
    const createRig = vi.spyOn(roomCamera, 'createCameraRig');
    cleanups.push((await mountRoom(root, {})).dispose);
    expect(createRig).toHaveBeenCalledExactlyOnceWith(expect.anything(), canvas, initialReduced);
    const rig = createRig.mock.results[0].value as roomCamera.CameraRig;
    expect(rig.controls.enableDamping).toBe(!initialReduced);

    html.dataset.motionPreference = 'running';
    media.matches = false;
    media.dispatchEvent(new Event('change'));
    await Promise.resolve();
    expect(rig.controls.enableDamping).toBe(true);

    html.dataset.motionPreference = 'paused';
    await Promise.resolve();
    expect(rig.controls.enableDamping).toBe(false);
    html.dataset.motionState = 'paused';
    await Promise.resolve();
    expect(rig.controls.enableDamping).toBe(false);

    html.dataset.motionPreference = 'running';
    await Promise.resolve();
    expect(rig.controls.enableDamping).toBe(true);
    media.matches = true;
    media.dispatchEvent(new Event('change'));
    expect(rig.controls.enableDamping).toBe(false);
    media.dispatchEvent(new Event('change'));
    expect(rig.controls.enableDamping).toBe(false);
    expect(root.dataset.roomReady).toBe('true');
  });

  it('renders through the normal entry and mounts on a fresh canvas after fallback', async () => {
    vi.resetModules();
    const { startRoom } = await import('../../src/room/main');
    const data = document.createElement('script');
    data.id = 'room-data';
    data.type = 'application/json';
    data.textContent = '{}';
    root.append(data);
    root.classList.remove('room--3d');
    cleanups.push(() => canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true })));

    await Promise.all([startRoom(), startRoom()]);
    await startRoom();
    expect(root.dataset.roomReady).toBe('true');
    expect(renderer.construct).toHaveBeenCalledTimes(1);

    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    expect(root.dataset.roomReady).toBeUndefined();
    const freshCanvas = canvas.cloneNode() as HTMLCanvasElement;
    canvas.replaceWith(freshCanvas);
    canvas = freshCanvas;
    await startRoom();
    expect(root.dataset.roomReady).toBe('true');
    expect(renderer.construct).toHaveBeenCalledTimes(2);
  });
});
