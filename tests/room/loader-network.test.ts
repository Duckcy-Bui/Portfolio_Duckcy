import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileLoader, Group, Mesh } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, expect, it, vi } from 'vitest';
import { loadModels, type ParseModel } from '../../src/room/loader';
import { ROOM_OBJECTS } from '../../src/room/registry';
import { disposeObject } from '../../src/room/resources';
import { roomGlb } from '../e2e/fixtures/room-glb';

const origin = 'https://room-network-test.invalid';
const reply = (model = roomGlb()) => new Response(Uint8Array.from(model));
const meshopt = 'EXT_meshopt_compression';
const fallbackBuffer = { byteLength: 72, extensions: { [meshopt]: { fallback: true } } };
const plainBuffer = { byteLength: 72 };

// Bốn đỉnh POSITION của roomGlb, mã hóa một lần bằng meshoptimizer.
const compressedPositions = Buffer.from('oAAAAAE8AAAAgH8AAAABAwAAAIAAAAABDwAAAIB/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', 'base64');
const positionView = { buffer: 1, byteLength: 48, byteStride: 12 };
const compression = { buffer: 0, byteOffset: 72, byteLength: compressedPositions.length, byteStride: 12, count: 4, mode: 'ATTRIBUTES' };

function meshoptGlb(
  positions: Record<string, unknown> = { ...positionView, extensions: { [meshopt]: compression } },
  { inlineData = false, required = true, placeholder = true } = {},
) {
  const binaryLength = 72 + (inlineData ? 0 : compressedPositions.length);
  const buffers = [{ byteLength: binaryLength }];
  if (placeholder) buffers.push(fallbackBuffer);
  const source = { byteLength: compressedPositions.length, uri: `data:application/octet-stream;base64,${compressedPositions.toString('base64')}` };
  const base = roomGlb({
    extensionsUsed: [meshopt], extensionsRequired: required ? [meshopt] : undefined,
    buffers: inlineData ? [...buffers, source] : buffers,
    bufferViews: [positions, { buffer: 0, byteOffset: 48, byteLength: 24 }],
  });
  if (inlineData) return base;
  const padding = Buffer.alloc((4 - binaryLength % 4) % 4);
  const glb = Buffer.concat([base, compressedPositions, padding]);
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(binaryLength + padding.length, 20 + glb.readUInt32LE(12));
  return glb;
}

function committedModelPaths() {
  const temp = mkdtempSync(join(tmpdir(), 'room-committed-models-'));
  const index = join(temp, 'paths');
  const fd = openSync(index, 'w');
  try {
    const result = spawnSync('git', ['ls-tree', '-r', '--name-only', 'HEAD', '--', 'src/room/models'], {
      stdio: ['ignore', fd, 'ignore'],
    });
    return new Set(result.status === 0 ? readFileSync(index, 'utf8').split('\n') : []);
  } finally {
    closeSync(fd);
    rmSync(temp, { recursive: true, force: true });
  }
}

const parseStub = () => vi.fn<ParseModel>((_bytes, _path, ready) => ready({ scene: new Group(), animations: [] }));

it('passes the self-contained meshopt fallback buffer through to the parser', async () => {
  const parse = parseStub();
  const onModel = vi.fn();
  const result = await loadModels(['duck'], { duck: '/meshopt.glb' }, {
    fetch: async () => reply(meshoptGlb()), parse, onModel, onProgress: vi.fn(),
  });
  expect(result).toEqual({ loaded: ['duck'], failed: [] });
  expect(parse).toHaveBeenCalledTimes(1);
  expect(onModel).toHaveBeenCalledTimes(1);
});

it.each([
  ['missing fallback', [plainBuffer, plainBuffer], [], 'load-error'],
  ['false fallback', [plainBuffer, { byteLength: 72, extensions: { [meshopt]: { fallback: false } } }], [], 'load-error'],
  ['truthy non-boolean fallback', [plainBuffer, { byteLength: 72, extensions: { [meshopt]: { fallback: 'true' } } }], [], 'load-error'],
  ['only buffer zero flagged', [fallbackBuffer, plainBuffer], [], 'load-error'],
  ['external buffer zero', [{ ...fallbackBuffer, uri: '/fake.bin' }], [], 'external-uri'],
  ['external fallback buffer', [plainBuffer, { ...fallbackBuffer, uri: '/fake.bin' }], [], 'external-uri'],
  ['external WebP image', [plainBuffer, fallbackBuffer], [{ uri: '/fake.webp' }], 'external-uri'],
] as const)('rejects %s before any parser call', async (_case, buffers, images, reason) => {
  const parse = parseStub();
  const onModel = vi.fn();
  const result = await loadModels(['duck'], { duck: '/fallback.glb' }, {
    fetch: async () => reply(roomGlb({ buffers, images })), parse, onModel, onProgress: vi.fn(),
  });
  expect(result).toEqual({ loaded: [], failed: [{ id: 'duck', reason }] });
  expect(parse).not.toHaveBeenCalled();
  expect(onModel).not.toHaveBeenCalled();
});

it('reaches parse for all registry ids with committed GLBs or a meshopt fixture', async () => {
  const committed = committedModelPaths();
  const fallback = meshoptGlb();
  const ids = ROOM_OBJECTS.map(({ id }) => id);
  const urls = Object.fromEntries(ROOM_OBJECTS.map(({ id, model }) => [id, `/src/room/models/${model}.glb`]));
  const parse = parseStub();
  const onModel = vi.fn();
  const result = await loadModels(ids, urls, {
    fetch: async (url) => {
      const path = String(url).slice(1);
      return reply(committed.has(path) && existsSync(path) ? readFileSync(path) : fallback);
    },
    parse, onModel, onProgress: vi.fn(),
  });
  expect(result).toEqual({ loaded: ids, failed: [] });
  expect(parse).toHaveBeenCalledTimes(ids.length);
  expect(onModel.mock.calls.map(([id]) => id).sort()).toEqual([...ids].sort());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function loadWithRealParser(glb: Buffer, decoderSupported = true) {
  const load = FileLoader.prototype.load;
  const requests = vi.spyOn(FileLoader.prototype, 'load').mockImplementation(function (this: FileLoader, url, done, progress, error) {
    if (url.startsWith('data:')) return load.call(this, url, done, progress, error);
    queueMicrotask(() => error?.(new Error('Unexpected non-data request from GLTFLoader')));
  });
  const nativeParse = GLTFLoader.prototype.parse;
  const parse = vi.spyOn(GLTFLoader.prototype, 'parse').mockImplementation(function (this: GLTFLoader, ...args) {
    if (!decoderSupported && this.meshoptDecoder) this.setMeshoptDecoder({ ...this.meshoptDecoder, supported: false });
    return nativeParse.apply(this, args);
  });
  const report = await loadModels(['duck'], { duck: '/meshopt-fixture.glb' }, {
    fetch: async () => reply(glb),
    onModel: (_id, scene) => disposeObject(scene),
    onProgress: vi.fn(),
  });
  return { parse, requests, report };
}

it.each([
  ['ordinary view reads the placeholder', positionView],
  ['EXT meshopt view reads from its own placeholder', { ...positionView, extensions: { [meshopt]: { ...compression, buffer: 1 } } }],
  ['EXT meshopt view with a real core buffer uses a placeholder source',
    { ...positionView, buffer: 0, extensions: { [meshopt]: { ...compression, buffer: 1 } } }],
  ['KHR meshopt view with a real core buffer uses a placeholder source',
    { ...positionView, buffer: 0, extensions: { KHR_meshopt_compression: { ...compression, buffer: 1 } } }],
  ...[undefined, 0.5, -1, 2, '0'].flatMap((buffer) => [
    [`invalid ordinary buffer index ${String(buffer)}`, { ...positionView, buffer }],
    [`invalid EXT core buffer index ${String(buffer)}`, { ...positionView, buffer, extensions: { [meshopt]: compression } }],
    [`invalid EXT source buffer index ${String(buffer)}`, { ...positionView, extensions: { [meshopt]: { ...compression, buffer } } }],
  ]),
] as [string, Record<string, unknown>][])('rejects the GLB before parse when %s', async (_label, positions) => {
  const { parse, requests, report } = await loadWithRealParser(meshoptGlb(positions));
  expect(report).toEqual({ loaded: [], failed: [{ id: 'duck', reason: 'load-error' }] });
  expect.soft(requests.mock.calls.map(([url]) => url)).toEqual([]);
  expect(parse.mock.calls.length).toBe(0);
});

it('rejects a meshopt source at buffer zero when no BIN chunk exists', async () => {
  const glb = meshoptGlb();
  const withoutBin = glb.subarray(0, 20 + glb.readUInt32LE(12));
  withoutBin.writeUInt32LE(withoutBin.length, 8);
  const { parse, requests, report } = await loadWithRealParser(withoutBin);
  expect(report).toEqual({ loaded: [], failed: [{ id: 'duck', reason: 'load-error' }] });
  expect(requests).not.toHaveBeenCalled();
  expect(parse.mock.calls.length).toBe(0);
});

it.each(['BIN', 'data URI'] as const)('loads a placeholder-backed meshopt view sourced from %s bytes', async (source) => {
  const inlineData = source === 'data URI';
  const positions = { ...positionView, extensions: {
    [meshopt]: inlineData ? { ...compression, buffer: 2, byteOffset: 0 } : compression,
  } };
  const { parse, requests, report } = await loadWithRealParser(meshoptGlb(positions, { inlineData }));
  expect(report).toEqual({ loaded: ['duck'], failed: [] });
  expect(parse).toHaveBeenCalledOnce();
  expect(requests.mock.calls.map(([url]) => url))
    .toEqual(inlineData ? [expect.stringMatching(/^data:application\/octet-stream;base64,/)] : []);
});

it('rejects optional meshopt on a placeholder before invoking the parser or FileLoader without a decoder', async () => {
  const { parse, requests, report } = await loadWithRealParser(meshoptGlb(undefined, { required: false }), false);
  expect(report).toEqual({ loaded: [], failed: [{ id: 'duck', reason: 'load-error' }] });
  expect.soft(requests.mock.calls.map(([url]) => url)).toEqual([]);
  expect(parse.mock.calls.length).toBe(0);
});

it('lets the parser reject required meshopt on a placeholder without a decoder', async () => {
  const { parse, requests, report } = await loadWithRealParser(meshoptGlb(), false);
  expect(report).toEqual({ loaded: [], failed: [{ id: 'duck', reason: 'load-error' }] });
  expect(requests).not.toHaveBeenCalled();
  expect(parse).toHaveBeenCalledOnce();
});

it('uses the real core buffer for optional meshopt without a decoder', async () => {
  const positions = { ...positionView, buffer: 0, extensions: { [meshopt]: compression } };
  const glb = meshoptGlb(positions, { required: false, placeholder: false });
  const { parse, requests, report } = await loadWithRealParser(glb, false);
  expect(report).toEqual({ loaded: ['duck'], failed: [] });
  expect(requests).not.toHaveBeenCalled();
  expect(parse).toHaveBeenCalledOnce();
});

it('cancels one load of a URL without cancelling another load of the same URL', async () => {
  const requests: Request[] = [];
  const responses: ReturnType<typeof Promise.withResolvers<Response>>[] = [];
  const started = Promise.withResolvers<void>();
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const response = Promise.withResolvers<Response>();
    requests.push(request);
    responses.push(response);
    request.signal.addEventListener('abort', () => response.reject(request.signal.reason), { once: true });
    started.resolve();
    return response.promise;
  }));
  const first = new AbortController();
  const url = `${origin}/same.glb`;
  const discarded = vi.fn();
  const accepted = vi.fn();
  const duck = loadModels(['duck'], { duck: url }, { signal: first.signal, onProgress: vi.fn(), onModel: discarded });
  await started.promise;
  const cv = loadModels(['cv'], { cv: url }, { onProgress: vi.fn(), onModel: accepted });
  await vi.dynamicImportSettled();
  first.abort();
  expect(await duck).toEqual({ loaded: [], failed: [] });
  for (const response of responses) response.resolve(reply());

  expect.soft(await cv).toEqual({ loaded: ['cv'], failed: [] });
  expect.soft(requests.map(({ signal }) => signal.aborted)).toEqual([true, false]);
  expect(discarded).not.toHaveBeenCalled();
  expect(accepted).toHaveBeenCalledTimes(1);
  for (const [, model] of accepted.mock.calls) disposeObject(model);
});

it.each(['dispose', 'timeout'])('lets an embedded PNG finish decoding and revokes its blob URL after %s', async (mode) => {
  vi.useFakeTimers();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=', 'base64');
  const base = roomGlb({
    buffers: [{ byteLength: 72 + png.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 48 },
      { buffer: 0, byteOffset: 48, byteLength: 24 },
      { buffer: 0, byteOffset: 72, byteLength: png.length },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }], images: [{ bufferView: 2, mimeType: 'image/png' }],
  });
  const pad = Buffer.alloc((4 - png.length % 4) % 4);
  const glb = Buffer.concat([base, png, pad]);
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(72 + png.length + pad.length, 20 + glb.readUInt32LE(12));
  const imageResponse = Promise.withResolvers<Response>();
  const imageRequest = Promise.withResolvers<AbortSignal>();
  const parserDone = Promise.withResolvers<void>();
  const created = vi.fn(() => 'blob:embedded-room-test');
  const revoked = vi.fn();
  vi.stubGlobal('URL', new Proxy(URL, {
    get(target, key, receiver) {
      if (key === 'createObjectURL') return created;
      if (key === 'revokeObjectURL') return revoked;
      return Reflect.get(target, key, receiver);
    },
  }));
  class Bitmap { close = vi.fn(); }
  const bitmap = new Bitmap();
  vi.stubGlobal('ImageBitmap', Bitmap);
  vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    if (input === 'blob:embedded-room-test') {
      const signal = init!.signal!;
      signal.addEventListener('abort', () => imageResponse.reject(signal.reason), { once: true });
      imageRequest.resolve(signal);
      return imageResponse.promise;
    }
    return Promise.resolve(reply(glb));
  }));
  const releases = { geometry: vi.fn(), material: vi.fn(), texture: vi.fn() };
  const parse = GLTFLoader.prototype.parse;
  vi.spyOn(GLTFLoader.prototype, 'parse').mockImplementationOnce(function (data, path, onLoad, onError) {
    parse.call(this, data, path, (asset) => {
      asset.scene.traverse((node) => {
        if (!(node instanceof Mesh)) return;
        node.geometry.addEventListener('dispose', releases.geometry);
        node.material.addEventListener('dispose', releases.material);
        node.material.map?.addEventListener('dispose', releases.texture);
      });
      onLoad(asset);
      parserDone.resolve();
    }, onError);
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const lifetime = new AbortController();
  const onModel = vi.fn();
  const done = loadModels(['duck'], { duck: `${origin}/embedded.glb` }, { signal: lifetime.signal, timeoutMs: 25, onProgress: vi.fn(), onModel });
  const signal = await imageRequest.promise;
  if (mode === 'dispose') lifetime.abort();
  else await vi.advanceTimersByTimeAsync(25);
  expect(await done).toEqual({ loaded: [], failed: mode === 'timeout' ? [{ id: 'duck', reason: 'timeout' }] : [] });
  imageResponse.resolve(new Response(Uint8Array.from(png), { headers: { 'Content-Type': 'image/png' } }));
  await parserDone.promise;

  expect.soft(signal.aborted).toBe(false);
  expect.soft(created).toHaveBeenCalledTimes(1);
  expect.soft(revoked.mock.calls).toEqual([['blob:embedded-room-test']]);
  expect.soft(bitmap.close).toHaveBeenCalledTimes(1);
  expect(onModel).not.toHaveBeenCalled();
  for (const release of Object.values(releases)) expect.soft(release).toHaveBeenCalledTimes(1);
});

it('loads glTF JSON with a self-contained data buffer', async () => {
  const glb = roomGlb();
  const jsonEnd = 20 + glb.readUInt32LE(12);
  const json = JSON.parse(glb.subarray(20, jsonEnd).toString());
  json.buffers[0].uri = `data:application/octet-stream;base64,${glb.subarray(jsonEnd + 8).toString('base64')}`;
  const nativeFetch = fetch;
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith('data:')) return nativeFetch(input, init);
    return Promise.resolve(new Response(JSON.stringify(json)));
  }));
  const loaded = vi.fn((_id: string, root: Group) => disposeObject(root));
  expect(await loadModels(['duck'], { duck: `${origin}/self-contained.gltf` }, { onModel: loaded, onProgress: vi.fn() }))
    .toEqual({ loaded: ['duck'], failed: [] });
  expect(loaded).toHaveBeenCalledTimes(1);
});

it.each(['known', 'unknown'] as const)('uses indeterminate progress across a stream error when %s finishes first', async (first) => {
  const bytes = Uint8Array.from(roomGlb());
  function response(knownLength: boolean) {
    let body!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({ start: (controller) => { body = controller; } });
    const headers = knownLength ? { 'Content-Length': String(bytes.length) } : undefined;
    return { body, response: new Response(stream, { headers }) };
  }
  const known = response(true);
  const broken = response(true);
  const unknown = response(false);
  const replies = { '/known.glb': known.response, '/broken.glb': broken.response, '/unknown.glb': unknown.response };
  const fetch = vi.fn<typeof globalThis.fetch>(async (url) => replies[String(url) as keyof typeof replies]);
  const onProgress = vi.fn<(n: number | null) => void>();
  const onModel = vi.fn((_id: string, root: Group) => disposeObject(root));
  const done = loadModels(['duck', 'arcade', 'cv'], {
    duck: '/known.glb', arcade: '/broken.glb', cv: '/unknown.glb',
  }, { fetch, onProgress, onModel });
  const streams = { known, unknown };
  const other = streams[first === 'known' ? 'unknown' : 'known'];
  streams[first].body.enqueue(bytes);
  streams[first].body.close();
  other.body.enqueue(bytes.subarray(0, bytes.length / 2));
  broken.body.enqueue(bytes.subarray(0, bytes.length / 4));
  await vi.waitFor(() => expect(onModel).toHaveBeenCalledTimes(1));
  if (first === 'known') expect.soft(onProgress).toHaveBeenLastCalledWith(null);
  else expect.soft(onProgress.mock.lastCall![0]).toBeCloseTo((1 + 0.5 + 0.25) / 3);
  broken.body.error(new Error('Stream interrupted'));
  other.body.enqueue(bytes.subarray(bytes.length / 2));
  other.body.close();
  expect(await done).toEqual({ loaded: ['duck', 'cv'], failed: [{ id: 'arcade', reason: 'load-error' }] });
  const fractions = onProgress.mock.calls.map(([value]) => value);
  expect(fractions[0]).toBeNull();
  expect(fractions.at(-1)).toBe(1);
  expect(fractions.slice(0, -1).every((value) => value === null || value < 0.99)).toBe(true);
});

it('aborts an oversized stream that never ends and does not parse it', async () => {
  let aborted = false;
  const parse = parseStub();
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array(3_000_001)); },
    cancel,
  });
  const fetch = vi.fn<typeof globalThis.fetch>(async (_url, options) => {
    options!.signal!.addEventListener('abort', () => { aborted = true; });
    return new Response(stream);
  });
  const result = await loadModels(['duck'], { duck: '/oversized.glb' }, {
    fetch, parse, onModel: vi.fn(), onProgress: vi.fn(), timeoutMs: 120,
  });
  expect(result).toEqual({ loaded: [], failed: [{ id: 'duck', reason: 'too-large' }] });
  expect(aborted).toBe(true);
  expect(cancel).toHaveBeenCalledOnce();
  expect(parse).not.toHaveBeenCalled();
});

it('rejects a GLB with a second JSON chunk before the parser can read it', async () => {
  const base = roomGlb();
  const extra = roomGlb({ buffers: [{ uri: '/external.bin', byteLength: 72 }] });
  const model = Buffer.concat([base, extra.subarray(12, 20 + extra.readUInt32LE(12))]);
  model.writeUInt32LE(model.length, 8);
  const request = vi.fn<typeof fetch>(async () => reply(model));
  const parse = vi.fn();
  const onModel = vi.fn();
  expect(await loadModels(['duck'], { duck: '/duplicate.glb' }, { fetch: request, parse, onModel, onProgress: vi.fn() }))
    .toEqual({ loaded: [], failed: [{ id: 'duck', reason: 'load-error' }] });
  expect(parse).not.toHaveBeenCalled();
  expect(onModel).not.toHaveBeenCalled();
});
