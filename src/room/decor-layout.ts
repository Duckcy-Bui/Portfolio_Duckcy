import type { DecorModelId } from './furnishing';
import type { Rect, RoomId } from './house';

export type DecorPlacement = {
  id: string;
  model: DecorModelId;
  room: RoomId;
  position: readonly [number, number, number];
  yaw: number;
  size: readonly [number, number, number];
  wallId: string | null;
};

// Trục Y hướng lên. Mốc là đáy đồ đứng sàn và tâm đồ treo tường.
// Giữ đồ đứng sàn thấp, sát mép tường để chừa tầm nhìn khi xoay Tổng quan.
export const DECOR_LAYOUT: readonly DecorPlacement[] = [
  {
    id: 'hall-bench', model: 'hall-bench', room: 'hall',
    position: [-1.65, 0, -2.20], yaw: 0, size: [0.84, 0.41, 0.36], wallId: null,
  },
  {
    id: 'hall-planter', model: 'planter', room: 'hall',
    position: [-2.23, 0, 1.98], yaw: 0, size: [0.33, 0.39, 0.33], wallId: null,
  },
  {
    id: 'duckcy-window-frame', model: 'window-frame', room: 'duckcy',
    position: [0, 1.86, -7.34], yaw: 0, size: [1.36, 0.73, 0.18], wallId: 'duckcy-north',
  },
  {
    id: 'duckcy-planter', model: 'planter', room: 'duckcy',
    position: [2.22, 0, -4.15], yaw: 0, size: [0.30, 0.36, 0.30], wallId: null,
  },
  {
    id: 'skills-wall-shelf', model: 'wall-shelf', room: 'skills',
    position: [5.70, 1.68, 2.31], yaw: Math.PI, size: [0.95, 0.24, 0.24], wallId: 'skills-south',
  },
  {
    id: 'skills-desk-console', model: 'desk-console', room: 'skills',
    position: [3.83, 0, -2.20], yaw: 0, size: [0.84, 0.50, 0.38], wallId: null,
  },
  {
    id: 'skills-planter', model: 'planter', room: 'skills',
    position: [2.88, 0, -2.23], yaw: 0, size: [0.33, 0.39, 0.33], wallId: null,
  },
  {
    id: 'projects-wall-shelf', model: 'wall-shelf', room: 'projects',
    position: [-2.31, 1.65, 4.80], yaw: Math.PI / 2, size: [0.95, 0.24, 0.24], wallId: 'projects-west',
  },
  {
    id: 'projects-display-plinth', model: 'display-plinth', room: 'projects',
    position: [-2.08, 0, 3.89], yaw: 0, size: [0.36, 0.41, 0.36], wallId: null,
  },
  {
    id: 'projects-wall-display', model: 'wall-display', room: 'projects',
    position: [2.37, 1.98, 5.05], yaw: -Math.PI / 2, size: [0.84, 0.56, 0.12], wallId: 'projects-east',
  },
  {
    id: 'experience-wall-shelf', model: 'wall-shelf', room: 'experience',
    position: [-4.70, 1.65, 2.31], yaw: Math.PI, size: [0.95, 0.24, 0.24], wallId: 'experience-south',
  },
  {
    id: 'experience-display-plinth', model: 'display-plinth', room: 'experience',
    position: [-3.11, 0, 2.21], yaw: 0, size: [0.36, 0.41, 0.36], wallId: null,
  },
  {
    id: 'experience-wall-display', model: 'wall-display', room: 'experience',
    position: [-5.40, 1.80, -2.37], yaw: 0, size: [0.84, 0.56, 0.12], wallId: 'experience-north',
  },
];

const modelIds = new Set<string>(DECOR_LAYOUT.map(({ model }) => model));

export function isDecorModelId(value: string): value is DecorModelId {
  return modelIds.has(value);
}

export function decorColliders(placements: readonly DecorPlacement[]): Rect[] {
  const rects: Rect[] = [];
  for (const { position: [x, , z], size: [width, , depth], yaw, wallId } of placements) {
    if (wallId !== null) continue;
    const cos = Math.abs(Math.cos(yaw));
    const sin = Math.abs(Math.sin(yaw));
    const hx = (width * cos + depth * sin) / 2;
    const hz = (width * sin + depth * cos) / 2;
    rects.push({ minX: x - hx, maxX: x + hx, minZ: z - hz, maxZ: z + hz });
  }
  return rects;
}
