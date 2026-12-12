import { bindRoomUi } from './a11y';
import { decideMode, detectEnv } from './gate';
import type { PanelContent } from './types';

let mountedRoom: { dispose(): void } | undefined;
let startingRoom = false;
const roomUis = new WeakMap<HTMLElement, ReturnType<typeof bindRoomUi>>();

export async function startRoom(): Promise<void> {
  const root = document.getElementById('room-root');
  const dataScript = document.getElementById('room-data');
  if (!root || !dataScript || startingRoom || (mountedRoom && root.classList.contains('room--3d'))) return;

  mountedRoom = undefined;
  const stage = root.querySelector<HTMLElement>('#room-stage');
  const progress = root.querySelector<HTMLProgressElement>('#room-loading progress');
  try {
    const data = JSON.parse(dataScript.textContent ?? '') as Record<string, PanelContent>;
    let ui = roomUis.get(root);
    if (!ui) {
      ui = bindRoomUi(root, data);
      roomUis.set(root, ui);
    }
    if (!stage) return;
    const env = detectEnv();
    if (decideMode(env) === 'list') return;

    startingRoom = true;
    root.classList.add('room--3d');
    stage.hidden = false;
    if (progress) {
      progress.removeAttribute('value');
      progress.hidden = false;
    }
    const { mountRoom } = await import('./app');
    mountedRoom = await mountRoom(root, data, ui, env.softwareRenderer === true);
  } catch (error) {
    root.classList.remove('room--3d');
    if (stage) stage.hidden = true;
    console.warn('room: 3D không khởi động được', error instanceof Error ? error.message : String(error));
  } finally {
    startingRoom = false;
    if (progress && !mountedRoom) progress.hidden = true;
  }
}
