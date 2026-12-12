import { expect, test, type Response } from '@playwright/test';

const tourName = "Take a tour of Hai Duc's room";

test('mobile hero exposes CV and contact directly after the heading', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const heading = await page.locator('.hero-intro').boundingBox();
  const actions = page.locator('.cta-group');
  const box = await actions.boundingBox();
  const portrait = await page.locator('.hero-visual').boundingBox();
  const yaml = await page.locator('.code-card').boundingBox();
  const tour = page.getByRole('link', { name: tourName, exact: true });
  await expect(tour).toBeVisible();
  await expect(tour).toHaveCSS('order', '1');
  const tourBox = await tour.boundingBox();
  expect(heading && box && portrait && yaml && tourBox).toBeTruthy();
  expect(box!.y).toBeGreaterThanOrEqual(heading!.y + heading!.height);
  expect(box!.y).toBeLessThan(heading!.y + heading!.height + 32);
  expect(box!.y + box!.height).toBeLessThan(844);
  expect(portrait!.y).toBeGreaterThan(box!.y + box!.height);
  expect(tourBox!.y).toBeGreaterThan(box!.y + box!.height);
  expect(portrait!.y).toBeGreaterThan(tourBox!.y + tourBox!.height);
  expect(tourBox!.width).toBeCloseTo(box!.width, 0);
  expect(yaml!.y).toBeGreaterThan(portrait!.y);
  const cv = actions.getByRole('link', { name: /Download CV/i });
  const contact = actions.getByRole('link', { name: /Let.s Connect/i });
  const game = actions.getByRole('button', { name: /Play Game/i });
  await expect(cv).toBeInViewport();
  await expect(contact).toBeInViewport();
  await expect(game).toBeVisible();
  expect((await game.boundingBox())!.y).toBeGreaterThan((await contact.boundingBox())!.y);
  await expect(cv).toHaveAttribute('href', '/assets/CV_bui_hai_duc.pdf');
  await contact.click();
  await expect(page).toHaveURL(/\/contact\/$/);
});

test('desktop hero retains its two columns and YAML with CV and contact as primary actions', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  const yaml = await page.locator('.code-card').boundingBox();
  const actions = page.locator('.cta-group');
  const cv = await actions.getByRole('link', { name: /Download CV/i }).boundingBox();
  const contact = await actions.getByRole('link', { name: /Let.s Connect/i }).boundingBox();
  const game = await actions.getByRole('button', { name: /Play Game/i }).boundingBox();
  const portrait = await page.locator('.hero-visual').boundingBox();
  expect(yaml && cv && contact && game && portrait).toBeTruthy();
  expect(cv!.y).toBeGreaterThan(yaml!.y + yaml!.height);
  const visualOrder = [{ name: 'cv', box: cv! }, { name: 'game', box: game! }, { name: 'contact', box: contact! }]
    .sort((a, b) => Math.abs(a.box.y - b.box.y) < 12 ? a.box.x - b.box.x : a.box.y - b.box.y)
    .map((action) => action.name);
  expect(visualOrder).toEqual(['cv', 'contact', 'game']);
  expect(portrait!.x).toBeGreaterThan(yaml!.x + yaml!.width);
  await expect(page.locator('.avatar-ring')).toBeVisible();

  const tour = page.getByRole('link', { name: tourName, exact: true });
  await expect(tour).toBeVisible();
  await expect(tour).toHaveCSS('order', '3');
  await expect(page.locator('.hero-copy > .cta-group + a.room-cta')).toHaveText(tourName);
  const [copy, actionsBox, tourBox] = await Promise.all([
    page.locator('.hero-copy').boundingBox(), actions.boundingBox(), tour.boundingBox(),
  ]);
  expect(copy && actionsBox && tourBox).toBeTruthy();
  expect(tourBox!.y).toBeGreaterThan(actionsBox!.y + actionsBox!.height);
  expect(tourBox!.width).toBeCloseTo(copy!.width, 0);
  expect(tourBox!.height).toBeGreaterThan(Math.max(cv!.height, contact!.height, game!.height));

  await actions.getByRole('link', { name: /Download CV/i }).focus();
  await page.keyboard.press('Tab');
  await expect(actions.getByRole('link', { name: /Let.s Connect/i })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(actions.getByRole('button', { name: /Play Game/i })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(tour).toBeFocused();
});

test('room tour is a native link and Three.js stays off the home page', async ({ page }) => {
  const paths: string[] = [];
  const scripts: Response[] = [];
  page.on('request', (request) => paths.push(new URL(request.url()).pathname));
  page.on('response', (response) => {
    if (response.request().resourceType() === 'script') scripts.push(response);
  });

  await page.goto('/');
  await expect(page).toHaveURL(new URL('/', page.url()).href);
  const tour = page.getByRole('link', { name: tourName, exact: true });
  await expect(tour).toHaveAttribute('href', '/room/');
  await tour.focus();
  await expect(tour).toBeFocused();
  const roomScripts = /\/_astro\/(?:app\.|room\.astro_|GLTFLoader\.|meshopt_decoder\.module\.)|\/three(?:[./@-]|$)/i;
  expect(paths.filter((path) => roomScripts.test(path))).toEqual([]);
  const rendererScripts = await Promise.all(scripts.map(async (response) =>
    (await response.text()).includes('WebGLRenderer') ? response.url() : null,
  ));
  expect(rendererScripts.filter(Boolean)).toEqual([]);

  await tour.click();
  await expect(page).toHaveURL(/\/room\/$/);
  await expect(page.getByRole('heading', { level: 1, name: "Hai Duc's room" })).toBeVisible();
});
