import { expect, test } from '@playwright/test';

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
