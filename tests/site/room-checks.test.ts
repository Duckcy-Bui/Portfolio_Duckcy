import { JSDOM } from 'jsdom';
import { roomGlb } from '../e2e/fixtures/room-glb';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, openSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { digitStreams, documentStrings, jsonStrings, staticJavaScriptStrings, findPrivate, glbBudget, gzipBytes, jsReach, LIGHTHOUSE_PAGES, LIGHTHOUSE_RUNS, normalizeForScan, redactDiagnostic, roomOnlyFiles } from '../../scripts/room-checks.mjs';
import { artifactManifest, REQUIRED_ROUTES, SITE_ORIGIN, verifySite } from '../../scripts/verify-site.mjs';
import { findPrivate as frozenFindPrivate, redactDiagnostic as frozenRedactDiagnostic } from './room-checks-403c979.fixture.mjs';

import { findPrivate as previousFindPrivate, redactDiagnostic as previousRedact } from './room-checks-1fb248e.fixture.mjs';

const profile = vi.hoisted(() => ({
  phone: '+999 (701) 486-203',
  telephone: '99877553142',
  dateOfBirth: '24/08/2075',
  location: 'Åzur Écho Test & Bay',
}));
vi.mock('../../src/data/portfolio', () => ({ profile }));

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

function mixedPercent(value: string) {
  let lower = false;
  return encodeURIComponent(value).replace(/%[\dA-F]{2}/g, (escape) => {
    if (/[A-F]/.test(escape)) lower = !lower;
    return lower ? escape.toLowerCase() : escape;
  });
}

const telephoneSeparators = [['Unicode dashes', '\u2011'], ['ASCII tabs', '\t']] as const;

function separatedTelephone(separator: string) {
  return profile.telephone.replace(/^(\d{3})(\d{4})(\d+)$/, (_value, first, second, third) =>
    [first, second, third].join(separator));
}

function containsPrivateOutput(text: string, forms: string[]) {
  const bytes = Buffer.from(text);
  return forms.some((form) => bytes.includes(Buffer.from(form)))
    || findPrivate(normalizeForScan(text), privateValues).length > 0;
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

  it('decodes valid escapes next to malformed ones and normalizes text case', () => {
    const views = normalizeForScan('%GG|%FF%2541|&amp;|\\u{65}|Ａ\u200B\u00A0');
    expect(views.some((view) => view.includes('%GG') && view.includes('A'))).toBe(true);
    expect(views.some((view) => view.endsWith('|&|e|A'))).toBe(true);
    expect(findPrivate(['<p>CASE SENSITIVE</p><a href="/x%20y">x</a>'], ['Case Sensitive'])).toEqual(['0']);
    expect(findPrivate(['/case%20sensitive'], ['Case Sensitive'])).toEqual(['0']);
    expect(findPrivate(['CONTACT@EXAMPLE.INVALID'], ['contact@example.invalid'])).toEqual(['0']);
    expect(findPrivate(['12-34-5'], ['12345'])).toEqual([]);
  });

  it('maps decimal scripts and keeps Unicode runs separate at commas, semicolons and letters', () => {
    const normalized = digitStreams('a１２\u2011٣٤\u2028५६b,12;34,56');
    expect(normalized).toEqual(['123456']);
    const values = { dateOfBirth: '12/34/56' };
    expect(findPrivate(['12\u202934\u203f56'], values)).toEqual(['dateOfBirth']);
    expect(findPrivate(['[12,34,56]', '12;34;56', '12a34b56', '12\n34\n56', '12\r34\r56', '12\r\n34\r\n56'], values)).toEqual([]);
    expect(redactDiagnostic('before 12\u201134\u221256 after', values)).toBe('before<redacted:dateOfBirth>after');
    expect(redactDiagnostic('/absent/12\u201134\u221256-detail/next', values)).toBe('/absent/<redacted:dateOfBirth>/next');
    expect(redactDiagnostic('asset-12\u201134\u221256.js', values)).toBe('<redacted:dateOfBirth>');
  });

  it('normalizes text space and format characters, dashes and case before scanning and redacting', () => {
    const values = { location: 'Qambra-Test Field' };
    const href = '/absent/' + mixedPercent('QAMBRA\u2014TEST\u200b\u200d\u2002FIELD') + '/next';
    expect(findPrivate([href], values)).toEqual(['location']);
    expect(redactDiagnostic(href, values)).toBe('/absent/<redacted:location>/next');
  });

  it.each([['tab', '\t'], ['vertical tab', '\v'], ['form feed', '\f'], ['next line U+0085', '\u0085']])
    ('joins digit groups across %s and redacts the resulting run', (_label, separator) => {
      const formatted = separatedTelephone(separator);
      const values = { telephone: profile.telephone };
      expect(digitStreams(formatted)).toEqual([profile.telephone]);
      expect(findPrivate([formatted], values)).toEqual(['telephone']);
      expect(redactDiagnostic('before ' + formatted + ' after', values)).toBe('before<redacted:telephone>after');
    });
});

const fuzzSeed = 0x09a3c979;
const fuzzCases = 20_000;
const asciiSeparators = '\t\v\f -./()+';

const decimalEntity = (char: string) => '&#' + char.codePointAt(0) + ';';
const jsEscape = (text: string) => text.replace(/[\s\S]/g, (char) => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));

// Oracle độc lập cho chữ số ASCII tổng hợp. Xuống dòng CR/LF vẫn cắt chuỗi.
const leakedDigits = (text: string, digits: string) => normalizeForScan(text).some((view: string) =>
  (view.match(/[\d\p{Pd}\p{Zs}\p{Zl}\p{Zp}\p{Cf}\p{Pc}\t\v\f\u0085()+./·•−]+/gu) ?? [])
    .some((run) => run.replace(/\D/g, '').includes(digits)));

it('pins nonempty frozen detection and masking across ASCII separator and encoding shapes', () => {
  const names = new Map([
    ['\t', '&Tab;'], [' ', '&nbsp;'], ['.', '&period;'], ['/', '&sol;'],
    ['(', '&lpar;'], [')', '&rpar;'], ['+', '&plus;'],
  ]);
  const shapes = [
    ['tab', '\t'], ['vertical tab', '\v'], ['form feed', '\f'], ['space', ' '],
    ['hyphen', '-'], ['dot', '.'], ['slash', '/'], ['left parenthesis', '('], ['right parenthesis', ')'],
    ['plus', '+'], ['legacy mix', '\t -.+()'], ['extended mix', '\t\v\f -./()+'],
  ];
  const encoders = [
    ['raw', (text: string) => text],
    ['percent', encodeURIComponent],
    ['decimal entity', (text: string) => Array.from(text, decimalEntity).join('')],
    // Thêm entity tên ở biên. VT, FF và dấu gạch ASCII không có entity tên tương đương.
    ['named entity', (text: string) => '&nbsp;' + Array.from(text, (char) => /\d/.test(char)
      ? char : names.get(char) ?? decimalEntity(char)).join('')],
    ['JavaScript escape', jsEscape],
  ] as const;
  let frozenDetected = 0;
  let frozenMasked = 0;
  for (const [shape, separator] of shapes) {
    const formatted = separatedTelephone(separator);
    // Matcher cũ nhận VT, FF và slash bằng so khớp nguyên dạng, không ghép số qua các dấu này.
    const values = { telephone: /[\v\f/]/.test(separator) ? formatted : profile.telephone };
    for (const [encoding, encode] of encoders) {
      const label = shape + ', ' + encoding;
      const text = 'Synthetic value: ' + encode(formatted);
      const previousDetection = frozenFindPrivate([text], values).includes('telephone');
      const previousOutput = frozenRedactDiagnostic(text, values);
      const previousMask = previousOutput !== text && !leakedDigits(previousOutput, profile.telephone);
      frozenDetected += Number(previousDetection);
      frozenMasked += Number(previousMask);
      expect.soft(previousDetection, label + ' frozen detection').toBe(true);
      expect.soft(previousMask, label + ' frozen masking').toBe(true);
      const output = redactDiagnostic(text, values);
      expect.soft(findPrivate([text], values).includes('telephone'), label + ' detection').toBe(true);
      expect.soft(output !== text && !leakedDigits(output, profile.telephone), label + ' masking').toBe(true);
    }
  }
  expect(frozenDetected).toBeGreaterThan(0);
  expect(frozenMasked).toBeGreaterThan(0);
});

function syntheticPrivacyCorpus() {
  const separatorCategory = /[\p{Pd}\p{Zs}\p{Cf}]/u;
  const separatorSet = new Set(asciiSeparators);
  for (let point = 0; point <= 0x10ffff; point++) {
    const char = String.fromCodePoint(point);
    if (separatorCategory.test(char)) separatorSet.add(char);
  }
  const separators = [...separatorSet];
  let state = fuzzSeed;
  const random = (max: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(state / 2 ** 32 * max);
  };
  const percent = (text: string) => Buffer.from(text).toString('hex').replace(/../g, (hex) => '%' + hex.toUpperCase());
  const encoders = [
    (text: string) => text,
    percent,
    (text: string) => percent(text).toLowerCase(),
    (text: string) => percent(text).replace(/%../g, (escape) => random(2) ? escape.toLowerCase() : escape),
    (text: string) => encodeURIComponent(percent(text)),
    (text: string) => Array.from(text, decimalEntity).join(''),
    (text: string) => Array.from(text, (char) => `&#x${char.codePointAt(0)!.toString(16)};`).join(''),
    jsEscape,
  ];
  const placements = [
    (text: string) => `plain ${text} proof`,
    (text: string) => `<a href="/fixtures/${text}/next">Fixture</a>`,
    (text: string) => `export-${text}.js`,
    (text: string) => `artifacts/evidence/payload-${text}/manifest.json`,
  ];
  const used = new Set<string>();
  function* generate() {
    for (let index = 0; index < fuzzCases; index++) {
      const digits = Array.from({ length: 9 + random(5) }, () => random(10)).join('');
      const breaks = new Set<number>();
      const count = 2 + random(3);
      while (breaks.size < count) breaks.add(1 + random(digits.length - 1));
      let rendered = '';
      for (const [position, digit] of Array.from(digits).entries()) {
        if (breaks.has(position)) {
          const length = 1 + random(3);
          for (let part = 0; part < length; part++) {
            const separator = separators[random(separators.length)];
            used.add(separator);
            rendered += separator;
          }
        }
        rendered += digit;
      }
      const text = placements[random(placements.length)](encoders[random(encoders.length)](rendered));
      yield { text, digits, values: { phone: digits } };
    }
  }
  return { generate, separators, used };
}

it('ratchets 20,000 seeded privacy compositions against the frozen 403c979 matcher', () => {
  const start = performance.now();
  const { generate, separators, used } = syntheticPrivacyCorpus();
  let frozenDetected = 0;
  let frozenMasked = 0;
  let newDetectionMisses = 0;
  let newMaskingMisses = 0;
  let detectionRegressions = 0;
  let maskingRegressions = 0;
  for (const { text, digits, values } of generate()) {
    const previousDetection = frozenFindPrivate([text], values).includes('phone');
    const detected = findPrivate([text], values).includes('phone');
    const frozenOutput = frozenRedactDiagnostic(text, values);
    const output = redactDiagnostic(text, values);
    const previousMask = frozenOutput !== text && !leakedDigits(frozenOutput, digits);
    const masked = output !== text && !leakedDigits(output, digits);
    frozenDetected += Number(previousDetection);
    frozenMasked += Number(previousMask);
    newDetectionMisses += Number(!detected);
    newMaskingMisses += Number(!masked);
    detectionRegressions += Number(previousDetection && !detected);
    maskingRegressions += Number(previousMask && !masked);
  }
  const elapsedMs = Math.round(performance.now() - start);
  console.info('Room privacy corpus', {
    seed: fuzzSeed, cases: fuzzCases, elapsedMs, separatorCount: separators.length,
    frozenDetected, frozenMasked, frozenDetectionMisses: fuzzCases - frozenDetected, frozenMaskingMisses: fuzzCases - frozenMasked,
  });
  expect(used.size).toBe(separators.length);
  expect(frozenDetected).toBeGreaterThan(0);
  expect(frozenMasked).toBeGreaterThan(0);
  expect(frozenDetected).toBeLessThan(fuzzCases);
  expect(frozenMasked).toBeLessThan(fuzzCases);
  expect({ newDetectionMisses, newMaskingMisses, detectionRegressions, maskingRegressions })
    .toEqual({ newDetectionMisses: 0, newMaskingMisses: 0, detectionRegressions: 0, maskingRegressions: 0 });
  expect(elapsedMs).toBeLessThan(10_000);
});

it('ratchets seeded old detection and masking and expands the corpus with composed forms', () => {
  const start = performance.now();
  let priorHits = 0;
  let priorMasks = 0;
  let regressions = 0;
  for (const { text, digits, values } of syntheticPrivacyCorpus().generate()) {
    const found = previousFindPrivate([text], values).includes('phone');
    const masked = previousRedact(text, values);
    const oldMask = masked !== text && !leakedDigits(masked, digits);
    priorHits += Number(found);
    priorMasks += Number(oldMask);
    if (found && !findPrivate([text], values).includes('phone')) regressions++;
    if (oldMask && leakedDigits(redactDiagnostic(text, values), digits)) regressions++;
  }
  expect(priorHits).toBeGreaterThan(0);
  expect(priorMasks).toBeGreaterThan(0);
  expect(regressions).toBe(0);
  const seed = 0x1fb248e;
  let state = seed;
  const next = (max: number) => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) % max);
  const pad = (part: number) => String(part).padStart(2, '0');
  const doc = new JSDOM('<main></main>').window.document;
  const total = 192;
  let misses = 0;
  for (let i = 0; i < total; i++) {
    const digits = String(8_000_000_000 + next(999_999_999));
    const split = 1 + next(digits.length - 1);
    const left = digits.slice(0, split), right = digits.slice(split);
    doc.querySelector('main')!.innerHTML = '<span>' + left + '</span><span>' + right + '</span>';
    const nodes = documentStrings(doc);
    const code = staticJavaScriptStrings('("'+ left + '") + "' + right + '";');
    const day = 1 + next(28), month = 1 + next(12), year = 2050 + next(49);
    const date = pad(day) + '/' + pad(month) + '/' + year;
    const display = [
      year + '-' + pad(month) + '-' + pad(day),
      pad(day) + '-' + pad(month) + '-' + year,
      day + '/' + month + '/' + year,
      day + ' ' + new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1))) + ' ' + year,
    ][i % 4];
    const location = 'Synthpoint ' + (1 + next(150)) + ', Quay';
    const alternate = location.replace(/[^\p{L}\p{Nd}]+/gu, ['—', '·', '/', '_'][next(4)]);
    const privateFields = { phone: digits, dateOfBirth: date, location };
    const json = jsonStrings({ display, alternate });
    if (!findPrivate(nodes, privateFields).includes('phone')) misses++;
    if (!findPrivate(code, privateFields).includes('phone')) misses++;
    if (findPrivate(json, privateFields).length !== 2) misses++;
    if (!redactDiagnostic(display, privateFields).includes('<redacted:dateOfBirth>')
      || !redactDiagnostic(alternate, privateFields).includes('<redacted:location>')) misses++;
    if (findPrivate(['Call 123', 'Project public demo', '15 May 1999'], privateFields).length) misses++;
  }
  doc.defaultView?.close();
  expect(misses).toBe(0);
  console.info('Final room privacy ratchet', { seed, earlierSeed: fuzzSeed, previousCases: fuzzCases,
    composedCases: total, priorHits, priorMasks, elapsedMs: Math.round(performance.now() - start) });
});

it.each([
  ['release flag', '_astro/app.js', 'export const flag = "room-test";', 'Room test hooks'],
  ['release hook', '_astro/shared.js', 'globalThis.__room = {};', 'Room test hooks'],
  ['GLB extras', '_astro/prop.glb', roomGlb({ asset: { version: '2.0', extras: { label: profile.location } } }), 'Private profile field: location'],
  ['sidecar JSON', 'room/details.json', JSON.stringify({ detail: profile.location }), 'Private profile field: location'],
  ['sidecar CSS', '_astro/style.css', 'p::after { content: ' + JSON.stringify(profile.location) + '; }', 'Private profile field: location'],
  ['source map', '_astro/app.js.map', JSON.stringify({ sourcesContent: ['const place = ' + JSON.stringify(profile.location)] }), 'Private profile field: location'],
  ['loader chunk', '_astro/GLTFLoader.fixture.js', 'const value = ' + JSON.stringify(profile.location) + ';', 'Private profile field: location'],
  ['generic shared bundle', '_astro/shared.js', 'const value = ' + JSON.stringify(profile.location) + ';', 'Private profile field: location'],
  ['composed DOM', 'room/index.html', html(roomRoute, '<span>' + profile.telephone.slice(0, 5) + '</span><span>' + profile.telephone.slice(5) + '</span>'), 'Private profile field: telephone'],
  ['static literal plus', '_astro/app.js', 'const value = (' + JSON.stringify(profile.telephone.slice(0, 5)) + ') + ' + JSON.stringify(profile.telephone.slice(5)) + ';', 'Private profile field: telephone'],
  ['reformatted date', 'room/details.json', JSON.stringify({ date: profile.dateOfBirth.split('/').reverse().join('-') }), 'Private profile field: dateOfBirth'],
  ['address separators', 'room/index.html', html(roomRoute, '<p>' + profile.location.replace(/[^\p{L}]+/gu, '—') + '</p>'), 'Private profile field: location'],
] as const)('rejects %s without emitting fixture values', async (_name, path, body, diagnostic) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const report = await verifySite(await fixture({ [path]: body }));
  expect(report.passed).toBe(false);
  expect(report.failures.some(({ message }) => message.includes(diagnostic))).toBe(true);
});

it('collects JSON keys, strings and finite numbers', () => {
  const json = JSON.parse('{"label":"public","values":[-2.5,42,1e999,null,true,false]}');
  expect(jsonStrings(json).sort()).toEqual(['-2.5', '42', 'label', 'public', 'values'].sort());
});

it.each([
  ['GLB numeric value', 'room/number.glb', roomGlb({
    asset: { version: '2.0', extras: { nested: [{ count: Number(profile.telephone) }] } },
  })],
  ['GLB key name', 'room/key.glb', roomGlb({
    asset: { version: '2.0', extras: { [profile.telephone]: true } },
  })],
  // Literal chỉ làm tròn thành số tổng hợp sau khi parse sidecar.
  ['sidecar numeric value', 'room/number.json', '{"count":' + (Number(profile.telephone) - 1) + '.999999999999}'],
] as const)('rejects a private %s and reports only the field name', async (_label, path, body) => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const logs = vi.spyOn(console, 'log').mockImplementation(() => {});
  const options = await fixture({ [path]: body });
  const report = await verifySite(options);
  expect(report.passed).toBe(false);
  expect(report.failures).toEqual([{ page: roomRoute, message: 'Private profile field: telephone' }]);
  const outputs = [JSON.stringify(report), await readFile(options.output, 'utf8'), JSON.stringify(errors.mock.calls), JSON.stringify(logs.mock.calls)];
  expect(outputs.some((output) => containsPrivateOutput(output, [profile.telephone]))).toBe(false);
});

it('accepts public numeric values from GLB transforms and accessors', async () => {
  const report = await verifySite(await fixture({
    'room/public.glb': roomGlb({ asset: { version: '2.0', extras: { triangleCount: 4 } } }),
  }));
  expect(report.passed).toBe(true);
});

it('only exempts the inherited Astro chatbot entry shared by the room and home', async () => {
  const name = '_astro/Chatbot.astro_astro_type_script_index_0_lang.fixture.js';
  const source = 'const ids = ["chatbot-fab","chatbot-messages","chatbot-input"]; const place = ' + JSON.stringify(profile.location);
  const report = await verifySite(await fixture({
    [name]: source,
    '_astro/home.js': 'import "/' + name + '";',
    '_astro/room.js': 'import "/' + name + '";',
  }));
  expect(report.passed).toBe(true);
});

function glbWithTexture(width: number) {
  const image = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(image);
  image.writeUInt32BE(13, 8);
  image.write('IHDR', 12);
  image.writeUInt32BE(width, 16);
  image.writeUInt32BE(2, 20);
  return roomGlb({ images: [{ uri: 'data:image/png;base64,' + image.toString('base64') }] });
}

it('rejects limits on individual GLBs independently of the total', async () => {
  const fixtureFiles = {
    'room/instances.glb': roomGlb({ nodes: [{ mesh: 0 }, { mesh: 0 }], accessors: [{ count: 4 }, { count: 12_003 }] }),
    'room/nodes.glb': roomGlb({ nodes: Array.from({ length: 65 }, () => ({})) }),
    'room/transform.glb': roomGlb({ nodes: [{ mesh: 0, translation: [null, 0, 0] }] }),
    'room/texture.glb': glbWithTexture(1025),
  };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const report = await verifySite(await fixture(fixtureFiles));
  expect(report.passed).toBe(false);
  for (const diagnostic of ['Triangle count', 'Node count', 'Non-finite node transform', 'Texture dimension']) {
    expect(report.failures.some(({ message }) => message.includes(diagnostic))).toBe(true);
  }
});

function glbWithTriangles(triangles: number) {
  return roomGlb({ nodes: [{ mesh: 0 }], accessors: [{ count: 4 }, { count: triangles * 3 }] });
}

it('rejects direct-copy decor that exceeds the weighted release budget', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const files = {
    'room/decor-planter.glb': glbWithTriangles(1_000),
    '_astro/decor-wall-shelf.Fixture_12.glb': glbWithTriangles(500),
    'room/decor-hall-bench.glb': glbWithTriangles(201),
  };
  const report = await verifySite(await fixture(files));
  expect(report.passed).toBe(false);
  expect(report.failures).toEqual([{ page: roomRoute, message: expect.stringMatching(/4701.*4700/) }]);
  files['room/decor-hall-bench.glb'] = glbWithTriangles(200);
  expect((await verifySite(await fixture(files))).passed).toBe(true);
  const instancedShelf = roomGlb({
    nodes: [{ mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 2 } } } }],
    accessors: [{ count: 4 }, { count: 251 * 3 }, { count: 2 }],
  });
  files['_astro/decor-wall-shelf.Fixture_12.glb'] = instancedShelf;
  expect((await verifySite(await fixture(files))).failures).toEqual([{ page: roomRoute, message: expect.stringMatching(/4706.*4700/) }]);
});

const paddedDecorSize = 45_000 - roomGlb({ extras: { padding: '' } }).length;
const paddedDecor = roomGlb({ extras: { padding: 'x'.repeat(paddedDecorSize) } });

it.each([
  ['triangle count', glbWithTriangles(1_001), /Triangle count 1001 exceeds 1000/],
  ['texture size', glbWithTexture(513), /Texture dimension 513 px exceeds 512 px/],
  ['byte size', Buffer.concat([paddedDecor, Buffer.alloc(1)]), /45001.*45000/],
  ['node count', roomGlb({ nodes: Array.from({ length: 65 }, () => ({})) }), /Node count exceeds 64/],
] as const)('rejects direct-copy decor over the %s cap', async (_name, bytes, diagnostic) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(paddedDecor).toHaveLength(45_000);
  const report = await verifySite(await fixture({ 'room/decor-planter.glb': bytes }));
  expect(report.passed).toBe(false);
  expect(report.failures).toEqual([{ page: roomRoute, message: expect.stringMatching(diagnostic) }]);
});

it('rejects unknown decor basenames and duplicate ids across differently named files', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const unknown = await verifySite(await fixture({ 'room/decor-unknown.Hash.glb': roomGlb() }));
  expect(unknown.passed).toBe(false);
  expect(unknown.failures).toEqual([{ page: roomRoute, message: expect.stringMatching(/unknown decor/i) }]);
  const duplicate = await verifySite(await fixture({
    'room/decor-planter.glb': roomGlb(),
    '_astro/decor-planter.Hash.glb': roomGlb(),
  }));
  expect(duplicate.passed).toBe(false);
  expect(duplicate.failures).toEqual([{ page: roomRoute, message: expect.stringMatching(/duplicate decor.*planter/i) }]);
});

it.each(['planter.glb', 'decor-unknown.glb', 'decor-planter.Hash.glb'])('requires the exact decor basename under models/decor for %s', async (filename) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const path = `room/models/decor/${filename}`;
  const report = await verifySite(await fixture({ [path]: glbWithTriangles(1_001) }));
  expect(report.passed).toBe(false);
  expect(report.failures).toEqual([
    { page: roomRoute, message: 'Unknown decor model filename: ' + path },
    { page: roomRoute, message: 'Triangle count 1001 exceeds 1000. ' + path },
  ]);
});

it('accepts a registry decor basename under models/decor and a hashed basename in the flat build', async () => {
  const report = await verifySite(await fixture({
    'room/models/decor/decor-planter.glb': roomGlb(),
    '_astro/decor-wall-shelf.Hash_12.glb': roomGlb(),
  }));
  expect(report.passed).toBe(true);
});

function glbWithExtrasTokens(members: string) {
  const json = `{"asset":{"version":"2.0","extras":{${members}}}}`;
  const jsonBytes = Math.ceil(Buffer.byteLength(json) / 4) * 4;
  const bytes = Buffer.alloc(20 + jsonBytes, 0x20);
  bytes.write('glTF', 0);
  bytes.writeUInt32LE(2, 4);
  bytes.writeUInt32LE(bytes.length, 8);
  bytes.writeUInt32LE(jsonBytes, 12);
  bytes.write('JSON', 16);
  bytes.write(json, 20);
  return bytes;
}

describe.each([
  ['decor', '_astro/decor-planter.Hash.glb'],
  ['interactive', '_astro/duck.Hash.glb'],
] as const)('duplicate keys in %s GLB JSON', (_group, path) => {
  it.each([
    ['plain number', (value: string) => value],
    ['long rounded integer', (value: string) => '123456789012345678901234567890' + value],
    ['overflowing exponent', (value: string) => '1e+' + value],
    ['number only matching in normalized form', (value: string) => (Number(value) - 1) + '.999999999999999'],
  ] as const)('scans a %s in both member orders without disclosing it', async (_form, numberToken) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const logs = vi.spyOn(console, 'log').mockImplementation(() => {});
    const token = numberToken(profile.telephone);
    const members = [`"label":${token}`, String.raw`"\u006cabel":"safe \" text"`];
    for (const order of [members, [...members].reverse()]) {
      errors.mockClear();
      logs.mockClear();
      const options = await fixture({ [path]: glbWithExtrasTokens(order.join(',')) });
      const report = await verifySite(options);
      expect(report.passed).toBe(false);
      expect(report.failures).toEqual([{ page: roomRoute, message: 'Private profile field: telephone' }]);
      expect(errors.mock.calls).toEqual([[roomRoute + ': Private profile field: telephone']]);
      const outputs = [JSON.stringify(report), await readFile(options.output, 'utf8'), JSON.stringify(errors.mock.calls), JSON.stringify(logs.mock.calls)];
      expect(outputs.some((output) => containsPrivateOutput(output, [profile.telephone, token]))).toBe(false);
    }
  });
});

it.each([
  ['numeric value', { count: Number(profile.telephone) }],
  ['key name', { [profile.telephone]: true }],
] as const)('scans the decor JSON %s and reports only its private field name', async (_label, extras) => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const logs = vi.spyOn(console, 'log').mockImplementation(() => {});
  const options = await fixture({ 'room/decor-planter.glb': roomGlb({ extras }) });
  const report = await verifySite(options);
  expect(report.passed).toBe(false);
  expect(report.failures).toEqual([{ page: roomRoute, message: 'Private profile field: telephone' }]);
  const outputs = [JSON.stringify(report), await readFile(options.output, 'utf8'), JSON.stringify(errors.mock.calls), JSON.stringify(logs.mock.calls)];
  expect(outputs.some((output) => containsPrivateOutput(output, [profile.telephone]))).toBe(false);
});

it('accepts an interactive GLB with a 1024 px texture and no decor', async () => {
  const report = await verifySite(await fixture({ '_astro/duck.Fixture.glb': glbWithTexture(1_024) }));
  expect(report.passed).toBe(true);
});

it('documents the independent release and hooks builds and the fixed window contract', () => {
  const docs = readFileSync('docs/room-assets.md', 'utf8');
  for (const marker of ['dist-e2e', 'build:e2e', '6 giây', '64 node', 'blob URL', 'giải nén', 'cảnh cố định']) expect(docs.includes(marker)).toBe(true);
});

describe('room verification gate', () => {
  it('accepts a lazy renderer, shared site scripts and zero GLB files', async () => {
    const options = await fixture();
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

  it('redacts a mixed-case percent-escaped href in stderr, the returned report and the JSON file', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const logs = vi.spyOn(console, 'log').mockImplementation(() => {});
    const encoded = mixedPercent(profile.location);
    const ordinary = encodeURIComponent(profile.location);
    expect(encoded !== ordinary && encoded !== ordinary.replace(/%[\dA-F]{2}/g, (escape) => escape.toLowerCase())).toBe(true);
    const options = await fixture({
      'room/index.html': html(roomRoute, `<a href="/absent/${encoded}/tail">Synthetic link</a>`),
      [`_astro/${encoded}.js`]: 'export {};',
    });
    const report = await verifySite(options);
    const stderr = errors.mock.calls.map((args) => args.join(' ')).join('\n');
    const outputs = [stderr, JSON.stringify(report), await readFile(options.output, 'utf8'), JSON.stringify(logs.mock.calls)];
    expect.soft(report.passed).toBe(false);
    expect.soft(report.failures.some(({ message }) => message === 'Private profile field: location')).toBe(true);
    expect.soft(stderr.includes('/absent/<redacted:location>/tail')).toBe(true);
    for (const output of outputs) {
      expect(containsPrivateOutput(output, [profile.location, encoded, ordinary])).toBe(false);
    }
  });

  it.each(telephoneSeparators)('detects %s in an encoded telephone and masks every verify output', async (_label, separator) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const formatted = separatedTelephone(separator);
    const encoded = mixedPercent(formatted);
    const options = await fixture({
      'room/index.html': html(roomRoute, `<a href="/absent/${encoded}/tail">Synthetic link</a>`),
      [`_astro/${encoded}.js`]: 'export {};',
    });
    const report = await verifySite(options);
    const stderr = error.mock.calls.map((args) => args.join(' ')).join('\n');
    expect.soft(report.failures.some(({ message }) => message === 'Private profile field: telephone')).toBe(true);
    expect.soft(stderr.includes('/absent/<redacted:telephone>/tail')).toBe(true);
    const outputs = [stderr, JSON.stringify(log.mock.calls), JSON.stringify(report), await readFile(options.output, 'utf8')];
    expect(outputs.some((output) => containsPrivateOutput(output, [formatted, encoded]))).toBe(false);
  });

  it.each([
    ['HTML hexadecimal, decimal and named references', 'dateOfBirth', () => {
      let index = 0;
      return [...profile.dateOfBirth].map((char) => char === '/' ? '&sol;'
        : index++ % 2 ? `&#x${char.codePointAt(0)!.toString(16)};` : `&#${char.codePointAt(0)};`).join('');
    }, 'html'],
    ['JS Unicode and hexadecimal escapes', 'telephone', () => [...profile.telephone].map((char, index) => {
      const hex = char.codePointAt(0)!.toString(16);
      return index % 3 === 0 ? `\\u00${hex}` : index % 3 === 1 ? `\\u{${hex}}` : `\\x${hex}`;
    }).join(''), 'js'],
    ['double percent-encoding', 'location', () => '%2541%25CC%258A' + encodeURIComponent(encodeURIComponent(profile.location.slice(1))), 'html'],
    ['NBSP and punctuation in a phone', 'phone', () => '+999&nbsp;701 486.203', 'html'],
  ] as const)('finds the field in %s', async (_description, field, makeValue, kind) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fixtureValue = makeValue();
    const entries = kind === 'js' ? { '_astro/app.js': `const test = "${fixtureValue}";` }
      : { 'room/index.html': html(roomRoute, `<p>${fixtureValue}</p>`) };
    const report = await verifySite(await fixture(entries));
    expect(report.failures.some(({ message }) => message === `Private profile field: ${field}`)).toBe(true);
  });

  it('does not report private content only in the non-room HTML', async () => {
    const options = await fixture({
      'about/index.html': html('/about/', `<p>${mixedPercent(profile.location)}</p>`),
    });
    const report = await verifySite(options);
    expect(report.passed).toBe(true);
  });

  it('rejects renderer and private data reached through inline module imports', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const report = await verifySite(await fixture({
      'index.html': html('/', '<script type="module">import "/_astro/app.js";</script>'),
      'room/index.html': html(roomRoute, '<script type="module">export { field } from "./private.js";</script>'),
      'room/private.js': `export const field = ${JSON.stringify(profile.telephone)};`,
    }));
    expect.soft(report.failures.some(({ page, message }) => page === '/' && /Three\.js/.test(message))).toBe(true);
    expect(report.failures.some(({ message }) => message === 'Private profile field: telephone')).toBe(true);
  });

  it('rejects an inline renderer marker on a 2D page without an import', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const report = await verifySite(await fixture({
      'index.html': html('/', '<script>const marker = "WebGLRenderer";</script>'),
    }));
    expect(report.failures.some(({ page, message }) => page === '/' && /Three\.js.*inline/.test(message))).toBe(true);
  });

  it('follows harmless inline dynamic imports and ignores non-JS bodies for the graph', async () => {
    const entries = {
      'index.html': html('/', '<script type="module">import("./_astro/shared.js");</script>'
        + '<script type="application/ld+json">"import(\'/_astro/app.js\') WebGLRenderer"</script>'),
      '_astro/shared.js': 'const shared = true;',
    };
    const options = await fixture(entries);
    expect(jsReach(options.directory, '/', readFileSync)).toEqual(new Set(['_astro/shared.js']));
    expect((await verifySite(options)).passed).toBe(true);
  });

  it('applies the same script type filter to external and inline JavaScript', async () => {
    const options = await fixture({
      'index.html': html('/', '<script type="application/ld+json" src="/_astro/app.js"></script>'
        + '<script type="application/json" src="/_astro/not-a-script.js"></script>'
        + '<script type="text/javascript; charset=utf-8" src="/_astro/home.js"></script>'),
      '_astro/not-a-script.js': 'import "/_astro/app.js";',
    });
    expect(jsReach(options.directory, '/', readFileSync)).toEqual(new Set(['_astro/home.js', '_astro/shared.js']));
    expect((await verifySite(options)).passed).toBe(true);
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

type LighthousePage = { route: string; medianPerformance: number; minimumAccessibility: number; passed: boolean; runs: { report: string; fetchedAt: string; lighthouseVersion: string; scores: Record<string, number> }[] };

async function qaFixture() {
  const { directory } = await fixture();
  const workspace = dirname(directory);
  const artifacts = join(workspace, 'artifacts');
  const manifest = await artifactManifest(directory);
  const origin = 'http://127.0.0.1:4323';
  const write = async (file: string, value: unknown) => {
    const target = join(workspace, file);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, JSON.stringify(value));
  };
  await write('artifacts/site-verification.json', { passed: true, artifact: manifest });
  const projects = ['desktop-chromium', 'mobile-chromium', 'release-chromium'];
  await write('artifacts/playwright.json', { stats: { expected: 3 }, suites: [{ specs: [{
    tests: projects.map((projectName) => ({ projectName, results: [{ status: 'passed' }] })),
  }] }] });
  await write('dist-e2e/proof.txt', 'hooks-fixture');
  const hooks = await artifactManifest(join(workspace, 'dist-e2e'));
  const bindBrowser = (releaseArtifactDigest: string) => write('artifacts/browser-build.json', {
    schemaVersion: 2, releaseArtifactDigest, hooksArtifactDigest: hooks.digest, filteredRun: false,
  });
  await bindBrowser(manifest.digest);
  await write('artifacts/vitest.json', { success: true });
  const pages: LighthousePage[] = [];
  for (const [name, route] of LIGHTHOUSE_PAGES) {
    const runs = [];
    for (let index = 1; index <= LIGHTHOUSE_RUNS; index++) {
      const report = `artifacts/lighthouse/${name}-${index}.report.json`;
      const metadata = { fetchTime: '2075-01-02T03:04:00.000Z', lighthouseVersion: '13.5.0' };
      await write(report, { requestedUrl: origin + route, finalUrl: origin + route, ...metadata,
        categories: { performance: { score: 0.98 }, accessibility: { score: 1 } } });
      runs.push({ report, fetchedAt: metadata.fetchTime, lighthouseVersion: metadata.lighthouseVersion,
        scores: { performance: 98, accessibility: 100 } });
    }
    pages.push({ route, runs, medianPerformance: 98, minimumAccessibility: 100, passed: true });
  }
  const preload = join(workspace, 'mock-profile.mjs');
  const moduleSource = `export const profile = ${JSON.stringify(profile)};`;
  await writeFile(preload, `import childProcess from 'node:child_process';
    import { registerHooks, syncBuiltinESMExports } from 'node:module';
    childProcess.execFileSync = (command, args) => {
      if (command !== 'git') throw new Error('Unexpected fixture subprocess');
      return { 'rev-parse': 'fixture-commit', branch: 'fixture-branch', status: '' }[args[0]];
    };
    syncBuiltinESMExports();
    registerHooks({load(url, context, next) {
      if (url.endsWith('/src/data/portfolio.ts')) {
        return {format: 'module', shortCircuit: true, source: ${JSON.stringify(moduleSource)}};
      }
      return next(url, context);
    }});`);
  const run = async (summary = pages, artifactDigest = manifest.digest) => {
    await write('artifacts/lighthouse-summary.json', { pages: summary, artifactDigest, artifactMatches: true, origin, passed: true });
    const stdoutPath = join(workspace, 'qa-stdout');
    const stderrPath = join(workspace, 'qa-stderr');
    const stdout = openSync(stdoutPath, 'w');
    const stderr = openSync(stderrPath, 'w');
    let child;
    try {
      child = spawnSync(process.execPath, ['--import', preload, resolve('scripts/qa-report.mjs')], {
        cwd: workspace,
        env: {
          ...process.env,
          QA_CHECK_STATUS: 'success', QA_UNIT_STATUS: 'success', QA_BUILD_STATUS: 'success',
        },
        stdio: ['ignore', stdout, stderr],
      });
    } finally {
      closeSync(stdout);
      closeSync(stderr);
    }
    const json = await readFile(join(artifacts, 'qa-report.json'), 'utf8').catch(() => {
      throw new Error(`QA fixture produced no report (status ${child.status}, ${child.error?.code ?? child.signal ?? 'no subprocess error'})`);
    });
    return { status: child.status, json, stdout: readFileSync(stdoutPath, 'utf8'), stderr: readFileSync(stderrPath, 'utf8') };
  };
  return { pages, run, write, workspace, manifest, bindBrowser };
}

describe('QA report Lighthouse coverage', () => {
  it('accepts nine reports for the configured routes and keeps the digest check', async () => {
    const { run, pages } = await qaFixture();
    expect((await run()).status).toBe(0);
    expect((await run(pages, 'stale-digest')).status).toBe(1);
  });

  it.each(['repeated home', 'missing room', 'extra route', 'duplicated path', 'mismatching URL', 'wrong origin', 'URL only', 'raw scores changed', 'runtime error', 'stale hooks digest'] as const)
    ('rejects %s', async (scenario) => {
      const { pages, run, write } = await qaFixture();
      const [home, projects, room] = pages;
      let summary = pages;
      switch (scenario) {
        case 'repeated home': summary = [home, home, home]; break;
        case 'missing room': summary = [home, projects]; break;
        case 'extra route': summary = [home, projects, { ...room, route: '/unexpected/' }]; break;
        case 'duplicated path': room.runs[1].report = room.runs[0].report; break;
        case 'wrong origin':
        case 'URL only':
        case 'raw scores changed':
        case 'runtime error': {
          const origin = scenario === 'wrong origin' ? 'https://example.invalid' : 'http://127.0.0.1:4323';
          const url = origin + '/room/';
          const raw = { requestedUrl: url, finalUrl: url, fetchTime: room.runs[0].fetchedAt,
            lighthouseVersion: room.runs[0].lighthouseVersion, ...(scenario === 'URL only' ? {} : {
            categories: { performance: { score: scenario === 'raw scores changed' ? 0.42 : 0.98 }, accessibility: { score: 1 } },
            runtimeError: scenario === 'runtime error' ? { code: 'TEST_ERROR' } : undefined,
          }) };
          await write(room.runs[0].report, raw);
          break;
        }
        case 'stale hooks digest':
          await write('dist-e2e/proof.txt', 'changed');
          break;
        case 'mismatching URL':
          await write(room.runs[0].report, { requestedUrl: 'http://127.0.0.1:4323/', finalUrl: 'http://127.0.0.1:4323/room/' });
          break;
      }
      expect((await run(summary)).status).toBe(1);
    });

  it.each(telephoneSeparators)('redacts encoded manifest paths and copied evidence strings in the QA JSON and process output (%s)', async (_label, separator) => {
    const { run, write, workspace, pages, bindBrowser } = await qaFixture();
    const encoded = mixedPercent(profile.location);
    const formatted = separatedTelephone(separator);
    const encodedTelephone = mixedPercent(formatted);
    await write(`dist/_astro/${encoded}.js`, 'synthetic');
    await write(`dist/_astro/${encodedTelephone}.js`, 'synthetic');
    const manifest = await artifactManifest(join(workspace, 'dist'));
    await write('artifacts/site-verification.json', {
      passed: true, artifact: manifest, failures: [{ page: `/copy/${encoded}/`, message: encodedTelephone }],
    });
    await bindBrowser(manifest.digest);
    const { status, json, stdout, stderr } = await run(pages, manifest.digest);
    expect.soft(status).toBe(0);
    expect.soft(json.includes('<redacted:location>')).toBe(true);
    expect.soft(json.includes('<redacted:telephone>')).toBe(true);
    for (const output of [stdout, stderr, json]) {
      expect(containsPrivateOutput(output, [profile.location, encoded, formatted, encodedTelephone])).toBe(false);
    }
  });
});
