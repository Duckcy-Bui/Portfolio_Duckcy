import { Box3, Vector3, WebGLRenderer } from 'three';
import { createCameraRig } from './camera';
import { qualityProfile } from './gate';
import { motionReduced, onMotionChange } from './motion';
import { applyThemeScene, createScene, disposeScene } from './scene';
import { themeScene } from './theme-scene';
import type { PanelContent } from './types';

interface RoomTestHook {
  screenPoint(id: string): { x: number; y: number } | null;
  cameraPose(): { position: [number, number, number]; target: [number, number, number] };
  frames(): number;
}

declare global {
  interface Window { __room?: RoomTestHook }
}

export async function mountRoom(root: HTMLElement, _content: Record<string, PanelContent>): Promise<{ dispose(): void }> {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const stage = root.querySelector<HTMLElement>('#room-stage');
  const canvas = stage?.querySelector<HTMLCanvasElement>('#room-canvas');
  if (!win || !stage || !canvas) throw new Error('Room canvas is missing.');

  const cleanups: Array<() => void> = [];
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    root.classList.remove('room--3d');
    delete root.dataset.roomReady;
    stage.hidden = true;
    for (const cleanup of cleanups.splice(0).reverse()) {
      try { cleanup(); } catch (error) { console.warn('room: lỗi khi giải phóng cảnh', error); }
    }
  };

  try {
    const nav = win.navigator as Navigator & { deviceMemory?: number };
    const quality = qualityProfile(nav);
    const contextOptions = { alpha: false, antialias: quality.shadows };
    const context = canvas.getContext('webgl2', contextOptions) as WebGL2RenderingContext | null;
    if (!context) throw new Error('WebGL 2 is unavailable for the room canvas.');
    // Canvas đã mất context; lần dựng lại cần một canvas mới.
    if (context.isContextLost()) throw new Error('The room WebGL context is lost.');

    // Giữ context riêng để vẫn giải phóng được nếu hàm dựng renderer ném lỗi.
    let renderer: WebGLRenderer | undefined;
    cleanups.push(() => {
      if (context.isContextLost()) return;
      if (renderer) renderer.forceContextLoss();
      else context.getExtension('WEBGL_lose_context')?.loseContext();
    });
    const render = new WebGLRenderer({ canvas, context, ...contextOptions });
    renderer = render;
    cleanups.push(() => render.dispose());

    const currentTheme = () => themeScene(doc.documentElement.dataset.theme ?? 'dark');
    const parts = createScene({ quality, theme: currentTheme() });
    const { camera, scene } = parts;
    cleanups.push(() => disposeScene(scene));
    render.shadowMap.enabled = parts.rendererConfig.shadows;
    render.shadowMap.type = parts.rendererConfig.shadowType;

    const rig = createCameraRig(camera, canvas, motionReduced(doc, win));
    cleanups.push(() => rig.dispose());
    cleanups.push(onMotionChange((reduced) => rig.setReduced(reduced), doc, win));

    const resize = () => {
      const width = Math.max(1, stage.clientWidth);
      const height = Math.max(1, stage.clientHeight);
      const pixelRatio = Math.min(win.devicePixelRatio || 1, quality.pixelRatioMax);
      render.setPixelRatio(pixelRatio);
      render.setSize(width, height, false);
      camera.aspect = width / height;
      camera.zoom = Math.min(1, camera.aspect);
      camera.updateProjectionMatrix();
    };
    resize();

    const listen = (target: EventTarget, type: string, callback: EventListener) => {
      target.addEventListener(type, callback);
      cleanups.push(() => target.removeEventListener(type, callback));
    };
    listen(win, 'resize', resize);
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(resize);
      cleanups.push(() => observer.disconnect());
      observer.observe(stage);
    }
    listen(doc, 'portfolio:themechange', () => applyThemeScene(parts, currentTheme()));
    listen(canvas, 'webglcontextlost', (event) => {
      event.preventDefault();
      dispose();
    });

    let frames = 0;
    let running = false;
    const paused = () => doc.hidden || doc.body.classList.contains('cr-game-open');
    const draw = () => {
      rig.controls.update();
      render.render(scene, camera);
      if (++frames === 1) root.dataset.roomReady = 'true';
    };
    const onFrame = () => {
      if (disposed) return;
      if (paused()) {
        syncLoop();
        return;
      }
      try { draw(); } catch (error) {
        dispose();
        console.warn('room: lỗi khi dựng khung hình', error);
      }
    };
    const syncLoop = () => {
      const next = !disposed && !paused();
      if (next === running) return;
      render.setAnimationLoop(next ? onFrame : null);
      running = next;
    };
    listen(doc, 'visibilitychange', syncLoop);
    const bodyObserver = new MutationObserver(syncLoop);
    cleanups.push(() => bodyObserver.disconnect());
    bodyObserver.observe(doc.body, { attributeFilter: ['class'] });

    if (new URLSearchParams(win.location.search).has('room-test')) {
      const hook: RoomTestHook = {
        screenPoint(id) {
          const object = parts.objects.get(id);
          if (!object || disposed) return null;
          camera.updateMatrixWorld();
          const point = new Box3().setFromObject(object).getCenter(new Vector3()).project(camera);
          const rect = canvas.getBoundingClientRect();
          return { x: rect.left + (point.x + 1) * rect.width / 2, y: rect.top + (1 - point.y) * rect.height / 2 };
        },
        cameraPose: () => ({ position: camera.position.toArray(), target: rig.controls.target.toArray() }),
        frames: () => frames,
      };
      win.__room = hook;
      cleanups.push(() => { if (win.__room === hook) delete win.__room; });
    }

    cleanups.push(() => render.setAnimationLoop(null));
    if (!paused()) draw();
    syncLoop();
    return { dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
