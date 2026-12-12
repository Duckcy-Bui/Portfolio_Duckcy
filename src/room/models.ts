const assets = import.meta.glob<string>('./models/*.glb', { query: '?url', import: 'default', eager: true });

export const MODEL_URLS: Record<string, string> = Object.fromEntries(
  Object.entries(assets).map(([path, url]) => [path.slice('./models/'.length, -'.glb'.length), url]),
);
