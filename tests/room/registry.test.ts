import { describe, expect, it } from 'vitest';
import { certificates, experiences, projects, skillGroups } from '../../src/data/portfolio';
import { getObject, ROOM_OBJECTS } from '../../src/room/registry';

describe('ROOM_OBJECTS', () => {
  it('registers the 17 objects once and in order', () => {
    const ids = ROOM_OBJECTS.map(({ id }) => id);

    expect(new Set(ids).size).toBe(17);
    expect(ROOM_OBJECTS.map(({ id, label }) => [id, label])).toEqual([
      ['duck', 'Duckcy'],
      ['bookshelf', 'About me'],
      ['skill-devops', 'DevOps skills'],
      ['skill-languages', 'Languages & frameworks'],
      ['skill-data', 'Data & storage'],
      ['skill-practices', 'Engineering practices'],
      ['project-sblt-cup', 'SBLT CUP'],
      ['project-classes369', 'Classes369'],
      ['project-investor-ai', 'Investor AI'],
      ['exp-nestscale', 'NestScale'],
      ['exp-utc', 'UTC'],
      ['exp-sfit', 'SFIT Club'],
      ['certificate', 'Certificate'],
      ['contact', 'Contact'],
      ['cv', 'Download CV'],
      ['arcade', 'Cloud Rescue'],
      ['theme-lamp', 'Change theme'],
    ]);
    expect(getObject('duck')?.kind).toBe('duck');
    expect(getObject('arcade')?.kind).toBe('game');
    expect(getObject('theme-lamp')?.kind).toBe('theme');
    expect(getObject('unknown')).toBeUndefined();
  });

  it('defines a model basename and placeholder for each object', () => {
    for (const { id, model, placeholder, size } of ROOM_OBJECTS) {
      expect(model).toBe(id);
      expect(['box', 'cylinder', 'cone', 'sphere', 'tower', 'duck']).toContain(placeholder?.shape);
      expect(placeholder?.color).toMatch(/^#[0-9a-f]{6}$/i);
      expect(size.every((dimension) => dimension > 0)).toBe(true);
    }
  });

  it('uses the approved house placement for every object', () => {
    expect(ROOM_OBJECTS.map(({ id, position, rotationY }) => [id, position, rotationY])).toEqual([
      ['duck', [0.8, 0, -4.6], 0],
      ['bookshelf', [-1.5, 0, -6.9], 0],
      ['skill-devops', [6.9, 0, -1.8], -Math.PI / 2],
      ['skill-languages', [6.9, 0, -0.6], -Math.PI / 2],
      ['skill-data', [6.9, 0, 0.6], -Math.PI / 2],
      ['skill-practices', [6.9, 0, 1.8], -Math.PI / 2],
      ['project-sblt-cup', [-1.6, 0, 6.9], Math.PI],
      ['project-classes369', [0, 0, 6.9], Math.PI],
      ['project-investor-ai', [1.6, 0, 6.9], Math.PI],
      ['exp-nestscale', [-6.9, 0, -1.6], Math.PI / 2],
      ['exp-utc', [-6.9, 0, 0], Math.PI / 2],
      ['exp-sfit', [-6.9, 0, 1.6], Math.PI / 2],
      ['certificate', [-4, 0, -2.1], 0],
      ['contact', [-1.95, 0, -4.4], Math.PI / 2],
      ['cv', [1.5, 0, -6.9], 0],
      ['arcade', [1.95, 0, 4], -Math.PI / 2],
      ['theme-lamp', [1.8, 0, 1.8], -3 * Math.PI / 4],
    ]);
  });

  it('covers every 2D source', () => {
    expect(certificates[0]).toBeDefined();
    const sources = [
      'profile', 'about', 'certificate', 'contact', 'cv', 'game', 'theme',
      ...skillGroups.map(({ id }) => `skills:${id}`),
      ...projects.map(({ slug }) => `project:${slug}`),
      ...experiences.map((_, index) => `experience:${index}`),
    ];

    expect(ROOM_OBJECTS.map(({ sourceRef }) => sourceRef).sort()).toEqual(sources.sort());
  });
});
