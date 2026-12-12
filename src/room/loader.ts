import type { AnimationClip, Group } from 'three';
import type { GLTFParser } from 'three/addons/loaders/GLTFLoader.js';
import { disposeObject, disposeOtherScenes } from './resources';

import { MAX_ROOM_GLB_BYTES } from './asset-limits';

export { MAX_ROOM_GLB_BYTES } from './asset-limits';

class ModelTooLarge extends Error {}

export interface LoadReport {
  loaded: string[];
  failed: { id: string; reason: string }[];
}

export type ParseModel = (
  buffer: ArrayBuffer,
  path: string,
  onLoad: (model: LoadedModel) => void,
  onError: (error: unknown) => void,
) => void;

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
  onProgress(fraction: number | null): void;
  onModel(id: string, root: Group, clips: AnimationClip[]): void;
  fetch?: typeof fetch;
  parse?: ParseModel;
  timeoutMs?: number;
  signal?: AbortSignal;
}

type FileResult = 'loaded' | 'aborted' | 'timeout' | 'load-error' | 'model-error' | 'loader-unavailable' | 'external-uri' | 'too-large';

async function importParser(): Promise<ParseModel> {
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
  ]);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  return loader.parse.bind(loader);
}

async function downloadModel(url: string, request: typeof fetch, signal: AbortSignal, progress: (loaded: number, total: number | null) => void): Promise<ArrayBuffer> {
  const response = await request(url, { signal });
  if (!response.ok || signal.aborted) {
    void response.body?.cancel().catch(() => {});
    throw new Error('Model download did not complete.');
  }
  const length = Number(response.headers.get('X-File-Size') ?? response.headers.get('Content-Length'));
  const total = Number.isSafeInteger(length) && length > 0 ? length : null;
  if (total !== null && total > MAX_ROOM_GLB_BYTES) {
    void response.body?.cancel().catch(() => {});
    throw new ModelTooLarge();
  }
  if (!response.body) throw new Error('Model response has no body.');

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  try {
    progress(0, total);
    while (true) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw signal.reason;
      if (done) break;
      loaded += value.byteLength;
      if (loaded > MAX_ROOM_GLB_BYTES) throw new ModelTooLarge();
      chunks.push(value);
      progress(loaded, total);
    }
    progress(loaded, loaded);
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
}

function hasExternalUri(buffer: ArrayBuffer): boolean {
  const view = new DataView(buffer);
  const binary = view.byteLength >= 4 && view.getUint32(0, true) === 0x46546c67;
  let hasBinChunk = false;
  let json = new Uint8Array(buffer);
  if (binary) {
    const jsonChunk = 0x4e4f534a;
    const headerSize = 12;
    const chunkHeaderSize = 8;
    const jsonStart = headerSize + chunkHeaderSize;
    const jsonLength = view.getUint32(headerSize, true);
    if (view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== buffer.byteLength
      || view.getUint32(headerSize + 4, true) !== jsonChunk || jsonStart + jsonLength > buffer.byteLength) {
      throw new Error('Invalid GLB header.');
    }
    json = new Uint8Array(buffer, jsonStart, jsonLength);
    for (let offset = jsonStart + jsonLength; offset < buffer.byteLength;) {
      const end = offset + chunkHeaderSize + view.getUint32(offset, true);
      const type = view.getUint32(offset + 4, true);
      // GLTFLoader đọc chunk JSON cuối nếu tệp sai định dạng có nhiều chunk JSON.
      if (end > buffer.byteLength || type === jsonChunk) throw new Error('Invalid GLB chunk.');
      hasBinChunk ||= type === 0x004e4942;
      offset = end;
    }
  }

  // GLB tự chứa có thể khai báo buffer giữ chỗ cho các view đã nén meshopt.
  const { buffers = [], images = [], bufferViews = [], extensionsRequired } = JSON.parse(new TextDecoder().decode(json)) as {
    buffers?: { uri?: unknown; extensions?: { EXT_meshopt_compression?: { fallback?: unknown } } }[];
    images?: { uri?: unknown }[];
    extensionsRequired?: unknown;
    bufferViews?: { buffer?: unknown; extensions?: {
      EXT_meshopt_compression?: { buffer?: unknown };
      KHR_meshopt_compression?: { buffer?: unknown };
    } }[];
  };
  const external = ({ uri }: { uri?: unknown }) => uri !== undefined && (typeof uri !== 'string' || !/^data:[^,]*,/i.test(uri));
  if (buffers.some(external) || images.some(external)) return true;
  if (buffers.some(({ uri, extensions }, index) => uri === undefined && (
    !binary || (index !== 0 && extensions?.EXT_meshopt_compression?.fallback !== true)
  ))) throw new Error('Missing buffer URI.');

  const bufferIndex = (index: unknown) => {
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= buffers.length) {
      throw new Error('Invalid buffer view index.');
    }
    return index;
  };
  const hasBytes = (index: number) => buffers[index].uri !== undefined || (index === 0 && hasBinChunk);
  const requireBytes = (index: number) => {
    if (!hasBytes(index)) throw new Error('Buffer view references a buffer without data.');
  };
  const requiresExtMeshopt = Array.isArray(extensionsRequired) && extensionsRequired.includes('EXT_meshopt_compression');
  for (const { buffer, extensions } of bufferViews) {
    const index = bufferIndex(buffer);
    const meshopt = extensions?.EXT_meshopt_compression;
    // Buffer giữ chỗ chỉ dùng với EXT bắt buộc, để decoder thiếu không khiến parser đọc buffer gốc.
    if (!hasBytes(index) && (meshopt === undefined || !requiresExtMeshopt)) {
      throw new Error('A buffer view without local bytes requires EXT_meshopt_compression.');
    }
    if (meshopt !== undefined) requireBytes(bufferIndex(meshopt?.buffer));
    const khrMeshopt = extensions?.KHR_meshopt_compression;
    if (khrMeshopt !== undefined) requireBytes(bufferIndex(khrMeshopt?.buffer));
  }
  return false;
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
  start(parse: ParseModel): void;
  onBuffer(buffer: ArrayBuffer): void;
  finish(result: FileResult): void;
  onLoad(model: LoadedModel): void;
  onProgress(loaded: number, total: number | null): void;
}

function fileCallbacks() {
  let active: ActiveFile | null = null;
  const seen = new WeakSet<Group>();
  return {
    attach(file: ActiveFile) { active = file; },
    detach() { active = null; },
    start(parse: ParseModel) { active?.start(parse); },
    onBuffer(buffer: ArrayBuffer) { active?.onBuffer(buffer); },
    unavailable() { active?.finish('loader-unavailable'); },
    onError(error?: unknown) { active?.finish(error instanceof ModelTooLarge ? 'too-large' : 'load-error'); },
    onProgress(loaded: number, total: number | null) { active?.onProgress(loaded, total); },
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
    .map((id) => ({ id, url: urls[id], loaded: 0, total: null as number | null, done: false }));
  if (!files.length || signal?.aborted) {
    hooks.onProgress(1);
    return report;
  }

  let highWater = 0;
  let lastProgress: number | null = null;
  const updateProgress = () => {
    if (files.every((file) => file.done)) return;
    let next: number | null = null;
    if (files.every((file) => file.total !== null)) {
      const total = files.reduce((sum, file) => sum + Math.max(file.total ?? 0, file.loaded), 0);
      const loaded = files.reduce((sum, file) => sum + file.loaded, 0);
      highWater = Math.max(highWater, Math.min(total ? loaded / total : 0, 0.98));
      next = highWater;
    }
    if (next === lastProgress) return;
    lastProgress = next;
    hooks.onProgress(next);
  };
  hooks.onProgress(null);
  const defaultParser = hooks.parse ? undefined : importParser();
  const results = await Promise.all(files.map((file) => new Promise<FileResult>((resolve) => {
    const callbacks = fileCallbacks();
    let settled = false;
    let downloadAbort: AbortController | null = new AbortController();
    let parse: ParseModel;
    const finish = (value: FileResult) => {
      if (settled) return;
      settled = true;
      // Callback giữ bởi loader chỉ còn đường giải phóng model đến muộn.
      callbacks.detach();
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
      if (value === 'aborted' || value === 'timeout' || value === 'too-large') downloadAbort?.abort();
      file.done = true;
      file.total ??= file.loaded;
      updateProgress();
      downloadAbort = null;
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
      },
      onProgress(loaded, total) {
        file.total = total;
        file.loaded = loaded;
        updateProgress();
      },
      start(parser) {
        parse = parser;
        void downloadModel(file.url, hooks.fetch ?? fetch, downloadAbort!.signal, callbacks.onProgress)
          .then(callbacks.onBuffer, callbacks.onError);
      },
      onBuffer(buffer) {
        // Chỉ hủy tải GLB. Parser cần hoàn thành giải mã ảnh để tự thu hồi blob URL.
        downloadAbort = null;
        try {
          if (hasExternalUri(buffer)) finish('external-uri');
          else parse(buffer, '', callbacks.onLoad, callbacks.onError);
        } catch { callbacks.onError(); }
      },
    });
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    if (hooks.parse) callbacks.start(hooks.parse);
    else void defaultParser?.then(callbacks.start, callbacks.unavailable);
  })));

  results.forEach((result, index) => {
    const { id } = files[index];
    if (result === 'loaded') report.loaded.push(id);
    else if (result !== 'aborted') report.failed.push({ id, reason: result });
  });
  hooks.onProgress(1);
  return report;
}
