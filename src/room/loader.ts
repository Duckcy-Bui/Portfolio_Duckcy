import type { AnimationClip, Group } from 'three';
import { disposeObject } from './resources';

export interface LoadReport {
  loaded: string[];
  failed: { id: string; reason: string }[];
}

export interface LoaderLike {
  load(
    url: string,
    onLoad: (model: { scene: Group; animations: AnimationClip[]; scenes?: Group[] }) => void,
    onProgress: (event: ProgressEvent) => void,
    onError: (error: unknown) => void,
  ): void;
}

interface LoadHooks {
  onProgress(fraction: number): void;
  onModel(id: string, root: Group, clips: AnimationClip[]): void;
  loader?: LoaderLike;
  timeoutMs?: number;
  signal?: AbortSignal;
}

type FileResult = 'loaded' | 'aborted' | 'timeout' | 'load-error' | 'model-error' | 'loader-unavailable';

async function createLoader(): Promise<LoaderLike> {
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
  ]);
  return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
}

export async function loadModels(ids: string[], urls: Record<string, string>, hooks: LoadHooks): Promise<LoadReport> {
  const report: LoadReport = { loaded: [], failed: [] };
  const { signal, timeoutMs = 15000 } = hooks;
  const files = [...new Set(ids)]
    .filter((id) => Object.hasOwn(urls, id) && urls[id])
    .map((id) => ({ id, url: urls[id], loaded: 0, total: 0 }));
  if (!files.length || signal?.aborted) {
    hooks.onProgress(1);
    return report;
  }

  let progress = 0;
  const updateProgress = () => {
    const total = files.reduce((sum, file) => sum + file.total, 0);
    if (!total) return;
    const loaded = files.reduce((sum, file) => sum + file.loaded, 0);
    // Chỉ kết thúc khi mọi tệp đã xong, kể cả tệp chưa biết dung lượng.
    const next = Math.min(loaded / total, 1 - Number.EPSILON);
    if (next <= progress) return;
    progress = next;
    hooks.onProgress(progress);
  };
  hooks.onProgress(0);
  const defaultLoader = hooks.loader ? undefined : createLoader();
  const results = await Promise.all(files.map((file) => new Promise<FileResult>((resolve) => {
    let settled = false;
    let received: Group | undefined;
    const finish = (result: FileResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
      resolve(result);
    };
    const abort = () => finish('aborted');
    const timeout = setTimeout(() => finish('timeout'), timeoutMs);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();

    const onLoad: Parameters<LoaderLike['load']>[1] = ({ scene, scenes, animations }) => {
      if (received === scene) return;
      received = scene;
      const roots = [scene, ...(scenes ?? [])];
      if (settled) {
        disposeObject(...roots);
        return;
      }
      try {
        hooks.onModel(file.id, scene, animations);
      } catch {
        disposeObject(...roots);
        finish('model-error');
        return;
      }
      finish('loaded');
      file.loaded = file.total;
      updateProgress();
    };
    const onProgress = (event: ProgressEvent) => {
      if (settled || !event.lengthComputable || !Number.isFinite(event.total) || event.total <= 0 || !Number.isFinite(event.loaded)) return;
      file.total = event.total;
      file.loaded = Math.min(Math.max(file.loaded, event.loaded), file.total);
      updateProgress();
    };
    const onError = () => finish('load-error');
    const start = (loader: LoaderLike) => {
      if (settled) return;
      try { loader.load(file.url, onLoad, onProgress, onError); } catch { onError(); }
    };
    if (hooks.loader) start(hooks.loader);
    else void defaultLoader?.then(start, () => finish('loader-unavailable'));
  })));

  results.forEach((result, index) => {
    const { id } = files[index];
    if (result === 'loaded') report.loaded.push(id);
    else if (result !== 'aborted') report.failed.push({ id, reason: result });
  });
  hooks.onProgress(1);
  return report;
}
