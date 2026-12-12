import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildRoomContent } from '../../src/room/content';
import { startRoom } from '../../src/room/main';
import { ROOM_OBJECTS } from '../../src/room/registry';

const { loadApp, mountRoom } = vi.hoisted(() => ({ loadApp: vi.fn(), mountRoom: vi.fn() }));

vi.mock('../../src/room/app', () => {
  loadApp();
  return { mountRoom };
});

function roomFixture() {
  const data = buildRoomContent();
  document.body.innerHTML = `<div id="room-root">
    <div id="room-loading"><a href="/">Back to the 2D site</a><progress hidden></progress></div>
    <div id="room-stage" hidden><canvas id="room-canvas" aria-hidden="true"></canvas></div>
    <ul id="room-list" role="list">${ROOM_OBJECTS.map(({ id, label }) => `<li>
      <button type="button" data-room-id="${id}" aria-controls="room-panel" aria-expanded="false" disabled>${label}</button>
      <a href="${data[id].twoDHref}">${data[id].twoDLabel}</a>
    </li>`).join('')}</ul>
    <aside id="room-panel" hidden aria-live="polite" aria-labelledby="room-panel-title">
      <div class="room-panel-heading">
        <h2 id="room-panel-title" tabindex="-1"></h2><button id="room-panel-close" type="button">Close</button>
      </div>
      <div id="room-panel-body"></div><div id="room-panel-links"></div><div id="room-panel-actions"></div>
      <div id="room-game-slot" hidden><button type="button">Play Game</button></div>
    </aside>
    <script type="application/json" id="room-data"></script>
  </div>`;
  document.getElementById('room-data')!.textContent = JSON.stringify(data);
  const button = (id: string) => document.querySelector<HTMLButtonElement>(`[data-room-id="${id}"]`)!;
  return {
    root: document.getElementById('room-root')!,
    stage: document.getElementById('room-stage')!,
    progress: document.querySelector<HTMLProgressElement>('#room-loading progress')!,
    list: document.getElementById('room-list')!,
    buttons: [...document.querySelectorAll<HTMLButtonElement>('#room-list button')],
    panel: document.getElementById('room-panel')!,
    heading: document.getElementById('room-panel-title')!,
    close: document.querySelector<HTMLButtonElement>('#room-panel-close')!,
    gameSlot: document.getElementById('room-game-slot')!,
    button,
  };
}

describe('startRoom', () => {
  let room: ReturnType<typeof roomFixture>;

  beforeEach(() => {
    room = roomFixture();
    mountRoom.mockReset();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('binds the list before the probe and never imports the app in list mode', async () => {
    let enabledAtProbe = false;
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(() => {
      enabledAtProbe = room.buttons.every((button) => !button.disabled);
      return null;
    });

    await startRoom();

    expect(enabledAtProbe).toBe(true);
    expect(loadApp).not.toHaveBeenCalled();
    expect(mountRoom).not.toHaveBeenCalled();
    expect(room.list.hidden).toBe(false);
    room.button('duck').click();
    expect(room.panel.hidden).toBe(false);
    expect(room.panel.querySelector('h2')?.textContent).toBe('Duckcy');
  });

  it.each([new Error('mount failed'), 'mount failed'])('restores the list and logs a rejected mount (%s)', async (error) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const context = { getExtension: () => null } as unknown as WebGL2RenderingContext;
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(context);
    const loadingState = vi.fn();
    mountRoom.mockImplementationOnce(async () => {
      loadingState(room.root.classList.contains('room--3d'), room.stage.hidden, room.progress.hidden);
      throw error;
    });

    await startRoom();

    expect(mountRoom).toHaveBeenCalledExactlyOnceWith(
      room.root,
      expect.objectContaining({ duck: expect.any(Object) }),
      expect.objectContaining({ open: expect.any(Function), connect: expect.any(Function) }),
      false,
    );
    expect(loadingState).toHaveBeenCalledExactlyOnceWith(true, false, false);
    expect(room.root.classList.contains('room--3d')).toBe(false);
    expect(room.stage.hidden).toBe(true);
    expect(room.progress.hidden).toBe(true);
    expect(room.list.hidden).toBe(false);
    expect(room.buttons.every((button) => !button.disabled)).toBe(true);
    room.button('duck').click();
    expect(room.panel.hidden).toBe(false);
    expect(warn).toHaveBeenCalledExactlyOnceWith('room: 3D không khởi động được', 'mount failed');
  });

  it('leaves model progress under app control after a successful mount', async () => {
    const context = { getExtension: () => null } as unknown as WebGL2RenderingContext;
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(context);
    mountRoom.mockImplementationOnce(async () => {
      room.progress.value = 0.25;
      return { dispose: vi.fn() };
    });

    await startRoom();

    expect(room.progress.value).toBe(0.25);
    expect(room.progress.hidden).toBe(false);
  });

  it('restores the interactive list at 15 s and ignores a late app import', async () => {
    vi.resetModules();
    vi.useFakeTimers();
    const late = Promise.withResolvers<{ mountRoom: typeof mountRoom }>();
    const load = vi.fn(() => late.promise);
    mountRoom.mockResolvedValue({ dispose: vi.fn() });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({ getExtension: () => null } as unknown as WebGL2RenderingContext);
    try {
      const { startRoom: start } = await import('../../src/room/main');
      const opening = start(load);
      expect(load).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(14_999);
      expect(room.stage.hidden).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(room.stage.hidden).toBe(true);
      expect(room.root.classList.contains('room--3d')).toBe(false);
      expect(room.progress.hidden).toBe(true);
      expect(room.buttons.every((button) => !button.disabled)).toBe(true);
      room.button('duck').click();
      expect(room.panel.hidden).toBe(false);
      late.resolve({ mountRoom });
      await opening;
      expect(mountRoom).not.toHaveBeenCalled();
      expect(room.stage.hidden).toBe(true);
    } finally {
      late.resolve({ mountRoom });
      vi.useRealTimers();
    }
  });

  it('keeps software release model progress hidden during the lazy app import', async () => {
    vi.stubEnv('MODE', 'production');
    const context = {
      getExtension: (name: string) => name === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL: 0x9246 } : null,
      getParameter: () => 'ANGLE (Google, SwiftShader Device (Subzero))',
    } as unknown as WebGL2RenderingContext;
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(context);
    const imported = Promise.withResolvers<{ mountRoom: typeof mountRoom }>();
    mountRoom.mockResolvedValue({ dispose: vi.fn() });
    const opening = startRoom(() => imported.promise);
    try {
      expect(room.stage.hidden).toBe(false);
      expect(room.progress.hidden).toBe(true);
      expect(room.progress.getAttribute('aria-busy')).not.toBe('true');
      expect(mountRoom).not.toHaveBeenCalled();
    } finally {
      imported.resolve({ mountRoom });
      await opening;
    }
  });

  it('passes the software renderer detected by the gate to the lazy app', async () => {
    vi.resetModules();
    const { startRoom: start } = await import('../../src/room/main');
    const context = {
      getExtension: (name: string) => name === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL: 0x9246 } : null,
      getParameter: () => 'ANGLE (Google, SwiftShader Device (Subzero))',
    } as unknown as WebGL2RenderingContext;
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(context);
    mountRoom.mockResolvedValue({ dispose: vi.fn() });

    await start();

    expect(mountRoom).toHaveBeenCalledExactlyOnceWith(room.root, expect.any(Object), expect.any(Object), true);
  });

  it.each(['Escape', 'Close'])('returns focus to the opening button on %s', async (method) => {
    await startRoom();
    const trigger = room.button('bookshelf');
    trigger.click();
    expect(document.activeElement).toBe(room.heading);

    if (method === 'Escape') {
      room.heading.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    } else {
      room.close.click();
    }

    expect(room.panel.hidden).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  it('shows the game slot only for the arcade', async () => {
    await startRoom();
    room.button('duck').click();
    expect(room.gameSlot.hidden).toBe(true);

    room.button('arcade').click();
    expect(room.panel.hidden).toBe(false);
    expect(room.gameSlot.hidden).toBe(false);

    room.button('bookshelf').click();
    expect(room.gameSlot.hidden).toBe(true);
  });

  it('mounts on a fresh start and reuses the active handle across repeated starts', async () => {
    vi.resetModules();
    const { startRoom: start } = await import('../../src/room/main');
    const context = { getExtension: () => null } as unknown as WebGL2RenderingContext;
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(context);
    mountRoom.mockResolvedValue({ dispose: vi.fn() });

    await start();
    await start();

    expect(mountRoom).toHaveBeenCalledTimes(1);
    expect(room.root.classList.contains('room--3d')).toBe(true);
    expect(room.stage.hidden).toBe(false);
  });

  it('can start after a failed attempt or after the active app falls back', async () => {
    vi.resetModules();
    const { startRoom: start } = await import('../../src/room/main');
    const context = { getExtension: () => null } as unknown as WebGL2RenderingContext;
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(context);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mountRoom.mockRejectedValueOnce(new Error('mount failed')).mockResolvedValue({ dispose: vi.fn() });

    await start();
    expect(room.stage.hidden).toBe(true);
    await start();
    expect(room.stage.hidden).toBe(false);
    room.root.classList.remove('room--3d');
    room.stage.hidden = true;
    await start();

    expect(mountRoom).toHaveBeenCalledTimes(3);
    expect(room.root.classList.contains('room--3d')).toBe(true);
    expect(room.stage.hidden).toBe(false);
  });
});
