import { Vector3, WebGLRenderer } from 'three';
import { bindRoomUi } from './a11y';
import { createCameraRig, overviewPose, wallsToHide } from './camera';
import { createDuckController, type DuckEvent, type DuckState } from './duck';
import { renderPolicy } from './gate';
import { objectRoom, type RoomId } from './house';
import { startRoomIntro } from './intro';
import { loadModels, type LoadReport } from './loader';
import { MODEL_URLS } from './models';
import { motionReduced, onMotionChange } from './motion';
import { createPicker, createRoomHitTest } from './picking';
import { getObject, ROOM_OBJECTS } from './registry';
import { applyThemeScene, createScene, disposeScene, highlightRoomObject, replaceRoomModel, setWallCutaway } from './scene';
import { createScreenPicker } from './screen-picking';
import { themeScene } from './theme-scene';
import type { PanelContent } from './types';

const cutawayWalls = new Set<string>();

interface RoomTestHook {
  screenPoint(id: string): { x: number; y: number } | null;
  firstHitAt(x: number, y: number): string | null;
  cameraPose(): { position: [number, number, number]; target: [number, number, number] };
  frames(): number;
  loadModels(urls: Record<string, string>): Promise<LoadReport>;
  modelState(): Record<string, 'glb' | 'placeholder'>;
  windowPaneColor(): string;
  duckStatus(): { state: DuckState; elapsed: number; clip: { name: string; duration: number; time: number } | null } | null;
}

declare global {
  interface Window { __room?: RoomTestHook }
}

export async function mountRoom(
  root: HTMLElement,
  content: Record<string, PanelContent>,
  sharedUi?: ReturnType<typeof bindRoomUi>,
  softwareRenderer = false,
): Promise<{ dispose(): void }> {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const stage = root.querySelector<HTMLElement>('#room-stage');
  const canvas = stage?.querySelector<HTMLCanvasElement>('#room-canvas');
  if (!win || !stage || !canvas) throw new Error('Room canvas is missing.');
  const hooksBuild = import.meta.env.ROOM_TEST_HOOKS ?? (import.meta.env.MODE === 'test');
  const shouldLoadModels = !softwareRenderer || hooksBuild;
  const params = hooksBuild ? new URLSearchParams(win.location.search) : undefined;

  const cleanups: Array<() => void> = [];
  const modelLifetime = new AbortController();
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    modelLifetime.abort();
    root.classList.remove('room--3d');
    delete root.dataset.roomReady;
    stage.hidden = true;
    for (const cleanup of cleanups.splice(0).reverse()) {
      try { cleanup(); } catch (error) { console.warn('room: lỗi khi giải phóng cảnh', error); }
    }
  };

  try {
    const nav = win.navigator as Navigator & { deviceMemory?: number };
    const quality = renderPolicy(nav, softwareRenderer);
    const contextOptions = { alpha: false, antialias: quality.antialias };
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

    let frames = 0;
    let running = false;
    let lastFrameTime: number | undefined;
    let requestedFrame: number | undefined;
    const paused = () => doc.hidden || doc.body.classList.contains('cr-game-open');
    const requestFrame = () => {
      if (!quality.onDemand || disposed || paused() || requestedFrame !== undefined) return;
      requestedFrame = win.requestAnimationFrame((time) => {
        requestedFrame = undefined;
        onFrame(time);
      });
    };
    const cancelFrame = () => {
      if (requestedFrame !== undefined) win.cancelAnimationFrame(requestedFrame);
      requestedFrame = undefined;
    };

    let reduced = motionReduced(doc, win);
    const rig = createCameraRig(camera, canvas, reduced);
    cleanups.push(() => rig.dispose());

    let currentRoom: RoomId | null = null;
    let lastCutawayRoom: RoomId | null | undefined;
    const lastCutawayPosition = new Vector3(Infinity, Infinity, Infinity);
    const lastCutawayTarget = new Vector3();
    const syncCutaway = () => {
      const target = rig.controls.target;
      if (lastCutawayRoom === currentRoom && lastCutawayPosition.equals(camera.position) && lastCutawayTarget.equals(target)) return;
      lastCutawayRoom = currentRoom;
      lastCutawayPosition.copy(camera.position);
      lastCutawayTarget.copy(target);
      setWallCutaway(parts, wallsToHide(camera.position, target, currentRoom, cutawayWalls));
    };
    const onCameraChange = () => {
      if (rig.controls.enabled || rig.isFlying()) syncCutaway();
      requestFrame();
    };
    rig.controls.addEventListener('change', onCameraChange);
    cleanups.push(() => rig.controls.removeEventListener('change', onCameraChange));

    const duckId = ROOM_OBJECTS.find(({ kind }) => kind === 'duck')?.id;
    const duckGroup = duckId ? parts.objects.get(duckId) : undefined;
    const duckRestPosition = duckGroup?.position.clone();
    const duckRestRotation = duckGroup?.quaternion.clone();
    const restoreDuckRoot = () => {
      if (duckGroup && duckRestPosition && duckRestRotation) {
        duckGroup.position.copy(duckRestPosition);
        duckGroup.quaternion.copy(duckRestRotation);
      }
    };
    let frozenDuckSwap = false;
    const duckReduced = () => reduced;
    let duck = duckGroup && createDuckController(duckGroup, [], duckReduced, undefined, !quality.onDemand);
    cleanups.push(() => duck?.dispose());
    const sendDuck = (event: DuckEvent) => {
      if (duck?.send(event)) requestFrame();
    };
    let introPending = !hooksBuild || !params?.has('room-test') || params.has('room-intro');
    let intro: ReturnType<typeof startRoomIntro>;
    const stopIntro = (landCamera = true) => {
      introPending = false;
      if (!intro) return;
      const finished = intro;
      intro = undefined;
      finished.finish(landCamera, !disposed);
      hitTest.invalidatePose();
      requestFrame();
    };
    cleanups.push(() => stopIntro());
    cleanups.push(onMotionChange((value) => {
      if (reduced === value) return;
      reduced = value;
      if (reduced) stopIntro();
      if (!reduced && frozenDuckSwap) {
        frozenDuckSwap = false;
        restoreDuckRoot();
        hitTest.invalidatePose();
      }
      rig.setReduced(value);
      requestFrame();
    }, doc, win));

    let messages: Element | null = null;
    const syncChatBusy = () => sendDuck({ type: 'chatBusy', busy: messages?.isConnected === true && messages.getAttribute('aria-busy') === 'true' });
    const chatObserver = duck && new MutationObserver(() => {
      if (messages?.isConnected) syncChatBusy();
    });
    const refreshChatLog = () => {
      const next = doc.querySelector('.chatbot-messages');
      if (next === messages) return;
      if (messages) chatObserver?.disconnect();
      messages = next;
      if (messages) chatObserver?.observe(messages, { attributes: true, attributeFilter: ['aria-busy'] });
      syncChatBusy();
      requestFrame();
    };
    if (chatObserver) {
      refreshChatLog();
      cleanups.push(() => chatObserver.disconnect());
      if (quality.onDemand) {
        const logObserver = new MutationObserver(refreshChatLog);
        logObserver.observe(doc.body, { childList: true, subtree: true });
        cleanups.push(() => logObserver.disconnect());
      }
    }

    const ui = sharedUi ?? bindRoomUi(root, content);
    if (!sharedUi) cleanups.push(ui.dispose);
    ui.setRoom(null);
    const label = stage.querySelector<HTMLElement>('#room-hover-label');
    let hovered: string | null = null;
    let focused: string | null = null;
    let highlighted: string | null = null;
    let restoreHighlight: (() => void) | undefined;
    const clearHighlight = () => {
      restoreHighlight?.();
      restoreHighlight = undefined;
      highlighted = null;
      if (label) label.hidden = true;
    };
    const updateHighlight = () => {
      const id = focused ?? hovered;
      if (id === highlighted) return;
      clearHighlight();
      if (!id) return;
      const object = parts.objects.get(id);
      if (!object) return;
      restoreHighlight = highlightRoomObject(object);
      highlighted = id;
      if (label) {
        label.textContent = getObject(id)?.label ?? '';
        label.hidden = !label.textContent;
      }
    };
    cleanups.push(clearHighlight);

    const progress = root.querySelector<HTMLProgressElement>('#room-loading progress');
    const hideModelProgress = () => {
      if (!progress) return;
      progress.hidden = true;
      progress.setAttribute('aria-busy', 'false');
    };
    if (!shouldLoadModels) hideModelProgress();
    cleanups.push(hideModelProgress);
    const pickingRoots = [...parts.objects.values(), ...parts.occluders];
    const hitTest = createRoomHitTest(camera, pickingRoots);
    const modelIds = ROOM_OBJECTS.map(({ id }) => id);
    const loadedModels = new Set<string>();
    const urlsById = Object.fromEntries(ROOM_OBJECTS.map(({ id, model }) => [id, MODEL_URLS[model]]));
    let modelBatch = Promise.resolve<LoadReport>({ loaded: [], failed: [] });
    const loadRoomModels = (urls: Record<string, string>) => {
      modelBatch = modelBatch.then(async () => {
        const report = await loadModels(modelIds, urls, {
          signal: modelLifetime.signal,
          onProgress(fraction) {
            if (!progress || disposed) return;
            progress.max = 1;
            if (fraction === null) progress.removeAttribute('value');
            else progress.value = fraction;
            progress.setAttribute('aria-busy', String(fraction !== 1));
            progress.hidden = fraction === 1;
            requestFrame();
          },
          onModel(id, model, clips) {
            const def = getObject(id)!;
            if (highlighted === id) clearHighlight();
            try {
              replaceRoomModel(parts, def, model);
              if (id === duckId && duckGroup) {
                const initial = duck?.snapshot();
                const frozen = reduced ? { position: duckGroup.position.clone(), rotation: duckGroup.quaternion.clone() } : undefined;
                duck?.dispose();
                if (frozen) restoreDuckRoot();
                // Track GLB gắn với cây model gốc, còn hình giữ chỗ chuyển động theo Group của phòng.
                duck = createDuckController(clips.length ? model : duckGroup, clips, duckReduced, initial, !quality.onDemand);
                if (frozen) {
                  // Controller mới giữ mốc gốc, còn khung hình đang tạm dừng giữ nguyên pose.
                  duckGroup.position.copy(frozen.position);
                  duckGroup.quaternion.copy(frozen.rotation);
                  frozenDuckSwap = true;
                }
                duckGroup.updateWorldMatrix(true, true);
                syncChatBusy();
              }
              hitTest.refreshSkins();
              loadedModels.add(id);
            } finally {
              updateHighlight();
              requestFrame();
            }
          },
        });
        if (!disposed) for (const { id } of report.failed) console.warn(id);
        return report;
      });
      return modelBatch;
    };

    const moveCamera = (flight: () => Promise<void>) => {
      stopIntro(false);
      void flight().catch((error) => console.warn('room: không đổi được góc nhìn', error));
      requestFrame();
    };
    const setCurrentRoom = (room: RoomId | null) => {
      currentRoom = room;
      ui.setRoom(room);
    };
    const flyToRoom = (room: RoomId | null) => {
      setCurrentRoom(room);
      moveCamera(() => rig.flyToRoom(room));
    };
    let roomAfterClose: RoomId | null = null;
    const selectRoom = (room: RoomId) => {
      if (!ui.isOpen()) {
        flyToRoom(room);
        return;
      }
      roomAfterClose = room;
      try { ui.close(); } finally { roomAfterClose = null; }
    };
    cleanups.push(ui.onRoom(selectRoom));
    cleanups.push(ui.connect({
      onActivate: (id) => {
        if (parts.objects.has(id)) setCurrentRoom(objectRoom(id));
        if (id === duckId) sendDuck({ type: 'click' });
        moveCamera(() => rig.flyTo(id));
      },
      onClose: () => flyToRoom(roomAfterClose),
      onFocus: (id) => { focused = id; updateHighlight(); requestFrame(); },
      onBlur: () => { focused = null; updateHighlight(); requestFrame(); },
    }));
    const introPointerDowns = new WeakSet<Event>();
    cleanups.push(createPicker({
      canvas, camera, roots: pickingRoots, hitTest,
      onSelect: (id) => {
        if (parts.rooms.has(id as RoomId)) selectRoom(id as RoomId);
        else ui.open(id);
      },
      canPick: (event) => !intro && !introPointerDowns.has(event),
      onHover: (id) => {
        hovered = id && parts.objects.has(id) ? id : null;
        if (!reduced && hovered === duckId) sendDuck({ type: 'click' });
        updateHighlight();
        requestFrame();
      },
      onMiss: () => { if (ui.isOpen()) ui.close(); else flyToRoom(null); },
    }).dispose);

    let pixelRatio = 0;
    let observedDpr: number | undefined;
    let resolution: MediaQueryList | undefined;
    const onResolution = () => { syncDpr(); requestFrame(); };
    const syncDpr = () => {
      const dpr = win.devicePixelRatio || 1;
      const next = Math.min(dpr, quality.pixelRatioMax);
      if (next !== pixelRatio) {
        pixelRatio = next;
        render.setPixelRatio(next);
      }
      if (dpr === observedDpr) return;
      observedDpr = dpr;
      resolution?.removeEventListener?.('change', onResolution);
      resolution = win.matchMedia?.(`(resolution: ${dpr}dppx)`);
      resolution?.addEventListener?.('change', onResolution);
    };
    cleanups.push(() => resolution?.removeEventListener?.('change', onResolution));
    const resize = () => {
      const width = Math.max(1, stage.clientWidth);
      const height = Math.max(1, stage.clientHeight);
      syncDpr();
      render.setSize(width, height, false);
      camera.aspect = width / height;
      camera.zoom = Math.min(1.6, camera.aspect / 0.5);
      camera.updateProjectionMatrix();
      requestFrame();
    };
    resize();

    const listen = (target: EventTarget, type: string, callback: EventListener, capture = false) => {
      target.addEventListener(type, callback, capture);
      cleanups.push(() => target.removeEventListener(type, callback, capture));
    };
    listen(win, 'resize', resize);
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(resize);
      cleanups.push(() => observer.disconnect());
      observer.observe(stage);
    }
    listen(doc, 'portfolio:themechange', () => {
      clearHighlight();
      applyThemeScene(parts, currentTheme());
      updateHighlight();
      requestFrame();
    });
    listen(canvas, 'webglcontextlost', (event) => {
      event.preventDefault();
      dispose();
    });
    listen(canvas, 'pointerdown', (event) => {
      // Vẫn để OrbitControls nhận sự kiện, nhưng không bắt đầu lượt chọn từ cú chạm nắp hộp.
      if (intro) introPointerDowns.add(event);
      stopIntro(false);
    }, true);
    listen(canvas, 'wheel', () => stopIntro(false), true);
    listen(doc, 'keydown', (event) => {
      if ((event as KeyboardEvent).key !== 'Escape' || event.defaultPrevented || paused()) return;
      if (!intro && (!frames || ui.isOpen())) return;
      if (event.target instanceof win.Element && event.target.closest('input, textarea, select, [contenteditable]')) return;
      // Menu có thể xử lý Escape sau listener này, nên kiểm cả trạng thái mở.
      if (doc.body.classList.contains('nav-open') || doc.querySelector(
        '.site-header [aria-expanded="true"], :is(#theme-pill-btn, [data-nav-toggle], [data-nav-dropdown])[aria-expanded="true"]',
      )) return;
      const dialogs = doc.querySelectorAll('dialog[open], [role="dialog"]:not(dialog)');
      if ([...dialogs].some((dialog) => !dialog.closest('[hidden], [aria-hidden="true"], [inert]'))) return;
      event.preventDefault();
      if (intro) stopIntro();
      else flyToRoom(null);
    });

    let sinceChatCheck = 0;
    const draw = (now = win.performance.now()) => {
      syncDpr();
      const dt = Math.max(0, now - (lastFrameTime ?? now));
      lastFrameTime = now;
      if (introPending) {
        introPending = false;
        if (duckGroup) intro = startRoomIntro({
          stage, duck: duckGroup, camera, target: rig.controls.target, reduced,
          onSkip: () => stopIntro(), endPose: overviewPose(null),
        });
      }
      if (intro) {
        if (!intro.update(dt)) stopIntro();
        hitTest.invalidatePose();
      }
      if (chatObserver && !quality.onDemand) {
        sinceChatCheck += dt;
        if (sinceChatCheck >= 500) {
          sinceChatCheck %= 500;
          refreshChatLog();
        }
      }
      if (duck?.update(dt / 1000)) hitTest.invalidatePose();
      rig.controls.update();
      syncCutaway();
      render.render(scene, camera);
      if (++frames === 1) {
        root.dataset.roomReady = 'true';
        if (shouldLoadModels) void loadRoomModels(urlsById);
      }
    };
    function onFrame(now?: number) {
      if (disposed) return;
      if (paused()) {
        syncLoop();
        return;
      }
      try {
        draw(now);
        if (quality.onDemand) {
          if (intro || rig.isFlying() || duck?.isAnimating()) requestFrame();
          // Thời gian đứng yên giữa hai lượt vẽ không thuộc đồng hồ hoạt hình.
          if (requestedFrame === undefined) lastFrameTime = undefined;
        }
      } catch (error) {
        dispose();
        console.warn('room: lỗi khi dựng khung hình', error);
      }
    }
    const syncLoop = () => {
      const next = !disposed && !paused();
      if (next === running) return;
      if (!next) {
        lastFrameTime = undefined;
        stopIntro();
      }
      if (quality.onDemand) {
        if (next) requestFrame();
        else cancelFrame();
      } else {
        render.setAnimationLoop(next ? onFrame : null);
      }
      running = next;
    };
    listen(doc, 'visibilitychange', syncLoop);
    const bodyObserver = new MutationObserver(syncLoop);
    cleanups.push(() => bodyObserver.disconnect());
    bodyObserver.observe(doc.body, { attributeFilter: ['class'] });

    if (hooksBuild && params?.has('room-test')) {
      const testPicker = createScreenPicker(canvas, camera, parts.objects, pickingRoots, hitTest);
      const hook: RoomTestHook = {
        screenPoint: (id) => disposed ? null : testPicker.screenPoint(id),
        firstHitAt: (x, y) => disposed || intro ? null : testPicker.firstHitAt(x, y),
        cameraPose: () => ({ position: camera.position.toArray(), target: rig.controls.target.toArray() }),
        frames: () => frames,
        loadModels: loadRoomModels,
        modelState: () => Object.fromEntries(modelIds.map((id) => [id, loadedModels.has(id) ? 'glb' : 'placeholder'])),
        windowPaneColor: () => parts.pane.material.color.getHexString(),
        duckStatus: () => duck ? { ...duck.snapshot(), clip: duck.playback() } : null,
      };
      win.__room = hook;
      cleanups.push(() => { if (win.__room === hook) delete win.__room; });
    }

    cleanups.push(quality.onDemand ? cancelFrame : () => render.setAnimationLoop(null));
    if (!paused()) draw();
    syncLoop();
    return { dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
