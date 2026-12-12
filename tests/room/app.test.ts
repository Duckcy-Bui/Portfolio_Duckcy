import { BufferGeometry, Color, Material, Mesh, MeshStandardMaterial, Texture, type Camera, type Scene } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountRoom } from '../../src/room/app';
import * as roomCamera from '../../src/room/camera';

const renderer = vi.hoisted(() => ({
  construct: vi.fn(),
  dispose: vi.fn(),
  forceContextLoss: vi.fn(),
  render: vi.fn<(scene: Scene, camera: Camera) => void>(),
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
