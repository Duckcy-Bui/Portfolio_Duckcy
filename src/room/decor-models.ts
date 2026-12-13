import type { DecorParts } from './decor';
import type { DecorPlacement } from './decor-layout';
import type { DecorModelId } from './furnishing';
import { loadModels, type LoadReport } from './loader';

export async function loadDecorModels({ decor, placements, urls, signal, onChange }: {
  decor: DecorParts;
  placements: readonly DecorPlacement[];
  urls: Readonly<Partial<Record<DecorModelId, string>>>;
  signal: AbortSignal;
  onChange: () => void;
}): Promise<LoadReport> {
  const report: LoadReport = { loaded: [], failed: [] };
  const ids = new Set(placements.filter(({ id }) => decor.roots.has(id)).map(({ model }) => model));
  // Giới hạn hàng đợi để từng mẫu có thể lên hình ngay sau khi giải mã.
  for (const id of ids) {
    if (signal.aborted) break;
    const url = urls[id];
    if (!url) continue;
    const result = await loadModels([id], { [id]: url }, {
      signal,
      onProgress() {},
      onModel: (_id, model) => decor.replaceModel(id, model),
    });
    report.loaded.push(...result.loaded);
    report.failed.push(...result.failed);
    if (!signal.aborted && result.loaded.length) onChange();
  }
  return report;
}
