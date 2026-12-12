import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { overviewPose } from '../../src/room/camera';
import { buildRoomContent } from '../../src/room/content';
import { HOUSE, objectRoom, type RoomId } from '../../src/room/house';
import { ROOM_OBJECTS } from '../../src/room/registry';
import { PROXY_URL } from '../../src/scripts/chatbot';
import { roomGlb } from './fixtures/room-glb';
import { readRoomPanelGeometryIssues } from './room-panel-geometry';

test.use({
  launchOptions: {
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  },
});

const readyTimeout = 15_000;
const realModelsTimeout = 60_000;
const realModels = Object.fromEntries(ROOM_OBJECTS.map(({ id }) => [id, 'glb']));

function allowRealModelTime() {
  test.setTimeout(90_000);
}

async function expectReady(page: Page) {
  await expect(page.locator('#room-root')).toHaveAttribute('data-room-ready', 'true', { timeout: readyTimeout });
}

async function expectRealModels(page: Page) {
  await expect.poll(() => page.evaluate(() => window.__room!.modelState()), { timeout: realModelsTimeout })
    .toEqual(realModels);
  await expect(page.locator('#room-loading progress')).toBeHidden({ timeout: realModelsTimeout });
}

async function pauseRoomClock(page: Page) {
  const start = new Date('2026-12-12T00:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1_000));
}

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
  await Promise.all([
    page.goto('/room/', { waitUntil: 'domcontentloaded', timeout: readyTimeout }),
    expectReady(page),
  ]);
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
  await expectReady(page);
}

async function roomPoint(page: Page, id: string) {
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
  return { point: point!, firstHit };
}

async function pickObject(page: Page, id: string) {
  const { point, firstHit } = await roomPoint(page, id);
  expect(firstHit, id).toBe(id);
  await page.mouse.click(point.x, point.y);
}

type CameraPose = ReturnType<NonNullable<Window['__room']>['cameraPose']>;

function expectPose(actual: CameraPose, expected: CameraPose) {
  actual.position.forEach((coordinate, index) => expect(coordinate).toBeCloseTo(expected.position[index], 6));
  actual.target.forEach((coordinate, index) => expect(coordinate).toBeCloseTo(expected.target[index], 6));
}

function expectOverview(actual: CameraPose, room: RoomId | null = null) {
  expectPose(actual, overviewPose(room));
  expect(actual.position[1]).toBeGreaterThan(HOUSE.height + 0.6);
  const [x, , z] = actual.target;
  expect(x).toBeGreaterThanOrEqual(HOUSE.bounds.minX);
  expect(x).toBeLessThanOrEqual(HOUSE.bounds.maxX);
  expect(z).toBeGreaterThanOrEqual(HOUSE.bounds.minZ);
  expect(z).toBeLessThanOrEqual(HOUSE.bounds.maxZ);
}

async function tabThroughRoomControls(page: Page) {
  const ordered = [
    page.locator('#room-view-controls button[data-room-mode="walk"]'),
    ...HOUSE.rooms.map(({ id }) => page.locator(`#room-chips button[data-room="${id}"]`)),
    page.locator('#room-list button[data-room-id="duck"]'),
  ];
  for (const control of ordered) {
    await page.keyboard.press('Tab');
    await expect(control).toBeFocused();
    expect(await control.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
  }
}

test('picks all 17 real GLBs with reduced motion and returns to their rooms on Escape', async ({ page }) => {
  allowRealModelTime();
  await openTestRoom(page);
  await expectRealModels(page);
  const overview = await page.evaluate(() => window.__room!.cameraPose());
  expectOverview(overview);
  const panel = page.locator('#room-panel');
  const content = buildRoomContent();

  for (const { id, label, position: [x, y, z], size: [, height] } of ROOM_OBJECTS) {
    await pickObject(page, id);
    await expect(panel.locator('#room-panel-title')).toHaveText(content[id].title);
    await expect(panel.locator('#room-panel-title')).toBeFocused();
    await expect(panel.getByRole('link', { name: `Xem bản 2D · ${label}`, exact: true })).toHaveAttribute('href', content[id].twoDHref);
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
    expectOverview(await page.evaluate(() => window.__room!.cameraPose()), objectRoom(id));
    // Từ góc cả nhà, từng lượt chọn kiểm lại tia trúng của vật gốc.
    await page.keyboard.press('Escape');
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
  // Duckcy được chọn từ cảnh nên focus trở về stage, không về nút danh sách bị ẩn.
  await expect(page.locator('#room-stage')).toBeFocused();
  expectOverview(await page.evaluate(() => window.__room!.cameraPose()), objectRoom('duck'));
});

test('wheel zooms, right drag pans and Escape resets a closed-panel camera after orbit or pan', async ({ page }) => {
  await openTestRoom(page);
  const canvas = page.locator('#room-canvas');
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  const x = bounds!.x + bounds!.width / 2;
  const y = bounds!.y + bounds!.height / 2;
  const pose = () => page.evaluate(() => window.__room!.cameraPose());
  const distance = (value: CameraPose) => Math.hypot(...value.position.map((part, i) => part - value.target[i]));
  const overview = await pose();
  const panel = page.locator('#room-panel');

  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -180);
  await expect.poll(async () => distance(await pose())).toBeLessThan(distance(overview));
  await page.keyboard.press('Escape');
  expectPose(await pose(), overview);

  for (const button of ['left', 'right'] as const) {
    await page.mouse.move(x, y);
    await page.mouse.down({ button });
    await page.mouse.move(x + 45, y + 30, { steps: 4 });
    await page.mouse.up({ button });
    const moved = await pose();
    expect(button === 'left' ? moved.position : moved.target).not.toEqual(button === 'left' ? overview.position : overview.target);
    await expect(panel).toBeHidden();
    await page.keyboard.press('Escape');
    expectPose(await pose(), overview);
  }
});

test('downloads the CV PDF without leaving the room', async ({ page }) => {
  await openTestRoom(page);
  await page.locator('#room-list button[data-room-id="cv"]').focus();
  await page.keyboard.press('Enter');
  const panel = page.locator('#room-panel');
  const link = panel.getByRole('link', { name: 'Download CV', exact: true });
  await expect(link).toHaveAttribute('download', '');
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  expect(download.suggestedFilename()).toMatch(/\.pdf$/i);
  expect(new URL(page.url()).pathname).toBe('/room/');
  await expect(panel.getByRole('link', { name: 'Xem bản 2D · Download CV', exact: true })).toHaveAttribute('href', '/');
});

test('drawer at 1440 px and sheet at 390 px stay inside the viewport and do not cover the Close button', async ({ page, isMobile }) => {
  test.setTimeout(60_000);
  const viewports = isMobile
    ? [{ width: 390, height: 844 }, { width: 320, height: 568 }, { width: 844, height: 390 }]
    : [{ width: 1440, height: 1000 }, { width: 899, height: 844 }, { width: 900, height: 844 }];
  await openTestRoom(page);
  const panel = page.locator('#room-panel');
  const walk = page.getByRole('button', { name: 'Walk', exact: true });
  const overview = page.getByRole('button', { name: 'Overview', exact: true });
  const close = panel.getByRole('button', { name: 'Close', exact: true });
  const opener = page.locator('#room-list button[data-room-id="exp-utc"]');
  const fab = page.locator('#chatbot-fab');
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    for (const mode of ['Overview', 'Walk']) {
      await test.step(`${mode} ${viewport.width}×${viewport.height}`, async () => {
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        // Chờ bố cục yên (cạnh trên stage không đổi qua 8 khung liên tiếp) trước khi mở bảng, vì bảng đo vị trí stage lúc mở.
        await page.evaluate(() => new Promise<void>((resolve) => {
          const stage = document.getElementById('room-stage');
          let last = Number.NaN;
          let steady = 0;
          const tick = () => {
            const top = stage?.getBoundingClientRect().top ?? 0;
            steady = top === last ? steady + 1 : 0;
            last = top;
            if (steady >= 8) resolve();
            else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }));
        if (mode === 'Walk') {
          await walk.click();
          await expect(overview).toBeVisible();
          await expect(fab).toBeHidden();
        } else {
          await expect(fab).toBeVisible();
        }
        await opener.evaluate((button) => (button as HTMLButtonElement).click());
        await expect(panel).toBeVisible();
        // Nội dung dài bảo đảm cuộn thật ngay cả khi ngăn kéo desktop rất cao.
        await panel.locator('#room-panel-body').evaluate((body) => {
          const paragraph = document.createElement('p');
          paragraph.textContent = 'GeometryFixture'.repeat(350);
          body.append(paragraph);
        });
        // Bố cục bảng còn ổn định lại sau khi đổi cỡ cửa sổ, nên đọc lặp đến 3 giây thay vì một lần (tránh flaky khi tải nặng).
        await expect.poll(() => readRoomPanelGeometryIssues(page), { timeout: 3_000 }).toEqual([]);
        await close.click();
        await expect(panel).toBeHidden();
        if (mode === 'Walk') {
          await overview.click();
          await expect(walk).toBeVisible();
        }
      });
    }
  }
});

test('supports Tab and Enter and keeps the room still while typing in chat', async ({ page }) => {
  await openTestRoom(page);
  await page.getByRole('link', { name: 'Back to the 2D site' }).focus();
  await tabThroughRoomControls(page);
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
  expect(await page.evaluate(() => localStorage.getItem('portfolio-theme'))).toBe('ocean');
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter(({ impact }) => impact === 'serious' || impact === 'critical')).toEqual([]);
});

test('applies the stored theme and updates the scene through the header picker', async ({ page }) => {
  allowRealModelTime();
  await page.addInitScript(() => {
    if (!localStorage.getItem('portfolio-theme')) localStorage.setItem('portfolio-theme', 'dark');
  });
  await page.goto('/room/?room-test');
  await expectReady(page);
  expect(await page.evaluate(() => Object.hasOwn(window, '__room'))).toBe(true);
  const canvas = page.locator('#room-canvas');
  const dark = (await sampleCanvas(page, canvas)).sky;

  await page.evaluate(() => localStorage.setItem('portfolio-theme', 'forest'));
  await page.reload();
  await expectReady(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'forest');
  const forest = (await sampleCanvas(page, canvas)).sky;
  expect(forest).not.toEqual(dark);

  await page.locator('#theme-pill-btn').click();
  await page.locator('[data-theme-key="light"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect.poll(async () => (await sampleCanvas(page, canvas)).sky, { timeout: 30_000 }).not.toEqual(forest);
  expect(await page.evaluate(() => localStorage.getItem('portfolio-theme'))).toBe('light');
  const light = (await sampleCanvas(page, canvas)).sky;
  await page.reload();
  await expectReady(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect((await sampleCanvas(page, canvas)).sky).toEqual(light);
});

test('all five header themes update the fixed window after the real lamp loads', async ({ page }) => {
  allowRealModelTime();
  await openTestRoom(page);
  await expectRealModels(page);
  const windowColor = () => page.evaluate(() => window.__room!.windowPaneColor());
  const colors: Record<string, string> = {};
  for (const key of ['dark', 'light', 'forest', 'ocean', 'sunset']) {
    await page.locator('#theme-pill-btn').click();
    await page.locator(`[data-theme-key="${key}"]`).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', key);
    colors[key] = await windowColor();
    expect(colors[key]).toMatch(/^[0-9a-f]{6}$/);
  }
  expect(colors.dark).not.toBe(colors.light);
  expect(new Set(Object.values(colors)).size).toBe(5);
});

test('snaps the camera with the stored Pause decorations preference alone', async ({ page }) => {
  allowRealModelTime();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => localStorage.setItem('portfolio-motion', 'paused'));
  await page.goto('/room/?room-test');
  await expectReady(page);
  await expectRealModels(page);
  await expect(page.locator('html')).toHaveAttribute('data-motion-preference', 'paused');
  const overview = await page.evaluate(() => window.__room!.cameraPose());
  expectOverview(overview);
  await pickObject(page, 'duck');
  const pose = await page.evaluate(() => window.__room!.cameraPose());
  expect(pose.position).not.toEqual(overview.position);
  const { position: [x, y, z], size: [, height] } = ROOM_OBJECTS.find(({ id }) => id === 'duck')!;
  expect(pose.target).toEqual([x, expect.closeTo(y + height / 2), z]);
  const afterFrame = await page.evaluate(() => new Promise<CameraPose>((resolve) => {
    requestAnimationFrame(() => resolve(window.__room!.cameraPose()));
  }));
  expectPose(afterFrame, pose);
  await page.keyboard.press('Escape');
  expectOverview(await page.evaluate(() => window.__room!.cameraPose()), objectRoom('duck'));
});

test('the real-asset room is error-free and has no horizontal overflow at 390 px', async ({ page }) => {
  allowRealModelTime();
  await page.setViewportSize({ width: 390, height: 844 });
  const failures: string[] = [];
  page.on('pageerror', () => failures.push('pageerror'));
  page.on('console', (entry) => {
    if (entry.type() === 'error' || entry.type() === 'warning') failures.push('console ' + entry.type());
  });
  page.on('requestfailed', (request) => failures.push('failed ' + new URL(request.url()).pathname));
  page.on('response', (response) => {
    if (response.status() >= 400) failures.push('HTTP ' + response.status() + ' ' + new URL(response.url()).pathname);
  });
  await openTestRoom(page);
  await expectRealModels(page);
  await page.waitForLoadState('networkidle');
  expect(await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }))).toEqual({ width: 390, document: 390, body: 390 });
  expect(failures).toEqual([]);
});

test('Duckcy plays the real Wave and Thinking clips and keeps the wave clock across a GLB swap', async ({ page }) => {
  allowRealModelTime();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await pauseRoomClock(page);
  const duckAsset = page.waitForResponse(
    (response) => /\/_astro\/duck\.[^/]+\.glb$/.test(new URL(response.url()).pathname),
    { timeout: realModelsTimeout },
  );
  const reply = Promise.withResolvers<void>();
  await page.route(PROXY_URL, async (route) => {
    await reply.promise;
    await route.fulfill({ json: { content: [{ type: 'text', text: 'The room tour is ready.' }] } });
  });
  try {
    await page.goto('/room/?room-test');
    await expectReady(page);
    await expectRealModels(page);
    const asset = await duckAsset;
    expect(asset.ok()).toBe(true);
    const status = () => page.evaluate(() => window.__room!.duckStatus()!);
    expect(await status()).toMatchObject({ state: 'idle', clip: null });

    const { point } = await roomPoint(page, 'duck');
    await page.mouse.move(point.x, point.y);
    // Lấy timestamp đầu rồi nhảy đồng hồ để SwiftShader chỉ vẽ tại các mốc kiểm tra.
    await page.clock.runFor(40);
    await page.clock.fastForward(600);
    const before = await status();
    expect(before.state).toBe('wave');
    expect(before.clip?.name.toLowerCase()).toBe('wave');
    expect(before.clip?.duration).toBeCloseTo(4.1, 1);
    expect(before.clip?.time).toBeGreaterThan(0.25);
    expect(await page.evaluate((url) => window.__room!.loadModels({ duck: url }), asset.url()))
      .toEqual({ loaded: ['duck'], failed: [] });
    expect(await status()).toMatchObject({ state: 'wave', elapsed: before.elapsed });
    await page.clock.fastForward(100);
    const resumed = await status();
    expect(resumed.clip?.name.toLowerCase()).toBe('wave');
    expect(resumed.clip?.time).toBeGreaterThan(before.clip!.time);
    expect(resumed.clip?.time).toBeCloseTo(resumed.elapsed, 2);
    const untilEnd = (before.clip!.duration - resumed.elapsed) * 1_000;
    await page.clock.fastForward(Math.floor(untilEnd - 100));
    expect((await status()).state).toBe('wave');
    await page.clock.fastForward(250);
    expect(await status()).toMatchObject({ state: 'idle', clip: null });

    await page.locator('#room-list button[data-room-id="duck"]').focus();
    await page.keyboard.press('Enter');
    const panel = page.locator('#room-panel');
    await expect.poll(() => page.evaluate(() => window.__room!.effectState().active), { timeout: readyTimeout }).toBe('duck');
    await page.clock.runFor(40);
    await page.clock.fastForward(800);
    await expect(panel.locator('#room-panel-title')).toBeFocused();
    expect((await status()).clip?.name.toLowerCase()).toBe('wave');
    await panel.getByRole('button', { name: 'Chat', exact: true }).focus();
    await page.keyboard.press('Enter');
    const input = page.locator('#chatbot-input');
    await expect(input).toBeFocused();
    await input.fill('Tell me about the room.');
    await page.keyboard.press('Enter');
    const messages = page.locator('.chatbot-messages');
    await expect(messages).toHaveAttribute('aria-busy', 'true');
    await page.clock.fastForward(300);
    const thinking = await status();
    expect(thinking.state).toBe('think');
    expect(thinking.clip?.name.toLowerCase()).toBe('thinking');
    expect(thinking.clip?.duration).toBeCloseTo(11.5, 1);
    expect(thinking.clip?.time).toBeGreaterThan(0);
    reply.resolve();
    await expect(messages).not.toHaveAttribute('aria-busy', 'true');
    await expect(messages).toContainText('The room tour is ready.');
    await page.clock.fastForward(150);
    expect(await status()).toMatchObject({ state: 'idle', clip: null });
  } finally {
    reply.resolve();
  }
});

async function openIntro(page: Page) {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await pauseRoomClock(page);
  await page.goto('/room/?room-test&room-intro', { waitUntil: 'domcontentloaded' });
  await expectReady(page);
  const skip = page.getByRole('button', { name: 'Skip intro' });
  await expect(skip).toBeVisible();
  return skip;
}

test('plays the intro once and stops the software render loop after the room settles', async ({ page }) => {
  const model = roomGlb();
  await page.route('**/_astro/*.glb', (route) => route.fulfill({ contentType: 'model/gltf-binary', body: model }));
  const skip = await openIntro(page);
  const progress = page.locator('#room-loading progress');
  // Progress đã ẩn trong HTML. Giá trị 1 xác nhận đợt nạp đã kết thúc trước khi đo RAF.
  await expect(progress).toHaveJSProperty('value', 1, { timeout: readyTimeout });
  await expect(progress).toBeHidden();
  const frames = () => page.evaluate(() => window.__room!.frames());
  const started = await frames();
  expect(await page.evaluate(() => localStorage.getItem('room-intro-seen'))).toBe('1');
  await page.clock.fastForward(2_000);
  await expect(skip).toHaveCount(0);
  const overview = await page.evaluate(() => window.__room!.cameraPose());
  expectOverview(overview);
  // Cho khung hình dọn cảnh chạy trước khi đo trạng thái nghỉ.
  await page.clock.runFor(40);
  const settled = await frames();
  expect(settled).toBeGreaterThan(started);
  await page.clock.fastForward(2_000);
  expect(await frames()).toBe(settled);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expectReady(page);
  await expect(skip).toHaveCount(0);
  expectPose(await page.evaluate(() => window.__room!.cameraPose()), overview);
});

test('reduced motion skips the requested intro without saving the seen key', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/room/?room-test&room-intro');
  await expectReady(page);
  await expect(page.getByRole('button', { name: 'Skip intro' })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('room-intro-seen'))).toBeNull();
  expectOverview(await page.evaluate(() => window.__room!.cameraPose()));
});

for (const key of ['Enter', 'Escape'] as const) {
  test(`Tab reaches Skip intro and ${key} ends the intro`, async ({ page }) => {
    const skip = await openIntro(page);
    const back = page.getByRole('link', { name: 'Back to the 2D site' });
    await back.focus();
    await page.keyboard.press('Tab');
    await expect(skip).toBeFocused();
    expect(await skip.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
    await page.keyboard.press(key);
    await expect(skip).toHaveCount(0);
    await expect(back).toBeFocused();
    expectOverview(await page.evaluate(() => window.__room!.cameraPose()));
    await tabThroughRoomControls(page);
  });
}

test('the intro lid absorbs the first tap and the next tap opens Duckcy', async ({ page, isMobile }) => {
  allowRealModelTime();
  const skip = await openIntro(page);
  await expectRealModels(page);
  const tapDuck = async (expectedHit: string | null) => {
    const { point, firstHit } = await roomPoint(page, 'duck');
    expect(firstHit).toBe(expectedHit);
    if (isMobile) await page.touchscreen.tap(point.x, point.y);
    else await page.mouse.click(point.x, point.y);
  };
  const panel = page.locator('#room-panel');
  await tapDuck(null);
  await expect(skip).toHaveCount(0);
  await expect(panel).toBeHidden();
  await tapDuck('duck');
  await expect.poll(() => page.evaluate(() => window.__room!.effectState().active), { timeout: readyTimeout }).toBe('duck');
  await page.clock.runFor(40);
  await page.clock.fastForward(800);
  await expect(panel.locator('#room-panel-title')).toHaveText('Duckcy');
  await expect(panel.locator('#room-panel-title')).toBeFocused();
});
