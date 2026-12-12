import type { RoomObjectDef } from './types';

// Đơn vị mét, trục Y hướng lên và mặt sàn ở y = 0.
export const ROOM_OBJECTS: readonly RoomObjectDef[] = [
  {
    id: 'duck', label: 'Duckcy', kind: 'duck', sourceRef: 'profile', model: 'duck',
    placeholder: { shape: 'duck', color: '#ffd44d' },
    position: [0.8, 0, -4.6], rotationY: 0, size: [0.9, 1, 0.8],
  },
  {
    id: 'bookshelf', label: 'About me', kind: 'prop', sourceRef: 'about', model: 'bookshelf',
    placeholder: { shape: 'tower', color: '#a67150' },
    position: [-1.5, 0, -6.9], rotationY: 0, size: [1, 1.9, 0.6],
  },
  {
    id: 'skill-devops', label: 'DevOps skills', kind: 'prop', sourceRef: 'skills:devops', model: 'skill-devops',
    placeholder: { shape: 'tower', color: '#3a86ff' },
    position: [6.9, 0, -1.8], rotationY: -Math.PI / 2, size: [0.8, 1.3, 0.65],
  },
  {
    id: 'skill-languages', label: 'Languages & frameworks', kind: 'prop',
    sourceRef: 'skills:backend', model: 'skill-languages',
    placeholder: { shape: 'box', color: '#775bdf' },
    position: [6.9, 0, -0.6], rotationY: -Math.PI / 2, size: [0.85, 0.9, 0.65],
  },
  {
    id: 'skill-data', label: 'Data & storage', kind: 'prop', sourceRef: 'skills:data', model: 'skill-data',
    placeholder: { shape: 'cylinder', color: '#21a0a0' },
    position: [6.9, 0, 0.6], rotationY: -Math.PI / 2, size: [0.7, 1.1, 0.7],
  },
  {
    id: 'skill-practices', label: 'Engineering practices', kind: 'prop',
    sourceRef: 'skills:practices', model: 'skill-practices',
    placeholder: { shape: 'box', color: '#df744a' },
    position: [6.9, 0, 1.8], rotationY: -Math.PI / 2, size: [0.85, 0.95, 0.65],
  },
  {
    id: 'project-sblt-cup', label: 'SBLT CUP', kind: 'prop',
    sourceRef: 'project:sblt-cup', model: 'project-sblt-cup',
    placeholder: { shape: 'cone', color: '#e5af42' },
    position: [-1.6, 0, 6.9], rotationY: Math.PI, size: [0.7, 1.1, 0.7],
  },
  {
    id: 'project-classes369', label: 'Classes369', kind: 'prop',
    sourceRef: 'project:classes369', model: 'project-classes369',
    placeholder: { shape: 'box', color: '#52ad68' },
    position: [0, 0, 6.9], rotationY: Math.PI, size: [0.85, 1.1, 0.85],
  },
  {
    id: 'project-investor-ai', label: 'Investor AI', kind: 'prop',
    sourceRef: 'project:investor-ai', model: 'project-investor-ai',
    placeholder: { shape: 'tower', color: '#a168cd' },
    position: [1.6, 0, 6.9], rotationY: Math.PI, size: [0.75, 1.35, 0.75],
  },
  {
    id: 'exp-nestscale', label: 'NestScale', kind: 'prop', sourceRef: 'experience:0', model: 'exp-nestscale',
    placeholder: { shape: 'box', color: '#ef8962' },
    position: [-6.9, 0, -1.6], rotationY: Math.PI / 2, size: [0.8, 1.05, 0.8],
  },
  {
    id: 'exp-utc', label: 'UTC', kind: 'prop', sourceRef: 'experience:1', model: 'exp-utc',
    placeholder: { shape: 'tower', color: '#5476b0' },
    position: [-6.9, 0, 0], rotationY: Math.PI / 2, size: [0.8, 1.25, 0.8],
  },
  {
    id: 'exp-sfit', label: 'SFIT Club', kind: 'prop', sourceRef: 'experience:2', model: 'exp-sfit',
    placeholder: { shape: 'sphere', color: '#42b8c9' },
    position: [-6.9, 0, 1.6], rotationY: Math.PI / 2, size: [0.75, 0.75, 0.75],
  },
  {
    id: 'certificate', label: 'Certificate', kind: 'prop', sourceRef: 'certificate', model: 'certificate',
    placeholder: { shape: 'box', color: '#d3aa67' },
    position: [-4, 0, -2.1], rotationY: 0, size: [0.8, 1.05, 0.5],
  },
  {
    id: 'contact', label: 'Contact', kind: 'prop', sourceRef: 'contact', model: 'contact',
    placeholder: { shape: 'box', color: '#499eb5' },
    position: [-1.95, 0, -4.4], rotationY: Math.PI / 2, size: [0.75, 0.85, 0.65],
  },
  {
    id: 'cv', label: 'Download CV', kind: 'prop', sourceRef: 'cv', model: 'cv',
    placeholder: { shape: 'box', color: '#d8d4cb' },
    position: [1.5, 0, -6.9], rotationY: 0, size: [0.75, 0.8, 0.55],
  },
  {
    id: 'arcade', label: 'Cloud Rescue', kind: 'game', sourceRef: 'game', model: 'arcade',
    placeholder: { shape: 'tower', color: '#e46c8b' },
    position: [1.95, 0, 4], rotationY: -Math.PI / 2, size: [0.9, 1.6, 0.8],
  },
  {
    id: 'theme-lamp', label: 'Change theme', kind: 'theme', sourceRef: 'theme', model: 'theme-lamp',
    placeholder: { shape: 'cone', color: '#ffc778' },
    position: [1.8, 0, 1.8], rotationY: -3 * Math.PI / 4, size: [0.7, 1.25, 0.7],
  },
];

export function getObject(id: string): RoomObjectDef | undefined {
  return ROOM_OBJECTS.find((object) => object.id === id);
}
