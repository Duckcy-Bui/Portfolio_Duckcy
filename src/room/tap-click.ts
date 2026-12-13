// A selection made on pointerup can put a link under the pointer before click.
export function createTapClickGuard(doc: Document) {
  const clickWindowMs = 400;
  let clear = () => {};
  return {
    arm(pointer: PointerEvent) {
      const { pointerId, pointerType, clientX, clientY } = pointer;
      const win = doc.defaultView;
      if (!win || (pointerType !== 'touch' && pointerType !== 'pen')) return;
      clear();
      const expiresAt = win.performance.now() + clickWindowMs;

      const onClick = (event: MouseEvent) => {
        if (win.performance.now() >= expiresAt) {
          clear();
          return;
        }
        const click = event as PointerEvent & { sourceCapabilities?: { firesTouchEvents: boolean } };
        if (!click.detail || Math.hypot(click.clientX - clientX, click.clientY - clientY) > 5) return;
        const samePointer = click.pointerType
          ? click.pointerType === pointerType && click.pointerId === pointerId
          : pointerType === 'touch' && click.sourceCapabilities?.firesTouchEvents;
        if (!samePointer) return;
        click.preventDefault();
        click.stopImmediatePropagation();
        clear();
      };
      const onDown = (event: PointerEvent) => {
        if (event.pointerType === pointerType) clear();
      };
      const timer = win.setTimeout(() => clear(), clickWindowMs);
      clear = () => {
        win.clearTimeout(timer);
        doc.removeEventListener('click', onClick, true);
        doc.removeEventListener('pointerdown', onDown, true);
        clear = () => {};
      };
      doc.addEventListener('click', onClick, true);
      doc.addEventListener('pointerdown', onDown, true);
    },
    dispose() { clear(); },
  };
}
