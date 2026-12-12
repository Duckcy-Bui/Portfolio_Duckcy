import { expect, type Page, type Request } from '@playwright/test';

const roomEntry = /\/_astro\/room\.astro/i;
const threeChunks = /\/_astro\/(?:app\.|GLTFLoader|meshopt)|\/three(?:[./@-]|$)|\.glb$/i;

async function waitForResponse(request: Request) {
  const path = new URL(request.url()).pathname;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`No response within 5000 ms for request ${path}`)), 5_000);
  });
  try {
    const response = await Promise.race([request.response(), timeout]);
    if (!response) throw new Error(`No response for request ${path}`);
    return response;
  } finally {
    clearTimeout(timer);
  }
}

export function watchRoomDownloads(page: Page, expectRoomEntry = false) {
  const requests = new Set<Request>();
  const record = (request: Request) => { requests.add(request); };
  page.on('request', record);

  return async () => {
    // Cho tải muộn bắt đầu trong cửa sổ đo, kể cả khi một request vẫn đang chờ response.
    await page.waitForTimeout(500);
    const recorded = new Set(requests);
    page.off('request', record);

    const paths = Array.from(recorded, (request) => new URL(request.url()).pathname);
    expect(paths.some((path) => roomEntry.test(path))).toBe(expectRoomEntry);
    expect(paths.filter((path) => threeChunks.test(path))).toEqual([]);

    const renderers = await Promise.all(Array.from(recorded, async (request) => {
      const response = await waitForResponse(request);
      const path = new URL(response.url()).pathname;
      const script = request.resourceType() === 'script' || /\.(?:m?js)$/i.test(path)
        || /(?:java|ecma)script/i.test(response.headers()['content-type'] ?? '');
      return script && (await response.text()).includes('WebGLRenderer') ? path : null;
    }));
    expect(renderers.filter((path) => path !== null)).toEqual([]);
  };
}
