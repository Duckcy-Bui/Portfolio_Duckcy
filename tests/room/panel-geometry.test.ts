import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { panelGeometryIssues } from '../e2e/room-panel-geometry';

const desktop = { width: 1440, height: 1000 };
const phone = { width: 390, height: 844 };
const desktopPanel = { x: 1004, y: 88, width: 420, height: 816 };
const desktopFab = { x: 1360, y: 920, width: 56, height: 56 };
const phonePanel = { x: 0, y: 208, width: 390, height: 540 };
const phoneFab = { x: 314, y: 768, width: 56, height: 56 };
const desktopDetails = {
  stage: { x: 176, y: 180, width: 1088, height: 620 },
  close: { x: 1351, y: 101, width: 57, height: 44 },
  closeIsOnTop: true,
  horizontalOverflow: false,
  scrollable: true,
};
const phoneDetails = {
  stage: { x: 16, y: 180, width: 358, height: 520 },
  close: { x: 315, y: 221, width: 57, height: 44 },
  closeIsOnTop: true,
  horizontalOverflow: false,
  scrollable: true,
};

it('accepts a 420 px drawer at 1440 px and a sheet at 390 px with clear access to Close and the stage', () => {
  expect(panelGeometryIssues(desktop, desktopPanel, desktopFab, desktopDetails)).toEqual([]);
  expect(panelGeometryIssues(phone, phonePanel, phoneFab, phoneDetails)).toEqual([]);
  expect(panelGeometryIssues(phone, phonePanel, phoneFab, phoneDetails.stage.y)).toEqual([]);
});

it('rejects a sheet that obscures the stage and a Close button outside the viewport or under another layer', () => {
  expect(panelGeometryIssues(phone, phonePanel, phoneFab, {
    ...phoneDetails, stage: { ...phoneDetails.stage, y: 220 }, closeIsOnTop: false,
  })).toEqual(expect.arrayContaining(['stage not visible', 'Close is covered']));
  expect(panelGeometryIssues(phone, phonePanel, phoneFab, {
    ...phoneDetails, close: { ...phoneDetails.close, x: 370 },
  })).toContain('Close outside panel or viewport');
});

it('keeps the 899/900 px breakpoint and rejects a too narrow drawer, FAB overlap and an offscreen panel', () => {
  const tabletSheet = { x: 0, y: 243, width: 899, height: 505 };
  expect(panelGeometryIssues({ width: 899, height: 844 }, tabletSheet, null, 220)).toEqual([]);
  expect(panelGeometryIssues({ width: 899, height: 844 }, { ...tabletSheet, y: 247 }, null, 220)).toContain('bottom anchor');
  expect(panelGeometryIssues({ width: 900, height: 1000 }, { ...desktopPanel, x: 464 }, { ...desktopFab, x: 820 })).toEqual([]);
  expect(panelGeometryIssues(desktop, { ...desktopPanel, x: 1024, width: 400 }, desktopFab)).toContain('drawer width');
  expect(panelGeometryIssues(desktop, desktopPanel, { ...desktopFab, y: 903 })).toContain('FAB gap');
  expect(panelGeometryIssues(phone, { ...phonePanel, x: -10 }, phoneFab)).toContain('panel outside viewport');
});

it('accepts a Walk sheet at 320 px and rejects horizontal overflow or a shared page scroll', () => {
  const viewport = { width: 320, height: 640 };
  const panel = { x: 0, y: 192, width: 320, height: 448 };
  const walk = {
    stage: { x: 0, y: 0, ...viewport }, close: { x: 247, y: 204, width: 56, height: 44 },
    closeIsOnTop: true, horizontalOverflow: false, scrollable: true, walk: true,
  };
  expect(panelGeometryIssues(viewport, panel, null, walk)).toEqual([]);
  expect(panelGeometryIssues(viewport, panel, null, { ...walk, horizontalOverflow: true, scrollable: false }))
    .toEqual(expect.arrayContaining(['horizontal overflow', 'panel cannot scroll']));
});

it('uses the actual room CSS for the 900 px drawer, sticky Close header and Walk layer', () => {
  const style = document.createElement('style');
  style.textContent = readFileSync('src/styles/room.css', 'utf8');
  document.head.append(style);
  try {
    const rules = [...style.sheet!.cssRules];
    const get = (selector: string, scope = rules) => scope.find(
      (rule): rule is CSSStyleRule => 'selectorText' in rule && rule.selectorText === selector,
    )?.style;
    const desktop = rules.find((rule): rule is CSSMediaRule => 'conditionText' in rule && /min-width:\s*900px/.test(rule.conditionText));
    const panel = get('#room-panel');
    const drawer = get('#room-panel', [...(desktop?.cssRules ?? [])]);
    expect(panel?.getPropertyValue('height')).toContain('70svh');
    expect(panel?.getPropertyValue('overflow-y')).toBe('auto');
    expect(drawer?.getPropertyValue('width')).toBe('420px');
    expect(get('.room-panel-heading')?.getPropertyValue('position')).toBe('sticky');
    expect(Number(panel?.getPropertyValue('z-index'))).toBeGreaterThan(Number(get('.room--walk #room-stage')?.getPropertyValue('z-index')));
  } finally {
    style.remove();
  }
});
