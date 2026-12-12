import { isThemeReady, setTheme } from '../scripts/site';
import { roomTwoDName } from './list-copy';
import { getObject } from './registry';
import type { PanelContent, PanelLink, ThemeKey } from './types';

export const THEME_KEYS = [
  ['dark', 'Không gian vũ trụ'],
  ['light', 'Ánh sáng ban ngày'],
  ['forest', 'Trạm điều khiển trong rừng'],
  ['ocean', 'Đại dương sâu'],
  ['sunset', 'Than hồng hoàng hôn'],
] as const satisfies readonly (readonly [ThemeKey, string])[];

function renderList(doc: Document, texts: string[]): HTMLUListElement {
  const list = doc.createElement('ul');
  for (const text of texts) {
    const item = doc.createElement('li');
    item.textContent = text;
    list.append(item);
  }
  return list;
}

function renderBody(body: HTMLElement, panel: PanelContent): void {
  const doc = body.ownerDocument;
  body.replaceChildren();
  const paragraphs = panel.subtitle ? [panel.subtitle, ...panel.paragraphs] : panel.paragraphs;
  for (const text of paragraphs) {
    const paragraph = doc.createElement('p');
    paragraph.textContent = text;
    body.append(paragraph);
  }
  if (panel.facts?.length) {
    const facts = doc.createElement('dl');
    facts.className = 'room-panel-facts';
    for (const { label, value } of panel.facts) {
      const term = doc.createElement('dt');
      term.textContent = label;
      const definition = doc.createElement('dd');
      definition.textContent = value;
      facts.append(term, definition);
    }
    body.append(facts);
  }
  for (const { heading, items } of panel.sections ?? []) {
    const section = doc.createElement('section');
    section.className = 'room-panel-section';
    const title = doc.createElement('h3');
    title.textContent = heading;
    section.append(title, renderList(doc, items));
    body.append(section);
  }

  // Giữ tags cho hiệu ứng nhưng không đọc lại nội dung đã có trong bảng.
  if (!panel.tags?.length) return;
  const shown = new Set([
    ...(panel.facts ?? []).map(({ value }) => value),
    ...(panel.sections ?? []).flatMap(({ items }) => items),
  ]);
  const remaining = panel.tags.filter((tag) => !shown.has(tag));
  if (!remaining.length) return;
  const tags = renderList(doc, remaining);
  tags.className = 'room-panel-tags';
  tags.setAttribute('role', 'list');
  body.append(tags);
}

function renderLinks(links: HTMLElement, panel: PanelContent, objectLabel: string): void {
  const panelLinks: PanelLink[] = [...panel.links, { label: panel.twoDLabel, href: panel.twoDHref }];
  links.replaceChildren(...panelLinks.map(({ label, href, external, download }, index) => {
    const link = links.ownerDocument.createElement('a');
    link.href = href;
    link.textContent = label;
    if (index === panel.links.length) {
      link.lang = 'vi';
      link.setAttribute('aria-label', roomTwoDName(label, objectLabel));
    }
    if (download && !external) {
      const url = new URL(link.href);
      if (url.origin === links.ownerDocument.location?.origin && /\.pdf$/i.test(url.pathname)) link.download = '';
    }
    if (external) {
      link.target = '_blank';
      link.rel = 'noopener';
    }
    return link;
  }));
}

export type PanelCloseReason = 'dismiss' | 'replace' | 'navigate';

interface PanelController {
  open(id: string, opener?: HTMLElement): void;
  prepare(id: string, opener?: HTMLElement): void;
  present(id: string): void;
  selected(): string | undefined;
  close(reason?: PanelCloseReason): void;
  isOpen(): boolean;
  dispose(): void;
}

const nonTextInputTypes = new Set(['button', 'checkbox', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit', 'color']);

function ownsEscape(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('#chatbot-window[open], textarea:not([readonly]), select')) return true;
  if (target instanceof HTMLInputElement && !target.readOnly && !nonTextInputTypes.has(target.type)) return true;
  const editable = target.closest('[contenteditable]');
  return editable?.matches('[contenteditable=""], [contenteditable="true" i], [contenteditable="plaintext-only" i]') ?? false;
}

export function createPanel(root: HTMLElement, content: Record<string, PanelContent>, hooks: { onClose(reason: PanelCloseReason): void }): PanelController {
  const doc = root.ownerDocument;
  const panel = root.querySelector<HTMLElement>('#room-panel');
  const title = panel?.querySelector<HTMLElement>('#room-panel-title');
  const body = panel?.querySelector<HTMLElement>('#room-panel-body');
  const links = panel?.querySelector<HTMLElement>('#room-panel-links');
  const actions = panel?.querySelector<HTMLElement>('#room-panel-actions');
  const closeButton = panel?.querySelector<HTMLButtonElement>('#room-panel-close');
  const gameSlot = panel?.querySelector<HTMLElement>('#room-game-slot');
  if (!panel || !title || !body || !links || !closeButton || !gameSlot) {
    return {
      open: () => {}, prepare: () => {}, present: () => {}, selected: () => undefined,
      close: () => {}, isOpen: () => false, dispose: () => {},
    };
  }

  let trigger: HTMLElement | undefined;
  let selected: string | undefined;
  let presented = false;
  const setExpanded = (expanded: boolean) => {
    if (trigger?.hasAttribute('data-room-id')) trigger.setAttribute('aria-expanded', String(expanded));
  };
  let themeButtons: HTMLButtonElement[] = [];
  const syncTheme = () => {
    const ready = isThemeReady(doc);
    for (const button of themeButtons) {
      button.disabled = !ready;
      button.setAttribute('aria-pressed', String(button.dataset.roomTheme === doc.documentElement.dataset.theme));
    }
  };
  // Lần phát sự kiện đầu nằm trong initSite, trước khi setter được gắn.
  const onThemeChange = () => queueMicrotask(syncTheme);
  const clearActions = () => {
    doc.removeEventListener('portfolio:themechange', onThemeChange);
    themeButtons = [];
    actions?.replaceChildren();
  };
  const makeAction = (label: string, click: () => void) => {
    const button = doc.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', click);
    actions?.append(button);
    return button;
  };
  const hide = () => {
    doc.removeEventListener('keydown', rememberGameEscape, true);
    doc.removeEventListener('keydown', onKeyDown);
    panel.hidden = true;
    gameSlot.hidden = true;
    clearActions();
    setExpanded(false);
    selected = trigger = undefined;
    presented = false;
  };
  const close = (reason: PanelCloseReason = 'dismiss') => {
    if (selected === undefined) return;
    const opener = trigger;
    hide();
    if (reason === 'dismiss') opener?.focus();
    hooks.onClose(reason);
  };
  const gameEscapes = new WeakSet<Event>();
  const rememberGameEscape = (event: KeyboardEvent) => {
    // Game có thể tự đóng và bỏ class trước khi Escape nổi bọt tới bảng.
    if (event.key === 'Escape' && doc.body.classList.contains('cr-game-open')) gameEscapes.add(event);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || selected === undefined || gameEscapes.has(event)) return;
    // Menu mobile giữ quyền xử lý Escape dù listener của panel được gắn trước.
    if (doc.body.classList.contains('nav-open')) return;
    if (doc.body.classList.contains('cr-game-open') || ownsEscape(event.target)) return;
    event.preventDefault();
    close();
  };
  const dismiss = () => close();
  closeButton.addEventListener('click', dismiss);
  const prepare = (id: string, opener?: HTMLElement) => {
    if (!Object.hasOwn(content, id)) return;
    if (selected === undefined) {
      doc.addEventListener('keydown', rememberGameEscape, true);
      doc.addEventListener('keydown', onKeyDown);
    }
    selected = id;
    presented = false;
    setExpanded(false);
    const active = doc.activeElement;
    trigger = opener ?? (active instanceof HTMLElement && !panel.contains(active) ? active : trigger);
    setExpanded(true);
  };
  const present = (id: string) => {
    if (selected !== id || presented) return;
    presented = true;
    const data = content[id];
    const object = getObject(id);
    const kind = object?.kind;
    clearActions();
    title.textContent = data.title;
    renderBody(body, data);
    renderLinks(links, data, object?.label ?? data.title);
    gameSlot.hidden = kind !== 'game';
    if (actions && kind === 'duck') makeAction('Chat', () => doc.getElementById('chatbot-fab')?.click());
    if (actions && kind === 'theme') {
      themeButtons = THEME_KEYS.map(([key, label]) => {
        const button = makeAction(label, () => {
          if (isThemeReady(doc)) setTheme(key);
          else syncTheme();
        });
        button.lang = 'vi';
        button.dataset.roomTheme = key;
        return button;
      });
      doc.addEventListener('portfolio:themechange', onThemeChange);
      syncTheme();
    }
    panel.hidden = false;
    panel.scrollTop = 0;
    title.focus();
  };
  return {
    open(id, opener) {
      prepare(id, opener);
      present(id);
    },
    prepare,
    present,
    selected: () => selected,
    close,
    isOpen: () => !panel.hidden,
    dispose() {
      hide();
      closeButton.removeEventListener('click', dismiss);
    },
  };
}
