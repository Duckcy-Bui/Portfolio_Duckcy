import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { panelGeometryIssues } from '../e2e/room-panel-geometry';

const layouts = [
  { viewport: { width: 1440, height: 1000 }, stage: { x: 176, y: 180, width: 1088, height: 620 }, drawer: true },
  { viewport: { width: 900, height: 844 }, stage: { x: 36, y: 220, width: 828, height: 520 }, drawer: true },
  { viewport: { width: 899, height: 844 }, stage: { x: 36, y: 220, width: 827, height: 520 }, drawer: false },
  { viewport: { width: 390, height: 844 }, stage: { x: 16, y: 180, width: 358, height: 520 }, drawer: false },
  { viewport: { width: 320, height: 568 }, stage: { x: 16, y: 160, width: 288, height: 352 }, drawer: false },
  { viewport: { width: 844, height: 390 }, stage: { x: 34, y: 150, width: 776, height: 256 }, drawer: true },
];

function fixture({ viewport, stage, drawer }: typeof layouts[number], safeAreaBottom?: number) {
  const inset = safeAreaBottom ?? 96;
  const y = viewport.height <= 500 ? 72 : 88;
  const width = drawer ? Math.min(420, viewport.width / 2) : viewport.width;
  const reserve = Math.ceil(Math.max(0, stage.y) + Math.min(120, stage.height / 4));
  const height = drawer ? viewport.height - inset - y : Math.max(224, Math.min(viewport.height * 0.7, viewport.height - inset - reserve));
  const panel = { x: drawer ? viewport.width - width - 16 : 0, y: viewport.height - inset - height, width, height };
  const fab = safeAreaBottom === undefined ? { x: viewport.width - 80, y: viewport.height - 80, width: 56, height: 56 } : null;
  const details = {
    stage,
    close: { x: panel.x + panel.width - 73, y: panel.y + 12, width: 56, height: 44 },
    closeIsOnTop: true,
    horizontalOverflow: false,
    scrollable: true,
    walk: safeAreaBottom !== undefined,
    safeAreaBottom,
  };
  return { viewport, panel, fab, details };
}

it('applies the drawer and bottom sheet rules to fixture boxes at all six viewports', () => {
  for (const layout of layouts) {
    const { viewport, panel, fab, details } = fixture(layout);
    expect(panelGeometryIssues(viewport, panel, fab, details), String(viewport.width)).toEqual([]);
  }
});

it('rejects only a sliver of visible stage, a covered Close button and incorrect sheet height', () => {
  const { viewport, fab, details } = fixture(layouts[3]);
  const oldSheet = { x: 0, y: 208, width: 390, height: 540 };
  expect(panelGeometryIssues(viewport, oldSheet, fab, { ...details, closeIsOnTop: false }))
    .toEqual(expect.arrayContaining(['stage not visible', 'Close is covered', 'sheet height']));
  const { panel } = fixture(layouts[3]);
  expect(panelGeometryIssues(viewport, panel, fab, { ...details, close: { ...details.close, x: 370 } }))
    .toContain('Close outside panel or viewport');
});

it('rejects FAB overlap, an offscreen panel and too little stage width beside a drawer', () => {
  const { viewport, panel, fab, details } = fixture(layouts[0]);
  expect(panelGeometryIssues(viewport, panel, { ...fab!, y: panel.y + panel.height - 1 }, details)).toContain('FAB gap');
  expect(panelGeometryIssues(viewport, { ...panel, x: -10 }, fab, details)).toContain('panel outside viewport');
  expect(panelGeometryIssues(viewport, panel, fab, { ...details, stage: { ...details.stage, x: panel.x - 5 } }))
    .toContain('stage not visible');
});

it('uses the Walk safe area and rejects horizontal overflow or an unscrollable panel', () => {
  const layout = layouts[4];
  const { viewport, panel, fab, details } = fixture({ ...layout, stage: { x: 0, y: 0, ...layout.viewport } }, 24);
  expect(panelGeometryIssues(viewport, panel, fab, details)).toEqual([]);
  expect(panelGeometryIssues(viewport, panel, fab, { ...details, horizontalOverflow: true, scrollable: false }))
    .toEqual(expect.arrayContaining(['horizontal overflow', 'panel cannot scroll']));
});

it('checks the room CSS for measured sheet height, drawer breakpoints and the sticky Walk layering', () => {
  const style = document.createElement('style');
  style.textContent = readFileSync('src/styles/room.css', 'utf8');
  document.head.append(style);
  try {
    const rules = [...style.sheet!.cssRules];
    const get = (selector: string, scope = rules) => scope.find(
      (rule): rule is CSSStyleRule => 'selectorText' in rule && rule.selectorText === selector,
    )?.style;
    const drawerMedia = rules.find((rule): rule is CSSMediaRule => 'conditionText' in rule && rule.conditionText.includes('900px'));
    const panel = get('#room-panel');
    const heading = get('.room-panel-heading');
    const drawer = get('#room-panel', [...(drawerMedia?.cssRules ?? [])]);
    expect(drawerMedia?.conditionText).toMatch(/max-height:\s*500px.*orientation:\s*landscape/);
    expect(panel?.getPropertyValue('height')).toBe('max(14rem, min(70svh, calc(100svh - var(--room-panel-bottom) - var(--room-stage-visible, 0px))))');
    expect(panel?.getPropertyValue('overflow-y')).toBe('auto');
    expect(panel?.getPropertyValue('scroll-padding-block-start')).toBe('8rem');
    expect(drawer?.getPropertyValue('width')).toBe('min(420px, 50vw)');
    expect(heading?.getPropertyValue('position')).toBe('sticky');
    expect(heading?.getPropertyValue('inset-block-start')).toBe('0');
    expect(Number(panel?.getPropertyValue('z-index'))).toBeGreaterThan(Number(get('.room--walk #room-stage')?.getPropertyValue('z-index')));
    expect(Number(panel?.getPropertyValue('z-index'))).toBeGreaterThan(29);
    expect(get('.room--walk #room-panel')?.getPropertyValue('--room-panel-bottom')).toBe('env(safe-area-inset-bottom, 0px)');
    const hiddenInWalk = rules.find((rule): rule is CSSStyleRule => 'selectorText' in rule && rule.selectorText.includes('body.room-walk-open .back-to-top'));
    expect(hiddenInWalk?.style.getPropertyValue('display')).toBe('none');
  } finally {
    style.remove();
  }
});
