import { readFileSync } from 'node:fs';
import { AnimationClip, AnimationMixer, Box3, BoxGeometry, BufferGeometry, Color, Group, InstancedMesh, Light, Material, Matrix4, Mesh, MeshStandardMaterial, NumberKeyframeTrack, Raycaster, SkinnedMesh, Texture, Vector2, Vector3, type PerspectiveCamera, type Scene } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindRoomUi } from '../../src/room/a11y';
import { mountRoom } from '../../src/room/app';
import * as roomCamera from '../../src/room/camera';
import { buildRoomContent } from '../../src/room/content';
import { DECOR_LAYOUT, decorColliders } from '../../src/room/decor-layout';
import * as duckAnimation from '../../src/room/duck';
import * as roomEffects from '../../src/room/effects';
import { FURNISHING, type DecorModelId, type FurnishingOptions } from '../../src/room/furnishing';
import * as roomLoader from '../../src/room/loader';
import type { ParseModel } from '../../src/room/loader';
import { doorPoint, HOUSE, obstacleRects, viewPoint } from '../../src/room/house';
import { DECOR_MODEL_URLS, MODEL_URLS } from '../../src/room/models';
import { idFromObject } from '../../src/room/picking';
import * as roomPicking from '../../src/room/picking';
import { getObject, ROOM_OBJECTS } from '../../src/room/registry';
import { isVisibleInScene } from '../../src/room/resources';
import * as roomScene from '../../src/room/scene';
import { themeScene } from '../../src/room/theme-scene';
import * as walkModule from '../../src/room/walk';
import { roomGlb } from '../e2e/fixtures/room-glb';
import { animatedDuckGlb } from './duck-glb';
import { fullFurnishing } from './furnishing-fixture';

const introKey = 'room-intro-seen';
const blockedEffects = async () => { throw new Error('blocked effects chunk'); };
vi.mock('../../src/room/models', () => ({ MODEL_URLS: {}, DECOR_MODEL_URLS: {} }));

const renderer = vi.hoisted(() => ({
  construct: vi.fn(),
  dispose: vi.fn(),
  forceContextLoss: vi.fn(),
  render: vi.fn<(scene: Scene, camera: PerspectiveCamera) => void>(),
  setAnimationLoop: vi.fn<(loop: ((now?: number) => void) | null) => void>(),
  setPixelRatio: vi.fn(),
  setSize: vi.fn(),
  shadowMap: { enabled: false },
}));

vi.mock('three', async (original) => ({
  ...await original<typeof import('three')>(),
  WebGLRenderer: class {
    constructor(options: unknown) { renderer.construct(options); }
    dispose = renderer.dispose;
    forceContextLoss = renderer.forceContextLoss;
    render = renderer.render;
    setAnimationLoop = renderer.setAnimationLoop;
    setPixelRatio = renderer.setPixelRatio;
    setSize = renderer.setSize;
    shadowMap = renderer.shadowMap;
  },
}));

const parseGlb = vi.hoisted(() => vi.fn<ParseModel>());
const glbFixture = vi.hoisted(() => ({ real: false }));
vi.mock('three/addons/loaders/GLTFLoader.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('three/addons/loaders/GLTFLoader.js')>();
  return {
    ...original,
    GLTFLoader: class extends original.GLTFLoader {
      override parse(...args: Parameters<ParseModel>): void {
        if (glbFixture.real) super.parse(...args);
        else parseGlb(...args);
      }
    },
  };
});

function roomWarnings(calls: unknown[][]) {
  return calls.filter(([first]) => typeof first === 'string' && getObject(first));
}

describe('mountRoom', () => {
  const cleanups: Array<() => void> = [];
  const loseContext = vi.fn();
  const isContextLost = vi.fn();
  let root: HTMLElement;
  let canvas: HTMLCanvasElement;
  let hidden: boolean;

  function useFurnishing(fixture: FurnishingOptions) {
    const saved = { ...FURNISHING };
    Object.assign(FURNISHING, fixture);
    cleanups.push(() => { Object.assign(FURNISHING, saved); });
  }

  function useDecorUrls(urls: Partial<Record<DecorModelId, string>>) {
    Object.assign(DECOR_MODEL_URLS, urls);
    cleanups.push(() => Object.keys(urls).forEach((id) => Reflect.deleteProperty(DECOR_MODEL_URLS, id)));
  }

  function sizeCanvas(width: number, height: number) {
    const stage = root.querySelector('#room-stage')!;
    Object.defineProperties(stage, {
      clientWidth: { value: width, configurable: true },
      clientHeight: { value: height, configurable: true },
    });
    const rect = new DOMRect(0, 0, width, height);
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(rect);
    return rect;
  }

  function aimCamera(camera: PerspectiveCamera, position: Vector3, target: Vector3) {
    camera.position.copy(position);
    camera.lookAt(target);
    camera.updateMatrixWorld(true);
  }

  function aimAtObject(scene: Scene, camera: PerspectiveCamera, id: string) {
    const target = new Box3().setFromObject(scene.getObjectByName(id)!).getCenter(new Vector3());
    aimCamera(camera, target.clone().add(new Vector3(0, 4, 0.25)), target);
  }

  function aimAtHouse(camera: PerspectiveCamera) {
    const pose = roomCamera.overviewPose(null);
    const target = new Vector3(...pose.target);
    const position = new Vector3(...pose.position);
    aimCamera(camera, position, target);
  }

  function expectPose(actual: ReturnType<typeof roomCamera.overviewPose>, expected: ReturnType<typeof roomCamera.overviewPose>) {
    actual.position.forEach((value, axis) => expect(value).toBeCloseTo(expected.position[axis], 7));
    actual.target.forEach((value, axis) => expect(value).toBeCloseTo(expected.target[axis], 7));
  }

  function addRoomChips() {
    const source = readFileSync('src/pages/room.astro', 'utf8');
    const markup = source.match(/<nav id="room-chips"[\s\S]*?<\/nav>/)?.[0];
    expect(markup, 'room.astro chip navigation').toBeDefined();
    root.querySelector('#room-stage')!.insertAdjacentHTML('afterend', markup!);
    return root.querySelector<HTMLElement>('#room-chips')!;
  }

  function addWalkControls() {
    const source = readFileSync('src/pages/room.astro', 'utf8');
    const markup = source.match(/(<div id="room-view-controls"[\s\S]*?)<\/div>\s*<nav id="room-chips"/)?.[1];
    expect(markup, 'room.astro Walk controls').toBeDefined();
    root.querySelector('#room-stage')!.insertAdjacentHTML('beforeend', markup!);
    const enter = root.querySelector<HTMLButtonElement>('[data-room-mode="walk"]')!;
    const exit = root.querySelector<HTMLButtonElement>('[data-room-mode="overview"]')!;
    return { enter, exit, status: root.querySelector<HTMLElement>('#room-walk-status')! };
  }

  function sendPointer(type: string, { x, y }: { x: number; y: number }, pointerType = 'mouse') {
    const event = Object.assign(new MouseEvent(type, { clientX: x, clientY: y, button: 0, cancelable: true }), {
      pointerId: 1, pointerType, isPrimary: true,
    });
    canvas.dispatchEvent(event);
  }

  function pressKey(code: string, target: EventTarget = document) {
    const event = new KeyboardEvent('keydown', { code, key: code, cancelable: true, bubbles: true });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }

  function mockSheetLayout(initial: boolean) {
    let sheet = initial;
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      get matches() { return sheet && query === '(width < 900px) and (height > 500px), (width < 900px) and (orientation: portrait)'; },
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }) as unknown as MediaQueryList);
    return (value: boolean) => { sheet = value; };
  }

  function recordFlights() {
    const createRig = roomCamera.createCameraRig;
    const flyTo = vi.fn<roomCamera.CameraRig['flyTo']>().mockResolvedValue(undefined);
    // Các ca chọn vật chỉ ghi yêu cầu bay để giữ nguyên góc đặt tia.
    vi.spyOn(roomCamera, 'createCameraRig').mockImplementation((...args) => ({ ...createRig(...args), flyTo }));
    return flyTo;
  }

  function addDuckButton() {
    root.insertAdjacentHTML('beforeend', '<ul id="room-list"><li><button data-room-id="duck">Duckcy</button></li></ul>');
    return root.querySelector<HTMLButtonElement>('[data-room-id="duck"]')!;
  }

  function addIntroPickerUi() {
    canvas.insertAdjacentHTML('afterend', '<div id="room-hover-label" hidden></div>');
    root.insertAdjacentHTML('beforeend', `
      <aside id="room-panel" hidden><h2 id="room-panel-title" tabindex="-1"></h2>
        <button id="room-panel-close" type="button">Close</button><div id="room-panel-body"></div>
        <div id="room-panel-links"></div><div id="room-game-slot" hidden></div>
      </aside>`);
    return { panel: root.querySelector<HTMLElement>('#room-panel')!, button: addDuckButton() };
  }

  function addSelectionUi(...ids: string[]) {
    const { panel } = addIntroPickerUi();
    const list = root.querySelector('#room-list')!;
    for (const id of ids) {
      const button = document.createElement('button');
      button.dataset.roomId = id;
      button.setAttribute('aria-expanded', 'false');
      list.append(button);
    }
    return {
      panel,
      button: (id: string) => list.querySelector<HTMLButtonElement>(`[data-room-id="${id}"]`)!,
      close: panel.querySelector<HTMLButtonElement>('#room-panel-close')!,
    };
  }

  function enableIntro() {
    history.replaceState(null, '', '/room/?room-test&room-intro');
    localStorage.removeItem(introKey);
  }

  function chatLog(busy: boolean) {
    const messages = document.createElement('div');
    messages.className = 'chatbot-messages';
    messages.setAttribute('aria-busy', String(busy));
    return messages;
  }

  function fakeFrames() {
    let now = 0;
    let nextId = 0;
    const pending = new Map<number, FrameRequestCallback>();
    vi.spyOn(window.performance, 'now').mockImplementation(() => now);
    const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      pending.set(++nextId, callback);
      return nextId;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => { pending.delete(id); });
    return {
      request,
      advance(ms: number) {
        for (let end = now + ms; now < end;) {
          now = Math.min(end, now + 20);
          for (const id of [...pending.keys()]) {
            const callback = pending.get(id);
            pending.delete(id);
            callback?.(now);
          }
          renderer.setAnimationLoop.mock.lastCall?.[0]?.(now);
        }
      },
    };
  }

  beforeEach(() => {
    renderer.construct.mockReset();
    renderer.render.mockReset();
    parseGlb.mockReset();
    glbFixture.real = false;
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => new Response(Uint8Array.from(roomGlb()))));
    document.documentElement.dataset.theme = 'dark';
    document.body.className = '';
    document.body.innerHTML = '<div id="room-root" class="room--3d"><div id="room-stage" tabindex="-1"><canvas id="room-canvas"></canvas></div></div>';
    root = document.getElementById('room-root')!;
    canvas = document.querySelector('canvas')!;
    isContextLost.mockReturnValue(false);
    const gl = { getExtension: () => ({ loseContext }), isContextLost };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(gl as unknown as WebGL2RenderingContext);
    hidden = false;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    vi.spyOn(window.navigator, 'hardwareConcurrency', 'get').mockReturnValue(4);
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(3);
    history.replaceState(null, '', '/room/');
    localStorage.setItem(introKey, '1');
    localStorage.removeItem('room-mode');
  });

  afterEach(() => {
    cleanups.splice(0).reverse().forEach((dispose) => dispose());
    delete document.documentElement.dataset.motionPreference;
    delete document.documentElement.dataset.motionState;
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    localStorage.removeItem(introKey);
  });

  it.each(['orbit', 'pan'] as const)('resets a closed-panel camera after %s on Escape', async (gesture) => {
    const rig = vi.spyOn(roomCamera, 'createCameraRig');
    history.replaceState(null, '', '/room/?room-test');
    document.documentElement.dataset.motionPreference = 'paused';
    cleanups.push((await mountRoom(root, {})).dispose);
    const overview = window.__room!.cameraPose();
    const { controls } = rig.mock.results[0].value!;
    if (gesture === 'orbit') controls.object.position.x = 1;
    else controls.target.set(1.2, 0.5, 0.3);
    controls.update();
    const changed = window.__room!.cameraPose();
    expect(changed).not.toEqual(overview);
    const input = document.createElement('input');
    document.body.append(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(window.__room!.cameraPose()).toEqual(changed);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    expectPose(window.__room!.cameraPose(), overview);
  });

  it('loads Walk on demand, descends to the focused room and ascends after restoring the page', async () => {
    const { advance } = fakeFrames();
    history.replaceState(null, '', '/room/?room-test');
    sizeCanvas(1200, 720);
    const nav = addRoomChips();
    const { enter, exit } = addWalkControls();
    const load = vi.fn(async () => walkModule);
    const scroll = vi.spyOn(window, 'scrollTo');
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(320);
    const rig = vi.spyOn(roomCamera, 'createCameraRig');
    const scene = vi.spyOn(roomScene, 'createScene');
    cleanups.push((await mountRoom(root, {}, undefined, true, load)).dispose);
    expect(load).not.toHaveBeenCalled();
    expect(exit.hidden).toBe(true);
    expect(canvas.style.touchAction).toBe('pan-y');
    nav.querySelector<HTMLButtonElement>('[data-room="skills"]')!.click();
    advance(620);
    const hook = window.__room!;
    const overview = roomCamera.overviewPose('skills');
    expectPose(hook.cameraPose(), overview);
    enter.click();
    await vi.waitFor(() => expect(root.classList.contains('room--walk')).toBe(true));
    expect(load).toHaveBeenCalledOnce();
    expect(document.body.classList.contains('room-walk-open')).toBe(true);
    expect(document.activeElement).toBe(root.querySelector('#room-stage'));
    expect(rig.mock.results[0].value!.controls.enabled).toBe(false);
    expect(scene.mock.results[0].value!.walls.every(({ mesh }) => mesh.visible)).toBe(true);
    expect(hook.cameraPose().position[1]).toBeCloseTo(overview.position[1]);
    advance(460);
    expect(hook.cameraPose().position[1]).toBeGreaterThan(1.55);
    advance(460);
    const atDoor = doorPoint('skills');
    expect(hook.cameraPose().position).toEqual([atDoor.x, 1.55, atDoor.z]);
    const camera = scene.mock.results[0].value!.camera;
    expect(camera.fov).toBe(70);
    expect(canvas.style.touchAction).toBe('none');
    expect(localStorage.getItem('room-mode')).toBe('walk');

    exit.click();
    expect(root.classList.contains('room--walk')).toBe(false);
    expect(document.body.classList.contains('room-walk-open')).toBe(false);
    expect(scroll).toHaveBeenLastCalledWith({ left: 0, top: 320, behavior: 'instant' });
    expect(document.activeElement).toBe(enter);
    expect(canvas.style.touchAction).toBe('pan-y');
    expect(hook.cameraPose().position[1]).toBeCloseTo(1.55);
    advance(920);
    expectPose(hook.cameraPose(), overview);
    expect(rig.mock.results[0].value!.controls.enabled).toBe(true);
    expect(camera.fov).toBe(52);
    expect(localStorage.getItem('room-mode')).toBe('overview');
  });

  it('uses identical solid decor collisions with or without model loading', async () => {
    const { advance } = fakeFrames();
    document.documentElement.dataset.motionPreference = 'paused';
    const { enter } = addWalkControls();
    addSelectionUi(...ROOM_OBJECTS.map(({ id }) => id).filter((id) => id !== 'duck'));
    const build = vi.spyOn(roomScene, 'createScene');
    const createWalk = vi.fn(walkModule.createWalk);
    const hitTest = vi.spyOn(roomPicking, 'createRoomHitTest');
    const stage = root.querySelector<HTMLElement>('#room-stage')!;
    const joystick = stage.querySelector<HTMLElement>('#room-walk-joystick')!;
    vi.spyOn(joystick, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100));
    const steer = (type: string, y: number) => joystick.dispatchEvent(Object.assign(
      new MouseEvent(type, { clientX: 50, clientY: y, button: 0, cancelable: true }),
      { pointerId: 2, pointerType: 'touch' },
    ));
    const bench = DECOR_LAYOUT.find(({ id }) => id === 'hall-bench')!;
    const desk = DECOR_LAYOUT.find(({ id }) => id === 'skills-desk-console')!;
    const [benchBounds, deskBounds] = decorColliders([bench, desk]);
    const enabled = DECOR_LAYOUT.filter(({ model }) => FURNISHING.models[model]);
    const tierObstacles = [];
    for (const { software, hooks } of [
      { software: false, hooks: false }, { software: true, hooks: false }, { software: true, hooks: true },
    ]) {
      vi.stubEnv('MODE', hooks ? 'test' : 'production');
      stage.hidden = false;
      root.classList.add('room--3d');
      localStorage.removeItem('room-mode');
      const mounted = await mountRoom(root, buildRoomContent(), undefined, software, async () => ({ ...walkModule, createWalk }));
      cleanups.push(mounted.dispose);
      const { scene, objects } = build.mock.results.at(-1)!.value!;
      const roots = hitTest.mock.calls.at(-1)![1];
      for (const { id, model, wallId } of DECOR_LAYOUT) {
        const node = scene.getObjectByName(`room-decor-${id}`);
        if (!FURNISHING.models[model]) {
          expect(node, id).toBeUndefined();
          expect(roots.some(({ name }) => name === `room-decor-${id}`), id).toBe(false);
        } else if (wallId) {
          expect(roots).not.toContain(node);
          expect(node?.parent?.name, id).toBe(!software || hooks ? wallId : undefined);
        } else {
          expect(node?.parent, id).toBe(scene);
          expect(roots.filter((root) => root === node), id).toHaveLength(1);
        }
      }
      expect(objects.size).toBe(17);
      expect(root.querySelectorAll('#room-list button[data-room-id]')).toHaveLength(17);
      enter.click();
      await vi.waitFor(() => expect(root.classList.contains('room--walk')).toBe(true));
      tierObstacles.push(createWalk.mock.lastCall![1]?.obstacles);
      const walk = createWalk.mock.results.at(-1)!.value!;

      if (FURNISHING.models[bench.model]) {
        walk.enter({ x: bench.position[0], z: benchBounds.maxZ + 0.8, yaw: 0 });
        expect(pressKey('KeyW', stage)).toBe(true);
        advance(1000);
        stage.dispatchEvent(new KeyboardEvent('keyup', { key: 'w', code: 'KeyW', bubbles: true }));
        expect(walk.position().x).toBe(bench.position[0]);
        expect(walk.position().z).toBeCloseTo(benchBounds.maxZ + 0.3, 7);
      }

      if (FURNISHING.models[desk.model]) {
        walk.enter({ x: desk.position[0], z: deskBounds.maxZ + 0.8, yaw: 0 });
        steer('pointerdown', 50);
        steer('pointermove', 0);
        advance(1000);
        steer('pointerup', 0);
        expect(walk.position().x).toBe(desk.position[0]);
        expect(walk.position().z).toBeCloseTo(deskBounds.maxZ + 0.3, 7);
      }
      mounted.dispose();
    }
    const [hardwareObstacles, softwareObstacles, hooksObstacles] = tierObstacles;
    expect(softwareObstacles).toEqual(hardwareObstacles);
    expect(hooksObstacles).toEqual(hardwareObstacles);
    expect(hardwareObstacles).toEqual(obstacleRects(decorColliders(enabled)));
  });

  it('loads each enabled decor model once after the initial seventeen-model batch', async () => {
    const { advance, request } = fakeFrames();
    hidden = true;
    history.replaceState(null, '', '/room/?room-test');
    document.documentElement.dataset.motionPreference = 'paused';
    const interactive = Promise.withResolvers<roomLoader.LoadReport>();
    const loadInteractive = vi.spyOn(roomLoader, 'loadModels').mockReturnValueOnce(interactive.promise);
    const urls = Object.fromEntries(Object.keys(FURNISHING.models).map((id) => [id, `/decor-${id}.glb`]));
    useDecorUrls(urls);
    const placements = DECOR_LAYOUT.filter(({ model }) => FURNISHING.models[model]);
    const enabledUrls = new Set(placements.map(({ model }) => urls[model]));
    const decorLoader = vi.fn<typeof import('../../src/room/decor-models').loadDecorModels>()
      .mockResolvedValue({ loaded: [], failed: [] });
    const decorImport = vi.fn(async () => ({ loadDecorModels: decorLoader }));
    cleanups.push((await mountRoom(root, {}, undefined, true, undefined, undefined, decorImport)).dispose);
    expect(renderer.render).not.toHaveBeenCalled();
    expect(decorImport).not.toHaveBeenCalled();
    expect(window.__room!.decorState()).toEqual(Object.fromEntries(placements.map(({ id }) => [id, 'placeholder'])));
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    advance(20);
    await vi.waitFor(() => expect(loadInteractive).toHaveBeenCalledOnce());
    expect(loadInteractive.mock.calls[0][0]).toEqual(ROOM_OBJECTS.map(({ id }) => id));
    expect(decorImport).not.toHaveBeenCalled();
    interactive.resolve({ loaded: [], failed: [{ id: 'duck', reason: 'load-error' }] });
    if (!enabledUrls.size) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(decorImport).not.toHaveBeenCalled();
      return;
    }
    await vi.waitFor(() => expect(decorLoader).toHaveBeenCalledOnce());
    expect(decorImport).toHaveBeenCalledOnce();
    const options = decorLoader.mock.calls[0][0];
    expect(options.signal).toBe(loadInteractive.mock.calls[0][2].signal);
    expect(options.placements).toEqual(placements);
    expect(new Set(options.placements.map(({ model }) => options.urls[model]))).toEqual(enabledUrls);
    advance(60);
    const wakeCount = request.mock.calls.length;
    options.onChange();
    expect(request.mock.calls.length).toBeGreaterThan(wakeCount);
  });

  it('leaves the decor chunk unloaded in the software release even with URLs', async () => {
    vi.stubEnv('MODE', 'production');
    history.replaceState(null, '', '/room/?room-test');
    useFurnishing(fullFurnishing);
    useDecorUrls({ planter: '/planter.glb' });
    const loadInteractive = vi.spyOn(roomLoader, 'loadModels');
    const decorImport = vi.fn(async () => ({ loadDecorModels: vi.fn() }));
    cleanups.push((await mountRoom(root, {}, undefined, true, undefined, undefined, decorImport)).dispose);
    expect(renderer.render).toHaveBeenCalled();
    expect(loadInteractive).not.toHaveBeenCalled();
    expect(decorImport).not.toHaveBeenCalled();
    expect(window.__room).toBeUndefined();
  });

  it('does not start the deferred decor module after disposing the room', async () => {
    useFurnishing(fullFurnishing);
    useDecorUrls({ planter: '/planter.glb' });
    const deferred = Promise.withResolvers<typeof import('../../src/room/decor-models')>();
    const loadDecorModels = vi.fn();
    const decorImport = vi.fn(() => deferred.promise);
    const mounted = await mountRoom(root, {}, undefined, true, undefined, undefined, decorImport);
    cleanups.push(mounted.dispose);
    await vi.waitFor(() => expect(decorImport).toHaveBeenCalledOnce());
    mounted.dispose();
    deferred.resolve({ loadDecorModels });
    await deferred.promise;
    expect(loadDecorModels).not.toHaveBeenCalled();
  });

  it('treats an Overview click on floor decor as a miss and returns to the whole house', async () => {
    useFurnishing(fullFurnishing);
    history.replaceState(null, '', '/room/?room-test');
    document.documentElement.dataset.motionPreference = 'paused';
    sizeCanvas(1200, 720);
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    const nav = addRoomChips();
    const { panel } = addIntroPickerUi();
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true)).dispose);
    nav.querySelector<HTMLButtonElement>('[data-room="hall"]')!.click();
    const hook = window.__room!;
    expectPose(hook.cameraPose(), roomCamera.overviewPose('hall'));
    const [scene, camera] = renderer.render.mock.lastCall!;
    scene.updateMatrixWorld(true);
    const bench = scene.getObjectByName('room-decor-hall-bench')!;
    const bounds = new Box3().setFromObject(bench);
    const target = bounds.getCenter(new Vector3()).setY(bounds.max.y);
    aimCamera(camera, target.clone().add(new Vector3(0, 4, 0.15)), target);
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(), camera);
    expect(ray.intersectObject(bench).length).toBeGreaterThan(0);
    const point = { x: 600, y: 360 };
    expect(hook.firstHitAt(point.x, point.y)).toBeNull();
    sendPointer('pointerdown', point);
    sendPointer('pointerup', point);
    expect(panel.hidden).toBe(true);
    expectPose(hook.cameraPose(), roomCamera.overviewPose(null));
  });

  it('uses the same model switches for meshes, requests, ray roots and Walk obstacles', async () => {
    document.documentElement.dataset.motionPreference = 'paused';
    const models = { ...fullFurnishing.models, planter: false, 'wall-shelf': false };
    useFurnishing({ ...fullFurnishing, models });
    useDecorUrls({ planter: '/planter.glb', 'wall-shelf': '/shelf.glb', 'hall-bench': '/bench.glb' });
    history.replaceState(null, '', '/room/?room-test');
    parseGlb.mockImplementation((_bytes, _path, accept) => {
      accept({ scene: new Group().add(new Mesh(new BoxGeometry(), new MeshStandardMaterial())), animations: [] });
    });
    const { enter } = addWalkControls();
    const createWalk = vi.fn(walkModule.createWalk);
    const hitTest = vi.spyOn(roomPicking, 'createRoomHitTest');
    cleanups.push((await mountRoom(root, {}, undefined, false, async () => ({ ...walkModule, createWalk }))).dispose);
    const [scene] = renderer.render.mock.lastCall!;
    const pickingRoots = hitTest.mock.calls[0][1];
    for (const { id, model } of DECOR_LAYOUT) {
      expect(Boolean(scene.getObjectByName(`room-decor-${id}`)), id).toBe(models[model]);
    }
    const enabled = DECOR_LAYOUT.filter(({ model }) => models[model]);
    expect(pickingRoots.filter(({ name }) => name.startsWith('room-decor-')).map(({ name }) => name))
      .toEqual(enabled.filter(({ wallId }) => wallId === null).map(({ id }) => `room-decor-${id}`));
    enter.click();
    await vi.waitFor(() => expect(createWalk).toHaveBeenCalledOnce());
    expect(createWalk.mock.lastCall![1]?.obstacles).toEqual(obstacleRects(decorColliders(enabled)));
    await vi.waitFor(() => expect(window.__room!.decorState()['hall-bench']).toBe('glb'));
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual(['/bench.glb']);
  });

  it('moves at roof clearance before descending from the minimum Overview camera height', async () => {
    const { advance } = fakeFrames();
    const { enter } = addWalkControls();
    const scene = vi.spyOn(roomScene, 'createScene');
    cleanups.push((await mountRoom(root, {}, undefined, true, async () => walkModule)).dispose);
    const { camera } = scene.mock.results[0].value!;
    const height = HOUSE.height + 0.6;
    const start = new Vector3(0, height, 9);
    aimCamera(camera, start, new Vector3(0, HOUSE.height / 2, 0));
    enter.click();
    await vi.waitFor(() => expect(root.classList.contains('room--walk')).toBe(true));
    const point = HOUSE.spawn;
    advance(240);
    expect(camera.position.y).toBe(height);
    expect(camera.position.z).toBeLessThan(start.z);
    expect(camera.position.z).toBeGreaterThan(point.z);
    advance(440);
    expect(camera.position.x).toBe(point.x);
    expect(camera.position.z).toBe(point.z);
    expect(camera.position.y).toBeLessThan(height);
    advance(260);
    expect(camera.position.toArray()).toEqual([point.x, 1.55, point.z]);
  });

  it('reports actual decor visibility and drawn trim during cutaway', async () => {
    useFurnishing(fullFurnishing);
    history.replaceState(null, '', '/room/?room-test');
    const build = vi.spyOn(roomScene, 'createScene');
    cleanups.push((await mountRoom(root, {})).dispose);
    const parts = build.mock.results[0].value!;
    const { scene } = parts;
    const frame = scene.getObjectByName('room-decor-duckcy-window-frame')!;
    const trim = scene.getObjectByName('room-trim-duckcy') as Mesh;
    const details = () => window.__room!.cutawayDetails();
    roomScene.setWallCutaway(parts, new Set());
    expect(details().decor).toContain('duckcy-window-frame');
    expect(details().trimWalls).toContain('duckcy-north');

    roomScene.setWallCutaway(parts, new Set(['duckcy-north']));
    expect(frame.visible).toBe(true);
    expect(details().decor).not.toContain('duckcy-window-frame');
    expect(details().trimWalls).not.toContain('duckcy-north');
    expect(details().trimWalls).toContain('duckcy-east');

    scene.attach(frame);
    expect(details().decor).toContain('duckcy-window-frame');
    roomScene.setWallCutaway(parts, new Set());
    trim.geometry.setDrawRange(0, 0);
    expect(details().trimWalls).not.toContain('duckcy-north');
  });

  it('keeps overhead hidden during both flights and settles immediately on reduced motion', async () => {
    const { advance } = fakeFrames();
    history.replaceState(null, '', '/room/?room-test');
    const { enter } = addWalkControls();
    const build = vi.spyOn(roomScene, 'createScene');
    const mounted = await mountRoom(root, {}, undefined, true, async () => walkModule);
    cleanups.push(mounted.dispose);
    const { camera, scene, shell } = build.mock.results[0].value!;
    const hook = window.__room!;
    const roomIds = HOUSE.rooms.map(({ id }) => id);
    const stage = canvas.parentElement!;
    const expectVisible = (visible: boolean) => {
      const ceilings = visible && FURNISHING.ceiling ? roomIds : [];
      const floorGlows = visible && FURNISHING.lightDecals ? roomIds : [];
      expect(shell.visibleCeilingRooms()).toEqual(ceilings);
      expect(hook.ceilingRooms()).toEqual(ceilings);
      expect(hook.walkDetails()).toEqual({
        ceilings, panels: ceilings, floorGlows,
      });
      for (const [prefix, enabled] of [
        ['room-ceiling', FURNISHING.ceiling], ['room-ceiling-panels', FURNISHING.ceiling], ['room-floor-glow', FURNISHING.lightDecals],
      ] as const) for (const id of roomIds) {
        const mesh = scene.getObjectByName(`${prefix}-${id}`);
        if (enabled) {
          expect(mesh, `${prefix}-${id}`).toBeInstanceOf(Mesh);
          expect(isVisibleInScene(mesh!, scene), mesh!.name).toBe(visible);
        } else expect(mesh).toBeUndefined();
      }
    };
    const beginWalk = async () => {
      enter.click();
      await vi.waitFor(() => expect(root.classList.contains('room--walk')).toBe(true));
      advance(450);
      expect(hook.player()).toBeNull();
      expectVisible(false);
    };

    expectVisible(false);
    await beginWalk();
    advance(500);
    expect(camera.position.y).toBe(walkModule.eyeHeight);
    expectVisible(true);
    expect(pressKey('Escape', stage)).toBe(true);
    expect(hook.mode()).toBe('overview');
    expect(camera.position.y).toBe(walkModule.eyeHeight);
    expectVisible(false);
    advance(450);
    expectVisible(false);
    advance(500);

    await beginWalk();
    expect(pressKey('Escape', stage)).toBe(true);
    expectVisible(false);
    advance(1000);
    expect(hook.mode()).toBe('overview');
    expectVisible(false);

    await beginWalk();
    document.documentElement.dataset.motionPreference = 'paused';
    await vi.waitFor(() => expect(hook.player()).toEqual(HOUSE.spawn));
    expect(camera.position.y).toBe(walkModule.eyeHeight);
    expectVisible(true);
    expect(pressKey('Escape', stage)).toBe(true);
    expect(camera.position.y).toBeGreaterThan(HOUSE.height);
    expectVisible(false);
    enter.click();
    await vi.waitFor(() => expect(hook.player()).toEqual(HOUSE.spawn));
    expectVisible(true);
    mounted.dispose();
    expect(shell.visibleCeilingRooms()).toEqual([]);
  });

  it('starts a mobile Walk flight after the page applies its updated motion preference', async () => {
    const { advance } = fakeFrames();
    history.replaceState(null, '', '/room/?room-test');
    const { enter } = addWalkControls();
    const motion = Object.assign(new EventTarget(), { matches: true });
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => (query === '(prefers-reduced-motion: reduce)'
      ? motion : Object.assign(new EventTarget(), { matches: query === '(pointer: coarse)' })) as MediaQueryList);
    const html = document.documentElement;
    html.dataset.motionPreference = 'running';
    html.dataset.motionState = 'reduced';
    cleanups.push((await mountRoom(root, {}, undefined, true, async () => walkModule)).dispose);
    const hook = window.__room!;
    motion.matches = false;
    advance(20);
    // initVisualEffects publishes this state on media-query change. The room
    // also observes it, so this works with its own change notification queued.
    html.dataset.motionState = 'running';
    await Promise.resolve();
    enter.click();
    await vi.waitFor(() => expect(hook.mode()).toBe('walk'));
    expect(hook.player()).toBeNull();
    expect(hook.ceilingRooms()).toEqual([]);
    const start = hook.cameraPose().position;
    advance(400);
    expect(hook.player()).toBeNull();
    expect(hook.cameraPose().position).not.toEqual(start);
    expect(hook.ceilingRooms()).toEqual([]);
    advance(600);
    expect(hook.player()).toEqual(HOUSE.spawn);
    expect(hook.cameraPose().position).toEqual([HOUSE.spawn.x, walkModule.eyeHeight, HOUSE.spawn.z]);
    expect(hook.ceilingRooms()).toEqual(FURNISHING.ceiling ? HOUSE.rooms.map(({ id }) => id) : []);
  });

  it('interpolates fov and zoom on both mode flights', async () => {
    const { advance } = fakeFrames();
    sizeCanvas(1200, 720);
    const { enter, exit } = addWalkControls();
    const scene = vi.spyOn(roomScene, 'createScene');
    cleanups.push((await mountRoom(root, {}, undefined, true, async () => walkModule)).dispose);
    const { camera } = scene.mock.results[0].value!;
    const overviewZoom = camera.zoom;
    const expectBetween = () => {
      expect(camera.fov).toBeGreaterThan(52);
      expect(camera.fov).toBeLessThan(70);
      expect(camera.zoom).toBeGreaterThan(1);
      expect(camera.zoom).toBeLessThan(overviewZoom);
    };
    enter.click();
    await vi.waitFor(() => expect(root.classList.contains('room--walk')).toBe(true));
    expect(camera.fov).toBe(52);
    expect(camera.zoom).toBe(overviewZoom);
    advance(450);
    expectBetween();
    advance(500);
    expect(camera.fov).toBe(70);
    expect(camera.zoom).toBe(1);
    exit.click();
    expect(camera.fov).toBe(70);
    expect(camera.zoom).toBe(1);
    window.dispatchEvent(new Event('resize'));
    expect(camera.zoom).toBe(1);
    advance(450);
    expectBetween();
    advance(500);
    expect(camera.fov).toBe(52);
    expect(camera.zoom).toBe(overviewZoom);
  });

  it('returns to usable Overview when the Walk factory throws synchronously', async () => {
    const { advance } = fakeFrames();
    history.replaceState(null, '', '/room/?room-test');
    const { enter, exit, status } = addWalkControls();
    const nav = addRoomChips();
    const rig = vi.spyOn(roomCamera, 'createCameraRig');
    const createWalk = vi.fn(() => { throw new Error('Walk constructor failed'); });
    cleanups.push((await mountRoom(root, {}, undefined, true, async () => ({ ...walkModule, createWalk }))).dispose);
    nav.querySelector<HTMLButtonElement>('[data-room="experience"]')!.click();
    enter.click();
    await vi.waitFor(() => expect(status.textContent).toBe('Walk mode could not load.'));
    expect(createWalk).toHaveBeenCalledOnce();
    expect(rig.mock.results[0].value!.controls.enabled).toBe(true);
    expect(exit.hidden).toBe(true);
    expect(enter.hidden || enter.disabled).toBe(false);
    expect(root.classList.contains('room--walk')).toBe(false);
    expect(document.body.classList.contains('room-walk-open')).toBe(false);
    expectPose(window.__room!.cameraPose(), roomCamera.overviewPose('experience'));
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    enter.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    advance(620);
    expectPose(window.__room!.cameraPose(), roomCamera.overviewPose(null));
  });

  it('restores scene, picking, listeners, focus and scroll after repeated Walk visits with the panel open', async () => {
    const { advance } = fakeFrames();
    document.documentElement.dataset.motionPreference = 'paused';
    const { enter, exit } = addWalkControls();
    const { panel, button } = addIntroPickerUi();
    const hits = vi.spyOn(roomPicking, 'createRoomHitTest');
    const createWalk = vi.fn(walkModule.createWalk);
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const scrollY = vi.spyOn(window, 'scrollY', 'get');
    const add = vi.spyOn(EventTarget.prototype, 'addEventListener');
    const remove = vi.spyOn(EventTarget.prototype, 'removeEventListener');
    const targets = new Set<EventTarget>([window, document, document.body, root, ...root.querySelectorAll('*')]);
    const snapshotListeners = () => {
      const calls = [add, remove].flatMap((spy) => spy.mock.calls.map(([type, handler, options], index) => ({
        type, handler, capture: typeof options === 'boolean' ? options : Boolean(options?.capture),
        target: spy.mock.contexts[index]!, order: spy.mock.invocationCallOrder[index], add: spy === add,
      }))).filter(({ target }) => targets.has(target)).sort((a, b) => a.order - b.order);
      const live: typeof calls = [];
      for (const call of calls) {
        const index = live.findIndex(({ target, type, handler, capture }) =>
          target === call.target && type === call.type && handler === call.handler && capture === call.capture);
        if (call.add && index === -1) live.push(call);
        if (!call.add && index !== -1) live.splice(index, 1);
      }
      return live.map(({ order }) => order);
    };

    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true, async () => ({ ...walkModule, createWalk }))).dispose);
    advance(20);
    const [scene] = renderer.render.mock.lastCall!;
    const roots = hits.mock.calls[0][1];
    const originalRoots = roots.slice();
    const originalChildren = scene.children.length;
    const originalListeners = snapshotListeners();
    for (const y of [60, 120, 400]) {
      scrollY.mockReturnValue(y);
      enter.click();
      await vi.waitFor(() => expect(root.classList.contains('room--walk')).toBe(true));
      const doors = createWalk.mock.lastCall![1]!.doors!;
      expect(createWalk.mock.lastCall![0].reach).toBe(3.5);
      expect(scene.children).toContain(doors);
      expect(roots).toContain(doors);
      expect(doors.children).toHaveLength(HOUSE.doors.length);
      expect(canvas.style.touchAction).toBe('none');
      expect(document.body.classList.contains('room-walk-open')).toBe(true);
      expect(document.activeElement).toBe(root.querySelector('#room-stage'));
      button.click();
      expect(panel.hidden).toBe(false);
      exit.click();
      expect(panel.hidden).toBe(true);
      expect(doors.children).toHaveLength(0);
      expect(scene.children).not.toContain(doors);
      expect(scene.children).toHaveLength(originalChildren);
      expect(roots).toEqual(originalRoots);
      expect(snapshotListeners()).toEqual(originalListeners);
      expect(canvas.style.touchAction).toBe('pan-y');
      expect(root.classList.contains('room--walk')).toBe(false);
      expect(document.body.classList.contains('room-walk-open')).toBe(false);
      expect(exit.hidden).toBe(true);
      expect(document.activeElement).toBe(enter);
      expect(scroll).toHaveBeenLastCalledWith({ left: 0, top: y, behavior: 'instant' });
    }
    expect(scroll).toHaveBeenCalledTimes(3);
  });

  it('Esc closes the panel before leaving Walk, after giving the game priority', async () => {
    fakeFrames();
    history.replaceState(null, '', '/room/?room-test');
    document.documentElement.dataset.motionPreference = 'paused';
    const nav = addRoomChips();
    const { enter } = addWalkControls();
    const { panel, button } = addIntroPickerUi();
    const load = vi.fn(async () => walkModule);
    const mounted = await mountRoom(root, buildRoomContent(), undefined, true, load);
    cleanups.push(mounted.dispose);
    enter.click();
    await vi.waitFor(() => expect(root.classList.contains('room--walk')).toBe(true));
    nav.querySelector<HTMLButtonElement>('[data-room="projects"]')!.click();
    const hook = window.__room!;
    const projects = doorPoint('projects');
    expect(hook.cameraPose().position).toEqual([projects.x, 1.55, projects.z]);
    expect(nav.querySelector('[aria-current="true"]')?.textContent).toBe('Projects');
    button.click();
    expect(panel.hidden).toBe(false);
    const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    document.body.classList.add('cr-game-open');
    const overlay = document.createElement('div');
    document.body.append(overlay);
    overlay.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        document.body.classList.remove('cr-game-open');
        overlay.remove();
      }
    });
    const gameEscape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    overlay.dispatchEvent(gameEscape);
    expect(document.body.classList.contains('cr-game-open')).toBe(false);
    expect(root.classList.contains('room--walk')).toBe(true);
    expect(panel.hidden).toBe(false);
    escape();
    expect(panel.hidden).toBe(true);
    expect(root.classList.contains('room--walk')).toBe(true);
    escape();
    expect(root.classList.contains('room--walk')).toBe(false);
    expectPose(hook.cameraPose(), roomCamera.overviewPose('duckcy'));

    enter.click();
    await vi.waitFor(() => expect(root.classList.contains('room--walk')).toBe(true));
    mounted.dispose();
    expect(document.body.classList.contains('room-walk-open')).toBe(false);
    expect(root.classList.contains('room--walk')).toBe(false);
    expect(window).not.toHaveProperty('__room');
    expect(load).toHaveBeenCalledOnce();
  });

  it('keeps Overview interactive if the lazy Walk chunk fails', async () => {
    history.replaceState(null, '', '/room/?room-test');
    document.documentElement.dataset.motionPreference = 'paused';
    const nav = addRoomChips();
    const { enter, status } = addWalkControls();
    const hint = root.querySelector<HTMLElement>('#room-walk-hint')!;
    const { button, panel } = addIntroPickerUi();
    const load = vi.fn(async () => { throw new Error('blocked chunk'); });
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true, load)).dispose);
    expect(status.getAttribute('role')).toBe('status');
    expect(status.hidden).toBe(false);
    expect(status.textContent).toBe('');
    expect(hint.getAttribute('role')).toBe('status');
    expect(hint.hidden).toBe(false);
    enter.click();
    await vi.waitFor(() => expect(status.textContent).toBe('Walk mode could not load.'));
    expect(status.hidden).toBe(false);
    expect(enter.disabled).toBe(false);
    expect(root.classList.contains('room--walk')).toBe(false);
    nav.querySelector<HTMLButtonElement>('[data-room="experience"]')!.click();
    expectPose(window.__room!.cameraPose(), roomCamera.overviewPose('experience'));
    button.click();
    expect(panel.hidden).toBe(false);
  });

  it('ignores a Walk import that finishes after the room is disposed', async () => {
    fakeFrames();
    const { enter } = addWalkControls();
    const next = Promise.withResolvers<typeof walkModule>();
    const load = vi.fn(() => next.promise);
    const mounted = await mountRoom(root, {}, undefined, true, load);
    cleanups.push(mounted.dispose);
    enter.click();
    expect(load).toHaveBeenCalledOnce();
    mounted.dispose();
    next.resolve(walkModule);
    await next.promise;
    expect(enter.disabled).toBe(false);
    expect(root.classList.contains('room--walk')).toBe(false);
    expect(document.body.classList.contains('room-walk-open')).toBe(false);
    expect(localStorage.getItem('room-mode')).toBeNull();
  });

  it.each([null, '(pointer: coarse)', '(max-width: 720px)'])('restores a saved Walk preference unless %s matches', async (mobileQuery) => {
    fakeFrames();
    document.documentElement.dataset.motionPreference = 'paused';
    localStorage.setItem('room-mode', 'walk');
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query === mobileQuery, media: query,
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
    } as unknown as MediaQueryList));
    addWalkControls();
    const load = vi.fn(async () => walkModule);
    cleanups.push((await mountRoom(root, {}, undefined, true, load)).dispose);
    if (mobileQuery) {
      expect(load).not.toHaveBeenCalled();
      expect(root.classList.contains('room--walk')).toBe(false);
    } else {
      await vi.waitFor(() => expect(root.classList.contains('room--walk')).toBe(true));
      expect(load).toHaveBeenCalledOnce();
    }
  });

  it('keeps Overview usable when storage rejects the saved mode read', async () => {
    const { enter } = addWalkControls();
    const load = vi.fn(async () => walkModule);
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    } as unknown as MediaQueryList);
    const get = Storage.prototype.getItem;
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key) {
      if (key === 'room-mode') throw new Error('blocked read');
      return get.call(this, key);
    });
    cleanups.push((await mountRoom(root, {}, undefined, true, load)).dispose);
    expect(read).toHaveBeenCalledWith('room-mode');
    expect(load).not.toHaveBeenCalled();
    expect(enter.hidden || enter.disabled).toBe(false);
  });

  it('switches in both directions when storage rejects saving the mode', async () => {
    document.documentElement.dataset.motionPreference = 'paused';
    const { enter, exit } = addWalkControls();
    const set = Storage.prototype.setItem;
    const save = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key === 'room-mode') throw new Error('blocked write');
      set.call(this, key, value);
    });
    cleanups.push((await mountRoom(root, {}, undefined, true, async () => walkModule)).dispose);
    enter.click();
    await vi.waitFor(() => expect(root.classList.contains('room--walk')).toBe(true));
    exit.click();
    expect(root.classList.contains('room--walk')).toBe(false);
    expect(save).toHaveBeenCalledWith('room-mode', 'walk');
    expect(save).toHaveBeenCalledWith('room-mode', 'overview');
  });

  it('flies to a room from the real chip markup, tracks aria-current and resets on Escape', async () => {
    const { advance } = fakeFrames();
    history.replaceState(null, '', '/room/?room-test');
    const nav = addRoomChips();
    const page = readFileSync('src/pages/room.astro', 'utf8');
    expect(page).toMatch(/id="room-stage"[^>]*>\s*<canvas[\s\S]*?<\/div>\s*<\/div>\s*<nav id="room-chips"/);
    const buttons = [...nav.querySelectorAll<HTMLButtonElement>('button')];
    expect(nav.getAttribute('aria-label')).toBe('Rooms');
    expect(buttons.map((button) => [button.dataset.room, button.textContent, button.type, button.tabIndex])).toEqual(
      HOUSE.rooms.map(({ id, label }) => [id, label, 'button', 0]),
    );
    cleanups.push((await mountRoom(root, {}, undefined, true)).dispose);
    const hook = window.__room!;
    const from = hook.cameraPose();
    expect(buttons.every((button) => !button.hasAttribute('aria-current'))).toBe(true);
    buttons[2].click();
    expect(nav.querySelector('button[aria-current="true"]')).toBe(buttons[2]);
    expectPose(hook.cameraPose(), from);
    advance(300);
    const destination = roomCamera.overviewPose('skills');
    expect(hook.cameraPose().position[1]).toBeCloseTo((from.position[1] + destination.position[1]) / 2);
    expect(hook.cameraPose().position[1]).toBeGreaterThan(HOUSE.height + 0.6);
    advance(300);
    expectPose(hook.cameraPose(), destination);

    buttons[0].click();
    advance(600);
    expect(nav.querySelector('button[aria-current="true"]')).toBe(buttons[0]);
    expect(nav.querySelectorAll('button[aria-current="true"]')).toHaveLength(1);
    expectPose(hook.cameraPose(), roomCamera.overviewPose('hall'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    advance(600);
    expect(nav.querySelector('button[aria-current="true"]')).toBeNull();
    expectPose(hook.cameraPose(), from);
  });

  it.each(['mouse', 'touch'])('routes a %s floor pick to room focus and keeps hover off the object label', async (pointerType) => {
    history.replaceState(null, '', '/room/?room-test');
    document.documentElement.dataset.motionPreference = 'paused';
    const rect = sizeCanvas(1200, 720);
    const nav = addRoomChips();
    const { panel } = addIntroPickerUi();
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    cleanups.push((await mountRoom(root, buildRoomContent())).dispose);
    const hook = window.__room!;
    const [scene, camera] = renderer.render.mock.lastCall!;
    scene.updateMatrixWorld(true);
    const floor = new Vector3(4.5, 0, -1.1).project(camera);
    const point = { x: (floor.x + 1) * rect.width / 2, y: (1 - floor.y) * rect.height / 2 };
    expect(hook.firstHitAt(point.x, point.y)).toBe('skills');
    const label = root.querySelector<HTMLElement>('#room-hover-label')!;
    const duck = hook.screenPoint('duck');
    expect(duck).not.toBeNull();
    sendPointer('pointermove', duck!);
    expect(label.hidden).toBe(false);
    sendPointer('pointermove', point);
    expect(label.hidden).toBe(true);
    sendPointer('pointerdown', point, pointerType);
    sendPointer('pointerup', point, pointerType);
    expect(panel.hidden).toBe(true);
    expect(nav.querySelector('[aria-current="true"]')?.textContent).toBe('Skills');
    expectPose(hook.cameraPose(), roomCamera.overviewPose('skills'));

    const empty = [{ x: 1, y: 1 }, { x: 1, y: rect.height - 1 }, { x: rect.width - 1, y: 1 }]
      .find(({ x, y }) => hook.firstHitAt(x, y) === null);
    expect(empty).toBeDefined();
    sendPointer('pointerdown', empty!, pointerType);
    sendPointer('pointerup', empty!, pointerType);
    expect(nav.querySelector('[aria-current="true"]')).toBeNull();
    expectPose(hook.cameraPose(), roomCamera.overviewPose(null));
  });

  it('flies to an object from the 17-button list with the real camera rig', async () => {
    const { advance } = fakeFrames();
    history.replaceState(null, '', '/room/?room-test');
    const { panel, button } = addIntroPickerUi();
    const nav = addRoomChips();
    const createEffects = vi.spyOn(roomEffects, 'createEffects');
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, false, undefined, async () => roomEffects)).dispose);
    const hook = window.__room!;
    const from = hook.cameraPose();
    const duck = getObject('duck')!;
    const destination = roomCamera.flightTarget(duck, Math.atan2(from.position[0] - duck.position[0], from.position[2] - duck.position[2]));
    button.click();
    expect(panel.hidden).toBe(true);
    expect(nav.querySelector('[aria-current="true"]')?.textContent).toBe("Duckcy's room");
    expectPose(hook.cameraPose(), from);
    await vi.waitFor(() => expect(createEffects.mock.results[0]?.value?.active()).toBe('duck'));
    advance(150);
    expect(hook.cameraPose().position[1]).toBeCloseTo(from.position[1] + (destination.position[1] - from.position[1]) * 0.15625);
    advance(450);
    expectPose(hook.cameraPose(), destination);
    expect(panel.hidden).toBe(true);
    advance(220);
    await vi.waitFor(() => expect(panel.hidden).toBe(false));
  });

  it('closing the panel returns the object to rest and refocuses the opener', async () => {
    const { advance } = fakeFrames();
    const cupId = 'project-sblt-cup';
    const { panel, button, close } = addSelectionUi(cupId);
    const nav = addRoomChips();
    const createEffects = vi.spyOn(roomEffects, 'createEffects');
    const load = vi.fn(async () => roomEffects);
    history.replaceState(null, '', '/room/?room-test');
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true, undefined, load)).dispose);
    const scene = renderer.render.mock.lastCall![0];
    const cup = scene.getObjectByName(cupId)!;
    const rest = cup.position.clone();
    const orientation = cup.quaternion.clone();
    const start = window.__room!.cameraPose();
    expect(load).not.toHaveBeenCalled();

    button(cupId).focus();
    button(cupId).click();
    expect(button(cupId).getAttribute('aria-expanded')).toBe('true');
    expect(panel.hidden).toBe(true);
    await vi.waitFor(() => expect(createEffects.mock.results[0]?.value?.active()).toBe(cupId));
    expect(load).toHaveBeenCalledOnce();
    advance(400);
    expect(cup.position.y).toBeGreaterThan(rest.y);
    expect(window.__room!.cameraPose()).not.toEqual(start);
    expect(panel.hidden).toBe(true);
    advance(400);
    await vi.waitFor(() => expect(panel.hidden).toBe(false));
    // Focus bảng đánh thức một khung để cập nhật highlight của danh sách.
    advance(20);
    const frames = window.__room!.frames();
    advance(400);
    expect(window.__room!.frames()).toBe(frames);
    const presentedY = cup.position.y;
    close.click();
    expect(document.activeElement).toBe(button(cupId));
    advance(200);
    expect(cup.position.y).toBeGreaterThan(rest.y);
    expect(cup.position.y).toBeLessThan(presentedY);
    advance(440);
    expect(cup.position.toArray()).toEqual(rest.toArray());
    expect(cup.quaternion.toArray()).toEqual(orientation.toArray());
    expectPose(window.__room!.cameraPose(), roomCamera.overviewPose('projects'));
    expect(nav.querySelector('[aria-current="true"]')?.textContent).toBe('Projects');
  });

  it('choosing another object while one is presented finishes the first, then plays the second', async () => {
    const { advance } = fakeFrames();
    const cupId = 'project-sblt-cup';
    const lampId = 'theme-lamp';
    const { panel, button } = addSelectionUi(cupId, lampId, 'bookshelf');
    const content = buildRoomContent();
    const createEffects = vi.fn(roomEffects.createEffects);
    const load = vi.fn(async () => ({ ...roomEffects, createEffects }));
    cleanups.push((await mountRoom(root, content, undefined, true, undefined, load)).dispose);
    const scene = renderer.render.mock.lastCall![0];
    const cup = scene.getObjectByName(cupId)!;
    const base = cup.position.clone();
    button(cupId).click();
    await vi.waitFor(() => expect(createEffects.mock.results[0].value?.active()).toBe(cupId));
    advance(820);
    await vi.waitFor(() => expect(panel.hidden).toBe(false));
    const controller = createEffects.mock.results[0].value!;

    button('bookshelf').click();
    button(lampId).click();
    expect(cup.position.toArray()).toEqual(base.toArray());
    expect(panel.hidden).toBe(true);
    await vi.waitFor(() => expect(controller.active()).toBe(lampId));
    expect(scene.getObjectByName('room-effect-bookshelf')).toBeUndefined();
    advance(820);
    await vi.waitFor(() => expect(panel.hidden).toBe(false));
    expect(panel.querySelector('h2')?.textContent).toBe(content[lampId].title);
    expect(button(cupId).getAttribute('aria-expanded')).toBe('false');
    expect(load).toHaveBeenCalledOnce();
  });

  it.each(['Escape', 'leaving Walk'] as const)('ignores the suspended effects import after %s', async (cancel) => {
    const { advance } = fakeFrames();
    const { enter, exit } = addWalkControls();
    const id = 'project-sblt-cup';
    const { panel, button } = addSelectionUi(id);
    const module = Promise.withResolvers<typeof roomEffects>();
    const load = vi.fn(() => module.promise);
    const createEffects = vi.spyOn(roomEffects, 'createEffects');
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true, async () => walkModule, load)).dispose);
    const cup = renderer.render.mock.lastCall![0].getObjectByName(id)!;
    cup.updateMatrix();
    const rest = cup.matrix.clone();
    if (cancel === 'leaving Walk') {
      enter.click();
      await vi.waitFor(() => expect(exit.hidden).toBe(false));
      advance(960);
    }
    button(id).click();
    expect(load).toHaveBeenCalledOnce();
    expect(button(id).getAttribute('aria-expanded')).toBe('true');
    if (cancel === 'Escape') expect(pressKey('Escape')).toBe(true);
    else exit.click();
    expect(button(id).getAttribute('aria-expanded')).toBe('false');
    module.resolve(roomEffects);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    advance(1_200);
    expect(createEffects).not.toHaveBeenCalled();
    cup.updateMatrix();
    expect(cup.matrix.elements).toEqual(rest.elements);
    expect(panel.hidden).toBe(true);
  });

  it('does not let a cancelled A present the new A after synchronous A → B → A selection', async () => {
    const { advance } = fakeFrames();
    const first = 'project-sblt-cup';
    const other = 'theme-lamp';
    const { panel, button } = addSelectionUi(first, other);
    const createEffects = vi.spyOn(roomEffects, 'createEffects');
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true, undefined, async () => roomEffects)).dispose);
    const cup = renderer.render.mock.lastCall![0].getObjectByName(first)!;
    const restY = cup.position.y;
    button(first).click();
    await vi.waitFor(() => expect(createEffects.mock.results[0]?.value?.active()).toBe(first));
    advance(240);
    expect(cup.position.y).toBeGreaterThan(restY);
    button(other).click();
    button(first).click();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(panel.hidden).toBe(true);
    expect(button(first).getAttribute('aria-expanded')).toBe('true');
    expect(button(other).getAttribute('aria-expanded')).toBe('false');
    advance(600);
    expect(panel.hidden).toBe(true);
    advance(200);
    await vi.waitFor(() => expect(panel.hidden).toBe(false));
  });

  it('a blocked effects chunk still opens the panel without an effect', async () => {
    const { panel, button } = addSelectionUi('arcade');
    const play = vi.fn();
    panel.querySelector('#room-game-slot')!.innerHTML = '<button type="button">Play Game</button>';
    panel.querySelector('#room-game-slot button')!.addEventListener('click', play);
    const { status } = addWalkControls();
    const load = vi.fn(blockedEffects);
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true, undefined, load)).dispose);
    expect(load).not.toHaveBeenCalled();
    button('arcade').click();
    await vi.waitFor(() => expect(panel.hidden).toBe(false));
    expect(load).toHaveBeenCalledOnce();
    expect(status.textContent).toBe('Object effect could not load.');
    expect(play).not.toHaveBeenCalled();
    panel.querySelector<HTMLButtonElement>('#room-game-slot button')!.click();
    expect(play).toHaveBeenCalledOnce();
  });

  it('exposes mode, player, teleport, effect state and hidden wall IDs only through the room hook', async () => {
    fakeFrames();
    history.replaceState(null, '', '/room/?room-test');
    const { enter, exit } = addWalkControls();
    const { button, panel } = addSelectionUi('project-sblt-cup');
    const createEffects = vi.spyOn(roomEffects, 'createEffects');
    const createScene = vi.spyOn(roomScene, 'createScene');
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true,
      async () => walkModule, async () => roomEffects)).dispose);
    const hook = window.__room!;
    const parts = createScene.mock.results[0].value!;
    expect(hook.mode()).toBe('overview');
    expect(hook.player()).toBeNull();
    expect(hook.effectState()).toEqual({ active: null, presented: false });
    expect(hook.wallsHidden()).toEqual(parts.walls.filter(({ mesh }) => !mesh.visible).map(({ id }) => id));

    await hook.setMode('walk');
    expect(hook.mode()).toBe('walk');
    expect(hook.player()).toEqual(HOUSE.spawn);
    expect(exit.hidden).toBe(false);
    expect(hook.wallsHidden()).toEqual([]);
    await hook.teleport('skills');
    expect(hook.player()).toEqual(doorPoint('skills'));
    await hook.teleport('project-sblt-cup');
    expect(hook.player()).toEqual(viewPoint('project-sblt-cup'));
    await hook.teleport('unknown-room');
    expect(hook.player()).toEqual(viewPoint('project-sblt-cup'));
    expect(panel.hidden).toBe(true);

    button('project-sblt-cup').click();
    await vi.waitFor(() => expect(createEffects).toHaveBeenCalledOnce());
    expect(hook.effectState()).toEqual({ active: 'project-sblt-cup', presented: false });
    await hook.setMode('overview');
    expect(hook.mode()).toBe('overview');
    expect(hook.player()).toBeNull();
    expect(enter.hidden).toBe(false);
    expect(hook.effectState()).toEqual({ active: null, presented: false });
  });

  it('presents after two seconds without frames, restores the effect pose and ignores its stale completion', async () => {
    const { advance } = fakeFrames();
    history.replaceState(null, '', '/room/?room-test');
    const id = 'project-sblt-cup';
    const { panel, button, close } = addSelectionUi(id);
    const createEffects = vi.spyOn(roomEffects, 'createEffects');
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true, undefined, async () => roomEffects)).dispose);
    const cup = renderer.render.mock.lastCall![0].getObjectByName(id)!;
    const rest = cup.position.clone();
    const rotation = cup.quaternion.clone();
    const realSetTimeout = window.setTimeout;
    const realClearTimeout = window.clearTimeout;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const schedule = vi.spyOn(window, 'setTimeout');
    const cancel = vi.spyOn(window, 'clearTimeout');
    try {
      button(id).click();
      const watchdog = schedule.mock.results[schedule.mock.calls.findIndex(([, delay]) => delay === 2_000)]?.value;
      expect(watchdog).toBeDefined();
      await vi.advanceTimersByTimeAsync(0);
      expect(createEffects).toHaveBeenCalledOnce();
      advance(240);
      expect(cup.position.y).toBeGreaterThan(rest.y);
      expect(panel.hidden).toBe(true);
      const frames = window.__room!.frames();
      await vi.advanceTimersByTimeAsync(1_999);
      expect(panel.hidden).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(window.__room!.frames()).toBe(frames);
      expect(panel.hidden).toBe(false);
      expect(document.activeElement).toBe(panel.querySelector('h2'));
      expect(cup.position.toArray()).toEqual(rest.toArray());
      expect(cup.quaternion.toArray()).toEqual(rotation.toArray());
      expect(window.__room!.effectState()).toEqual({ active: null, presented: true });
      close.click();
      advance(1_000);
      expect(panel.hidden).toBe(true);
      expect(cancel).toHaveBeenCalledWith(watchdog);
    } finally {
      schedule.mockRestore();
      cancel.mockRestore();
      vi.useRealTimers();
      window.setTimeout = realSetTimeout;
      window.clearTimeout = realClearTimeout;
    }
  });

  it('replaces the watchdog on a new selection and clears it on presentation, dismissal and disposal', async () => {
    const { advance } = fakeFrames();
    const { panel, button, close } = addSelectionUi('project-sblt-cup', 'theme-lamp');
    const content = buildRoomContent();
    const mounted = await mountRoom(root, content, undefined, true, undefined, async () => roomEffects);
    cleanups.push(mounted.dispose);
    const realSetTimeout = window.setTimeout;
    const realClearTimeout = window.clearTimeout;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const schedule = vi.spyOn(window, 'setTimeout');
    const cancel = vi.spyOn(window, 'clearTimeout');
    const lastWatchdog = () => schedule.mock.results[schedule.mock.calls.findLastIndex(([, delay]) => delay === 2_000)]?.value;
    try {
      button('project-sblt-cup').click();
      const first = lastWatchdog();
      expect(first).toBeDefined();
      await vi.advanceTimersByTimeAsync(1_500);
      button('theme-lamp').click();
      const second = lastWatchdog();
      expect(second).toBeDefined();
      expect(second).not.toBe(first);
      expect(cancel).toHaveBeenCalledWith(first);
      await vi.advanceTimersByTimeAsync(500);
      expect(panel.hidden).toBe(true);
      advance(820);
      await vi.advanceTimersByTimeAsync(0);
      expect(panel.querySelector('h2')?.textContent).toBe(content['theme-lamp'].title);
      expect(panel.hidden).toBe(false);
      expect(cancel).toHaveBeenCalledWith(second);
      close.click();

      button('theme-lamp').click();
      const third = lastWatchdog();
      expect(third).not.toBe(second);
      expect(pressKey('Escape')).toBe(true);
      expect(cancel).toHaveBeenCalledWith(third);

      button('theme-lamp').click();
      const fourth = lastWatchdog();
      expect(fourth).not.toBe(third);
      mounted.dispose();
      expect(cancel).toHaveBeenCalledWith(fourth);
      await vi.advanceTimersByTimeAsync(2_500);
      expect(panel.hidden).toBe(true);
    } finally {
      schedule.mockRestore();
      cancel.mockRestore();
      vi.useRealTimers();
      window.setTimeout = realSetTimeout;
      window.clearTimeout = realClearTimeout;
    }
  });

  it('opens a pending selection in the shared list when WebGL is lost', async () => {
    const id = 'project-sblt-cup';
    const { panel, button } = addSelectionUi(id);
    const content = buildRoomContent();
    const ui = bindRoomUi(root, content);
    cleanups.push(ui.dispose);
    const pending = Promise.withResolvers<typeof roomEffects>();
    const createEffects = vi.spyOn(roomEffects, 'createEffects');
    const mounted = await mountRoom(root, content, ui, true, undefined, () => pending.promise);
    cleanups.push(mounted.dispose);
    button(id).click();
    expect(panel.hidden).toBe(true);
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    expect(root.classList.contains('room--3d')).toBe(false);
    expect(panel.hidden).toBe(false);
    expect(panel.querySelector('h2')?.textContent).toBe(content[id].title);
    pending.resolve(roomEffects);
    await pending.promise;
    await Promise.resolve();
    await Promise.resolve();
    expect(createEffects).not.toHaveBeenCalled();
  });

  it('keeps a presented selection and its focus in the shared list after context loss', async () => {
    document.documentElement.dataset.motionPreference = 'paused';
    history.replaceState(null, '', '/room/?room-test');
    const id = 'bookshelf';
    const { panel, button, close } = addSelectionUi(id);
    const content = buildRoomContent();
    const ui = bindRoomUi(root, content);
    cleanups.push(ui.dispose);
    const mounted = await mountRoom(root, content, ui, true, async () => walkModule, blockedEffects);
    cleanups.push(mounted.dispose);
    await window.__room!.setMode('walk');
    ui.open(id);
    expect(panel.hidden).toBe(false);
    const title = panel.querySelector('h2');
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    expect(root.classList.contains('room--walk')).toBe(false);
    expect(panel.hidden).toBe(false);
    expect(title?.textContent).toBe(content[id].title);
    expect(document.activeElement).toBe(title);
    expect(button(id).getAttribute('aria-expanded')).toBe('true');
    close.click();
    expect(document.activeElement).toBe(button(id));
  });

  it('warms the effects import on focus only after readiness and reuses it to play the effect', async () => {
    hidden = true;
    document.documentElement.dataset.motionPreference = 'paused';
    const id = 'bookshelf';
    const { button } = addSelectionUi(id);
    const pending = Promise.withResolvers<typeof roomEffects>();
    const load = vi.fn(() => pending.promise);
    const createEffects = vi.spyOn(roomEffects, 'createEffects');
    const { advance } = fakeFrames();
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true, undefined, load)).dispose);
    button(id).focus();
    expect(root.dataset.roomReady).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    advance(20);
    expect(root.dataset.roomReady).toBe('true');
    expect(load).not.toHaveBeenCalled();
    button(id).blur();
    button(id).focus();
    expect(load).toHaveBeenCalledOnce();
    expect(createEffects).not.toHaveBeenCalled();
    button(id).click();
    pending.resolve(roomEffects);
    await vi.waitFor(() => expect(createEffects.mock.results[0]?.value?.active()).toBe(id));
    expect(load).toHaveBeenCalledOnce();
  });

  it('retries an effects import that failed once and plays the next selection', async () => {
    const { advance } = fakeFrames();
    const id = 'project-sblt-cup';
    const { panel, button, close } = addSelectionUi('arcade', id);
    const { status } = addWalkControls();
    const load = vi.fn(async () => roomEffects).mockRejectedValueOnce(new Error('transient import failure'));
    const createEffects = vi.spyOn(roomEffects, 'createEffects');
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true, undefined, load)).dispose);
    button('arcade').click();
    await vi.waitFor(() => expect(panel.hidden).toBe(false));
    expect(status.textContent).toBe('Object effect could not load.');
    close.click();
    const cup = renderer.render.mock.lastCall![0].getObjectByName(id)!;
    const restY = cup.position.y;
    button(id).click();
    expect(load).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(createEffects.mock.results[0]?.value?.active()).toBe(id));
    advance(400);
    expect(cup.position.y).toBeGreaterThan(restY);
    expect(panel.hidden).toBe(true);
    advance(420);
    await vi.waitFor(() => expect(panel.hidden).toBe(false));
    expect(status.textContent).toBe('');
  });

  it('in Walk a list activation teleports to viewPoint(id) which is outside obstacleRects()', async () => {
    document.documentElement.dataset.motionPreference = 'paused';
    history.replaceState(null, '', '/room/?room-test');
    const { enter, exit } = addWalkControls();
    const id = 'bookshelf';
    const { panel, button, close } = addSelectionUi(id);
    const createEffects = vi.spyOn(roomEffects, 'createEffects');
    const load = vi.fn(async () => roomEffects);
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true, async () => walkModule, load)).dispose);
    enter.click();
    await vi.waitFor(() => expect(exit.hidden).toBe(false));
    button(id).click();
    expect(panel.hidden).toBe(false);
    const { x, z } = viewPoint(id);
    const obstacles = obstacleRects();
    const points = [
      ...ROOM_OBJECTS.map(({ id }) => [id, viewPoint(id)] as const),
      ...HOUSE.rooms.map(({ id }) => [id, doorPoint(id)] as const),
    ];
    for (const [id, point] of points) {
      for (const { minX, maxX, minZ, maxZ } of obstacles) {
        const dx = Math.max(minX - point.x, point.x - maxX, 0);
        const dz = Math.max(minZ - point.z, point.z - maxZ, 0);
        expect(Math.hypot(dx, dz), id).toBeGreaterThanOrEqual(0.3 - 1e-9);
      }
    }
    const hook = window.__room!;
    expect(hook.cameraPose().position).toEqual([x, 1.55, z]);
    expect(load).toHaveBeenCalledOnce();
    expect(createEffects).not.toHaveBeenCalled();
    expect(renderer.render.mock.lastCall![0].getObjectByName('room-effect-bookshelf')).toBeUndefined();
    expect(document.activeElement).toBe(panel.querySelector('h2'));
    expect(exit.hidden).toBe(false);
    expect(close.closest('#room-panel')).toBe(panel);
    expect(exit.closest('#room-panel')).toBeNull();
    close.click();
    expect(hook.cameraPose().position).toEqual([x, 1.55, z]);
    expect(document.activeElement).toBe(button(id));
  });

  it('animates an in-reach Walk pick before playing the effect and blocks input until close', async () => {
    const { advance } = fakeFrames();
    history.replaceState(null, '', '/room/?room-test');
    const { enter, exit } = addWalkControls();
    const id = 'theme-lamp';
    const { panel, button, close } = addSelectionUi(id);
    const pick = vi.fn(() => id);
    const createWalk: typeof walkModule.createWalk = (options, environment) => walkModule.createWalk({ ...options, pick }, environment);
    const createEffects = vi.spyOn(roomEffects, 'createEffects');
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true,
      async () => ({ ...walkModule, createWalk }), async () => roomEffects)).dispose);
    enter.click();
    await vi.waitFor(() => expect(exit.hidden).toBe(false));
    advance(960);
    const hook = window.__room!;
    const initial = hook.cameraPose().position;
    expect(pressKey('Enter')).toBe(true);
    expect(button(id).getAttribute('aria-expanded')).toBe('true');
    expect(pressKey('KeyQ')).toBe(false);
    expect(hook.cameraPose().position).toEqual(initial);
    advance(220);
    expect(hook.cameraPose().position).not.toEqual(initial);
    expect(createEffects).not.toHaveBeenCalled();
    expect(panel.hidden).toBe(true);

    advance(460);
    const { x, z } = viewPoint(id);
    const end = [x, 1.55, z];
    expect(hook.cameraPose().position).toEqual(end);
    const [scene, camera] = renderer.render.mock.lastCall!;
    const centre = new Box3().setFromObject(scene.getObjectByName(id)!).getCenter(new Vector3());
    expect(centre.project(camera).y).toBeGreaterThan(0.15);
    await vi.waitFor(() => expect(createEffects.mock.results[0]?.value?.active()).toBe(id));
    advance(820);
    await vi.waitFor(() => expect(panel.hidden).toBe(false));
    expect(pressKey('KeyQ')).toBe(false);
    close.click();
    expect(hook.cameraPose().position).toEqual(end);
    expect(pressKey('KeyQ')).toBe(true);
  });

  it.each(['button', 'Escape'] as const)('returns Walk scene focus to the stage and clears its highlight on %s', async (dismissal) => {
    const { advance } = fakeFrames();
    document.documentElement.dataset.motionPreference = 'paused';
    history.replaceState(null, '', '/room/?room-test');
    const { enter } = addWalkControls();
    const id = 'bookshelf';
    const { panel, button, close } = addSelectionUi(id);
    const createWalk: typeof walkModule.createWalk = (options, environment) =>
      walkModule.createWalk({ ...options, pick: () => id }, environment);
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true,
      async () => ({ ...walkModule, createWalk }), blockedEffects)).dispose);
    const [scene] = renderer.render.mock.lastCall!;
    const object = scene.getObjectByName(id)!;
    const mesh = object.children.find((node): node is Mesh => node instanceof Mesh)!;
    const original = mesh.material;
    enter.click();
    const stage = root.querySelector<HTMLElement>('#room-stage')!;
    await vi.waitFor(() => expect(window.__room!.player()).not.toBeNull());
    await window.__room!.teleport(id);
    advance(120);
    const label = stage.querySelector('#room-hover-label')!;
    expect(label.hasAttribute('hidden')).toBe(false);
    expect(mesh.material).not.toBe(original);
    expect(pressKey('Enter', stage)).toBe(true);
    expect(panel.hidden).toBe(false);
    expect(button(id).getAttribute('aria-expanded')).toBe('true');

    if (dismissal === 'button') close.click();
    else pressKey('Escape', panel.querySelector('h2')!);
    expect(document.activeElement).toBe(stage);
    expect(button(id).getAttribute('aria-expanded')).toBe('false');
    expect(pressKey('KeyW', stage)).toBe(true);
    advance(180);
    expect(label.hasAttribute('hidden')).toBe(true);
    expect(mesh.material).toBe(original);
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'w', code: 'KeyW' }));
    pressKey('KeyQ', stage);
    advance(120);
    expect(label.hasAttribute('hidden')).toBe(false);

    button(id).focus();
    button(id).click();
    close.click();
    expect(document.activeElement).toBe(button(id));
  });

  it('uses a themed door material during Walk and disposes it with the room', async () => {
    document.documentElement.dataset.motionPreference = 'paused';
    history.replaceState(null, '', '/room/?room-test');
    const mounted = await mountRoom(root, {}, undefined, true, async () => walkModule);
    cleanups.push(mounted.dispose);
    await window.__room!.setMode('walk');
    const [scene] = renderer.render.mock.lastCall!;
    const door = scene.getObjectByName('door-duckcy') as Mesh<BufferGeometry, MeshStandardMaterial>;
    const wall = scene.getObjectByName('hall-north') as Mesh<BufferGeometry, MeshStandardMaterial>;
    expect(door.material).not.toBe(wall.material);
    const dispose = vi.spyOn(door.material, 'dispose');
    for (const name of ['dark', 'light']) {
      document.documentElement.dataset.theme = name;
      document.dispatchEvent(new Event('portfolio:themechange'));
      expect(door.material.color.equals(new Color(themeScene(name).windowGlow))).toBe(true);
      expect(door.material.color.equals(wall.material.color)).toBe(false);
    }
    mounted.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('tracks the Walk room chip on crossing a door without rewriting it on each frame', async () => {
    const { advance } = fakeFrames();
    document.documentElement.dataset.motionPreference = 'paused';
    history.replaceState(null, '', '/room/?room-test');
    const nav = addRoomChips();
    cleanups.push((await mountRoom(root, {}, undefined, true, async () => walkModule)).dispose);
    await window.__room!.setMode('walk');
    const selected = () => nav.querySelector<HTMLElement>('[aria-current="true"]')?.dataset.room;
    expect(selected()).toBe('hall');
    const hall = nav.querySelector('[data-room="hall"]')!;
    const duckcy = nav.querySelector('[data-room="duckcy"]')!;
    const deactivateHall = vi.spyOn(hall, 'removeAttribute');
    const activateDuckcy = vi.spyOn(duckcy, 'setAttribute');
    pressKey('KeyW');
    advance(2_250);
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'w', code: 'KeyW' }));
    expect(selected()).toBe('duckcy');
    expect(deactivateHall).toHaveBeenCalledExactlyOnceWith('aria-current');
    expect(activateDuckcy).toHaveBeenCalledExactlyOnceWith('aria-current', 'true');
  });

  it.each([[1440, 1000, 930], [390, 844, 745]])(
    'keeps all Walk object centres in the upper visible half at %i×%i',
    async (width, height, chipsTop) => {
      document.documentElement.dataset.motionPreference = 'paused';
      history.replaceState(null, '', '/room/?room-test');
      sizeCanvas(width, height);
      const { button, close } = addSelectionUi(...ROOM_OBJECTS.map(({ id }) => id).filter((id) => id !== 'duck'));
      cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true, async () => walkModule, blockedEffects)).dispose);
      const hook = window.__room!;
      await hook.setMode('walk');
      const [scene, camera] = renderer.render.mock.lastCall!;
      expect(camera.fov).toBe(70);
      for (const { id } of ROOM_OBJECTS) {
        await hook.teleport(id);
        expect(hook.player(), id).toEqual(viewPoint(id));
        const centre = new Box3().setFromObject(scene.getObjectByName(id)!).getCenter(new Vector3());
        const ndc = centre.project(camera);
        const visibleY = (1 - ndc.y) * height / 2;
        expect(visibleY, id).toBeGreaterThanOrEqual(0);
        expect(visibleY, id).toBeLessThan(chipsTop / 2);
        expect(Math.abs(ndc.x), id).toBeLessThan(1);
      }
      const id = 'theme-lamp';
      button(id).click();
      close.click();
      const centre = new Box3().setFromObject(scene.getObjectByName(id)!).getCenter(new Vector3());
      expect(centre.project(camera).y).toBeGreaterThan(0.15);
      const pitch = camera.rotation.x;
      await hook.teleport('hall');
      expect(camera.rotation.x).toBe(pitch);
    },
  );

  it('reveals the Walk list for focus-visible while keeping it out of pointer hit tests', () => {
    const style = document.createElement('style');
    style.textContent = readFileSync('src/styles/room.css', 'utf8');
    document.head.append(style);
    try {
      const rules = [...style.sheet!.cssRules].filter((rule): rule is CSSStyleRule => 'selectorText' in rule);
      const overlay = rules.find(({ selectorText }) => selectorText === '.room--walk #room-list:has(:focus-visible)');
      const clipped = rules.find(({ selectorText }) => selectorText.includes('.room--walk #room-list:not(:has(:focus-visible))'));
      expect(overlay?.style.getPropertyValue('position')).toBe('fixed');
      expect(overlay?.style.getPropertyValue('pointer-events')).toBe('none');
      expect(clipped?.style.getPropertyValue('clip-path')).toBe('inset(50%)');
    } finally {
      style.remove();
    }
  });

  it('stops a Walk scene teleport on Escape after 200 ms and exits on the next Escape', async () => {
    const { advance } = fakeFrames();
    history.replaceState(null, '', '/room/?room-test');
    const { enter, exit } = addWalkControls();
    const id = 'theme-lamp';
    const { panel, button } = addSelectionUi(id);
    const createWalk: typeof walkModule.createWalk = (options, environment) =>
      walkModule.createWalk({ ...options, pick: () => id }, environment);
    const createEffects = vi.spyOn(roomEffects, 'createEffects');
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true,
      async () => ({ ...walkModule, createWalk }), async () => roomEffects)).dispose);
    enter.click();
    await vi.waitFor(() => expect(exit.hidden).toBe(false));
    advance(960);
    const hook = window.__room!;
    const start = hook.cameraPose().position;
    expect(pressKey('Enter')).toBe(true);
    advance(200);
    const atEscape = hook.cameraPose().position;
    expect(atEscape).not.toEqual(start);
    expect(pressKey('Escape')).toBe(true);
    expect(button(id).getAttribute('aria-expanded')).toBe('false');
    expect(panel.hidden).toBe(true);
    expect(exit.hidden).toBe(false);
    advance(800);
    expect(hook.cameraPose().position).toEqual(atEscape);
    expect(createEffects).not.toHaveBeenCalled();
    expect(pressKey('KeyQ')).toBe(true);
    expect(pressKey('Escape')).toBe(true);
    expect(exit.hidden).toBe(true);
    advance(960);
    expect(enter.disabled).toBe(false);
  });

  it('ignores the resolved effects import after disposal with the shared list still usable', async () => {
    const { panel, button } = addSelectionUi('theme-lamp');
    const content = buildRoomContent();
    const shared = bindRoomUi(root, content);
    cleanups.push(shared.dispose);
    const module = Promise.withResolvers<typeof roomEffects>();
    const createEffects = vi.spyOn(roomEffects, 'createEffects');
    const mounted = await mountRoom(root, content, shared, true, undefined, () => module.promise);
    const opener = button('theme-lamp');
    opener.click();
    expect(panel.hidden).toBe(true);
    mounted.dispose();
    module.resolve(roomEffects);
    await module.promise;
    await Promise.resolve();
    expect(panel.hidden).toBe(true);
    expect(opener.getAttribute('aria-expanded')).toBe('false');
    expect(createEffects).not.toHaveBeenCalled();
    opener.click();
    expect(panel.hidden).toBe(false);
  });

  it('updates Duckcy before the active effect and caps skill tags from panel content at eight', async () => {
    const { advance } = fakeFrames();
    const { button } = addSelectionUi('skill-devops');
    const content = buildRoomContent();
    const tags = Array.from({ length: 10 }, (_, i) => 'Skill ' + i);
    content['skill-devops'].tags = tags;
    const createDuck = vi.spyOn(duckAnimation, 'createDuckController');
    const createEffects = vi.spyOn(roomEffects, 'createEffects');
    cleanups.push((await mountRoom(root, content, undefined, true, undefined, async () => roomEffects)).dispose);
    const duck = createDuck.mock.results[0].value!;
    const duckUpdate = vi.spyOn(duck, 'update');
    button('duck').click();
    await vi.waitFor(() => expect(createEffects.mock.results[0]?.value?.active()).toBe('duck'));
    const controller = createEffects.mock.results[0].value!;
    const effectUpdate = vi.spyOn(controller, 'update');
    advance(20);
    expect(duckUpdate).toHaveBeenCalled();
    expect(effectUpdate).toHaveBeenCalled();
    expect(duckUpdate.mock.invocationCallOrder.at(-1)!).toBeLessThan(effectUpdate.mock.invocationCallOrder.at(-1)!);
    expect(createEffects.mock.lastCall![0].tags?.('skill-devops')).toEqual(tags.slice(0, 8));
  });

  it('adds no scene lights when presenting any room effect through the app', async () => {
    document.documentElement.dataset.motionPreference = 'paused';
    const { button, close } = addSelectionUi(...ROOM_OBJECTS.map(({ id }) => id).filter((id) => id !== 'duck'));
    const gl = canvas.getContext('webgl2');
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation((type: string) => type === 'webgl2' ? gl : null);
    const createEffects = vi.spyOn(roomEffects, 'createEffects');
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true, undefined, async () => roomEffects)).dispose);
    const [scene] = renderer.render.mock.lastCall!;
    const lights = () => {
      const ids: string[] = [];
      scene.traverse((node) => { if (node instanceof Light) ids.push(node.uuid); });
      return ids;
    };
    const original = lights();
    for (const { id } of ROOM_OBJECTS) {
      button(id).click();
      await vi.waitFor(() => expect(createEffects.mock.results[0]?.value?.active()).toBe(id));
      expect(lights(), id).toEqual(original);
      close.click();
    }
  });

  it.each(['Overview', 'Walk'] as const)('frames the object above a bottom sheet in %s and clears the picking projection on close', async (mode) => {
    document.documentElement.dataset.motionPreference = 'paused';
    history.replaceState(null, '', '/room/?room-test');
    mockSheetLayout(true);
    sizeCanvas(390, 520);
    const { enter, exit } = addWalkControls();
    const id = 'theme-lamp';
    const { panel, button, close } = addSelectionUi(id);
    const mounted = await mountRoom(root, buildRoomContent(), undefined, true, async () => walkModule, blockedEffects);
    cleanups.push(mounted.dispose);
    if (mode === 'Walk') {
      enter.click();
      await vi.waitFor(() => expect(exit.hidden).toBe(false));
    }
    const [scene, camera] = renderer.render.mock.lastCall!;
    const object = scene.getObjectByName(id)!;
    const projectedCentre = () => new Box3().setFromObject(object).getCenter(new Vector3()).project(camera).y;
    button(id).click();
    expect(panel.hidden).toBe(false);
    expect(camera.view?.enabled).toBe(true);
    expect(projectedCentre()).toBeGreaterThan(0);
    expect(projectedCentre()).toBeLessThan(1);

    close.click();
    expect(camera.view?.enabled).toBe(false);
    const hook = window.__room!;
    const pick = hook.screenPoint(id);
    expect(pick).not.toBeNull();
    expect(hook.firstHitAt(pick!.x, pick!.y)).toBe(id);

    button(id).click();
    expect(camera.view?.enabled).toBe(true);
    if (mode === 'Walk') {
      exit.click();
      expect(panel.hidden).toBe(true);
    } else {
      mounted.dispose();
    }
    expect(camera.view?.enabled).toBe(false);
  });

  it('uses no view offset for a drawer and reframes a presented object on viewport changes', async () => {
    document.documentElement.dataset.motionPreference = 'paused';
    const showSheet = mockSheetLayout(false);
    sizeCanvas(900, 520);
    const id = 'project-sblt-cup';
    const { panel, button } = addSelectionUi(id);
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true, undefined, blockedEffects)).dispose);
    const [, camera] = renderer.render.mock.lastCall!;
    button(id).click();
    expect(panel.hidden).toBe(false);
    expect(camera.view?.enabled).not.toBe(true);

    showSheet(true);
    sizeCanvas(899, 510);
    window.dispatchEvent(new Event('resize'));
    expect(camera.view).toMatchObject({ enabled: true, fullWidth: 899, fullHeight: 510 });
    sizeCanvas(320, 352);
    window.dispatchEvent(new Event('resize'));
    expect(camera.view).toMatchObject({ enabled: true, fullWidth: 320, fullHeight: 352 });
    showSheet(false);
    sizeCanvas(900, 520);
    window.dispatchEvent(new Event('resize'));
    expect(panel.hidden).toBe(false);
    expect(camera.view?.enabled).toBe(false);
  });

  it('frames the animated selection within the visible stage when the top of the canvas is scrolled away', async () => {
    const { advance } = fakeFrames();
    mockSheetLayout(true);
    sizeCanvas(390, 520);
    const rect = new DOMRect(10, -72, 390, 520);
    vi.mocked(canvas.getBoundingClientRect).mockReturnValue(rect);
    document.body.insertAdjacentHTML('afterbegin', '<header class="site-header"></header>');
    vi.spyOn(document.querySelector('.site-header')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 390, 70));
    const id = 'project-sblt-cup';
    const { panel, button } = addSelectionUi(id);
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 141, 390, 420));
    const createEffects = vi.spyOn(roomEffects, 'createEffects');
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true, undefined, async () => roomEffects)).dispose);
    const [scene, camera] = renderer.render.mock.lastCall!;
    button(id).click();
    await vi.waitFor(() => expect(createEffects.mock.results[0]?.value?.active()).toBe(id));
    advance(600);
    expect(panel.hidden).toBe(true);
    expect(camera.view?.enabled).not.toBe(true);
    advance(200);
    await vi.waitFor(() => expect(panel.hidden).toBe(false));
    const object = scene.getObjectByName(id)!;
    const ndc = new Box3().setFromObject(object).getCenter(new Vector3()).project(camera);
    const screenY = rect.top + (1 - ndc.y) * rect.height / 2;
    expect(screenY).toBeGreaterThan(70);
    expect(screenY).toBeLessThan(141);
  });

  it('returns a running effect to rest and presents when reduced motion turns on mid-selection', async () => {
    const { advance } = fakeFrames();
    const id = 'project-classes369';
    const { panel, button } = addSelectionUi(id);
    const createEffects = vi.spyOn(roomEffects, 'createEffects');
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true, undefined, async () => roomEffects)).dispose);
    const scene = renderer.render.mock.lastCall![0];
    const object = scene.getObjectByName(id)!;
    const rest = object.position.toArray();
    button(id).click();
    await vi.waitFor(() => expect(createEffects.mock.results[0]?.value?.active()).toBe(id));
    advance(240);
    expect(object.position.y).toBeGreaterThan(rest[1]);
    document.documentElement.dataset.motionPreference = 'paused';
    await vi.waitFor(() => expect(panel.hidden).toBe(false));
    expect(object.position.toArray()).toEqual(rest);
    expect(scene.getObjectByName('room-effect-' + id)).toBeUndefined();
  });

  it('reduced motion presents immediately and snaps to a static effect after the import', async () => {
    const { advance } = fakeFrames();
    document.documentElement.dataset.motionPreference = 'paused';
    mockSheetLayout(true);
    sizeCanvas(390, 520);
    const id = 'project-classes369';
    const { panel, button, close } = addSelectionUi(id);
    const module = Promise.withResolvers<typeof roomEffects>();
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true, undefined, () => module.promise)).dispose);
    const [scene, camera] = renderer.render.mock.lastCall!;
    const object = scene.getObjectByName(id)!;
    const rest = object.position.toArray();
    button(id).click();
    expect(panel.hidden).toBe(false);
    expect(camera.view?.enabled).toBe(true);
    expect(scene.getObjectByName('room-effect-' + id)).toBeUndefined();
    module.resolve(roomEffects);
    await vi.waitFor(() => expect(object.position.y).toBeGreaterThan(rest[1]));
    const ndc = new Box3().setFromObject(object).getCenter(new Vector3()).project(camera);
    expect(ndc.y).toBeGreaterThan(0);
    expect(ndc.y).toBeLessThan(1);
    const atEnd = object.position.toArray();
    advance(820);
    expect(object.position.toArray()).toEqual(atEnd);
    close.click();
    expect(object.position.toArray()).toEqual(rest);
    expect(scene.getObjectByName('room-effect-' + id)).toBeUndefined();
  });

  it.each(['close', 'Escape', 'Overview', 'dispose', 'context loss'] as const)(
    'cancels the pending Walk effect and removes its helpers on %s',
    async (action) => {
      const { advance } = fakeFrames();
      history.replaceState(null, '', '/room/?room-test');
      const { enter, exit } = addWalkControls();
      const id = 'project-classes369';
      const { panel, button, close } = addSelectionUi(id);
      const createEffects = vi.fn(roomEffects.createEffects);
      const mounted = await mountRoom(root, buildRoomContent(), undefined, true, async () => walkModule,
        async () => ({ ...roomEffects, createEffects }));
      cleanups.push(mounted.dispose);
      enter.click();
      await vi.waitFor(() => expect(exit.hidden).toBe(false));
      advance(940);
      button(id).click();
      const scene = renderer.render.mock.lastCall![0];
      const object = scene.getObjectByName(id)!;
      const rest = { position: object.position.toArray(), quaternion: object.quaternion.toArray(), scale: object.scale.toArray() };
      await vi.waitFor(() => expect(scene.getObjectByName('room-effect-' + id)).toBeDefined());
      const helper = scene.getObjectByName('room-effect-' + id)!.children.find((node) => node instanceof Mesh)! as Mesh;
      const releaseGeometry = vi.spyOn(helper.geometry, 'dispose');
      const controller = createEffects.mock.results[0].value!;
      const presentation = controller.play(id);
      advance(200);
      expect(object.position.y).toBeGreaterThan(rest.position[1]);
      expect(panel.hidden).toBe(true);
      if (action === 'close') close.click();
      else if (action === 'Escape') button(id).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      else if (action === 'Overview') exit.click();
      else if (action === 'dispose') mounted.dispose();
      else canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
      await presentation;
      advance(1_400);
      expect(scene.getObjectByName('room-effect-' + id)).toBeUndefined();
      expect(releaseGeometry).toHaveBeenCalledOnce();
      expect(object.position.toArray()).toEqual(rest.position);
      expect(object.quaternion.toArray()).toEqual(rest.quaternion);
      expect(object.scale.toArray()).toEqual(rest.scale);
      expect(controller.active()).toBeNull();
      expect(panel.hidden).toBe(true);
      expect(button(id).getAttribute('aria-expanded')).toBe('false');
      expect(root.classList.contains('room--walk')).toBe(action === 'close' || action === 'Escape');
    },
  );

  it.each(['chip', 'floor', 'Escape'])('closes the panel before the only room flight on %s', async (action) => {
    history.replaceState(null, '', '/room/?room-test');
    document.documentElement.dataset.motionPreference = 'paused';
    const rect = sizeCanvas(1200, 720);
    const nav = addRoomChips();
    const { panel, button } = addIntroPickerUi();
    const createRig = vi.spyOn(roomCamera, 'createCameraRig');
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    cleanups.push((await mountRoom(root, buildRoomContent())).dispose);
    const rig = createRig.mock.results[0].value!;
    vi.spyOn(rig, 'flyTo').mockResolvedValue();
    const fly = vi.spyOn(rig, 'flyToRoom').mockImplementation(async () => {
      expect(panel.hidden).toBe(true);
    });
    button.click();
    expect(panel.hidden).toBe(false);
    if (action === 'chip') nav.querySelector<HTMLButtonElement>('[data-room="skills"]')!.click();
    else if (action === 'floor') {
      renderer.render.mock.lastCall![0].updateMatrixWorld(true);
      const floor = new Vector3(4.5, 0, -1.1).project(rig.controls.object);
      const point = { x: (floor.x + 1) * rect.width / 2, y: (1 - floor.y) * rect.height / 2 };
      expect(window.__room!.firstHitAt(point.x, point.y)).toBe('skills');
      sendPointer('pointerdown', point);
      sendPointer('pointerup', point);
    } else panel.querySelector('h2')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(panel.hidden).toBe(true);
    expect(fly).toHaveBeenCalledExactlyOnceWith(action === 'Escape' ? 'duckcy' : 'skills');
  });

  it.each([false, true])('removes camera and chip subscriptions on disposal (shared UI=%s)', async (shared) => {
    const nav = addRoomChips();
    const chip = nav.querySelector('button')!;
    const add = vi.spyOn(nav, 'addEventListener');
    const remove = vi.spyOn(nav, 'removeEventListener');
    const ui = shared ? bindRoomUi(root, {}) : undefined;
    if (ui) cleanups.push(ui.dispose);
    const rig = vi.spyOn(roomCamera, 'createCameraRig');
    const controlsAdd = vi.spyOn(OrbitControls.prototype, 'addEventListener');
    const mounted = await mountRoom(root, {}, ui);
    cleanups.push(mounted.dispose);
    const { controls } = rig.mock.results[0].value!;
    const flyToRoom = vi.spyOn(rig.mock.results[0].value!, 'flyToRoom').mockResolvedValue();
    const changeListeners = controlsAdd.mock.calls.filter(([key]) => key === 'change').map(([, listener]) => listener);
    expect(changeListeners).toHaveLength(2);
    chip.click();
    expect(flyToRoom).toHaveBeenCalledExactlyOnceWith('hall');
    flyToRoom.mockClear();

    mounted.dispose();
    chip.click();
    expect(flyToRoom).not.toHaveBeenCalled();
    for (const listener of changeListeners) expect(controls.hasEventListener('change', listener)).toBe(false);
    const clickListener = add.mock.calls.find(([key]) => key === 'click')?.[1];
    expect(clickListener).toBeDefined();
    if (shared) {
      expect(remove).not.toHaveBeenCalledWith('click', clickListener);
      ui!.dispose();
    }
    expect(remove).toHaveBeenCalledWith('click', clickListener);
  });

  it('skips idle cutaway work and detects a moved camera on a draw without a change event', async () => {
    const rig = vi.spyOn(roomCamera, 'createCameraRig');
    const cut = vi.spyOn(roomScene, 'setWallCutaway');
    cleanups.push((await mountRoom(root, {})).dispose);
    const { controls } = rig.mock.results[0].value!;
    const frame = renderer.setAnimationLoop.mock.lastCall![0]!;
    cut.mockClear();
    frame();
    frame();
    expect(cut).not.toHaveBeenCalled();
    vi.spyOn(controls, 'update').mockReturnValue(false);
    controls.object.position.add(new Vector3(1, 0, 0));
    expect(cut).not.toHaveBeenCalled();
    frame();
    frame();
    expect(cut).toHaveBeenCalledTimes(1);
  });

  it('updates cutaway as the camera moves and restores walls when the sightline clears', async () => {
    const { advance } = fakeFrames();
    const nav = addRoomChips();
    const rig = vi.spyOn(roomCamera, 'createCameraRig');
    const scene = vi.spyOn(roomScene, 'createScene');
    cleanups.push((await mountRoom(root, {}, undefined, true)).dispose);
    const { controls } = rig.mock.results[0].value!;
    const { camera, walls } = scene.mock.results[0].value!;
    const near = walls.find(({ id }) => id === 'skills-east')!.mesh;
    const far = walls.find(({ id }) => id === 'hall-east')!.mesh;
    expect(near.visible).toBe(true);
    nav.querySelector<HTMLButtonElement>('[data-room="skills"]')!.click();
    advance(600);
    controls.target.set(5, 0.7, 0);
    camera.position.set(10, 3.4, 0);
    controls.update();
    advance(20);
    expect(near.visible).toBe(false);
    expect(far.visible).toBe(true);
    camera.position.set(5.2, 8, 0);
    controls.update();
    advance(20);
    expect(near.visible).toBe(true);
  });

  it.each([[1780, 1000], [500, 1000]])('frames the farthest corner without fog at %i × %i', async (width, height) => {
    sizeCanvas(width, height);
    cleanups.push((await mountRoom(root, {})).dispose);
    const [scene, camera] = renderer.render.mock.lastCall!;
    const fog = scene.fog as ReturnType<typeof roomScene.createScene>['fog'];
    const originalFog = roomScene.createScene({
      quality: { pixelRatioMax: 1, shadows: false }, theme: themeScene('dark'),
    });
    try {
      expect([fog.near, fog.far, camera.far]).toEqual([originalFog.fog.near, originalFog.fog.far, originalFog.camera.far]);
    } finally {
      roomScene.disposeScene(originalFog.scene);
    }
    const expectWholeHouse = () => {
      camera.updateMatrixWorld(true);
      expect(camera.position.y).toBeGreaterThan(HOUSE.height + 0.6);
      let farthest = 0;
      for (const x of [HOUSE.bounds.minX, HOUSE.bounds.maxX]) {
        for (const z of [HOUSE.bounds.minZ, HOUSE.bounds.maxZ]) {
          for (const y of [0, HOUSE.height]) {
            const corner = new Vector3(x, y, z);
            farthest = Math.max(farthest, camera.position.distanceTo(corner));
            const ndc = corner.project(camera);
            expect(Math.max(Math.abs(ndc.x), Math.abs(ndc.y), Math.abs(ndc.z))).toBeLessThan(1);
          }
        }
      }
      expect(fog.near).toBeGreaterThan(farthest);
      expect(fog.far).toBeGreaterThan(fog.near);
      expect(camera.far).toBeGreaterThanOrEqual(fog.far);
    };
    expectWholeHouse();
    sizeCanvas(height, width);
    window.dispatchEvent(new Event('resize'));
    expect(camera.aspect).toBe(height / width);
    document.documentElement.dataset.theme = 'ocean';
    document.dispatchEvent(new CustomEvent('portfolio:themechange'));
    expect(fog.color.getHexString()).toBe('020b18');
    expectWholeHouse();
  });

  it('updates DPR on resolution change without resize and removes the listener', async () => {
    const ratio = vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(1);
    const queries: EventTarget[] = [];
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
      const target = Object.assign(new EventTarget(), { matches: false, media: query }) as MediaQueryList;
      if (query.startsWith('(resolution:')) queries.push(target);
      return target;
    });
    const app = await mountRoom(root, {});
    cleanups.push(app.dispose);
    ratio.mockReturnValue(1.25);
    queries[0]?.dispatchEvent(new Event('change'));
    expect(renderer.setPixelRatio).toHaveBeenLastCalledWith(1.25);
    app.dispose();
    ratio.mockReturnValue(1.4);
    queries.at(-1)?.dispatchEvent(new Event('change'));
    expect(renderer.setPixelRatio).toHaveBeenLastCalledWith(1.25);
  });

  it('exposes indeterminate loading as busy without a numeric value', async () => {
    root.insertAdjacentHTML('afterbegin', '<div id="room-loading"><progress hidden aria-label="Loading"></progress></div>');
    const response = Promise.withResolvers<Response>();
    vi.stubGlobal('fetch', vi.fn(() => response.promise));
    history.replaceState(null, '', '/room/?room-test');
    cleanups.push((await mountRoom(root, {})).dispose);
    const pending = window.__room!.loadModels({ duck: '/duck.glb' });
    const bar = root.querySelector('progress')!;
    try {
      await vi.waitFor(() => expect(bar.getAttribute('aria-busy')).toBe('true'));
      expect(bar.hasAttribute('value')).toBe(false);
      expect(bar.hidden).toBe(false);
    } finally {
      response.resolve(new Response(null, { status: 404 }));
      await pending;
    }
    expect(bar.getAttribute('aria-busy')).toBe('false');
    expect(bar.value).toBe(1);
    expect(bar.hidden).toBe(true);
  });

  it('uses the low-end profile, renders the first frame and reads the theme from html', async () => {
    cleanups.push((await mountRoom(root, {})).dispose);
    expect(renderer.construct).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ antialias: false, canvas }));
    expect(renderer.setPixelRatio).toHaveBeenCalledWith(1.5);
    expect(renderer.shadowMap.enabled).toBe(false);
    expect(root.dataset.roomReady).toBe('true');
    expect(window).not.toHaveProperty('__room');

    const scene = renderer.render.mock.calls[0][0];
    expect((scene.background as Color).getHexString()).toBe('05070f');
    document.documentElement.dataset.theme = 'ocean';
    document.dispatchEvent(new CustomEvent('portfolio:themechange', { detail: { theme: 'sunset' } }));
    expect((scene.background as Color).getHexString()).toBe('020b18');
  });

  it('only exposes model state with room-test and records successful replacement', async () => {
    history.replaceState(null, '', '/room/?room-intro');
    const uninstrumented = await mountRoom(root, {});
    cleanups.push(uninstrumented.dispose);
    expect(window).not.toHaveProperty('__room');
    uninstrumented.dispose();

    history.replaceState(null, '', '/room/?room-test');
    const model = new Group().add(new Mesh(new BoxGeometry(), new MeshStandardMaterial()));
    parseGlb.mockImplementationOnce((_buffer, _path, onLoad) => onLoad({ scene: model, animations: [] }));
    const instrumented = await mountRoom(root, {});
    cleanups.push(instrumented.dispose);
    const hook = window.__room!;
    const placeholders = Object.fromEntries(ROOM_OBJECTS.map(({ id }) => [id, 'placeholder']));
    expect(hook.modelState()).toEqual(placeholders);
    await hook.loadModels({ duck: '/test-model.glb' });
    expect(hook.modelState()).toEqual({ ...placeholders, duck: 'glb' });
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 404 }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await hook.loadModels({ duck: '/missing-model.glb' });
    expect(hook.modelState().duck).toBe('glb');
    expect(warn).toHaveBeenCalledExactlyOnceWith('duck');
  });

  it('starts one wave per hover entry over Duckcy when motion is enabled', async () => {
    const { advance } = fakeFrames();
    history.replaceState(null, '', '/room/?room-test');
    sizeCanvas(1200, 720);
    cleanups.push((await mountRoom(root, {}, undefined, true)).dispose);
    const hook = window.__room!;
    renderer.render.mock.lastCall![0].updateMatrixWorld(true);
    const hoverDuck = () => {
      const point = hook.screenPoint('duck')!;
      expect(point).not.toBeNull();
      canvas.dispatchEvent(new MouseEvent('pointermove', { clientX: point.x, clientY: point.y }));
    };
    hoverDuck();
    expect(hook.duckStatus()?.state).toBe('wave');
    advance(1_300);
    expect(hook.duckStatus()?.state).toBe('idle');
    hoverDuck();
    expect(hook.duckStatus()?.state).toBe('idle');
    canvas.dispatchEvent(new MouseEvent('pointerleave'));
    hoverDuck();
    expect(hook.duckStatus()?.state).toBe('wave');
  });

  it('keeps the frozen duck root pose and elapsed wave across a GLB swap, then restores its base when motion returns', async () => {
    const { advance } = fakeFrames();
    history.replaceState(null, '', '/room/?room-test');
    const button = addDuckButton();
    cleanups.push((await mountRoom(root, buildRoomContent())).dispose);
    const [scene] = renderer.render.mock.lastCall!;
    const duck = scene.getObjectByName('duck')!;
    const base = duck.quaternion.toArray();
    button.click();
    advance(300);
    const frozen = duck.quaternion.toArray();
    expect(frozen).not.toEqual(base);
    document.documentElement.dataset.motionPreference = 'paused';
    await Promise.resolve();
    const model = new Group().add(new Mesh(new BoxGeometry(), new MeshStandardMaterial()));
    const clip = new AnimationClip('Wave', 4.1, [new NumberKeyframeTrack('.rotation[y]', [0, 4.1], [0, 1])]);
    parseGlb.mockImplementationOnce((_buffer, _path, onLoad) => onLoad({ scene: model, animations: [clip] }));
    const hook = window.__room!;
    expect((await hook.loadModels({ duck: '/test-wave.glb' })).loaded).toEqual(['duck']);
    advance(80);
    expect(duck.quaternion.toArray()).toEqual(frozen);
    expect(hook.duckStatus()).toMatchObject({ state: 'wave', elapsed: expect.closeTo(0.38) });
    document.documentElement.dataset.motionPreference = 'running';
    await Promise.resolve();
    advance(20);
    expect(duck.quaternion.toArray()).toEqual(base);
    expect(hook.duckStatus()).toMatchObject({ state: 'wave', clip: { name: 'Wave', time: expect.closeTo(0.4) } });
  });

  it('removes the same listeners and disconnects all room observers on disposal', async () => {
    const resizeObserver = { observe: vi.fn(), disconnect: vi.fn() };
    vi.stubGlobal('ResizeObserver', class {
      observe = resizeObserver.observe;
      disconnect = resizeObserver.disconnect;
    });
    const watch = vi.spyOn(MutationObserver.prototype, 'observe');
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
    const listeners = [window, document, canvas].map((target) => ({
      target,
      add: vi.spyOn(target, 'addEventListener'),
      remove: vi.spyOn(target, 'removeEventListener'),
    }));
    document.body.append(chatLog(false));
    fakeFrames();
    const room = await mountRoom(root, {}, undefined, true);
    cleanups.push(room.dispose);
    const subscriptions = [
      [window, 'resize'], [document, 'visibilitychange'], [document, 'portfolio:themechange'],
      [document, 'keydown'], [canvas, 'webglcontextlost'], [canvas, 'pointerdown'], [canvas, 'pointermove'],
    ] as const;
    const observers = watch.mock.contexts.slice();
    room.dispose();
    expect(resizeObserver.observe).toHaveBeenCalledExactlyOnceWith(root.querySelector('#room-stage'));
    expect(resizeObserver.disconnect).toHaveBeenCalledOnce();
    expect(observers.length).toBeGreaterThanOrEqual(4);
    for (const observer of observers) expect(disconnect.mock.contexts).toContain(observer);
    const capture = (options?: boolean | EventListenerOptions) => typeof options === 'boolean' ? options : options?.capture ?? false;
    for (const [target, type] of subscriptions) {
      const { add, remove } = listeners.find((entry) => entry.target === target)!;
      const entries = add.mock.calls.filter(([event]) => event === type);
      expect(entries.length, type).toBeGreaterThan(0);
      for (const [, listener, options] of entries) {
        expect(remove.mock.calls.some(([event, callback, removed]) =>
          event === type && callback === listener && capture(options) === capture(removed)),
        type).toBe(true);
      }
    }
  });

  it.each([false, true])('renders the first-visit box, lid, duck and camera through to overview (software=%s)', async (software) => {
    const { advance, request } = fakeFrames();
    history.replaceState(null, '', '/room/?room-test&room-intro');
    localStorage.removeItem(introKey);
    cleanups.push((await mountRoom(root, {}, undefined, software)).dispose);
    const hook = window.__room!;
    const [scene] = renderer.render.mock.lastCall!;
    const box = scene.getObjectByName('room-intro-box')!;
    const lid = box.getObjectByName('room-intro-lid')!;
    const duck = scene.getObjectByName('duck')!;
    const begin = hook.cameraPose();
    const duckPosition = getObject('duck')!.position;
    const end = roomCamera.overviewPose(null);
    expect(box.getWorldPosition(new Vector3()).toArray()).toEqual(duckPosition);
    expect(begin.target[0]).toBeCloseTo(duckPosition[0]);
    expect(begin.target[2]).toBeCloseTo(duckPosition[2]);
    const duckY = () => { duck.updateWorldMatrix(true, false); return duck.matrixWorld.elements[13]; };
    const low = duckY();
    expect(low).toBeLessThan(0);
    expect(begin.position[1]).toBeGreaterThan(end.position[1]);
    expect(localStorage.getItem(introKey)).toBe('1');
    expect(root.querySelector('button#room-intro-skip')?.textContent).toBe('Skip intro');
    await hook.loadModels({});
    advance(400);
    const earlyFrames = hook.frames();
    const earlyPose = hook.cameraPose();
    expect(lid.rotation.x).not.toBe(0);
    expect(earlyPose.position[1]).toBeLessThan(begin.position[1]);
    expect(earlyPose.position[1]).toBeGreaterThan(end.position[1]);
    advance(600);
    expect(hook.frames()).toBeGreaterThan(earlyFrames + 1);
    expect(hook.cameraPose()).not.toEqual(earlyPose);
    expect(duckY()).toBeGreaterThan(low);
    advance(1_500);
    expectPose(hook.cameraPose(), end);
    expect(scene.getObjectByName('room-intro-box')).toBeUndefined();
    expect(duck.parent).toBe(scene);
    expect(root.querySelector('#room-intro-skip')).toBeNull();
    advance(100);
    const settled = hook.frames();
    const scheduled = request.mock.calls.length;
    advance(2_000);
    if (software) {
      expect(hook.frames()).toBe(settled);
      expect(request).toHaveBeenCalledTimes(scheduled);
    } else expect(hook.frames()).toBeGreaterThan(settled + 1);
  });

  it('keeps the intro off by default in room-test and preserves the first normal visit', async () => {
    history.replaceState(null, '', '/room/?room-test');
    localStorage.removeItem(introKey);
    const tested = await mountRoom(root, {});
    cleanups.push(tested.dispose);
    expectPose(window.__room!.cameraPose(), roomCamera.overviewPose(null));
    expect(root.querySelector('#room-intro-skip')).toBeNull();
    expect(localStorage.getItem(introKey)).toBeNull();
    tested.dispose();
    history.replaceState(null, '', '/room/');
    const normal = await mountRoom(root, {});
    cleanups.push(normal.dispose);
    expect(root.querySelector('#room-intro-skip')).not.toBeNull();
    expect(window).not.toHaveProperty('__room');
    normal.dispose();
    const returning = await mountRoom(root, {});
    cleanups.push(returning.dispose);
    expect(root.querySelector('#room-intro-skip')).toBeNull();
  });

  it('ignores intro hook parameters in the release build', async () => {
    vi.stubEnv('MODE', 'production');
    history.replaceState(null, '', '/room/?room-test');
    localStorage.removeItem(introKey);
    const firstVisit = await mountRoom(root, {}, undefined, true);
    cleanups.push(firstVisit.dispose);
    expect(root.querySelector('#room-intro-skip')).not.toBeNull();
    expect(window).not.toHaveProperty('__room');
    for (const key of ['mode', 'setMode', 'player', 'teleport', 'effectState', 'wallsHidden']) {
      expect(window, key).not.toHaveProperty(key);
    }
    firstVisit.dispose();
    history.replaceState(null, '', '/room/?room-test&room-intro');
    cleanups.push((await mountRoom(root, {}, undefined, true)).dispose);
    expect(root.querySelector('#room-intro-skip')).toBeNull();
    expect(window).not.toHaveProperty('__room');
  });

  it.each(['reduced', 'storage getter', 'storage write'] as const)('does not start or mark the intro when %s blocks it', async (mode) => {
    history.replaceState(null, '', '/room/?room-test&room-intro');
    const storage = localStorage;
    storage.removeItem(introKey);
    const blocked = () => { throw new DOMException('Blocked', 'SecurityError'); };
    if (mode === 'reduced') document.documentElement.dataset.motionPreference = 'paused';
    if (mode === 'storage getter') vi.spyOn(window, 'localStorage', 'get').mockImplementation(blocked);
    if (mode === 'storage write') vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
    cleanups.push((await mountRoom(root, {})).dispose);
    expect(root.querySelector('#room-intro-skip')).toBeNull();
    expect(storage.getItem(introKey)).toBeNull();
  });

  it.each(['button', 'Escape', 'pointer'] as const)('skips the intro by %s without blocking input', async (method) => {
    fakeFrames();
    history.replaceState(null, '', '/room/?room-test&room-intro');
    localStorage.removeItem(introKey);
    canvas.setPointerCapture = () => {};
    const nav = addRoomChips();
    cleanups.push((await mountRoom(root, {})).dispose);
    const hook = window.__room!;
    const skip = root.querySelector<HTMLButtonElement>('#room-intro-skip')!;
    expect(skip.type).toBe('button');
    expect(skip.tabIndex).toBe(0);
    expect(skip.compareDocumentPosition(nav.querySelector('button')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    skip.focus();
    expect(document.activeElement).toBe(skip);
    const controlsPose = hook.cameraPose();
    if (method === 'button') skip.click();
    if (method === 'Escape') skip.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    if (method === 'pointer') {
      const down = new MouseEvent('pointerdown', { bubbles: true, cancelable: true });
      canvas.dispatchEvent(down);
      expect(down.defaultPrevented).toBe(false);
    }
    expect(root.querySelector('#room-intro-skip')).toBeNull();
    if (method === 'pointer') expect(hook.cameraPose()).toEqual(controlsPose);
    else expectPose(hook.cameraPose(), roomCamera.overviewPose(null));
  });

  it('lands at overview when motion is reduced midway through the intro', async () => {
    const { advance } = fakeFrames();
    enableIntro();
    cleanups.push((await mountRoom(root, {}, undefined, true)).dispose);
    advance(400);
    const overview = roomCamera.overviewPose(null);
    const hook = window.__room!;
    expect(hook.cameraPose().position[1]).toBeGreaterThan(overview.position[1]);
    document.documentElement.dataset.motionPreference = 'paused';
    await Promise.resolve();
    expect(root.querySelector('#room-intro-skip')).toBeNull();
    expectPose(hook.cameraPose(), overview);
    advance(800);
    expectPose(hook.cameraPose(), overview);
  });

  it.each(['hidden tab', 'context loss'])('lands and removes the intro midway on %s', async (interruption) => {
    const { advance } = fakeFrames();
    enableIntro();
    const createRig = vi.spyOn(roomCamera, 'createCameraRig');
    cleanups.push((await mountRoom(root, {}, undefined, true)).dispose);
    advance(500);
    const [scene, camera] = renderer.render.mock.lastCall!;
    const { controls } = createRig.mock.results[0].value!;
    const overview = roomCamera.overviewPose(null);
    expect(camera.position.y).toBeGreaterThan(overview.position[1]);
    expect(scene.getObjectByName('room-intro-box')).toBeDefined();
    if (interruption === 'hidden tab') {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      expectPose(window.__room!.cameraPose(), overview);
    } else {
      canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
      expect(window).not.toHaveProperty('__room');
    }
    expectPose({ position: camera.position.toArray(), target: controls.target.toArray() }, overview);
    expect(root.querySelector('#room-intro-skip')).toBeNull();
    expect(scene.getObjectByName('room-intro-box')).toBeUndefined();
  });

  it('hands the camera to the wheel without jumping to the end pose or resuming the intro', async () => {
    const { advance } = fakeFrames();
    sizeCanvas(1200, 720);
    enableIntro();
    cleanups.push((await mountRoom(root, {}, undefined, true)).dispose);
    advance(700);
    const hook = window.__room!;
    const before = hook.cameraPose();
    const overview = roomCamera.overviewPose(null);
    expect(root.querySelector('#room-intro-skip')).not.toBeNull();

    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: 600, clientY: 360, cancelable: true }));
    const after = hook.cameraPose();
    expect(root.querySelector('#room-intro-skip')).toBeNull();
    expect(new Vector3(...after.position).distanceTo(new Vector3(...overview.position))).toBeGreaterThan(0.1);
    expect(after).not.toEqual(before);
    advance(100);
    expectPose(hook.cameraPose(), after);
  });

  it('keeps app tests independent of models on disk', async () => {
    expect(Object.keys(MODEL_URLS)).toEqual([]);
    history.replaceState(null, '', '/room/?room-test');
    cleanups.push((await mountRoom(root, {})).dispose);
    expect(await window.__room!.loadModels({})).toEqual({ loaded: [], failed: [] });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('suppresses a lid tap and hover during the intro, then lets the next tap pick Duckcy', async () => {
    fakeFrames();
    enableIntro();
    const rect = sizeCanvas(1200, 720);
    const { panel } = addIntroPickerUi();
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    renderer.render.mockImplementation((scene) => scene.updateMatrixWorld(true));
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, false, undefined, blockedEffects)).dispose);
    const hook = window.__room!;
    const [scene, camera] = renderer.render.mock.lastCall!;
    const lid = scene.getObjectByName('room-intro-lid')!;
    const centre = new Box3().setFromObject(lid).getCenter(new Vector3()).project(camera);
    const point = { x: (centre.x + 1) * rect.width / 2, y: (1 - centre.y) * rect.height / 2 };
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(centre.x, centre.y), camera);
    expect(ray.intersectObjects(scene.children, true)[0]?.object.parent).toBe(lid);
    const pointer = (type: string, position: { x: number; y: number }) => {
      const event = new MouseEvent(type, { clientX: position.x, clientY: position.y, button: 0, bubbles: true });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      canvas.dispatchEvent(event);
    };
    const tap = (position: { x: number; y: number }) => {
      pointer('pointerdown', position);
      pointer('pointerup', position);
      canvas.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    };
    expect.soft(hook.firstHitAt(point.x, point.y)).toBeNull();
    pointer('pointermove', point);
    expect.soft(root.querySelector<HTMLElement>('#room-hover-label')!.hidden).toBe(true);
    tap(point);
    expect(root.querySelector('#room-intro-skip')).toBeNull();
    expect.soft(panel.hidden).toBe(true);

    scene.updateMatrixWorld(true);
    const duckPoint = hook.screenPoint('duck')!;
    expect(duckPoint).not.toBeNull();
    tap(duckPoint);
    await vi.waitFor(() => expect(panel.hidden).toBe(false));
    expect(panel.querySelector('h2')!.textContent).toBe('Duckcy');
  });

  it('still activates the DOM list and starts the selected camera flight during the intro', async () => {
    fakeFrames();
    const flyTo = recordFlights();
    enableIntro();
    const { panel, button } = addIntroPickerUi();
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, false, undefined, blockedEffects)).dispose);
    button.click();
    expect(root.querySelector('#room-intro-skip')).toBeNull();
    expect(flyTo).toHaveBeenCalledExactlyOnceWith('duck');
    await vi.waitFor(() => expect(panel.hidden).toBe(false));
    expect(panel.querySelector('h2')!.textContent).toBe('Duckcy');
  });

  it.each([
    ['preventDefault', '<button id="escape-owner">Owner</button>'],
    ['input that handles Escape', '<input id="escape-owner">'],
    ['chat input', '<textarea id="escape-owner"></textarea>'],
    ['contenteditable', '<div contenteditable><span id="escape-owner">Edit</span></div>'],
    ['header dropdown', '<header class="site-header"><button aria-expanded="true"></button></header><button id="escape-owner">Owner</button>'],
    ['mobile menu', '<button data-nav-toggle aria-expanded="true"></button><button id="escape-owner">Owner</button>'],
    ['theme menu', '<button id="theme-pill-btn" aria-expanded="true"></button><button id="escape-owner">Owner</button>'],
    ['open native dialog', '<dialog open><button id="escape-owner">Owner</button></dialog>'],
    ['open ARIA dialog', '<div role="dialog"><button id="escape-owner">Owner</button></div>'],
  ])('leaves Escape to %s while the intro stays active', async (mode, markup) => {
    enableIntro();
    cleanups.push((await mountRoom(root, {})).dispose);
    document.body.insertAdjacentHTML('beforeend', markup);
    const owner = document.getElementById('escape-owner')!;
    if (mode === 'preventDefault' || mode === 'input that handles Escape') {
      owner.addEventListener('keydown', (event) => event.preventDefault());
    }
    owner.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(root.querySelector('#room-intro-skip')).not.toBeNull();
  });

  it('idles on software and wakes only for hover changes, a reduced-motion pick, theme, resize and resume', async () => {
    const { advance, request } = fakeFrames();
    vi.spyOn(window.navigator, 'hardwareConcurrency', 'get').mockReturnValue(8);
    history.replaceState(null, '', '/room/?room-test');
    document.documentElement.dataset.motionPreference = 'paused';
    const flyTo = recordFlights();
    sizeCanvas(1200, 720);
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true)).dispose);
    expect.soft(renderer.construct).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ antialias: false }));
    expect.soft(renderer.setPixelRatio).toHaveBeenLastCalledWith(1);
    expect.soft(renderer.shadowMap.enabled).toBe(false);
    const hook = window.__room!;
    await hook.loadModels({});
    advance(20);
    const expectIdle = () => {
      const before = hook.frames();
      const scheduled = request.mock.calls.length;
      advance(2_000);
      expect(hook.frames()).toBe(before);
      expect(request).toHaveBeenCalledTimes(scheduled);
    };
    const expectWake = (action: () => void, duration = 20) => {
      const before = hook.frames();
      action();
      advance(duration);
      expect(hook.frames()).toBeGreaterThan(before);
      expectIdle();
    };
    expectIdle();

    const point = hook.screenPoint('duck')!;
    const pointer = (type: string) => {
      const event = new MouseEvent(type, { clientX: point.x, clientY: point.y, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      canvas.dispatchEvent(event);
    };
    expectWake(() => pointer('pointermove'));
    pointer('pointermove');
    expectIdle();
    const duck = renderer.render.mock.lastCall![0].getObjectByName('duck')!;
    const initialTransform = duck.matrix.clone();
    expectWake(() => {
      pointer('pointerdown');
      pointer('pointerup');
      expect(flyTo).toHaveBeenCalledExactlyOnceWith('duck');
    }, 1_240);
    duck.updateMatrix();
    expect(duck.matrix.equals(initialTransform)).toBe(true);
    expectWake(() => {
      document.documentElement.dataset.theme = 'ocean';
      document.dispatchEvent(new Event('portfolio:themechange'));
    });
    expectWake(() => window.dispatchEvent(new Event('resize')));
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('resize'));
    expectIdle();
    expectWake(() => {
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    document.body.classList.add('cr-game-open');
    await Promise.resolve();
    expectIdle();
    const stopped = hook.frames();
    document.body.classList.remove('cr-game-open');
    await Promise.resolve();
    advance(20);
    expect(hook.frames()).toBe(stopped + 1);
    expectIdle();
  });

  it('starts a software wave at delta zero after idle, carries it into a GLB and stops without idle animation', async () => {
    const { advance, request } = fakeFrames();
    const createDuck = vi.spyOn(duckAnimation, 'createDuckController');
    history.replaceState(null, '', '/room/?room-test');
    const clickDuck = addDuckButton();
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, true)).dispose);
    const hook = window.__room!;
    await hook.loadModels({});
    advance(2_000);
    const duck = renderer.render.mock.lastCall![0].getObjectByName('duck')!;
    const baseY = duck.position.y;
    const baseRotation = duck.rotation.y;
    const update = vi.spyOn(createDuck.mock.results[0].value!, 'update');
    clickDuck.click();
    advance(20);
    expect(update).toHaveBeenLastCalledWith(0);
    expect(duck.rotation.y).toBeCloseTo(baseRotation);
    advance(240);
    expect(duck.rotation.y).toBeCloseTo(baseRotation + 0.32 * Math.sin(Math.PI * 0.24 / 1.2));

    const model = new Group().add(new Mesh(new BoxGeometry(), new MeshStandardMaterial()));
    const clips = ['Idle', 'Wave'].map((name) => new AnimationClip(name, 1, [
      new NumberKeyframeTrack('.position[x]', [0, 1], [0, 1]),
    ]));
    parseGlb.mockImplementationOnce((_buffer, _path, accept) => accept({ scene: model, animations: clips }));
    expect(await hook.loadModels({ duck: '/software-duck.glb' })).toEqual({ loaded: ['duck'], failed: [] });
    const modelBaseX = model.position.x;
    advance(20);
    expect(model.position.x).toBeCloseTo(modelBaseX + 0.26);
    advance(780);
    expect(model.position.x).toBeCloseTo(modelBaseX);
    const settled = hook.frames();
    const scheduled = request.mock.calls.length;
    advance(2_000);
    expect(hook.frames()).toBe(settled);
    expect(request).toHaveBeenCalledTimes(scheduled);
    expect(duck.position.y).toBe(baseY);
    expect(model.position.x).toBeCloseTo(modelBaseX);
  });

  it('keeps scheduling and bobbing at idle on hardware', async () => {
    const { advance } = fakeFrames();
    history.replaceState(null, '', '/room/?room-test');
    cleanups.push((await mountRoom(root, {})).dispose);
    const hook = window.__room!;
    const initial = hook.frames();
    const duck = renderer.render.mock.lastCall![0].getObjectByName('duck')!;
    const baseY = duck.position.y;
    advance(2_000);
    expect(hook.frames()).toBe(initial + 100);
    expect(duck.position.y).toBeGreaterThan(baseY);
  });

  it('wakes software rendering for a late chat log, orbit damping and model replacement', async () => {
    const { advance, request } = fakeFrames();
    history.replaceState(null, '', '/room/?room-test');
    root.insertAdjacentHTML('beforeend', '<div id="room-loading"><progress></progress></div>');
    sizeCanvas(1200, 720);
    const createRig = vi.spyOn(roomCamera, 'createCameraRig');
    cleanups.push((await mountRoom(root, {}, undefined, true)).dispose);
    const hook = window.__room!;
    await hook.loadModels({});
    advance(20);
    const duck = renderer.render.mock.lastCall![0].getObjectByName('duck')!;
    const idle = hook.frames();
    const log = chatLog(true);
    document.body.append(log);
    await Promise.resolve();
    advance(240);
    expect(hook.frames()).toBeGreaterThan(idle + 1);
    expect(duck.rotation.z).toBeGreaterThan(0);
    log.remove();
    await Promise.resolve();
    advance(20);
    expect(duck.rotation.z).toBeCloseTo(0);

    const beforeOrbit = hook.frames();
    const { controls } = createRig.mock.results[0].value as roomCamera.CameraRig;
    controls.rotateLeft(0.5);
    const initialOrbit = hook.cameraPose();
    advance(100);
    expect(hook.frames()).toBeGreaterThan(beforeOrbit + 1);
    expect(hook.cameraPose()).not.toEqual(initialOrbit);
    advance(4_000);
    const beforeSwap = hook.frames();
    const scheduled = request.mock.calls.length;
    advance(2_000);
    expect(request).toHaveBeenCalledTimes(scheduled);
    expect(hook.frames()).toBe(beforeSwap);

    const model = new Group().add(new Mesh(new BoxGeometry(), new MeshStandardMaterial()));
    parseGlb.mockImplementationOnce((_buffer, _path, accept) => accept({ scene: model, animations: [] }));
    expect(await hook.loadModels({ duck: '/idle-static-duck.glb' })).toEqual({ loaded: ['duck'], failed: [] });
    expect(hook.frames()).toBe(beforeSwap);
    advance(20);
    expect(duck.getObjectById(model.id)).toBe(model);
    expect(hook.frames()).toBe(beforeSwap + 1);
  });

  it.each([false, true])('follows a busy chat log inserted before the connected idle log (software=%s)', async (software) => {
    const { advance } = fakeFrames();
    const old = chatLog(false);
    document.body.append(old);
    cleanups.push((await mountRoom(root, {}, undefined, software)).dispose);
    const duck = renderer.render.mock.lastCall![0].getObjectByName('duck')!;
    advance(20);
    const next = chatLog(true);
    old.before(next);
    await Promise.resolve();
    advance(600);
    expect(old.isConnected).toBe(true);
    expect(document.querySelector('.chatbot-messages')).toBe(next);
    expect(duck.rotation.z).toBeGreaterThan(0);

    next.setAttribute('aria-busy', 'false');
    await Promise.resolve();
    advance(20);
    expect(duck.rotation.z).toBe(0);
  });

  it.each([false, true])('freezes pose during a brief reduced-motion toggle and resumes the same wave phase (software=%s)', async (software) => {
    const { advance } = fakeFrames();
    const create = vi.spyOn(duckAnimation, 'createDuckController');
    const click = addDuckButton();
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, software)).dispose);
    const duck = renderer.render.mock.lastCall![0].getObjectByName('duck')!;
    const controller = create.mock.results[0].value!;
    click.click();
    advance(400);
    const frozen = duck.rotation.y;
    expect(frozen).toBeCloseTo(0.32 * Math.sin(Math.PI * 0.4 / 1.2));

    document.documentElement.dataset.motionPreference = 'paused';
    await Promise.resolve();
    advance(100);
    expect(duck.rotation.y).toBe(frozen);
    expect(controller.snapshot()).toEqual({ state: 'wave', elapsed: expect.closeTo(0.5) });

    document.documentElement.dataset.motionPreference = 'running';
    await Promise.resolve();
    advance(100);
    expect(duck.rotation.y).toBeCloseTo(0.32);
    expect(controller.snapshot()).toEqual({ state: 'wave', elapsed: expect.closeTo(0.6) });
    advance(580);
    expect(controller.snapshot().state).toBe('wave');
    advance(20);
    expect(controller.snapshot().state).toBe('idle');
    expect(duck.rotation.y).toBe(0);
  });

  it('animates Duckcy through a canvas pick and chatbot busy changes, then disconnects the observer', async () => {
    vi.spyOn(window.performance, 'now').mockReturnValue(0);
    const observe = vi.spyOn(MutationObserver.prototype, 'observe');
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
    history.replaceState(null, '', '/room/?room-test');
    document.body.insertAdjacentHTML('beforeend', '<div class="chatbot-messages"></div>');
    const messages = document.querySelector('.chatbot-messages')!;
    sizeCanvas(1200, 720);
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    const { dispose } = await mountRoom(root, buildRoomContent());
    cleanups.push(dispose);
    const [scene, camera] = renderer.render.mock.lastCall!;
    const duck = scene.getObjectByName('duck')!;
    const frame = renderer.setAnimationLoop.mock.lastCall![0]!;
    frame(200);
    expect(duck.position.y).toBeGreaterThan(0);
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    const point = window.__room!.screenPoint('duck')!;
    expect(point).not.toBeNull();
    for (const type of ['pointerdown', 'pointerup']) {
      const event = new MouseEvent(type, { clientX: point.x, clientY: point.y, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      canvas.dispatchEvent(event);
    }
    frame(400);
    expect(duck.rotation.y).not.toBe(0);

    messages.setAttribute('aria-busy', 'true');
    await Promise.resolve();
    frame(600);
    expect(duck.rotation.y).toBeCloseTo(0);
    expect(duck.rotation.z).not.toBe(0);
    messages.removeAttribute('aria-busy');
    await Promise.resolve();
    frame(900);
    expect(duck.rotation.z).toBeCloseTo(0);
    expect(duck.position.y).toBeGreaterThan(0);

    const observation = observe.mock.calls.findIndex(([target]) => target === messages);
    expect(observation).toBeGreaterThanOrEqual(0);
    expect(observe.mock.calls[observation][1]).toMatchObject({ attributeFilter: ['aria-busy'] });
    dispose();
    expect(disconnect.mock.contexts).toContain(observe.mock.contexts[observation]);
    expect(duck.position.y).toBeCloseTo(0);
  });

  it('carries the think state and phase from placeholder to loaded Duckcy clips', async () => {
    vi.spyOn(window.performance, 'now').mockReturnValue(0);
    history.replaceState(null, '', '/room/?room-test');
    document.body.insertAdjacentHTML('beforeend', '<div class="chatbot-messages" aria-busy="true"></div>');
    sizeCanvas(1200, 720);
    cleanups.push((await mountRoom(root, {})).dispose);
    const [scene] = renderer.render.mock.lastCall!;
    const duck = scene.getObjectByName('duck')!;
    const frame = renderer.setAnimationLoop.mock.lastCall![0]!;
    frame(200);
    expect(duck.rotation.z).not.toBe(0);
    const model = new Group().add(new Mesh(new BoxGeometry(), new MeshStandardMaterial()));
    const clips = [new AnimationClip('Thinking', 1, [new NumberKeyframeTrack('.rotation[z]', [0, 1], [0, 0.6])])];
    parseGlb.mockImplementationOnce((_buffer, _path, accept) => accept({ scene: model, animations: clips }));
    expect(await window.__room!.loadModels({ duck: '/duck.glb' })).toEqual({ loaded: ['duck'], failed: [] });
    frame(400);
    expect(duck.rotation.z).toBeCloseTo(0);
    expect(model.rotation.z).toBeCloseTo(0.24);

    document.querySelector('.chatbot-messages')!.setAttribute('aria-busy', 'false');
    await Promise.resolve();
    frame(700);
    expect(model.rotation.z).toBeCloseTo(0);
  });

  it('carries a 240 ms wave into a real GLB clip and disposes the mixer on the next swap', async () => {
    glbFixture.real = true;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(animatedDuckGlb())));
    vi.spyOn(window.performance, 'now').mockReturnValue(0);
    const remove = vi.spyOn(AnimationMixer.prototype, 'removeEventListener');
    const stop = vi.spyOn(AnimationMixer.prototype, 'stopAllAction');
    const uncache = vi.spyOn(AnimationMixer.prototype, 'uncacheRoot');
    history.replaceState(null, '', '/room/?room-test');
    const clickDuck = addDuckButton();
    const { dispose } = await mountRoom(root, buildRoomContent());
    cleanups.push(dispose);
    const [scene] = renderer.render.mock.lastCall!;
    const duck = scene.getObjectByName('duck')!;
    const frame = renderer.setAnimationLoop.mock.lastCall![0]!;
    const hook = window.__room!;

    clickDuck.click();
    frame(240);
    expect(duck.rotation.y).toBeGreaterThan(0.1);
    expect(await hook.loadModels({ duck: '/animated-wave.glb' })).toEqual({ loaded: ['duck'], failed: [] });
    const first = duck.getObjectByName('DuckBody')!;
    frame(390);
    expect(first.position.x).toBeCloseTo(1.25 * 0.39);

    expect(await hook.loadModels({ duck: '/replacement-wave.glb' })).toEqual({ loaded: ['duck'], failed: [] });
    const second = duck.getObjectByName('DuckBody')!;
    expect(second).not.toBe(first);
    expect(first.position.x).toBe(0);
    expect(uncache).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(remove.mock.calls.filter(([event]) => event === 'finished')).toHaveLength(1);
    frame(510);
    expect(second.position.x).toBeCloseTo(1.25 * 0.51);
    frame(995);
    expect(second.position.x).toBeGreaterThan(1.2);
    frame(1005);
    expect(second.position.x).toBe(0);

    dispose();
    expect(uncache).toHaveBeenCalledTimes(2);
    expect(stop).toHaveBeenCalledTimes(2);
    expect(remove.mock.calls.filter(([event]) => event === 'finished')).toHaveLength(2);
  });

  it('keeps the procedural wave on its 1.2 s timeline after a 240 ms swap', async () => {
    glbFixture.real = true;
    vi.spyOn(window.performance, 'now').mockReturnValue(0);
    history.replaceState(null, '', '/room/?room-test');
    const clickDuck = addDuckButton();
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, false, undefined, blockedEffects)).dispose);
    const [scene] = renderer.render.mock.lastCall!;
    const duck = scene.getObjectByName('duck')!;
    const frame = renderer.setAnimationLoop.mock.lastCall![0]!;
    clickDuck.click();
    frame(240);
    expect(await window.__room!.loadModels({ duck: '/still-procedural.glb' })).toEqual({ loaded: ['duck'], failed: [] });
    frame(390);
    expect(duck.rotation.y).toBeCloseTo(0.32 * Math.sin(Math.PI * 0.39 / 1.2));
    frame(1190);
    expect(duck.rotation.y).toBeGreaterThan(0);
    frame(1210);
    expect(duck.rotation.y).toBe(0);
    frame(1350);
    expect(duck.position.y).toBeGreaterThan(0);
  });

  it.each(['running', 'game', 'hidden'])('keeps 650 ms through short and long clip swaps with rendering %s', async (mode) => {
    glbFixture.real = true;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(animatedDuckGlb(false, url === '/short-wave.glb' ? 0.25 : 1))));
    vi.spyOn(window.performance, 'now').mockReturnValue(0);
    const create = vi.spyOn(duckAnimation, 'createDuckController');
    history.replaceState(null, '', '/room/?room-test');
    const clickDuck = addDuckButton();
    cleanups.push((await mountRoom(root, buildRoomContent())).dispose);
    const [scene] = renderer.render.mock.lastCall!;
    const duck = scene.getObjectByName('duck')!;
    const hook = window.__room!;
    clickDuck.click();
    renderer.setAnimationLoop.mock.lastCall![0]!(650);
    expect(duck.rotation.y).toBeGreaterThan(0.2);
    if (mode === 'game') document.body.classList.add('cr-game-open');
    if (mode === 'hidden') {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
    }
    await Promise.resolve();
    if (mode !== 'running') expect(renderer.setAnimationLoop).toHaveBeenLastCalledWith(null);

    const frames = hook.frames();
    expect(await hook.loadModels({ duck: '/short-wave.glb' })).toEqual({ loaded: ['duck'], failed: [] });
    expect(await hook.loadModels({ duck: '/long-wave.glb' })).toEqual({ loaded: ['duck'], failed: [] });
    expect(hook.frames()).toBe(frames);
    expect.soft(create.mock.lastCall?.[3]).toEqual({ state: 'wave', elapsed: 0.65 });
    if (mode === 'game') document.body.classList.remove('cr-game-open');
    if (mode === 'hidden') {
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    }
    await Promise.resolve();

    const firstFrame = mode === 'running' ? 650 : 30_000;
    const frame = renderer.setAnimationLoop.mock.lastCall![0]!;
    const body = duck.getObjectByName('DuckBody')!;
    frame(firstFrame);
    expect.soft(body.position.x).toBeCloseTo(1.25 * 0.65, 5);
    frame(firstFrame + 349);
    expect.soft(body.position.x).toBeCloseTo(1.25 * 0.999, 5);
    frame(firstFrame + 351);
    expect(body.position.x).toBe(0);
  });

  it('keeps the 1.2 s procedural deadline after three consecutive model swaps', async () => {
    glbFixture.real = true;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(url === '/procedural.glb'
      ? Uint8Array.from(roomGlb()) : animatedDuckGlb(false, url === '/short.glb' ? 0.25 : 0.5))));
    vi.spyOn(window.performance, 'now').mockReturnValue(0);
    const create = vi.spyOn(duckAnimation, 'createDuckController');
    history.replaceState(null, '', '/room/?room-test');
    const clickDuck = addDuckButton();
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, false, undefined, blockedEffects)).dispose);
    const [scene] = renderer.render.mock.lastCall!;
    const duck = scene.getObjectByName('duck')!;
    const frame = renderer.setAnimationLoop.mock.lastCall![0]!;
    const hook = window.__room!;
    clickDuck.click();
    frame(650);
    const frames = hook.frames();
    for (const url of ['/short.glb', '/medium.glb', '/procedural.glb']) {
      expect(await hook.loadModels({ duck: url })).toEqual({ loaded: ['duck'], failed: [] });
    }
    expect(hook.frames()).toBe(frames);
    expect.soft(create.mock.lastCall?.[3]).toEqual({ state: 'wave', elapsed: 0.65 });
    frame(650);
    expect.soft(duck.rotation.y).toBeCloseTo(0.32 * Math.sin(Math.PI * 0.65 / 1.2), 5);
    frame(1199);
    expect(duck.rotation.y).toBeGreaterThan(0);
    frame(1201);
    expect(duck.rotation.y).toBe(0);
  });

  it('carries the idle phase into a loaded Duckcy clip', async () => {
    vi.spyOn(window.performance, 'now').mockReturnValue(0);
    history.replaceState(null, '', '/room/?room-test');
    cleanups.push((await mountRoom(root, {})).dispose);
    const frame = renderer.setAnimationLoop.mock.lastCall![0]!;
    const model = new Group().add(new Mesh(new BoxGeometry(), new MeshStandardMaterial()));
    const idle = new AnimationClip('Idle', 1, [new NumberKeyframeTrack('.position[x]', [0, 1], [0, 1])]);
    parseGlb.mockImplementationOnce((_buffer, _path, accept) => accept({ scene: model, animations: [idle] }));
    frame(240);
    expect(await window.__room!.loadModels({ duck: '/idle-phase.glb' })).toEqual({ loaded: ['duck'], failed: [] });
    frame(390);
    expect(model.position.x).toBeCloseTo(0.39);
  });

  it('refreshes a skinned Duckcy once per pose for both hooks and the canvas picker', async () => {
    const flyTo = recordFlights();
    glbFixture.real = true;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(animatedDuckGlb(true))));
    vi.spyOn(window.performance, 'now').mockReturnValue(0);
    renderer.render.mockImplementation((scene, camera) => {
      scene.updateMatrixWorld(true);
      camera.updateMatrixWorld(true);
    });
    history.replaceState(null, '', '/room/?room-test');
    canvas.insertAdjacentHTML('afterend', '<div id="room-hover-label" hidden></div>');
    const clickDuck = addDuckButton();
    const rect = sizeCanvas(1440, 1000);
    cleanups.push((await mountRoom(root, buildRoomContent())).dispose);
    const [scene, camera] = renderer.render.mock.lastCall!;
    const frame = renderer.setAnimationLoop.mock.lastCall![0]!;
    const hook = window.__room!;
    const staticSphere = vi.spyOn(SkinnedMesh.prototype, 'computeBoundingSphere');
    const staticBox = vi.spyOn(SkinnedMesh.prototype, 'computeBoundingBox');
    expect(hook.screenPoint('duck')).not.toBeNull();
    expect(staticSphere).not.toHaveBeenCalled();
    expect(staticBox).not.toHaveBeenCalled();
    staticSphere.mockRestore();
    staticBox.mockRestore();

    expect(await hook.loadModels({ duck: '/skinned-wave.glb', cv: '/skinned-cv.glb' })).toEqual({ loaded: ['duck', 'cv'], failed: [] });
    const skin = scene.getObjectByName('DuckBody') as SkinnedMesh;
    const otherSkin = scene.getObjectByName('cv')!.getObjectByName('DuckBody') as SkinnedMesh;
    expect(skin).toBeInstanceOf(SkinnedMesh);
    expect(otherSkin).toBeInstanceOf(SkinnedMesh);
    frame(10);
    aimAtObject(scene, camera, 'duck');
    expect(hook.screenPoint('duck')).not.toBeNull();
    expect(skin.boundingSphere).not.toBeNull();
    expect(skin.boundingBox).not.toBeNull();
    const sphere = vi.spyOn(skin, 'computeBoundingSphere');
    const box = vi.spyOn(skin, 'computeBoundingBox');
    const otherSphere = vi.spyOn(otherSkin, 'computeBoundingSphere');
    const otherBox = vi.spyOn(otherSkin, 'computeBoundingBox');

    clickDuck.click();
    expect(flyTo).toHaveBeenCalledExactlyOnceWith('duck');
    frame(740);
    const triangle = [0, 1, 2].map((vertex) => skin.localToWorld(skin.getVertexPosition(vertex, new Vector3())));
    expect(new Box3().setFromPoints(triangle).min.x).toBeGreaterThan(getObject('duck')!.position[0] + 0.6);
    const visible = triangle.reduce((sum, point) => sum.add(point), new Vector3()).multiplyScalar(1 / 3);
    camera.position.copy(visible).add(new Vector3(0, 0, 0.45));
    camera.lookAt(visible);
    camera.updateWorldMatrix(true, false);
    const centre = visible.clone().project(camera);
    const x = (centre.x + 1) * rect.width / 2;
    const y = (1 - centre.y) * rect.height / 2;
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(centre.x, centre.y), camera);
    expect(ray.ray.intersectTriangle(triangle[0], triangle[1], triangle[2], false, new Vector3())).not.toBeNull();

    const point = hook.screenPoint('duck');
    expect.soft(point).not.toBeNull();
    if (point) expect.soft(hook.firstHitAt(point.x, point.y)).toBe('duck');
    expect.soft(hook.firstHitAt(x, y)).toBe('duck');
    canvas.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: y }));
    expect.soft(root.querySelector('#room-hover-label')?.textContent).toBe('Duckcy');
    expect.soft(sphere).toHaveBeenCalledTimes(1);
    expect.soft(otherSphere).toHaveBeenCalledTimes(1);
    expect.soft(otherBox).toHaveBeenCalledTimes(1);
    expect(box).toHaveBeenCalledTimes(1);
    frame(750);
    hook.firstHitAt(x, y);
    expect(sphere).toHaveBeenCalledTimes(2);
    expect(box).toHaveBeenCalledTimes(2);
  });

  it('starts thinking after a busy chatbot log appears late at the next render-time check', async () => {
    vi.spyOn(window.performance, 'now').mockReturnValue(0);
    const clickDuck = addDuckButton();
    cleanups.push((await mountRoom(root, buildRoomContent())).dispose);
    const [scene] = renderer.render.mock.lastCall!;
    const duck = scene.getObjectByName('duck')!;
    const frame = renderer.setAnimationLoop.mock.lastCall![0]!;
    clickDuck.click();
    frame(240);
    document.body.append(chatLog(true));
    frame(480);
    expect(duck.rotation.y).toBeGreaterThan(0.1);
    frame(500);
    expect.soft(duck.rotation.y).toBe(0);
    expect(duck.rotation.z).toBeGreaterThan(0);
  });

  it('switches log observers on replacement, ignores detached mutations and handles removal', async () => {
    vi.spyOn(window.performance, 'now').mockReturnValue(0);
    const observe = vi.spyOn(MutationObserver.prototype, 'observe');
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
    const query = vi.spyOn(document, 'querySelector');
    const old = chatLog(true);
    document.body.append(old);
    const { dispose } = await mountRoom(root, {});
    cleanups.push(dispose);
    const [scene] = renderer.render.mock.lastCall!;
    const duck = scene.getObjectByName('duck')!;
    const frame = renderer.setAnimationLoop.mock.lastCall![0]!;
    const queries = () => query.mock.calls.filter(([selector]) => selector === '.chatbot-messages').length;
    const oldObservation = observe.mock.calls.findIndex(([target]) => target === old);
    expect(oldObservation).toBeGreaterThanOrEqual(0);
    frame(200);
    expect(duck.rotation.z).toBeGreaterThan(0);

    const next = chatLog(false);
    old.replaceWith(next);
    old.setAttribute('aria-busy', 'false');
    await Promise.resolve();
    frame(450);
    expect.soft(duck.rotation.z).toBeGreaterThan(0);
    expect.soft(queries()).toBe(1);
    frame(500);
    expect.soft(duck.rotation.z).toBe(0);
    expect.soft(duck.position.y).toBeGreaterThan(0);
    expect.soft(queries()).toBe(2);
    expect.soft(disconnect.mock.contexts).toContain(observe.mock.contexts[oldObservation]);
    old.setAttribute('aria-busy', 'true');
    await Promise.resolve();
    frame(600);
    expect.soft(duck.rotation.z).toBe(0);

    next.setAttribute('aria-busy', 'true');
    await Promise.resolve();
    frame(800);
    expect.soft(duck.rotation.z).toBeGreaterThan(0);
    next.remove();
    frame(1000);
    expect.soft(duck.rotation.z).toBe(0);
    expect.soft(queries()).toBe(3);

    const last = chatLog(true);
    document.body.append(last);
    frame(1500);
    const observation = observe.mock.calls.findIndex(([target]) => target === last);
    expect(observation).toBeGreaterThanOrEqual(0);
    dispose();
    expect(disconnect.mock.contexts).toContain(observe.mock.contexts[observation]);
    frame(2000);
    expect(queries()).toBe(4);
  });

  it('pauses for either blocker, resumes after both clear, and cleans up on context loss', async () => {
    history.replaceState(null, '', '/room/?room-test');
    sizeCanvas(412, 915);
    cleanups.push((await mountRoom(root, {})).dispose);
    const hook = window.__room!;
    expect(hook.frames()).toBe(1);
    expect(hook.screenPoint('duck')).toEqual({ x: expect.any(Number), y: expect.any(Number) });
    const loop = renderer.setAnimationLoop.mock.lastCall![0]!;
    loop();
    expect(hook.frames()).toBe(2);

    document.body.classList.add('cr-game-open');
    await Promise.resolve();
    expect(renderer.setAnimationLoop).toHaveBeenLastCalledWith(null);
    loop();
    expect(hook.frames()).toBe(2);

    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    document.body.classList.remove('cr-game-open');
    await Promise.resolve();
    expect(renderer.setAnimationLoop).toHaveBeenLastCalledWith(null);

    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(renderer.setAnimationLoop).toHaveBeenLastCalledWith(expect.any(Function));
    renderer.setAnimationLoop.mock.lastCall![0]!();
    expect(hook.frames()).toBe(3);

    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    expect(root.dataset.roomReady).toBeUndefined();
    expect(root.classList.contains('room--3d')).toBe(false);
    expect(root.querySelector<HTMLElement>('#room-stage')?.hidden).toBe(true);
    expect(renderer.dispose).toHaveBeenCalledTimes(1);
    expect(window).not.toHaveProperty('__room');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(renderer.setAnimationLoop).toHaveBeenLastCalledWith(null);
  });

  it.each([[1440, 1000], [412, 915]])('projects a hittable screen point for every object on a %i × %i canvas', async (width, height) => {
    history.replaceState(null, '', '/room/?room-test');
    document.documentElement.dataset.motionPreference = 'paused';
    const rect = sizeCanvas(width, height);
    const createScene = vi.spyOn(roomScene, 'createScene');
    cleanups.push((await mountRoom(root, {})).dispose);
    const [scene, camera] = renderer.render.mock.lastCall!;
    const hook = window.__room!;
    scene.updateMatrixWorld(true);
    aimAtHouse(camera);
    const roots = scene.children;
    const ray = new Raycaster();
    const firstHit = (x: number, y: number) => {
      const point = new Vector2((x - rect.left) / width * 2 - 1, 1 - (y - rect.top) / height * 2);
      ray.setFromCamera(point, camera);
      const hit = ray.intersectObjects(roots, true)[0]?.object;
      return hit ? idFromObject(hit) : null;
    };

    const failuresForView = () => ROOM_OBJECTS.flatMap(({ id }) => {
      const point = hook.screenPoint(id);
      if (!point) return [{ id, hit: null }];
      const hit = firstHit(point.x, point.y);
      const pixelHit = firstHit(Math.floor(point.x), Math.floor(point.y));
      const roundedHit = firstHit(Math.round(point.x), Math.round(point.y));
      const hookHit = hook.firstHitAt(point.x, point.y);
      return hit === id && pixelHit === id && roundedHit === id && hookHit === id
        ? [] : [{ id, hit, pixelHit, roundedHit, hookHit }];
    });
    const duckCentre = new Box3().setFromObject(scene.getObjectByName('duck')!).getCenter(new Vector3()).project(camera);
    expect(hook.screenPoint('duck')).toEqual({ x: (duckCentre.x + 1) * width / 2, y: (1 - duckCentre.y) * height / 2 });
    expect(failuresForView(), 'overview').toEqual([]);

    const pose = roomCamera.overviewPose(null);
    const target = new Vector3(...pose.target);
    const distance = new Vector3(...pose.position).distanceTo(target);
    const elevation = 35 * Math.PI / 180;
    const eye = new Vector3(-Math.cos(elevation) / Math.SQRT2, Math.sin(elevation), Math.cos(elevation) / Math.SQRT2)
      .multiplyScalar(distance).add(target);
    aimCamera(camera, eye, target);
    const hidden = roomCamera.wallsToHide(camera.position, target, null, new Set());
    expect(hidden.size).toBeGreaterThan(0);
    const parts = createScene.mock.results[0].value!;
    roomScene.setWallCutaway(parts, hidden);
    expect(failuresForView(), '35° oblique overview with cutaway').toEqual([]);
    roomScene.setWallCutaway(parts, new Set());

    camera.rotateY(Math.PI);
    camera.updateMatrixWorld(true);
    expect(hook.screenPoint('duck')).toBeNull();

    for (const { id } of ROOM_OBJECTS) {
      aimAtObject(scene, camera, id);
      const stopPoint = hook.screenPoint(id);
      expect(stopPoint, id).not.toBeNull();
      expect(firstHit(stopPoint!.x, stopPoint!.y), id).toBe(id);
    }
  });

  it('keeps all 17 IDs pickable after swapping a nested, off-centre GLB into the room', async () => {
    history.replaceState(null, '', '/room/?room-test');
    document.documentElement.dataset.motionPreference = 'paused';
    const flyTo = recordFlights();
    sizeCanvas(1200, 720);
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    root.insertAdjacentHTML('afterbegin', '<div id="room-loading"><progress hidden></progress></div>');
    canvas.insertAdjacentHTML('afterend', '<div id="room-hover-label" hidden></div>');
    root.insertAdjacentHTML('beforeend', `
      <aside id="room-panel" hidden><h2 id="room-panel-title" tabindex="-1"></h2>
        <button id="room-panel-close" type="button">Close</button><div id="room-panel-body"></div>
        <div id="room-panel-links"></div><div id="room-game-slot" hidden></div>
      </aside>`);
    cleanups.push((await mountRoom(root, buildRoomContent())).dispose);
    const [scene, camera] = renderer.render.mock.lastCall!;
    scene.updateMatrixWorld(true);
    aimAtHouse(camera);
    const sceneRoots = [...scene.children];
    const hook = window.__room!;
    const placeholder = scene.getObjectByName('duck')!;
    const oldMesh = placeholder.children[0] as Mesh<BoxGeometry, MeshStandardMaterial>;
    const oldTexture = new Texture();
    oldMesh.material.map = oldTexture;
    const oldDisposals = [oldMesh.geometry, oldMesh.material, oldTexture].map((part) => vi.spyOn(part, 'dispose'));
    const pointer = (type: string, { x, y }: { x: number; y: number }) => {
      const event = new MouseEvent(type, { clientX: x, clientY: y, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      canvas.dispatchEvent(event);
    };
    pointer('pointermove', hook.screenPoint('duck')!);
    const oldHighlight = vi.spyOn(oldMesh.material, 'dispose');

    const glb = new Group();
    glb.position.set(12, -5, 7);
    glb.scale.setScalar(3);
    const nested = new Group();
    nested.position.set(8, 3, -6);
    const map = new Texture();
    const material = new MeshStandardMaterial({ map });
    const big = new Mesh(new BoxGeometry(0.6, 2, 1.1), material);
    const small = new Mesh(new BoxGeometry(0.2, 0.2, 0.2), [material]);
    small.position.y = 1;
    glb.add(nested.add(big, new Group().add(small)));
    const originalMaterialDispose = vi.spyOn(material, 'dispose');
    const modelTextureDispose = vi.spyOn(map, 'dispose');
    const bytes = Uint8Array.from(roomGlb());
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    vi.mocked(fetch).mockResolvedValueOnce(new Response(new ReadableStream<Uint8Array>({ start: (controller) => { stream = controller; } }), {
      headers: { 'Content-Length': String(bytes.length) },
    }));
    const done = hook.loadModels({ duck: '/nested.glb' });
    const progress = root.querySelector('progress')!;
    expect(root.dataset.roomReady).toBe('true');
    stream.enqueue(bytes.subarray(0, bytes.length / 4));
    await vi.waitFor(() => expect(progress.value).toBe(0.25));
    expect(progress.hidden).toBe(false);
    stream.enqueue(bytes.subarray(bytes.length / 4));
    stream.close();
    await vi.waitFor(() => expect(parseGlb).toHaveBeenCalledTimes(1));
    const [, , succeed] = parseGlb.mock.calls[0];
    succeed({ scene: glb, animations: [] });
    expect(await done).toEqual({ loaded: ['duck'], failed: [] });
    expect(progress.value).toBe(1);
    expect(progress.hidden).toBe(true);

    expect(scene.children).toEqual(sceneRoots);
    expect(oldMesh.parent).toBeNull();
    for (const dispose of [...oldDisposals, oldHighlight]) expect(dispose).toHaveBeenCalledTimes(1);
    expect(originalMaterialDispose).toHaveBeenCalledTimes(1);
    expect(modelTextureDispose).not.toHaveBeenCalled();
    expect(big.userData.roomId).toBe('duck');
    expect(small.userData.roomId).toBe('duck');
    const def = getObject('duck')!;
    const bounds = new Box3().setFromObject(placeholder, true);
    const size = bounds.getSize(new Vector3());
    expect(bounds.min.y).toBeCloseTo(def.position[1]);
    expect(bounds.getCenter(new Vector3()).x).toBeCloseTo(def.position[0]);
    expect(bounds.getCenter(new Vector3()).z).toBeCloseTo(def.position[2]);
    expect(size.y).toBeCloseTo(def.size[1]);
    size.toArray().forEach((value, index) => expect(value).toBeLessThanOrEqual(def.size[index] + 1e-8));

    const activeMaterial = big.material;
    const activeMaterialDispose = vi.spyOn(activeMaterial, 'dispose');
    expect(activeMaterial.emissiveIntensity).toBeGreaterThanOrEqual(0.75);
    pointer('pointerleave', hook.screenPoint('duck')!);
    expect(activeMaterialDispose).toHaveBeenCalledTimes(1);
    expect(big.material).not.toBe(activeMaterial);
    expect(big.material).not.toBe(material);
    expect(big.material).toBe(small.material[0]);
    expect(big.material.map).toBe(map);

    for (const { id } of ROOM_OBJECTS) {
      const point = hook.screenPoint(id);
      expect(point, id).not.toBeNull();
      expect(hook.firstHitAt(point!.x, point!.y), id).toBe(id);
    }
    const point = hook.screenPoint('duck')!;
    pointer('pointerdown', point);
    pointer('pointerup', point);
    expect(root.querySelector('#room-panel-title')?.textContent).toBe('Duckcy');
    expect(flyTo).toHaveBeenCalledExactlyOnceWith('duck');
    const finalDisposals = [big.geometry, small.geometry, big.material].map((part) => vi.spyOn(part, 'dispose'));
    cleanups.pop()!();
    for (const dispose of [...finalDisposals, modelTextureDispose]) expect(dispose).toHaveBeenCalledTimes(1);
  });

  it.each([
    { tier: 'software release', software: true, hooks: false, loads: false },
    { tier: 'hardware release', software: false, hooks: false, loads: true },
    { tier: 'software hooks', software: true, hooks: true, loads: true },
  ])('uses the automatic model policy for $tier', async ({ software, hooks, loads }) => {
    vi.stubEnv('MODE', hooks ? 'test' : 'production');
    const urls = Object.fromEntries(ROOM_OBJECTS.map(({ id }) => [id, '/models/' + id + '.glb']));
    for (const { id, model } of ROOM_OBJECTS) {
      MODEL_URLS[model] = urls[id];
      cleanups.push(() => { delete MODEL_URLS[model]; });
    }
    const load = vi.spyOn(roomLoader, 'loadModels');
    parseGlb.mockImplementation((_bytes, _path, ready) => {
      ready({ scene: new Group().add(new Mesh(new BoxGeometry(), new MeshStandardMaterial())), animations: [] });
    });
    root.insertAdjacentHTML('afterbegin', '<div id="room-loading"><progress aria-busy="true"></progress></div>');
    const progress = root.querySelector('progress')!;
    const { button, panel } = addIntroPickerUi();
    cleanups.push((await mountRoom(root, buildRoomContent(), undefined, software, undefined, blockedEffects)).dispose);
    expect(root.dataset.roomReady).toBe('true');
    button.click();
    await vi.waitFor(() => expect(panel.hidden).toBe(false));
    expect(root.querySelector('#room-panel-title')?.textContent).toBe('Duckcy');
    await load.mock.results[0]?.value;

    if (loads) {
      expect(load).toHaveBeenCalledExactlyOnceWith(ROOM_OBJECTS.map(({ id }) => id), urls, expect.any(Object));
      expect(vi.mocked(fetch).mock.calls.map(([url]) => url).sort()).toEqual(Object.values(urls).sort());
    } else {
      expect(load).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
      expect(parseGlb).not.toHaveBeenCalled();
    }
    expect(progress.hidden).toBe(true);
    expect(progress.getAttribute('aria-busy')).toBe('false');
  });

  it('loads the registered URL only after drawing the first placeholder frame', async () => {
    const model = getObject('duck')!.model;
    MODEL_URLS[model] = '/auto.glb';
    cleanups.push(() => { delete MODEL_URLS[model]; });
    hidden = true;
    cleanups.push((await mountRoom(root, {})).dispose);
    expect(fetch).not.toHaveBeenCalled();
    expect(renderer.render).not.toHaveBeenCalled();
    const glb = new Group().add(new Mesh(new BoxGeometry(), new MeshStandardMaterial()));
    parseGlb.mockImplementationOnce((_buffer, path, succeed) => {
      expect(root.dataset.roomReady).toBe('true');
      expect(path).toBe('');
      succeed({ scene: glb, animations: [] });
    });

    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    renderer.setAnimationLoop.mock.lastCall![0]!();
    const [scene] = renderer.render.mock.lastCall!;
    await vi.waitFor(() => expect(scene.getObjectByName('duck')!.children[0].children[0]).toBe(glb));
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/auto.glb', { signal: expect.any(AbortSignal) });
    expect(parseGlb).toHaveBeenCalledTimes(1);
  });

  it('preserves the placeholder on a GLB error and logs only its ID', async () => {
    history.replaceState(null, '', '/room/?room-test');
    sizeCanvas(1200, 720);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    cleanups.push((await mountRoom(root, {})).dispose);
    const [scene] = renderer.render.mock.lastCall!;
    const placeholder = scene.getObjectByName('duck')!;
    const children = [...placeholder.children];
    const hook = window.__room!;
    const done = hook.loadModels({ duck: '/secret-url.glb' });
    await vi.waitFor(() => expect(parseGlb).toHaveBeenCalledTimes(1));
    const fail = parseGlb.mock.calls[0][3];
    fail(new Error('Malformed model at /secret-url.glb'));
    fail(new Error('duplicate failure'));
    expect(await done).toEqual({ loaded: [], failed: [{ id: 'duck', reason: 'load-error' }] });
    expect(roomWarnings(warn.mock.calls)).toEqual([['duck']]);
    expect(root.dataset.roomReady).toBe('true');
    expect(scene.getObjectByName('duck')).toBe(placeholder);
    expect(placeholder.children.map(({ id }) => id)).toEqual(children.map(({ id }) => id));
    const point = hook.screenPoint('duck')!;
    expect(hook.firstHitAt(point.x, point.y)).toBe('duck');
  });

  it.each(['unsupported required extension', 'empty scene'])('keeps the placeholder for a real GLB with an %s', async (invalid) => {
    glbFixture.real = true;
    history.replaceState(null, '', '/room/?room-test');
    sizeCanvas(1200, 720);
    const extension = 'TEST_room_unknown_required';
    const asset = invalid === 'empty scene'
      ? roomGlb({ scenes: [{ nodes: [] }] })
      : roomGlb({ extensionsUsed: [extension], extensionsRequired: [extension] });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(Uint8Array.from(asset))));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    cleanups.push((await mountRoom(root, {})).dispose);
    const [scene] = renderer.render.mock.lastCall!;
    const placeholder = scene.getObjectByName('duck')!;
    const children = [...placeholder.children];
    const hook = window.__room!;

    const report = await hook.loadModels({ duck: 'https://room-test.invalid/invalid.glb' });

    if (invalid !== 'empty scene') expect.soft(warn).toHaveBeenCalledWith(expect.stringContaining(extension));
    expect.soft(report).toEqual({ loaded: [], failed: [{ id: 'duck', reason: 'model-error' }] });
    expect.soft(roomWarnings(warn.mock.calls)).toEqual([['duck']]);
    expect(scene.getObjectByName('duck')).toBe(placeholder);
    expect(placeholder.children.map(({ id }) => id)).toEqual(children.map(({ id }) => id));
    const point = hook.screenPoint('duck')!;
    expect(hook.firstHitAt(point.x, point.y)).toBe('duck');
  });

  it.each([true, false])('aborts a real hanging GLB request when the app is disposed (AbortSignal.any=%s)', async (anySignal) => {
    glbFixture.real = true;
    history.replaceState(null, '', '/room/?room-test');
    if (!anySignal) vi.stubGlobal('AbortSignal', new Proxy(AbortSignal, {
      get: (target, key, receiver) => key === 'any' ? undefined : Reflect.get(target, key, receiver),
    }));
    const start = Promise.withResolvers<Request>();
    const hanging = Promise.withResolvers<Response>();
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      request.signal.addEventListener('abort', () => hanging.reject(request.signal.reason), { once: true });
      start.resolve(request);
      return hanging.promise;
    }));
    const { dispose } = await mountRoom(root, {});
    cleanups.push(dispose);
    const [scene] = renderer.render.mock.lastCall!;
    const add = vi.spyOn(scene.getObjectByName('duck')!, 'add');
    const done = window.__room!.loadModels({ duck: `https://room-test.invalid/dispose-${anySignal}.glb` });
    const request = await start.promise;
    const complete = vi.fn();
    void done.then(complete);
    try {
      dispose();
      expect(await done).toEqual({ loaded: [], failed: [] });
      expect(complete).toHaveBeenCalledTimes(1);
      expect(add).not.toHaveBeenCalled();
      expect(request.signal.aborted).toBe(true);
    } finally {
      hanging.resolve(new Response(null, { status: 404 }));
    }
  });

  it.each(['buffer', 'image'])('preserves the placeholder and warns only the ID for an external %s URI', async (kind) => {
    glbFixture.real = true;
    history.replaceState(null, '', '/room/?room-test');
    sizeCanvas(1200, 720);
    const url = 'https://room-test.invalid/external.glb';
    const asset = kind === 'buffer'
      ? roomGlb({ buffers: [{ uri: 'external.bin', byteLength: 72 }] })
      : roomGlb({
        images: [{ uri: 'https://room-test.invalid/external.png' }],
        textures: [{ source: 0 }],
        materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
      });
    vi.stubGlobal('createImageBitmap', vi.fn());
    const fetched = vi.fn(async (input: RequestInfo | URL) => {
      if ((input instanceof Request ? input.url : String(input)) === url) return new Response(Uint8Array.from(asset));
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal('fetch', fetched);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    cleanups.push((await mountRoom(root, {})).dispose);
    const [scene] = renderer.render.mock.lastCall!;
    const placeholder = scene.getObjectByName('duck')!;
    const children = placeholder.children.map(({ id }) => id);
    const hook = window.__room!;

    expect.soft(await hook.loadModels({ duck: url })).toEqual({ loaded: [], failed: [{ id: 'duck', reason: 'external-uri' }] });
    expect.soft(fetched).toHaveBeenCalledTimes(1);
    expect.soft(roomWarnings(warn.mock.calls)).toEqual([['duck']]);
    expect(placeholder.children.map(({ id }) => id)).toEqual(children);
    const point = hook.screenPoint('duck')!;
    expect(hook.firstHitAt(point.x, point.y)).toBe('duck');
  });

  it('releases instances when swapping and when disposing the room', async () => {
    history.replaceState(null, '', '/room/?room-test');
    const { dispose } = await mountRoom(root, {});
    cleanups.push(dispose);
    const hook = window.__room!;
    const first = new InstancedMesh(new BoxGeometry(), new MeshStandardMaterial(), 1);
    const second = new InstancedMesh(new BoxGeometry(), new MeshStandardMaterial(), 1);
    const releases = [first, second].map((mesh) => {
      mesh.setMatrixAt(0, new Matrix4());
      const release = vi.fn();
      mesh.addEventListener('dispose', release);
      return release;
    });
    const load = async (mesh: InstancedMesh, url: string) => {
      parseGlb.mockImplementationOnce((_buffer, _path, accept) => accept({ scene: new Group().add(mesh), animations: [] }));
      expect(await hook.loadModels({ duck: url })).toEqual({ loaded: ['duck'], failed: [] });
    };
    await load(first, '/first.glb');
    await load(second, '/second.glb');
    expect.soft(releases[0]).toHaveBeenCalledTimes(1);
    expect.soft(releases[1]).not.toHaveBeenCalled();
    dispose();
    expect(releases[1]).toHaveBeenCalledTimes(1);
  });

  it('disposes a late GLB without replacing any object when the room is disposed during loading', async () => {
    history.replaceState(null, '', '/room/?room-test');
    root.insertAdjacentHTML('afterbegin', '<div id="room-loading"><progress hidden></progress></div>');
    const { dispose } = await mountRoom(root, {});
    cleanups.push(dispose);
    const [scene] = renderer.render.mock.lastCall!;
    const placeholder = scene.getObjectByName('duck')!;
    const add = vi.spyOn(placeholder, 'add');
    const hook = window.__room!;
    const done = hook.loadModels({ duck: '/late.glb' });
    await vi.waitFor(() => expect(parseGlb).toHaveBeenCalledTimes(1));
    const texture = new Texture();
    const mesh = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ map: texture }));
    const late = new Group().add(mesh);
    const disposals = [mesh.geometry, mesh.material, texture].map((part) => vi.spyOn(part, 'dispose'));

    dispose();
    parseGlb.mock.calls[0][2]({ scene: late, animations: [] });
    expect(await done).toEqual({ loaded: [], failed: [] });
    expect(scene.children).toHaveLength(0);
    expect(add).not.toHaveBeenCalled();
    expect(root.querySelector('progress')!.hidden).toBe(true);
    expect(window).not.toHaveProperty('__room');
    for (const release of disposals) expect(release).toHaveBeenCalledTimes(1);
  });

  it('treats the side wall in front of UTC as empty space for both the picker and the hook', async () => {
    history.replaceState(null, '', '/room/?room-test');
    document.documentElement.dataset.motionPreference = 'paused';
    const rect = sizeCanvas(1200, 720);
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    canvas.insertAdjacentHTML('afterend', '<div id="room-hover-label" hidden></div>');
    root.insertAdjacentHTML('beforeend', `
      <ul id="room-list"><li><button type="button" data-room-id="duck">Duckcy</button></li></ul>
      <aside id="room-panel" hidden><h2 id="room-panel-title" tabindex="-1"></h2>
        <button id="room-panel-close" type="button">Close</button><div id="room-panel-body"></div>
        <div id="room-panel-links"></div><div id="room-game-slot" hidden></div>
      </aside>`);
    recordFlights();
    const createScene = vi.spyOn(roomScene, 'createScene');
    cleanups.push((await mountRoom(root, buildRoomContent())).dispose);
    const parts = createScene.mock.results[0].value!;
    const [scene, camera] = renderer.render.mock.lastCall!;
    const hook = window.__room!;
    scene.updateMatrixWorld(true);
    const sendPointer = (type: string, { x, y }: { x: number; y: number }) => {
      const event = new MouseEvent(type, { clientX: x, clientY: y, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      canvas.dispatchEvent(event);
    };
    aimAtObject(scene, camera, 'exp-utc');
    const overviewPoint = hook.screenPoint('exp-utc')!;
    expect(overviewPoint).not.toBeNull();
    sendPointer('pointermove', overviewPoint);
    const label = root.querySelector<HTMLElement>('#room-hover-label')!;
    expect(label.hidden).toBe(false);

    const target = new Box3().setFromObject(scene.getObjectByName('exp-utc')!).getCenter(new Vector3());
    const blockedPose = new Vector3(HOUSE.bounds.minX - 0.5, target.y, target.z);
    aimCamera(camera, blockedPose, target);
    const centre = target.clone().project(camera);
    const blocked = { x: Math.round((centre.x + 1) * rect.width / 2), y: Math.round((1 - centre.y) * rect.height / 2) };
    const ray = new Raycaster();
    const trace = (x: number, y: number) => {
      ray.setFromCamera(new Vector2(x / rect.width * 2 - 1, 1 - y / rect.height * 2), camera);
      return ray.intersectObjects(scene.children, true)[0];
    };
    const wallHit = trace(blocked.x, blocked.y);
    expect(wallHit.point.x).toBeCloseTo(HOUSE.bounds.minX);
    expect(wallHit.object.name).toBe('experience-west');
    expect(idFromObject(wallHit.object)).toBeNull();
    const wallDepth = -wallHit.point.clone().applyMatrix4(camera.matrixWorldInverse).z;
    expect(wallDepth).toBeGreaterThan(camera.near);
    expect(wallDepth).toBeLessThan(camera.far);
    expect.soft(hook.firstHitAt(blocked.x, blocked.y)).toBeNull();
    expect(hook.screenPoint('exp-utc')).toBeNull();
    roomScene.setWallCutaway(parts, new Set(['experience-west']));
    expect(hook.firstHitAt(blocked.x, blocked.y)).toBe('exp-utc');
    roomScene.setWallCutaway(parts, new Set());
    sendPointer('pointermove', blocked);
    expect.soft(label.hidden).toBe(true);

    const clickWall = () => {
      for (const type of ['pointerdown', 'pointerup']) sendPointer(type, blocked);
    };
    clickWall();
    const panel = root.querySelector<HTMLElement>('#room-panel')!;
    expect.soft(panel.hidden).toBe(true);

    root.querySelector<HTMLButtonElement>('[data-room-id="duck"]')!.click();
    expect(panel.hidden).toBe(false);
    aimCamera(camera, blockedPose, target);
    expect(hook.firstHitAt(blocked.x, blocked.y)).toBeNull();
    clickWall();
    expect(panel.hidden).toBe(true);
  });

  it.each([
    { pose: 'reviewer pose', position: [-7.62, 0.9, 0], target: [-6.9, 0.65, 0], offAxis: false },
    { pose: 'higher and forward', position: [-7.62, 1.05, 0.22], target: [-6.9, 0.65, 0.1], offAxis: false },
    { pose: 'lower and back', position: [-7.63, 0.84, -0.27], target: [-6.9, 0.65, -0.13], offAxis: false },
    { pose: 'near-plane edge off axis', position: [-7.65, 0.8, -0.35], target: [-6.9, 0.8, -0.35], offAxis: true },
  ])('picks UTC through a near-clipped wall at the $pose', async ({ position, target, offAxis }) => {
    history.replaceState(null, '', '/room/?room-test');
    document.documentElement.dataset.motionPreference = 'paused';
    const rect = sizeCanvas(1200, 720);
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    root.insertAdjacentHTML('beforeend', `
      <aside id="room-panel" hidden><h2 id="room-panel-title" tabindex="-1"></h2>
        <button id="room-panel-close" type="button">Close</button><div id="room-panel-body"></div>
        <div id="room-panel-links"></div><div id="room-game-slot" hidden></div>
      </aside>`);
    const flyTo = recordFlights();
    const content = buildRoomContent();
    cleanups.push((await mountRoom(root, content)).dispose);
    const [scene, camera] = renderer.render.mock.lastCall!;
    aimCamera(camera, new Vector3().fromArray(position), new Vector3().fromArray(target));
    scene.updateMatrixWorld(true);
    const hook = window.__room!;
    hook.cameraPose().position.forEach((value, index) => expect(value).toBeCloseTo(position[index], 6));

    const centre = new Box3().setFromObject(scene.getObjectByName('exp-utc')!).getCenter(new Vector3()).project(camera);
    const x = Math.round((centre.x + 1) * rect.width / 2);
    const y = Math.round((1 - centre.y) * rect.height / 2);
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(x / rect.width * 2 - 1, 1 - y / rect.height * 2), camera);
    const [wallHit, propHit] = ray.intersectObjects(scene.children, true);
    expect(wallHit.point.x).toBeCloseTo(HOUSE.bounds.minX);
    expect(wallHit.object.name).toBe('experience-west');
    expect(idFromObject(wallHit.object)).toBeNull();
    expect(-wallHit.point.clone().applyMatrix4(camera.matrixWorldInverse).z).toBeLessThan(camera.near);
    if (offAxis) expect(wallHit.distance).toBeGreaterThan(camera.near);
    expect(idFromObject(propHit.object)).toBe('exp-utc');
    expect(-propHit.point.clone().applyMatrix4(camera.matrixWorldInverse).z).toBeGreaterThan(camera.near);

    expect.soft(hook.firstHitAt(x, y)).toBe('exp-utc');
    const point = hook.screenPoint('exp-utc');
    expect.soft(point).not.toBeNull();
    if (point) expect.soft(hook.firstHitAt(point.x, point.y)).toBe('exp-utc');

    for (const type of ['pointerdown', 'pointerup']) {
      const event = new MouseEvent(type, { clientX: x, clientY: y, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      canvas.dispatchEvent(event);
    }
    expect(flyTo).toHaveBeenCalledExactlyOnceWith('exp-utc');
    expect.soft(root.querySelector<HTMLElement>('#room-panel')!.hidden).toBe(false);
    expect(root.querySelector('#room-panel-title')?.textContent).toBe(content['exp-utc'].title);
  });

  it('disposes the renderer and its resources before rejecting a failed first render', async () => {
    const geometryDispose = vi.spyOn(BufferGeometry.prototype, 'dispose');
    const materialDispose = vi.spyOn(Material.prototype, 'dispose');
    const texture = new Texture();
    const textureDispose = vi.spyOn(texture, 'dispose');
    renderer.render.mockImplementationOnce((scene) => {
      const object = scene.children.find((child) => child instanceof Mesh) as Mesh<BufferGeometry, MeshStandardMaterial>;
      object.material.map = texture;
      throw new Error('first render failed');
    });

    await expect(mountRoom(root, {})).rejects.toThrow('first render failed');

    expect(root.dataset.roomReady).toBeUndefined();
    expect(geometryDispose).toHaveBeenCalled();
    expect(materialDispose).toHaveBeenCalled();
    expect(textureDispose).toHaveBeenCalledTimes(1);
    expect(renderer.dispose).toHaveBeenCalledTimes(1);
    expect(renderer.forceContextLoss).toHaveBeenCalledTimes(1);
  });

  it('releases the acquired context when the renderer constructor throws', async () => {
    renderer.construct.mockImplementationOnce(() => { throw new Error('renderer init failed'); });

    await expect(mountRoom(root, {})).rejects.toThrow('renderer init failed');

    expect(loseContext).toHaveBeenCalledTimes(1);
    expect(renderer.dispose).not.toHaveBeenCalled();
  });

  it('rejects an already-lost WebGL context before constructing the renderer', async () => {
    isContextLost.mockReturnValue(true);

    const result = mountRoom(root, {}).then((handle) => {
      cleanups.push(handle.dispose);
      return handle;
    });
    await expect(result).rejects.toThrow(/WebGL context is lost/);

    expect(renderer.construct).not.toHaveBeenCalled();
    expect(root.dataset.roomReady).toBeUndefined();
    expect(root.classList.contains('room--3d')).toBe(false);
  });

  it.each([
    ['paused', false, true],
    ['running', true, true],
    ['running', false, false],
  ] as const)('initializes and updates the rig with site preference %s and system reduction %s', async (preference, matches, initialReduced) => {
    const html = document.documentElement;
    html.dataset.motionPreference = preference;
    const media = Object.assign(new EventTarget(), { matches });
    vi.stubGlobal('matchMedia', vi.fn(() => media));
    const createRig = vi.spyOn(roomCamera, 'createCameraRig');
    cleanups.push((await mountRoom(root, {})).dispose);
    expect(createRig).toHaveBeenCalledExactlyOnceWith(expect.anything(), canvas, initialReduced);
    const rig = createRig.mock.results[0].value as roomCamera.CameraRig;
    expect(rig.controls.enableDamping).toBe(!initialReduced);

    html.dataset.motionPreference = 'running';
    media.matches = false;
    media.dispatchEvent(new Event('change'));
    await Promise.resolve();
    expect(rig.controls.enableDamping).toBe(true);

    html.dataset.motionPreference = 'paused';
    await Promise.resolve();
    expect(rig.controls.enableDamping).toBe(false);
    html.dataset.motionState = 'paused';
    await Promise.resolve();
    expect(rig.controls.enableDamping).toBe(false);

    html.dataset.motionPreference = 'running';
    await Promise.resolve();
    expect(rig.controls.enableDamping).toBe(true);
    media.matches = true;
    media.dispatchEvent(new Event('change'));
    expect(rig.controls.enableDamping).toBe(false);
    media.dispatchEvent(new Event('change'));
    expect(rig.controls.enableDamping).toBe(false);
    expect(root.dataset.roomReady).toBe('true');
  });

  it('renders through the normal entry and mounts on a fresh canvas after fallback', async () => {
    vi.resetModules();
    const { startRoom } = await import('../../src/room/main');
    const data = document.createElement('script');
    data.id = 'room-data';
    data.type = 'application/json';
    data.textContent = '{}';
    root.append(data);
    root.classList.remove('room--3d');
    cleanups.push(() => canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true })));

    await Promise.all([startRoom(), startRoom()]);
    await startRoom();
    expect(root.dataset.roomReady).toBe('true');
    expect(renderer.construct).toHaveBeenCalledTimes(1);

    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    expect(root.dataset.roomReady).toBeUndefined();
    const freshCanvas = canvas.cloneNode() as HTMLCanvasElement;
    canvas.replaceWith(freshCanvas);
    canvas = freshCanvas;
    await startRoom();
    expect(root.dataset.roomReady).toBe('true');
    expect(renderer.construct).toHaveBeenCalledTimes(2);
  });
});
