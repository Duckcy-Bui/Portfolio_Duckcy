import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { findPrivate, glbBudget, gzipBytes, jsReach, roomOnlyFiles } from '../../scripts/room-checks.mjs';
import { REQUIRED_ROUTES, SITE_ORIGIN, verifySite } from '../../scripts/verify-site.mjs';
import { profile } from '../../src/data/portfolio';

const directories: string[] = [];
const roomRoute = '/room/';
const privateFields = ['phone', 'telephone', 'dateOfBirth', 'location'] as const;
const privateValues = privateFields.map((field) => profile[field]);

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

function html(route: string, body = '', canonical = `${SITE_ORIGIN}${route}`) {
  return `<!doctype html><html lang="en"><head><title>Fixture</title>
    <meta name="description" content="Fixture"><meta name="viewport" content="width=device-width">
    <meta property="og:title" content="Fixture"><meta property="og:description" content="Fixture">
    <meta property="og:url" content="${canonical}"><link rel="canonical" href="${canonical}"></head>
    <body><nav data-nav><a href="${route}" aria-current="page">Fixture</a></nav><main><h1>Fixture</h1>${body}</main></body></html>`;
}

async function fixture(entries: Record<string, string | Buffer | null> = {}) {
  const workspace = await mkdtemp(join(tmpdir(), 'portfolio-room-checks-'));
  directories.push(workspace);
  const directory = join(workspace, 'dist');
  const output = join(workspace, 'site-verification.json');
  const pages = Object.fromEntries(REQUIRED_ROUTES.map((route: string) => [`${route.slice(1)}index.html`, html(route)]));
  const files = {
    ...pages,
    'index.html': html('/', '<script type="module" src="/_astro/home.js"></script>'),
    'room/index.html': html(roomRoute, '<script type="module" src="/_astro/room.js"></script>'),
    '404.html': html('/404.html'),
    CNAME: 'duckcy.me',
    'robots.txt': `Sitemap: ${SITE_ORIGIN}/sitemap-index.xml`,
    'sitemap-index.xml': `<sitemapindex><sitemap><loc>${SITE_ORIGIN}/sitemap-0.xml</loc></sitemap></sitemapindex>`,
    'sitemap-0.xml': `<urlset>${[...REQUIRED_ROUTES, roomRoute].map((route) => `<url><loc>${SITE_ORIGIN}${route}</loc></url>`).join('')}</urlset>`,
    '_astro/home.js': 'import "./shared.js";',
    '_astro/room.js': 'import "./shared.js"; import("./app.js");',
    '_astro/shared.js': 'export const shared = true;',
    '_astro/app.js': 'class WebGLRenderer {}',
    ...entries,
  };
  for (const [path, body] of Object.entries(files)) {
    if (body === null) continue;
    const filename = join(directory, path);
    await mkdir(dirname(filename), { recursive: true });
    await writeFile(filename, body);
  }
  return { directory, output };
}

describe('room check helpers', () => {
  it('walks scripts, modulepreloads, static and dynamic imports, and relative paths without following non-code strings', async () => {
    const { directory } = await fixture({
      'room/index.html': html(roomRoute, '<link rel="modulepreload" href="/_astro/preload.js?v=2"><script src="./entry.js"></script>'),
      'room/entry.js': 'import "../_astro/shared.js"; export { preload } from"/_astro/preload.js";',
      '_astro/preload.js': 'export const preload = () => import(`./app.js#fragment`);',
      '_astro/app.js': `import { value } from './decoder.mjs';
        const example = "import('./missing-script.js')";
        // import './missing-comment.js';
        import('https://example.invalid/external.js');`,
      '_astro/decoder.mjs': 'import "./app.js"; export const value = 1;',
    });
    const read = (path: string) => readFileSync(path, 'utf8');
    const home = jsReach(directory, '/', read);
    const room = jsReach(directory, roomRoute, read);
    expect(home).toEqual(new Set(['_astro/home.js', '_astro/shared.js']));
    expect(room).toEqual(new Set(['room/entry.js', '_astro/preload.js', '_astro/shared.js', '_astro/app.js', '_astro/decoder.mjs']));
    const about = new Set(['_astro/decoder.mjs']);
    expect(roomOnlyFiles(new Map([['/', home], ['/about/', about], [roomRoute, room]])))
      .toEqual(new Set(['room/entry.js', '_astro/preload.js', '_astro/app.js']));
    expect(roomOnlyFiles(new Map([['/', home]]))).toEqual(new Set());
  });

  it('returns only string indexes for fake private values in the room-only files', async () => {
    const values = ['fixture absent value', 'fixture restricted value', ''];
    const { directory } = await fixture({
      '_astro/app.js': `const embedded = ${JSON.stringify(values[1])};`,
      '_astro/shared.js': `const shared = ${JSON.stringify(values[0])};`,
    });
    const read = (path: string) => readFileSync(path, 'utf8');
    const routes = new Map([['/', jsReach(directory, '/', read)], [roomRoute, jsReach(directory, roomRoute, read)]]);
    const texts = [...roomOnlyFiles(routes)].map((file) => read(join(directory, file)));
    expect(findPrivate([...texts, ...texts], values)).toEqual(['1']);
  });

  it('accepts an empty or exact GLB budget and adds the bytes of all GLB files', () => {
    const budget = { total: 8_000_000 };
    expect(glbBudget([], budget)).toEqual([]);
    expect(glbBudget([{ path: 'models/a.glb', bytes: 8_000_000 }, { path: 'entry.js', bytes: 900_000 }], budget)).toEqual([]);
    expect(glbBudget([{ path: 'models/a.glb', bytes: 5_000_000 }, { path: '_astro/b.glb', bytes: 4_000_000 }], budget)).toHaveLength(1);
  });

  it('measures the length of the gzipped bytes', () => {
    const bytes = Buffer.from('fixture script '.repeat(200));
    expect(gzipBytes(bytes)).toBe(gzipSync(bytes).byteLength);
  });
});

describe('room verification gate', () => {
  it('accepts a lazy renderer, shared site scripts and zero GLB files', async () => {
    const options = await fixture({ '_astro/shared.js': `const shared = ${JSON.stringify(profile.location)};` });
    const report = await verifySite(options);
    expect(report.passed).toBe(true);
    expect(report.requiredRoutes.includes(roomRoute)).toBe(false);
  });

  it('rejects a Three.js marker in shared JavaScript reachable from home', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const report = await verifySite(await fixture({ '_astro/shared.js': 'export const marker = "WebGLRenderer";' }));
    expect(report.passed).toBe(false);
    expect(report.failures.some(({ page, message }) => page === '/' && /Three\.js/.test(message))).toBe(true);
  });

  it('reports private field names from room HTML and room-only JS without exposing their values', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const logs = vi.spyOn(console, 'log').mockImplementation(() => {});
    const options = await fixture({
      'room/index.html': html(roomRoute, `<script src="/_astro/room.js"></script><p>${profile.dateOfBirth}</p>`
        + `<a href="/missing/${encodeURIComponent(profile.location)}">Missing asset</a>`),
      '_astro/app.js': `const privateValue = ${JSON.stringify(profile.phone)};`,
      [`_astro/${profile.telephone}.js`]: 'export {};',
    });
    const report = await verifySite(options);
    const output = [JSON.stringify(report), await readFile(options.output, 'utf8'), JSON.stringify(errors.mock.calls), JSON.stringify(logs.mock.calls)];
    for (const field of ['phone', 'dateOfBirth']) {
      expect(report.failures.some(({ page, message }) => page === roomRoute && message.includes(field))).toBe(true);
    }
    expect(report.passed).toBe(false);
    expect(output.some((text) => privateValues.some((value) => text.includes(value) || text.includes(encodeURIComponent(value))))).toBe(false);
  });

  it('requires a generated room page independently of the navigation routes', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const report = await verifySite(await fixture({ 'room/index.html': null }));
    expect(report.passed).toBe(false);
    expect(report.requiredRoutes.includes(roomRoute)).toBe(false);
    expect(report.failures.some(({ page, message }) => page === roomRoute && message.includes('room/index.html'))).toBe(true);
  });

  it('requires the room canonical and sitemap entry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const report = await verifySite(await fixture({
      'room/index.html': html(roomRoute, '', `${SITE_ORIGIN}/room`),
      'sitemap-0.xml': `<urlset>${REQUIRED_ROUTES.map((route: string) => `<url><loc>${SITE_ORIGIN}${route}</loc></url>`).join('')}</urlset>`,
    }));
    for (const problem of ['Canonical', 'sitemap']) {
      expect(report.failures.some(({ page, message }) => page === roomRoute && message.includes(problem))).toBe(true);
    }
  });

  it('rejects excess total GLB bytes and the sum of gzipped room-only chunks', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const asset = (name: string) => `export const ${name} = ${JSON.stringify(randomBytes(150_000).toString('base64'))};`;
    const report = await verifySite(await fixture({
      '_astro/app.js': `${asset('app')} import('./decoder.js');`,
      '_astro/decoder.js': asset('decoder'),
      '_astro/one.glb': Buffer.alloc(5_000_000),
      'models/two.glb': Buffer.alloc(4_000_000),
    }));
    expect(report.passed).toBe(false);
    for (const budget of ['GLB', 'gzip']) {
      expect(report.failures.some(({ message }) => message.includes(budget))).toBe(true);
    }
  });
});
