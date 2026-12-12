import { createPanel, type PanelCloseReason } from './panel';
import type { RoomId } from './house';
import type { PanelContent } from './types';

interface ListHooks {
  onActivate(id: string): void;
  onFocus(id: string): void;
  onBlur(): void;
}

export type SelectionSource = 'list' | 'scene';

interface SceneHooks extends Omit<ListHooks, 'onActivate'> {
  onActivate(id: string, source: SelectionSource): void;
  onClose(reason: PanelCloseReason): void;
}

export function bindList(list: HTMLElement, hooks: ListHooks): () => void {
  const idFromTarget = (target: EventTarget | null) => {
    const button = target instanceof Element ? target.closest<HTMLButtonElement>('button[data-room-id]') : null;
    return button && !button.disabled && list.contains(button) ? button.dataset.roomId : undefined;
  };
  const activate = (event: MouseEvent) => {
    const id = idFromTarget(event.target);
    if (id) hooks.onActivate(id);
  };
  const focus = (event: FocusEvent) => {
    const id = idFromTarget(event.target);
    if (id) hooks.onFocus(id);
  };
  const blur = (event: FocusEvent) => {
    if (idFromTarget(event.target) && !idFromTarget(event.relatedTarget)) hooks.onBlur();
  };

  // Nút HTML tự chuyển Enter và Space thành click.
  list.addEventListener('click', activate);
  list.addEventListener('focusin', focus);
  list.addEventListener('focusout', blur);
  return () => {
    list.removeEventListener('click', activate);
    list.removeEventListener('focusin', focus);
    list.removeEventListener('focusout', blur);
  };
}

export function bindRoomUi(root: HTMLElement, content: Record<string, PanelContent>) {
  let scene: SceneHooks | undefined;
  const panel = createPanel(root, content, { onClose: (reason) => scene?.onClose(reason) });
  const stage = root.querySelector<HTMLElement>('#room-stage');
  const list = root.querySelector<HTMLElement>('#room-list');
  const roomNav = root.querySelector<HTMLElement>('#room-chips');
  const roomButtons = roomNav?.querySelectorAll<HTMLButtonElement>('button[data-room]');
  const roomHandlers = new Set<(room: RoomId) => void>();
  const activateRoom = (event: MouseEvent) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button[data-room]') : null;
    if (!button || button.disabled || !roomNav?.contains(button)) return;
    const room = button.dataset.room as RoomId;
    for (const handler of roomHandlers) handler(room);
  };
  roomNav?.addEventListener('click', activateRoom);
  const buttons = new Map<string, HTMLButtonElement>();
  list?.querySelectorAll<HTMLButtonElement>('button[data-room-id]').forEach((button) => {
    const id = button.dataset.roomId;
    if (id && Object.hasOwn(content, id)) {
      buttons.set(id, button);
      button.disabled = false;
    }
  });
  const open = (id: string, source: SelectionSource = 'scene') => {
    if (!Object.hasOwn(content, id)) return;
    if (panel.selected() === id) {
      if (!scene) panel.present(id);
      return;
    }
    panel.close('replace');
    const button = buttons.get(id);
    panel.prepare(id, source === 'list' ? button : stage ?? undefined, button);
    if (scene) scene.onActivate(id, source);
    else panel.present(id);
  };
  const unbind = list && bindList(list, {
    onActivate: (id) => open(id, 'list'),
    onFocus: (id) => scene?.onFocus(id),
    onBlur: () => scene?.onBlur(),
  });
  return {
    open,
    present: panel.present,
    close: panel.close,
    isOpen: panel.isOpen,
    hasSelection: () => panel.selected() !== undefined,
    onRoom(handler: (room: RoomId) => void): () => void {
      roomHandlers.add(handler);
      return () => { roomHandlers.delete(handler); };
    },
    setRoom(room: RoomId | null): void {
      roomButtons?.forEach((button) => {
        if (button.dataset.room === room) button.setAttribute('aria-current', 'true');
        else button.removeAttribute('aria-current');
      });
    },
    connect(hooks: SceneHooks) {
      scene = hooks;
      const focused = [...buttons].find(([, button]) => button === root.ownerDocument.activeElement);
      if (focused) hooks.onFocus(focused[0]);
      return () => { if (scene === hooks) scene = undefined; };
    },
    dispose() {
      scene = undefined;
      unbind?.();
      roomNav?.removeEventListener('click', activateRoom);
      roomHandlers.clear();
      panel.dispose();
    },
  };
}
