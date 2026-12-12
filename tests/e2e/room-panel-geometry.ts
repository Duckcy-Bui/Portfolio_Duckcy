interface Size { width: number; height: number }
interface Bounds extends Size { x: number; y: number }

export function panelGeometryIssues(viewport: Size, panel: Bounds, fab: Bounds, stageTop = 0): string[] {
  const issues: string[] = [];
  const right = panel.x + panel.width;
  const bottom = panel.y + panel.height;
  const bottomOffset = viewport.height - bottom;
  const mobile = viewport.width <= 720;
  const gapX = Math.max(0, fab.x - right, panel.x - (fab.x + fab.width));
  const gapY = Math.max(0, fab.y - bottom, panel.y - (fab.y + fab.height));

  if (!mobile && bottomOffset < 96) issues.push('bottom clearance');
  if (Math.hypot(gapX, gapY) < 8) issues.push('FAB gap');
  if (mobile) {
    // room.css dùng gutter 0, đáy 6rem và max-height min(32rem, 100dvh - 7rem).
    if (Math.abs(panel.x) > 0.5 || Math.abs(viewport.width - right) > 0.5) issues.push('mobile full width');
    if (Math.abs(bottomOffset - 96) > 1) issues.push('mobile bottom anchor');
    if (panel.y <= Math.max(0, stageTop)) issues.push('mobile top must be below stage top');
    if (panel.height > Math.min(512, viewport.height - 112)) issues.push('mobile maximum height');
  } else if (Math.abs(viewport.width - right - 16) > 0.5) {
    issues.push('desktop right anchor');
  }
  return issues;
}
