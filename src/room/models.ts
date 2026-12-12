const assets = import.meta.glob<string>('./models/*.glb', { query: '?url', import: 'default', eager: true });

export function modelUrlsFromGlob(files: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(files).map(([path, url]) => [path.slice('./models/'.length, -'.glb'.length), url]),
  );
}

export const MODEL_URLS = modelUrlsFromGlob(assets);
