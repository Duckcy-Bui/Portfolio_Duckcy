import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { buildRoomContent } from '../../src/room/content';
import { ROOM_OBJECTS } from '../../src/room/registry';
import { roomGlb } from './fixtures/room-glb';
import { panelGeometryIssues } from './room-panel-geometry';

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
  await expect(canvas).toHaveAttribute('aria-hidden', 'true');
  await expect(canvas).not.toHaveAttribute('tabindex', /.+/);
  expect((await sampleCanvas(page, canvas)).colours).toBeGreaterThan(3);
  await expect(page.locator('#room-list > li')).toHaveCount(17);
  expect(await page.evaluate(() => Object.hasOwn(window, '__room'))).toBe(false);
});

async function openTestRoom(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/room/?room-test');
  await expect(page.locator('#room-root')).toHaveAttribute('data-room-ready', 'true');
}

async function pickObject(page: Page, id: string) {
  // Ổn định cuộn trước khi tính điểm, kể cả khi focus đang mở rộng danh sách đồ vật.
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.locator('#room-canvas').scrollIntoViewIfNeeded();
  const { point, firstHit } = await page.evaluate((roomId) => {
    const room = window.__room!;
    const point = room.screenPoint(roomId);
    return { point, firstHit: point && room.firstHitAt(point.x, point.y) };
  }, id);
  expect(point, id).not.toBeNull();
  expect(Number.isFinite(point!.x) && Number.isFinite(point!.y), id).toBe(true);
  expect(firstHit, id).toBe(id);
  await page.mouse.click(point!.x, point!.y);
}

type CameraPose = ReturnType<NonNullable<Window['__room']>['cameraPose']>;

function expectPose(actual: CameraPose, expected: CameraPose) {
  actual.position.forEach((coordinate, index) => expect(coordinate).toBeCloseTo(expected.position[index], 6));
  actual.target.forEach((coordinate, index) => expect(coordinate).toBeCloseTo(expected.target[index], 6));
}

test('picks all 17 objects with reduced motion and returns to overview on Escape', async ({ page }) => {
  await openTestRoom(page);
  const overview = await page.evaluate(() => window.__room!.cameraPose());
  const panel = page.locator('#room-panel');
  const content = buildRoomContent();

  for (const { id, position: [x, y, z], size: [, height] } of ROOM_OBJECTS) {
    await pickObject(page, id);
    await expect(panel.getByRole('heading', { name: content[id].title, exact: true })).toBeFocused();
    await expect(panel.getByRole('link', { name: 'Xem bản 2D' })).toHaveAttribute('href', content[id].twoDHref);
    const pose = await page.evaluate(() => window.__room!.cameraPose());
    expect(pose, id).not.toEqual(overview);
    const target = [x, y + height / 2, z];
    pose.target.forEach((coordinate, index) => expect(coordinate).toBeCloseTo(target[index], 6));
    const afterFrame = await page.evaluate(() => new Promise<CameraPose>((resolve) => {
      requestAnimationFrame(() => resolve(window.__room!.cameraPose()));
    }));
    expectPose(afterFrame, pose);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    expectPose(await page.evaluate(() => window.__room!.cameraPose()), overview);
  }
});

test('keeps a pickable placeholder after a GLB 404 while another model loads', async ({ page }) => {
  // Các GLB thật của phòng (src/room/models) không được thay placeholder trong ca này.
  await page.route('**/_astro/*.glb', (route) => route.abort());
  await page.route('**/room-task6-missing.glb', (route) => route.fulfill({ status: 404, body: 'Not found' }));
  await page.route('**/room-task6-fixture.glb', (route) => route.fulfill({
    contentType: 'model/gltf-binary', body: roomGlb(),
  }));
  await openTestRoom(page);
  const before = await page.evaluate(() => window.__room!.screenPoint('duck'));
  expect(before).not.toBeNull();
  const missing = page.waitForResponse((response) => new URL(response.url()).pathname === '/room-task6-missing.glb');
  const report = await page.evaluate(() => window.__room!.loadModels({
    duck: '/room-task6-missing.glb', cv: '/room-task6-fixture.glb',
  }));
  expect((await missing).status()).toBe(404);
  expect(report).toEqual({ loaded: ['cv'], failed: [{ id: 'duck', reason: 'load-error' }] });
  await expect(page.locator('#room-root')).toHaveAttribute('data-room-ready', 'true');
  await expect(page.locator('#room-loading progress')).toBeHidden();
  expect(await page.evaluate(() => window.__room!.screenPoint('duck'))).toEqual(before);

  const panel = page.locator('#room-panel');
  await pickObject(page, 'duck');
  await expect(panel.getByRole('heading', { name: 'Duckcy', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await pickObject(page, 'cv');
  await expect(panel.getByRole('heading', { name: buildRoomContent().cv.title, exact: true })).toBeFocused();
});

test('Escape closes Duckcy from the header after any open mobile menu', async ({ page, isMobile }) => {
  await openTestRoom(page);
  const overview = await page.evaluate(() => window.__room!.cameraPose());
  await pickObject(page, 'duck');
  const panel = page.locator('#room-panel');
  await expect(panel.getByRole('heading', { name: 'Duckcy' })).toBeFocused();

  const toggle = page.getByRole('button', { name: 'Toggle menu' });
  if (isMobile) {
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('body')).toHaveClass(/\bnav-open\b/);
  }
  const home = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Home', exact: true });
  await home.focus();
  await expect(home).toBeFocused();

  if (isMobile) {
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('body')).not.toHaveClass(/\bnav-open\b/);
    await expect(toggle).toBeFocused();
    await expect(panel).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(page.locator('#room-list button[data-room-id="duck"]')).toBeFocused();
  expectPose(await page.evaluate(() => window.__room!.cameraPose()), overview);
});

test('docks the panel clear of the chatbot FAB on desktop and mobile', async ({ page }) => {
  await openTestRoom(page);
  await pickObject(page, 'duck');
  const panel = page.locator('#room-panel');
  const fab = page.locator('#chatbot-fab');
  await expect(panel).toBeVisible();
  await expect(fab).toBeVisible();
  const viewport = page.viewportSize();
  const [panelBounds, fabBounds] = await Promise.all([panel.boundingBox(), fab.boundingBox()]);
  expect(viewport).not.toBeNull();
  expect(panelBounds).not.toBeNull();
  expect(fabBounds).not.toBeNull();
  expect(panelGeometryIssues(viewport!, panelBounds!, fabBounds!)).toEqual([]);
});

test('supports Tab and Enter and keeps the room still while typing in chat', async ({ page }) => {
  await openTestRoom(page);
  await page.getByRole('link', { name: 'Back to the 2D site' }).focus();
  await page.keyboard.press('Tab');
  const duck = page.locator('#room-list button[data-room-id="duck"]');
  await expect(duck).toBeFocused();
  await expect(page.locator('#room-hover-label')).toHaveText('Duckcy');
  await page.keyboard.press('Enter');
  const panel = page.locator('#room-panel');
  await expect(panel.getByRole('heading', { name: 'Duckcy' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(duck).toBeFocused();

  await page.keyboard.press('Space');
  await panel.getByRole('button', { name: 'Chat', exact: true }).click();
  const input = page.locator('#chatbot-input');
  await expect(input).toBeFocused();
  const pose = await page.evaluate(() => window.__room!.cameraPose());
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('wasd');
  await expect(input).toHaveValue('wasd');
  expectPose(await page.evaluate(() => window.__room!.cameraPose()), pose);
});

test('keeps the arcade panel open and pauses frames during the game', async ({ page }) => {
  await openTestRoom(page);
  await pickObject(page, 'arcade');
  const panel = page.locator('#room-panel');
  const play = panel.getByRole('button', { name: 'Play Game' });
  await play.click();
  await expect(page.locator('body')).toHaveClass(/\bcr-game-open\b/);
  await expect(panel).toBeVisible();
  await expect(panel.locator('#room-panel-title')).toHaveText('Cloud Rescue');
  const close = page.locator('#cloud-rescue-root .cr-close');
  await expect(close).toBeVisible();
  const paused = await page.evaluate(() => window.__room!.frames());
  await page.evaluate(() => new Promise<void>((resolve) => {
    let count = 0;
    const step = () => {
      if (++count >= 8) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }));
  expect(await page.evaluate(() => window.__room!.frames())).toBe(paused);

  await close.click();
  await expect(page.locator('body')).not.toHaveClass(/\bcr-game-open\b/);
  await expect(panel).toBeVisible();
  await expect(play).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.__room!.frames())).toBeGreaterThan(paused);
});

test('the 3D room and open theme panel have no serious or critical Axe violations', async ({ page }) => {
  await openTestRoom(page);
  await pickObject(page, 'theme-lamp');
  const panel = page.getByRole('region', { name: 'Change theme' });
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'Đại dương sâu' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'ocean');
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter(({ impact }) => impact === 'serious' || impact === 'critical')).toEqual([]);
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
