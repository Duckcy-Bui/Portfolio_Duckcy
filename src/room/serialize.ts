import type { PanelContent } from './types';

export function serializeRoomData(content: Record<string, PanelContent>): string {
  return JSON.stringify(content)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
