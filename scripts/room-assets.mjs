#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { lstatSync, realpathSync, statSync } from 'node:fs';
import { mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';
import { parseArgs } from 'node:util';
import { DECOR_LAYOUT, isDecorModelId } from '../src/room/decor-layout.ts';
import { getObject, ROOM_OBJECTS } from '../src/room/registry.ts';

const MAX_TRIANGLES = 8_000;
const MAX_TEXTURE = 1_024;
const MAX_DECOR_BYTES = 45_000;
const MAX_DECOR_TRIANGLES = 1_000;
const MAX_DECOR_TEXTURE = 512;
export const MAX_ROOM_GLB_NODES = 64;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function readGlb(bytes) {
  if (bytes.length < 20 || bytes.readUInt32LE(0) !== 0x46546c67
    || bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(8) !== bytes.length
    || bytes.readUInt32LE(16) !== JSON_CHUNK) {
    throw new Error('Invalid GLB 2.0 header.');
  }
  let json;
  let jsonSource;
  let bin;
  for (let offset = 12; offset < bytes.length;) {
    if (offset + 8 > bytes.length) throw new Error('Truncated GLB chunk header.');
    const start = offset + 8;
    const length = bytes.readUInt32LE(offset);
    const end = start + length;
    const type = bytes.readUInt32LE(offset + 4);
    if (length % 4 !== 0 || end > bytes.length) throw new Error('Invalid GLB chunk length.');
    if (type === JSON_CHUNK) {
      if (offset !== 12) throw new Error('GLB contains more than one JSON chunk.');
      jsonSource = bytes.toString('utf8', start, end);
      try { json = JSON.parse(jsonSource); }
      catch { throw new Error('Invalid GLB JSON chunk.'); }
    }
    if (type === BIN_CHUNK) {
      if (bin) throw new Error('GLB contains more than one BIN chunk.');
      bin = bytes.subarray(start, end);
    }
    offset = end;
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('Invalid GLB JSON object.');
  return { json, bin, jsonSource };
}

function triangleCount({ meshes = [], accessors = [], nodes = [] }, countInstances) {
  const counts = meshes.map(() => 0);
  if (countInstances) for (const node of nodes) {
    if (node.mesh === undefined) continue;
    if (!Number.isInteger(node.mesh) || counts[node.mesh] === undefined) throw new Error('Invalid node mesh index.');
    const instanceAccessors = Object.values(node.extensions?.EXT_mesh_gpu_instancing?.attributes ?? {});
    const instances = instanceAccessors.length ? accessors[instanceAccessors[0]]?.count : 1;
    if (!Number.isSafeInteger(instances) || instances < 1 ||
      instanceAccessors.some((index) => accessors[index]?.count !== instances)) throw new Error('Invalid mesh instance count.');
    counts[node.mesh] += instances;
  }
  let triangles = 0;
  for (const [index, { primitives }] of meshes.entries()) {
    for (const { mode = 4, indices, attributes } of primitives) {
      if (mode === 0 || mode === 1 || mode === 2 || mode === 3) continue;
      if (mode !== 4 && mode !== 5 && mode !== 6) throw new Error('Unsupported GLB primitive mode.');
      const count = accessors[indices ?? attributes?.POSITION]?.count;
      if (!Number.isSafeInteger(count) || count < 0) throw new Error('Missing or invalid GLB primitive accessor count.');
      triangles += (mode === 4 ? Math.floor(count / 3) : Math.max(0, count - 2)) * Math.max(1, counts[index]);
      if (!Number.isSafeInteger(triangles)) throw new Error('Invalid GLB triangle total.');
    }
  }
  return triangles;
}

function jpegDimensions(bytes) {
  for (let offset = 2; offset < bytes.length;) {
    if (bytes[offset++] !== 0xff) return;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) return;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) return;
    // Các marker SOF lưu kích thước, trừ DHT, JPG và DAC trong cùng khoảng.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (length >= 8) return [bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3)];
      return;
    }
    offset += length;
  }
}

function webpDimensions(bytes) {
  const end = 8 + bytes.readUInt32LE(4);
  if (end > bytes.length) return;
  for (let offset = 12; offset + 8 <= end;) {
    const length = bytes.readUInt32LE(offset + 4);
    const data = offset + 8;
    const next = data + length + length % 2;
    if (next > end) return;
    const format = bytes.toString('ascii', offset, offset + 4);
    if (format === 'VP8X' && length >= 10) {
      return [1 + bytes.readUIntLE(data + 4, 3), 1 + bytes.readUIntLE(data + 7, 3)];
    }
    if (format === 'VP8L' && length >= 5 && bytes[data] === 0x2f) {
      const dimensions = bytes.readUInt32LE(data + 1);
      return [1 + (dimensions & 0x3fff), 1 + ((dimensions >>> 14) & 0x3fff)];
    }
    if (format === 'VP8 ' && length >= 10 && bytes.readUIntLE(data + 3, 3) === 0x2a019d) {
      return [bytes.readUInt16LE(data + 6) & 0x3fff, bytes.readUInt16LE(data + 8) & 0x3fff];
    }
    offset = next;
  }
}

function imageDimensions(bytes) {
  if (!bytes) return;
  if (bytes.length >= 33 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)
    && bytes.readUInt32BE(8) === 13 && bytes.toString('ascii', 12, 16) === 'IHDR') {
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  }
  if (bytes.length >= 4 && bytes.readUInt16BE(0) === 0xffd8) return jpegDimensions(bytes);
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
    return webpDimensions(bytes);
  }
}

function embeddedBytes(uri) {
  if (typeof uri !== 'string') return;
  const data = /^data:([^,]*),(.*)$/is.exec(uri);
  if (!data) return;
  const payload = data[2].replace(/%([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  return Buffer.from(payload, /;base64$/i.test(data[1]) ? 'base64' : 'latin1');
}

function maxTextureEdge({ images = [], textures = [], buffers = [], bufferViews = [] }, bin) {
  for (const [index, texture] of textures.entries()) {
    const webp = texture?.extensions?.EXT_texture_webp;
    const sources = [texture?.source, webp?.source].filter((source) => source !== undefined);
    if (!sources.length || (webp && webp.source === undefined)
      || sources.some((source) => !Number.isInteger(source) || !images[source])) {
      throw new Error('Cannot read texture dimensions for texture ' + index + ' with an invalid image source.');
    }
  }
  let maxTexture = 0;
  for (const [index, image] of images.entries()) {
    let bytes = embeddedBytes(image?.uri);
    if (image && image.uri === undefined && image.bufferView !== undefined) {
      const view = bufferViews[image.bufferView];
      if (view) {
        const { buffer, byteOffset: start = 0, byteLength: length } = view;
        const uri = buffers[buffer]?.uri;
        const data = uri !== undefined ? embeddedBytes(uri) : buffer === 0 ? bin : undefined;
        if (data && Number.isSafeInteger(start) && start >= 0 && Number.isSafeInteger(length)
          && length > 0 && start + length <= data.length) {
          bytes = data.subarray(start, start + length);
        }
      }
    }
    const dimensions = imageDimensions(bytes);
    if (!dimensions?.every((edge) => edge > 0)) {
      throw new Error('Cannot read texture dimensions for image ' + index + '. Use an embedded PNG, JPEG or WebP.');
    }
    maxTexture = Math.max(maxTexture, ...dimensions);
  }
  return maxTexture;
}

export function measureGlb({ json, bin }, countInstances = false) {
  return { triangles: triangleCount(json, countInstances), maxTexture: maxTextureEdge(json, bin) };
}

export function parseGlbStats(bytes) {
  return measureGlb(readGlb(bytes));
}

function checkNodes(json) {
  const nodes = json.nodes ?? [];
  if (!Array.isArray(nodes)) return ['Invalid GLB nodes.'];
  if (nodes.length > MAX_ROOM_GLB_NODES) return ['Node count exceeds ' + MAX_ROOM_GLB_NODES + '.'];
  for (const node of nodes) for (const [field, length] of [['matrix', 16], ['translation', 3], ['rotation', 4], ['scale', 3]]) {
    if (!node || typeof node !== 'object') return ['Invalid GLB node.'];
    const values = node[field];
    if (values !== undefined && (!Array.isArray(values) || values.length !== length || !values.every(Number.isFinite))) {
      return ['Non-finite node transform or invalid transform length.'];
    }
  }
  return [];
}

function checkGeometryBudget({ triangles, maxTexture }, triangleLimit, textureLimit) {
  const violations = [];
  if (!Number.isSafeInteger(triangles) || triangles < 0) violations.push('Invalid triangle count.');
  else if (triangles > triangleLimit) violations.push('Triangle count ' + triangles + ' exceeds ' + triangleLimit + '.');
  if (!Number.isSafeInteger(maxTexture) || maxTexture < 0) violations.push('Texture dimensions could not be determined.');
  else if (maxTexture > textureLimit) violations.push('Texture dimension ' + maxTexture + ' px exceeds ' + textureLimit + ' px.');
  return violations;
}

export function checkBudget(stats) {
  return checkGeometryBudget(stats, MAX_TRIANGLES, MAX_TEXTURE);
}

export function checkReleaseGlb(glb) {
  const issues = checkNodes(glb.json);
  return issues.length ? issues : checkBudget(measureGlb(glb, true));
}

/** @param {Buffer} bytes @returns {string[]} */
export function checkDecorGlb(bytes) {
  if (bytes.length > MAX_DECOR_BYTES) {
    return ['GLB byte size ' + bytes.length + ' exceeds ' + MAX_DECOR_BYTES + '.'];
  }
  try {
    const glb = readGlb(bytes);
    const issues = checkNodes(glb.json);
    return issues.length ? issues : checkGeometryBudget(measureGlb(glb, true), MAX_DECOR_TRIANGLES, MAX_DECOR_TEXTURE);
  } catch {
    return ['Invalid GLB or unsupported texture dimensions.'];
  }
}

function optimizeArgs(input, output, textureLimit) {
  return ['--yes', '@gltf-transform/cli@4.5.1', 'optimize', input, output,
    '--compress', 'meshopt', '--texture-compress', 'webp', '--texture-size', String(textureLimit)];
}

function isDecorInput(file, decorDirectory) {
  const extension = extname(file);
  return dirname(file) === decorDirectory || (extension.toLowerCase() === '.glb'
    && isDecorModelId(basename(file, extension).replace(/^decor-/i, '')));
}

const interactiveNames = ROOM_OBJECTS.map(({ model }) => model + '.glb');
const decorNames = [...new Set(DECOR_LAYOUT.map(({ model }) => 'decor-' + model + '.glb'))];
const identityOptions = { bigint: true, throwIfNoEntry: false };

function sameFile(left, right) {
  return left && right && left.dev === right.dev && left.ino === right.ino;
}

function matchesRegistryFile(source, directory, names) {
  return source && names.some((name) => sameFile(source, statSync(join(directory, name), identityOptions)));
}

async function main(args) {
  const usage = 'Usage: node scripts/room-assets.mjs <input.glb> [--out src/room/models/<id>.glb | --out src/room/models/decor/decor-<id>.glb] [--dry-run]';
  let options;
  try {
    options = parseArgs({ args, allowPositionals: true, options: {
      out: { type: 'string' }, 'dry-run': { type: 'boolean' },
    } });
  } catch { throw new Error(usage); }
  const { positionals, values } = options;
  if (positionals.length !== 1 || extname(positionals[0]).toLowerCase() !== '.glb' || values.out === '') {
    throw new Error(usage);
  }
  const input = resolve(positionals[0]);
  const models = join(realpathSync(fileURLToPath(new URL('../src/room', import.meta.url))), 'models');
  const decorDirectory = join(models, 'decor');
  if ([models, decorDirectory].some((path) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink())) {
    throw new Error('A standard models group directory is a symlink.');
  }
  const filename = basename(values.out ?? input);
  const requestedOutput = values.out === undefined ? join(models, filename) : resolve(values.out);
  const directory = realpathSync(dirname(requestedOutput));
  const decor = directory === decorDirectory && values.out !== undefined;
  if (decor) {
    const id = filename.match(/^decor-(.+)\.glb$/)?.[1];
    if (!id || !isDecorModelId(id)) throw new Error('Decor output must be named decor-<decor registry id>.glb.');
  } else {
    if (directory !== models) throw new Error('Output must stay in its src/room/models/ group.');
    if (extname(filename) !== '.glb' || !getObject(basename(filename, '.glb'))) {
      throw new Error('Output must be named <room registry id>.glb.');
    }
  }
  const output = join(directory, filename);
  if (lstatSync(output, { throwIfNoEntry: false })?.isSymbolicLink() && dirname(realpathSync(output)) !== directory) {
    throw new Error('Output symlink must stay in its models directory.');
  }
  const sourceStat = statSync(input, identityOptions);
  if (decor && matchesRegistryFile(sourceStat, models, interactiveNames)) {
    throw new Error('Interactive input requires an output in the interactive registry.');
  }
  if (!decor && (isDecorInput(input, decorDirectory)
    || (sourceStat && isDecorInput(realpathSync(input), decorDirectory))
    || matchesRegistryFile(sourceStat, decorDirectory, decorNames))) {
    throw new Error('Decor input requires a decor output outside the interactive registry.');
  }
  const outputStat = statSync(output, identityOptions);
  if (output === input || sameFile(sourceStat, outputStat)) {
    throw new Error('Input and output must be different files.');
  }
  const textureLimit = decor ? MAX_DECOR_TEXTURE : MAX_TEXTURE;
  if (values['dry-run']) {
    console.log(['npx', ...optimizeArgs('<input.glb>', '<output.glb>', textureLimit)].join(' '));
    return;
  }

  const temporary = await mkdtemp(join(directory, '.room-assets-'));
  try {
    // Chỉ thay đích sau khi tệp nén đạt ngân sách.
    const optimized = join(temporary, filename);
    const result = spawnSync('npx', optimizeArgs(input, optimized, textureLimit), { stdio: 'ignore' });
    if (result.error || result.status !== 0) {
      throw new Error('GLB optimizer failed (' + (result.error?.code ?? result.status ?? result.signal) + ').');
    }
    const bytes = await readFile(optimized);
    const interactiveStats = decor ? null : parseGlbStats(bytes);
    const violations = interactiveStats ? checkBudget(interactiveStats) : checkDecorGlb(bytes);
    if (violations.length) throw new Error(violations.join(' '));
    const stats = interactiveStats ?? measureGlb(readGlb(bytes), true);
    await rename(optimized, output);
    console.log(filename + ' passed: ' + stats.triangles + ' triangles, max texture ' + stats.maxTexture + ' px.');
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await main(process.argv.slice(2)); }
  catch (error) {
    console.error(error.code ? 'Room asset file operation failed (' + error.code + ').' : error.message);
    process.exitCode = 1;
  }
}
