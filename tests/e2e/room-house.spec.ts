import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Request } from '@playwright/test';
import { Box3, PerspectiveCamera, Raycaster, Vector2, Vector3 } from 'three';
import { overviewPose, type CameraPose } from '../../src/room/camera';
import { buildRoomContent } from '../../src/room/content';
import { DECOR_LAYOUT } from '../../src/room/decor-layout';
import { FURNISHING } from '../../src/room/furnishing';
import { HOUSE, objectRoom, roomOf, viewPoint } from '../../src/room/house';
import { getObject, ROOM_OBJECTS } from '../../src/room/registry';
import { eyeHeight } from '../../src/room/walk-math';

test.use({
  launchOptions: {
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  },
});

const readyTimeout = 20_000;
const content = buildRoomContent();
const stopIds = ['theme-lamp', 'duck', 'skill-languages', 'project-sblt-cup', 'exp-utc'];

test.beforeEach(() => {
  // Chừa thời gian cho runner phần mềm khởi động và dựng cảnh.
  test.slow();
});

const panel = (page: Page) => page.locator('#room-panel');
const title = (page: Page) => panel(page).locator('#room-panel-title');
const chip = (page: Page, id: string) => page.locator(`#room-chips button[data-room="${id}"]`);
const opener = (page: Page, id: string) => page.locator(`#room-list button[data-room-id="${id}"]`);
const player = (page: Page) => page.evaluate(() => window.__room!.player());
const pose = (page: Page) => page.evaluate(() => window.__room!.cameraPose());
const effect = (page: Page) => page.evaluate(() => window.__room!.effectState());

async function openHouse(page: Page, reduced = true) {
  // Dùng vật giữ chỗ cho hợp đồng ngôi nhà. Spec room-3d kiểm GLB thật riêng.
  await page.route('**/_astro/*.glb', (route) => route.abort());
  await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
  await page.goto('/room/?room-test', { waitUntil: 'domcontentloaded', timeout: readyTimeout });
  await expect(page.locator('#room-root')).toHaveAttribute('data-room-ready', 'true', { timeout: readyTimeout });
  await expect(page.locator('#room-loading progress')).toHaveJSProperty('value', 1, { timeout: readyTimeout });
}

async function pauseClock(page: Page) {
  const start = new Date('2026-12-12T00:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1_000));
}

function expectPose(actual: CameraPose, expected: CameraPose) {
  for (const axis of [0, 1, 2] as const) {
    expect(actual.position[axis]).toBeCloseTo(expected.position[axis], 6);
    expect(actual.target[axis]).toBeCloseTo(expected.target[axis], 6);
  }
}

function expectSafeOverview({ position, target }: CameraPose) {
  expect(position[1]).toBeGreaterThanOrEqual(HOUSE.height + 0.6);
  expect(target[0]).toBeGreaterThanOrEqual(HOUSE.bounds.minX);
  expect(target[0]).toBeLessThanOrEqual(HOUSE.bounds.maxX);
  expect(target[2]).toBeGreaterThanOrEqual(HOUSE.bounds.minZ);
  expect(target[2]).toBeLessThanOrEqual(HOUSE.bounds.maxZ);
}

async function chooseFromList(page: Page, id: string) {
  // Click qua nút thật cả khi danh sách nằm ngoài sân khấu Walk hoặc RAF đang dừng.
  await opener(page, id).evaluate((button) => (button as HTMLButtonElement).click());
}

async function pointFor(page: Page, id: string) {
  const result = await page.evaluate((object) => {
    const hook = window.__room!;
    const point = hook.screenPoint(object);
    return { point, hit: point ? hook.firstHitAt(point.x, point.y) : null };
  }, id);
  expect(result.hit, id).toBe(id);
  expect(result.point, id).not.toBeNull();
  return result.point!;
}

async function holdKey(page: Page, key: string, milliseconds: number) {
  await page.keyboard.down(key);
  try {
    // Cho khung đầu khởi động, rồi mô phỏng từng bước dưới giới hạn dt của Walk.
    await page.clock.runFor(34);
    for (let remaining = milliseconds; remaining > 0; remaining -= 400) {
      await page.clock.fastForward(Math.min(remaining, 400));
    }
  } finally {
    await page.keyboard.up(key);
  }
}

async function openFurnishedHouse(page: Page) {
  const placements = DECOR_LAYOUT.filter(({ model }) => FURNISHING.models[model]);
  const enabledModels = [...new Set(placements.map(({ model }) => model))].sort();
  const requested: string[] = [];
  const onRequest = (request: Request) => {
    const id = new URL(request.url()).pathname.match(/^\/_astro\/decor-([^/.]+)\.[^/.]+\.glb$/)?.[1];
    if (id) requested.push(id);
  };
  page.on('request', onRequest);
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/room/?room-test', { waitUntil: 'domcontentloaded', timeout: readyTimeout });
    await expect(page.locator('#room-root')).toHaveAttribute('data-room-ready', 'true', { timeout: readyTimeout });
    await expect.poll(() => page.evaluate(() => window.__room!.modelState()), { timeout: 60_000 })
      .toEqual(Object.fromEntries(ROOM_OBJECTS.map(({ id }) => [id, 'glb'])));
    await expect.poll(() => page.evaluate(() => window.__room!.decorState()), { timeout: 60_000 })
      .toEqual(Object.fromEntries(placements.map(({ id }) => [id, 'glb'])));
    expect(requested.sort()).toEqual(enabledModels);
  } finally {
    page.off('request', onRequest);
  }
}

test('furnished Walk crosses all four doors and returns to Hall', async ({ page }) => {
  test.setTimeout(120_000);
  await page.clock.install();
  await openFurnishedHouse(page);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
  await page.evaluate(() => window.__room!.setMode('walk'));
  const routes = [
    { room: 'duckcy', out: 'w', back: 's' },
    { room: 'skills', out: 'd', back: 'a' },
    { room: 'projects', out: 's', back: 'w' },
    { room: 'experience', out: 'a', back: 'd' },
  ];
  async function moveUntil(key: string, destination: string, reached: (position: NonNullable<Awaited<ReturnType<typeof player>>>) => boolean) {
    await page.keyboard.down(key);
    try {
      for (let elapsed = 0; elapsed < 8_000; elapsed += 80) {
        await page.clock.runFor(80);
        const position = await player(page);
        if (position && reached(position)) return;
      }
      throw new Error(`Walk did not reach ${destination} within 8 seconds using ${key}.`);
    } finally {
      await page.keyboard.up(key);
    }
  }
  async function expectRoom(id: string) {
    const position = await player(page);
    expect(position).not.toBeNull();
    expect(roomOf(position!.x, position!.z)).toBe(id);
    await expect(chip(page, id)).toHaveAttribute('aria-current', 'true');
  }
  for (const { room, out, back } of routes) {
    await page.evaluate(() => window.__room!.teleport('hall'));
    await expectRoom('hall');
    if (out === 'a' || out === 'd') await moveUntil('w', 'the Hall door axis', ({ z }) => Math.abs(z) <= 0.2);
    await moveUntil(out, room, ({ x, z }) => roomOf(x, z) === room);
    await expectRoom(room);
    await moveUntil(back, 'Hall', ({ x, z }) => roomOf(x, z) === 'hall');
    await expectRoom('hall');
  }
});

test('keeps all seventeen picks and list openers with real furnishing', async ({ page, isMobile }) => {
  test.setTimeout(150_000);
  await openFurnishedHouse(page);
  const ids = ROOM_OBJECTS.map(({ id }) => id);
  const wholeHouseHits = await page.evaluate((objectIds) => objectIds.map((id) => {
    const hook = window.__room!;
    const point = hook.screenPoint(id);
    return point && hook.firstHitAt(point.x, point.y);
  }), ids);
  expect(wholeHouseHits).toEqual(ids);
  const pick = async (id: string) => {
    await page.locator('#room-canvas').scrollIntoViewIfNeeded();
    const point = await pointFor(page, id);
    if (isMobile) await page.touchscreen.tap(point.x, point.y);
    else await page.mouse.click(point.x, point.y);
    await expect(page).toHaveURL(/\/room\/\?room-test$/);
    await expect(title(page)).toHaveText(content[id].title);
    await expect(title(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();
    await expect(page.locator('#room-stage')).toBeFocused();
  };
  let room: string | undefined;
  for (const id of ids) {
    const next = objectRoom(id);
    if (room !== next) {
      await chip(page, next).click();
      await expect(chip(page, next)).toHaveAttribute('aria-current', 'true');
      room = next;
    }
    await pick(id);
  }

  await page.evaluate(() => window.__room!.setMode('walk'));
  for (const id of ids) {
    await page.evaluate((object) => window.__room!.teleport(object), id);
    expect(await player(page), id).toEqual(viewPoint(id));
    await pick(id);
  }

  const list = page.locator('#room-list button[data-room-id]');
  expect(await list.evaluateAll((buttons) => buttons.map((button) => button.getAttribute('data-room-id')))).toEqual(ids);
  for (const id of ids) {
    const button = opener(page, id);
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(title(page)).toHaveText(content[id].title);
    await expect(title(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();
    await expect(button).toBeFocused();
  }
});

test('hides cutaway decor and trim and shows ceilings only once Walk lands', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.clock.install();
  await openFurnishedHouse(page);
  const snapshot = () => page.evaluate(() => {
    const hook = window.__room!;
    return { player: hook.player(), position: hook.cameraPose().position, walkDetails: hook.walkDetails() };
  });
  const details = () => page.evaluate(() => window.__room!.cutawayDetails());
  const hiddenDetails = { ceilings: [], panels: [], floorGlows: [] };
  expect((await snapshot()).walkDetails).toEqual(hiddenDetails);
  await chip(page, 'duckcy').click();
  const expectRestored = ({ decor, trimWalls }: Awaited<ReturnType<typeof details>>) => {
    expect(decor.includes('duckcy-window-frame')).toBe(FURNISHING.models['window-frame']);
    expect(trimWalls.includes('duckcy-north')).toBe(FURNISHING.baseboards || FURNISHING.crownMolding);
  };
  expectRestored(await details());
  const canvas = page.locator('#room-canvas');
  await canvas.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await canvas.boundingBox())!;
  // Orbit tới phía Bắc với góc thấp, nhìn vật qua tường Bắc của Duckcy.
  for (let step = 0; step < 2; step++) {
    await page.mouse.move(x + width / 2 - height / 8, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width / 2 + height / 8, y + height * 0.405, { steps: 5 });
    await page.mouse.up();
  }
  expect(await page.evaluate(() => window.__room!.wallsHidden())).toContain('duckcy-north');
  const duringCutaway = await details();
  expect(duringCutaway.decor).not.toContain('duckcy-window-frame');
  expect(duringCutaway.trimWalls).not.toContain('duckcy-north');
  const point = await pointFor(page, 'bookshelf');
  const overview = await pose(page);
  expect(overview.position[1]).toBeLessThan(4);
  const camera = new PerspectiveCamera(52, width / height);
  camera.zoom = Math.min(1.6, camera.aspect / 0.5);
  camera.position.fromArray(overview.position);
  camera.lookAt(new Vector3(...overview.target));
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  const ray = new Raycaster();
  ray.setFromCamera(new Vector2((point.x - x) / width * 2 - 1, 1 - (point.y - y) / height * 2), camera);
  const wall = HOUSE.walls.find(({ id }) => id === 'duckcy-north')!;
  const { minX, maxX, minZ, maxZ } = wall.rect;
  expect(ray.ray.intersectsBox(new Box3(new Vector3(minX, 0, minZ), new Vector3(maxX, wall.height, maxZ)))).toBe(true);
  await testInfo.attach('furnished-overview-cutaway', { body: await canvas.screenshot(), contentType: 'image/png' });

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // A fake RAF can run before the browser sends the media-query change.
  // The site publishes motionState after handling it, and the room observes it too.
  await page.waitForFunction(() => !matchMedia('(prefers-reduced-motion: reduce)').matches
    && document.documentElement.dataset.motionState === 'running', undefined, { timeout: readyTimeout });
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
  await page.getByRole('button', { name: 'Walk', exact: true }).evaluate((button) => (button as HTMLButtonElement).click());
  await expect(page.locator('#room-root')).toHaveClass(/room--walk/);
  const launch = await snapshot();
  expect(launch.player).toBeNull();
  expect(launch.walkDetails).toEqual(hiddenDetails);
  const waitFor = async (reached: (state: Awaited<ReturnType<typeof snapshot>>) => boolean) => {
    for (let elapsed = 0; elapsed <= 4_000; elapsed += 16) {
      const state = await snapshot();
      if (reached(state)) return;
      await page.clock.runFor(16);
    }
    throw new Error('Camera transition did not settle within 4 seconds.');
  };
  const rooms = HOUSE.rooms.map(({ id }) => id);
  const ceilings = FURNISHING.ceiling ? rooms : [];
  let sawFlight = false;
  await waitFor(({ player, walkDetails, position }) => {
    if (player === null) {
      sawFlight ||= position.some((value, axis) => Math.abs(value - launch.position[axis]) > 1e-6);
      expect(walkDetails).toEqual(hiddenDetails);
      return false;
    }
    expect(position).toEqual([player.x, eyeHeight, player.z]);
    expect(walkDetails).toEqual({ ceilings, panels: ceilings, floorGlows: FURNISHING.lightDecals ? rooms : [] });
    return true;
  });
  expect(sawFlight).toBe(true);
  // Để screenshot dùng RAF thật rồi dừng đồng hồ trước khi rời Walk.
  await page.clock.resume();
  await testInfo.attach('furnished-walk-ceilings', { body: await canvas.screenshot(), contentType: 'image/png' });
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
  await page.getByRole('button', { name: 'Overview', exact: true }).evaluate((button) => (button as HTMLButtonElement).click());
  const departure = await snapshot();
  expect(departure.player).toBeNull();
  expect(departure.walkDetails).toEqual(hiddenDetails);
  const returnedPosition = overviewPose('duckcy').position;
  let sawAscent = false;
  await waitFor(({ player, walkDetails, position }) => {
    if (player !== null) return false;
    expect(walkDetails).toEqual(hiddenDetails);
    if (position.every((value, axis) => Math.abs(value - returnedPosition[axis]) < 1e-6)) return true;
    sawAscent ||= position.some((value, axis) => Math.abs(value - departure.position[axis]) > 1e-6);
    return false;
  });
  expect(sawAscent).toBe(true);
  expectRestored(await details());
});

test('has no serious or critical Axe findings in furnished Overview, Walk and list', async ({ page }) => {
  test.setTimeout(120_000);
  await openFurnishedHouse(page);
  const scan = async (state: string) => {
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical'), state).toEqual([]);
  };
  await scan('Overview');
  await page.evaluate(() => window.__room!.setMode('walk'));
  await scan('Walk');
  for (let index = 0; index < HOUSE.rooms.length + 2; index++) await page.keyboard.press('Tab');
  await expect(opener(page, 'duck')).toBeFocused();
  await expect(page.locator('#room-list')).toHaveCSS('position', 'fixed');
  await scan('Walk list');
});

test('starts in Overview and the whole house is visible', async ({ page, isMobile }) => {
  if (isMobile) await page.addInitScript(() => localStorage.setItem('room-mode', 'walk'));
  await openHouse(page);
  expect(await page.evaluate(() => window.__room!.mode())).toBe('overview');
  expect(await player(page)).toBeNull();
  const initial = await pose(page);
  expectSafeOverview(initial);
  expectPose(initial, overviewPose(null));
  const stage = (await page.locator('#room-stage').boundingBox())!;
  for (const id of stopIds) {
    const point = await pointFor(page, id);
    expect(point.x, id).toBeGreaterThanOrEqual(stage.x);
    expect(point.x, id).toBeLessThanOrEqual(stage.x + stage.width);
    expect(point.y, id).toBeGreaterThanOrEqual(stage.y);
    expect(point.y, id).toBeLessThanOrEqual(stage.y + stage.height);
  }
  const hidden = await page.evaluate(() => window.__room!.wallsHidden());
  expect(hidden.every((id) => HOUSE.walls.some((wall) => wall.id === id))).toBe(true);
});

test('room chips fly to each room and the camera never goes below the wall height', async ({ page }) => {
  await pauseClock(page);
  await openHouse(page, false);
  for (const { id } of HOUSE.rooms) {
    const start = await pose(page);
    const end = overviewPose(id);
    await chip(page, id).evaluate((button) => (button as HTMLButtonElement).click());
    await expect(chip(page, id)).toHaveAttribute('aria-current', 'true');
    await page.clock.runFor(34);
    await page.clock.fastForward(160);
    const middle = await pose(page);
    expect(middle.position).not.toEqual(start.position);
    expect(middle.position).not.toEqual(end.position);
    expectSafeOverview(middle);
    // Lấy mẫu cả phần còn lại của chuyến bay khoảng 600 ms.
    for (let elapsed = 0; elapsed < 480; elapsed += 80) {
      await page.clock.fastForward(80);
      expectSafeOverview(await pose(page));
    }
    expectPose(await pose(page), end);
  }
});

test('switching to Walk and back keeps the page scrollable and focus sane', async ({ page }) => {
  await openHouse(page, false);
  const walk = page.getByRole('button', { name: 'Walk', exact: true });
  const overview = page.getByRole('button', { name: 'Overview', exact: true });
  await page.evaluate(() => window.scrollTo({ top: 48, behavior: 'instant' }));
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(0);
  await walk.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#room-stage')).toBeFocused();
  // Chờ camera hạ và bộ điều khiển nhận input.
  await expect.poll(() => player(page), { timeout: readyTimeout }).toEqual(HOUSE.spawn);
  expect(await page.evaluate(() => window.__room!.wallsHidden())).toEqual([]);
  await expect(page.locator('body')).toHaveCSS('overflow-y', 'hidden');
  await page.keyboard.press('Tab');
  await expect(overview).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(walk).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(before);
  await expect(page.locator('body')).not.toHaveCSS('overflow-y', 'hidden');
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  expect(await player(page)).toBeNull();
});

test('keyboard walk through each door reaches an object in every room', async ({ page, isMobile }) => {
  await pauseClock(page);
  await openHouse(page);
  await page.evaluate(() => window.__room!.setMode('walk'));
  const routes = [
    { id: 'theme-lamp', travel: null, ms: 0 },
    { id: 'duck', travel: 'w', ms: 2_250 },
    { id: 'skill-languages', travel: 'd', ms: 2_450 },
    { id: 'project-classes369', travel: 's', ms: 1_920 },
    { id: 'exp-utc', travel: 'a', ms: 2_450 },
  ];
  for (const { id, travel, ms } of routes) {
    await page.evaluate(() => window.__room!.teleport('hall'));
    expect(await player(page)).toEqual(HOUSE.spawn);
    if (travel === 'a' || travel === 'd') await holdKey(page, 'w', 535);
    if (travel) await holdKey(page, travel, ms);
    const reached = (await player(page))!;
    const { position: [x, , z] } = getObject(id)!;
    expect(roomOf(reached.x, reached.z), id).toBe(objectRoom(id));
    await expect(chip(page, objectRoom(id))).toHaveAttribute('aria-current', 'true');
    expect(Math.hypot(reached.x - x, reached.z - z), id).toBeLessThanOrEqual(3.5);

    const turn = Math.atan2(reached.x - x, reached.z - z) - reached.yaw;
    const shortTurn = Math.atan2(Math.sin(turn), Math.cos(turn));
    await holdKey(page, shortTurn > 0 ? 'q' : 'e', Math.abs(shortTurn) * 1_000 / 1.8);
    const point = await pointFor(page, id);
    if (isMobile) await page.touchscreen.tap(point.x, point.y);
    else await page.mouse.click(point.x, point.y);
    await expect(title(page)).toHaveText(content[id].title);
    await expect(title(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();
    expect(await page.evaluate(() => window.__room!.mode())).toBe('walk');
  }
});

test('after closing a panel by mouse in Walk the object list does not cover the stage', async ({ page, isMobile }) => {
  await pauseClock(page);
  await openHouse(page);
  const id = 'bookshelf';
  await page.evaluate(async (object) => {
    await window.__room!.setMode('walk');
    await window.__room!.teleport(object);
  }, id);
  const tapObject = async (object: string) => {
    const { x, y } = await pointFor(page, object);
    if (isMobile) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
    await expect(title(page)).toHaveText(content[object].title);
    await expect(title(page)).toBeFocused();
  };
  await tapObject(id);
  const close = panel(page).getByRole('button', { name: 'Close', exact: true });
  const expectClearStage = async () => {
    await expect(panel(page)).toBeHidden();
    await expect(page.locator('#room-stage')).toBeFocused();
    await holdKey(page, 'w', 120);
    await expect(page.locator('#room-list')).toHaveCSS('clip-path', 'inset(50%)');
    await expect(page.locator('#room-hover-label')).toBeHidden();
  };
  if (isMobile) await close.tap();
  else await close.click();
  await expectClearStage();

  const hits = await page.evaluate(() => {
    const canvas = document.querySelector('#room-canvas')!;
    const bounds = canvas.getBoundingClientRect();
    // Cột này nằm giữa cần gạt trái và vùng vuốt phải trên điện thoại.
    return [0.5, 0.82].map((row) => {
      const x = bounds.left + bounds.width * 0.42;
      const y = bounds.top + bounds.height * row;
      const hit = document.elementFromPoint(x, y);
      return { list: Boolean(hit?.closest('#room-list')), stage: hit === canvas || Boolean(hit?.closest('#room-chips button')) };
    });
  });
  expect(hits).toEqual([{ list: false, stage: true }, { list: false, stage: true }]);

  const next = 'skill-languages';
  await page.evaluate((object) => window.__room!.teleport(object), next);
  await tapObject(next);
  await page.keyboard.press('Escape');
  await expectClearStage();
});

test('aims with Q and E and selects with Enter after entering Walk through its button', async ({ page }) => {
  await pauseClock(page);
  await openHouse(page);
  await page.getByRole('button', { name: 'Walk', exact: true }).click();
  const stage = page.locator('#room-stage');
  await expect(stage).toBeFocused();
  const id = 'bookshelf';
  await page.evaluate((object) => window.__room!.teleport(object), id);
  const startingYaw = (await player(page))!.yaw;
  const aimed = () => stage.evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    return window.__room!.firstHitAt(left + width / 2, top + height / 2);
  });
  await holdKey(page, 'q', 340);
  expect((await player(page))!.yaw).toBeGreaterThan(startingYaw);
  expect(await aimed()).not.toBe(id);
  await holdKey(page, 'e', 340);
  expect(await aimed()).toBe(id);
  await page.keyboard.press('Enter');
  await expect(title(page)).toHaveText(content[id].title);
  await expect(title(page)).toBeFocused();
  expect(await page.evaluate(() => window.__room!.mode())).toBe('walk');
});

test('closing a panel opened from the list by keyboard keeps focus on its opener and shows the list', async ({ page }) => {
  await openHouse(page);
  await page.evaluate(() => window.__room!.setMode('walk'));
  await expect(page.locator('#room-stage')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Overview', exact: true })).toBeFocused();
  for (const { id } of HOUSE.rooms) {
    await page.keyboard.press('Tab');
    await expect(chip(page, id)).toBeFocused();
  }
  await page.keyboard.press('Tab');
  const duck = opener(page, 'duck');
  const list = page.locator('#room-list');
  await expect(duck).toBeFocused();
  await expect(list).toHaveCSS('position', 'fixed');
  await page.keyboard.press('Enter');
  await expect(title(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeHidden();
  await expect(duck).toBeFocused();
  expect(await duck.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
  await expect(list).toHaveCSS('position', 'fixed');
  const bounds = (await list.boundingBox())!;
  expect(bounds.height).toBeGreaterThan(1);
});

test('reserves space next to Overview room chips for the chat button on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openHouse(page);
  const fab = (await page.locator('#chatbot-fab').boundingBox())!;
  for (const { id } of HOUSE.rooms) {
    const box = (await chip(page, id).boundingBox())!;
    expect(box.x + box.width, id).toBeLessThanOrEqual(fab.x);
  }
});

test('choosing an object in Walk leaves it visible above the chip bar', async ({ page }) => {
  await openHouse(page);
  await page.evaluate(() => window.__room!.setMode('walk'));
  for (const { id } of ROOM_OBJECTS) {
    await chooseFromList(page, id);
    await expect(title(page)).toHaveText(content[id].title);
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();
    expect(await player(page)).toEqual(viewPoint(id));
    const point = await pointFor(page, id);
    const canvas = (await page.locator('#room-canvas').boundingBox())!;
    const chips = (await page.locator('#room-chips').boundingBox())!;
    expect(point.x, id).toBeGreaterThanOrEqual(canvas.x);
    expect(point.x, id).toBeLessThan(canvas.x + canvas.width);
    expect(point.y, id).toBeGreaterThanOrEqual(canvas.y);
    expect(point.y, id).toBeLessThan(Math.min(canvas.y + canvas.height, chips.y));
  }
});

test('joystick on mobile moves the player', async ({ page, isMobile }) => {
  await pauseClock(page);
  await openHouse(page);
  await page.evaluate(() => window.__room!.setMode('walk'));
  const joystick = page.locator('#room-walk-joystick');
  if (!isMobile) {
    await expect(joystick).toBeHidden();
    return;
  }
  await expect(joystick).toBeVisible();
  const bounds = (await joystick.boundingBox())!;
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  const start = (await player(page))!;
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - bounds.height * 0.35, id: 1 }] });
    await page.clock.runFor(40);
    await page.clock.fastForward(500);
    const moved = (await player(page))!;
    expect(moved.z).toBeLessThan(start.z - 0.2);
    expect(moved.x).toBeCloseTo(start.x, 1);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.fastForward(400);
    expect(await player(page)).toEqual(moved);
  } finally {
    await cdp.detach();
  }
});

test('choosing one object per room plays its effect then opens a panel with facts', async ({ page }) => {
  await pauseClock(page);
  await openHouse(page, false);
  for (const id of stopIds) {
    await chooseFromList(page, id);
    await expect(opener(page, id)).toHaveAttribute('aria-expanded', 'true');
    await expect.poll(() => effect(page), { timeout: readyTimeout }).toEqual({ active: id, presented: false });
    await expect(panel(page)).toBeHidden();
    await page.clock.runFor(40);
    await page.clock.fastForward(360);
    await expect(panel(page)).toBeHidden();
    await page.clock.fastForward(480);
    await expect(title(page)).toHaveText(content[id].title);
    await expect(title(page)).toBeFocused();
    expect(await effect(page)).toEqual({ active: id, presented: true });
    const body = panel(page).locator('#room-panel-body');
    const facts = content[id].facts?.map(({ label }) => label) ?? [];
    const sections = content[id].sections?.map(({ heading }) => heading) ?? [];
    if (facts.length) await expect(body.locator('dt')).toHaveText(facts);
    else await expect(body.locator('dt')).toHaveCount(0);
    if (sections.length) await expect(body.locator('section h3')).toHaveText(sections);
    else await expect(body.locator('section')).toHaveCount(0);
    await expect(body.locator('p')).toHaveCount(content[id].paragraphs.length + Number(Boolean(content[id].subtitle)));
    if (id === 'theme-lamp') await expect(panel(page).locator('button[data-room-theme]')).toHaveCount(5);
    await expect(chip(page, objectRoom(id))).toHaveAttribute('aria-current', 'true');
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();
  }
});

test('Esc order game, panel, mode', async ({ page }) => {
  await openHouse(page);
  await page.evaluate(() => window.__room!.setMode('walk'));
  await chooseFromList(page, 'arcade');
  const play = panel(page).getByRole('button', { name: 'Play Game' });
  await expect(play).toBeVisible();
  await expect(page.locator('body')).not.toHaveClass(/cr-game-open/);
  await play.click();
  await expect(page.locator('body')).toHaveClass(/cr-game-open/);
  const closeGame = page.locator('#cloud-rescue-root .cr-close');
  await expect(closeGame).toBeVisible({ timeout: readyTimeout });
  await closeGame.focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toHaveClass(/cr-game-open/);
  await expect(play).toBeFocused();
  await expect(panel(page)).toBeVisible();
  expect(await player(page)).not.toBeNull();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeHidden();
  await expect(opener(page, 'arcade')).toBeFocused();
  expect(await page.evaluate(() => window.__room!.mode())).toBe('walk');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Walk', exact: true })).toBeFocused();
  expect(await page.evaluate(() => window.__room!.mode())).toBe('overview');
  expect(await player(page)).toBeNull();
});

test('reduced motion: no flights, objects end presented', async ({ page }) => {
  await pauseClock(page);
  await openHouse(page);
  const id = 'project-sblt-cup';
  const initial = await pose(page);
  await chooseFromList(page, id);
  await expect(panel(page)).toBeVisible();
  const picked = await pose(page);
  expect(picked.position).not.toEqual(initial.position);
  await expect.poll(() => effect(page), { timeout: readyTimeout }).toEqual({ active: id, presented: true });
  await page.clock.fastForward(850);
  expectPose(await pose(page), picked);

  await page.keyboard.press('Escape');
  await page.locator('#room-view-controls [data-room-mode="walk"]').evaluate((button) => (button as HTMLButtonElement).click());
  // Việc vào Walk và đáp điểm xem hoàn tất khi đồng hồ khung vẫn đang dừng.
  await expect.poll(() => player(page), { timeout: readyTimeout }).not.toBeNull();
  await chooseFromList(page, id);
  expect(await player(page)).toEqual(viewPoint(id));
  await expect(panel(page)).toBeVisible();
  await expect.poll(() => effect(page), { timeout: readyTimeout }).toEqual({ active: id, presented: true });
});

test('the list still opens every panel without WebGL', async ({ page }) => {
  await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
  await page.goto('/room/?room-test');
  await expect(page.locator('#room-stage')).toBeHidden();
  expect(await page.evaluate(() => Object.hasOwn(window, '__room'))).toBe(false);
  for (const { id, label } of ROOM_OBJECTS) {
    await opener(page, id).press('Enter');
    await expect(title(page)).toHaveText(content[id].title);
    await expect(title(page)).toBeFocused();
    await expect(panel(page).getByRole('link', { name: `Xem bản 2D · ${label}`, exact: true })).toHaveAttribute('href', content[id].twoDHref);
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();
    await expect(opener(page, id)).toBeFocused();
  }
});

test('a blocked walk chunk keeps Overview working with a message', async ({ page }) => {
  let blocked = 0;
  await page.route(/\/_astro\/walk\.[^/]+\.js(?:\?.*)?$/, (route) => {
    blocked++;
    return route.abort();
  });
  await openHouse(page);
  const walk = page.getByRole('button', { name: 'Walk', exact: true });
  await walk.click();
  await expect(page.locator('#room-walk-status')).toHaveText('Walk mode could not load.', { timeout: readyTimeout });
  expect(blocked).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__room!.mode())).toBe('overview');
  await expect(walk).toBeEnabled();
  await chip(page, 'skills').click();
  expectPose(await pose(page), overviewPose('skills'));
  await chooseFromList(page, 'skill-languages');
  await expect(title(page)).toHaveText(content['skill-languages'].title);
});

test('choosing an object on a phone leaves it visible above the sheet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openHouse(page);
  for (const mode of ['overview', 'walk'] as const) {
    await page.evaluate((next) => window.__room!.setMode(next), mode);
    const id = 'project-sblt-cup';
    await chooseFromList(page, id);
    await expect(title(page)).toBeFocused();
    await expect.poll(() => effect(page), { timeout: readyTimeout }).toEqual({ active: id, presented: true });
    const point = await pointFor(page, id);
    const box = (await page.locator('#room-canvas').boundingBox())!;
    const sheet = (await panel(page).boundingBox())!;
    expect(point.y).toBeGreaterThanOrEqual(Math.max(0, box.y));
    expect(point.y).toBeLessThan(box.y + box.height / 2);
    expect(point.y).toBeLessThan(sheet.y);
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();
  }
});

test('the panel always opens within 2.5 s even if the frame loop is stalled', async ({ page }) => {
  await openHouse(page, false);
  await page.evaluate(async () => {
    const nativeFrame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = () => 0;
    // Cho khung đã xếp hàng trước khi chặn được xử lý.
    await new Promise<void>((resolve) => nativeFrame(() => nativeFrame(() => resolve())));
  });
  const result = await opener(page, 'project-sblt-cup').evaluate((button) => new Promise<{
    opened: boolean; elapsed: number; before: number; after: number;
  }>((resolve) => {
    const panel = document.getElementById('room-panel')!;
    const before = window.__room!.frames();
    const start = performance.now();
    const finish = (opened: boolean) => {
      observer.disconnect();
      clearTimeout(timeout);
      resolve({ opened, elapsed: performance.now() - start, before, after: window.__room!.frames() });
    };
    const observer = new MutationObserver(() => { if (!panel.hidden) finish(true); });
    observer.observe(panel, { attributes: true, attributeFilter: ['hidden'] });
    const timeout = setTimeout(() => finish(false), 2_500);
    (button as HTMLButtonElement).click();
  }));
  expect(result.opened).toBe(true);
  expect(result.elapsed).toBeGreaterThanOrEqual(1_999);
  expect(result.elapsed).toBeLessThanOrEqual(2_500);
  expect(result.after).toBe(result.before);
  expect(await effect(page)).toEqual({ active: null, presented: true });
  await expect(title(page)).toHaveText(content['project-sblt-cup'].title);
});

test('no horizontal scroll at 320 px in Overview and Walk', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openHouse(page);
  for (const mode of ['overview', 'walk'] as const) {
    await page.evaluate((next) => window.__room!.setMode(next), mode);
    await chooseFromList(page, 'exp-utc');
    await expect(title(page)).toHaveText(content['exp-utc'].title);
    const overflow = await page.evaluate(() => [document.documentElement, document.getElementById('room-panel')!]
      .map((element) => element.scrollWidth - element.clientWidth));
    expect(overflow.every((width) => width <= 1)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();
  }
});
