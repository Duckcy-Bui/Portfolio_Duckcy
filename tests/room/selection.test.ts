import { afterEach, expect, it, vi } from 'vitest';
import { bindRoomUi } from '../../src/room/a11y';
import { buildRoomContent } from '../../src/room/content';

const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).reverse().forEach((dispose) => dispose());
  document.body.className = '';
});

function fixture() {
  document.body.innerHTML = `
    <main id="room-root">
      <ul id="room-list">
        <li><button data-room-id="arcade" aria-expanded="false">Arcade</button></li>
        <li><button data-room-id="cv" aria-expanded="false">Download CV</button></li>
      </ul>
      <aside id="room-panel" aria-live="polite" hidden>
        <div class="room-panel-heading">
          <h2 id="room-panel-title" tabindex="-1"></h2>
          <button id="room-panel-close" type="button">Close</button>
        </div>
        <div id="room-panel-body"></div>
        <div id="room-panel-links"></div>
        <div id="room-game-slot" hidden><button type="button">Play Game</button></div>
      </aside>
    </main>`;
  const root = document.querySelector<HTMLElement>('#room-root')!;
  const ui = bindRoomUi(root, buildRoomContent());
  cleanups.push(ui.dispose);
  return {
    ui,
    arcade: root.querySelector<HTMLButtonElement>('[data-room-id="arcade"]')!,
    cv: root.querySelector<HTMLButtonElement>('[data-room-id="cv"]')!,
    title: root.querySelector<HTMLElement>('#room-panel-title')!,
    close: root.querySelector<HTMLButtonElement>('#room-panel-close')!,
    play: root.querySelector<HTMLButtonElement>('#room-game-slot button')!,
  };
}

function escape(element: HTMLElement) {
  element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
}

it('the list opener has aria-expanded true at activation and the panel is shown only after present', () => {
  const { ui, arcade, title } = fixture();
  const onActivate = vi.fn(() => {
    expect(arcade.getAttribute('aria-expanded')).toBe('true');
    expect(ui.isOpen()).toBe(false);
  });
  ui.connect({ onActivate, onClose: vi.fn(), onFocus: vi.fn(), onBlur: vi.fn() });
  arcade.focus();
  arcade.click();
  expect(onActivate).toHaveBeenCalledExactlyOnceWith('arcade', 'list');
  expect(document.activeElement).toBe(arcade);
  ui.present('arcade');
  expect(ui.isOpen()).toBe(true);
  expect(document.activeElement).toBe(title);
});

it('no-scene path (list without WebGL) opens the panel immediately', () => {
  const { ui, arcade, play, close, title } = fixture();
  const startGame = vi.fn();
  play.addEventListener('click', startGame);
  arcade.click();
  expect(ui.isOpen()).toBe(true);
  expect(document.activeElement).toBe(title);
  expect(play.parentElement!.hidden).toBe(false);
  expect(startGame).not.toHaveBeenCalled();
  play.click();
  expect(startGame).toHaveBeenCalledOnce();
  close.click();
  expect(ui.isOpen()).toBe(false);
  expect(arcade.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(arcade);
});

it('closes the first selection before activating the second and ignores stale present calls', () => {
  const { ui, arcade, cv } = fixture();
  const onClose = vi.fn();
  const onActivate = vi.fn();
  ui.connect({ onActivate, onClose, onFocus: vi.fn(), onBlur: vi.fn() });
  ui.open('arcade');
  ui.present('arcade');
  cv.click();
  expect(onClose).toHaveBeenCalledExactlyOnceWith('replace');
  expect(onClose.mock.invocationCallOrder[0]).toBeLessThan(onActivate.mock.invocationCallOrder[1]);
  expect(arcade.getAttribute('aria-expanded')).toBe('false');
  expect(cv.getAttribute('aria-expanded')).toBe('true');
  ui.present('arcade');
  expect(ui.isOpen()).toBe(false);
  ui.present('cv');
  expect(ui.isOpen()).toBe(true);
});

it('cancels a pending presentation on Escape and ignores its late completion', () => {
  const { ui, arcade, cv } = fixture();
  const onClose = vi.fn();
  ui.connect({ onActivate: vi.fn(), onClose, onFocus: vi.fn(), onBlur: vi.fn() });
  cv.focus();
  arcade.click();
  escape(cv);
  expect(onClose).toHaveBeenCalledExactlyOnceWith('dismiss');
  expect(arcade.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(arcade);
  ui.present('arcade');
  expect(ui.isOpen()).toBe(false);
});

it('leaves the arcade panel open for a close-only game Escape that bubbles', () => {
  const { ui, arcade, title } = fixture();
  arcade.click();
  const overlay = document.createElement('div');
  document.body.append(overlay);
  document.body.classList.add('cr-game-open');
  overlay.addEventListener('keydown', () => {
    document.body.classList.remove('cr-game-open');
    overlay.remove();
  }, { once: true });
  escape(overlay);
  expect(ui.isOpen()).toBe(true);
  escape(title);
  expect(ui.isOpen()).toBe(false);
  expect(document.activeElement).toBe(arcade);
});
