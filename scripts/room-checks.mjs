import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { JSDOM } from 'jsdom';
import ts from 'typescript';
import { DECOR_LAYOUT } from '../src/room/decor-layout.ts';

export const SITE_ORIGIN = 'https://duckcy.me';
export const ROOM_ROUTE = '/room/';
export const LIGHTHOUSE_RUNS = 3;
export const LIGHTHOUSE_ORIGIN = 'http://127.0.0.1:4323';
export const LIGHTHOUSE_PAGES = [
  ['home', '/', 90, 95],
  ['projects', '/projects/', 90, 95],
  ['room', ROOM_ROUTE, 75, 95],
];

export function lighthouseScores(report) {
  const entries = Object.entries(report?.categories ?? {});
  if (report?.runtimeError || !entries.every(([, item]) =>
    Number.isFinite(item?.score) && item.score >= 0 && item.score <= 1)) return null;
  const scores = Object.fromEntries(entries.map(([name, item]) => [name, Math.round(item.score * 100)]));
  return Number.isInteger(scores.performance) && Number.isInteger(scores.accessibility) ? scores : null;
}

function localPath(url) {
  if (url.origin !== SITE_ORIGIN) return null;
  const path = decodeURIComponent(url.pathname.slice(1));
  const parts = path.split('/');
  if (path.includes('\\') || path.includes('\0') || parts.some((part) => part === '.' || part === '..')) return null;
  return parts.filter(Boolean).join('/');
}

function localScript(reference, base) {
  if (!reference?.trim()) return null;
  try {
    const path = localPath(new URL(reference, base));
    return path && /\.(?:js|mjs)$/i.test(path) ? path : null;
  } catch {
    return null;
  }
}

function importedScripts(path, source) {
  const imports = [];
  const parsed = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const visit = (node) => {
    const specifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier
      : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments[0] : undefined;
    if (specifier && ts.isStringLiteralLike(specifier)) imports.push(specifier.text);
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  return imports;
}

function isJavaScript(script) {
  const type = (script.getAttribute('type') ?? '').split(';')[0].trim().toLowerCase();
  return /^(?:|module|(?:application|text)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript))$/.test(type);
}

export function inlineScripts(document) {
  return Array.from(document.querySelectorAll('script:not([src])')).filter(isJavaScript).map((script) => script.textContent);
}

export function jsReach(distDir, htmlRoute, readFile, document) {
  const url = new URL(htmlRoute, SITE_ORIGIN);
  const path = localPath(url);
  if (path === null) throw new Error('Invalid local HTML route');
  const htmlPath = url.pathname.endsWith('/') ? `${path ? `${path}/` : ''}index.html` : path;
  const html = document ?? JSDOM.fragment(String(readFile(resolve(distDir, htmlPath))));
  const pending = [...html.querySelectorAll('script[src], link[rel~="modulepreload"][href]')]
    .filter((element) => element.tagName !== 'SCRIPT' || isJavaScript(element))
    .map((element) => localScript(element.getAttribute(element.tagName === 'SCRIPT' ? 'src' : 'href'), url))
    .filter(Boolean);
  const seen = new Set();
  const enqueueImports = (path, source, base) => {
    // Chỉ theo import thật để chuỗi minh họa và chú thích không thêm cạnh vào đồ thị.
    for (const reference of importedScripts(path, source)) {
      if (!/^(?:\.{1,2}\/|\/|https?:\/\/)/i.test(reference)) continue;
      const target = localScript(reference, base);
      if (target && !seen.has(target)) pending.push(target);
    }
  };
  for (const source of inlineScripts(html)) enqueueImports(htmlPath, source, url);
  while (pending.length) {
    const path = pending.pop();
    if (seen.has(path)) continue;
    seen.add(path);
    const source = String(readFile(resolve(distDir, path)));
    const base = new URL(`/${path.split('/').map(encodeURIComponent).join('/')}`, SITE_ORIGIN);
    enqueueImports(path, source, base);
  }
  return seen;
}

export function roomOnlyFiles(reachByRoute) {
  const room = new Set(reachByRoute.get(ROOM_ROUTE));
  for (const [route, files] of reachByRoute) {
    if (route !== ROOM_ROUTE) for (const file of files) room.delete(file);
  }
  return room;
}

function decodeEntities(text, cache) {
  return text.replace(/&(?:#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[a-zA-Z][a-zA-Z0-9]*;?)/g, (entity) => {
    if (entity.startsWith('&#')) {
      const hex = entity[2].toLowerCase() === 'x';
      const point = Number.parseInt(entity.slice(hex ? 3 : 2), hex ? 16 : 10);
      if (point === 0 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) return '\ufffd';
      // Giữ ánh xạ HTML đặc biệt của các mã điều khiển C1.
      if (point < 0x80 || point > 0x9f) return String.fromCodePoint(point);
    }
    if (!cache.has(entity)) cache.set(entity, JSDOM.fragment(entity).textContent);
    return cache.get(entity);
  });
}

function decodePercent(text) {
  return text.replace(/(?:%[\da-f]{2})+/gi, (escaped) => Buffer.from(escaped.replaceAll('%', ''), 'hex').toString('utf8'));
}

function decodeJavaScript(text) {
  return text.replace(/\\(?:u\{([\da-f]{1,6})\}|u([\da-f]{4})|x([\da-f]{2}))/gi, (escape, point, wide, byte) => {
    const code = parseInt(point ?? wide ?? byte, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : escape;
  });
}

const invisible = /[\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu;
const unicodeViews = (text) => [
  text,
  text.replace(invisible, '').normalize('NFKC'),
  text.replace(invisible, '').replaceAll('\u00a0', '').normalize('NFKC'),
];

function scanViews(text) {
  const views = new Set();
  const visited = new Map();
  const entityCache = new Map();
  const decoders = [(value) => decodeEntities(value, entityCache), decodePercent, decodeJavaScript];
  const visit = (current, remaining) => {
    const key = remaining.join(',');
    if (!visited.has(key)) visited.set(key, new Set());
    const seen = visited.get(key);
    if (seen.has(current)) return;
    seen.add(current);
    for (const view of unicodeViews(current)) {
      views.add(view);
      if (view !== current) visit(view, remaining);
    }

    for (const [index, decode] of decoders.entries()) {
      if (remaining[index] === 0) continue;
      const next = decode(current);
      if (next === current) continue;
      const rest = [...remaining];
      rest[index]--;
      visit(next, rest);
    }
  };
  visit(text, [2, 3, 1]);
  return views;
}

export function normalizeForScan(text) {
  return [...scanViews(text)];
}

// Chấp nhận các dấu phân cách dạng khoảng trắng nhưng giữ LF và CR làm ranh giới.
const digitLikeRun = /[\p{Nd}\p{Pd}\p{Zs}\p{Zl}\p{Zp}\p{Cf}\p{Pc}\t\v\f\u0085()+./·•−‐‑‒–—―﹣－]+/gu;
const decimalDigit = /\p{Nd}/u;
const asciiDigits = new Map();

function asciiDigit(digit) {
  if (digit >= '0' && digit <= '9') return digit;
  if (!asciiDigits.has(digit)) {
    const point = digit.codePointAt(0);
    let zero = point;
    // Các khối Nd xếp chữ số theo thứ tự 0–9, kể cả những khối liền nhau.
    while (decimalDigit.test(String.fromCodePoint(zero - 1))) zero--;
    asciiDigits.set(digit, String((point - zero) % 10));
  }
  return asciiDigits.get(digit);
}

export function digitStreams(view) {
  return (view.normalize('NFKC').match(digitLikeRun) ?? []).flatMap((run) => {
    const digits = run.match(/\p{Nd}/gu);
    return digits?.length >= 6 ? [digits.map(asciiDigit).join('')] : [];
  });
}

function comparableText(text) {
  return text.replace(/[\p{Zs}\p{Cf}]+/gu, ' ').replace(/\p{Pd}/gu, '-').toLowerCase();
}

const words = (text) => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{Nd}]+/gu) ?? [];
const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function dateVariants(value) {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (!match) return [];
  const [, day, month, year] = match;
  const d = Number(day), m = Number(month);
  if (d < 1 || d > 31 || m < 1 || m > 12) return [];
  const dd = String(d).padStart(2, '0'), mm = String(m).padStart(2, '0');
  const monthName = months[m - 1];
  const numeric = [dd + '/' + mm + '/' + year, d + '/' + m + '/' + year,
    year + '-' + mm + '-' + dd, dd + '-' + mm + '-' + year];
  const named = [monthName, monthName.slice(0, 3)].flatMap((name) =>
    [String(d), dd].flatMap((part) => [part + ' ' + name + ' ' + year, part + '-' + name + '-' + year]));
  return [...numeric, ...named, d + ' tháng ' + m + ' năm ' + year];
}

export function documentStrings(document) {
  const text = document.documentElement.textContent;
  const values = [text, text.replace(/\s+/gu, ' ')];
  for (const element of document.querySelectorAll('*')) {
    for (const { value } of element.attributes) values.push(value);
  }
  return values;
}

export function jsonStrings(value) {
  const strings = [];
  const pending = [value];
  while (pending.length) {
    const item = pending.pop();
    if (typeof item === 'string' || (typeof item === 'number' && Number.isFinite(item))) strings.push(String(item));
    else if (item && typeof item === 'object') {
      if (Array.isArray(item)) for (const entry of item) pending.push(entry);
      else for (const [key, entry] of Object.entries(item)) pending.push(key, entry);
    }
  }
  return strings;
}

// Quét trên JSON đã xác thực cú pháp để giữ các thành viên có khóa trùng nhau.
export function jsonTokenStrings(source) {
  const strings = [];
  const tokenStart = /["\d-]/g;
  const stringBoundary = /["\\]/g;
  const numberToken = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  for (let start; (start = tokenStart.exec(source));) {
    if (start[0] === '"') {
      stringBoundary.lastIndex = tokenStart.lastIndex;
      let boundary = stringBoundary.exec(source);
      while (boundary?.[0] === '\\') {
        stringBoundary.lastIndex++;
        boundary = stringBoundary.exec(source);
      }
      if (!boundary) throw new Error('Invalid JSON string token.');
      tokenStart.lastIndex = stringBoundary.lastIndex;
      strings.push(JSON.parse(source.slice(start.index, tokenStart.lastIndex)));
    } else {
      numberToken.lastIndex = start.index;
      const token = numberToken.exec(source);
      if (!token) throw new Error('Invalid JSON number token.');
      tokenStart.lastIndex = numberToken.lastIndex;
      const raw = token[0];
      // Number có thể làm tròn chữ số hoặc trả về Infinity cho token JSON hợp lệ.
      strings.push(raw);
      const value = Number(raw);
      if (Number.isFinite(value) && String(value) !== raw) strings.push(String(value));
    }
  }
  return strings;
}

export function staticJavaScriptStrings(source) {
  const parsed = ts.createSourceFile('inspection.js', source, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const strings = [];
  const folded = new WeakMap();
  const visit = (node) => {
    ts.forEachChild(node, visit);
    if (ts.isStringLiteralLike(node)) folded.set(node, node.text);
    else if (ts.isParenthesizedExpression(node)) folded.set(node, folded.get(node.expression));
    else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = folded.get(node.left), right = folded.get(node.right);
      if (left !== undefined && right !== undefined) {
        const value = left + right;
        folded.set(node, value);
        strings.push(value);
      }
    }
  };
  visit(parsed);
  return strings;
}

function prepareFields(values) {
  return Object.entries(values).flatMap(([field, value]) => {
    if (typeof value !== 'string' || !value) return [];
    const normalized = value.normalize('NFKC');
    const runs = normalized.match(digitLikeRun);
    return [{
      field,
      variants: new Set([...unicodeViews(value), ...dateVariants(normalized)].map(comparableText).filter(Boolean)),
      address: field === 'location' ? words(value) : [],
      digits: runs?.[0] === normalized ? digitStreams(normalized)[0] : undefined,
    }];
  });
}

function matchingDigitFields(streams, fields) {
  return fields.filter(({ digits }) => digits && streams.some((stream) => stream.includes(digits)));
}

function matchingFields(text, fields) {
  const views = [...scanViews(text)];
  const digits = fields.some(({ digits }) => digits) ? matchingDigitFields(views.flatMap(digitStreams), fields) : [];
  const comparable = [...new Set(views.map(comparableText))];
  return fields.filter((field) => digits.includes(field)
    || [...field.variants].some((value) => comparable.some((view) => view.includes(value)))
    || (field.address.length > 1 && comparable.some((view) => view.includes(field.address[0])
      && (' ' + words(view).join(' ') + ' ').includes(' ' + field.address.join(' ') + ' ')))).map(({ field }) => field);
}

export function findPrivate(texts, values) {
  const fields = prepareFields(values);
  const matched = new Set();
  for (const text of texts) {
    for (const field of matchingFields(text, fields)) matched.add(field);
  }
  return fields.map(({ field }) => field).filter((field) => matched.has(field));
}

export function redactDiagnostic(text, values) {
  const fields = prepareFields(values);
  const matched = matchingFields(text, fields);
  if (!matched.length) return text;
  const marker = (names) => names.map((name) => '<redacted:' + name + '>').join('');
  const safe = (text.includes('/') || /\.[a-z][a-z0-9]*$/i.test(text))
    ? text.split('/').map((part) => {
      const names = matchingFields(part, fields);
      return names.length ? marker(names) : part;
    }).join('/')
    : text.replace(digitLikeRun, (run) => {
      const names = matchingDigitFields(digitStreams(run), fields).map(({ field }) => field);
      return names.length ? marker(names) : run;
    });
  if (!matchingFields(safe, fields).length) return safe;
  // Khi giá trị bắc qua dấu gạch chéo, thay cả đích thay vì giữ một phần đã giải mã.
  const prefix = text.slice(0, text.indexOf(': ') + 2);
  return prefix.endsWith(': ') && !matchingFields(prefix, fields).length ? prefix + marker(matched) : marker(matched);
}

export function redactReport(value, values) {
  if (Array.isArray(value)) return value.map((item) => redactReport(item, values));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      redactDiagnostic(key, values), redactReport(item, values),
    ]));
  }
  if (typeof value === 'string') return redactDiagnostic(value, values);
  if (typeof value === 'number') {
    const text = String(value);
    const redacted = redactDiagnostic(text, values);
    return redacted === text ? value : redacted;
  }
  return value;
}

export function glbBudget(files, { total }) {
  const size = files.reduce((sum, { path, bytes }) => sum + (/\.glb$/i.test(path) ? bytes : 0), 0);
  return size > total ? [`GLB total is ${size} bytes (limit ${total})`] : [];
}

const decorPlacements = new Map();
for (const { model } of DECOR_LAYOUT) {
  decorPlacements.set(model, (decorPlacements.get(model) ?? 0) + 1);
}

/** @param {readonly { id: import('../src/room/furnishing.ts').DecorModelId; triangles: number }[]} models */
export function decorTriangleBudget(models) {
  const limit = 4_700;
  const triangles = models.reduce((sum, model) => sum + model.triangles * (decorPlacements.get(model.id) ?? 0), 0);
  return triangles > limit ? [`Decor triangle total is ${triangles} (limit ${limit}).`] : [];
}

export function gzipBytes(buf) {
  return gzipSync(buf).byteLength;
}
