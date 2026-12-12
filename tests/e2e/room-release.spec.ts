import { expect, test } from '@playwright/test';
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
    if (/\.glb$/i.test(path) || /\/_astro\/(?:GLTFLoader|meshopt)[^/]*\.m?js$/i.test(path)) {
      modelRequests.push(path);
    }
  });
  await page.addInitScript(() => localStorage.setItem('room-intro-seen', '1'));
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

  await expect(progress).toBeHidden();
  await expect(progress).not.toHaveAttribute('aria-busy', 'true');
  expect(modelRequests).toEqual([]);
  expect(await page.evaluate(() => Object.hasOwn(window, '__room'))).toBe(false);
});
