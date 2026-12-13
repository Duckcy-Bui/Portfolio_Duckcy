# Furnished House Implementation Plan

> **For agentic workers:** Use `superpowers:subagent-driven-development` to implement and review this plan task by task. Track work with the checkboxes.

**Goal:** Hoàn thiện vỏ thủ tục và thêm bộ nội thất dùng chung cho năm khu của `/room/`, giữ nguyên 17 điểm xem, tương tác và khả năng chạy trên Galaxy A06.

**Architecture:** `house.ts` vẫn là nguồn hình học cho camera và Walk, còn `shell-details.ts` dựng lớp hoàn thiện từ cùng tường, sàn và cửa. Bảng thuần `decor-layout.ts` thêm collider và vị trí decor độc lập với 17 vật tương tác, còn `decor.ts` dựng placeholder và gắn model. Bản phát hành phần mềm giữ các khối đứng sàn, còn GPU và bản hook nạp GLB decor sau batch 17 vật.

**Tech Stack:** Astro 7.4.13 tĩnh, TypeScript, three 0.187.0, Node 24, Vitest và Playwright (`desktop-chromium`, `mobile-chromium`, `release-chromium`). Không thêm thư viện.

**Spec:** [2026-12-13-room-furnished-design.md](../specs/2026-12-13-room-furnished-design.md), nhất là §2, §3, §4 và §8b. Baseline hình học và `viewPoint()` là `main d6b87b2`. Dòng sửa bên dưới tham chiếu snapshot lập kế hoạch `6030bea`, dùng tên symbol hoặc mục để tìm lại sau các task trước.

## Global Constraints

- Bản phát hành không có `window.__room` hay `?room-test`; hook chỉ có ở `npm run build:e2e`.
- Tier phần mềm (SwiftShader, llvmpipe): giữ vật thay thế bằng khối nguyên thủy, không request GLB nào, không parser; nội thất GLB mới cũng không được tải ở tier này (chỉ hiện khối giữ chỗ hoặc bỏ hẳn nếu là trang trí không va chạm). Tier thiếu WebGL 2, Save-Data, reduced-data dùng danh sách như cũ.
- Giới hạn GLB (gate `checkReleaseGlb` và `glbBudget`): mỗi tệp ≤ 8.000 tam giác, ≤ 64 node, ≤ 3.000.000 byte; tổng GLB toàn `dist` ≤ 8.000.000 byte (hiện 1.507.976); texture nhúng ≤ 1.024 px cạnh dài (33 texture, 16 đã chạm trần, ước ~100 MB GPU sau giải mã, nên nội thất mới dùng texture ≤ 512 px).
- JS riêng của phòng ≤ 250.000 byte gzip (hiện 202.598; còn 47.402). Mã mới phải tải lười (chunk riêng) hoặc rất nhỏ.
- Bóng: tier yếu tắt bóng. Không thêm `PointLight` (đã bỏ vì recompile shader trên A06); đèn trần là mặt phát sáng (emissive) cộng ánh sáng chung.
- Gate riêng tư `findPrivate` quét cả tên khóa, chuỗi, số trong JSON của GLB; Meshy không được nhận ảnh hay prompt có thông tin cá nhân; GLB không chữ đọc được, không logo thật.
- Chuỗi giao diện tiếng Anh theo trang; không thêm chữ mới vào cảnh (nội thất không có chữ).
- Chuẩn truy cập: danh sách 17 nút, thứ tự và tiêu điểm giữ nguyên; nội thất là trang trí, không vào cây truy cập (không có nút, không có nhãn), `prefers-reduced-motion` vẫn tôn trọng.
- §6 và §8b chốt decor ≤ 1.000 tam giác/mẫu, ≤ 4.700 tam giác tính theo 13 vị trí (mốc 3.850 ban đầu đã bị thay thế ngày 13/12/2026, xem sổ ruling), ≤ 45.000 byte/mẫu. GLB decor giữ albedo. Mục tiêu gzip ≤ 12 KB cho vỏ, ≤ 6 KB cho `decor.ts`. Bỏ decal trước, rồi giảm phào nếu vượt ngân sách JS. Không đổi số của 17 điểm xem.
- Cổng nghiệm thu §2 gồm A06 sẵn sàng ≤ 2.000 ms, ≥ 55 FPS ở Overview, Walk và khi chọn đồ, heap ổn định ≤ 10 MB. Lighthouse `/room/` ≥ 90 và Axe sạch lỗi nghiêm trọng. Gate Lighthouse hiện hành giữ nguyên. A06 đạt ngưỡng mới được merge.
- Implementer dùng công cụ đã cài ở chế độ offline. Controller chạy Chromium, Lighthouse, đo A06 và commit hộ khi sandbox không ghi được `.git`. Lane tài sản bên ngoài repo do controller giao, không có bước Meshy hay tải dependency trong các task bên dưới.

## Review Focus

| Đầu vào hoặc lỗi ngụ ý | Test ghim tại task sở hữu |
| --- | --- |
| Hai phòng cùng có phào sát một ô cửa. Ẩn rồi hiện một tường liên tiếp có thể để lại chỉ số tam giác của phào cũ hoặc lấp ngang ô cửa. | Task 1, `rebuilds visible trim indices across consecutive cutaways without crossing any doorway`. |
| Người dùng bật reduced motion giữa lần hạ camera Walk và lập tức quay về Overview. Trần có thể nháy trước khi camera tới nơi hoặc còn hiện trong chuyến bay lên. | Task 2, `keeps overhead hidden during both flights and settles immediately on reduced motion`. |
| Raycaster đi xuống các con của tường vô hình. Mesh decor lồng sâu không được che vật phía sau khi khuất theo tường. | Task 3, `blocks visible decor rays and ignores nested models on a hidden wall`. |
| GLB tên đúng được chép thẳng vào `dist`, bỏ qua CLI. Tổng tam giác với nhiều vị trí có thể vượt dù từng tệp đều đạt. | Task 4, `rejects direct-copy decor that exceeds the weighted release budget`. |
| Dispose trong khi batch decor đang parse. Model đến muộn với tài nguyên dùng chung có thể gắn vào cảnh đã hủy hoặc bị dispose nhiều lần. | Task 5, `discards late decor after dispose without swapping or disposing shared resources twice`. |

---

### Task 1: Vỏ từng khu, atlas dùng chung, phào và khung cửa

**Files**

- Create `src/room/furnishing.ts`, `src/room/shell-details.ts`, `tests/room/shell-details.test.ts`.
- Modify `src/room/scene.ts:26,70,74,158` (`SceneParts`, `setWallCutaway`, `createScene`, `applyThemeScene`), `src/room/theme-scene.ts:3,61` (palette theo khu), `tests/room/scene.test.ts:11,188` (theme và dispose).

**Interfaces**

- Consumes `HOUSE`, `doorPieces(wall: HouseWall, door: HouseDoor)`, `HOUSE_DOOR_HEIGHT`, `ThemeScene`.
- Produces `FURNISHING` và `FurnishingOptions` trong `furnishing.ts`. Các trường boolean là `baseboards`, `crownMolding`, `doorFrames`, `ceiling`, `lightDecals`; `models: Readonly<Record<DecorModelId, boolean>>`. `DecorModelId = 'hall-bench' | 'planter' | 'window-frame' | 'wall-shelf' | 'desk-console' | 'display-plinth' | 'wall-display'`. Mặc định mọi công tắc là `true`.
- Produces `export interface ShellDetails { applyTheme(theme: ThemeScene): void; setCutaway(hidden: ReadonlySet<string>): void }` và `export function createShellDetails(options: { scene: Scene; floors: ReadonlyMap<RoomId, Mesh>; walls: ReadonlyMap<string, Mesh>; theme: ThemeScene; furnishing: FurnishingOptions; createCanvas?: () => HTMLCanvasElement }): ShellDetails`. `SceneParts.shell: ShellDetails`. `createScene` thêm tùy chọn `furnishing?: FurnishingOptions` và `createCanvas?: () => HTMLCanvasElement`, các caller cũ tiếp tục dùng được.
- Produces `export const ROOM_FINISHES: Readonly<Record<RoomId, { floor: 'tile' | 'plank' | 'plaster' | 'fabric'; floorTint: string; wallTint: string }>>` từ `theme-scene.ts`. Key theo `RoomId`; màu hex là hệ số màu, giữ `ThemeScene` gốc. Task 2 dùng cùng palette cho trần.

- [ ] **Test đỏ.** Trong `shell-details.test.ts`, `rebuilds visible trim indices across consecutive cutaways without crossing any doorway` kiểm `expect(trimMeshes).toHaveLength(5)` khi bật cả hai phào, mỗi mesh có một vật liệu. Với từng tường và tập ẩn `[a], [b], []`, assert `expect(visibleTriangleWallIds).toEqual(expectedWallIds)`, `expect(indexBuffer).toBe(initialIndexBuffer)` và `expect(doorOpeningHits).toHaveLength(0)`. Bắn tia lưới vào ô thông thủy 1,2 × 2,1 m (bỏ mép tiếp xúc), đủ bốn cửa. `uses one shared 512px atlas and five distinguishable room finishes in every theme` kiểm `expect(new Set(textureMaps).size).toBe(1)`, `expect(Math.max(image.width, image.height)).toBeLessThanOrEqual(512)` và `expect(new Set(floorColors).size).toBe(5)` cho `dark/light/forest/ocean/sunset`. Trong `scene.test.ts`, `disposes the shared atlas and all attached shell resources exactly once` spy geometry, material và atlas `dispose`, assert từng tài nguyên `toHaveBeenCalledTimes(1)` sau `disposeScene(parts.scene)`.
- [ ] **Chạy đỏ.** `npx --offline vitest run tests/room/shell-details.test.ts tests/room/scene.test.ts`. Thấy thiếu API hoặc không có mesh/phủ màu mới.
- [ ] **Cài đặt.** Tạo atlas canvas 512 × 512, bốn ô gỗ, vữa, gạch nhỏ, vải, mẫu xác định và UV có lề để mipmap không rò ô. Dùng cùng map, năm màu sàn và tông tường khác nhau, nhân với theme bằng `MeshStandardMaterial.color`. Có dữ liệu màu thủ tục tương đương cho môi trường thiếu canvas 2D. Màu sàn lần lượt gạch sáng, gỗ ấm, gỗ xanh xám, bê tông mịn và gỗ sẫm. Mỗi khu một mesh gộp chân tường/phào trần, lưu dải index theo ID tường rồi chép dải đang hiện vào index buffer đã cấp phát và cập nhật `drawRange` khi cutaway đổi. Dùng `doorPieces` cắt hai phào tại ô cửa và đặt nẹp có chiều sâu ngoài mặt thông thủy, vật liệu nẹp riêng. Gắn khung vào đúng mesh tường. Phần hoàn thiện trực quan không raycast, collider và sàn mang ID phòng vẫn dùng hình học chính. Xóa các trường vật liệu đơn `parts.floor` và `parts.wall` sau khi chuyển mọi caller nội bộ sang bản đồ; giữ màu rug, pane và lá cửa như cũ. Đưa mọi geometry, material và map vào cây scene hoặc giải phóng ngay nếu dựng lỗi.
- [ ] **Chạy xanh.** Lặp hai test, chạy `npm run check`. Sản phẩm là vỏ có bản sắc và khung cửa dùng được với nhà hiện có.
- [ ] **Commit.** `room: thêm vật liệu theo khu, phào và khung cửa`.

### Task 2: Trần Walk, tấm phát sáng và decal sàn

**Files**

- Modify `src/room/shell-details.ts` (Task 1, `ShellDetails`, `createShellDetails`), `src/room/app.ts:112,621,673,726` (`createScene`, bàn giao camera), `tests/room/shell-details.test.ts` (Task 1), `tests/room/app.test.ts:291` (nhóm ca chuyển chế độ).

**Interfaces**

- Consumes `FurnishingOptions.ceiling`, `FurnishingOptions.lightDecals`, `ROOM_FINISHES`, `HouseRoom`, `parts.shell`.
- Produces `ShellDetails.setWalkVisible(visible: boolean): void` và `ShellDetails.visibleCeilingRooms(): RoomId[]`. `createShellDetails` vẫn sở hữu mọi mesh trần, tấm sáng và decal. Task 5 đọc danh sách trần qua hook, không thay trạng thái từ hook.

- [ ] **Test đỏ.** `keeps overhead hidden during both flights and settles immediately on reduced motion` chạy fake RAF qua nút Walk, đổi giảm chuyển động giữa đường, thoát bằng Escape. Assert `expect(shell.visibleCeilingRooms()).toEqual([])` lúc Overview, giữa hạ và ngay khi bắt đầu bay lên, `expect(shell.visibleCeilingRooms()).toEqual(HOUSE.rooms.map(({ id }) => id))` khi hạ xong và khi giảm chuyển động làm đáp ngay. `uses two to four emissive panels per room with independent ceiling and floor-glow switches` kiểm tấm sáng mỗi khu `toBeGreaterThanOrEqual(2)` và `toBeLessThanOrEqual(4)`, một decal/khu, `expect(lightsAfter).toEqual(lightsBefore)`, `expect(darkPanel.emissiveIntensity).toBeGreaterThan(0)`, sàn tối vẫn có màu phân biệt. Tắt lần lượt `ceiling` và `lightDecals`, assert root tương ứng vắng và root kia vẫn dựng. Kiểm decal không che tia chọn sàn.
- [ ] **Chạy đỏ.** `npx --offline vitest run tests/room/shell-details.test.ts tests/room/app.test.ts`. Thấy thiếu overhead và API chuyển chế độ.
- [ ] **Cài đặt.** Trần ở `HOUSE.height`, hai tấm emissive mỗi khu, decal tròn gradient dùng chung texture, nằm cao hơn sàn vừa đủ để tránh z-fighting. Decal và overhead không raycast. Áp theme màu trần và độ phát sáng đủ đọc ở theme tối, dùng lại ambient/key hiện tại. Bật trần/đèn và decal theo công tắc ở callback Walk đã hạ cánh. Tắt trước mọi lần chuyển chế độ, kể cả hủy flight và reduced motion. Đăng ký tài nguyên gắn scene cho disposal; app truyền `createCanvas: () => doc.createElement('canvas')` vào `createScene`.
- [ ] **Chạy xanh.** Lặp hai test và `npm run check`. Sản phẩm là Walk kín trần với Overview mở nóc, độc lập với decor.
- [ ] **Commit.** `room: thêm trần và ánh sáng giả lập trong Walk`.

### Task 3: Bố trí decor, va chạm và chắn tia trên placeholder

**Files**

- Create `src/room/decor-layout.ts`, `src/room/decor.ts`, `tests/room/decor.test.ts`, `tests/room/fixtures/view-points-d6b87b2.ts`.
- Modify `src/room/house.ts:146,173,214` (tách điểm xem cố định khỏi collider decor), `src/room/walk.ts:24,102` (obstacles), `src/room/app.ts:72,112,296,703` (tier, scene và tích hợp Walk), `tests/room/house.test.ts:104`, `tests/room/app.test.ts:72`.

**Interfaces**

- Consumes `FURNISHING`, `DecorModelId`, `FurnishingOptions`, `RoomId`, `Rect`, `HOUSE`, `parts.walls`, `createRoomHitTest`, `loadModels` chỉ ở Task 5, `disposeObject`. Giữ nguyên `viewPoint(id: string): { x: number; z: number; yaw: number }`.
- Produces từ `decor-layout.ts` một module dữ liệu chỉ có import type. `type DecorPlacement = { id: string; model: DecorModelId; room: RoomId; position: readonly [number, number, number]; yaw: number; size: readonly [number, number, number]; wallId: string | null }`. `DECOR_LAYOUT: readonly DecorPlacement[]`, `isDecorModelId(value: string): value is DecorModelId`, `decorColliders(placements: readonly DecorPlacement[]): Rect[]`. `obstacleRects(decor?: readonly Rect[]): Rect[]` nhận collider decor cộng tường/đồ sẵn có. `WalkScene` thêm `obstacles?: readonly Rect[]`, Walk vẫn cộng các lá cửa động vào bản sao nội bộ.
- Produces từ `decor.ts` `export function createDecor(options: { scene: Scene; walls: ReadonlyMap<string, Mesh>; placements: readonly DecorPlacement[]; showWallDecor: boolean }): DecorParts`. `export interface DecorParts { readonly floorOccluders: readonly Group[]; readonly roots: ReadonlyMap<string, Group> }`. Root sở hữu theo scene, cleanup qua `disposeScene`. Task 5 mở rộng interface tại đây để swap model.

**Bảng đặt chốt** (`x,y,z` mét, yaw radian, size `w,h,d` trước xoay). `y` là đáy vật đứng sàn, tâm của vật gắn tường. Khối đứng sàn lấy AABB từ kích thước sau yaw làm collider, khối gắn tường không có collider.

| id | model | Khu | `[x,y,z]` | yaw | `[w,h,d]` | wallId |
| --- | --- | --- | --- | --- | --- | --- |
| `hall-bench` | `hall-bench` | `hall` | `[1.60,0,-2.12]` | `0` | `[1.10,0.58,0.48]` | `null` |
| `hall-planter` | `planter` | `hall` | `[-1.95,0,1.95]` | `0` | `[0.44,0.55,0.44]` | `null` |
| `duckcy-window-frame` | `window-frame` | `duckcy` | `[0,1.86,-7.34]` | `0` | `[1.36,0.73,0.18]` | `duckcy-north` |
| `duckcy-planter` | `planter` | `duckcy` | `[1.90,0,-3.40]` | `0` | `[0.44,0.55,0.44]` | `null` |
| `skills-wall-shelf` | `wall-shelf` | `skills` | `[5.70,1.68,2.31]` | `Math.PI` | `[0.95,0.24,0.24]` | `skills-south` |
| `skills-desk-console` | `desk-console` | `skills` | `[4.15,0,-1.98]` | `0` | `[1.10,0.72,0.50]` | `null` |
| `skills-planter` | `planter` | `skills` | `[3.15,0,1.85]` | `0` | `[0.44,0.55,0.44]` | `null` |
| `projects-wall-shelf` | `wall-shelf` | `projects` | `[-2.31,1.65,4.80]` | `Math.PI / 2` | `[0.95,0.24,0.24]` | `projects-west` |
| `projects-display-plinth` | `display-plinth` | `projects` | `[-1.85,0,3.80]` | `0` | `[0.48,0.58,0.48]` | `null` |
| `projects-wall-display` | `wall-display` | `projects` | `[2.37,1.98,5.85]` | `-Math.PI / 2` | `[0.84,0.56,0.12]` | `projects-east` |
| `experience-wall-shelf` | `wall-shelf` | `experience` | `[-4.70,1.65,2.31]` | `Math.PI` | `[0.95,0.24,0.24]` | `experience-south` |
| `experience-display-plinth` | `display-plinth` | `experience` | `[-3.25,0,1.74]` | `0` | `[0.48,0.58,0.48]` | `null` |
| `experience-wall-display` | `wall-display` | `experience` | `[-5.40,1.80,-2.37]` | `0` | `[0.84,0.56,0.12]` | `experience-north` |

Kiểm trước khi lập kế hoạch: khoảng hở nhỏ nhất từ collider decor tới điểm xem là 0,80 m, tới hành lang ô cửa đã nới là 0,45 m. Flood fill bước 0,10 m, bán kính 0,30 m nối được cả 17 điểm xem và 5 điểm `doorPoint` (Hall là điểm xuất phát). Đây là kiểm hình học 2D, tia camera và hình dáng GLB thật thuộc phép nghiệm thu Task 5.

Fixture `BASE_VIEW_POINTS` lấy đúng các giá trị `[x,z,yaw]` bên dưới từ `viewPoint()` ở `d6b87b2`. Trong fixture, chuyển từng bộ thành `{ x, z, yaw }`.

```text
duck              [0.8,-3.1999999999999997,0]
bookshelf         [-1.5,-5.5,0]
skill-devops      [5.5,-1.8,-1.5707963267948966]
skill-languages   [5.5,-0.5999999999999999,-1.5707963267948966]
skill-data        [5.5,0.6000000000000001,-1.5707963267948966]
skill-practices   [5.5,1.8,-1.5707963267948966]
project-sblt-cup   [-1.5999999999999999,5.5,3.141592653589793]
project-classes369 [1.7145055188062944e-16,5.5,3.141592653589793]
project-investor-ai [1.6000000000000003,5.5,3.141592653589793]
exp-nestscale     [-5.5,-1.6,1.5707963267948966]
exp-utc           [-5.5,8.572527594031472e-17,1.5707963267948966]
exp-sfit          [-5.5,1.6,1.5707963267948966]
certificate       [-4,-0.7000000000000002,0]
contact           [-0.55,-4.4,1.5707963267948966]
cv                [1.5,-5.5,0]
arcade            [0.55,4,-1.5707963267948966]
theme-lamp        [0.8100505063388335,0.8100505063388337,-2.356194490192345]
```

- [ ] **Test đỏ.** Trong `house.test.ts`, `preserves the 17 view points from d6b87b2 and reaches each through the furnished house` assert `expect(Object.fromEntries(ROOM_OBJECTS.map(({ id }) => [id, viewPoint(id)]))).toEqual(BASE_VIEW_POINTS)`. Kiểm `expect(DECOR_LAYOUT).toHaveLength(13)`, `expect(new Set(DECOR_LAYOUT.map(p => p.model)).size).toBe(7)`, `expect(colliders).toHaveLength(7)`. Mỗi collider nằm trọn trong khu, không chồng 17 footprint, collider khác hoặc hành lang bốn ô (nửa rộng 0,60 m theo trục ngang, nửa sâu 0,60 m theo trục qua cửa). Flood fill bốn hướng bước 0,10 m với bán kính 0,30 m, kiểm cạnh và đoạn nối tới tọa độ đích thật, `expect(reached).toEqual(new Set([...objectIds, ...doorRoomIds, 'hall']))`. Ghim `distanceToRect(point, collider) >= 0.35`. Kiểm các vật gắn đúng tường, kích thước 3D không chồng hộp 17 vật, và các bao chuyển vị hiện có trong `effects.ts` đối với vật lân cận.
- [ ] **Test đỏ.** Trong `decor.test.ts`, `blocks visible decor rays and ignores nested models on a hidden wall` dùng camera thật và mesh lồng. Assert `expect(firstHit(rect, cx, cy)).toBeNull()` khi decor che và `toBe(objectId)` sau cutaway; fixture gắn tường vào mesh cha có `raycast` guard như scene. Test giao app `uses identical solid decor collisions with or without model loading` so `expect(softwareObstacles).toEqual(hardwareObstacles)`; release mềm có 7 root đứng sàn, không có root treo tường, list và group chọn vẫn đúng 17. Thử W/joystick vào ít nhất ghế và bàn, assert tâm người chơi không vào vùng collider nới 0,30 m. Thêm một click Overview trúng decor, assert panel còn đóng và pose về `overviewPose(null)`.
- [ ] **Chạy đỏ.** `npx --offline vitest run tests/room/house.test.ts tests/room/decor.test.ts tests/room/app.test.ts`. Thiếu layout, collider và ray blocker.
- [ ] **Cài đặt.** Lọc đúng công tắc model tại một chỗ trước khi chuyển cùng danh sách cho collider và scene. Giữ `viewPoint()` trên bộ hình học gốc, không tính lại do decor. GPU và hooks có khối tường, release mềm bỏ chúng; khối sàn cùng kích thước collider ở mọi tier. Tạo khung cửa sổ thủ tục bốn thanh để không lấp pane có sẵn. Thêm root decor sàn một lần vào `pickingRoots`; decor tường được duyệt qua tường cha đã có. Gắn raycast guard lên từng mesh để bỏ hit khi tường chủ ẩn. Không gắn `userData.roomId` (nên hit hợp lệ cho kết quả miss), không đưa vào `parts.objects`, không qua UI/panel/effects. Dùng `shouldLoadModels` hiện có để chọn hiển thị decor tường, không đổi `gate.ts`.
- [ ] **Chạy xanh.** Lặp ba test và chạy `npm run check`. Sản phẩm là nhà có decor giữ chỗ và collider hoàn chỉnh khi chưa nhận tệp nào.
- [ ] **Commit.** `room: đặt nội thất giữ chỗ và giữ đường đi 17 điểm xem`.

### Task 4: Registry decor, CLI và cổng phát hành

**Files**

- Modify `src/room/models.ts:1–9` (glob riêng), `scripts/room-assets.mjs:8,174,197,202` (validator và optimizer), `scripts/room-checks.mjs:331` (tổng decor có trọng số), `scripts/verify-site.mjs:9,152–175,200` (gọi gate trên mọi GLB), `tests/room/models.test.ts:1`, `tests/site/room-assets.test.ts:129,175`, `tests/site/room-checks.test.ts:474`, `docs/room-assets.md:9,30`.

**Interfaces**

- Consumes `DECOR_LAYOUT`, `isDecorModelId`, `DecorModelId` của Task 1/3. `DECOR_LAYOUT` không kéo mã Three.js vào Node. `models.ts` giữ `MODEL_URLS` và `modelUrlsFromGlob`.
- Produces `export const DECOR_MODEL_URLS: Readonly<Partial<Record<DecorModelId, string>>>` và `export function decorModelUrlsFromGlob(files: Record<string, string>): Partial<Record<DecorModelId, string>>`. Tên nguồn `src/room/models/decor/decor-<id>.glb` và tên bản dựng `decor-<id>.<hash>.glb`.
- Produces `checkDecorGlb(bytes: Buffer): string[]` trong `room-assets.mjs`. Giữ `checkReleaseGlb(glb)`, `readGlb(bytes)`, `measureGlb(glb, true)`. Trong `room-checks.mjs` thêm `decorTriangleBudget(models: readonly { id: DecorModelId; triangles: number }[]): string[]` theo trọng số từ `DECOR_LAYOUT`. `verify-site.mjs` nhận cả basename trần `decor-<id>.glb` và có hash khi kiểm, từ chối ID lạ hoặc hai file cùng ID, gọi bộ kiểm riêng tư hiện có cho JSON GLB như cũ.

- [ ] **Test đỏ.** `maps decor URL ids separately from the 17 interactive model URLs` assert `expect(decorModelUrlsFromGlob({ './models/decor/decor-planter.glb': '/p.glb', './models/decor/decor-unknown.glb': '/u.glb' })).toEqual({ planter: '/p.glb' })`. Trong CLI, giữ fixture GLB tổng hợp hợp lệ, assert kiểm từ chối **1.001 tam giác**, **513 px**, **45.001 byte** và **65 node** từng trường hợp, chấp nhận đúng trần tương ứng. Assert `--dry-run` của decor có `--texture-size 512`, của vật chọn vẫn `1024`, chỉ hiện `<input.glb>` và `<output.glb>`. Từ chối ID lạ, thư mục realpath ngoài nhóm, đích trùng nguồn và symlink đi ra ngoài.
- [ ] **Test đỏ.** Trong verify, `rejects direct-copy decor that exceeds the weighted release budget` dựng `dist` tạm, đặt GLB `planter` **1.000** tam giác (3 vị trí) cùng `wall-shelf` **300** (3 vị trí), assert `expect(report.passed).toBe(false)` và báo **3.900** so với **3.850**. Hạ `wall-shelf` xuống **283** (tổng **3.849**) thì `expect(report.passed).toBe(true)`. Các fixture độc lập kiểm direct-copy trên mỗi cap, basename lạ, ID lặp và riêng tư trong JSON bằng số/khóa tổng hợp. Assert báo cáo chỉ hiện tên trường, không in giá trị. Giữ ca `dist` không có decor và GLB tương tác 1.024 px vẫn đạt. Thêm `decor-layout.ts` và thư mục ứng với glob vào `fakeProject` để CLI test đường thật cùng stub npx hiện có. (lịch sử: mốc 3.850 đã bị thay thế bằng 4.700 ngày 13/12/2026; ca biên hiện hành là 4.700 qua, 4.701 trượt)
- [ ] **Chạy đỏ.** `npx --offline vitest run tests/room/models.test.ts tests/site/room-assets.test.ts tests/site/room-checks.test.ts`. Thấy chưa có nhóm riêng, các bản chép thẳng vẫn lọt.
- [ ] **Cài đặt.** Giữ whitelist vật chọn như cũ. Chọn profile theo thư mục realpath và basename, nhận decor qua `--out` tường minh đúng tên, vẫn nén Meshopt/WebP qua `@gltf-transform/cli@4.5.1`. Dùng output tạm, kiểm cap trên bytes kết quả trước rename. Gọi lại `checkDecorGlb` trên mọi tệp decor của release; tổng có trọng số dùng số triangle đã tính instance bên trong mỗi GLB nhân số vị trí bên ngoài. Gate tổng 8.000.000 byte và JS gzip 250.000 byte tiếp tục áp dụng, các số này vẫn bao gồm decor. Viết docs tên mẫu, thư mục, lệnh offline và điều kiện thay bằng thủ tục sau hai lượt hỏng.
- [ ] **Chạy xanh.** Lặp ba test, chạy `npm run build && npm run verify` khi chưa có GLB decor. Sản phẩm là đường CLI/verify chạy được hoàn toàn với fixture và repo giữa các lần bàn giao.
- [ ] **Commit.** `room: kiểm định và nén GLB nội thất theo ngân sách riêng`.

### Task 5: Tích hợp GLB thật và kiểm toàn bộ luồng

**Files**

- Create `src/room/decor-models.ts`, `tests/room/decor-models.test.ts` và các GLB đạt cổng trong `src/room/models/decor/`: `decor-hall-bench.glb`, `decor-planter.glb`, `decor-window-frame.glb`, `decor-wall-shelf.glb`, `decor-desk-console.glb`, `decor-display-plinth.glb`, `decor-wall-display.glb`. Mẫu đã được controller chốt fallback không có tệp GLB.
- Modify `src/room/decor.ts` (Task 3, `DecorParts`), `src/room/app.ts:38,58,76,302,847,924` (scheduling và hook), `tests/room/app.test.ts:72` (thứ tự và hủy), `tests/e2e/room-house.spec.ts:31,158,302` (ca với GLB thật), `tests/e2e/room-release.spec.ts:26` (tầng phần mềm).

**Interfaces**

- Consumes `DecorParts`, `DECOR_MODEL_URLS`, `DecorPlacement`, `loadModels(ids, urls, hooks): Promise<LoadReport>`, `checkDecorGlb`, `ShellDetails.visibleCeilingRooms()`, `shouldLoadModels`, `modelLifetime.signal` và `requestFrame()` hiện có.
- Produces `DecorParts.replaceModel(id: DecorModelId, model: Group): void` và `DecorParts.modelState(): Readonly<Record<string, 'glb' | 'placeholder'>>`. Thành công thì decor sở hữu model, lỗi thì giữ placeholder và để caller dispose model. `export function loadDecorModels(options: { decor: DecorParts; placements: readonly DecorPlacement[]; urls: Readonly<Partial<Record<DecorModelId, string>>>; signal: AbortSignal; onChange: () => void }): Promise<LoadReport>` từ `decor-models.ts`. `mountRoom` thêm tham số cuối `loadDecor: () => Promise<typeof import('./decor-models')> = () => import('./decor-models')` để test thứ tự bằng Deferred và giữ caller cũ.
- Produces thêm trong `RoomTestHook` `ceilingRooms(): RoomId[]`, `decorState(): Readonly<Record<string, 'glb' | 'placeholder'>>`. Key là placement ID từ Task 3, root bị lược không vào object trả về. Giữ `wallsHidden()`, `screenPoint(id)`, `firstHitAt(x,y)`, `modelState()` và `player()`. Hook chỉ được tạo trong nhánh `hooksBuild && params?.has('room-test')`.

| Mẫu | Số vị trí | Tam giác mục tiêu/tệp | Byte mục tiêu/tệp |
| --- | ---: | ---: | ---: |
| `hall-bench` | 1 | 480 | 30.000 |
| `planter` | 3 | 240 | 24.000 |
| `window-frame` | 1 | 310 | 18.000 |
| `wall-shelf` | 3 | 280 | 30.000 |
| `desk-console` | 1 | 600 | 45.000 |
| `display-plinth` | 2 | 250 | 18.000 |
| `wall-display` | 2 | 200 | 26.000 |
| Tổng | 13 | **3.850** sau nhân vị trí | **191.000** cho 7 tệp  (lịch sử: mốc 3.850 đã bị thay thế bằng 4.700 ngày 13/12/2026; ca biên hiện hành là 4.700 qua, 4.701 trượt) |

- [ ] **Test đỏ.** Dùng GLB hoặc loader tổng hợp, không phụ thuộc tệp Meshy. `loads each enabled decor model once after the initial seventeen-model batch` giữ Deferred của batch 17, assert `expect(decorImport).not.toHaveBeenCalled()` trước khung đầu và khi batch chưa xong, rồi `expect(new Set(requestedDecorIds).size).toBe(requestedDecorIds.length)`. URL lỗi hoặc thiếu để nguyên root placeholder. Release phần mềm kiểm `expect(decorImport).not.toHaveBeenCalled()` kể cả có đường dẫn, hooks SwiftShader vẫn nạp cả hai nhóm theo thứ tự. `normalizes a nested off-centre mesh and keeps its stable raycasting root` kiểm hộp bao nằm trọn envelope, mặt đáy sàn `toBeCloseTo(0)`, tường theo tâm, `expect(rootAfter).toBe(rootBefore)`, `expect(idFromObject(child)).toBeNull()`, albedo giống trước theo cả 5 theme.
- [ ] **Test đỏ.** `discards late decor after dispose without swapping or disposing shared resources twice` trì hoãn callback parse, dispose rồi trả model. Assert `expect(replaceModel).not.toHaveBeenCalled()`, `expect(onChange).not.toHaveBeenCalled()`, geometry/material/texture chung đều `toHaveBeenCalledTimes(1)`. Test đường thành công gắn ba planter chia sẻ tài nguyên, mỗi placeholder cũ được dispose đúng một lần và sau khi bỏ cảnh, tài nguyên model dùng chung cũng đúng một lần. Test alias vật liệu giữa một placement và placeholder của placement khác được tách vòng đời.
- [ ] **Ghi test Chromium trước khi tích hợp.** Giữ route chặn GLB của các ca placeholder cũ. Nhánh mới dùng URL thật, chờ 17 interactive GLB và các placement có tài sản trước khi kiểm, đối chiếu danh sách model được duyệt thay vì chờ model fallback. `furnished Walk crosses all four doors and returns to Hall` dùng input thật/đồng hồ giả, assert `roomOf(player.x, player.z)` theo từng chặng đi/về và chip tương ứng. `keeps all seventeen picks and list openers with real furnishing` ở desktop và Pixel 7, dùng `screenPoint` rồi `firstHitAt`, click/tap thật để mở đúng tiêu đề, chọn lại từ 17 nút theo thứ tự, kiểm focus theo nguồn. Trong Walk đến từng điểm đã đóng băng rồi cast, Overview kiểm cả góc cả nhà và khi tập trung khu. `hides cutaway decor and trim and shows ceilings only once Walk lands` kiểm `ceilingRooms()` rỗng lúc Overview/chuyển, đủ 5 trong Walk, tia thấp qua tường ẩn trúng vật, và ảnh xác nhận không còn phào/khung chắn camera. Release theo dõi request từ trước điều hướng qua lần chọn vật và vào Walk, assert không `.glb`, không GLTFLoader/Meshopt hay hook, collider vẫn chặn người chơi. Axe assert `expect(violations.filter(v => v.impact === 'serious' || v.impact === 'critical')).toEqual([])` ở Overview, Walk và danh sách.
- [ ] **Chạy đỏ tại sandbox.** `npx --offline vitest run tests/room/decor-models.test.ts tests/room/app.test.ts` thấy thiếu đường nạp và swap. `npx --offline playwright test --list --reporter=list` kiểm nhận diện ca. Controller chạy Chromium sau khi có asset hoặc fallback đã chốt.
- [ ] **Nhận và nén offline.** Controller giao `~/work/portfolio-room-assets/out-furnish/<id>/<id>.glb` cùng kết luận duyệt tỉ lệ, chữ/logo, kích thước và lỗ khung cửa sổ. Lane tài sản có trần **300 credit**, dừng khi dư dưới **150** hoặc một bước lỗi hai lần, thực hiện ngoài kế hoạch này. Với cache/công cụ đã có, chạy `npm_config_offline=true node scripts/room-assets.mjs "$input" --out "src/room/models/decor/decor-$id.glb"` cho từng ID đạt. Nếu thiếu optimizer local, nhận GLB đã nén từ controller rồi chạy kiểm tĩnh. Nếu mẫu đã hỏng hai lượt trả phí, controller chốt giữ fallback thủ tục cùng collider, không tiêu thêm credit. Nếu tổng vượt 3.850, controller điều chỉnh lưới theo bảng rồi kiểm lại. Giữ nguyên 17 GLB cũ. (lịch sử: mốc 3.850 đã bị thay thế bằng 4.700 ngày 13/12/2026; ca biên hiện hành là 4.700 qua, 4.701 trượt)
- [ ] **Cài đặt.** Sau khung đầu, chờ batch 17 kết thúc cả khi có lỗi tải từng tệp. Chỉ trong `shouldLoadModels` và khi có URL decor mới import module, nạp từng ID duy nhất theo hàng đợi nhỏ qua `loadModels`, dùng signal cùng vòng đời app. Chuẩn hóa mỗi model trong envelope bằng tỉ lệ đồng nhất, dịch pivot lệch về tâm ngang/đáy hoặc tâm tường. Khung cửa sổ phải hở với pane hiện hành, nếu model lỗi giữ bốn thanh thủ tục. Giữ group anchor/collider, chia sẻ geometry/material/texture giữa các bản sao tĩnh, gắn lại raycast guard của tường cho mesh con mới. Đưa tất cả bản sao vào cảnh hoặc giải phóng donor nếu từ chối, tránh vừa dispose donor vừa dùng tài nguyên của nó. Khi thay thành công dọn từng placeholder đã bỏ và đánh thức vòng vẽ theo nhu cầu; không thêm tiến trình mới vào UI. Giữ renderer và loader trong các chunk lazy sẵn có.
- [ ] **Chạy xanh.** Lặp unit, chạy `npm run check`, `npm run build && npm run verify`, `npx --offline playwright test --list --reporter=list`. **Controller** chạy hai project hook và project release, chụp ảnh mỗi khu ở Dark, Light, Forest, Ocean, Sunset để duyệt tương phản nội thất, đặc biệt trần theme tối và khung cửa sổ; kiểm ảnh Overview cắt tường và Walk có trần. Lưu ảnh ở artifact, không commit. Sản phẩm là bản dựng có GLB đã duyệt, các mẫu fallback đã ghi và suite nghiệm thu trình duyệt.
- [ ] **Commit.** `room: nạp GLB nội thất sau vật tương tác và kiểm hai chế độ`.

### Task 6: Bàn giao cổng và đo Galaxy A06

**Files**

- Create `tests/site/furnished-handoff.test.ts`.
- Modify `docs/room-assets.md:52,73,79` (thêm mục `## Bàn giao nghiệm thu nội thất` sau số đo A06). Các thay đổi nếu buộc cắt giảm là `src/room/furnishing.ts` (Task 1, `FURNISHING`).

**Interfaces**

- Consumes `FURNISHING.baseboards`, `crownMolding`, `doorFrames`, `ceiling`, `lightDecals` và cả bảy `FURNISHING.models[id]`; cổng Task 4 và bằng chứng Task 5. Sản phẩm là bảng controller ghi build/hash, thiết bị, phép đo và quyết định merge.

- [ ] **Test đỏ.** `documents the release build, every furnishing switch and Galaxy A06 merge thresholds` đọc mục mới bằng `readFileSync`. Assert `expect(handoff).toContain('npm run build && npm run verify')`, chứa đường `~/work/portfolio-room-assets/tools/a06/`, cụm `2.000 ms`, `55 FPS`, `10 MB`, cả `Overview`, `Walk`, `chọn đồ`, bước đo lại trước merge và từng key công tắc lấy từ `FURNISHING`. Assert có `dist` riêng với `dist-e2e`, Lighthouse **90** và Axe.
- [ ] **Chạy đỏ.** `npx --offline vitest run tests/site/furnished-handoff.test.ts`. Mục tài liệu nghiệm thu nội thất còn thiếu.
- [ ] **Viết tài liệu và chạy cổng.** Ghi lệnh local `npm test`, `npm run check`, `npm run build && npm run verify`, `npm run build:e2e`, `npx --offline playwright test --list --reporter=list`. Đếm `roomOnlyFiles` bằng `gzipBytes` từ đúng bản release, so trần **250.000 B**. So số tăng gzip theo diff build cùng toolchain tại mốc trước/sau Task 2 cho vỏ và trước/sau Task 3 cho decor, ghi phần tăng thêm của chunk `decor-models` Task 5. Mục tiêu vỏ ≤ 12 KB, decor ≤ 6 KB. Ghi ID/version và digest của cả hai build để ghép QA. Nếu có lỗi môi trường đã biết trong suite, ghi nguyên lỗi và yêu cầu controller chạy lại.
- [ ] **Chạy xanh local.** Lặp test handoff và các cổng local. Sản phẩm độc lập là checklist đã được test, digest và kết quả static từ bản release.
- [ ] **Controller nghiệm thu.** Chạy Playwright đầy đủ trên hai bản build, Lighthouse release `npm run test:performance` (3 lượt cold, phòng trung vị **≥90**, accessibility **≥95** mỗi lượt), rồi `npm run qa`. Kiểm ảnh năm khu × năm theme. Dùng script ngoài repo từ `~/work/portfolio-room-assets/tools/a06/`, adb reverse, tắt cache, xóa storage để đo cold intro trên đúng `dist` vật thật. Ghi hash, GLB đã dùng, viewport/DPR, thời điểm sẵn sàng **≤2.000 ms**, FPS **≥55** cho xoay Overview, đi Walk và chọn đồ có hiệu ứng; heap ổn định **≤10 MB**. Ghi thêm long task, p95 và thời điểm tải đủ để so baseline A06 1.343 ms, ~90 FPS, 6 MB. Nếu trượt, tắt `lightDecals` trước, rồi tắt đúng `models[id]` nặng nhất có bằng chứng hoặc `ceiling` khi phép đo chỉ ra overhead. Nếu trượt budget JS thì bỏ decal rồi giảm phào theo §8b. Dựng và chạy lại cổng bị ảnh hưởng trên đúng digest, lặp A06 cho đến khi đạt. Chặn merge khi còn thiếu phép đo hoặc có ngưỡng chưa đạt.
- [ ] **Commit.** `docs: bàn giao cổng nghiệm thu nhà nội thất và Galaxy A06`. Nếu có cắt giảm, controller ghi công tắc và số đo lại cùng cam kết phát hành.

## Lệch so với gợi ý

- Tách dữ liệu thuần `decor-layout.ts` khỏi `decor.ts` để House và Node xác minh cùng bố cục mà không vướng Three.js hoặc vòng import. Tách `decor-models.ts` để khối đứng sàn sẵn có ngay và phần tải/swap đến sau batch 17. Giữ `gate.ts` và `loader.ts` vì policy, timeout, abort và bảo vệ URI hiện có đã đáp ứng.
- Phào gộp theo khu bằng dải index theo tường. Cách này giữ một mesh/khu dù hai khu nhìn cùng một tường và không kéo cả khu vào một quyết định cutaway. Decor treo dùng mesh tường làm cha và guard raycast theo tường hiện có.
- Dùng basename `decor-<id>` trong thư mục `models/decor/` để nhận đúng nhóm qua tên có hash ở `dist`. Hạn mức chia cho 7 mẫu trong khảo sát là ước lượng, kế hoạch đáp ứng §6 bằng phép đếm **3.850 tam giác sau khi nhân 13 vị trí**, không đặt trần cứng riêng theo từng dòng dự toán. (lịch sử: mốc 3.850 đã bị thay thế bằng 4.700 ngày 13/12/2026; ca biên hiện hành là 4.700 qua, 4.701 trượt)
- Task 6 thêm test hợp đồng tài liệu để controller có thể kiểm checklist và công tắc ngay cả khi thiết bị chưa nối. Hạ ngưỡng hay coi việc chỉ thu được ảnh sạch là hoàn tất phép đo đều không đáp ứng §8b.

## Quét xung đột

| Cặp task | Tạo ra và tiêu thụ, hoặc tệp dùng chung | Kết luận |
| --- | --- | --- |
| 1 → 2 | `ShellDetails`, `ROOM_FINISHES`, `FurnishingOptions`, `shell-details.ts` và unit cùng tệp | 2 mở rộng đúng interface, giữ palette và ownership của 1. |
| 1 → 3 | `FURNISHING.models`, `DecorModelId`, mesh tường nhận cutaway | 3 thêm root decor, không thay mesh/phào hay ID. |
| 1 → 4 | `DecorModelId` qua layout, cap atlas và JS từ 1 | 4 chỉ đọc whitelist layout, tách asset pipeline và giữ cổng cũ. |
| 1 → 5 | `FURNISHING.models`, tường theo theme, resource tree | 5 dùng danh sách đã lọc qua Task 3, giữ albedo decor. |
| 1 → 6 | Tất cả công tắc `FURNISHING`, phần tăng size vỏ | 6 ghi và chỉ đổi công tắc nếu phép đo yêu cầu. |
| 2 → 3 | `app.ts`, `app.test.ts` | 2 giữ overhead và bàn giao camera, 3 ghép collider và ray roots tại điểm khác. |
| 2 → 5 | `app.ts`, `app.test.ts`, `visibleCeilingRooms()` | 5 nối hook đọc trần và nạp model, không điều khiển mode từ hook mới. |
| 2 → 6 | Công tắc trần/decal có hiệu lực và số gzip của vỏ | 6 giữ nguyên API, đo từng công tắc khi cần. |
| 3 → 4 | `DECOR_LAYOUT`, `isDecorModelId`, kiểu placement | 4 import dữ liệu thuần để dùng cùng whitelist và số vị trí. |
| 3 → 5 | `decor.ts`, `DecorParts`, `app.ts`, `app.test.ts`, collider/roots | 5 thêm `replaceModel` trên anchor cũ, không đổi vị trí, collider hay 17 ID. |
| 3 → 6 | Điều kiện fallback theo tier và khối đứng sàn, số gzip decor | 6 xác nhận ở release và lấy mốc đo code sau 3. |
| 4 → 5 | `DECOR_MODEL_URLS`, `checkDecorGlb`, cách đặt tên và thư mục | 5 đưa đúng tên vào glob, mỗi asset vẫn qua cổng 4. |
| 4 → 6 | `docs/room-assets.md`, đường build/verify và số ngân sách | 6 thêm mục nghiệm thu sau số đo, không viết lại CLI. |
| 5 → 6 | Kết quả 17 tia/list, ảnh theme, release/hook digest | 6 dùng bằng chứng đúng build rồi đo trên A06. |

| Task | Tự nhất quán và chạy độc lập |
| --- | --- |
| 1 | Vỏ và test cutaway/theme/dispose dùng được trước trần, decor hay tài sản. |
| 2 | Trần/decal sở hữu bởi shell, kiểm bằng fake RAF trên scene của Task 1. |
| 3 | Layout cùng một dữ liệu cho Walk, dựng khối và test. Chưa cần tệp GLB hoặc cổng mới. |
| 4 | CLI và verify chạy bằng fixture tổng hợp, `dist` rỗng decor vẫn hợp lệ. |
| 5 | Test unit dùng thư viện sẵn có, browser dùng danh sách asset đã duyệt. Mẫu thiếu có fallback được kiểm. |
| 6 | Test hợp đồng checklist chạy offline, bằng chứng browser và A06 thuộc controller và chặn merge nếu còn thiếu. |
