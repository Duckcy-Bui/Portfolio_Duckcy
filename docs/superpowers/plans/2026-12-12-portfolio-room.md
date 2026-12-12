# Portfolio Room (3D) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a `/room/` page, a three.js room in which every piece of information of the 2D portfolio is a clickable object, reachable from a big hero button, with the 2D site unchanged as the default entry.

**Architecture:** `room.astro` renders a server-side list of all 17 objects (the always-present accessible and no-WebGL fallback) plus the allow-listed panel content as one JSON block. A tiny entry module decides by capability whether to `import()` the three.js app (own lazy chunk). Objects are placeholder shapes built in code; a GLB with the same id replaces its placeholder when present, so the frame ships before any Meshy model exists.

**Tech Stack:** Astro 7.4.13 (static), TypeScript, three 0.187.0 + `three/examples/jsm` (GLTFLoader, MeshoptDecoder, OrbitControls), Vitest (jsdom), Playwright (software WebGL), Node 24.

**Spec:** `docs/superpowers/specs/2026-12-12-portfolio-room-design.md` (Vietnamese). Repo `~/work/portfolio-room`, branch `feat/room`. Facts survey of the repo: `/tmp/claude-1000/-home-duckcy-cty/eaa1ae79-a12f-48a7-b5c2-0c6bbac5ae4e/scratchpad/portfolio-facts.md` (controller copy; the plan states every fact a task needs).

## Global Constraints

- Stack unchanged: Astro 7.4.13, TypeScript, Node 24 (`engines >=24 <25`), `output: 'static'`, `trailingSlash: 'always'`, GitHub Pages (no headers). `three` and `@types/three` are already installed and pinned at `0.187.0` (commit c02a126); exact pins, no carets. No other new runtime dependency. No `@gltf-transform/*` in `package.json` (audit stays at 5 findings); the asset script calls `npx --yes @gltf-transform/cli@4.5.1`.
- The 2D pages are NOT edited (exceptions: the hero button, one `internalPaths` entry in `chatbot.ts`, the exported theme setter in `site.ts`). A small content drift between a panel and its 2D page is accepted; every panel has a "Xem bản 2D" link.
- Privacy: scene, panels, HTML and room-only JS never contain `dateOfBirth`, `location` (of the profile), `phone`, `telephone` or their values. Browser code of the room never imports `src/data/portfolio.ts`: panel content is built at build time in Astro frontmatter from an allow-list and embedded as one `<script type="application/json" id="room-data">`. `experiences[].location` (workplace) is allowed. The shared chatbot bundle already contains the profile; out of scope.
- No runtime call to any outside service from the room code (except the existing chatbot proxy through the existing chatbot).
- Motion: no camera flights and no auto-rotation when `matchMedia('(prefers-reduced-motion: reduce)').matches` or `document.documentElement.dataset.motionPreference === 'paused'`. Do NOT use `data-effects-paused` for this (it also turns on while any `dialog[open]`, a hidden tab or the game is open). Objects stay clickable in reduced motion.
- Themes: `dark | light | forest | ocean | sunset`, stored in `localStorage['portfolio-theme']`, `html[data-theme]` is the source of truth, event `portfolio:themechange` is dispatched on `document` (detail `{theme}` may be missing: always read `dataset.theme`).
- Panels are a non-modal `<aside>`, never `<dialog>` (an open dialog pauses effects and a top-layer dialog would paint over the game). Fixed layers: header z 20, chatbot FAB 9999 (bottom/right 24 px, 20 px on mobile), game root 10000. Panel z-index 30 and it must leave room for the FAB.
- Keyboard: the room listens to keys only while the canvas has focus (typing in the chatbot never moves the camera).
- Budgets (proposed, adjust after measuring): each model <= 8,000 triangles, texture <= 1024 px, total `*.glb` in `dist` <= 8 MB; lazy three.js JS <= 250 KB gzip; low-end profile (`hardwareConcurrency <= 4` or `deviceMemory <= 4`): pixelRatio <= 1.5 and shadows off; `saveData` or `prefers-reduced-data: reduce` or no WebGL: list only, three.js never downloaded. Lighthouse `/room/`: accessibility >= 95, performance >= 75; the 2D pages keep their gates (performance >= 90).
- Copy: UI strings in English (the site is English), except the hero button label "Take a tour of Hai Duc's room" and the exact label strings listed in Task 1. Comments in code: Vietnamese. Commit messages: short Vietnamese, ending with the line `Claude-Session: https://claude.ai/code/session_016mfEaaL2dXSjf1zTzjQW64`.
- Release: everything stays on `feat/room`. Never push, never merge into `main` (auto-deploys duckcy.me) without Đức's explicit yes.
- Environment: run from `~/work/portfolio-room`. Unit: `npm test`. Types: `npm run check`. E2E needs `npm run build` first and `export PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/home/duckcy-cty/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome` (Playwright 1.63 expects revision 1243, which is not installed). The sandbox may have no network: never run `npm install`. Never print or open `.env` or credential files.

## Review Focus

1. A private value (phone, date of birth, profile location) reaches `dist/room/index.html` or a room-only JS chunk: pinned in Task 1 (content test) and Task 9 (verify scan).
2. A visitor without WebGL, with `saveData`, or with JavaScript off still gets every object as a labelled link/button and the "Xem bản 2D" links: Tasks 3 and 10.
3. Typing in the chatbot input or pressing arrows elsewhere moves the camera or steals focus: Task 5.
4. Opening the game from the arcade panel leaves the panel, focus or render loop broken (panel is non-modal, loop pauses while `body.cr-game-open`): Task 5.
5. A GLB that 404s, is corrupt or times out must degrade that single object to its placeholder, never blank the scene; WebGL context loss falls back to the list: Task 6.

---

### Task 1: Registry, panel content and privacy allow-list

**Files:**
- Create: `src/room/types.ts`, `src/room/registry.ts`, `src/room/content.ts`
- Modify: `vitest.config.js` (add `tests/room/**/*.test.ts` to `include`)
- Test: `tests/room/registry.test.ts`, `tests/room/content.test.ts`

**Interfaces:**
- Produces (`types.ts`): `type ThemeKey = 'dark'|'light'|'forest'|'ocean'|'sunset'`; `type SourceRef = 'profile'|'about'|'cv'|'contact'|'certificate'|'game'|'theme'|\`skills:${string}\`|\`project:${string}\`|\`experience:${number}\``; `interface PanelLink { label: string; href: string; external?: boolean }`; `interface PanelContent { id: string; title: string; subtitle?: string; paragraphs: string[]; tags?: string[]; links: PanelLink[]; twoDHref: string; twoDLabel: string }` (`twoDLabel` is the text "Xem bản 2D" for every panel); `interface PlaceholderSpec { shape: 'box'|'cylinder'|'cone'|'sphere'|'tower'|'duck'; color: string }`; `interface RoomObjectDef { id: string; label: string; kind: 'duck'|'prop'|'theme'|'game'; sourceRef: SourceRef; model: string; placeholder: PlaceholderSpec; position: [number, number, number]; rotationY: number; size: [number, number, number] }` (metres, y up, floor at y=0; `model` is the GLB basename, equal to `id`).
- Produces (`registry.ts`): `export const ROOM_OBJECTS: readonly RoomObjectDef[]` (the 17 below, in the order shown) and `export function getObject(id: string): RoomObjectDef | undefined`. No import of `portfolio.ts` here (client-safe).
- Produces (`content.ts`, server-only, imports `../data/portfolio`): `export function buildRoomContent(): Record<string, PanelContent>`: one entry per registry id, built from allow-listed fields only. Never imported by browser code.

The 17 ids and labels (authoritative; the Meshy prompt sheet ids are reconciled to these): `duck` "Duckcy", `bookshelf` "About me", `skill-devops` "DevOps skills", `skill-languages` "Languages & frameworks", `skill-data` "Data & storage", `skill-practices` "Engineering practices", `project-sblt-cup` "SBLT CUP", `project-classes369` "Classes369", `project-investor-ai` "Investor AI", `exp-nestscale` "NestScale", `exp-utc` "UTC", `exp-sfit` "SFIT Club", `certificate` "Certificate", `contact` "Contact", `cv` "Download CV", `arcade` "Cloud Rescue", `theme-lamp` "Change theme". sourceRefs: duck `profile`; bookshelf `about`; skills `skills:devops|backend|data|practices`; projects `project:<slug>`; experiences `experience:0|1|2`; certificate `certificate`; contact `contact`; cv `cv`; arcade `game`; theme-lamp `theme`. Lay the room out on a 6 m x 6 m floor, duck centred, objects around the walls without overlaps (positions are yours to choose; a test checks no two footprints overlap and all lie inside the floor).

**Allow-list per sourceRef** (anything else is a bug): `profile`: name, brand, role, summary, strengths, github, linkedin, facebook, email; `about`: summary, objective, university, major, educationPeriod; `skills:<id>`: group name, description, item names; `project:<slug>`: name, category, summary, role, period, stack, github; `experience:<i>`: organization, role, period, category, description, location; `certificate`: title, issuer, issued, description, skills, url; `cv`: `profile.cv`; `contact`: email, github, linkedin, facebook; `game`: static copy; `theme`: the five theme labels. `twoDHref`: profile `/`, about `/about/`, skills `/skills/`, projects `/projects/<slug>/`, experience `/experience/`, certificate `/certificate/`, contact `/contact/`, cv `/`, game `/`, theme `/`.

- [ ] **Step 1: Write failing tests.** `registry.test.ts`: 17 unique ids; every `model === id`; every id has a `PlaceholderSpec`; footprints (`position` ± `size/2` on x,z) inside the 6x6 floor and pairwise non-overlapping; `getObject('duck')?.kind === 'duck'`; every 2D item is covered (4 skill groups from `skillGroups`, 3 `projects`, 3 `experiences`, the `certificates[0]`, plus about/contact/cv/game/theme/profile) by iterating `portfolio.ts` data and asserting a registry entry exists for each. `content.test.ts`: `buildRoomContent()` has exactly the registry ids; every `twoDHref` starts with `/`; every project/skill/experience panel text comes from the data (e.g. the project panel contains `projects[0].name`); **privacy:** `JSON.stringify(buildRoomContent())` contains none of the values of `profile.phone`, `profile.telephone`, `profile.dateOfBirth`, `profile.location` (read the values from `profile` inside the test, never print them), and no key named `dateOfBirth|location|phone|telephone` appears at any depth except `experience` panels' `location`; no `src/room/**/*.ts` file except `content.ts` contains the string `data/portfolio` (read the files with `fs`).
- [ ] **Step 2: Run** `npx vitest --run tests/room` and confirm both files fail (modules missing).
- [ ] **Step 3: Implement** `types.ts`, `registry.ts`, `content.ts` and the vitest `include` change. `buildRoomContent` constructs a fresh object from picked fields, never spreads a source object.
- [ ] **Step 4: Run** `npx vitest --run tests/room && npm run check`. Expected: pass.
- [ ] **Step 5: Commit** `room: registry 17 đồ vật và nội dung khung thông tin theo allow-list`.

### Task 2: Theme setter, theme scene and motion helper

**Files:**
- Modify: `src/scripts/site.ts` (export a setter)
- Create: `src/room/theme-scene.ts`, `src/room/motion.ts`
- Test: `tests/site/theme-setter.test.ts`, `tests/room/theme-scene.test.ts`, `tests/room/motion.test.ts`

**Interfaces:**
- Produces (`site.ts`): `export function setTheme(value: ThemeKeyLike): void` where the argument is one of the five keys; it applies exactly like a header theme-picker click (calls the closure `applyTheme`, writes `localStorage['portfolio-theme']` through `writeStorage`) and does nothing before `initSite()` has run. Implementation hint: a module-level `let themeSetter: ((v: string) => void) | null` assigned inside `initSite` and cleared by its cleanup; `setTheme` calls it then `writeStorage`. No focus change.
- Produces (`theme-scene.ts`): `export interface ThemeScene { sky: string; fog: string; ambient: { color: string; intensity: number }; key: { color: string; intensity: number; direction: [number, number, number] }; windowGlow: string; floor: string; wall: string }` and `export function themeScene(theme: string): ThemeScene` (unknown → `dark`). Base the colours on the site palette (`--bg`, `--accent`): dark #05070f/#f7d154, light #f0f2f8/#d4a800, forest #0a1a0f/#4ade80, ocean #020b18/#22d3ee, sunset #0f0a05/#f97316; light theme has a brighter key light, the others dimmer with the accent as `windowGlow`.
- Produces (`motion.ts`): `export function motionReduced(doc?: Document, win?: Window): boolean` (the Global Constraints rule), `export function onMotionChange(cb: (reduced: boolean) => void, doc?: Document, win?: Window): () => void` (MutationObserver on `html` attributes `data-motion-preference` and `data-motion-state` plus `matchMedia` `change`; returns a cleanup).

- [ ] **Step 1: Failing tests.** `theme-setter.test.ts` (style of `tests/site/interactions.test.ts`): after `initSite()`, `setTheme('forest')` sets `html[data-theme]`, `body.theme-forest`, writes `localStorage['portfolio-theme'] === 'forest'`, fires `portfolio:themechange` once, and does not move focus; before `initSite` it is a no-op; unknown value falls back to dark exactly as the header does. `theme-scene.test.ts`: all five keys return distinct `sky`; unknown key equals dark; every colour is a `#rrggbb` string; light theme key intensity is greater than dark. `motion.test.ts`: reduced when matchMedia says so; reduced when `dataset.motionPreference==='paused'`; NOT reduced when only `data-effects-paused` is set; `onMotionChange` fires on attribute change and cleanup stops it.
- [ ] **Step 2: Run** `npx vitest --run tests/site/theme-setter.test.ts tests/room` and confirm failure.
- [ ] **Step 3: Implement** the three files as specified; keep the existing `initSite` behaviour byte-identical for current tests.
- [ ] **Step 4: Run** `npm test && npm run check`. Expected: all pass (existing suites untouched).
- [ ] **Step 5: Commit** `room: xuất setTheme, theme-scene và motion helper`.

### Task 3: Page shell, capability gate, list fallback

**Files:**
- Create: `src/pages/room.astro`, `src/room/gate.ts`, `src/room/main.ts`, `src/styles/room.css`
- Modify: `src/scripts/chatbot.ts` (add `'/room/'` to `internalPaths`, one line)
- Test: `tests/room/gate.test.ts`, `tests/e2e/room-fallback.spec.ts`

**Interfaces:**
- Produces (`gate.ts`): `export interface Env { hasWebGL: boolean; saveData: boolean; reducedData: boolean }`; `export function decideMode(env: Env): 'three' | 'list'` (`three` only when WebGL and neither flag); `export function detectEnv(win?: Window): Env` (WebGL probe via a throw-away canvas `getContext('webgl2') || getContext('webgl')`; `navigator.connection?.saveData`; `matchMedia('(prefers-reduced-data: reduce)')`); `export interface Quality { pixelRatioMax: number; shadows: boolean }`; `export function qualityProfile(hw: { hardwareConcurrency?: number; deviceMemory?: number }): Quality` (low-end: 1.5 and false; else 2 and true).
- Produces (`main.ts`): `export async function startRoom(): Promise<void>`: reads env, `decideMode`; for `'three'` adds class `room--3d` to `#room-root` and does `const { mountRoom } = await import('./app'); await mountRoom(root, data)` in try/catch (any error removes `room--3d`, leaving the list); `data` is the parsed `#room-data` JSON (`Record<string, PanelContent>`). `app.ts` is created in Task 4 with `export async function mountRoom(root: HTMLElement, content: Record<string, PanelContent>): Promise<{ dispose(): void }>`; until then add a stub that throws so the fallback path is exercised.
- `room.astro`: `SiteLayout` with `title="Room tour"`, description, no `noindex`; one `<h1>` ("Hai Duc's room"); `#room-root` containing: `<canvas id="room-canvas" tabindex="0" aria-hidden="true">` wrapper `#room-stage` (hidden until 3D mode), a loading element `#room-loading` with a `<progress>` and a visible "Back to the 2D site" link, `<ul id="room-list">` with one `<li>` per registry object holding a `<button data-room-id="<id>">label</button>` and, next to it, an `<a href="<twoDHref>">Xem bản 2D</a>`; the panel markup `<aside id="room-panel" hidden aria-live="polite">` with title, body, links, close button; static `<GameLaunch />` placed inside a `<div id="room-game-slot" hidden>` within the panel; `<script type="application/json" id="room-data" set:html={JSON.stringify(buildRoomContent())}>` (escape `<` as `<`); `<noscript>` text pointing to the 2D pages. In list mode (no `room--3d`) the list is visible and the buttons open the same panel with the content (so list mode still shows the information). In 3D mode the list is visually hidden but focusable and reveals itself on focus. Add the page script `import { startRoom } from '../room/main'; startRoom();`. `room.css` holds all room styles (import it in the page).

- [ ] **Step 1: Failing tests.** `gate.test.ts`: `decideMode` table (webgl+no flags → three; no webgl → list; saveData → list; reducedData → list); `detectEnv` with stubbed canvas/matchMedia/navigator; `qualityProfile({hardwareConcurrency:4})` and `({deviceMemory:2})` low-end, `({hardwareConcurrency:8,deviceMemory:8})` high, `({})` high. `room-fallback.spec.ts` (Playwright, after `npm run build`; stub WebGL off with `page.addInitScript` overriding `HTMLCanvasElement.prototype.getContext` to return null): `/room/` renders one `h1`, 17 list items, every item has a "Xem bản 2D" link whose `href` resolves (HTTP 200), clicking a list button opens `#room-panel` with the right title and a 2D link, no request for any `three`-looking chunk (assert no response URL contains `/_astro/` file whose body includes `WebGLRenderer`), no `pageerror`. Also a JS-disabled context: the list and links are present. Run Axe (serious/critical) on both.
- [ ] **Step 2: Run** unit (`npx vitest --run tests/room/gate.test.ts`) and confirm fail.
- [ ] **Step 3: Implement** the files above. The stub `app.ts` throws so list mode is what ships at this stage.
- [ ] **Step 4: Run** `npm test && npm run check && npm run build && npx playwright test tests/e2e/room-fallback.spec.ts`. Expected: pass; also run `npm run verify` (must still pass: `/room/` is not in `REQUIRED_ROUTES`, do NOT add it there, the nav `aria-current` check would fail).
- [ ] **Step 5: Commit** `room: trang /room/, cổng WebGL và danh sách dự phòng`.

### Task 4: Scene, placeholders, camera, render loop

**Files:**
- Create: `src/room/app.ts` (replaces the stub), `src/room/scene.ts`, `src/room/placeholders.ts`, `src/room/camera.ts`
- Test: `tests/room/camera.test.ts`, `tests/room/placeholders.test.ts`, `tests/e2e/room-3d.spec.ts` (first cases)

**Interfaces:**
- Consumes: `ROOM_OBJECTS`, `themeScene`, `ThemeScene`, `qualityProfile`, `motionReduced`/`onMotionChange`.
- Produces (`placeholders.ts`): `export function makePlaceholder(def: RoomObjectDef): THREE.Group` (a recognisable low-poly shape within `def.size`, colour from `def.placeholder.color`, pivot at base centre, `userData.roomId = def.id`, all meshes sharing that userData so picking can find the id).
- Produces (`camera.ts`): `export function ease(t: number): number` (0→0, 1→1, monotonic); `export function flightTarget(def: RoomObjectDef): { position: [number,number,number]; target: [number,number,number] }` (camera stops about 1.6 x the larger footprint dimension away, looking at the object's mid-height, inside the room limits); `export interface CameraRig { flyTo(id: string | null): Promise<void>; setReduced(v: boolean): void; dispose(): void; controls: OrbitControls }`; `export function createCameraRig(camera, domElement, reduced: boolean): CameraRig`. Controls: `OrbitControls` with damping, `zoomToCursor`, min/max distance and polar limits, `listenToKeyEvents` bound to the canvas element only (keys work only while the canvas has focus). `flyTo(null)` returns to the overview pose. When reduced, `flyTo` snaps without animation.
- Produces (`scene.ts`): `export function createScene(opts: { quality: Quality; theme: ThemeScene }): { scene; camera; renderer-config...}` and `export function applyThemeScene(parts, theme: ThemeScene): void`; floor, walls, rug, window frame built from primitives (not credits). The window object is the `theme-lamp` placeholder with an emissive glow pane showing `windowGlow`.
- Produces (`app.ts`): `export async function mountRoom(root, content): Promise<{ dispose(): void }>`: builds renderer (`antialias` off on low-end, `setPixelRatio(min(devicePixelRatio, quality.pixelRatioMax))`, shadows per quality), adds a placeholder per registry object, starts the loop, sets `data-room-ready="true"` on `#room-root` after the first frame, listens to `portfolio:themechange` (read `dataset.theme`) and re-applies the theme scene, handles `webglcontextlost` by removing `room--3d` and disposing (list mode), pauses the loop while `document.hidden`, while `body.classList.contains('cr-game-open')`, and resumes after; the loop uses `renderer.setAnimationLoop`. `dispose()` releases geometries, materials, textures and listeners.

- [ ] **Step 1: Failing tests.** `camera.test.ts`: `ease` endpoints and monotonicity (sampled); `flightTarget` for every registry object keeps the camera inside the 6x6 room and above floor, and is not closer than 0.8 m to the target. `placeholders.test.ts` (jsdom, no renderer needed, three geometry works without WebGL): every registry object gives a group whose bounding box fits within `size` ± 5% and whose pivot is at the base (`box.min.y` ≈ 0), and every mesh carries `userData.roomId`. e2e first cases in `room-3d.spec.ts`: launch Chromium with software GL via `test.use({ launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'], executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } })` (verify this merges with the config; adapt if it does not): `/room/` reaches `#room-root[data-room-ready="true"]`, canvas is non-blank (sample pixels via `page.evaluate` readback with `preserveDrawingBuffer` not required: use a screenshot of the canvas and assert it has more than 3 distinct colours), switching theme through `localStorage` + the header theme picker changes the canvas background colour, and with `data-room-ready` the 2D list is still in the DOM.
- [ ] **Step 2: Run** the unit tests, confirm fail.
- [ ] **Step 3: Implement** the four files. Keep three.js imports only in files reachable from `app.ts` (never from `main.ts`, `gate.ts`, `content.ts`).
- [ ] **Step 4: Run** `npm test && npm run check && npm run build && npx playwright test tests/e2e/room-3d.spec.ts tests/e2e/room-fallback.spec.ts`. Expected pass. Check `dist` has a separate chunk containing `WebGLRenderer` and that no other page's HTML references it.
- [ ] **Step 5: Commit** `room: cảnh three.js, đồ vật giữ chỗ, camera quỹ đạo`.

### Task 5: Picking, panel, chat button, game panel, keyboard

**Files:**
- Create: `src/room/picking.ts`, `src/room/panel.ts`, `src/room/a11y.ts`
- Modify: `src/room/app.ts`, `src/room/scene.ts`
- Test: `tests/room/panel.test.ts`, `tests/room/picking.test.ts`, `tests/e2e/room-3d.spec.ts` (more cases)

**Interfaces:**
- Produces (`picking.ts`): `export function createPicker(opts: { canvas: HTMLCanvasElement; camera; roots: THREE.Object3D[]; onHover(id: string|null): void; onSelect(id: string): void }): { dispose(): void }` raycasting on `pointermove` and a click without drag (a pointerup within 5 px and 250 ms of pointerdown); on touch, a tap selects. `export function idFromObject(o: THREE.Object3D): string | null` (walks parents for `userData.roomId`).
- Produces (`panel.ts`): `export function createPanel(root: HTMLElement, content: Record<string, PanelContent>, hooks: { onClose(): void }): { open(id: string): void; close(): void; isOpen(): boolean }` filling `#room-panel` (title, subtitle, paragraphs, tags, links with `target=_blank rel=noopener` for external, the "Xem bản 2D" link, a close button), moving focus to the panel heading on open and back to the invoking element on close, closing on Esc. Extras by object kind: `duck` shows a "Chat" button whose click does `document.getElementById('chatbot-fab')?.click()`; `game` reveals `#room-game-slot` (the static `<GameLaunch />`); `theme` shows five buttons calling `setTheme(key)` from `site.ts` (this is the lamp/window switch).
- Produces (`a11y.ts`): `export function bindList(list: HTMLElement, hooks: { onActivate(id: string): void; onFocus(id: string): void; onBlur(): void }): () => void` wiring the server-rendered `#room-list` buttons (Tab order, Enter/Space activate, focus highlights the matching object).
- `app.ts` wiring: select/activate → `panel.open(id)` + `rig.flyTo(id)`; Esc, close button, or click on empty space → `panel.close()` + `rig.flyTo(null)`; hover/focus → emissive highlight on the object (restore the original emissive on leave; do not mutate shared materials: clone per object) and show a small label element; opening the game (`click` on `.cr-cta`) leaves the panel as is (it sits inside inert `<main>` under the game root), the render loop is already paused by Task 4 while `body.cr-game-open`; after the game closes the loop resumes and focus returns to the `.cr-cta`. The panel is positioned right on desktop, a bottom sheet on viewports <= 720 px, and leaves 96 px clear of the chatbot FAB corner.

- [ ] **Step 1: Failing tests.** `panel.test.ts` (jsdom): opening each registry id renders its title and a 2D link equal to `twoDHref`; external links have `rel="noopener"`; Esc closes and calls `onClose`; focus returns to the opener; the duck panel's Chat button clicks a stub `#chatbot-fab` once; the arcade panel unhides `#room-game-slot`; the theme panel calls `setTheme` with each key (mock the import). `picking.test.ts`: `idFromObject` finds the id through nested groups; a pointerdown/up pair moving more than 5 px does not select; a short stationary one does (pass a fake raycast function through an optional `raycast` option so no WebGL is needed). e2e (software GL): click each of the 17 objects by projecting its position to screen coordinates exposed through `window.__room.screenPoint(id)` (a test hook defined only when `location.search` contains `room-test`, never in production code paths otherwise) and assert the panel title; Tab through the list → Enter opens the same panel; Esc closes; with `reducedMotion: 'reduce'` the camera snaps (no flight) and objects still open panels; focus the chatbot input after opening the chat and press ArrowLeft/WASD: the camera pose does not change (`window.__room.cameraPose()` hook as above); clicking Play Game on the arcade panel hides nothing important and `body.cr-game-open` pauses the loop (`window.__room.frames()` stops increasing) and resumes after the game closes.
- [ ] **Step 2: Run** unit tests, confirm fail.
- [ ] **Step 3: Implement** the files and wiring.
- [ ] **Step 4: Run** `npm test && npm run check && npm run build && npx playwright test tests/e2e/room-3d.spec.ts tests/e2e/room-fallback.spec.ts tests/e2e/chat-game.spec.ts`. Expected pass.
- [ ] **Step 5: Commit** `room: bấm đồ vật mở khung thông tin, nút Chat, game, bàn phím`.

### Task 6: GLB loader, models by id, progress, degradation

**Files:**
- Create: `src/room/loader.ts`, `src/room/models.ts`
- Modify: `src/room/app.ts`
- Test: `tests/room/loader.test.ts`

**Interfaces:**
- Produces (`models.ts`): `export const MODEL_URLS: Record<string, string>` built with `import.meta.glob('./models/*.glb', { query: '?url', import: 'default', eager: true })` keyed by basename (so GLBs live in `src/room/models/` and Vite emits hashed names into `dist/_astro/`; this replaces the spec's `public/room/` so cache-safe hashing works on GitHub Pages; the folder starts empty with a `.gitkeep`).
- Produces (`loader.ts`): `export interface LoadReport { loaded: string[]; failed: { id: string; reason: string }[] }`; `export async function loadModels(ids: string[], urls: Record<string,string>, hooks: { onProgress(fraction: number): void; onModel(id: string, root: THREE.Group, clips: THREE.AnimationClip[]): void; loader?: LoaderLike; timeoutMs?: number }): Promise<LoadReport>` (default `timeoutMs` 15000 per file; `GLTFLoader` with `MeshoptDecoder`; progress is the sum of loaded bytes over the sum of totals, monotonic, ends at 1; ids with no URL are skipped, not failed; one failure never rejects the whole call). `LoaderLike` is the minimal `load(url, onLoad, onProgress, onError)` shape so tests inject a fake.
- `app.ts`: after the first placeholder frame, call `loadModels`; on `onModel` swap the placeholder for the GLB (normalise to `def.size`: scale to fit, pivot at the base, set `userData.roomId` on every mesh, clone materials), remove the placeholder; show progress in `#room-loading` and hide it at 1. Failures keep that placeholder and are reported once to `console.warn` with the id only.

- [ ] **Step 1: Failing tests.** With a fake loader: ids without URL are skipped; one id that errors and one that never answers (fake timers, short `timeoutMs`) both end in `failed` while a third loads and `onModel` fires once; progress is monotonic and reaches 1; empty `urls` returns immediately with `loaded: []` and progress 1.
- [ ] **Step 2: Run** `npx vitest --run tests/room/loader.test.ts`, confirm fail.
- [ ] **Step 3: Implement** `models.ts`, `loader.ts` and the swap in `app.ts`.
- [ ] **Step 4: Run** `npm test && npm run check && npm run build`; add one e2e case that routes a `.glb` request to 404 using a temporary GLB URL injected through `window.__room` test hook and asserts the scene still reaches `data-room-ready` with the placeholder in place. Expected pass.
- [ ] **Step 5: Commit** `room: nạp GLB theo id, tiến trình, rơi về hình giữ chỗ`.

### Task 7: Duck states

**Files:**
- Create: `src/room/duck.ts`
- Modify: `src/room/app.ts`
- Test: `tests/room/duck.test.ts`

**Interfaces:**
- Produces: `export type DuckState = 'idle' | 'wave' | 'think'`; `export type DuckEvent = { type: 'click' } | { type: 'waveDone' } | { type: 'chatBusy'; busy: boolean }`; `export function nextDuckState(state: DuckState, ev: DuckEvent): DuckState` (click from idle → wave, from think stays think, wave→idle on `waveDone`; `chatBusy:true` → think from any state; `chatBusy:false` from think → idle); `export function pickClip(clips: { name: string }[], state: DuckState): { name: string } | null` (case-insensitive match on `idle`, `wave`, `think`/`thinking`; unknown → null); `export function createDuckController(group: THREE.Group, clips: THREE.AnimationClip[], reduced: () => boolean): { send(ev: DuckEvent): void; update(dt: number): void; dispose(): void }` (uses `AnimationMixer` when clips exist; otherwise a procedural bob (idle), a short head/body turn (wave) and a slow tilt (think), all disabled when `reduced()`).
- `app.ts`: clicking the duck sends `click`; a `MutationObserver` on `.chatbot-messages` (`attributeFilter: ['aria-busy']`) sends `chatBusy` from `getAttribute('aria-busy') === 'true'`; `waveDone` fires when the wave ends (clip finished or 1.2 s procedural).

- [ ] **Step 1: Failing tests.** Full transition table for `nextDuckState`; `pickClip` with `['Idle','Wave','Thinking']`, with missing names, with `[]`; controller on a plain group with no clips: `send({type:'click'})` then advancing `update` 1.3 s returns to idle; `reduced()` true leaves the group transform unchanged.
- [ ] **Step 2: Run**, confirm fail. **Step 3: Implement. Step 4: Run** `npm test && npm run check`. **Step 5: Commit** `room: máy trạng thái hoạt hình vịt (chờ, vẫy, ngẫm nghĩ)`.

### Task 8: Hero button

**Files:**
- Modify: `src/components/LegacyHero.astro`, `src/styles/hero.css`
- Test: `tests/e2e/hero.spec.ts` (extend), `tests/e2e/site.spec.ts` (only if a count changes)

**Interfaces:** a new anchor `<a class="btn primary room-cta" href="/room/">Take a tour of Hai Duc's room</a>` as a sibling of `.cta-group` inside `.hero-copy` (not inside it, not before it), larger than the other buttons (taller, full width of the copy column). Desktop (`.hero-copy` is a flex column): `order: 3` (after the code card at 1 and the CTA group at 2). At `max-width: 980px` `.hero-copy` is `display: contents`: `order: 1` and it comes after `.cta-group` in DOM order so it lands between the CTA group and the portrait.

- [ ] **Step 1: Failing e2e.** Extend `hero.spec.ts`: the link is visible with the exact accessible name, on desktop it is below `.cta-group` and does not change the `['cv','contact','game']` reading order or the CV-below-code-card rule; at 390x844 (reduced motion) it is below `.cta-group`, above `.hero-visual`, `.cta-group` still ends above y=844 and its top is still < `.hero-intro` bottom + 32, "Play Game" is still below "Let's Connect"; clicking it navigates to `/room/`; the link is focusable and keeps the 2D site as default entry (home page has no three.js request).
- [ ] **Step 2: Run** `npm run build && npx playwright test tests/e2e/hero.spec.ts`, confirm the new cases fail. **Step 3: Implement.** **Step 4: Run** the same plus `npx playwright test tests/e2e/site.spec.ts tests/e2e/features.spec.ts` and `npm test`. **Step 5: Commit** `trang chủ: nút "Take a tour of Hai Duc's room"`.

### Task 9: verify-site and Lighthouse gates

**Files:**
- Modify: `scripts/verify-site.mjs`, `scripts/lighthouse-check.mjs`, `README.md` (route list note)
- Create: `scripts/room-checks.mjs` (pure helpers exported for tests)
- Test: `tests/site/room-checks.test.ts`

**Interfaces:**
- Produces (`room-checks.mjs`): `export function jsReach(distDir: string, htmlRoute: string, readFile): Set<string>` (script `src` and `modulepreload` hrefs of the page, then static `from"./x.js"`/`import"./x.js"` and dynamic `import("./x.js")` references recursively; relative and `/_astro/` absolute forms); `export function roomOnlyFiles(reachByRoute: Map<string, Set<string>>): Set<string>` (reach of `/room/` minus the union of every other route); `export function findPrivate(texts: string[], values: string[]): string[]` (returns which private values occur, never the values themselves, only their indexes/names); `export function glbBudget(files: {path: string; bytes: number}[], opts: { total: number }): string[]` (violations); `export function gzipBytes(buf: Buffer): number`.
- `verify-site.mjs`: after the page loop add (a) three.js check: no JS file reachable from any route other than `/room/` contains `WebGLRenderer`; (b) privacy check: read `profile.phone`, `telephone`, `dateOfBirth`, `location` by importing `../src/data/portfolio.ts` (Node 24 strips types; confirmed working) and assert none occurs in `dist/room/index.html` or in any room-only JS file (report names only, never print values); (c) budgets: total `*.glb` under `dist` <= 8 MB, lazy three chunk(s) gzip <= 250 KB (sum of room-only JS). `/room/` stays OUT of `REQUIRED_ROUTES`; add a separate assertion that `dist/room/index.html` exists, canonical is `https://duckcy.me/room/` and it is in the sitemap.
- `lighthouse-check.mjs`: add `['room', '/room/']`; make the pass thresholds per page (`home`/`projects` unchanged at performance 90 and accessibility 95; `room` performance 75 and accessibility 95), keeping the dist-digest check.

- [ ] **Step 1: Failing tests** with fixture dist trees written to a temp dir: reach follows static and dynamic imports; `roomOnlyFiles` excludes a shared chunk; a room-only chunk containing a fake private value is reported by index; a three-looking string in a shared chunk is reported; `glbBudget` flags 9 MB total.
- [ ] **Step 2: Run**, confirm fail. **Step 3: Implement.** **Step 4: Run** `npm test && npm run build && npm run verify && PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=... npm run test:performance` (Lighthouse needs the Chromium path; if it cannot run in the sandbox, report that instead of skipping silently). **Step 5: Commit** `verify: kiểm gói three.js, chuỗi riêng tư, ngân sách; Lighthouse cho /room/`.

### Task 10: Room e2e suite and accessibility pass

**Files:**
- Modify: `tests/e2e/room-3d.spec.ts`, `tests/e2e/room-fallback.spec.ts`
- Possibly modify any room file to fix what the suite finds

**Interfaces:** consumes everything above. Cases (both Playwright projects, desktop and Pixel 7, software GL): load and ready within 15 s; each object opens the right panel (title and 2D link); panel position: bottom sheet at 390 px wide, right side on desktop, FAB not covered (the FAB's bounding box does not intersect the panel's); keyboard-only path (Tab → Enter → Esc, focus returns); `reducedMotion` and `portfolio-motion=paused` both snap the camera; no-WebGL, `saveData` (`navigator.connection.saveData` override) and `prefers-reduced-data` all give list-only with no three chunk requested; theme change from the header updates the scene and persists; the lamp panel changes theme and writes `portfolio-theme`; Axe (serious/critical) on `/room/` with the canvas and without; no `pageerror`, no failed request; no horizontal overflow at 390 px; the home page and `/projects/` still load without any three chunk.

- [ ] **Step 1: Write the missing cases. Step 2: Run** `npm run build && npx playwright test` (whole suite) and record failures. **Step 3: Fix** root causes in the room files (not the tests) unless a test is wrong. **Step 4: Run** `npm test && npm run check && npm run verify && npx playwright test` until green. **Step 5: Commit** `room: bộ kiểm thử e2e và sửa lỗi tiếp cận`.

### Task 11: Asset pipeline, first-visit intro, docs

**Files:**
- Create: `scripts/room-assets.mjs`, `src/room/intro.ts`, `docs/room-assets.md`
- Modify: `src/room/app.ts`, `README.md`
- Test: `tests/room/intro.test.ts`, `tests/site/room-assets.test.ts`

**Interfaces:**
- `room-assets.mjs`: CLI `node scripts/room-assets.mjs <input.glb> [--out src/room/models/<id>.glb]`: runs `npx --yes @gltf-transform/cli@4.5.1 optimize <in> <out> --compress meshopt --texture-compress webp --texture-size 1024` (it rewrites files and needs sharp, which is present through Astro), then reads the result with `@gltf-transform`-free parsing of the GLB JSON chunk (a small local parser: JSON chunk → accessors and `indices` counts) and fails with a clear message when triangles > 8,000 or any texture > 1024 px; exports `parseGlbStats(buf: Buffer): { triangles: number; maxTexture: number }` and `checkBudget(stats): string[]` for tests; never touches the network except through `npx`.
- `intro.ts`: `export function shouldPlayIntro(storage: Storage, reduced: boolean): boolean` (true only when `localStorage['room-intro-seen']` is missing and not reduced) and `export function markIntroSeen(storage: Storage): void`; `app.ts` plays a short (<= 2.5 s) intro on first visit: the cardboard-box prop (primitives) at room centre opens, the duck rises, the camera eases from a high pose to the overview; skip button; never blocks input; skipped when reduced.
- `docs/room-assets.md`: how Đức exports from Meshy, where raw files live (`~/work/portfolio-room-assets/`, outside the repo), how to run the script, the id list and the budgets; README route list gets `/room/`.

- [ ] **Step 1: Failing tests.** `parseGlbStats`/`checkBudget` against a tiny hand-built GLB buffer (build the binary in the test: JSON chunk with one mesh primitive of N indices, no BIN needed for stats); `shouldPlayIntro` table (missing key, present key, reduced) and `markIntroSeen` round trip.
- [ ] **Step 2: Run**, confirm fail. **Step 3: Implement.** **Step 4: Run** `npm test && npm run check && npm run build && npm run verify && npx playwright test`. **Step 5: Commit** `room: script nén GLB, cảnh khui hộp lần đầu, tài liệu tài sản`.

---

## Self-review (controller)

- Spec coverage: §4 mapping → Task 1 (17 ids) and Task 5 (panels); camera/hover/loading/a11y/fallback → Tasks 3-6; duck states → Task 7; chatbot/game/theme integration → Tasks 2, 5; hero button → Task 8; bundle/privacy/budgets/Lighthouse → Task 9; tests and Galaxy A06 acceptance (manual, by Đức) → Task 10 plus the release note; assets/P1 code → Tasks 6 and 11; P2 intro → Task 11; theme scene + window → Tasks 2 and 4/5. Not covered here on purpose: Meshy generation (Đức runs the web UI; sheet at `~/work/portfolio-room-assets/PROMPTS.md`, ids to be reconciled with Task 1), AR for the duck.
- Deviations from the spec, recorded as my calls: GLBs live in `src/room/models/` with `import.meta.glob` (hashed output) instead of `public/room/`; `OrbitControls` from `three/examples/jsm` instead of a hand-written orbit; panel is a non-modal `aside`; `/room/` is not in `REQUIRED_ROUTES`; no `@gltf-transform` in `package.json`.
