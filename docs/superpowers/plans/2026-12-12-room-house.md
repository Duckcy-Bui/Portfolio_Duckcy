# Room house Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the single-room 3D tour at `/room/` into a hub-and-four-rooms house with an Overview (third-person) and a Walk (first-person) mode, per-object select effects, and a larger detail panel, with no camera ever behind or inside a wall in Overview.

**Architecture:** One pure data module (`house.ts`) describes rooms, walls, doors, object footprints and per-object view points; scene building, collision, the Overview camera limits, cutaway walls and tests all read it. Walk mode and the effects engine are separate modules loaded lazily by `app.ts` through `import()`. A small mode state machine decides which controller owns the camera. Effects are procedural transforms of the existing 17 object groups plus small code-built helper meshes; no GLB is added.

**Tech Stack:** Astro 7.4.13 (static), TypeScript, three 0.187.0, Vitest (`npm test`), Playwright (projects `desktop-chromium`, `mobile-chromium`, `release-chromium`), Node 24.

**Spec:** `docs/superpowers/specs/2026-12-12-room-house-design.md` (read it first; sections 4.x and 8b hold the behaviour). It extends `docs/superpowers/specs/2026-12-12-portfolio-room-design.md`.

## Global Constraints

- Release build (`npm run build`, `ROOM_TEST_HOOKS_BUILD=0`) has no `window.__room` and ignores `?room-test` and `?room-intro`; the hook build (`npm run build:e2e`) has them. Any test-only state goes through `RoomTestHook` in `src/room/app.ts` and is gated by `hooksBuild`.
- Software-renderer tier keeps primitive stand-ins and does not load the 17 GLBs in the release build; every new mode and effect must work on stand-ins and on GLBs.
- Per-GLB limits unchanged: ≤ 8,000 triangles, texture ≤ 1,024 px, ≤ 64 nodes, ≤ 3,000,000 bytes. No new GLB, no new runtime dependency beyond `three` 0.187.0.
- Lighthouse `/room/` median mobile ≥ 90 (currently 93/91/91). Walk, joystick, collision and heavy effects load by `import()` on first use, not in the first chunk. Room-only JS stays under the gzip budget already enforced in `scripts/verify-site.mjs`.
- No private profile value (phone, date of birth, address) in `/room/` HTML, JS or JSON; `scripts/room-checks.mjs` and `scripts/verify-site.mjs` stay green.
- Object ids, labels, `sourceRef` and `model` in `src/room/registry.ts` do not change; only `position`, `rotationY` and, if needed, `size`.
- UI copy follows the page: English labels, the existing Vietnamese "Xem bản 2D". New strings: `Overview`, `Walk`, `Move`, `Look`, `Get closer`, room chip names `Hall`, `Duckcy's room`, `Skills`, `Projects`, `Experience`.
- `prefers-reduced-motion` and the stored "Pause decorations" preference (via `motionReduced` in `src/room/motion.ts`): no camera flights, no head bob, effects jump to their end state, doors open instantly.
- Source comments in Vietnamese, as in the existing code. Commit messages short Vietnamese ending with the line `Claude-Session: https://claude.ai/code/session_016mfEaaL2dXSjf1zTzjQW64`.
- The Codex sandbox cannot run Chromium or open sockets: Vitest and `npm run check` run in the sandbox; Playwright, Lighthouse, `npm run verify` and the Galaxy A06 measurement are run by the controller (Claude). Steps marked **(controller)** are not for the implementer.

## Review Focus

1. Overview camera never ends inside the house volume or behind a wall: orbit, zoom, flight, resize, theme change, intro end. Test over a dense grid of azimuth, elevation and distance.
2. Walk collision: a large frame step (200 ms), diagonal into a corner, door frame, object footprint and the outer wall must not tunnel or stick; player never leaves the house.
3. Mode switch while a flight, an effect, an open panel or the Cloud Rescue game is active leaves no stale controller, listener, scroll lock, `aria-*` state or pointer capture (Esc order: game, panel, then mode).
4. An effect cancelled mid-way (another object chosen, panel closed, reduced motion toggled, mode switched, dispose) returns the object to its exact rest transform and removes helper meshes; geometry and textures of helpers are disposed.
5. The lazy Walk/effects chunk fails to load (blocked request): Overview, the 17-button list and room chips still work and a short message is shown.
6. Touch: joystick and look-swipe with two simultaneous pointers, pointer cancel, device rotation, page scroll not hijacked outside Walk.

---

### Task 1: House model, object placement

**Files:**
- Create: `src/room/house.ts`
- Modify: `src/room/registry.ts` (positions and rotations of all 17 objects)
- Test: `tests/room/house.test.ts`, update `tests/room/registry.test.ts`

**Interfaces:**
- Produces (all exported from `src/room/house.ts`, units metres, y up):
  - `type RoomId = 'hall' | 'duckcy' | 'skills' | 'projects' | 'experience'`
  - `interface Rect { minX: number; maxX: number; minZ: number; maxZ: number }`
  - `interface HouseRoom { id: RoomId; label: string; bounds: Rect; objectIds: readonly string[] }` (labels: `Hall`, `Duckcy's room`, `Skills`, `Projects`, `Experience`)
  - `interface HouseWall { id: string; rect: Rect; height: number; between: readonly [RoomId, RoomId | 'outside'] }` and `interface HouseDoor { id: string; wallId: string; center: [number, number]; width: number; axis: 'x' | 'z'; between: readonly [RoomId, RoomId] }`
  - `const HOUSE: { height: number; wallThickness: number; rooms: readonly HouseRoom[]; walls: readonly HouseWall[]; doors: readonly HouseDoor[]; bounds: Rect; spawn: { x: number; z: number; yaw: number } }`
  - `roomOf(x: number, z: number): RoomId | null`, `objectRoom(id: string): RoomId`
  - `viewPoint(id: string): { x: number; z: number; yaw: number }` (view point of an object: the best free point 1.0–1.9 m in front of it, preferring 1.4 m straight ahead; searched on a polar grid of distances 1.0 to 1.9 step 0.1 and angle offsets 0, ±10° … ±60° from the facing direction; free means at least 0.35 m from every obstacle rect, inside the object's room, with a segment to the object that crosses no wall; yaw looks at the object; throws if none exists)
  - `doorPoint(roomId: RoomId): { x: number; z: number; yaw: number }` (just inside the room's door, facing in)
  - `obstacleRects(): Rect[]` (wall segments with door gaps cut out, plus a footprint rect per object from `ROOM_OBJECTS` size and `rotationY`)
- Consumes: `ROOM_OBJECTS` from `registry.ts`.

Layout (Claude's proposal from the spec, section 4.1; adjust only within the spec's conditions): plus-shaped house whose four arms have the same width as the hall, so rooms never overlap. Hall `x,z ∈ [-2.5,2.5]`. `duckcy` north `x∈[-2.5,2.5], z∈[-7.5,-2.5]`, `skills` east `x∈[2.5,7.5], z∈[-2.5,2.5]`, `projects` south `x∈[-2.5,2.5], z∈[2.5,7.5]`, `experience` west `x∈[-7.5,-2.5], z∈[-2.5,2.5]`. Wall thickness 0.15 centred on the bounds lines, height 2.6, one 1.2 m wide and 2.1 m high door centred on each hall/room shared wall. Spawn `{ x: 0, z: 1, yaw: 0 }` (looking north, yaw 0 = towards -z). Objects stand against walls with at least 0.05 m between the footprint and the wall face, and face the room centre. Proposed placement (position `[x, 0, z]`, `rotationY`; `rotationY` 0 faces +z, `π/2` faces +x, `π` faces -z, `-π/2` faces -x): `duckcy` room: `duck` `[0.8,-4.6]` 0; `bookshelf` `[-1.5,-6.9]` 0; `cv` `[1.5,-6.9]` 0; `contact` `[-1.95,-4.4]` `π/2`. `skills` room: the four skill ids at `x=6.9`, `z=-1.8,-0.6,0.6,1.8` in the existing order, `-π/2`. `projects` room: `project-sblt-cup` `[-1.6,6.9]`, `project-classes369` `[0,6.9]`, `project-investor-ai` `[1.6,6.9]`, all `π`; `arcade` `[1.95,4.0]` `-π/2`. `experience` room: `exp-nestscale`, `exp-utc`, `exp-sfit` at `x=-6.9`, `z=-1.6,0,1.6`, `π/2`; `certificate` `[-4.0,-2.1]` 0. Hall: `theme-lamp` `[1.8,1.8]` `-3π/4` (faces the hall centre).

- [ ] **Step 1: Write failing tests in `tests/room/house.test.ts`.** Names and assertions: `every object lies inside its own room and at least 0.05 m from every wall face` (use `roomOf`, `objectRoom`, `obstacleRects`); `no two object footprints overlap`; `each room has exactly one door to the hall and the hall has four`; `every viewPoint has at least 0.35 m clearance from every obstacle rect, lies in the object's room, is 1.0–1.9 m from the object, and has an unobstructed segment to it`; `every object is reachable from the spawn on a 0.1 m grid with a 0.3 m radius` (breadth-first search written in the test); `roomOf returns null outside the house and for a wall interior`; `HOUSE.bounds contains every wall`. Update `registry.test.ts` for the new positions (ids, labels, sourceRef, model unchanged).
- [ ] **Step 2: Run** `npx vitest run tests/room/house.test.ts tests/room/registry.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement `house.ts` and the new positions in `registry.ts`.** The wall list is derived from the room bounds and the door width so there is one source of numbers; `viewPoint` takes the object's `rotationY` forward vector.
- [ ] **Step 4: Run** the two test files and `npm run check`. Expected: PASS, no type errors.
- [ ] **Step 5: Commit** `room: mô hình ngôi nhà và chỗ đặt 17 đồ vật`.

### Task 2: House scene geometry, floors, cutaway walls

**Files:**
- Modify: `src/room/scene.ts`, `src/room/types.ts` (if the scene parts need new fields), `src/room/theme-scene.ts` (only if a new material needs a theme colour), `src/room/placeholders.ts` (only if a stand-in no longer reads at the new size)
- Test: `tests/room/scene.test.ts` (new), update `tests/room/app.test.ts`, `tests/room/picking.test.ts`

**Interfaces:**
- Consumes: `HOUSE`, `RoomId`, `Rect` from Task 1.
- Produces from `scene.ts`: `SceneParts` gains `rooms: Map<RoomId, Mesh>` (one floor mesh per room, `userData.roomId` set to the room id) and `walls: Array<{ id: string; mesh: Mesh; rect: Rect }>`; `export function setWallCutaway(parts: SceneParts, hidden: ReadonlySet<string>): void` (hidden walls are made invisible or low; the Overview controller picks the set); keep `WINDOW_PANE_NAME` and `parts.pane` (move the window to the north wall of the Duckcy room so `windowPaneColor` still works); `ROOM_WALL_HEIGHT` becomes `HOUSE.height`.
- Floors are pickable occluders so a click on a room floor can be recognised (Task 3); walls are occluders but are never objects.

- [ ] **Step 1: Failing tests (`tests/room/scene.test.ts`).** `builds one floor per room and a wall mesh per HouseWall`; `walls have door gaps (no wall mesh intersects a door opening)`; `setWallCutaway hides exactly the requested walls and restores them`; `the window pane exists in the Duckcy room and follows the theme`; `shadow camera bounds cover the whole house`; `fog and camera far plane cover the house diagonal`.
- [ ] **Step 2: Run** `npx vitest run tests/room/scene.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the new `createScene` from `HOUSE` (floors, wall boxes with door gaps, rug removed or moved to the Duckcy room, lights and shadow camera sized to the house, camera far plane and fog widened). Keep disposal through `disposeScene`.
- [ ] **Step 4: Update `app.test.ts` and `picking.test.ts`** for the new positions and added floor occluders; run `npm test` and `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** `room: dựng nhà từ mô hình, sàn từng phòng, tường có thể ẩn`.

### Task 3: Overview camera, room chips, room focus

**Files:**
- Modify: `src/room/camera.ts`, `src/room/app.ts`, `src/room/a11y.ts`, `src/pages/room.astro`, `src/styles/room.css`
- Test: update `tests/room/camera.test.ts`, new cases in `tests/room/app.test.ts`

**Interfaces:**
- Consumes: `HOUSE`, `roomOf`, `RoomId`, `setWallCutaway`.
- Produces in `camera.ts`: `export function overviewPose(focus: RoomId | null): CameraPose` (whole house when `null`, closer on a room otherwise, always above `HOUSE.height + 0.6` m); `export function clampOverviewCamera(position: Vector3, target: Vector3): void` (pure; moves a camera so it is at least `HOUSE.height + 0.6` m high, never inside the house outline below that height, and the target stays inside `HOUSE.bounds` expanded by 1 m); `CameraRig.flyTo(id: string | null)` keeps its signature for objects and `null`; add `CameraRig.flyToRoom(room: RoomId | null): Promise<void>`; `CameraRig.setEnabled(enabled: boolean): void` (used by the mode machine to hand the camera to Walk). `OrbitControls` limits are derived from the house, replacing `cameraRoomLimit`, the ±π/2 azimuth limit and the old polar limits.
- Produces in `app.ts`: cutaway selection `wallsToHide(camera: Vector3, focus: Vector3): Set<string>` exported from `src/room/camera.ts` (walls whose box crosses the segment camera→focus are hidden), applied each frame the camera moves via `setWallCutaway`.
- Produces in `room.astro`: a `<nav id="room-chips" aria-label="Rooms">` with five `<button data-room="hall|duckcy|skills|projects|experience">` chips; `a11y.ts` `bindRoomUi(...)` returns also `onRoom(handler: (room: RoomId) => void): () => void`.
- Click on a room floor calls `flyToRoom`; click on empty space or Esc (no panel, no game, not Walk) calls `flyToRoom(null)`.

- [ ] **Step 1: Failing tests.** `clampOverviewCamera never returns a position inside the house outline or below height+0.6` over a grid of 25 azimuths × 12 elevations × 6 distances; `every point on a flyTo path for each object and room stays outside the house volume` (sample the lerp at 20 steps); `overviewPose(null) shows the whole house (all HOUSE.bounds corners project inside the viewport at aspect 1.78 and 0.5)`; `wallsToHide hides walls between camera and focus and never hides the far wall`; `room chips call flyToRoom and set aria-pressed on the current room`.
- [ ] **Step 2: Run** `npx vitest run tests/room/camera.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the new limits, `overviewPose`, `wallsToHide`, `flyToRoom`, chips (markup, styles, binding), floor picking via the existing picker, and wire cutaway into the frame loop; remove the old single-room limits and constants. `flyTo(id)` for an object uses a pose above the wall height looking at the object.
- [ ] **Step 4: Run** `npm test` and `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** `room: camera toàn cảnh không vào trong nhà, nút chọn phòng`.

### Task 4: Intro in the house

**Files:**
- Modify: `src/room/intro.ts`, `src/room/app.ts` (intro start call)
- Test: update `tests/room/intro.test.ts`

**Interfaces:**
- Consumes: `overviewPose(null)`; the duck group's world position from `parts.objects`.
- Produces: `startRoomIntro({ stage, duck, camera, target, reduced, onSkip, endPose })` where `endPose: CameraPose` replaces the hard-coded old overview; the box and lid are placed at the duck's current position; the camera path starts above the house (never lower than `HOUSE.height + 0.6`) and ends at `endPose`. `shouldPlayIntro`, `markIntroSeen`, `?room-intro`, "Skip intro" behave as before.

- [ ] **Step 1: Failing tests:** `the intro box is centred on the duck's position, not the origin`; `the camera path never goes below HOUSE.height + 0.6 and ends at endPose`; `skip and reduced motion still end at endPose`.
- [ ] **Step 2: Run** `npx vitest run tests/room/intro.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the parameterised intro and pass `overviewPose(null)` from `app.ts`.
- [ ] **Step 4: Run** `npm test`, `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** `room: phần mở đầu chạy trong ngôi nhà`.

### Task 5: Mode machine, Walk mode, immersive stage

**Files:**
- Create: `src/room/mode.ts`, `src/room/walk-math.ts`, `src/room/walk.ts`
- Modify: `src/room/app.ts` (lazy import, mode wiring, Esc order), `src/room/main.ts` (nothing unless the chunk-failure message needs it), `src/pages/room.astro` (mode buttons, joystick and look-zone containers, status region), `src/styles/room.css` (immersive stage, controls)
- Test: `tests/room/mode.test.ts`, `tests/room/walk-math.test.ts`, `tests/room/walk.test.ts`

**Interfaces:**
- `mode.ts`: `type RoomMode = 'overview' | 'walk'`; `createModeMachine({ onEnter(mode: RoomMode, from: RoomMode, entry: { room: RoomId | null }): void; onExit(mode: RoomMode): void }): { mode(): RoomMode; request(mode: RoomMode, entry?: { room?: RoomId | null }): void; transitioning(): boolean; dispose(): void }`. Exit of the old mode always runs before entry of the new one, including when `request` is called during a transition (the last request wins).
- `walk-math.ts` (pure): `moveWithCollision(position: { x: number; z: number }, delta: { x: number; z: number }, radius: number, rects: readonly Rect[]): { x: number; z: number }` (axis-separated sliding, sub-steps so no step is longer than `radius / 2`, result never inside a rect); `eyeHeight = 1.55`; `stepSpeed = 1.8` m/s; `headBob(distance: number, reduced: boolean): number`.
- `walk.ts` (loaded by `import('./walk')`): `createWalk({ stage, canvas, camera, reduced, quality, onExit, onSelect(id: string), pick(clientX: number, clientY: number): string | null, reach: number }): { enter(from: { x: number; z: number; yaw: number }): void; update(dt: number): boolean; teleport(point: { x: number; z: number; yaw: number }, animate: boolean): Promise<void>; setInputEnabled(enabled: boolean): void; position(): { x: number; z: number; yaw: number }; dispose(): void }`. The optional second argument `environment: WalkScene = {}` supplies `doors`, `doorMaterial`, `wake`, `onHover`, and `isReduced`. Keyboard (W A S D, arrows, Q E), mouse-drag look, virtual joystick (left) and look swipe (right) on touch with pointer capture, door sliding when within 1.5 m (0.4 s, instant if reduced), reach 3.5 m, hint "Get closer" when the picked object is farther. Esc leaves Walk when no panel or game is open.
- Immersive stage: entering Walk sets a class on the room root that makes `#room-stage` `position: fixed; inset: 0; height: 100svh`, locks body scroll, hides the site header and chat button, shows the `Overview` button; leaving restores them and the previous scroll position.
- Persistence: last mode in `localStorage` under `room-mode` (try/catch); phones always start in Overview.
- In `app.ts` the Walk chunk is requested on the first entry; if the import rejects, stay in Overview and write `Walk mode could not load.` to the status region.

- [ ] **Step 1: Failing tests.** `walk-math`: `does not cross a wall with a 200 ms step`; `slides along a wall on a diagonal move`; `escapes a corner without sticking`; `passes through a door gap of 1.2 m with radius 0.3`; `never ends inside any obstacleRects()` over 2,000 seeded random moves from the spawn. `mode`: `exit runs before enter`; `last request wins during a transition`; `dispose runs the exit of the current mode`. `walk`: `WASD moves forward in the facing direction`; `joystick vector maps to speed and direction`; `two pointers (joystick and look) work at once`; `pointercancel releases the joystick`; `leaving Walk removes listeners, scroll lock and the immersive class`; `reduced motion disables head bob and opens doors at once`; `Escape order: game, panel, then Walk`.
- [ ] **Step 2: Run** `npx vitest run tests/room/walk-math.test.ts tests/room/mode.test.ts tests/room/walk.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the three modules and the `app.ts`, markup and style wiring; hand the camera between the Overview rig (`rig.setEnabled`) and Walk through the machine; entering Walk descends from the Overview pose to the room's `doorPoint` (or `HOUSE.spawn` when no room is focused) in about 0.9 s, returning ascends to `overviewPose(focus)`.
- [ ] **Step 4: Run** `npm test`, `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** `room: chế độ đi bộ, máy trạng thái chế độ, khung toàn màn hình`.

### Task 6: Effects engine and the 17 effects

**Files:**
- Create: `src/room/effects.ts`, `src/room/effect-helpers.ts`
- Modify: `src/room/app.ts` (lazy import, frame update), `src/room/resources.ts` (dispose helpers if needed)
- Test: `tests/room/effects.test.ts`

**Interfaces:**
- `effects.ts` (lazy): `type EffectKind = 'duck-wave' | 'pull-book' | 'open-lid' | 'pull-paper' | 'lift-tags' | 'lift-cup' | 'lift-screen' | 'screen-on' | 'lift-sign' | 'frame-out' | 'lamp-on'`; `const EFFECT_FOR: Record<string, EffectKind>` covering all 17 ids from the spec's section 4.4; `createEffects({ scene: Scene, objects: Map<string, Group>, camera: PerspectiveCamera, reduced(): boolean, requestFrame(): void, sendDuck(event: DuckEvent): void }): { play(id: string): Promise<void>; finish(): Promise<void>; cancel(): void; active(): string | null; update(dt: number): boolean; dispose(): void }`. `play` resolves when the object is in its "presented" state (≤ 0.8 s, immediately if reduced). `finish` runs the return animation (≤ 0.4 s, immediate if reduced). `cancel` snaps to rest at once. Exactly one effect is active; `play` of another id first `cancel`s the current one.
- `effect-helpers.ts`: `makeBook(color: string): Mesh`, `makePaper(): Mesh`, `makeTagSprite(text: string): Sprite` (canvas texture), `makeSign(text: string): Mesh`, `disposeHelper(object: Object3D): void`. Helpers are added to the scene only during an effect and disposed after it.
- Rest transform: each object group's position, quaternion and scale are recorded at creation; `cancel`, `finish` and `dispose` restore exactly those values.
- Effects read the same group whether it holds a stand-in or a GLB; tag text comes from `PanelContent.tags` passed at `play` time or from a `tags(id)` callback given to `createEffects` (max 8 tags).

- [ ] **Step 1: Failing tests.** `EFFECT_FOR has an entry for every id in ROOM_OBJECTS and no other`; for a parameterised table of all 17 ids: `play ends in the presented state, finish and cancel restore the exact rest transform, no helper mesh remains in the scene`; `playing another object cancels the first and leaves it at rest`; `reduced motion resolves play immediately with the end state`; `dispose disposes helper geometries and textures` (spy on `dispose`); `update returns false once nothing is animating`; `tags are capped at 8`.
- [ ] **Step 2: Run** `npx vitest run tests/room/effects.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the engine and the 17 effects with the kinds from the spec (duck reuses the existing Wave via `sendDuck`; bookshelf pulls a code-built book from the shelf footprint; skill objects lift, turn slowly and ring tag sprites; cup and project objects lift and turn, projects light a small screen helper; arcade lights its screen; experience objects lift and raise a name sign; certificate frame leaves the wall and flattens toward the camera; lamp brightens its emissive and a point light). Easing from `ease` in `camera.ts`.
- [ ] **Step 4: Run** `npm test`, `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** `room: hiệu ứng riêng cho 17 đồ vật`.

### Task 7: Selection flow (effect, camera, panel) in both modes

**Files:**
- Modify: `src/room/app.ts`, `src/room/a11y.ts`, `src/room/panel.ts`, `src/room/walk.ts`
- Test: update `tests/room/panel.test.ts`, `tests/room/app.test.ts`, new `tests/room/selection.test.ts`

**Interfaces:**
- Consumes: `viewPoint`, `doorPoint`, `createEffects`, `createWalk`, `ModeMachine`.
- `bindRoomUi` gets `defer(open: (id: string) => Promise<void>)`-style support: `ui.open(id)` marks the opener `aria-expanded="true"` at once, calls `scene.onActivate(id)`, and shows the panel when the scene calls `ui.present(id)` (or at once when no scene is connected, so the no-WebGL list path is unchanged). Add `ui.present(id: string): void` to the returned object.
- Selection sequence in `app.ts`: Overview: pick or list → `effects.play(id)` while the camera flies to the object → `ui.present(id)`. Walk, from the scene (object within reach): lock input, `walk.teleport(viewPoint(id), true)`, `effects.play(id)`, `ui.present(id)`. Walk, from the list or a room chip: `walk.teleport(viewPoint(id) or doorPoint(room), false)` then as above. Closing the panel: `effects.finish()`, input unlocked, Overview returns to the room pose, Walk stays at the view point. The Cloud Rescue game still starts only from the panel's Play button.
- Duck: choosing the duck sends `{ type: 'click' }` as today.

- [ ] **Step 1: Failing tests.** `the list opener has aria-expanded true at activation and the panel is shown only after present`; `no-scene path (list without WebGL) opens the panel immediately`; `choosing another object while one is presented finishes the first, then plays the second`; `closing the panel returns the object to rest and refocuses the opener`; `in Walk a list activation teleports to viewPoint(id) which is outside obstacleRects()`; `reduced motion presents immediately`; `Esc closes the panel before leaving Walk`; `a blocked effects chunk still opens the panel without an effect`.
- [ ] **Step 2: Run** `npx vitest run tests/room/selection.test.ts tests/room/panel.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the flow, the `present` split in `a11y.ts` and `panel.ts`, and the lazy effects load with a fallback that opens the panel directly.
- [ ] **Step 4: Run** `npm test`, `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** `room: luồng chọn đồ vật, hiệu ứng rồi bảng, cả hai góc nhìn`.

### Task 8: Larger detail panel

**Files:**
- Modify: `src/room/content.ts`, `src/room/types.ts`, `src/room/panel.ts`, `src/styles/room.css`, `tests/room/panel-geometry.test.ts`, `tests/e2e/room-panel-geometry.ts`
- Test: update `tests/room/content.test.ts`, `tests/room/panel.test.ts`

**Interfaces:**
- `PanelContent` gains `facts?: Array<{ label: string; value: string }>` (rows such as Role, Period, Category, Issuer, Issued, Location; only fields that already exist in `src/data/portfolio.ts` for that item; never phone, date of birth or address) and `sections?: Array<{ heading: string; items: string[] }>` (skills items, certificate skills, project stack). `buildRoomContent()` fills them for projects, experiences, the certificate and skill groups; `profile`, `about`, `contact`, `cv`, `game`, `theme` keep their current content.
- Layout: width ≥ 900 px, a right-hand drawer about 420 px wide; below that, a bottom sheet about 70 svh high with its own scroll; the stage stays visible beside or above it. In Walk (immersive stage) the panel is above the stage layer.

- [ ] **Step 1: Failing tests.** `content has facts and sections for every project, experience, certificate and skill group, with no private profile value`; `panel renders facts as a definition list and sections as lists`; geometry: `drawer at 1440 px and sheet at 390 px stay inside the viewport and do not cover the Close button`.
- [ ] **Step 2: Run** `npx vitest run tests/room/content.test.ts tests/room/panel.test.ts tests/room/panel-geometry.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the data, rendering and CSS; keep the heading `tabindex="-1"` focus behaviour and the live region.
- [ ] **Step 4: Run** `npm test`, `npm run check`, and `npm run build` then `node scripts/room-checks.mjs` if it is a standalone entry, otherwise `npm run verify` **(controller)**. Expected: PASS, no private value found.
- [ ] **Step 5: Commit** `room: bảng chi tiết lớn hơn, ngăn kéo và tờ trượt`.

### Task 9: Hooks, e2e, release gates, performance, docs

**Files:**
- Modify: `src/room/app.ts` (`RoomTestHook`), `tests/e2e/room-3d.spec.ts`, `tests/e2e/room-fallback.spec.ts`, `tests/e2e/room-release.spec.ts`, `scripts/room-checks.mjs` (only if the new chunks need an allowance), `scripts/verify-site.mjs` (only if the budget needs the lazy chunk accounted), `docs/room-assets.md`, `README.md`
- Create: `tests/e2e/room-house.spec.ts`

**Interfaces:**
- `RoomTestHook` (hook build only) gains: `mode(): 'overview' | 'walk'`, `setMode(mode: 'overview' | 'walk'): Promise<void>`, `player(): { x: number; z: number; yaw: number } | null`, `teleport(roomOrObject: string): Promise<void>`, `effectState(): { active: string | null; presented: boolean }`, `wallsHidden(): string[]`. The release build exposes none of them.

- [ ] **Step 1: Write e2e specs (`room-house.spec.ts`) (controller runs).** Cases for both desktop and mobile projects: `starts in Overview and the whole house is visible`; `room chips fly to each room and the camera never goes below the wall height`; `switching to Walk and back keeps the page scrollable and focus sane`; `keyboard walk through each door reaches an object in every room`; `joystick on mobile moves the player`; `choosing one object per room plays its effect then opens a panel with facts`; `Esc order game, panel, mode`; `reduced motion: no flights, objects end presented`; `the list still opens every panel without WebGL`; `a blocked walk chunk keeps Overview working with a message`. Update the existing room specs for new positions. `room-release.spec.ts`: no `window.__room`, `?room-test` and `?room-intro` ignored.
- [ ] **Step 2: Run** `npm run build:e2e && npm run build` then `npx playwright test tests/e2e/room-3d.spec.ts tests/e2e/room-fallback.spec.ts tests/e2e/room-house.spec.ts tests/e2e/room-release.spec.ts` with `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` set **(controller)**. Expected: all pass; fix timing budgets with `test.slow` and generous polls (the CI runner is slow).
- [ ] **Step 3: Gates (controller).** `npm run check`, `npm test`, `npm run verify`, `npm run test:performance` (`/room/` median ≥ 90), `npm run qa`. If the score drops below 90, move more code behind `import()` and re-measure; do not lower the threshold.
- [ ] **Step 4: Galaxy A06 measurement (controller, report only).** Release build over the laptop adb path: time to ready, idle fps, Walk fps, Overview orbit fps, JS heap (target ≤ 10 MB), long tasks. Write the numbers into `docs/room-assets.md`.
- [ ] **Step 5: Docs.** Update `docs/room-assets.md` (house layout, modes, effects, known gaps) and `README.md` (controls, hooks). Commit `room: kiểm thử e2e, cổng chất lượng, tài liệu`.
