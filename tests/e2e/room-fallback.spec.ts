import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Response } from '@playwright/test';

const appChunk = /\/_astro\/app\./;

async function expectRoomList(page: Page) {
  const response = await page.goto('/room/');
  expect(response?.status()).toBe(200);
  await expect(page.locator('h1')).toHaveText(["Hai Duc's room"]);
  await expect(page.locator('#room-stage')).toBeHidden();
  await expect(page.getByRole('link', { name: 'Back to the 2D site' })).toBeVisible();

  const list = page.locator('#room-list');
  await expect(list).toBeVisible();
  const items = list.locator(':scope > li');
  await expect(items).toHaveCount(17);
  const paths = await Promise.all((await items.all()).map(async (item) => {
    await expect(item.locator('button[data-room-id]')).toBeVisible();
    const link = item.getByRole('link', { name: 'Xem bản 2D', exact: true });
    await expect(link).toBeVisible();
    const href = await link.getAttribute('href');
    expect(href).toMatch(/^\/(?!\/)/);
    return href!;
  }));
  for (const path of new Set(paths)) {
    expect((await page.request.get(path)).status(), path).toBe(200);
  }
}

async function expectNoSeriousViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const serious = violations.filter(({ impact }) => impact === 'serious' || impact === 'critical');
  expect(serious.map(({ id, impact }) => ({ id, impact }))).toEqual([]);
}

test('the room opens its info panel without WebGL or a Three.js download', async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  const errors: string[] = [];
  const scripts: Response[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    const { pathname } = new URL(response.url());
    if (pathname.startsWith('/_astro/') && pathname.endsWith('.js')) scripts.push(response);
  });

  await expectRoomList(page);
  await expect(page.locator('#room-root')).not.toHaveClass(/room--3d/);
  await page.locator('#room-list').getByRole('button', { name: 'Duckcy' }).click();
  const panel = page.locator('#room-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Duckcy', exact: true })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Xem bản 2D', exact: true })).toHaveAttribute('href', '/');
  await expectNoSeriousViolations(page);

  expect(scripts.map((script) => script.url())).not.toContainEqual(expect.stringMatching(appChunk));
  const unexpected = await Promise.all(scripts.map(async (script) => (
    (await script.text()).includes('WebGLRenderer') ? script.url() : null
  )));
  expect(unexpected.filter(Boolean)).toEqual([]);
  expect(errors).toEqual([]);
});

test('a successful WebGL probe and a failed room canvas restore the interactive list', async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: Parameters<typeof getContext>) {
      if (this.id === 'room-canvas' && args[0] === 'webgl2') return null;
      return Reflect.apply(getContext, this, args);
    } as typeof getContext;
  });
  const [appResponse] = await Promise.all([page.waitForResponse(appChunk), expectRoomList(page)]);
  expect(appResponse.status()).toBe(200);
  await expect(page.locator('#room-root')).not.toHaveClass(/room--3d/);
  await expect(page.locator('#room-list')).toBeVisible();
  await page.locator('#room-list').getByRole('button', { name: 'Duckcy' }).click();
  const panel = page.locator('#room-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Duckcy', exact: true })).toBeVisible();
});

test('the unenhanced room has no serious or critical Axe violations', async ({ page }) => {
  await page.route('**/_astro/**/*.js', (route) => route.abort());
  await expectRoomList(page);
  await expect(page.locator('#room-list button[data-room-id]:disabled')).toHaveCount(17);
  await expectNoSeriousViolations(page);
});

test.describe('the room without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('retains the list and its native 2D links', async ({ page }) => {
    await expectRoomList(page);
    await expect(page.locator('#room-list button[data-room-id]:disabled')).toHaveCount(17);
  });
});
