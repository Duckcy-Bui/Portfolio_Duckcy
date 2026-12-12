import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { certificates, experiences, profile, projects, skillGroups, themes } from '../../src/data/portfolio';
import { buildRoomContent } from '../../src/room/content';
import { ROOM_OBJECTS } from '../../src/room/registry';

const privateKeys = ['phone', 'telephone', 'dateOfBirth', 'location'] as const;

describe('buildRoomContent', () => {
  it('provides one panel per object with its 2D route', () => {
    const panels = buildRoomContent();
    const routes: Record<string, string> = {
      duck: '/',
      bookshelf: '/about/',
      'skill-devops': '/skills/',
      'skill-languages': '/skills/',
      'skill-data': '/skills/',
      'skill-practices': '/skills/',
      ...Object.fromEntries(projects.map(({ slug }) => [`project-${slug}`, `/projects/${slug}/`])),
      'exp-nestscale': '/experience/',
      'exp-utc': '/experience/',
      'exp-sfit': '/experience/',
      certificate: '/certificate/',
      contact: '/contact/',
      cv: '/',
      arcade: '/',
      'theme-lamp': '/',
    };

    expect(Object.keys(panels).sort()).toEqual(ROOM_OBJECTS.map(({ id }) => id).sort());
    for (const { id } of ROOM_OBJECTS) {
      const panel = panels[id];
      expect(panel.id === id, id).toBe(true);
      expect(panel.twoDHref === routes[id], id).toBe(true);
      expect(panel.twoDHref.startsWith('/'), id).toBe(true);
      expect(panel.twoDLabel === 'Xem bản 2D', id).toBe(true);
    }
  });

  it('uses the allowed project, skill and experience fields for every panel', () => {
    const panels = buildRoomContent();
    for (const project of projects) {
      const id = `project-${project.slug}`;
      const copy = JSON.stringify(panels[id]);
      for (const value of [project.name, project.category, project.summary, project.role, project.period,
        ...project.stack, project.github]) {
        expect(copy.includes(value), id).toBe(true);
      }
    }

    for (const group of skillGroups) {
      const object = ROOM_OBJECTS.find(({ sourceRef }) => sourceRef === `skills:${group.id}`)!;
      const copy = JSON.stringify(panels[object.id]);
      for (const value of [group.name, group.description, ...group.items.map(({ name }) => name)]) {
        expect(copy.includes(value), object.id).toBe(true);
      }
      for (const { icon } of group.items) {
        expect(copy.includes(icon), object.id).toBe(false);
      }
    }

    for (const [index, experience] of experiences.entries()) {
      const object = ROOM_OBJECTS.find(({ sourceRef }) => sourceRef === `experience:${index}`)!;
      const copy = JSON.stringify(panels[object.id]);
      for (const value of [experience.organization, experience.role, experience.period, experience.category,
        experience.description, experience.location]) {
        expect(copy.includes(value), object.id).toBe(true);
      }
      expect(copy.includes(experience.logo), object.id).toBe(false);
    }
  });

  it('uses allowed fields for the remaining panels', () => {
    const panels = buildRoomContent();
    const certificate = certificates[0];
    const expected = {
      duck: [profile.name, profile.brand, profile.role, profile.summary, ...profile.strengths,
        profile.github, profile.linkedin, profile.facebook, profile.email],
      bookshelf: [profile.summary, profile.objective, profile.university, profile.major, profile.educationPeriod],
      certificate: [certificate.title, certificate.issuer, certificate.issued, certificate.description,
        ...certificate.skills, certificate.url],
      contact: [profile.email, profile.github, profile.linkedin, profile.facebook],
      cv: [profile.cv],
      arcade: ['Cloud Rescue'],
      'theme-lamp': themes.map(({ label }) => label),
    };

    for (const [id, fields] of Object.entries(expected)) {
      const copy = JSON.stringify(panels[id]);
      for (const value of fields) {
        expect(copy.includes(value), id).toBe(true);
      }
    }
  });

  it('never serializes private profile values or keys at any depth', () => {
    const panels = buildRoomContent();
    const payload = JSON.stringify(panels);

    // Chỉ ghi tên trường và kết quả kiểm tra để giá trị riêng tư không xuất hiện khi test lỗi.
    for (const key of privateKeys) {
      expect(payload.includes(profile[key]), key).toBe(false);
    }

    function checkKeys(value: unknown, allowWorkplace: boolean) {
      if (value === null || typeof value !== 'object') return;

      for (const [key, child] of Object.entries(value)) {
        for (const privateKey of privateKeys) {
          if (privateKey === 'location' && allowWorkplace) continue;
          expect(key === privateKey, privateKey).toBe(false);
        }
        checkKeys(child, false);
      }
    }

    for (const { id, sourceRef } of ROOM_OBJECTS) {
      checkKeys(panels[id], sourceRef.startsWith('experience:'));
    }
    for (const key of privateKeys) {
      expect(Object.hasOwn(panels, key), key).toBe(false);
    }
  });

  it('keeps portfolio imports out of every other room TypeScript file', () => {
    const roomDirectory = resolve(import.meta.dirname, '../../src/room');
    const serverContent = resolve(roomDirectory, 'content.ts');

    for (const entry of readdirSync(roomDirectory, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.ts')) continue;
      const path = resolve(entry.parentPath, entry.name);
      if (path === serverContent) continue;

      expect(readFileSync(path, 'utf8').includes('data/portfolio'), path).toBe(false);
    }
  });
});
