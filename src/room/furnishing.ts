export type DecorModelId =
  | 'hall-bench'
  | 'planter'
  | 'window-frame'
  | 'wall-shelf'
  | 'desk-console'
  | 'display-plinth'
  | 'wall-display';

export interface FurnishingOptions {
  baseboards: boolean;
  crownMolding: boolean;
  doorFrames: boolean;
  ceiling: boolean;
  lightDecals: boolean;
  models: Readonly<Record<DecorModelId, boolean>>;
}

export const FURNISHING: FurnishingOptions = {
  baseboards: true,
  crownMolding: true,
  doorFrames: true,
  ceiling: true,
  lightDecals: true,
  models: {
    'hall-bench': true,
    planter: true,
    'window-frame': true,
    'wall-shelf': true,
    'desk-console': true,
    'display-plinth': true,
    'wall-display': true,
  },
};
