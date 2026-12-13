import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { build } from 'vite';
import { expect, it } from 'vitest';
import { DECOR_MODEL_URLS, MODEL_URLS, decorModelUrlsFromGlob, modelUrlsFromGlob } from '../../src/room/models';
import { ROOM_OBJECTS } from '../../src/room/registry';
import { roomGlb } from '../e2e/fixtures/room-glb';

it('maps a fake glob to the model names used by the registry', () => {
  const assets = Object.fromEntries(ROOM_OBJECTS.map(({ model }, index) => [`./models/${model}.glb`, `/assets/fake-${index}.glb`]));
  const urls = modelUrlsFromGlob(assets);
  expect(ROOM_OBJECTS.map(({ model }) => urls[model])).toEqual(ROOM_OBJECTS.map((_, index) => `/assets/fake-${index}.glb`));
  expect(Object.keys(urls)).toHaveLength(ROOM_OBJECTS.length);
});

it('maps decor URL ids separately from the 17 interactive model URLs', () => {
  expect(decorModelUrlsFromGlob({
    './models/decor/decor-planter.glb': '/p.glb',
    './models/decor/decor-unknown.glb': '/u.glb',
    './models/decor/planter.glb': '/unprefixed.glb',
    './models/decor/nested/decor-wall-shelf.glb': '/nested.glb',
    './models/duck.glb': '/duck.glb',
  })).toEqual({ planter: '/p.glb' });
  expect(Object.keys(MODEL_URLS).every((id) => ROOM_OBJECTS.some(({ model }) => model === id))).toBe(true);
  expect(Object.keys(DECOR_MODEL_URLS).every((id) => !Object.hasOwn(MODEL_URLS, id))).toBe(true);
});

it('bundles the exact 17 interactive URLs and the planter URL with the real Vite globs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'room-models-vite-'));
  try {
    const models = join(root, 'models');
    const decor = join(models, 'decor');
    await mkdir(decor, { recursive: true });
    for (const file of ['models.ts', 'decor-layout.ts']) await copyFile(resolve('src/room', file), join(root, file));
    const fixture = roomGlb();
    await Promise.all([
      ...ROOM_OBJECTS.map(({ model }) => writeFile(join(models, model + '.glb'), fixture)),
      writeFile(join(decor, 'decor-planter.glb'), fixture),
      writeFile(join(decor, 'decor-unknown.glb'), fixture),
    ]);
    const bundle = await build({
      root, configFile: false, logLevel: 'silent',
      build: { write: false, lib: { entry: join(root, 'models.ts'), formats: ['cjs'], fileName: 'models' } },
    });
    if (!Array.isArray(bundle)) throw new Error('Expected output from the Vite library build.');
    const entry = bundle[0]?.output.find((file) => file.type === 'chunk' && file.isEntry);
    if (entry?.type !== 'chunk') throw new Error('Missing model registry bundle.');
    const exports: { DECOR_MODEL_URLS?: Record<string, string>; MODEL_URLS?: Record<string, string> } = {};
    runInNewContext(entry.code, { exports });
    expect(Object.keys(exports.MODEL_URLS ?? {}).sort()).toEqual(ROOM_OBJECTS.map(({ model }) => model).sort());
    expect(Object.keys(exports.MODEL_URLS ?? {})).toHaveLength(17);
    expect(Object.keys(exports.DECOR_MODEL_URLS ?? {})).toEqual(['planter']);
    expect(exports.DECOR_MODEL_URLS?.planter).toMatch(/^data:.*;base64,/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
