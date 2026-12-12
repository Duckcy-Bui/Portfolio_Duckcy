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

interface PanelController {
  open(id: string, opener?: HTMLElement): void;
  close(): void;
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

export function createPanel(root: HTMLElement, content: Record<string, PanelContent>, hooks: { onClose(): void }): PanelController {
  const doc = root.ownerDocument;
  const panel = root.querySelector<HTMLElement>('#room-panel');
  const title = panel?.querySelector<HTMLElement>('#room-panel-title');
  const body = panel?.querySelector<HTMLElement>('#room-panel-body');
  const links = panel?.querySelector<HTMLElement>('#room-panel-links');
  const actions = panel?.querySelector<HTMLElement>('#room-panel-actions');
  const closeButton = panel?.querySelector<HTMLButtonElement>('#room-panel-close');
  const gameSlot = panel?.querySelector<HTMLElement>('#room-game-slot');
  if (!panel || !title || !body || !links || !closeButton || !gameSlot) {
    return { open: () => {}, close: () => {}, isOpen: () => false, dispose: () => {} };
  }

  let trigger: HTMLElement | undefined;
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
    doc.removeEventListener('keydown', onKeyDown);
    panel.hidden = true;
    gameSlot.hidden = true;
    clearActions();
    setExpanded(false);
  };
  const close = () => {
    if (panel.hidden) return;
    hide();
    const opener = trigger;
    trigger = undefined;
    opener?.focus();
    hooks.onClose();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || panel.hidden) return;
    // Menu mobile giữ quyền xử lý Escape dù listener của panel được gắn trước.
    if (doc.body.classList.contains('nav-open')) return;
    if (doc.body.classList.contains('cr-game-open') || ownsEscape(event.target)) return;
    event.preventDefault();
    close();
  };
  closeButton.addEventListener('click', close);

  return {
    open(id: string, opener?: HTMLElement) {
      if (!Object.hasOwn(content, id)) return;
      const data = content[id];
      const kind = getObject(id)?.kind;
      clearActions();
      setExpanded(false);
      const active = doc.activeElement;
      trigger = opener ?? (active instanceof HTMLElement && !panel.contains(active) ? active : trigger);
      setExpanded(true);
      title.textContent = data.title;
      renderBody(body, data);
      renderLinks(links, data, getObject(id)?.label ?? data.title);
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
      if (panel.hidden) doc.addEventListener('keydown', onKeyDown);
      panel.hidden = false;
      panel.scrollTop = 0;
      title.focus();
    },
    close,
    isOpen: () => !panel.hidden,
    dispose() {
      hide();
      trigger = undefined;
      closeButton.removeEventListener('click', close);
    },
  };
}
