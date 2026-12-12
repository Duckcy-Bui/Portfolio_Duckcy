import type { Page } from '@playwright/test';

interface Size { width: number; height: number }
interface Bounds extends Size { x: number; y: number }

interface PanelGeometryDetails {
  stage: Bounds | null;
  close: Bounds | null;
  closeIsOnTop: boolean;
  horizontalOverflow: boolean;
  scrollable: boolean;
  walk?: boolean;
}

function contains(outer: Bounds, inner: Bounds): boolean {
  return inner.x >= outer.x - 1 && inner.y >= outer.y - 1 &&
    inner.x + inner.width <= outer.x + outer.width + 1 &&
    inner.y + inner.height <= outer.y + outer.height + 1;
}

export function panelGeometryIssues(
  viewport: Size, panel: Bounds, fab: Bounds | null, stage: number | PanelGeometryDetails = 0,
): string[] {
  const issues: string[] = [];
  const details = typeof stage === 'number' ? undefined : stage;
  const stageTop = typeof stage === 'number' ? stage : stage.stage?.y ?? 0;
  const inset = details?.walk ? 0 : 96;
  const screen = { x: 0, y: 0, ...viewport };
  const right = panel.x + panel.width;
  const bottom = panel.y + panel.height;
  const bottomOffset = viewport.height - bottom;
  const sheet = viewport.width < 900;
  if (!contains(screen, panel)) issues.push('panel outside viewport');
  if (Math.abs(bottomOffset - inset) > 1) issues.push('bottom anchor');
  if (fab) {
    const gapX = Math.max(0, fab.x - right, panel.x - (fab.x + fab.width));
    const gapY = Math.max(0, fab.y - bottom, panel.y - (fab.y + fab.height));
    if (Math.hypot(gapX, gapY) < 8) issues.push('FAB gap');
  }
  if (sheet) {
    if (Math.abs(panel.x) > 1 || Math.abs(viewport.width - right) > 1) issues.push('sheet width');
    if (panel.height > viewport.height * 0.7 + 1 || (viewport.height >= 640 && panel.height < viewport.height * 0.5)) {
      issues.push('sheet height');
    }
    if (panel.y <= Math.max(0, stageTop)) issues.push('stage not visible');
  } else {
    if (Math.abs(viewport.width - right - 16) > 1) issues.push('desktop right anchor');
    if (Math.abs(panel.width - 420) > 8) issues.push('drawer width');
  }
  if (details) {
    const bounds = details.stage;
    if (!bounds || Math.min(bounds.x + bounds.width, sheet ? viewport.width : panel.x) <= Math.max(0, bounds.x) ||
      Math.min(bounds.y + bounds.height, sheet ? panel.y : viewport.height) <= Math.max(0, bounds.y)) {
      if (!issues.includes('stage not visible')) issues.push('stage not visible');
    }
    const close = details.close;
    if (!close || !contains(panel, close) || !contains(screen, close)) issues.push('Close outside panel or viewport');
    if (close && !details.closeIsOnTop) issues.push('Close is covered');
    if (details.horizontalOverflow) issues.push('horizontal overflow');
    if (!details.scrollable) issues.push('panel cannot scroll');
  }
  return issues;
}

export async function readRoomPanelGeometryIssues(page: Page): Promise<string[]> {
  const measurement = await page.evaluate(() => {
    const bounds = (element: Element | null | undefined) => {
      if (!element?.getClientRects().length) return null;
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    const panel = document.querySelector<HTMLElement>('#room-panel');
    const panelBounds = bounds(panel);
    if (!panel || !panelBounds) return null;
    const close = panel.querySelector('#room-panel-close');
    const closeBounds = bounds(close);
    const closeIsOnTop = (rect: typeof closeBounds) => Boolean(rect && close?.contains(
      document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
    ));
    const atTop = closeIsOnTop(closeBounds);
    const scrollTop = panel.scrollTop;
    panel.scrollTop = panel.scrollHeight;
    const afterScroll = closeIsOnTop(bounds(close));
    panel.scrollTop = scrollTop;
    const root = document.documentElement;
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      panel: panelBounds,
      fab: bounds(document.querySelector('#chatbot-fab')),
      details: {
        stage: bounds(document.querySelector('#room-stage')),
        close: closeBounds,
        closeIsOnTop: atTop && afterScroll,
        horizontalOverflow: panel.scrollWidth > panel.clientWidth + 1 || root.scrollWidth > root.clientWidth + 1,
        scrollable: ['auto', 'scroll'].includes(getComputedStyle(panel).overflowY),
        walk: Boolean(panel.closest('.room--walk')),
      },
    };
  });
  if (!measurement) return ['panel not visible'];
  return panelGeometryIssues(measurement.viewport, measurement.panel, measurement.fab, measurement.details);
}
