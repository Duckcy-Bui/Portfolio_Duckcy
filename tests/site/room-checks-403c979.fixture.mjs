// Bản cố định của bộ dò và bộ che tại 403c979. Chỉ dùng làm đối chứng hồi quy.
import { JSDOM } from 'jsdom';

// Giữ nguyên kết quả decoder. Dùng chung cache thuần theo entity trong corpus lớn.
const fixtureEntityText = new Map();

function decodeEntities(text, cache) {
  return text.replace(/&(?:#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[a-zA-Z][a-zA-Z0-9]*;?)/g, (entity) => {
    if (!cache.has(entity)) {
      if (!fixtureEntityText.has(entity)) fixtureEntityText.set(entity, JSDOM.fragment(entity).textContent);
      cache.set(entity, fixtureEntityText.get(entity));
    }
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
