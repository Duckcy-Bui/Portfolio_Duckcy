import { expect, test, type Request, type Response } from '@playwright/test';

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

test('the room tour keeps its keyboard focus outline inside the viewport on hover', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const width of [390, 980, 981]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    const tour = page.getByRole('link', { name: tourName, exact: true });
    const focusVisibleTour = tour.and(page.locator(':focus-visible'));
    await tour.hover();
    await expect(tour).toHaveCSS('transform', 'none');
    await page.mouse.move(0, 0);

    await page.locator('.cta-group').getByRole('button', { name: 'Play Game', exact: true }).focus();
    await page.keyboard.press('Tab');
    await expect(focusVisibleTour).toBeFocused();
    await expect(tour).toHaveCSS('transform', 'none');

    await tour.hover();
    await expect(focusVisibleTour).toBeFocused();
    await expect(tour).toHaveCSS('transform', 'none');
    const box = await tour.boundingBox();
    expect(box).not.toBeNull();
    const outline = await tour.evaluate((element) => {
      const { outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(element);
      return { style: outlineStyle, width: parseFloat(outlineWidth), offset: parseFloat(outlineOffset) };
    });
    expect(outline.style).not.toBe('none');
    expect(outline.width).toBeGreaterThan(0);
    const outset = outline.width + outline.offset;
    expect(box!.x - outset).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width + outset).toBeLessThanOrEqual(width);
  }
});

test('room tour is a native link and Three.js stays off the home page', async ({ page }) => {
  const requests: Request[] = [];
  const rendererByRequest = new Map<Request, boolean>();
  page.on('request', (request) => requests.push(request));

  const roomScripts = /\/_astro\/(?:app\.|room\.astro|GLTFLoader|meshopt)|\/three(?:[./@-]|$)/i;
  const expectHomePaths = (recorded: Iterable<Request>) => {
    const paths = Array.from(recorded, (request) => new URL(request.url()).pathname);
    expect(paths.filter((path) => roomScripts.test(path))).toEqual([]);
  };
  const settle = async () => {
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(500);
  };
  const waitForResponse = async (request: Request) => {
    const path = new URL(request.url()).pathname;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`No response within 5000 ms for home request ${path}`)), 5_000);
    });
    try {
      const response: Response | null = await Promise.race([request.response(), timeout]);
      if (!response) throw new Error(`No response for home request ${path}`);
      return response;
    } finally {
      clearTimeout(timer);
    }
  };
  const inspectScripts = async (recorded: Iterable<Request>) => {
    const results = await Promise.all(Array.from(recorded, async (request) => {
      const response = await waitForResponse(request);
      const url = response.url();
      const script = request.resourceType() === 'script' || /\.(?:js|mjs)$/i.test(new URL(url).pathname)
        || /(?:java|ecma)script/i.test(response.headers()['content-type'] ?? '');
      if (!script) return null;
      if (!rendererByRequest.has(request)) {
        rendererByRequest.set(request, (await response.text()).includes('WebGLRenderer'));
      }
      return rendererByRequest.get(request) ? url : null;
    }));
    expect(results.filter((url) => url !== null)).toEqual([]);
  };

  await page.goto('/');
  await expect(page).toHaveURL(new URL('/', page.url()).href);
  await settle();
  expectHomePaths(requests);

  const tour = page.getByRole('link', { name: tourName, exact: true });
  await expect(tour).toHaveAttribute('href', '/room/');
  await tour.focus();
  await expect(tour).toBeFocused();
  await tour.hover();
  // Cuộn mượt có thể còn chạy sau hover khi máy bận: chờ hộp nút đứng yên rồi đặt lại con trỏ,
  // để nhấn và nhả chuột cùng nằm trên nút.
  let lastBox = '';
  let steady = 0;
  for (let attempt = 0; attempt < 100 && steady < 5; attempt += 1) {
    const box = JSON.stringify(await tour.boundingBox());
    steady = box === lastBox ? steady + 1 : 0;
    lastBox = box;
    await page.waitForTimeout(50);
  }
  expect(steady).toBeGreaterThanOrEqual(5);
  await tour.hover();
  await page.mouse.down();
  await settle();
  expectHomePaths(requests);
  // Đọc body đã tải xong trước khi Chromium thay tài liệu và giải phóng body cũ.
  await inspectScripts(requests);

  const roomURL = new URL('/room/', page.url()).href;
  let homeRequests: Set<Request> | undefined;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame() && frame.url() === roomURL && !homeRequests) {
      homeRequests = new Set(requests.filter((request) => !(
        request.url() === roomURL && request.isNavigationRequest() && request.frame() === frame
      )));
    }
  });
  await page.mouse.up();
  await page.waitForURL(roomURL, { waitUntil: 'commit' });
  expect(homeRequests).toBeDefined();
  expectHomePaths(homeRequests!);
  await inspectScripts(homeRequests!);
  await expect(page.getByRole('heading', { level: 1, name: "Hai Duc's room" })).toBeVisible();
});
