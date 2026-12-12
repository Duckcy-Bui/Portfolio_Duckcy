import { AnimationClip, BoxGeometry, Group, LoadingManager, Mesh, MeshStandardMaterial, Texture, TextureLoader } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadModels, type ParseModel } from '../../src/room/loader';
import { disposeObject } from '../../src/room/resources';
import { roomGlb } from '../e2e/fixtures/room-glb';

function fixture() {
  const requests = new Map<string, ReturnType<typeof Promise.withResolvers<Response>>>();
  const ready = new Map<string, ReturnType<typeof Promise.withResolvers<Parameters<ParseModel>[2]>>>();
  const request = vi.fn<typeof fetch>((url) => {
    const response = Promise.withResolvers<Response>();
    requests.set(String(url), response);
    return response.promise;
  });
  const parse = vi.fn<ParseModel>((buffer, path, succeed) => {
    expect(path).toBe('');
    const glb = Buffer.from(buffer);
    const { asset } = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
    ready.get(asset.generator)!.resolve(succeed);
  });
  const parseResponse = (url: string) => {
    const began = Promise.withResolvers<Parameters<ParseModel>[2]>();
    ready.set(url, began);
    const bytes = roomGlb({ asset: { version: '2.0', generator: url } });
    requests.get(url)!.resolve(new Response(Uint8Array.from(bytes)));
    return began.promise;
  };
  const onModel = vi.fn();
  const onProgress = vi.fn();
  return { requests, parseResponse, hooks: { fetch: request, parse, onModel, onProgress } };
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
    expect(hooks.fetch).not.toHaveBeenCalled();
    expect(hooks.parse).not.toHaveBeenCalled();
    expect(hooks.onModel).not.toHaveBeenCalled();
    expect(hooks.onProgress).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('keeps loading after an error and a timeout, and releases a model that arrives late', async () => {
    vi.useFakeTimers();
    const { requests, parseResponse, hooks } = fixture();
    const done = loadModels(['duck', 'arcade', 'contact', 'cv'], {
      duck: '/ok.glb', arcade: '/error.glb', contact: '/slow.glb',
    }, { ...hooks, timeoutMs: 25 });
    const loaded = model();
    requests.get('/error.glb')!.reject(new Error('private URL'));
    (await parseResponse('/ok.glb'))(loaded);
    const acceptLate = await parseResponse('/slow.glb');
    await vi.advanceTimersByTimeAsync(25);
    expect(await done).toEqual({
      loaded: ['duck'], failed: [{ id: 'arcade', reason: 'load-error' }, { id: 'contact', reason: 'timeout' }],
    });
    expect(hooks.onModel).toHaveBeenCalledExactlyOnceWith('duck', loaded.scene, loaded.animations);
    for (const dispose of loaded.disposals) expect(dispose).not.toHaveBeenCalled();
    const late = model();
    acceptLate(late);
    for (const dispose of late.disposals) expect(dispose).toHaveBeenCalledTimes(1);
    const fractions = hooks.onProgress.mock.calls.map(([fraction]) => fraction);
    expect(fractions.at(-1)).toBe(1);
    expect(fractions.filter((fraction) => fraction === 1)).toHaveLength(1);
  });

  it('times out after the default 15000 ms and isolates synchronous fetch or model failures', async () => {
    vi.useFakeTimers();
    const { parseResponse, hooks } = fixture();
    hooks.fetch.mockImplementationOnce(() => { throw new Error('fetch failed'); });
    hooks.onModel.mockImplementationOnce(() => { throw new Error('swap failed'); });
    const done = loadModels(['duck', 'arcade', 'cv'], { duck: '/throw.glb', arcade: '/bad.glb', cv: '/slow.glb' }, hooks);
    const invalid = model();
    (await parseResponse('/bad.glb'))(invalid);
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
    const { parseResponse, hooks } = fixture();
    const controller = new AbortController();
    const done = loadModels(['duck'], { duck: '/slow.glb' }, { ...hooks, signal: controller.signal });
    const acceptLate = await parseResponse('/slow.glb');
    controller.abort();
    expect(await done).toEqual({ loaded: [], failed: [] });
    expect(vi.getTimerCount()).toBe(0);
    const late = model();
    acceptLate(late);
    expect(hooks.onModel).not.toHaveBeenCalled();
    for (const dispose of late.disposals) expect(dispose).toHaveBeenCalledTimes(1);
    expect(hooks.onProgress).toHaveBeenLastCalledWith(1);
  });

  it.each([true, false])('aborts a hanging Fetch on timeout while another GLB loads (AbortSignal.any=%s)', async (anySignal) => {
    vi.useFakeTimers();
    if (!anySignal) {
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
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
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

  it('skips parsing an HTTP response that arrives after abort', async () => {
    const start = Promise.withResolvers<Request>();
    const response = Promise.withResolvers<Response>();
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      start.resolve(new Request(input, init));
      return response.promise;
    }));
    const parse = vi.spyOn(GLTFLoader.prototype, 'parse');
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
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(request.signal.aborted).toBe(true);
      expect(parse).not.toHaveBeenCalled();
      expect(onModel).not.toHaveBeenCalled();
      expect(onProgress.mock.calls).toEqual([[null], [1]]);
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
    const { parseResponse, hooks } = fixture();
    try {
      const done = loadModels(['duck'], { duck: '/scenes.glb' }, hooks);
      (await parseResponse('/scenes.glb'))(model);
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
