interface Size { width: number; height: number }
interface Bounds extends Size { x: number; y: number }

export function panelGeometryIssues(viewport: Size, panel: Bounds, fab: Bounds): string[] {
  const issues: string[] = [];
  const right = panel.x + panel.width;
  const bottom = panel.y + panel.height;
  const gapX = Math.max(0, fab.x - right, panel.x - (fab.x + fab.width));
  const gapY = Math.max(0, fab.y - bottom, panel.y - (fab.y + fab.height));

  if (viewport.height - bottom < 96) issues.push('bottom clearance');
  if (Math.hypot(gapX, gapY) < 8) issues.push('FAB gap');
  if (viewport.width <= 720) {
    if (Math.abs(panel.x) > 0.5 || Math.abs(viewport.width - right) > 0.5) issues.push('mobile full width');
  } else if (Math.abs(viewport.width - right - 16) > 0.5) {
    issues.push('desktop right anchor');
  }
  return issues;
}
