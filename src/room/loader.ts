import { FileLoader, LoaderUtils, LoadingManager, type AnimationClip, type Group } from 'three';
import type { GLTFParser } from 'three/addons/loaders/GLTFLoader.js';
import { disposeObject, disposeOtherScenes } from './resources';

export interface LoadReport {
  loaded: string[];
  failed: { id: string; reason: string }[];
}

export interface LoaderLike {
  load(
    url: string,
    onLoad: (model: LoadedModel) => void,
    onProgress: (event: ProgressEvent) => void,
    onError: (error: unknown) => void,
  ): (() => void) | void;
}

type Parser = GLTFParser & Partial<{
  cache: { removeAll(): void };
  primitiveCache: Record<string, unknown>;
  nodeCache: Record<string, unknown>;
  sourceCache: Record<string, unknown>;
  textureCache: Record<string, unknown>;
}>;

interface LoadedModel {
  scene: Group;
  animations: AnimationClip[];
  scenes?: Group[];
  parser?: Parser;
}

interface LoadHooks {
  onProgress(fraction: number): void;
  onModel(id: string, root: Group, clips: AnimationClip[]): void;
  loader?: LoaderLike;
  timeoutMs?: number;
  signal?: AbortSignal;
}

type FileResult = 'loaded' | 'aborted' | 'timeout' | 'load-error' | 'model-error' | 'loader-unavailable';

async function importLoader(): Promise<() => LoaderLike> {
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
  ]);
  return () => {
    const manager = new LoadingManager();
    const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
    return {
      load(url, onLoad, onProgress, onError) {
        if (typeof AbortSignal.any === 'function') {
          loader.load(url, onLoad, onProgress, onError);
          return () => { manager.abort(); };
        }
        // FileLoader chỉ nối tín hiệu của manager khi trình duyệt có AbortSignal.any.
        const request = new FileLoader(manager).setResponseType('arraybuffer');
        request.load(url, (data) => {
          try { loader.parse(data, LoaderUtils.extractUrlBase(url), onLoad, onError); } catch (error) { onError(error); }
        }, onProgress, onError);
        return () => { request.abort(); };
      },
    };
  };
}

function discardModel({ scene, scenes = [] }: LoadedModel): void {
  disposeObject(...(scene ? [scene, ...scenes] : scenes));
}

function clearParserCaches(parser: Parser | undefined): void {
  if (!parser) return;
  parser.associations.clear();
  parser.cache?.removeAll();
  for (const key of ['primitiveCache', 'nodeCache', 'sourceCache', 'textureCache'] as const) parser[key] = {};
}

function requiresUnsupportedExtension(parser: Parser | undefined): boolean {
  if (!parser) return false;
  const required: unknown = parser.json.extensionsRequired;
  return required !== undefined && (!Array.isArray(required) || required.some(
    (name) => typeof name !== 'string' || !Object.hasOwn(parser.extensions, name),
  ));
}

interface ActiveFile {
  start(createLoader: () => LoaderLike): void;
  finish(result: FileResult): void;
  onLoad(model: LoadedModel): void;
  onProgress(event: ProgressEvent): void;
}

function fileCallbacks() {
  let active: ActiveFile | null = null;
  const seen = new WeakSet<Group>();
  return {
    attach(file: ActiveFile) { active = file; },
    detach() { active = null; },
    start(createLoader: () => LoaderLike) { active?.start(createLoader); },
    unavailable() { active?.finish('loader-unavailable'); },
    onError() { active?.finish('load-error'); },
    onProgress(event: ProgressEvent) { active?.onProgress(event); },
    onLoad(model: LoadedModel) {
      if (model.scene) {
        if (seen.has(model.scene)) return;
        seen.add(model.scene);
      }
      try {
        if (active) active.onLoad(model);
        else discardModel(model);
      } finally {
        clearParserCaches(model.parser);
      }
    },
  };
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
  const defaultLoader = hooks.loader ? undefined : importLoader();
  const results = await Promise.all(files.map((file) => new Promise<FileResult>((resolve) => {
    const callbacks = fileCallbacks();
    let result: FileResult | undefined;
    let cancelRequest: (() => void) | void;
    const finish = (value: FileResult) => {
      if (result) return;
      result = value;
      // Callback giữ bởi loader chỉ còn đường giải phóng model đến muộn.
      callbacks.detach();
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
      const cancel = cancelRequest;
      cancelRequest = undefined;
      if (value === 'aborted' || value === 'timeout') cancel?.();
      resolve(value);
    };
    const abort = () => finish('aborted');
    const timeout = setTimeout(() => finish('timeout'), timeoutMs);
    callbacks.attach({
      finish,
      onLoad(model) {
        const { scene, scenes, parser, animations } = model;
        if (!scene || requiresUnsupportedExtension(parser)) {
          discardModel(model);
          finish('model-error');
          return;
        }
        if (scenes) disposeOtherScenes(scene, scenes);
        try {
          hooks.onModel(file.id, scene, animations);
        } catch {
          disposeObject(scene);
          finish('model-error');
          return;
        }
        finish('loaded');
        file.loaded = file.total;
        updateProgress();
      },
      onProgress(event) {
        if (!event.lengthComputable || !Number.isFinite(event.total) || event.total <= 0 || !Number.isFinite(event.loaded)) return;
        file.total = event.total;
        file.loaded = Math.min(Math.max(file.loaded, event.loaded), file.total);
        updateProgress();
      },
      start(createLoader) {
        try {
          const loader = createLoader();
          const cancel = loader.load(file.url, callbacks.onLoad, callbacks.onProgress, callbacks.onError);
          if (result === 'aborted' || result === 'timeout') cancel?.();
          else if (!result) cancelRequest = cancel;
        } catch { callbacks.onError(); }
      },
    });
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    if (hooks.loader) callbacks.start(() => hooks.loader!);
    else void defaultLoader?.then(callbacks.start, callbacks.unavailable);
  })));

  results.forEach((result, index) => {
    const { id } = files[index];
    if (result === 'loaded') report.loaded.push(id);
    else if (result !== 'aborted') report.failed.push({ id, reason: result });
  });
  hooks.onProgress(1);
  return report;
}
