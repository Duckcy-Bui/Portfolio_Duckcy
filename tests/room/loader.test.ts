import { AnimationClip, BoxGeometry, Group, Mesh, MeshStandardMaterial, Texture } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadModels, type LoaderLike } from '../../src/room/loader';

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

afterEach(() => vi.useRealTimers());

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
});
