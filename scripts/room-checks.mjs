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

export function jsReach(distDir, htmlRoute, readFile) {
  const url = new URL(htmlRoute, SITE_ORIGIN);
  const path = localPath(url);
  if (path === null) throw new Error('Invalid local HTML route');
  const htmlPath = url.pathname.endsWith('/') ? `${path ? `${path}/` : ''}index.html` : path;
  const html = JSDOM.fragment(String(readFile(resolve(distDir, htmlPath))));
  const pending = [...html.querySelectorAll('script[src], link[rel~="modulepreload"][href]')]
    .map((element) => localScript(element.getAttribute(element.tagName === 'SCRIPT' ? 'src' : 'href'), url))
    .filter(Boolean);
  const seen = new Set();
  while (pending.length) {
    const path = pending.pop();
    if (seen.has(path)) continue;
    seen.add(path);
    const source = String(readFile(resolve(distDir, path)));
    const base = new URL(`/${path.split('/').map(encodeURIComponent).join('/')}`, SITE_ORIGIN);
    // Chỉ theo import thật để chuỗi minh họa và chú thích không thêm cạnh vào đồ thị.
    for (const reference of importedScripts(path, source)) {
      if (!/^(?:\.{1,2}\/|\/|https?:\/\/)/i.test(reference)) continue;
      const target = localScript(reference, base);
      if (target && !seen.has(target)) pending.push(target);
    }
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

function privateForms(value) {
  if (!value) return [];
  const encoded = [encodeURI(value), encodeURIComponent(value)];
  return [...new Set([value, ...encoded, ...encoded.map((form) => form.replace(/%[A-F0-9]{2}/g, (part) => part.toLowerCase()))])];
}

export function findPrivate(texts, values) {
  return values.flatMap((value, index) => {
    const forms = privateForms(value);
    return texts.some((text) => forms.some((form) => text.includes(form))) ? [String(index)] : [];
  });
}

export function redactPrivate(text, values) {
  const forms = values.flatMap(privateForms).sort((a, b) => b.length - a.length);
  return forms.reduce((safe, form) => safe.replaceAll(form, '[redacted]'), text);
}

export function glbBudget(files, { total }) {
  const size = files.reduce((sum, { path, bytes }) => sum + (/\.glb$/i.test(path) ? bytes : 0), 0);
  return size > total ? [`GLB total is ${size} bytes (limit ${total})`] : [];
}

export function gzipBytes(buf) {
  return gzipSync(buf).byteLength;
}
