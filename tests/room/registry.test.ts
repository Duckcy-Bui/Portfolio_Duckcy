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
    expect(getObject('duck')?.position).toEqual([0, 0, 0]);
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

  it('keeps every footprint on the 6 m floor without overlaps', () => {
    const footprints = ROOM_OBJECTS.map(({ id, position: [x, , z], size: [width, , depth] }) => ({
      id,
      left: x - width / 2,
      right: x + width / 2,
      back: z - depth / 2,
      front: z + depth / 2,
    }));

    for (const [index, footprint] of footprints.entries()) {
      expect(footprint.left, footprint.id).toBeGreaterThanOrEqual(-3);
      expect(footprint.right, footprint.id).toBeLessThanOrEqual(3);
      expect(footprint.back, footprint.id).toBeGreaterThanOrEqual(-3);
      expect(footprint.front, footprint.id).toBeLessThanOrEqual(3);

      for (const other of footprints.slice(index + 1)) {
        const overlaps = footprint.left < other.right && footprint.right > other.left
          && footprint.back < other.front && footprint.front > other.back;
        expect(overlaps, `${footprint.id} overlaps ${other.id}`).toBe(false);
      }
    }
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
