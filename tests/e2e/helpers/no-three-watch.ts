import { expect, type Page, type Request } from '@playwright/test';

const roomEntry = /\/_astro\/room\.astro/i;
const threeChunks = /\/_astro\/(?:app\.|GLTFLoader|meshopt)|\/three(?:[./@-]|$)|\.glb$/i;
const responseTimeout = 5_000;

async function inspectChain(page: Page, first: Request, reached: Set<Request>) {
  const firstPath = new URL(first.url()).pathname;
  const deadline = performance.now() + responseTimeout;
  const timeoutError = new Error(`No response within ${responseTimeout} ms for request ${firstPath}`);
  const failed = new Error(`No response for request ${firstPath}`);
  const remaining = () => {
    const ms = Math.ceil(deadline - performance.now());
    if (ms <= 0) throw timeoutError;
    return ms;
  };
  const inspect = async () => {
    let request = first;
    while (true) {
      remaining();
      reached.add(request);
      const response = await request.response();
      if (!response || request.failure()) throw failed;
      if (await response.finished() || request.failure()) throw failed;

      const next = request.redirectedTo();
      const status = response.status();
      if (next || (status >= 300 && status < 400)) {
        // Response 3xx có thể tới trước sự kiện request đích.
        request = next ?? await page.waitForEvent('request', {
          predicate: (target) => target.redirectedFrom() === request,
          timeout: remaining(),
        });
        continue;
      }

      remaining();
      const path = new URL(response.url()).pathname;
      const script = request.resourceType() === 'script' || /\.(?:m?js)$/i.test(path)
        || /(?:java|ecma)script/i.test(response.headers()['content-type'] ?? '');
      return script && (await response.text()).includes('WebGLRenderer') ? path : null;
    }
  };

  const timeout = Promise.withResolvers<never>();
  const timer = setTimeout(() => timeout.reject(timeoutError), responseTimeout);
  try {
    return await Promise.race([inspect(), timeout.promise]);
  } catch (error) {
    if (error === timeoutError || error === failed) throw error;
    throw new Error(`Could not inspect request ${firstPath}`, { cause: error });
  } finally {
    clearTimeout(timer);
  }
}

export function watchRoomDownloads(page: Page, expectRoomEntry = false) {
  const requests = new Set<Request>();
  const record = (request: Request) => { requests.add(request); };
  page.on('request', record);

  return async () => {
    try {
      // Chốt request gốc tại mốc đo, rồi mở rộng theo các redirect của chúng.
      await page.waitForTimeout(500);
      const recorded = new Set(requests);
      const roots = Array.from(recorded).filter((request) => {
        const from = request.redirectedFrom();
        return !from || !recorded.has(from);
      });
      const reached = new Set<Request>();
      const results = await Promise.allSettled(roots.map((root) => inspectChain(page, root, reached)));
      const renderers: string[] = [];
      for (const result of results) {
        if (result.status === 'rejected') throw result.reason;
        if (result.value !== null) renderers.push(result.value);
      }

      const paths = Array.from(reached, (request) => new URL(request.url()).pathname);
      expect(paths.some((path) => roomEntry.test(path))).toBe(expectRoomEntry);
      expect(paths.filter((path) => threeChunks.test(path))).toEqual([]);
      expect(renderers).toEqual([]);
    } finally {
      page.off('request', record);
    }
  };
}
