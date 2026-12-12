import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

export const SITE_ORIGIN = 'https://duckcy.me';
export const ROOM_ROUTE = '/room/';
export const LIGHTHOUSE_RUNS = 3;
export const LIGHTHOUSE_PAGES = [
  ['home', '/', 90, 95],
  ['projects', '/projects/', 90, 95],
  ['room', ROOM_ROUTE, 75, 95],
];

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

export function inlineScripts(document) {
  return Array.from(document.querySelectorAll('script:not([src])')).flatMap((script) => {
    const type = (script.getAttribute('type') ?? '').split(';')[0].trim().toLowerCase();
    const javascript = /^(?:|module|(?:application|text)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript))$/;
    return javascript.test(type) ? [script.textContent] : [];
  });
}

export function jsReach(distDir, htmlRoute, readFile, document) {
  const url = new URL(htmlRoute, SITE_ORIGIN);
  const path = localPath(url);
  if (path === null) throw new Error('Invalid local HTML route');
  const htmlPath = url.pathname.endsWith('/') ? `${path ? `${path}/` : ''}index.html` : path;
  const html = document ?? JSDOM.fragment(String(readFile(resolve(distDir, htmlPath))));
  const pending = [...html.querySelectorAll('script[src], link[rel~="modulepreload"][href]')]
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

function scanViews(text, onEncodedToken, limits = [2, 3, 1], entityCache = new Map()) {
  const views = new Set();
  const visited = new Map();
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

    const decoders = [
      (value) => decodeEntities(value, entityCache),
      (value) => {
        if (onEncodedToken && /%[\da-f]{2}/i.test(value)) {
          for (const token of value.match(/[^\s"'<>\x60]+/g) ?? []) {
            if (/%[\da-f]{2}/i.test(token)) onEncodedToken(token, remaining);
          }
        }
        return decodePercent(value);
      },
      decodeJavaScript,
    ];
    for (const [index, decode] of decoders.entries()) {
      if (remaining[index] === 0) continue;
      const next = decode(current);
      if (next === current) continue;
      const rest = [...remaining];
      rest[index]--;
      visit(next, rest);
    }
  };
  visit(text, limits);
  return views;
}

export function normalizeForScan(text) {
  return [...scanViews(text)];
}

const phoneDigits = (value) => value.replace(/[ .()+\t-]/g, '');

function prepareFields(values) {
  return Object.entries(values).flatMap(([field, value]) => {
    if (typeof value !== 'string' || !value) return [];
    const digits = phoneDigits(value.replace(invisible, '').normalize('NFKC'));
    const phone = field === 'phone' || field === 'telephone' || Array.isArray(values);
    return [{
      field, variants: new Set(unicodeViews(value)), email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
      digits: phone && /^\d{8,}$/.test(digits) ? digits : null,
    }];
  });
}

function matchingFields(text, fields) {
  const entityCache = new Map();
  const encoded = new Set();
  const views = [...scanViews(text, (token, limits) => {
    for (const view of scanViews(token, undefined, limits, entityCache)) encoded.add(view);
  }, undefined, entityCache)];
  const phoneMatches = new Set();
  if (fields.some(({ digits }) => digits)) {
    for (const view of views) {
      for (const phone of view.match(/\d[\d .()+\t-]{7,}/g) ?? []) phoneMatches.add(phoneDigits(phone));
    }
  }
  const urls = [...encoded].map((view) => view.toLowerCase());
  return fields.filter(({ variants, email, digits }) => {
    if (digits && [...phoneMatches].some((phone) => phone.includes(digits))) return true;
    for (const value of variants) {
      if (!value) continue;
      if (views.some((view) => email ? view.toLowerCase().includes(value.toLowerCase()) : view.includes(value))) return true;
      if (urls.some((url) => url.includes(value.toLowerCase()))) return true;
    }
    return false;
  }).map(({ field }) => field);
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
  const safe = text.split('/').map((part) => {
    const names = matchingFields(part, fields);
    return names.length ? marker(names) : part;
  }).join('/');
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

export function gzipBytes(buf) {
  return gzipSync(buf).byteLength;
}
