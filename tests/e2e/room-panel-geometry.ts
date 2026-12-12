import type { Page } from '@playwright/test';

interface Size { width: number; height: number }
interface Bounds extends Size { x: number; y: number }

interface PanelGeometryDetails {
  stage: Bounds | null;
  close: Bounds | null;
  closeIsOnTop: boolean;
  horizontalOverflow: boolean;
  scrollable: boolean;
  headerBottom?: number;
  rem?: number;
  walk?: boolean;
  safeAreaBottom?: number;
}

function contains(outer: Bounds, inner: Bounds): boolean {
  return inner.x >= outer.x - 1 && inner.y >= outer.y - 1 &&
    inner.x + inner.width <= outer.x + outer.width + 1 &&
    inner.y + inner.height <= outer.y + outer.height + 1;
}

export function panelGeometryIssues(
  viewport: Size, panel: Bounds, fab: Bounds | null, details: PanelGeometryDetails,
): string[] {
  const issues: string[] = [];
  const rem = details.rem ?? 16;
  const inset = details.walk ? details.safeAreaBottom ?? 0 : 6 * rem;
  const screen = { x: 0, y: 0, ...viewport };
  const right = panel.x + panel.width;
  const bottom = panel.y + panel.height;
  const bottomOffset = viewport.height - bottom;
  const landscape = viewport.height <= 500 && viewport.width > viewport.height;
  const sheet = viewport.width < 900 && !landscape;
  const stage = details.stage;
  const minStageHeight = Math.min(120, (stage?.height ?? 0) / 4);
  const stageTop = Math.max(0, details.headerBottom ?? 0, stage?.y ?? 0);
  if (!contains(screen, panel)) issues.push('panel outside viewport');
  if (Math.abs(bottomOffset - inset) > 1) issues.push('bottom anchor');
  if (fab) {
    const gapX = Math.max(0, fab.x - right, panel.x - (fab.x + fab.width));
    const gapY = Math.max(0, fab.y - bottom, panel.y - (fab.y + fab.height));
    if (Math.hypot(gapX, gapY) < 8) issues.push('FAB gap');
  }
  if (sheet) {
    if (Math.abs(panel.x) > 1 || Math.abs(viewport.width - right) > 1) issues.push('sheet width');
    const reserve = stage ? Math.ceil(stageTop + minStageHeight) : 0;
    const expected = Math.max(14 * rem, Math.min(viewport.height * 0.7, viewport.height - inset - reserve));
    if (Math.abs(panel.height - expected) > 1) issues.push('sheet height');
  } else {
    if (Math.abs(viewport.width - right - rem) > 1) issues.push('drawer right anchor');
    if (Math.abs(panel.y - (landscape ? 4.5 : 5.5) * rem) > 1) issues.push('drawer top anchor');
    if (Math.abs(panel.width - Math.min(420, viewport.width / 2)) > 1) issues.push('drawer width');
  }
  if (!stage || stage.width < 1 || stage.height < 1 ||
      Math.min(stage.x + stage.width, sheet ? viewport.width : panel.x) - Math.max(0, stage.x) < Math.min(160, stage.width / 4) - 1 ||
      Math.min(stage.y + stage.height, sheet ? panel.y : viewport.height) - stageTop < minStageHeight - 1) {
    issues.push('stage not visible');
  }
  const close = details.close;
  if (!close || !contains(panel, close) || !contains(screen, close)) issues.push('Close outside panel or viewport');
  if (close && !details.closeIsOnTop) issues.push('Close is covered');
  if (details.horizontalOverflow) issues.push('horizontal overflow');
  if (!details.scrollable) issues.push('panel cannot scroll');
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
    const scrollTop = panel.scrollTop;
    panel.scrollTop = 0;
    const close = panel.querySelector('#room-panel-close');
    const closeBounds = bounds(close);
    const closeIsOnTop = (rect: typeof closeBounds) => Boolean(rect && close?.contains(
      document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
    ));
    const atTop = closeIsOnTop(closeBounds);
    const scrollDistance = panel.scrollHeight - panel.clientHeight;
    panel.scrollTop = scrollDistance;
    const afterScroll = closeIsOnTop(bounds(close));
    const scrollable = scrollDistance > 1 && panel.scrollTop >= scrollDistance - 1;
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
        scrollable,
        headerBottom: document.querySelector('.site-header')?.getBoundingClientRect().bottom,
        rem: Number.parseFloat(getComputedStyle(root).fontSize),
        walk: Boolean(panel.closest('.room--walk')),
        safeAreaBottom: Number.parseFloat(getComputedStyle(panel).getPropertyValue('--room-panel-bottom')) || 0,
      },
    };
  });
  if (!measurement) return ['panel not visible'];
  return panelGeometryIssues(measurement.viewport, measurement.panel, measurement.fab, measurement.details);
}
