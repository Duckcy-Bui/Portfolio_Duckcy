import { spawnSync } from 'node:child_process';
import { closeSync, copyFileSync, linkSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { checkBudget, parseGlbStats } from '../../scripts/room-assets.mjs';

function glb(json: Record<string, unknown>, bin?: Buffer) {
  function chunk(bytes: Buffer, type: number, pad: number) {
    const length = Math.ceil(bytes.length / 4) * 4;
    const chunk = Buffer.alloc(8 + length, pad);
    chunk.writeUInt32LE(length, 0);
    chunk.writeUInt32LE(type, 4);
    bytes.copy(chunk, 8);
    return chunk;
  }
  const chunks = [chunk(Buffer.from(JSON.stringify({ asset: { version: '2.0' }, ...json })), 0x4e4f534a, 0x20)];
  if (bin) chunks.push(chunk(bin, 0x004e4942, 0));
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + chunks.reduce((total, part) => total + part.length, 0), 8);
  return Buffer.concat([header, ...chunks]);
}

function png(width: number, height: number) {
  const bytes = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

function jpeg(width: number, height: number) {
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0xff, 0xc2, 0, 11, 8, 0, 0, 0, 0, 1, 1, 0x11, 0, 0xff, 0xd9]);
  bytes.writeUInt16BE(height, 13);
  bytes.writeUInt16BE(width, 15);
  return bytes;
}

function webp(kind: 'VP8X' | 'VP8L' | 'VP8 ', width: number, height: number) {
  const payload = Buffer.alloc(kind === 'VP8L' ? 5 : 10);
  if (kind === 'VP8X') {
    payload.writeUIntLE(width - 1, 4, 3);
    payload.writeUIntLE(height - 1, 7, 3);
  } else if (kind === 'VP8L') {
    payload[0] = 0x2f;
    payload.writeUInt32LE(((height - 1) << 14) | (width - 1), 1);
  } else {
    Buffer.from([0x9d, 1, 0x2a]).copy(payload, 3);
    payload.writeUInt16LE(width, 6);
    payload.writeUInt16LE(height, 8);
  }
  const bytes = Buffer.alloc(20 + payload.length + payload.length % 2);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WEBP', 8);
  bytes.write(kind, 12);
  bytes.writeUInt32LE(payload.length, 16);
  payload.copy(bytes, 20);
  return bytes;
}

function textured(bytes: Buffer, mime: string) {
  return glb({
    buffers: [{ byteLength: bytes.length + 4 }],
    bufferViews: [{ buffer: 0, byteOffset: 4, byteLength: bytes.length }],
    images: [{ mimeType: mime, bufferView: 0 }],
    textures: [mime === 'image/webp' ? { extensions: { EXT_texture_webp: { source: 0 } } } : { source: 0 }],
  }, Buffer.concat([Buffer.alloc(4), bytes]));
}

function runCli(temp: string, script: string, args: string[], env = process.env) {
  const log = join(temp, 'command.log');
  const fd = openSync(log, 'w');
  try {
    const result = spawnSync(process.execPath, [script, ...args], {
      env, stdio: ['ignore', fd, fd],
    });
    return { status: result.status, output: readFileSync(log, 'utf8') };
  } finally {
    closeSync(fd);
  }
}

function withTemp<T>(run: (temp: string) => T): T {
  const temp = mkdtempSync(join(tmpdir(), 'room-assets-test-'));
  try {
    return run(temp);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function dryRun(...args: string[]) {
  return withTemp((temp) => runCli(temp, resolve('scripts/room-assets.mjs'), [...args, '--dry-run']));
}

function fakeProject<T>(test: (project: {
  models: string; raw: string; outside: string; run(input: string, output: string): ReturnType<typeof runCli>;
  source: Buffer; optimized: Buffer;
}) => T) {
  return withTemp((temp) => {
    const script = join(temp, 'scripts/room-assets.mjs');
    const models = join(temp, 'src/room/models');
    const raw = join(temp, 'raw');
    const outside = join(temp, 'other');
    const bin = join(temp, 'bin');
    for (const path of ['scripts', models, raw, outside, bin].map((path) => resolve(temp, path))) {
      mkdirSync(path, { recursive: true });
    }
    copyFileSync(resolve('scripts/room-assets.mjs'), script);
    copyFileSync(resolve('src/room/registry.ts'), join(temp, 'src/room/registry.ts'));
    const source = glb({ extras: { phase: 'raw' } });
    const optimized = glb({ extras: { phase: 'optimized' } });
    const fixturePath = join(temp, 'optimizer-fixture.glb');
    writeFileSync(fixturePath, optimized);
    writeFileSync(join(raw, 'duck.glb'), source);
    writeFileSync(join(bin, 'npx'), '#!/bin/sh\ncp -- "$ROOM_ASSET_FIXTURE" "$5"\n', { mode: 0o755 });
    const env = { ...process.env, PATH: bin + delimiter + process.env.PATH, ROOM_ASSET_FIXTURE: fixturePath };
    const run = (input: string, output: string) => runCli(temp, script, [input, '--out', output], env);
    return test({ models, raw, outside, run, source, optimized });
  });
}

describe('GLB asset budgets', () => {
  it('reads an indexed TRIANGLES primitive without a BIN chunk and rejects over budget', () => {
    const stats = parseGlbStats(glb({ accessors: [{ count: 24_003 }], meshes: [{ primitives: [{ indices: 0 }] }] }));
    expect(stats).toEqual({ triangles: 8_001, maxTexture: 0 });
    expect(checkBudget(stats)).toEqual([expect.stringMatching(/8[, ]?000/)]);
    expect(checkBudget({ triangles: 8_000, maxTexture: 1_024 })).toEqual([]);
  });

  it('counts strips, fans and unindexed positions and skips every point or line mode', () => {
    const stats = parseGlbStats(glb({
      accessors: [{ count: 12 }, { count: 7 }, { count: 6 }, { count: 1 }],
      meshes: [{ primitives: [
        { mode: 4, attributes: { POSITION: 0 } }, { mode: 5, indices: 1 },
        { mode: 6, attributes: { POSITION: 2 } }, { mode: 5, indices: 3 },
        ...[0, 1, 2, 3].map((mode) => ({ mode, attributes: { POSITION: 0 } })),
      ] }],
    }));
    expect(stats).toEqual({ triangles: 13, maxTexture: 0 });
  });

  it.each([
    ['PNG', png(320, 1025), 'image/png'],
    ['JPEG', jpeg(1025, 320), 'image/jpeg'],
    ['extended WebP', webp('VP8X', 320, 1025), 'image/webp'],
    ['lossless WebP', webp('VP8L', 1025, 320), 'image/webp'],
    ['lossy WebP', webp('VP8 ', 320, 1025), 'image/webp'],
  ])('reads %s dimensions from the BIN chunk', (_kind, bytes, mime) => {
    const stats = parseGlbStats(textured(bytes, mime));
    expect(stats).toEqual({ triangles: 0, maxTexture: 1_025 });
    expect(checkBudget(stats)).toEqual([expect.stringMatching(/1024/)]);
  });

  it('reports unreadable image dimensions and invalid GLB bounds explicitly', () => {
    expect(() => parseGlbStats(textured(Buffer.from('unknown'), 'image/webp'))).toThrow(/texture.*dimensions/i);
    expect(() => parseGlbStats(glb({ textures: [{ extensions: { EXT_texture_webp: { source: 1 } } }] })))
      .toThrow(/texture.*dimensions/i);
    expect(() => parseGlbStats(glb({}).subarray(0, 22))).toThrow(/GLB/i);
  });

  it('decodes percent escapes in an embedded base64 JPEG before reading dimensions', () => {
    const uri = 'data:image/jpeg;base64,' + encodeURIComponent(jpeg(640, 912).toString('base64'));
    expect(parseGlbStats(glb({ images: [{ uri }], textures: [{ source: 0 }] })))
      .toEqual({ triangles: 0, maxTexture: 912 });
  });
});

describe('room-assets CLI', () => {
  it('prints the pinned command without either input or destination paths on dry-run', () => {
    const result = dryRun('/tmp/synthetic-raw/duck-export.glb', '--out', 'src/room/models/duck.glb');
    expect(result.status).toBe(0);
    expect(result.output.trim()).toBe('npx --yes @gltf-transform/cli@4.5.1 optimize <input.glb> <output.glb> --compress meshopt --texture-compress webp --texture-size 1024');
    expect(dryRun('/tmp/synthetic-raw/duck.glb').status).toBe(0);
  });

  it('rejects unknown ids and positional output paths', () => {
    expect(dryRun('/tmp/synthetic-raw/unknown.glb').status).toBe(1);
    expect(dryRun('/tmp/synthetic-raw/duck.glb', '--out', '/tmp/not-in-registry.glb').status).toBe(1);
    expect(dryRun('/tmp/synthetic-raw/duck.glb', '/tmp/duck.glb').status).toBe(1);
  });

  it('refuses an output in another directory or in a symlink to the input directory', () => {
    fakeProject(({ raw, outside, run, source }) => {
      const input = join(raw, 'duck.glb');
      const alias = join(outside, 'alias');
      symlinkSync(raw, alias, 'dir');
      expect.soft(run(input, join(outside, 'duck.glb')).status).toBe(1);
      expect.soft(run(input, join(alias, 'duck.glb')).status).toBe(1);
      expect(readFileSync(input)).toEqual(source);
    });
  });

  it('refuses a source hard link inside the allowed models directory', () => {
    fakeProject(({ models, raw, run, source }) => {
      const input = join(raw, 'duck.glb');
      const output = join(models, 'duck.glb');
      linkSync(input, output);
      expect(run(input, output).status).toBe(1);
      expect(readFileSync(output)).toEqual(source);
    });
  });

  it('runs the optimizer into the models directory by real path, including through an alias', () => {
    fakeProject(({ models, raw, outside, run, source, optimized }) => {
      const input = join(raw, 'duck.glb');
      const alias = join(outside, 'models');
      symlinkSync(models, alias, 'dir');
      const direct = run(input, join(models, 'cv.glb'));
      expect(direct.status).toBe(0);
      expect(readFileSync(join(models, 'cv.glb'))).toEqual(optimized);
      const aliased = run(input, join(alias, 'duck.glb'));
      expect(aliased.status).toBe(0);
      expect(aliased.output).not.toContain(raw);
      expect(readFileSync(join(models, 'duck.glb'))).toEqual(optimized);
      expect(readFileSync(input)).toEqual(source);
    });
  });

  it('lists the room fallback, lazy loading and workflow in one README row', () => {
    const roomRows = readFileSync('README.md', 'utf8').match(/^\| `\/room\/` \|.*$/gm);
    expect(roomRows).toHaveLength(1);
    expect(roomRows![0]).toMatch(/fallback.*on demand.*docs\/room-assets\.md/);
  });
});
