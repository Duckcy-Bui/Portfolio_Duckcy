#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, resolve, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';
import { profile } from '../src/data/portfolio.ts';
import { checkDecorGlb, checkReleaseGlb, measureGlb, readGlb } from './room-assets.mjs';
import { MAX_ROOM_GLB_BYTES } from '../src/room/asset-limits.ts';
import { isDecorModelId } from '../src/room/decor-layout.ts';
import { decorTriangleBudget, documentStrings, findPrivate, glbBudget, gzipBytes, inlineScripts, jsReach, jsonStrings, jsonTokenStrings, staticJavaScriptStrings, redactDiagnostic, redactReport, ROOM_ROUTE, roomOnlyFiles, SITE_ORIGIN } from './room-checks.mjs';

export { SITE_ORIGIN };
export const REQUIRED_ROUTES = Object.freeze([
  '/', '/about/', '/skills/', '/projects/', '/projects/sblt-cup/',
  '/projects/classes369/', '/projects/investor-ai/', '/experience/',
  '/certificate/', '/contact/',
]);

const PRIVATE_FIELDS = ['phone', 'telephone', 'dateOfBirth', 'location'];
export const PRIVATE_PROFILE_VALUES = Object.freeze(Object.fromEntries(PRIVATE_FIELDS.map((field) => [field, profile[field]])));
const GLB_TOTAL_LIMIT = 8_000_000;
const ROOM_GZIP_LIMIT = 250_000;
const ROOM_TEST_MARKERS = /\b__room\b|room-test|["']room-intro["']/;

async function walk(directory, output = []) {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const file = resolve(directory, item.name);
    if (item.isDirectory()) await walk(file, output);
    else if (item.isFile()) output.push(file);
  }
  return output.sort();
}

export async function artifactManifest(directory) {
  const root = resolve(directory);
  const files = [];
  const aggregate = createHash('sha256');
  for (const absolute of await walk(root)) {
    const bytes = await readFile(absolute);
    const file = {
      path: relative(root, absolute).split(sep).join('/'),
      bytes: bytes.byteLength,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
    files.push(file);
    aggregate.update(`${file.path}\0${file.sha256}\n`);
  }
  return { algorithm: 'sha256', digest: aggregate.digest('hex'), files };
}

async function runVerification({ directory = 'dist', output = 'artifacts/site-verification.json' } = {}) {
  const root = resolve(directory);
  const failures = [];
  const pages = new Map();
  const fail = (page, message) => failures.push({ page, message });
  const sources = new Map();
  const readSource = (path) => {
    if (!sources.has(path)) sources.set(path, readFileSync(path));
    return sources.get(path);
  };
  // Tránh để chẩn đoán của trình phân tích HTML/CSS in nguyên văn nội dung tệp.
  const virtualConsole = new VirtualConsole();
  let artifact = null;
  try {
    artifact = await artifactManifest(root);
  } catch (error) {
    fail('build', `Cannot read generated site: ${error.message}`);
  }
  if (artifact) {
    const files = new Set(artifact.files.map((file) => file.path));
    for (const route of REQUIRED_ROUTES) {
      const expected = route === '/' ? 'index.html' : `${route.slice(1)}index.html`;
      if (!files.has(expected)) fail(route, `Missing generated ${expected}`);
    }
    for (const required of ['404.html', 'CNAME', 'robots.txt', 'sitemap-index.xml']) {
      if (!files.has(required)) fail('build', `Missing ${required}`);
    }
    if (files.has('CNAME') && (await readFile(resolve(root, 'CNAME'), 'utf8')).trim() !== 'duckcy.me') {
      fail('CNAME', 'Custom domain must be duckcy.me');
    }
    for (const entry of artifact.files.filter((file) => file.path.endsWith('.html'))) {
      const route = entry.path === 'index.html' ? '/' : entry.path.endsWith('/index.html')
        ? `/${entry.path.slice(0, -'index.html'.length)}` : `/${entry.path}`;
      const source = readSource(resolve(root, entry.path)).toString('utf8');
      const document = new JSDOM(source, { url: `${SITE_ORIGIN}${route}`, virtualConsole }).window.document;
      pages.set(route, { document, file: entry.path });
      if (!document.documentElement.lang) fail(route, 'Document needs lang');
      if (document.querySelectorAll('h1').length !== 1) fail(route, 'Page needs exactly one h1');
      if (!document.title.trim()) fail(route, 'Page needs a title');
      if (!document.querySelector('meta[name="description"]')?.content.trim()) fail(route, 'Page needs meta description');
      if (!document.querySelector('meta[name="viewport"]')) fail(route, 'Page needs viewport metadata');
      if (!document.querySelector('main')) fail(route, 'Page needs a main landmark');
      const ids = new Set();
      document.querySelectorAll('[id]').forEach((node) => {
        if (ids.has(node.id)) fail(route, `Duplicate id ${node.id}`);
        ids.add(node.id);
      });
      document.querySelectorAll('img').forEach((image) => {
        if (!image.hasAttribute('alt')) fail(route, 'Image needs alt attribute');
        if (!image.hasAttribute('width') || !image.hasAttribute('height')) fail(route, `Image needs dimensions: ${image.getAttribute('src')}`);
      });
      if (route !== '/404.html') {
        const canonical = document.querySelector('link[rel="canonical"]')?.getAttribute('href');
        if (route !== ROOM_ROUTE && canonical !== `${SITE_ORIGIN}${route}`) fail(route, `Canonical must be ${SITE_ORIGIN}${route}`);
        if (!document.querySelector('meta[property="og:title"]')?.content) fail(route, 'Missing Open Graph title');
        if (!document.querySelector('meta[property="og:description"]')?.content) fail(route, 'Missing Open Graph description');
        if (!document.querySelector('meta[property="og:url"]')?.content) fail(route, 'Missing Open Graph URL');
      }
      if (/Duck-SFIT-CNTT2-K64/i.test(source)) fail(route, 'Published page contains the old GitHub username');
    }

    const room = pages.get(ROOM_ROUTE);
    if (!room) fail(ROOM_ROUTE, 'Missing generated room/index.html');
    else if (room.document.querySelector('link[rel="canonical"]')?.getAttribute('href') !== `${SITE_ORIGIN}${ROOM_ROUTE}`) {
      fail(ROOM_ROUTE, `Canonical must be ${SITE_ORIGIN}${ROOM_ROUTE}`);
    }

    const reachByRoute = new Map();
    for (const [route, { document }] of pages) {
      const scripts = inlineScripts(document);
      if (scripts.some((source) => ROOM_TEST_MARKERS.test(source))) fail(route, 'Room test hooks found in release JavaScript');
      if (route !== ROOM_ROUTE && scripts.some((source) => source.includes('WebGLRenderer'))) {
        fail(route, 'Three.js renderer is reachable in an inline script');
      }
      try {
        reachByRoute.set(route, jsReach(root, route, readSource, document));
      } catch {
        fail(route, 'Cannot read reachable JavaScript');
      }
    }
    const includesRenderer = new Map();
    for (const [route, scripts] of reachByRoute) {
      if (route === ROOM_ROUTE) continue;
      for (const file of scripts) {
        if (!includesRenderer.has(file)) includesRenderer.set(file, readSource(resolve(root, file)).includes('WebGLRenderer'));
        if (includesRenderer.get(file)) fail(route, `Three.js renderer is reachable in ${file}`);
      }
    }
    const privateTexts = [];
    const inspectScript = (source) => {
      privateTexts.push(source, ...staticJavaScriptStrings(source));
    };
    const inspectJson = (source, map = false) => {
      privateTexts.push(source);
      let json;
      try { json = JSON.parse(source); } catch { return; }
      for (const value of jsonStrings(json)) privateTexts.push(value);
      if (map && Array.isArray(json?.sourcesContent)) {
        for (const content of json.sourcesContent) if (typeof content === 'string') inspectScript(content);
      }
    };
    const decorIds = new Set();
    const decorModels = [];
    for (const { path, bytes } of artifact.files) {
      if (/\.(?:m?js)$/i.test(path)) {
        if (ROOM_TEST_MARKERS.test(readSource(resolve(root, path)).toString('utf8'))) {
          fail(ROOM_ROUTE, 'Room test hooks found in release JavaScript');
        }
      } else if (/\.glb$/i.test(path)) {
        const filename = basename(path);
        const inDecorDirectory = /(?:^|\/)models\/decor\//.test(path);
        const isDecor = inDecorDirectory || /^decor-/i.test(filename);
        let newDecorId;
        if (isDecor) {
          const namePattern = inDecorDirectory ? /^decor-([a-z0-9-]+)\.glb$/ : /^decor-([a-z0-9-]+)(?:\.[\w-]+)?\.glb$/;
          const id = filename.match(namePattern)?.[1];
          if (!id || !isDecorModelId(id)) fail(ROOM_ROUTE, 'Unknown decor model filename: ' + path);
          else if (decorIds.has(id)) fail(ROOM_ROUTE, 'Duplicate decor model id ' + id + ': ' + path);
          else {
            decorIds.add(id);
            newDecorId = id;
          }
        }
        if (bytes > MAX_ROOM_GLB_BYTES) {
          fail(ROOM_ROUTE, 'GLB exceeds per-file byte limit: ' + path);
          if (!isDecor) continue;
        }
        let decorIssues = [];
        try {
          const source = readSource(resolve(root, path));
          if (isDecor) {
            decorIssues = checkDecorGlb(source);
            for (const problem of decorIssues) fail(ROOM_ROUTE, problem + ' ' + path);
            if (bytes > MAX_ROOM_GLB_BYTES) continue;
          }
          const glb = readGlb(source);
          for (const value of jsonTokenStrings(glb.jsonSource)) privateTexts.push(value);
          if (!isDecor) {
            for (const problem of checkReleaseGlb(glb)) fail(ROOM_ROUTE, problem + ' ' + path);
          } else if (newDecorId) {
            decorModels.push({ id: newDecorId, triangles: measureGlb(glb, true).triangles });
          }
        } catch {
          if (!decorIssues.length) fail(ROOM_ROUTE, 'Invalid GLB or unsupported texture dimensions: ' + path);
        }
      } else if (/\.(?:json|map)$/i.test(path)) {
        inspectJson(readSource(resolve(root, path)).toString('utf8'), /\.map$/i.test(path));
      } else if (/\.css$/i.test(path)) {
        privateTexts.push(readSource(resolve(root, path)).toString('utf8'));
      }
    }
    if (room) {
      const roomSources = new Set(reachByRoute.get(ROOM_ROUTE));
      for (const path of files) {
        if (/^_astro\/(?:GLTFLoader|meshopt)[^/]*\.(?:js|mjs)$/i.test(path)) roomSources.add(path);
      }
      const homeSources = reachByRoute.get('/') ?? new Set();
      privateTexts.push(readSource(resolve(root, room.file)).toString('utf8'), ...documentStrings(room.document));
      for (const script of inlineScripts(room.document)) inspectScript(script);
      for (const script of room.document.querySelectorAll('script[type="application/json"], script[type="application/ld+json"]')) {
        inspectJson(script.textContent);
      }
      for (const path of roomSources) {
        const source = readSource(resolve(root, path)).toString('utf8');
        // Astro giữ tên nguồn của entry Chatbot; dữ liệu kế thừa chỉ được miễn ở entry này khi dùng chung với Home.
        const inheritedChatbot = homeSources.has(path) &&
          /^_astro\/Chatbot\.astro_astro_type_script_index_0_lang\.[\w-]+\.js$/.test(path) &&
          ['chatbot-fab', 'chatbot-input', 'chatbot-messages'].every((marker) => source.includes(marker));
        if (!inheritedChatbot) inspectScript(source);
      }
      const roomScripts = [...roomOnlyFiles(reachByRoute)].map((file) => readSource(resolve(root, file)));
      const gzipSize = roomScripts.reduce((sum, bytes) => sum + gzipBytes(bytes), 0);
      if (gzipSize > ROOM_GZIP_LIMIT) fail(ROOM_ROUTE, 'Room-only JavaScript is ' + gzipSize + ' bytes gzip (limit ' + ROOM_GZIP_LIMIT + ')');
    }
    for (const field of findPrivate(privateTexts, PRIVATE_PROFILE_VALUES)) fail(ROOM_ROUTE, 'Private profile field: ' + field);
    for (const violation of glbBudget(artifact.files, { total: GLB_TOTAL_LIMIT })) fail(ROOM_ROUTE, violation);
    for (const violation of decorTriangleBudget(decorModels)) fail(ROOM_ROUTE, violation);

    const checkReference = async (route, reference, kind) => {
      if (!reference || /^(?:data:|blob:|mailto:|tel:|javascript:)/i.test(reference)) return;
      let url;
      try { url = new URL(reference, `${SITE_ORIGIN}${route}`); }
      catch { fail(route, `Invalid ${kind}: ${reference}`); return; }
      if (url.origin !== SITE_ORIGIN) return;
      let pathname;
      try { pathname = decodeURIComponent(url.pathname); }
      catch { fail(route, `Invalid escaped path: ${reference}`); return; }
      if (pathname === '/' || pathname.endsWith('/')) pathname += 'index.html';
      else if (!files.has(pathname.slice(1)) && files.has(`${pathname.slice(1)}/index.html`)) pathname += '/index.html';
      const file = pathname.slice(1);
      if (!files.has(file)) { fail(route, `Broken ${kind}: ${reference}`); return; }
      if (kind === 'link' && url.hash) {
        const targetRoute = pathname === '/index.html' ? '/' : pathname.endsWith('/index.html')
          ? pathname.slice(0, -'index.html'.length) : pathname;
        const target = pages.get(targetRoute)?.document;
        const fragment = decodeURIComponent(url.hash.slice(1));
        if (fragment && target && !target.getElementById(fragment)) fail(route, `Missing anchor: ${reference}`);
      }
    };
    for (const [route, { document }] of pages) {
      for (const element of document.querySelectorAll('a[href], link[href], script[src], img[src], source[src], video[poster], iframe[src]')) {
        const attribute = element.hasAttribute('href') ? 'href' : element.hasAttribute('src') ? 'src' : 'poster';
        await checkReference(route, element.getAttribute(attribute), element.tagName === 'A' ? 'link' : 'asset');
      }
      for (const element of document.querySelectorAll('img[srcset], source[srcset]')) {
        for (const source of (element.getAttribute('srcset') || '').split(',')) {
          await checkReference(route, source.trim().split(/\s+/)[0], 'responsive image');
        }
      }
    }
    for (const entry of artifact.files.filter((file) => file.path.endsWith('.css'))) {
      const source = await readFile(resolve(root, entry.path), 'utf8');
      for (const match of source.matchAll(/url\(\s*['"]?([^)'"\s]+)['"]?\s*\)/g)) {
        await checkReference(`/${entry.path}`, match[1], 'CSS asset');
      }
    }
    for (const route of REQUIRED_ROUTES) {
      const page = pages.get(route)?.document;
      if (!page) continue;
      const active = page.querySelectorAll('[data-nav] [aria-current="page"]');
      if (active.length !== 1) fail(route, 'Navigation needs exactly one active page');
    }
    const sitemapEntries = artifact.files.filter((file) => /^sitemap.*\.xml$/.test(file.path));
    const sitemapText = (await Promise.all(sitemapEntries.map((file) => readFile(resolve(root, file.path), 'utf8')))).join('\n');
    for (const route of [...REQUIRED_ROUTES, ROOM_ROUTE]) {
      if (!sitemapText.includes(`<loc>${SITE_ORIGIN}${route}</loc>`)) fail(route, 'Route missing from sitemap');
    }
    if (files.has('robots.txt') && !(await readFile(resolve(root, 'robots.txt'), 'utf8')).includes(`${SITE_ORIGIN}/sitemap-index.xml`)) {
      fail('robots.txt', 'robots.txt must point to the production sitemap');
    }
  }
  const report = {
    schemaVersion: 1,
    checkedAt: new Date().toISOString(),
    target: relative(process.cwd(), root) || '.',
    site: SITE_ORIGIN,
    passed: failures.length === 0,
    pageCount: pages.size,
    requiredRoutes: REQUIRED_ROUTES,
    failures,
    artifact,
  };
  await mkdir(resolve(output, '..'), { recursive: true });
  await writeFile(resolve(output), `${JSON.stringify(redactReport(report, PRIVATE_PROFILE_VALUES), null, 2)}\n`);
  console.log(redactDiagnostic(`Static verification: ${report.passed ? 'PASS' : 'FAIL'} (${pages.size} HTML pages, ${failures.length} issues)`, PRIVATE_PROFILE_VALUES));
  for (const { page, message } of failures) {
    console.error(`${redactDiagnostic(page, PRIVATE_PROFILE_VALUES)}: ${redactDiagnostic(message, PRIVATE_PROFILE_VALUES)}`);
  }
  return redactReport(report, PRIVATE_PROFILE_VALUES);
}

export async function verifySite(options) {
  try {
    return await runVerification(options);
  } catch (error) {
    throw new Error(redactDiagnostic(error.message, PRIVATE_PROFILE_VALUES));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const report = await verifySite();
    if (!report.passed) process.exitCode = 1;
  } catch (error) {
    console.error(redactDiagnostic(error.message, PRIVATE_PROFILE_VALUES));
    process.exitCode = 1;
  }
}
