import { decideMode, detectEnv } from './gate';
import type { PanelContent, PanelLink } from './types';

let mountedRoom: { dispose(): void } | undefined;
let startingRoom = false;
const boundLists = new WeakSet<HTMLElement>();

function renderPanelBody(body: HTMLElement, panel: PanelContent): void {
  const doc = body.ownerDocument;
  body.replaceChildren();
  const paragraphs = panel.subtitle ? [panel.subtitle, ...panel.paragraphs] : panel.paragraphs;
  for (const text of paragraphs) {
    const paragraph = doc.createElement('p');
    paragraph.textContent = text;
    body.append(paragraph);
  }
  if (panel.tags?.length) {
    const tags = doc.createElement('ul');
    tags.className = 'room-panel-tags';
    tags.setAttribute('role', 'list');
    for (const tag of panel.tags) {
      const item = doc.createElement('li');
      item.textContent = tag;
      tags.append(item);
    }
    body.append(tags);
  }
}

function renderPanelLinks(links: HTMLElement, panel: PanelContent): void {
  const panelLinks: PanelLink[] = [...panel.links, { label: panel.twoDLabel, href: panel.twoDHref }];
  links.replaceChildren(...panelLinks.map(({ label, href, external }) => {
    const link = links.ownerDocument.createElement('a');
    link.href = href;
    link.textContent = label;
    if (external) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
    return link;
  }));
}

function bindRoomList(root: HTMLElement, content: Record<string, PanelContent>): void {
  const panel = root.querySelector<HTMLElement>('#room-panel');
  const title = panel?.querySelector('#room-panel-title');
  const body = panel?.querySelector<HTMLElement>('#room-panel-body');
  const links = panel?.querySelector<HTMLElement>('#room-panel-links');
  const closeButton = panel?.querySelector<HTMLButtonElement>('#room-panel-close');
  const gameSlot = panel?.querySelector<HTMLElement>('#room-game-slot');
  if (!panel || !title || !body || !links || !closeButton || !gameSlot) return;

  let trigger: HTMLButtonElement | undefined;
  const closePanel = () => {
    panel.hidden = true;
    trigger?.setAttribute('aria-expanded', 'false');
    trigger?.focus();
    trigger = undefined;
  };
  closeButton.addEventListener('click', closePanel);
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closePanel();
  });

  root.querySelectorAll<HTMLButtonElement>('#room-list button[data-room-id]').forEach((button) => {
    const data = content[button.dataset.roomId ?? ''];
    if (!data) return;

    button.addEventListener('click', () => {
      trigger?.setAttribute('aria-expanded', 'false');
      trigger = button;
      button.setAttribute('aria-expanded', 'true');

      title.textContent = data.title;
      renderPanelBody(body, data);
      renderPanelLinks(links, data);
      gameSlot.hidden = data.id !== 'arcade';
      panel.hidden = false;
      closeButton.focus();
    });
    button.disabled = false;
  });
}

export async function startRoom(): Promise<void> {
  const root = document.getElementById('room-root');
  const dataScript = document.getElementById('room-data');
  if (!root || !dataScript || startingRoom || (mountedRoom && root.classList.contains('room--3d'))) return;

  mountedRoom = undefined;
  const stage = root.querySelector<HTMLElement>('#room-stage');
  const progress = root.querySelector<HTMLProgressElement>('#room-loading progress');
  try {
    const data = JSON.parse(dataScript.textContent ?? '') as Record<string, PanelContent>;
    if (!boundLists.has(root)) {
      bindRoomList(root, data);
      boundLists.add(root);
    }
    if (!stage || decideMode(detectEnv()) === 'list') return;

    startingRoom = true;
    root.classList.add('room--3d');
    stage.hidden = false;
    if (progress) progress.hidden = false;
    const { mountRoom } = await import('./app');
    mountedRoom = await mountRoom(root, data);
  } catch (error) {
    root.classList.remove('room--3d');
    if (stage) stage.hidden = true;
    console.warn('room: 3D không khởi động được', error instanceof Error ? error.message : String(error));
  } finally {
    startingRoom = false;
    if (progress) progress.hidden = true;
  }
}
