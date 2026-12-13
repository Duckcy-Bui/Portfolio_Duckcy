import { expect, it } from 'vitest';
import { DECOR_MODEL_URLS, MODEL_URLS, decorModelUrlsFromGlob, modelUrlsFromGlob } from '../../src/room/models';
import { ROOM_OBJECTS } from '../../src/room/registry';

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
