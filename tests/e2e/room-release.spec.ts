import { expect, test } from '@playwright/test';
import { FURNISHING } from '../../src/room/furnishing';
import { HOUSE } from '../../src/room/house';

for (const query of ['', '?room-test', '?room-test=0', '?room-intro', '?room-test&room-intro']) {
  test('release follows first-visit intro rules and exposes no hook with ' + (query || 'no query'), async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const start = new Date('2026-12-12T00:00:00Z');
    await page.clock.install({ time: start });
    await page.clock.pauseAt(new Date(start.getTime() + 1_000));

    await page.goto('/room/' + query, { waitUntil: 'domcontentloaded' });
    const ready = page.locator('#room-root');
    const skip = page.getByRole('button', { name: 'Skip intro' });
    await expect(ready).toHaveAttribute('data-room-ready', 'true', { timeout: 15_000 });
    expect(await page.evaluate(() => Object.hasOwn(window, '__room'))).toBe(false);
    await expect(skip).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('room-intro-seen'))).toBe('1');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(ready).toHaveAttribute('data-room-ready', 'true', { timeout: 15_000 });
    expect(await page.evaluate(() => Object.hasOwn(window, '__room'))).toBe(false);
    await expect(skip).toHaveCount(0);
  });
}

test('software release keeps the room interactive without requesting GLBs', async ({ page }) => {
  const modelRequests: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (/\.glb$/i.test(path) || /\/_astro\/(?:GLTFLoader|meshopt|decor-models)[^/]*\.m?js$/i.test(path)) {
      modelRequests.push(path);
    }
  });
  await page.addInitScript(() => {
    localStorage.setItem('room-intro-seen', '1');
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, options?: object) {
      return Reflect.apply(getContext, this, [type,
        type === 'webgl2' ? { ...options, preserveDrawingBuffer: true } : options]);
    } as typeof getContext;
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/room/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#room-root')).toHaveAttribute('data-room-ready', 'true', { timeout: 15_000 });

  const progress = page.locator('#room-loading progress');
  await expect(progress).toBeHidden();
  await expect(progress).not.toHaveAttribute('aria-busy', 'true');
  await page.getByRole('link', { name: 'Back to the 2D site' }).focus();
  const duck = page.locator('#room-list').getByRole('button', { name: 'Duckcy' });
  const order = [
    page.locator('#room-view-controls button[data-room-mode="walk"]'),
    ...HOUSE.rooms.map(({ id }) => page.locator(`#room-chips button[data-room="${id}"]`)),
    duck,
  ];
  for (const control of order) {
    await page.keyboard.press('Tab');
    await expect(control).toBeFocused();
    expect(await control.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
  }
  await page.keyboard.press('Enter');
  const panel = page.locator('#room-panel');
  await expect(panel.locator('#room-panel-title')).toHaveText('Duckcy');
  await expect(panel.locator('#room-panel-title')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(duck).toBeFocused();
  await page.waitForLoadState('networkidle');

  const start = new Date('2026-12-12T00:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1_000));
  await page.getByRole('button', { name: 'Walk', exact: true }).evaluate((button) => (button as HTMLButtonElement).click());
  await expect(page.locator('#room-root')).toHaveClass(/room--walk/);
  const stage = page.locator('#room-stage');
  await expect(stage).toBeFocused();
  const canvas = page.locator('#room-canvas');
  const pixels = () => canvas.evaluate((element) => (element as HTMLCanvasElement).toDataURL());
  const move = async (key: string, duration: number) => {
    await page.keyboard.down(key);
    try {
      await page.clock.runFor(34);
      for (let left = duration; left > 0; left -= 400) await page.clock.fastForward(Math.min(left, 400));
    } finally {
      await page.keyboard.up(key);
    }
    await page.clock.runFor(40);
  };
  await page.clock.runFor(40);
  const spawn = await pixels();
  await move('a', 900);
  const besideBench = await pixels();
  expect(besideBench === spawn).toBe(false);
  // Từ Hall, 1,55 giây đi qua mép ghế nhưng chưa tới tường Bắc.
  await move('w', 1_550);
  const atBench = await pixels();
  expect(atBench === besideBench).toBe(false);
  await move('w', 600);
  expect(await pixels() === atBench).toBe(FURNISHING.models['hall-bench']);

  await expect(progress).toBeHidden();
  await expect(progress).not.toHaveAttribute('aria-busy', 'true');
  expect(modelRequests).toEqual([]);
  expect(await page.evaluate(() => Object.hasOwn(window, '__room'))).toBe(false);
});
