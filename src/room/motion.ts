const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function isReduced(doc: Document | undefined, media: MediaQueryList | undefined): boolean {
  return media?.matches === true || doc?.documentElement.dataset.motionPreference === 'paused';
}

export function motionReduced(
  doc: Document = globalThis.document,
  win: Window = doc?.defaultView ?? globalThis.window,
): boolean {
  return isReduced(doc, win?.matchMedia?.(REDUCED_MOTION_QUERY));
}

export function onMotionChange(
  cb: (reduced: boolean) => void,
  doc: Document = globalThis.document,
  win: Window = doc?.defaultView ?? globalThis.window,
): () => void {
  const media = win?.matchMedia?.(REDUCED_MOTION_QUERY);
  const notify = () => cb(isReduced(doc, media));
  const observer = doc?.documentElement && typeof MutationObserver === 'function'
    ? new MutationObserver(notify)
    : undefined;

  observer?.observe(doc.documentElement, {
    attributes: true,
    attributeFilter: ['data-motion-preference', 'data-motion-state'],
  });
  media?.addEventListener?.('change', notify);

  return () => {
    observer?.disconnect();
    media?.removeEventListener?.('change', notify);
  };
}
