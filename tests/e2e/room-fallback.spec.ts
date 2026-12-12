import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ROOM_OBJECTS } from '../../src/room/registry';
import { watchRoomDownloads } from './helpers/no-three-watch';

const appChunk = /\/_astro\/app\./;

test.use({
  launchOptions: {
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  },
});

async function expectRoomList(page: Page) {
  const response = await page.goto('/room/');
  expect(response?.status()).toBe(200);
  await expect(page.locator('h1')).toHaveText(["Hai Duc's room – House tour"]);
  await expect(page.locator('#room-stage')).toBeHidden();
  await expect(page.getByRole('link', { name: 'Back to the 2D site' })).toBeVisible();

  const list = page.locator('#room-list');
  await expect(list).toBeVisible();
  const items = list.locator(':scope > li');
  await expect(items).toHaveCount(17);
  const paths = await Promise.all((await items.all()).map(async (item, index) => {
    await expect(item.locator('button[data-room-id]')).toBeVisible();
    const link = item.getByRole('link', { name: `Xem bản 2D · ${ROOM_OBJECTS[index].label}`, exact: true });
    await expect(link).toHaveAttribute('lang', 'vi');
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

for (const capability of ['no WebGL', 'saveData', 'prefers-reduced-data'] as const) {
  test(`the room opens its info panel without Three.js when using ${capability}`, async ({ page }) => {
    await page.addInitScript((mode) => {
      if (mode === 'no WebGL') {
        HTMLCanvasElement.prototype.getContext = () => null;
      } else if (mode === 'saveData') {
        Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } });
      } else {
        const matchMedia = window.matchMedia.bind(window);
        window.matchMedia = (query) => {
          const result = matchMedia(query);
          if (query === '(prefers-reduced-data: reduce)') Object.defineProperty(result, 'matches', { value: true });
          return result;
        };
      }
    }, capability);
    let errors = 0;
    page.on('pageerror', () => { errors++; });
    const expectNoThree = watchRoomDownloads(page, true);
    await expectRoomList(page);
    await expect(page.locator('#room-root')).not.toHaveClass(/room--3d/);
    await page.locator('#room-list').getByRole('button', { name: 'Duckcy' }).click();
    const panel = page.locator('#room-panel');
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('heading', { name: 'Duckcy', exact: true })).toBeVisible();
    await expect(panel.getByRole('link', { name: 'Xem bản 2D · Duckcy', exact: true })).toHaveAttribute('href', '/');
    if (capability === 'no WebGL') await expectNoSeriousViolations(page);
    await expectNoThree();
    expect(errors).toBe(0);
  });
}

test('tabs through all 17 room objects in order and returns focus to each opener', async ({ page }) => {
  // 17 vòng mở và đóng bảng dài hơn 30 giây trên runner CI chậm (đã hết giờ một lần ở lượt đầu).
  test.slow();
  await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
  await expectRoomList(page);
  const list = page.locator('#room-list');
  const panel = page.locator('#room-panel');
  await page.getByRole('link', { name: 'Back to the 2D site' }).focus();
  for (const { id, label } of ROOM_OBJECTS) {
    const opener = list.locator(`button[data-room-id="${id}"]`);
    await page.keyboard.press('Tab');
    await expect(opener).toBeVisible();
    await expect(opener).toBeFocused();
    expect(await opener.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
    await page.keyboard.press('Enter');
    await expect(panel.locator('#room-panel-title')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(opener).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(list.getByRole('link', { name: `Xem bản 2D · ${label}`, exact: true })).toBeFocused();
  }
});

test('Projects loads without a Three.js download', async ({ page }) => {
  const expectNoRoomDownloads = watchRoomDownloads(page);
  expect((await page.goto('/projects/'))?.ok()).toBe(true);
  await expect(page.locator('h1')).toBeVisible();
  await expectNoRoomDownloads();
});

test('a blocked lazy app chunk leaves every list button usable', async ({ page }) => {
  await page.route(appChunk, (route) => route.abort());
  const [blocked] = await Promise.all([
    page.waitForEvent('requestfailed', (request) => appChunk.test(new URL(request.url()).pathname)),
    expectRoomList(page),
  ]);
  expect(blocked.failure()).not.toBeNull();
  await expect(page.locator('#room-root')).not.toHaveClass(/room--3d/);
  await expect(page.locator('#room-root')).not.toHaveAttribute('data-room-ready', 'true');
  await expect(page.locator('#room-loading progress')).toBeHidden();
  await expect(page.locator('#room-list button[data-room-id]:enabled')).toHaveCount(17);
  await page.locator('#room-list').getByRole('button', { name: 'Duckcy' }).click();
  await expect(page.locator('#room-panel').getByRole('heading', { name: 'Duckcy', exact: true })).toBeFocused();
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
  await expect(page.locator('#room-list')).toHaveAccessibleDescription(/four-room house in Overview or Walk mode with room chips/);
  await expectNoSeriousViolations(page);
});

test.describe('the room without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('retains the list and its native 2D links', async ({ page }) => {
    await expectRoomList(page);
    await expect(page.locator('#room-list button[data-room-id]:disabled')).toHaveCount(17);
    await expect(page.locator('#room-list')).toHaveAccessibleDescription(/four-room house in Overview or Walk mode with room chips/);
    await expect(page.locator('#room-canvas')).toHaveAttribute('aria-hidden', 'true');
  });
});
