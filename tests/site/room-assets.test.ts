import { spawnSync } from 'node:child_process';
import { closeSync, copyFileSync, linkSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { checkBudget, checkDecorGlb, parseGlbStats } from '../../scripts/room-assets.mjs';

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
  models: string; decor: string; raw: string; outside: string; run(input: string, output: string): ReturnType<typeof runCli>;
  cli(...args: string[]): ReturnType<typeof runCli>; source: Buffer; optimized: Buffer;
}) => T, optimized = glb({ extras: { phase: 'optimized' } })) {
  return withTemp((temp) => {
    const script = join(temp, 'scripts/room-assets.mjs');
    const models = join(temp, 'src/room/models');
    const decor = join(models, 'decor');
    const raw = join(temp, 'raw');
    const outside = join(temp, 'other');
    const bin = join(temp, 'bin');
    for (const path of ['scripts', decor, raw, outside, bin].map((path) => resolve(temp, path))) {
      mkdirSync(path, { recursive: true });
    }
    copyFileSync(resolve('scripts/room-assets.mjs'), script);
    copyFileSync(resolve('src/room/registry.ts'), join(temp, 'src/room/registry.ts'));
    copyFileSync(resolve('src/room/decor-layout.ts'), join(temp, 'src/room/decor-layout.ts'));
    const source = glb({ extras: { phase: 'raw' } });
    const fixturePath = join(temp, 'optimizer-fixture.glb');
    writeFileSync(fixturePath, optimized);
    writeFileSync(join(raw, 'duck.glb'), source);
    writeFileSync(join(bin, 'npx'), '#!/bin/sh\ncp -- "$ROOM_ASSET_FIXTURE" "$5"\n', { mode: 0o755 });
    const env = { ...process.env, PATH: bin + delimiter + process.env.PATH, ROOM_ASSET_FIXTURE: fixturePath };
    const cli = (...args: string[]) => runCli(temp, script, args, env);
    const run = (input: string, output: string) => cli(input, '--out', output);
    return test({ models, decor, raw, outside, run, cli, source, optimized });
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

const triangles = (count: number) => glb({
  accessors: [{ count: count * 3 }],
  meshes: [{ primitives: [{ indices: 0 }] }],
  nodes: [{ mesh: 0 }],
});
const nodes = (count: number) => glb({ nodes: Array.from({ length: count }, () => ({})) });
const emptyPaddingSize = glb({ extras: { padding: '' } }).length;
const exactByteLimit = glb({ extras: { padding: 'x'.repeat(45_000 - emptyPaddingSize) } });

const decorCaps = [
  ['triangles', triangles(1_000), triangles(1_001), /Triangle count 1001 exceeds 1000/],
  ['texture', textured(webp('VP8L', 200, 512), 'image/webp'), textured(webp('VP8L', 200, 513), 'image/webp'), /Texture dimension 513 px exceeds 512 px/],
  ['byte size', exactByteLimit, Buffer.concat([exactByteLimit, Buffer.alloc(1)]), /45001.*45000/],
  ['nodes', nodes(64), nodes(65), /Node count exceeds 64/],
] as const;

describe('decor asset budgets', () => {
  it.each(decorCaps)('accepts the %s cap and rejects one above it', (name, valid, invalid, diagnostic) => {
    if (name === 'byte size') expect(valid).toHaveLength(45_000);
    expect(checkDecorGlb(valid)).toEqual([]);
    expect(checkDecorGlb(invalid)).toEqual([expect.stringMatching(diagnostic)]);
  });

  it.each(decorCaps)('publishes the %s cap and leaves an existing destination intact when over it', (_name, valid, invalid, diagnostic) => {
    fakeProject(({ run, source, raw, decor }) => {
      const result = run(join(raw, 'duck.glb'), join(decor, 'decor-planter.glb'));
      expect(result.status).toBe(0);
      expect(readFileSync(join(decor, 'decor-planter.glb'))).toEqual(valid);
      expect(readFileSync(join(raw, 'duck.glb'))).toEqual(source);
    }, valid);
    fakeProject(({ run, source, raw, decor }) => {
      const destination = join(decor, 'decor-planter.glb');
      writeFileSync(destination, source);
      const result = run(join(raw, 'duck.glb'), destination);
      expect(result.status).toBe(1);
      expect(result.output).toMatch(diagnostic);
      expect(readFileSync(destination)).toEqual(source);
    }, invalid);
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

  it('uses the decor optimizer profile only for an explicit output in the decor directory', () => {
    fakeProject(({ cli, raw, decor, models, outside }) => {
      const input = join(raw, 'decor-planter.glb');
      const destination = join(decor, 'decor-planter.glb');
      const option = '--dry-run';
      const valid = cli(input, '--out', destination, option);
      expect(valid.status).toBe(0);
      expect(valid.output.trim()).toBe('npx --yes @gltf-transform/cli@4.5.1 optimize <input.glb> <output.glb> --compress meshopt --texture-compress webp --texture-size 512');
      for (const output of [
        join(decor, 'decor-unknown.glb'), join(decor, 'planter.glb'), join(decor, 'duck.glb'),
        join(models, 'decor-planter.glb'), join(outside, 'decor-planter.glb'),
      ]) {
        expect(cli(input, '--out', output, option).status).toBe(1);
      }
      expect(cli(input, option).status).toBe(1);
    });
  });

  it('allows an alias into the decor group and rejects source identity and symlinks out', () => {
    fakeProject(({ cli, run, raw, outside, decor, source, optimized }) => {
      const input = join(raw, 'duck.glb');
      const alias = join(outside, 'decor');
      symlinkSync(decor, alias, 'dir');
      const allowed = join(alias, 'decor-planter.glb');
      const dryRun = cli(input, '--out', allowed, '--dry-run');
      expect(dryRun.status).toBe(0);
      expect(dryRun.output).toContain('--texture-size 512');
      expect(run(input, allowed).status).toBe(0);
      expect(readFileSync(allowed)).toEqual(optimized);
      expect(run(allowed, join(decor, 'decor-planter.glb')).status).toBe(1);

      const target = join(outside, 'decor-planter.glb');
      const destination = join(decor, 'decor-wall-shelf.glb');
      writeFileSync(target, source);
      symlinkSync(target, destination, 'file');
      expect(run(input, destination).status).toBe(1);
      expect(readFileSync(target)).toEqual(source);
      expect(readFileSync(destination)).toEqual(source);

      renameSync(decor, decor + '-original');
      symlinkSync(outside, decor, 'dir');
      expect(run(input, join(decor, 'decor-planter.glb')).status).toBe(1);
      expect(readFileSync(target)).toEqual(source);
    });
  });

  it.each(['optimize', 'dry-run'] as const)('rejects a decor directory symlink into the interactive group on %s', (mode) => {
    fakeProject(({ cli, raw, models, decor, source }) => {
      renameSync(decor, decor + '-original');
      symlinkSync(models, decor, 'dir');
      const existing = join(models, 'duck.glb');
      writeFileSync(existing, source);
      const flags = mode === 'dry-run' ? ['--dry-run'] : [];
      const result = cli(join(raw, 'duck.glb'), '--out', join(decor, 'duck.glb'), ...flags);
      expect(result.status).toBe(1);
      expect(result.output).toMatch(/models group.*symlink/i);
      expect(readFileSync(existing)).toEqual(source);
    });
  });

  it.each(['optimize', 'dry-run'] as const)('rejects an interactive directory symlink into the decor group on %s', (mode) => {
    fakeProject(({ cli, raw, models, decor, outside, source }) => {
      const actualDecor = join(outside, 'decor');
      renameSync(decor, actualDecor);
      renameSync(models, models + '-original');
      symlinkSync(actualDecor, models, 'dir');
      const existing = join(actualDecor, 'decor-planter.glb');
      writeFileSync(existing, source);
      const flags = mode === 'dry-run' ? ['--dry-run'] : [];
      const result = cli(join(raw, 'duck.glb'), '--out', join(models, 'decor-planter.glb'), ...flags);
      expect(result.status).toBe(1);
      expect(result.output).toMatch(/models group.*symlink/i);
      expect(readFileSync(existing)).toEqual(source);
    });
  });

  it.each(['optimize', 'dry-run'] as const)('rejects decor input into the interactive registry on %s', (mode) => {
    fakeProject(({ cli, raw, models, decor, source }) => {
      const input = join(decor, 'decor-planter.glb');
      const alias = join(raw, 'unclassified-export.glb');
      const plainId = join(raw, 'planter.glb');
      const rawAlias = join(raw, 'unclassified-raw.glb');
      const existing = join(models, 'duck.glb');
      writeFileSync(input, source);
      writeFileSync(plainId, source);
      writeFileSync(existing, source);
      symlinkSync(input, alias);
      symlinkSync(plainId, rawAlias);
      const flags = mode === 'dry-run' ? ['--dry-run'] : [];
      for (const candidate of [input, alias, plainId, rawAlias]) {
        const result = cli(candidate, '--out', existing, ...flags);
        expect.soft(result.status).toBe(1);
        expect.soft(result.output).toMatch(/decor input.*interactive/i);
      }
      expect(readFileSync(existing)).toEqual(source);
    });
  });

  it.each([
    ['decor', 'optimize'], ['decor', 'dry-run'],
    ['interactive', 'optimize'], ['interactive', 'dry-run'],
  ] as const)('identifies a neutrally named hard link to the %s registry on %s', (group, mode) => {
    fakeProject(({ cli, raw, models, decor, source }) => {
      const registered = group === 'decor' ? join(decor, 'decor-planter.glb') : join(models, 'cv.glb');
      const output = group === 'decor' ? join(models, 'duck.glb') : join(decor, 'decor-planter.glb');
      const input = join(raw, 'unclassified-export.glb');
      writeFileSync(registered, source);
      writeFileSync(output, source);
      linkSync(registered, input);
      const flags = mode === 'dry-run' ? ['--dry-run'] : [];
      const result = cli(input, '--out', output, ...flags);
      expect(result.status).toBe(1);
      expect(result.output).toMatch(/input requires .* registry/i);
      expect(readFileSync(output)).toEqual(source);
      expect(readFileSync(registered)).toEqual(source);
    });
  });

  it.each(['decor', 'interactive'] as const)('optimizes a hard link into the same %s group', (group) => {
    fakeProject(({ run, raw, models, decor, source, optimized }) => {
      const registered = group === 'decor' ? join(decor, 'decor-planter.glb') : join(models, 'cv.glb');
      const output = group === 'decor' ? join(decor, 'decor-wall-shelf.glb') : join(models, 'duck.glb');
      const input = join(raw, 'unclassified-export.glb');
      writeFileSync(registered, source);
      linkSync(registered, input);
      expect(run(input, output).status).toBe(0);
      expect(readFileSync(output)).toEqual(optimized);
      expect(readFileSync(registered)).toEqual(source);
    });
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
