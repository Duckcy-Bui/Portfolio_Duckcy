import { BufferGeometry, Color, Material, Mesh, MeshStandardMaterial, Texture, type Camera, type Scene } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountRoom } from '../../src/room/app';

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
    const gl = { getExtension: () => ({ loseContext }), isContextLost: () => false };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(gl as unknown as WebGL2RenderingContext);
    hidden = false;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    vi.spyOn(window.navigator, 'hardwareConcurrency', 'get').mockReturnValue(4);
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(3);
    history.replaceState(null, '', '/room/');
  });

  afterEach(() => {
    cleanups.splice(0).reverse().forEach((dispose) => dispose());
    vi.restoreAllMocks();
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

  it('renders through the normal entry and mounts again after the app drops back to the list', async () => {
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
    await startRoom();
    expect(root.dataset.roomReady).toBe('true');
    expect(renderer.construct).toHaveBeenCalledTimes(2);
  });
});
