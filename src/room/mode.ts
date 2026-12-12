import type { RoomId } from './house';

export type RoomMode = 'overview' | 'walk';

export function createModeMachine({ onEnter, onExit }: {
  onEnter(mode: RoomMode, from: RoomMode, entry: { room: RoomId | null }): void;
  onExit(mode: RoomMode): void;
}): {
  mode(): RoomMode;
  request(mode: RoomMode, entry?: { room?: RoomId | null }): void;
  transitioning(): boolean;
  dispose(): void;
} {
  let current: RoomMode = 'overview';
  let pending: { mode: RoomMode; room: RoomId | null } | undefined;
  let busy = false;
  let disposed = false;
  let active = true;

  const exitCurrent = () => {
    if (!active) return;
    active = false;
    try {
      onExit(current);
    } catch (error) {
      active = !disposed;
      throw error;
    }
  };

  return {
    mode: () => current,
    transitioning: () => busy,
    request(mode, entry) {
      if (disposed) return;
      pending = { mode, room: entry?.room ?? null };
      if (busy) return;
      busy = true;
      try {
        while (pending && !disposed) {
          const requested = pending;
          pending = undefined;
          if (requested.mode === current) continue;
          const from = current;
          exitCurrent();
          if (disposed) break;

          // Yêu cầu trong onExit có thể thay đích trước khi bật chế độ mới.
          const next = pending ?? requested;
          pending = undefined;
          current = next.mode;
          active = true;
          onEnter(current, from, { room: next.room });
        }
      } finally {
        pending = undefined;
        busy = false;
        // Nếu dispose chạy trong onEnter, đợi hook xong rồi dọn chế độ đó.
        if (disposed) exitCurrent();
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      pending = undefined;
      if (!busy) exitCurrent();
    },
  };
}
