import type { RoomId } from './house';
import type { ThemeKey } from './types';

export interface ThemeScene {
  sky: string;
  fog: string;
  ambient: { color: string; intensity: number };
  key: { color: string; intensity: number; direction: [number, number, number] };
  windowGlow: string;
  floor: string;
  wall: string;
  shell?: { floor: string; wall: string };
}

export const ROOM_FINISHES: Readonly<Record<RoomId, {
  floor: 'tile' | 'plank' | 'plaster' | 'fabric';
  floorTint: string;
  wallTint: string;
  darkFloor: string;
  darkWall: string;
}>> = {
  hall: { floor: 'tile', floorTint: '#fff4de', wallTint: '#fff0d9', darkFloor: '#918b80', darkWall: '#8b8376' },
  duckcy: { floor: 'plank', floorTint: '#f2ca9f', wallTint: '#ffe0b9', darkFloor: '#956d49', darkWall: '#88654c' },
  skills: { floor: 'plank', floorTint: '#b8d4e3', wallTint: '#cee9ed', darkFloor: '#4e829c', darkWall: '#4e788d' },
  projects: { floor: 'plaster', floorTint: '#d8dce6', wallTint: '#e1dcef', darkFloor: '#787a7c', darkWall: '#707275' },
  experience: { floor: 'plank', floorTint: '#b99482', wallTint: '#e5c6bd', darkFloor: '#624234', darkWall: '#71594c' },
};

const scenes: Record<ThemeKey, ThemeScene> = {
  dark: {
    sky: '#05070f',
    fog: '#05070f',
    ambient: { color: '#a4b2ef', intensity: 0.7 },
    key: { color: '#ffe7b4', intensity: 1.4, direction: [3, 6, 4] },
    windowGlow: '#f7d154',
    floor: '#22283d',
    wall: '#171e32',
    shell: { floor: '#536278', wall: '#424f64' },
  },
  light: {
    sky: '#f0f2f8',
    fog: '#f0f2f8',
    ambient: { color: '#e8efff', intensity: 1.15 },
    key: { color: '#fff7e6', intensity: 2.4, direction: [3, 6, 4] },
    windowGlow: '#d4a800',
    floor: '#b9c3d3',
    wall: '#dfe5f1',
  },
  forest: {
    sky: '#0a1a0f',
    fog: '#0a1a0f',
    ambient: { color: '#a4cfb2', intensity: 0.75 },
    key: { color: '#d8f4bd', intensity: 1.45, direction: [3, 6, 4] },
    windowGlow: '#4ade80',
    floor: '#344638',
    wall: '#243c2c',
    shell: { floor: '#59705f', wall: '#506856' },
  },
  ocean: {
    sky: '#020b18',
    fog: '#020b18',
    ambient: { color: '#90b7e8', intensity: 0.75 },
    key: { color: '#bce9f5', intensity: 1.35, direction: [3, 6, 4] },
    windowGlow: '#22d3ee',
    floor: '#25384d',
    wall: '#152d42',
    shell: { floor: '#506f83', wall: '#435f73' },
  },
  sunset: {
    sky: '#0f0a05',
    fog: '#0f0a05',
    ambient: { color: '#dcb69f', intensity: 0.7 },
    key: { color: '#ffd5ac', intensity: 1.55, direction: [3, 6, 4] },
    windowGlow: '#f97316',
    floor: '#49362d',
    wall: '#422c26',
    shell: { floor: '#795e4e', wall: '#6c5346' },
  },
};

export function themeScene(theme: string): ThemeScene {
  return Object.hasOwn(scenes, theme) ? scenes[theme as ThemeKey] : scenes.dark;
}
