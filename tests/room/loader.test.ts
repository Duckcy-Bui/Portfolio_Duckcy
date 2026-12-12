import { AnimationClip, BoxGeometry, Group, LoadingManager, Mesh, MeshStandardMaterial, Texture, TextureLoader } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadModels, type LoaderLike } from '../../src/room/loader';
import { disposeObject } from '../../src/room/resources';
import { roomGlb } from '../e2e/fixtures/room-glb';

function fixture() {
  const requests = new Map<string, {
    succeed: Parameters<LoaderLike['load']>[1];
    progress: Parameters<LoaderLike['load']>[2];
    fail: Parameters<LoaderLike['load']>[3];
  }>();
  const load = vi.fn<LoaderLike['load']>((url, succeed, progress, fail) => {
    requests.set(url, { succeed, progress, fail });
  });
  const onModel = vi.fn();
  const onProgress = vi.fn();
  return { requests, hooks: { loader: { load }, onModel, onProgress } };
}

function model() {
  const geometry = new BoxGeometry();
  const map = new Texture();
  const material = new MeshStandardMaterial({ map });
  const scene = new Group().add(new Mesh(geometry, material), new Mesh(geometry, material));
  const animations = [new AnimationClip('idle', 1, [])];
  const disposals = [geometry, material, map].map((resource) => vi.spyOn(resource, 'dispose'));
  return { scene, animations, disposals };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('loadModels', () => {
  it('skips IDs without their own URL and completes an empty batch', async () => {
    const { hooks } = fixture();
    const urls = Object.create({ duck: '/inherited.glb' });
    expect(await loadModels(['duck', 'arcade'], urls, hooks)).toEqual({ loaded: [], failed: [] });
    expect(hooks.loader.load).not.toHaveBeenCalled();
    expect(hooks.onModel).not.toHaveBeenCalled();
    expect(hooks.onProgress).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('keeps loading after an error and a timeout, and releases a model that arrives late', async () => {
    vi.useFakeTimers();
    const { requests, hooks } = fixture();
    const done = loadModels(['duck', 'arcade', 'contact', 'cv'], {
      duck: '/ok.glb', arcade: '/error.glb', contact: '/slow.glb',
    }, { ...hooks, timeoutMs: 25 });
    const loaded = model();
    requests.get('/error.glb')!.fail(new Error('private URL'));
    requests.get('/ok.glb')!.succeed(loaded);
    await vi.advanceTimersByTimeAsync(25);
    expect(await done).toEqual({
      loaded: ['duck'], failed: [{ id: 'arcade', reason: 'load-error' }, { id: 'contact', reason: 'timeout' }],
    });
    expect(hooks.onModel).toHaveBeenCalledExactlyOnceWith('duck', loaded.scene, loaded.animations);
    for (const dispose of loaded.disposals) expect(dispose).not.toHaveBeenCalled();
    const late = model();
    requests.get('/slow.glb')!.succeed(late);
    for (const dispose of late.disposals) expect(dispose).toHaveBeenCalledTimes(1);
    const fractions = hooks.onProgress.mock.calls.map(([fraction]) => fraction);
    expect(fractions.at(-1)).toBe(1);
    expect(fractions.filter((fraction) => fraction === 1)).toHaveLength(1);
  });

  it('weights known bytes, never goes backwards when more totals arrive, and finishes unknown-length loads', async () => {
    const { requests, hooks } = fixture();
    const done = loadModels(['duck', 'arcade', 'cv'], { duck: '/a.glb', arcade: '/b.glb', cv: '/c.glb' }, hooks);
    const report = (url: string, loaded: number, total: number, lengthComputable = true) => {
      requests.get(url)!.progress(new ProgressEvent('progress', { loaded, total, lengthComputable }));
    };
    report('/a.glb', 50, 100);
    expect(hooks.onProgress).toHaveBeenLastCalledWith(0.5);
    report('/b.glb', 40, 300);
    expect(hooks.onProgress).toHaveBeenLastCalledWith(0.5);
    report('/c.glb', 120, 0, false);
    report('/b.glb', 250, 300);
    expect(hooks.onProgress).toHaveBeenLastCalledWith(0.75);
    report('/b.glb', 180, 300);
    report('/a.glb', 100, 100);
    requests.get('/a.glb')!.succeed(model());
    report('/b.glb', 300, 300);
    requests.get('/b.glb')!.succeed(model());
    expect(hooks.onProgress.mock.calls.every(([fraction]) => fraction < 1)).toBe(true);
    requests.get('/c.glb')!.succeed(model());
    expect(await done).toEqual({ loaded: ['duck', 'arcade', 'cv'], failed: [] });
    const fractions = hooks.onProgress.mock.calls.map(([fraction]) => fraction);
    expect(fractions).toEqual([...fractions].sort((a, b) => a - b));
    expect(fractions.at(-1)).toBe(1);
  });

  it('times out after the default 15000 ms and isolates synchronous loader or model failures', async () => {
    vi.useFakeTimers();
    const { requests, hooks } = fixture();
    hooks.loader.load.mockImplementationOnce(() => { throw new Error('loader failed'); });
    hooks.onModel.mockImplementationOnce(() => { throw new Error('swap failed'); });
    const done = loadModels(['duck', 'arcade', 'cv'], { duck: '/throw.glb', arcade: '/bad.glb', cv: '/slow.glb' }, hooks);
    const invalid = model();
    requests.get('/bad.glb')!.succeed(invalid);
    const settled = vi.fn();
    void done.then(settled);
    await vi.advanceTimersByTimeAsync(14999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await done).toEqual({ loaded: [], failed: [
      { id: 'duck', reason: 'load-error' }, { id: 'arcade', reason: 'model-error' }, { id: 'cv', reason: 'timeout' },
    ] });
    for (const dispose of invalid.disposals) expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('settles on cancellation, clears timers and disposes GLBs delivered after cancellation', async () => {
    vi.useFakeTimers();
    const { requests, hooks } = fixture();
    const controller = new AbortController();
    const done = loadModels(['duck'], { duck: '/slow.glb' }, { ...hooks, signal: controller.signal });
    expect(requests.has('/slow.glb')).toBe(true);
    controller.abort();
    expect(await done).toEqual({ loaded: [], failed: [] });
    expect(vi.getTimerCount()).toBe(0);
    const late = model();
    requests.get('/slow.glb')!.succeed(late);
    expect(hooks.onModel).not.toHaveBeenCalled();
    for (const dispose of late.disposals) expect(dispose).toHaveBeenCalledTimes(1);
    expect(hooks.onProgress).toHaveBeenLastCalledWith(1);
  });

  it.each(['LoadingManager', 'FileLoader'])('aborts a real hanging Fetch via %s on timeout while another GLB loads', async (path) => {
    vi.useFakeTimers();
    if (path === 'FileLoader') {
      vi.stubGlobal('AbortSignal', new Proxy(AbortSignal, {
        get: (target, key, receiver) => key === 'any' ? undefined : Reflect.get(target, key, receiver),
      }));
    }
    let slowRequest: Request | undefined;
    let fastRequest: Request | undefined;
    const hanging = Promise.withResolvers<Response>();
    const loaded = Promise.withResolvers<Group>();
    const onModel = vi.fn((_id: string, scene: Group) => loaded.resolve(scene));
    const onProgress = vi.fn();
    vi.stubGlobal('fetch', vi.fn((request: Request) => {
      if (request.url.endsWith('/timeout.glb')) {
        slowRequest = request;
        request.signal.addEventListener('abort', () => hanging.reject(request.signal.reason), { once: true });
        return hanging.promise;
      }
      fastRequest = request;
      return Promise.resolve(new Response(Uint8Array.from(roomGlb())));
    }));
    const done = loadModels(['duck', 'cv'], {
      duck: 'https://room-test.invalid/timeout.glb', cv: 'https://room-test.invalid/fast.glb',
    }, { timeoutMs: 25, onModel, onProgress });
    const complete = vi.fn();
    void done.then(complete);
    const valid = await loaded.promise;
    try {
      await vi.advanceTimersByTimeAsync(25);
      expect(await done).toEqual({ loaded: ['cv'], failed: [{ id: 'duck', reason: 'timeout' }] });
      expect(complete).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
      expect(onProgress.mock.calls.filter(([fraction]) => fraction === 1)).toHaveLength(1);
      expect(onModel.mock.calls.map(([id]) => id)).toEqual(['cv']);
      expect(fastRequest!.signal.aborted).toBe(false);
      expect(slowRequest!.signal.aborted).toBe(true);
    } finally {
      hanging.resolve(new Response(null, { status: 404 }));
      disposeObject(valid);
    }
  });

  it('disposes a model parsed from a late Fetch response after abort', async () => {
    const start = Promise.withResolvers<Request>();
    const response = Promise.withResolvers<Response>();
    const parsed = Promise.withResolvers<Array<ReturnType<typeof vi.fn>>>();
    vi.stubGlobal('fetch', vi.fn((request: Request) => {
      start.resolve(request);
      return response.promise;
    }));
    const originalParse = GLTFLoader.prototype.parse;
    const parse = vi.spyOn(GLTFLoader.prototype, 'parse').mockImplementationOnce(function (this: GLTFLoader, data, path, onLoad, onError) {
      originalParse.call(this, data, path, (model) => {
        const mesh = model.scene.children[0].children[0] as Mesh<BoxGeometry, MeshStandardMaterial>;
        const disposals = [mesh.geometry, mesh.material].map((resource) => {
          const release = vi.fn();
          resource.addEventListener('dispose', release);
          return release;
        });
        onLoad(model);
        parsed.resolve(disposals);
      }, onError);
    });
    const controller = new AbortController();
    const onModel = vi.fn();
    const onProgress = vi.fn();
    try {
      const done = loadModels(['duck'], { duck: 'https://room-test.invalid/late.glb' }, {
        signal: controller.signal, onModel, onProgress,
      });
      const request = await start.promise;
      controller.abort();
      expect(await done).toEqual({ loaded: [], failed: [] });
      response.resolve(new Response(Uint8Array.from(roomGlb())));
      const disposals = await parsed.promise;
      expect(request.signal.aborted).toBe(true);
      expect(onModel).not.toHaveBeenCalled();
      expect(onProgress.mock.calls).toEqual([[0], [1]]);
      for (const dispose of disposals) expect(dispose).toHaveBeenCalledTimes(1);
    } finally {
      parse.mockRestore();
    }
  });

  it('releases resources unique to an unused GLB scene and clears the parser caches', async () => {
    const manager = new LoadingManager();
    const textureLoader = new TextureLoader(manager);
    vi.spyOn(textureLoader, 'load').mockImplementation((_url, onLoad) => {
      const texture = new Texture();
      onLoad?.(texture);
      return texture;
    });
    manager.addHandler(/^data:image\//, textureLoader);
    const data = roomGlb({
      scenes: [{ nodes: [0] }, { nodes: [1, 2] }],
      nodes: [{ mesh: 0 }, { mesh: 1 }, { mesh: 0 }],
      meshes: [
        { primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] },
        { primitives: [{ attributes: { POSITION: 0 }, mode: 5, material: 1 }] },
      ],
      images: [{ uri: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=' }],
      textures: [{ source: 0 }],
      materials: [{}, { pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    });
    const model = await new GLTFLoader(manager).parseAsync(Uint8Array.from(data).buffer, '');
    const primary = model.scene.children[0] as Mesh<BoxGeometry, MeshStandardMaterial>;
    const [secondary, shared] = model.scenes[1].children as Mesh<BoxGeometry, MeshStandardMaterial>[];
    expect(shared.geometry).toBe(primary.geometry);
    expect(shared.material).toBe(primary.material);
    expect(secondary.material.map).toBeInstanceOf(Texture);
    expect(secondary.geometry).not.toBe(primary.geometry);
    const unused = [secondary.geometry, secondary.material, secondary.material.map!].map((resource) => vi.spyOn(resource, 'dispose'));
    const retained = [primary.geometry, primary.material].map((resource) => vi.spyOn(resource, 'dispose'));
    const associations = vi.spyOn(model.parser.associations, 'clear');
    const cache = model.parser as unknown as { cache: { removeAll(): void } };
    const clearCache = vi.spyOn(cache.cache, 'removeAll');
    const { requests, hooks } = fixture();
    try {
      const done = loadModels(['duck'], { duck: '/scenes.glb' }, hooks);
      requests.get('/scenes.glb')!.succeed(model);
      expect(await done).toEqual({ loaded: ['duck'], failed: [] });
      expect(hooks.onModel).toHaveBeenCalledExactlyOnceWith('duck', model.scene, model.animations);
      for (const dispose of unused) expect.soft(dispose).toHaveBeenCalledTimes(1);
      for (const dispose of retained) expect.soft(dispose).not.toHaveBeenCalled();
      expect.soft(model.scenes[1].children).toHaveLength(0);
      expect.soft(associations).toHaveBeenCalledTimes(1);
      expect(clearCache).toHaveBeenCalledTimes(1);
    } finally {
      disposeObject(...model.scenes);
    }
  });
});
