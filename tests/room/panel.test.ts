import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initSite, setTheme } from '../../src/scripts/site';
import { bindRoomUi } from '../../src/room/a11y';
import { buildRoomContent } from '../../src/room/content';
import { createPanel, THEME_KEYS } from '../../src/room/panel';
import { ROOM_OBJECTS } from '../../src/room/registry';

vi.mock('../../src/scripts/site', async (original) => ({
  ...await original<typeof import('../../src/scripts/site')>(),
  setTheme: vi.fn(),
}));

const expectedThemes = [
  ['dark', 'Không gian vũ trụ'],
  ['light', 'Ánh sáng ban ngày'],
  ['forest', 'Trạm điều khiển trong rừng'],
  ['ocean', 'Đại dương sâu'],
  ['sunset', 'Than hồng hoàng hôn'],
] as const;
const cleanups: Array<() => void> = [];
const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const content = buildRoomContent();

beforeEach(() => {
  document.body.innerHTML = `
    <button type="button" id="chatbot-fab">Open chat</button>
    <button type="button" id="outside">Header control</button>
    <input id="outside-input" />
    <div contenteditable="true"><span id="editable-child">Edit</span></div>
    <dialog id="chatbot-window"><input id="chatbot-input" /><button type="button" id="chatbot-close">Close chat</button></dialog>
    <div id="room-root">
      <button type="button" id="opener">Object</button>
      <aside id="room-panel" role="region" aria-labelledby="room-panel-title" hidden>
        <h2 id="room-panel-title" tabindex="-1"></h2>
        <button type="button" id="room-panel-close">Close</button>
        <div id="room-panel-body"></div>
        <div id="room-panel-links"></div>
        <div id="room-panel-actions"></div>
        <div id="room-game-slot" hidden><button type="button">Play Game</button></div>
      </aside>
    </div>`;
});

afterEach(() => {
  cleanups.splice(0).reverse().forEach((cleanup) => cleanup());
  document.body.classList.remove('cr-game-open');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function panelFixture() {
  const onClose = vi.fn();
  const panel = createPanel(element('room-root'), content, { onClose });
  cleanups.push(panel.dispose);
  return { panel, onClose };
}

function escape(target: EventTarget, prevented = false) {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  if (prevented) event.preventDefault();
  target.dispatchEvent(event);
}

describe('room panel', () => {
  it('passes object names and language to the native list links and describes the hidden canvas', () => {
    const source = readFileSync('src/pages/room.astro', 'utf8');
    expect(source).toContain('aria-describedby="room-scene-description"');
    expect(source).toMatch(/id="room-scene-description">[^<]+/);
    expect(source).toContain('aria-label={roomTwoDName(content[id].twoDLabel, label)}');
    expect(source).toContain('lang="vi">{content[id].twoDLabel}');
  });

  it('downloads the CV and keeps the separately labelled 2D route', () => {
    const { panel } = panelFixture();
    panel.open('cv');
    const [download, twoD] = [...element('room-panel-links').querySelectorAll('a')];
    expect(download.hasAttribute('download')).toBe(true);
    expect(twoD.hasAttribute('download')).toBe(false);
    expect(twoD.getAttribute('lang')).toBe('vi');
    expect(twoD.getAttribute('aria-label')).toBe('Xem bản 2D · Download CV');
  });

  it.each(ROOM_OBJECTS)('shows the allow-listed content and 2D link for $id', ({ id }) => {
    const { panel } = panelFixture();
    const data = content[id];
    panel.open(id);

    expect(panel.isOpen()).toBe(true);
    expect(element('room-panel-title').textContent).toBe(data.title);
    expect(element('room-panel-body').textContent).toContain(data.subtitle ?? '');
    for (const text of [...data.paragraphs, ...(data.tags ?? [])]) {
      expect(element('room-panel-body').textContent).toContain(text);
    }
    const anchors = [...element('room-panel-links').querySelectorAll('a')];
    expect(anchors.at(-1)?.getAttribute('href')).toBe(data.twoDHref);
    expect(anchors.at(-1)?.textContent).toBe('Xem bản 2D');
    data.links.forEach((link, index) => {
      if (link.external) {
        expect(anchors[index].target).toBe('_blank');
        expect(anchors[index].rel).toBe('noopener');
      }
    });
  });

  it('renders facts as a definition list and sections as lists', () => {
    const { panel } = panelFixture();
    const id = 'project-sblt-cup';
    const data = content[id];
    panel.open(id);
    const body = element('room-panel-body');
    const facts = body.querySelector('dl');
    expect(facts).not.toBeNull();
    expect([...facts!.children].map((node) => [node.localName, node.textContent])).toEqual(
      data.facts!.flatMap(({ label, value }) => [['dt', label], ['dd', value]]),
    );
    const stack = body.querySelector('section');
    expect(stack?.querySelector('h3')?.textContent).toBe('Tech stack');
    expect([...stack!.querySelectorAll('ul > li')].map((item) => item.textContent)).toEqual(data.sections![0].items);
    expect(body.querySelector('.room-panel-tags')).toBeNull();
    expect(element('room-panel-links').querySelector('a')?.textContent).toBe('GitHub');

    panel.open('exp-utc');
    expect(body.querySelector('p')?.textContent).toBe(content['exp-utc'].paragraphs[0]);
    expect(body.querySelector('section')).toBeNull();
    expect(body.querySelector('.room-panel-tags')).toBeNull();
    panel.open('duck');
    expect(body.querySelector('dl, section')).toBeNull();
    expect(body.querySelector('.room-panel-tags')).not.toBeNull();
  });

  it('skips blank facts, headings and section items and shows tags only without details', () => {
    const panel = createPanel(element('room-root'), {
      cv: {
        ...content.cv,
        facts: [{ label: 'Role', value: ' ' }, { label: 'Period', value: '' }, { label: 'Issuer', value: 'Public' }],
        sections: [
          { heading: 'Empty', items: [] }, { heading: 'Blank', items: [' ', ''] },
          { heading: '\t', items: ['Without a heading'] }, { heading: 'Skills', items: ['', 'Published'] },
        ],
        tags: ['Unused tag'],
      },
      duck: { ...content.duck, facts: [{ label: 'Role', value: '' }], sections: [{ heading: 'Empty', items: [] }] },
    }, { onClose: vi.fn() });
    cleanups.push(panel.dispose);
    panel.open('cv');
    const body = element('room-panel-body');
    expect([...body.querySelectorAll('dt, dd, h3, li')].map((node) => node.textContent)).toEqual(['Issuer', 'Public', 'Skills', 'Published']);
    expect(body.querySelector('.room-panel-tags')).toBeNull();
    panel.open('duck');
    expect(body.querySelector('dl, section')).toBeNull();
    expect(body.querySelector('.room-panel-tags')).not.toBeNull();
  });

  it('measures room stage space on presentation and updates it while the panel is open', () => {
    const root = element('room-root');
    root.insertAdjacentHTML('afterbegin', '<div id="room-stage"></div>');
    const stage = element('room-stage');
    const bounds = vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(new DOMRect(16, 180, 358, 520));
    const { panel } = panelFixture();
    const style = element('room-panel').style;
    panel.open('duck');
    expect(style.getPropertyValue('--room-stage-visible')).toBe('300px');
    bounds.mockReturnValue(new DOMRect(16, 100, 288, 300));
    window.dispatchEvent(new Event('resize'));
    expect(style.getPropertyValue('--room-stage-visible')).toBe('175px');
    panel.close();
    window.dispatchEvent(new Event('resize'));
    expect(bounds).toHaveBeenCalledTimes(2);
  });

  it('reveals stage space before opening a short portrait sheet at its minimum height', () => {
    vi.stubGlobal('innerWidth', 320);
    vi.stubGlobal('innerHeight', 568);
    element('room-root').insertAdjacentHTML('afterbegin', '<div id="room-stage"></div>');
    const bounds = vi.spyOn(element('room-stage'), 'getBoundingClientRect').mockReturnValue(new DOMRect(16, 220, 288, 352));
    const scroll = vi.spyOn(window, 'scrollBy').mockImplementation((options?: number | ScrollToOptions) => {
      if (typeof options === 'object') bounds.mockReturnValue(new DOMRect(16, 220 - (options.top ?? 0), 288, 352));
    });
    const { panel } = panelFixture();
    panel.open('duck');
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ top: 60, behavior: 'instant' });
    expect(element('room-panel').style.getPropertyValue('--room-stage-visible')).toBe('248px');
  });

  it('treats fact values and list items as text and resets panel scroll on each open', () => {
    const raw = '<img src="fixture" onerror="alert(1)">';
    const panel = createPanel(element('room-root'), {
      duck: { ...content.duck, facts: [{ label: raw, value: raw }], sections: [{ heading: raw, items: [raw] }] },
      cv: content.cv,
    }, { onClose: vi.fn() });
    cleanups.push(panel.dispose);
    panel.open('duck');
    const body = element('room-panel-body');
    expect(body.querySelector('img')).toBeNull();
    expect(body.querySelector('dt')?.textContent).toBe(raw);
    expect(body.querySelector('dd')?.textContent).toBe(raw);
    expect(body.querySelector('h3')?.textContent).toBe(raw);
    expect(body.querySelector('section li')?.textContent).toBe(raw);
    element('room-panel').scrollTop = 400;
    panel.open('cv');
    expect(element('room-panel').scrollTop).toBe(0);
    expect(document.activeElement).toBe(element('room-panel-title'));
  });

  it.each(['Escape', 'Close'])('returns focus to the invoking element on %s', (method) => {
    const { panel, onClose } = panelFixture();
    const opener = element<HTMLButtonElement>('opener');
    opener.focus();
    panel.open('duck');
    const heading = element('room-panel-title');
    expect(document.activeElement).toBe(heading);

    if (method === 'Escape') heading.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    else element('room-panel-close').click();

    expect(panel.isOpen()).toBe(false);
    expect(document.activeElement).toBe(opener);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes from an outside button on Escape, restores the opener, and handles a double Escape only once', () => {
    const { panel, onClose } = panelFixture();
    const opener = element('opener');
    const outside = element('outside');
    panel.open('duck', opener);
    outside.focus();
    escape(outside);
    escape(document.activeElement!);

    expect(panel.isOpen()).toBe(false);
    expect(document.activeElement).toBe(opener);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each(['panel first', 'site first'])('closes the mobile menu before the panel on Escape (%s)', (order) => {
    vi.stubGlobal('innerWidth', 412);
    document.body.insertAdjacentHTML('afterbegin', `
      <button type="button" id="nav-toggle" data-nav-toggle aria-expanded="false">Toggle menu</button>
      <nav data-nav><a id="home" href="/">Home</a></nav>`);
    if (order === 'site first') cleanups.push(initSite());
    const { panel, onClose } = panelFixture();
    const opener = element('opener');
    panel.open('duck', opener);
    if (order === 'panel first') cleanups.push(initSite());

    const toggle = element('nav-toggle');
    const home = element('home');
    toggle.click();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.body.classList.contains('nav-open')).toBe(true);
    expect(document.activeElement).toBe(home);

    escape(home);
    expect.soft(toggle.getAttribute('aria-expanded')).toBe('false');
    expect.soft(document.body.classList.contains('nav-open')).toBe(false);
    expect.soft(document.activeElement).toBe(toggle);
    expect.soft(panel.isOpen()).toBe(true);
    expect.soft(onClose).not.toHaveBeenCalled();

    escape(toggle);
    expect(panel.isOpen()).toBe(false);
    expect(document.activeElement).toBe(opener);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each(['outside-input', 'editable-child', 'chatbot-input', 'chatbot-close'])('leaves Escape from %s to its owner', (id) => {
    const { panel, onClose } = panelFixture();
    panel.open('duck');
    element<HTMLDialogElement>('chatbot-window').open = id.startsWith('chatbot-');
    escape(element(id));

    expect(panel.isOpen()).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each(['game-open', 'default-prevented'])('leaves room panel open on %s Escape', (state) => {
    const { panel, onClose } = panelFixture();
    panel.open('duck');
    if (state === 'game-open') document.body.classList.add('cr-game-open');
    escape(element('outside'), state === 'default-prevented');

    expect(panel.isOpen()).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each(['close', 'dispose'] as const)('removes both document Escape listeners on %s', (action) => {
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    const { panel } = panelFixture();
    panel.open('duck');
    panel.open('arcade');

    const registrations = add.mock.calls.filter(([type]) => type === 'keydown');
    expect(registrations).toHaveLength(2);
    expect(registrations.map(([, , capture]) => capture)).toEqual([true, undefined]);
    panel[action]();
    for (const registration of registrations) expect(remove).toHaveBeenCalledWith(...registration);
    expect(panel.isOpen()).toBe(false);
  });

  it('opens chat from Duckcy and only shows the static game slot for the arcade', () => {
    const { panel } = panelFixture();
    const launchChat = vi.spyOn(element('chatbot-fab'), 'click');
    panel.open('duck');
    const chatButton = element('room-panel-actions').querySelector('button');
    expect(chatButton?.textContent).toBe('Chat');
    chatButton?.click();
    expect(launchChat).toHaveBeenCalledTimes(1);
    expect(element('room-game-slot').hidden).toBe(true);

    const game = element('room-game-slot').firstElementChild;
    panel.open('arcade');
    expect(element('room-game-slot').hidden).toBe(false);
    expect(element('room-game-slot').firstElementChild).toBe(game);
    expect(element('room-panel-actions').children).toHaveLength(0);
    panel.open('contact');
    expect(element('room-game-slot').hidden).toBe(true);
  });

  it('pins the theme keys and labels and waits for initSite before calling the setter', async () => {
    expect(THEME_KEYS).toEqual(expectedThemes);
    const { panel } = panelFixture();
    panel.open('theme-lamp');
    const themes = [...element('room-panel-actions').querySelectorAll('button')];
    expect(themes.map((button) => [button.dataset.roomTheme, button.textContent])).toEqual(expectedThemes);
    expect(themes.every((button) => button.disabled)).toBe(true);
    themes[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(setTheme).not.toHaveBeenCalled();

    cleanups.push(initSite());
    await Promise.resolve();
    expect(themes.every((button) => !button.disabled)).toBe(true);
    themes.forEach((button) => button.click());
    expect(vi.mocked(setTheme).mock.calls).toEqual(expectedThemes.map(([key]) => [key]));
  });

  it('keeps list fallback working when scene focus and activation hooks disconnect', () => {
    element('room-root').insertAdjacentHTML('afterbegin', `
      <ul id="room-list"><li><button id="duck-opener" type="button" data-room-id="duck" disabled>Duckcy</button></li></ul>`);
    const ui = bindRoomUi(element('room-root'), content);
    cleanups.push(ui.dispose);
    const hooks = { onActivate: vi.fn(), onFocus: vi.fn(), onBlur: vi.fn(), onClose: vi.fn() };
    const disconnect = ui.connect(hooks);
    const button = element<HTMLButtonElement>('duck-opener');
    expect(button.disabled).toBe(false);

    button.focus();
    expect(hooks.onFocus).toHaveBeenCalledWith('duck');
    button.click();
    expect(hooks.onActivate).toHaveBeenCalledTimes(1);
    expect(ui.isOpen()).toBe(false);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(button);
    ui.present('duck');
    expect(hooks.onBlur).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(element('room-panel-title'));
    ui.close();
    expect(hooks.onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(button);

    disconnect();
    button.click();
    expect(ui.isOpen()).toBe(true);
    ui.close();
    expect(hooks.onActivate).toHaveBeenCalledTimes(1);
    expect(hooks.onClose).toHaveBeenCalledTimes(1);
  });
});
