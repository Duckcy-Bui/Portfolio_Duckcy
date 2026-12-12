import { expect, test, type Locator, type Page } from '@playwright/test';

test.use({
  launchOptions: {
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  },
});

async function sampleCanvas(page: Page, canvas: Locator) {
  const png = await canvas.screenshot();
  return page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const buffer = document.createElement('canvas');
    buffer.width = image.width;
    buffer.height = image.height;
    const painter = buffer.getContext('2d')!;
    painter.drawImage(image, 0, 0);
    const pixels = painter.getImageData(0, 0, buffer.width, buffer.height).data;
    const colours = new Set<number>();
    for (let index = 0; index < pixels.length && colours.size <= 3; index += 16) {
      colours.add((pixels[index] << 16) + (pixels[index + 1] << 8) + pixels[index + 2]);
    }
    const offset = 4 * (Math.floor(buffer.height * 0.08) * buffer.width + Math.floor(buffer.width * 0.08));
    return { colours: colours.size, sky: Array.from(pixels.slice(offset, offset + 3)) };
  }, png.toString('base64'));
}

test('renders the 3D room and keeps all 17 list entries in the DOM', async ({ page }) => {
  await page.goto('/room/');
  await expect(page.locator('#room-root')).toHaveAttribute('data-room-ready', 'true');
  const canvas = page.locator('#room-canvas');
  await expect(canvas).toBeVisible();
  expect((await sampleCanvas(page, canvas)).colours).toBeGreaterThan(3);
  await expect(page.locator('#room-list > li')).toHaveCount(17);
  expect(await page.evaluate(() => Object.hasOwn(window, '__room'))).toBe(false);
});

test('applies the stored theme and updates the scene through the header picker', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('portfolio-theme')) localStorage.setItem('portfolio-theme', 'dark');
  });
  await page.goto('/room/?room-test');
  await expect(page.locator('#room-root')).toHaveAttribute('data-room-ready', 'true');
  expect(await page.evaluate(() => Object.hasOwn(window, '__room'))).toBe(true);
  const canvas = page.locator('#room-canvas');
  const dark = (await sampleCanvas(page, canvas)).sky;

  await page.evaluate(() => localStorage.setItem('portfolio-theme', 'forest'));
  await page.reload();
  await expect(page.locator('#room-root')).toHaveAttribute('data-room-ready', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'forest');
  const forest = (await sampleCanvas(page, canvas)).sky;
  expect(forest).not.toEqual(dark);

  await page.locator('#theme-pill-btn').click();
  await page.locator('[data-theme-key="light"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect.poll(async () => (await sampleCanvas(page, canvas)).sky).not.toEqual(forest);
  expect(await page.evaluate(() => localStorage.getItem('portfolio-theme'))).toBe('light');
});
