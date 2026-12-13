import { isDecorModelId } from './decor-layout';
import type { DecorModelId } from './furnishing';

const assets = import.meta.glob<string>('./models/*.glb', { query: '?url', import: 'default', eager: true });
const decorAssets = import.meta.glob<string>('./models/decor/decor-*.glb', { query: '?url', import: 'default', eager: true });

export function modelUrlsFromGlob(files: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(files).map(([path, url]) => [path.slice('./models/'.length, -'.glb'.length), url]),
  );
}

export const MODEL_URLS = modelUrlsFromGlob(assets);

export function decorModelUrlsFromGlob(files: Record<string, string>): Partial<Record<DecorModelId, string>> {
  const urls: Partial<Record<DecorModelId, string>> = {};
  for (const [path, url] of Object.entries(files)) {
    const id = path.match(/^\.\/models\/decor\/decor-([^/]+)\.glb$/)?.[1];
    if (id && isDecorModelId(id)) urls[id] = url;
  }
  return urls;
}

export const DECOR_MODEL_URLS: Readonly<Partial<Record<DecorModelId, string>>> = decorModelUrlsFromGlob(decorAssets);
