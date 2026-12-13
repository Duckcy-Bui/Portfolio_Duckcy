import { Box3, Euler, Group, MathUtils, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Vector3, WebGLRenderer } from 'three';
import { bindRoomUi } from './a11y';
import { createCameraRig, ease, overviewPose, wallsToHide } from './camera';
import { createDecor } from './decor';
import { DECOR_LAYOUT, decorColliders } from './decor-layout';
import { createDuckController, type DuckEvent, type DuckState } from './duck';
import { FURNISHING } from './furnishing';
import { renderPolicy } from './gate';
import { doorPoint, HOUSE, objectRoom, obstacleRects, roomOf, viewPoint, type RoomId } from './house';
import { startRoomIntro } from './intro';
import { loadModels, type LoadReport } from './loader';
import { DECOR_MODEL_URLS, MODEL_URLS } from './models';
import { createModeMachine, type RoomMode } from './mode';
import { modePath } from './mode-path';
import { motionReduced, onMotionChange } from './motion';
import type { PanelCloseReason } from './panel';
import { createPicker, createRoomHitTest } from './picking';
import { getObject, ROOM_OBJECTS } from './registry';
import { isVisibleInScene } from './resources';
import { applyThemeScene, createScene, disposeScene, highlightRoomObject, replaceRoomModel, setWallCutaway } from './scene';
import { createScreenPicker } from './screen-picking';
import type { ShellDetails } from './shell-details';
import { themeScene } from './theme-scene';
import type { PanelContent } from './types';

const cutawayWalls = new Set<string>();
const walkModeKey = 'room-mode';
const modeFlightDuration = 900;
const selectionTimeout = 2_000;
// Phần bù của media query ngăn kéo trong room.css, kể cả điện thoại nằm ngang.
const panelSheetQuery = '(width < 900px) and (height > 500px), (width < 900px) and (orientation: portrait)';
type WalkModule = typeof import('./walk');
type EffectsModule = typeof import('./effects');
type Effects = ReturnType<EffectsModule['createEffects']>;
type Selection = {
  id: string;
  walking: ReturnType<WalkModule['createWalk']> | undefined;
  presented: boolean;
  watchdog?: number;
};

interface RoomTestHook {
  screenPoint(id: string): { x: number; y: number } | null;
  firstHitAt(x: number, y: number): string | null;
  cameraPose(): { position: [number, number, number]; target: [number, number, number] };
  frames(): number;
  loadModels(urls: Record<string, string>): Promise<LoadReport>;
  modelState(): Record<string, 'glb' | 'placeholder'>;
  windowPaneColor(): string;
  duckStatus(): { state: DuckState; elapsed: number; clip: { name: string; duration: number; time: number } | null } | null;
  mode(): 'overview' | 'walk';
  setMode(mode: 'overview' | 'walk'): Promise<void>;
  player(): { x: number; z: number; yaw: number } | null;
  teleport(roomOrObject: string): Promise<void>;
  effectState(): { active: string | null; presented: boolean };
  wallsHidden(): string[];
  ceilingRooms(): RoomId[];
  walkDetails(): ReturnType<ShellDetails['visibleWalkDetails']>;
  cutawayDetails(): { decor: string[]; trimWalls: string[] };
  decorState(): Readonly<Record<string, 'glb' | 'placeholder'>>;
}

declare global {
  interface Window { __room?: RoomTestHook }
}

export async function mountRoom(
  root: HTMLElement,
  content: Record<string, PanelContent>,
  sharedUi?: ReturnType<typeof bindRoomUi>,
  softwareRenderer = false,
  loadWalk: () => Promise<WalkModule> = () => import('./walk'),
  loadEffects: () => Promise<EffectsModule> = () => import('./effects'),
  loadDecor: () => Promise<typeof import('./decor-models')> = () => import('./decor-models'),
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
    const initialTheme = currentTheme();
    const parts = createScene({ quality, theme: initialTheme, createCanvas: () => doc.createElement('canvas') });
    const { camera, scene } = parts;
    cleanups.push(() => disposeScene(scene));
    const doorMaterial = new MeshStandardMaterial({ color: initialTheme.windowGlow, roughness: 0.88 });
    cleanups.push(() => doorMaterial.dispose());
    const overviewFov = camera.fov;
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
    // Ở Toàn cảnh vẫn cho phép cuộn trang bằng cử chỉ dọc trên canvas.
    canvas.style.touchAction = 'pan-y';
    let walk: ReturnType<WalkModule['createWalk']> | undefined;
    let modeFlight: { update(dt: number): void; finish(): void } | undefined;
    let selection: Selection | undefined;
    let effects: Effects | undefined;
    let effectsImport: Promise<EffectsModule | undefined> | undefined;
    const importEffects = () => effectsImport ??= (async () => loadEffects())().catch(() => {
      // Các lượt đang chờ cùng nhận kết quả lỗi. Lượt chọn sau có thể thử lại.
      effectsImport = undefined;
      return undefined;
    });

    let currentRoom: RoomId | null = null;
    let returnToWholeHouse = false;
    let lastCutawayRoom: RoomId | null | undefined;
    const lastCutawayPosition = new Vector3(Infinity, Infinity, Infinity);
    const lastCutawayTarget = new Vector3();
    const syncCutaway = () => {
      if (walk || modeFlight) return;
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
      if (reduced) {
        stopIntro();
        modeFlight?.finish();
      }
      if (!reduced && frozenDuckSwap) {
        frozenDuckSwap = false;
        restoreDuckRoot();
        hitTest.invalidatePose();
      }
      rig.setReduced(value);
      if (reduced) {
        effects?.cancel();
        if (selection) {
          selection.walking?.update(0);
          if (selection.presented) syncPanelView();
          else presentSelection(selection);
        }
      }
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
    const panel = root.querySelector<HTMLElement>('#room-panel');
    const header = doc.querySelector<HTMLElement>('.site-header');
    const panelSheet = win.matchMedia?.(panelSheetQuery);
    const walkStatus = stage.querySelector<HTMLElement>('#room-walk-status');
    const effectLoadMessage = 'Object effect could not load.';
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
      if (frames > 0) void importEffects();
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
    const placements = DECOR_LAYOUT.filter(({ model }) => FURNISHING.models[model]);
    const walkObstacles = obstacleRects(decorColliders(placements));
    const decor = createDecor({
      scene, walls: new Map(parts.walls.map(({ id, mesh }) => [id, mesh])), pane: parts.pane, placements, showWallDecor: shouldLoadModels,
    });
    const pickingRoots = [...parts.objects.values(), ...parts.occluders, ...decor.floorOccluders];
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
              if (selection?.id === id && selection.presented) syncPanelView();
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
    const loadInitialModels = async () => {
      await loadRoomModels(urlsById);
      const signal = modelLifetime.signal;
      if (signal.aborted || !placements.some(({ id, model }) => decor.roots.has(id) && DECOR_MODEL_URLS[model])) return;
      const { loadDecorModels } = await loadDecor();
      if (signal.aborted) return;
      const report = await loadDecorModels({ decor, placements, urls: DECOR_MODEL_URLS, signal, onChange: requestFrame });
      if (!signal.aborted) for (const { id } of report.failed) console.warn(id);
    };

    const moveCamera = (flight: () => Promise<void>) => {
      stopIntro(false);
      const movement = flight().catch((error) => console.warn('room: không đổi được góc nhìn', error));
      requestFrame();
      return movement;
    };
    const setCurrentRoom = (room: RoomId | null) => {
      if (room === currentRoom) return;
      currentRoom = room;
      ui.setRoom(room);
    };
    const flyToRoom = (room: RoomId | null) => {
      if (walk) {
        if (room === null) return;
        returnToWholeHouse = false;
        modeFlight?.finish();
        void walk.teleport(doorPoint(room), false);
        return;
      }
      if (modeFlight) return;
      setCurrentRoom(room);
      moveCamera(() => rig.flyToRoom(room));
    };
    const clearPanelView = () => {
      if (!camera.view?.enabled) return;
      camera.clearViewOffset();
      requestFrame();
    };
    const subjectBounds = new Box3();
    const subjectCentre = new Vector3();
    const walkAim = (id: string) => {
      const object = parts.objects.get(id);
      if (object && !subjectBounds.setFromObject(object).isEmpty()) return subjectBounds.getCenter(subjectCentre);
    };
    const syncPanelView = () => {
      const object = selection?.presented && panelSheet?.matches && ui.isOpen()
        ? parts.objects.get(selection.id) : undefined;
      if (!object || subjectBounds.setFromObject(object).isEmpty()) {
        clearPanelView();
        return;
      }

      const width = Math.max(1, stage.clientWidth);
      const height = Math.max(1, stage.clientHeight);
      const rect = canvas.getBoundingClientRect();
      const top = Math.max(0, rect.top, header?.getBoundingClientRect().bottom ?? 0);
      const bottom = Math.min(win.innerHeight, rect.bottom, panel?.getBoundingClientRect().top ?? rect.bottom);
      let targetY = 0.6;
      if (bottom > top) {
        // Giữ tâm vật trong phần canvas thực sự thấy được, kể cả khi trang đã cuộn.
        const padding = (bottom - top) / 4;
        const target = MathUtils.clamp(rect.top + rect.height * 0.2, top + padding, bottom - padding);
        targetY = 1 - 2 * (target - rect.top) / rect.height;
      }

      camera.updateWorldMatrix(true, false);
      const projectedY = subjectBounds.getCenter(subjectCentre).project(camera).y;
      const view = camera.view;
      // Bỏ phần bù cũ khỏi tọa độ chiếu để tính lại mà không làm trôi khung nhìn.
      const previousShift = view?.enabled ? 2 * view.offsetY / view.height : 0;
      const offsetY = (targetY - projectedY + previousShift) * height / 2;
      if (!Number.isFinite(offsetY)) {
        clearPanelView();
        return;
      }
      if (view?.enabled && view.fullWidth === width && view.fullHeight === height && Math.abs(view.offsetY - offsetY) < 0.01) return;
      camera.setViewOffset(width, height, 0, offsetY, width, height);
      requestFrame();
    };
    const stopWatchdog = (request: Selection | undefined) => {
      if (request?.watchdog === undefined) return;
      win.clearTimeout(request.watchdog);
      request.watchdog = undefined;
    };
    const presentSelection = (request: Selection) => {
      if (disposed || selection !== request || request.presented) return;
      stopWatchdog(request);
      request.presented = true;
      ui.present(request.id);
      syncPanelView();
    };
    const prepareEffects = (module: EffectsModule) => {
      if (effects) return effects;
      // Controller giữ pose gốc, kể cả khi import xong giữa lúc vịt đang vẫy.
      const position = duckGroup?.position.clone();
      const rotation = duckGroup?.quaternion.clone();
      restoreDuckRoot();
      try {
        effects = module.createEffects({
          scene, objects: parts.objects, camera, reduced: () => reduced, requestFrame, sendDuck,
          tags: (id) => content[id]?.tags?.slice(0, 8) ?? [],
        });
        return effects;
      } finally {
        if (duckGroup && position && rotation) {
          duckGroup.position.copy(position);
          duckGroup.quaternion.copy(rotation);
        }
      }
    };
    const playSelection = async (request: Selection, travel: Promise<void> | undefined, snap: boolean) => {
      const loading = importEffects();
      try {
        if (travel) await travel;
        const module = await loading;
        // Chuyến bay, import và hiệu ứng đều có thể hoàn tất sau khi đã đổi lựa chọn.
        if (disposed || selection !== request || (request.presented && !(snap && reduced))) return;
        if (module) {
          const controller = prepareEffects(module);
          if (request.id === duckId) restoreDuckRoot();
          await controller.play(request.id);
        } else if (walkStatus && !request.presented) {
          walkStatus.textContent = effectLoadMessage;
        }
      } catch {
        if (selection !== request || disposed) return;
        effects?.cancel();
        if (walkStatus && !request.presented) walkStatus.textContent = effectLoadMessage;
      }
      if (snap && request.presented && selection === request) syncPanelView();
      else presentSelection(request);
    };
    const stopSelectionMotion = (request: Selection | undefined, animateReturn: boolean) => {
      request?.walking?.cancelTeleport();
      const previousEffect = effects?.active();
      if (animateReturn) void effects?.finish();
      else effects?.cancel();
      if (!animateReturn && request && request.id === duckId && previousEffect !== duckId) {
        sendDuck({ type: 'waveDone' });
        restoreDuckRoot();
      }
      hitTest.invalidatePose();
      requestFrame();
    };
    const clearSelection = (reason: PanelCloseReason) => {
      const previous = selection;
      selection = undefined;
      stopWatchdog(previous);
      clearPanelView();
      stopSelectionMotion(previous, reason === 'dismiss' && previous?.presented === true);
      if (reason === 'dismiss') {
        walk?.clearAim();
        hovered = null;
        updateHighlight();
      }
      if (walkStatus?.textContent === effectLoadMessage) walkStatus.textContent = '';
    };
    const closeForNavigation = () => {
      ui.close('navigate');
      if (selection || effects?.active()) clearSelection('navigate');
    };
    const selectRoom = (room: RoomId) => {
      if (paused() || (modeFlight && !walk)) return;
      closeForNavigation();
      flyToRoom(room);
    };
    cleanups.push(ui.onRoom(selectRoom));
    cleanups.push(ui.connect({
      onActivate: (id, source) => {
        if (paused()) {
          ui.close('navigate');
          return;
        }
        if (selection || effects?.active()) clearSelection('replace');
        modeFlight?.finish();
        const request: Selection = { id, walking: walk, presented: false };
        selection = request;
        if (!parts.objects.has(id)) {
          presentSelection(request);
          return;
        }
        if (id === duckId) sendDuck({ type: 'click' });
        let travel: Promise<void> | undefined;
        if (walk) {
          returnToWholeHouse = false;
          walk.setInputEnabled(false);
          travel = walk.teleport(viewPoint(id), source === 'scene', walkAim(id));
        } else {
          setCurrentRoom(objectRoom(id));
          void moveCamera(() => rig.flyTo(id)).then(() => {
            if (selection === request && request.presented) syncPanelView();
          });
        }
        // Bảng hiện ngay khi giảm chuyển động. Module đến sau chỉ đặt trạng thái tĩnh.
        if (reduced) presentSelection(request);
        else {
          // Đồng hồ độc lập với vòng vẽ để bảng vẫn mở khi khung hình bị treo.
          request.watchdog = win.setTimeout(() => {
            if (disposed || selection !== request || request.presented) return;
            stopSelectionMotion(request, false);
            presentSelection(request);
          }, selectionTimeout);
        }
        void playSelection(request, travel, reduced);
      },
      onClose: (reason) => {
        clearSelection(reason);
        if (disposed) return;
        if (walk && !modeFlight) walk.setInputEnabled(!paused());
        if (!walk && reason === 'dismiss') flyToRoom(currentRoom);
      },
      onFocus: (id) => { focused = id; updateHighlight(); requestFrame(); },
      onBlur: () => { focused = null; updateHighlight(); requestFrame(); },
    }));
    cleanups.push(() => {
      closeForNavigation();
      effects?.dispose();
    });
    const introPointerDowns = new WeakSet<Event>();
    cleanups.push(createPicker({
      canvas, camera, roots: pickingRoots, hitTest,
      onSelect: (id) => {
        if (parts.rooms.has(id as RoomId)) selectRoom(id as RoomId);
        else ui.open(id);
      },
      canPick: (event) => !paused() && !walk && !modeFlight && !intro && !introPointerDowns.has(event),
      onHover: (id) => {
        if (walk || modeFlight) return;
        hovered = id && parts.objects.has(id) ? id : null;
        if (!reduced && hovered === duckId) sendDuck({ type: 'click' });
        updateHighlight();
        requestFrame();
      },
      onMiss: () => { if (ui.hasSelection()) ui.close(); else flyToRoom(null); },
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
    let overviewZoom = camera.zoom;
    let walkBounds: DOMRect;
    const resizeViewport = () => {
      const width = Math.max(1, stage.clientWidth);
      const height = Math.max(1, stage.clientHeight);
      syncDpr();
      render.setSize(width, height, false);
      camera.aspect = width / height;
      overviewZoom = Math.min(1.6, camera.aspect / 0.5);
      if (walk) walkBounds = canvas.getBoundingClientRect();
    };
    const resize = () => {
      resizeViewport();
      if (!walk && !modeFlight) camera.zoom = overviewZoom;
      camera.updateProjectionMatrix();
      syncPanelView();
      requestFrame();
    };
    resize();

    const listen = (target: EventTarget, type: string, callback: EventListener, capture = false) => {
      target.addEventListener(type, callback, capture);
      cleanups.push(() => target.removeEventListener(type, callback, capture));
    };
    const enterWalkButton = stage.querySelector<HTMLButtonElement>('[data-room-mode="walk"]');
    const overviewButton = stage.querySelector<HTMLButtonElement>('[data-room-mode="overview"]');
    let walkModule: WalkModule | undefined;
    let importingWalk: Promise<void> | undefined;
    let walkDoors: Group | undefined;
    let savedScroll: { left: number; top: number } | undefined;
    const saveMode = (mode: RoomMode) => {
      try { win.localStorage.setItem(walkModeKey, mode); } catch { /* Storage có thể bị chặn. */ }
    };
    const animateMode = (position: Vector3, rotation: Quaternion, mode: RoomMode, complete: () => void) => {
      const fromPosition = camera.position.clone();
      const fromRotation = camera.quaternion.clone();
      const fromFov = camera.fov;
      const fromZoom = camera.zoom;
      const toFov = mode === 'walk' ? walkModule!.walkFov : overviewFov;
      const updateLens = (progress: number) => {
        camera.fov = MathUtils.lerp(fromFov, toFov, progress);
        camera.zoom = MathUtils.lerp(fromZoom, mode === 'walk' ? 1 : overviewZoom, progress);
        camera.updateProjectionMatrix();
      };
      const safeHeight = HOUSE.height + 0.6;
      let elapsed = 0;
      const finish = () => {
        modeFlight = undefined;
        camera.position.copy(position);
        camera.quaternion.copy(rotation);
        updateLens(1);
        camera.updateMatrixWorld(true);
        complete();
      };
      if (reduced) finish();
      else modeFlight = {
        finish,
        update(dt) {
          elapsed += dt;
          if (elapsed >= modeFlightDuration) { finish(); return; }
          const progress = elapsed / modeFlightDuration;
          const { x, y, z } = modePath(fromPosition, position, progress, safeHeight);
          const t = ease(progress);
          camera.position.set(x, y, z);
          camera.quaternion.slerpQuaternions(fromRotation, rotation, t);
          updateLens(t);
          camera.updateMatrixWorld(true);
        },
      };
      requestFrame();
    };
    const exitWalk = () => {
      if (paused() || disposed || !walk) return;
      const point = walk.position();
      const room = modeFlight ? currentRoom : roomOf(point.x, point.z);
      closeForNavigation();
      modes.request('overview', { room: room === 'hall' && returnToWholeHouse ? null : room ?? currentRoom });
    };
    const modes = createModeMachine({
      onEnter(mode, _from, { room }) {
        saveMode(mode);
        if (mode === 'overview') {
          setCurrentRoom(room);
          const pose = overviewPose(room);
          const position = new Vector3(...pose.position);
          const target = new Vector3(...pose.target);
          const rotation = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(position, target, camera.up));
          animateMode(position, rotation, mode, () => {
            rig.controls.target.copy(target);
            rig.setEnabled(true);
          });
          return;
        }

        savedScroll = { left: win.scrollX, top: win.scrollY };
        returnToWholeHouse = room === null;
        root.classList.add('room--walk');
        doc.body.classList.add('room-walk-open');
        walkBounds = canvas.getBoundingClientRect();
        if (enterWalkButton) enterWalkButton.hidden = true;
        if (overviewButton) overviewButton.hidden = false;
        stage.focus({ preventScroll: true });
        clearHighlight();
        hovered = focused = null;
        cutawayWalls.clear();
        setWallCutaway(parts, cutawayWalls);
        lastCutawayRoom = undefined;
        walkDoors = new Group();
        scene.add(walkDoors);
        pickingRoots.push(walkDoors);
        const controller = walkModule!.createWalk({
          stage, canvas, camera, reduced, quality, onExit: exitWalk, onSelect: ui.open,
          pick: (x, y) => hitTest(walkBounds, x, y), reach: 3.5,
        }, {
          doors: walkDoors, doorMaterial, obstacles: walkObstacles, wake: requestFrame, isReduced: () => reduced,
          onHover: (id) => { hovered = id; updateHighlight(); },
          onPosition: (x, z) => {
            const room = roomOf(x, z);
            if (room && room !== 'hall') returnToWholeHouse = false;
            setCurrentRoom(room);
          },
        });
        walk = controller;
        const point = room === null ? HOUSE.spawn : doorPoint(room);
        const rotation = new Quaternion().setFromEuler(new Euler(0, point.yaw, 0, 'YXZ'));
        animateMode(new Vector3(point.x, walkModule!.eyeHeight, point.z), rotation, mode, () => {
          controller.enter(point);
          controller.setInputEnabled(!paused() && !ui.hasSelection());
          parts.shell.setWalkVisible(true);
        });
      },
      onExit(mode) {
        parts.shell.setWalkVisible(false);
        modeFlight = undefined;
        if (mode === 'overview') {
          if (!disposed) {
            stopIntro(false);
            rig.setEnabled(false);
          }
          return;
        }
        const { fov, zoom } = camera;
        walk?.dispose();
        walk = undefined;
        if (walkDoors) {
          pickingRoots.splice(pickingRoots.indexOf(walkDoors), 1);
          scene.remove(walkDoors);
          walkDoors = undefined;
        }
        root.classList.remove('room--walk');
        doc.body.classList.remove('room-walk-open');
        if (overviewButton) overviewButton.hidden = true;
        if (enterWalkButton) {
          enterWalkButton.hidden = false;
          if (!disposed) enterWalkButton.focus({ preventScroll: true });
        }
        if (!disposed) {
          // Giữ ống kính Walk làm mốc đầu của chuyến bay lên.
          resizeViewport();
          camera.fov = fov;
          camera.zoom = zoom;
          camera.updateProjectionMatrix();
        }
        if (savedScroll) {
          win.scrollTo({ ...savedScroll, behavior: 'instant' });
          savedScroll = undefined;
        }
      },
    });
    cleanups.push(modes.dispose);

    const enterWalk = async () => {
      try {
        walkModule ??= await loadWalk();
        if (disposed || paused()) return;
        closeForNavigation();
        modes.request('walk', { room: currentRoom });
      } catch {
        if (!disposed) {
          if (modes.mode() === 'walk') {
            modes.request('overview', { room: currentRoom });
            modeFlight?.finish();
          }
          if (walkStatus) walkStatus.textContent = 'Walk mode could not load.';
        }
      } finally {
        if (enterWalkButton) enterWalkButton.disabled = false;
      }
    };
    const requestWalk = () => {
      if (disposed || walk || paused()) return;
      if (importingWalk) return importingWalk;
      if (enterWalkButton) enterWalkButton.disabled = true;
      if (walkStatus) walkStatus.textContent = '';
      importingWalk = enterWalk().finally(() => {
        importingWalk = undefined;
      });
      return importingWalk;
    };
    if (enterWalkButton) listen(enterWalkButton, 'click', () => { void requestWalk(); });
    if (overviewButton) listen(overviewButton, 'click', exitWalk);
    listen(win, 'resize', resize);
    panelSheet?.addEventListener?.('change', syncPanelView);
    cleanups.push(() => panelSheet?.removeEventListener?.('change', syncPanelView));
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver((entries) => {
        if (entries.some(({ target }) => target === stage)) resize();
        else syncPanelView();
      });
      cleanups.push(() => observer.disconnect());
      observer.observe(stage);
      if (panel) observer.observe(panel);
    }
    listen(doc, 'portfolio:themechange', () => {
      clearHighlight();
      const theme = currentTheme();
      applyThemeScene(parts, theme);
      doorMaterial.color.set(theme.windowGlow);
      updateHighlight();
      requestFrame();
    });
    listen(canvas, 'webglcontextlost', (event) => {
      event.preventDefault();
      const selectedId = selection?.id;
      dispose();
      // UI dùng chung với danh sách vẫn nhận lượt chọn khi cảnh không còn WebGL.
      if (selectedId) sharedUi?.open(selectedId, 'list');
    });
    listen(canvas, 'pointerdown', (event) => {
      // Vẫn để OrbitControls nhận sự kiện, nhưng không bắt đầu lượt chọn từ cú chạm nắp hộp.
      if (intro) introPointerDowns.add(event);
      stopIntro(false);
    }, true);
    listen(canvas, 'wheel', () => stopIntro(false), true);
    listen(doc, 'keydown', (event) => {
      if ((event as KeyboardEvent).key !== 'Escape' || event.defaultPrevented || paused()) return;
      const { ctrlKey, altKey, metaKey } = event as KeyboardEvent;
      if (walk && (ctrlKey || altKey || metaKey)) return;
      if (!intro && (!frames || ui.hasSelection())) return;
      if (event.target instanceof win.Element && event.target.closest('input, textarea, select, [contenteditable]')) return;
      // Menu có thể xử lý Escape sau listener này, nên kiểm cả trạng thái mở.
      if (doc.body.classList.contains('nav-open') || doc.querySelector(
        '.site-header [aria-expanded="true"], :is(#theme-pill-btn, [data-nav-toggle], [data-nav-dropdown])[aria-expanded="true"]',
      )) return;
      const dialogs = doc.querySelectorAll('dialog[open], [role="dialog"]:not(dialog)');
      if ([...dialogs].some((dialog) => !dialog.closest('[hidden], [aria-hidden="true"], [inert]'))) return;
      if (walk && !modeFlight) return;
      event.preventDefault();
      if (walk) exitWalk();
      else if (intro) stopIntro();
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
      modeFlight?.update(dt);
      const walkAnimating = !modeFlight && walk?.update(dt);
      const hadEffect = effects?.active();
      const effectAnimating = effects?.update(dt);
      if (hadEffect) hitTest.invalidatePose();
      if (!walk && !modeFlight) {
        rig.controls.update();
        syncCutaway();
      }
      render.render(scene, camera);
      if (++frames === 1) {
        root.dataset.roomReady = 'true';
        if (shouldLoadModels) void loadInitialModels().catch(() => {
          if (!disposed) console.warn('room: không tải được mô hình');
        });
      }
      return walkAnimating || effectAnimating;
    };
    function onFrame(now?: number) {
      if (disposed) return;
      if (paused()) {
        syncLoop();
        return;
      }
      try {
        const animating = draw(now);
        if (quality.onDemand) {
          if (intro || rig.isFlying() || duck?.isAnimating() || modeFlight || animating) requestFrame();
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
      if (!modeFlight) walk?.setInputEnabled(next && !ui.hasSelection());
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
        mode: modes.mode,
        async setMode(mode) {
          if (mode === 'walk') await requestWalk();
          else {
            await importingWalk;
            exitWalk();
          }
          // Hook trả về khi điều khiển đã sẵn sàng, kể cả khi đồng hồ khung đang dừng.
          if (!disposed && modes.mode() === mode) modeFlight?.finish();
        },
        player: () => !disposed && !modeFlight && walk ? walk.position() : null,
        async teleport(roomOrObject) {
          if (disposed || !walk || paused()) return;
          const room = parts.rooms.has(roomOrObject as RoomId) ? roomOrObject as RoomId : null;
          if (room === null && !parts.objects.has(roomOrObject)) return;
          closeForNavigation();
          returnToWholeHouse = false;
          modeFlight?.finish();
          const point = room === null ? viewPoint(roomOrObject) : doorPoint(room);
          await walk.teleport(point, false, room === null ? walkAim(roomOrObject) : undefined);
        },
        effectState: () => ({ active: effects?.active() ?? null, presented: selection?.presented === true }),
        wallsHidden: () => parts.walls.filter(({ mesh }) => !mesh.visible).map(({ id }) => id),
        ceilingRooms: () => parts.shell.visibleCeilingRooms(),
        walkDetails: () => parts.shell.visibleWalkDetails(),
        cutawayDetails() {
          const visibleDecor: string[] = [];
          for (const [id, root] of decor.roots) {
            if (!isVisibleInScene(root, scene)) continue;
            let visible = false;
            root.traverseVisible((object) => {
              if (object instanceof Mesh && object.geometry.drawRange.count > 0) {
                visible ||= [object.material].flat().some((material) => material.visible);
              }
            });
            if (visible) visibleDecor.push(id);
          }
          return { decor: visibleDecor, trimWalls: parts.shell.visibleTrimWalls() };
        },
        decorState: decor.modelState,
      };
      win.__room = hook;
      cleanups.push(() => { if (win.__room === hook) delete win.__room; });
    }

    cleanups.push(quality.onDemand ? cancelFrame : () => render.setAnimationLoop(null));
    if (!paused()) draw();
    syncLoop();
    if (enterWalkButton && !win.matchMedia?.('(pointer: coarse)').matches && !win.matchMedia?.('(max-width: 720px)').matches) {
      try { if (win.localStorage.getItem(walkModeKey) === 'walk') void requestWalk(); }
      catch { /* Không cần storage để vào Đi bộ. */ }
    }
    return { dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
