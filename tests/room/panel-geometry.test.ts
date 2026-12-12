import { expect, it } from 'vitest';
import { panelGeometryIssues } from '../e2e/room-panel-geometry';

const desktop = { width: 1440, height: 1000 };
const mobile = { width: 412, height: 915 };
const desktopPanel = { x: 1008, y: 600, width: 416, height: 304 };
const desktopFab = { x: 1360, y: 920, width: 56, height: 56 };
const mobilePanel = { x: 0, y: 500, width: 412, height: 319 };
const mobileFab = { x: 336, y: 839, width: 56, height: 56 };

it('accepts the right dock and full-width bottom sheet with space for the chatbot FAB', () => {
  expect(panelGeometryIssues(desktop, desktopPanel, desktopFab)).toEqual([]);
  expect(panelGeometryIssues(mobile, mobilePanel, mobileFab)).toEqual([]);
});

it('rejects a dock closer than 96 px to the bottom, a FAB gap under 8 px, and overlap', () => {
  expect(panelGeometryIssues(desktop, { ...desktopPanel, y: 601 }, desktopFab)).toEqual(['bottom clearance']);
  expect(panelGeometryIssues(desktop, desktopPanel, { ...desktopFab, y: 911 })).toEqual(['FAB gap']);
  expect(panelGeometryIssues(desktop, desktopPanel, { ...desktopFab, y: 903 })).toEqual(['FAB gap']);
});

it('rejects a centered desktop panel and a narrow mobile sheet at the 720 px breakpoint', () => {
  expect(panelGeometryIssues(desktop, { ...desktopPanel, x: 512 }, desktopFab)).toEqual(['desktop right anchor']);
  expect(panelGeometryIssues({ width: 720, height: 915 }, mobilePanel, mobileFab)).toEqual(['mobile full width']);
  expect(panelGeometryIssues(mobile, { ...mobilePanel, width: 411 }, mobileFab)).toEqual(['mobile full width']);
});
