import { expect, it } from 'vitest';
import { modelUrlsFromGlob } from '../../src/room/models';
import { ROOM_OBJECTS } from '../../src/room/registry';

it('maps a fake glob to the model names used by the registry', () => {
  const assets = Object.fromEntries(ROOM_OBJECTS.map(({ model }, index) => [`./models/${model}.glb`, `/assets/fake-${index}.glb`]));
  const urls = modelUrlsFromGlob(assets);
  expect(ROOM_OBJECTS.map(({ model }) => urls[model])).toEqual(ROOM_OBJECTS.map((_, index) => `/assets/fake-${index}.glb`));
  expect(Object.keys(urls)).toHaveLength(ROOM_OBJECTS.length);
});
