# Portfolio: ngôi nhà có nội thất và vỏ phòng hoàn chỉnh — thiết kế

Ngày: 13/12/2026. Người dùng: Đức. Repo: `Duckcy-Bui/Portfolio_Duckcy` (Astro 7, TypeScript, Node 24, tĩnh, GitHub Pages, duckcy.me). Nhánh làm việc: `feat/room-furnished`, tách từ `main` tại `d6b87b2`. Tài liệu này tiếp nối `docs/superpowers/specs/2026-12-12-room-house-design.md` (ngôi nhà nhiều phòng đã chạy trên https://duckcy.me/room/) và bám theo khảo sát chỉ đọc `.superpowers/sdd/2026-12-12-room-house/recon-full-room-3d-report.md` (số liệu ngân sách ở dưới lấy từ đó, tại `main c2986de`).

Quy ước: câu ghi "Đức nói" là lời của Đức. Câu ghi "Claude chốt" là lựa chọn của Claude; Đức đã nói "làm theo đề xuất của bạn" nên các lựa chọn này được coi là đã duyệt, nhưng vẫn có thể sửa.

## 1. Ý định và lý do

Đức nói: "giờ đến 3D cả toàn bộ phòng luôn", và xác nhận cách hiểu: ngoài 17 đồ vật đã có mô hình thật, tường, sàn, cửa, đèn và đồ trang trí cũng phải thành 3D, để mỗi phòng trông như một căn phòng thật chứ không phải hộp trống có đồ đặt vào. Hiện nay sảnh và bốn phòng đều là hộp 5 × 5 m, sàn và tường là một màu phẳng, cửa là hai trụ và lanh tô, không trần, không phào, không đồ nội thất; chỉ phòng Duckcy có thảm và ô kính. Một nhà tuyển dụng đi bộ qua nhà thấy bốn căn phòng gần như giống nhau.

Mục đích của trang không đổi: giới thiệu Đức theo cách gây nhớ. Phần 3D là lối vào phụ, 2D vẫn là mặc định.

## 2. Mục tiêu, không mục tiêu, phản mục tiêu

Mục tiêu:
- Mỗi khu (sảnh, Duckcy, Skills, Projects, Experience) có bản sắc nhìn thấy được ngay khi bước vào: vật liệu sàn và tường riêng, phào chân tường và phào trần, khung cửa có chiều sâu, đèn trần, và ít nhất hai món nội thất hoặc trang trí riêng của khu đó.
- Walk có trần và đèn trần; Overview vẫn nhìn xuống được (trần và phần trang trí gắn tường ẩn theo tường khi che camera).
- Theme sáng, tối, Forest, Ocean, Sunset vẫn đổi màu toàn bộ vỏ nhà; nội thất GLB giữ màu riêng (như 17 GLB hiện có) nhưng phải còn tách được khỏi sàn và tường ở cả năm theme (xem mục 8b, quyết định 1).
- Giữ chất lượng đã đạt trên Galaxy A06: sẵn sàng ≤ 2.000 ms, FPS ≥ 55 ở Overview, Walk và chọn đồ, heap ổn định ≤ 10 MB (hiện 1.343 ms, ~90 FPS, 6 MB), Lighthouse `/room/` ≥ 90 (hiện 95 đến 96 trên bản phần mềm), Axe sạch lỗi nghiêm trọng.

Không mục tiêu: thay 17 GLB hiện có; đổi hiệu ứng chọn đồ hay bảng chi tiết; thêm phòng; vật lý; âm thanh; thư viện mới (chỉ `three` 0.187.0); đổi chính sách tier phần mềm.

Phản mục tiêu (kỹ thuật chạy nhưng vẫn hỏng):
- Nội thất che mất một trong 17 đồ vật, chặn tia chọn, chặn đường tới điểm xem hoặc cửa, hoặc làm hiệu ứng chọn đồ va vào nó.
- Khách bị kẹt vào nội thất trong Walk, hoặc đi xuyên nội thất.
- Máy yếu giật vì thêm draw call, bóng hay texture lớn.
- Theme tối làm trần và vỏ đen đến mức không còn thấy gì (đã gặp ở cửa và tường lần trước).
- Rò số điện thoại, ngày sinh, địa chỉ vào GLB, texture hoặc JS.

## 3. Ràng buộc

Giữ nguyên từ thiết kế ngôi nhà và các gate hiện có:
- Bản phát hành không có `window.__room` hay `?room-test`; hook chỉ có ở `npm run build:e2e`.
- Tier phần mềm (SwiftShader, llvmpipe): giữ vật thay thế bằng khối nguyên thủy, không request GLB nào, không parser; nội thất GLB mới cũng không được tải ở tier này (chỉ hiện khối giữ chỗ hoặc bỏ hẳn nếu là trang trí không va chạm). Tier thiếu WebGL 2, Save-Data, reduced-data dùng danh sách như cũ.
- Giới hạn GLB (gate `checkReleaseGlb` và `glbBudget`): mỗi tệp ≤ 8.000 tam giác, ≤ 64 node, ≤ 3.000.000 byte; tổng GLB toàn `dist` ≤ 8.000.000 byte (hiện 1.507.976); texture nhúng ≤ 1.024 px cạnh dài (33 texture, 16 đã chạm trần, ước ~100 MB GPU sau giải mã, nên nội thất mới dùng texture ≤ 512 px).
- JS riêng của phòng ≤ 250.000 byte gzip (hiện 202.598; còn 47.402). Mã mới phải tải lười (chunk riêng) hoặc rất nhỏ.
- Bóng: tier yếu tắt bóng. Không thêm `PointLight` (đã bỏ vì recompile shader trên A06); đèn trần là mặt phát sáng (emissive) cộng ánh sáng chung.
- Gate riêng tư `findPrivate` quét cả tên khóa, chuỗi, số trong JSON của GLB; Meshy không được nhận ảnh hay prompt có thông tin cá nhân; GLB không chữ đọc được, không logo thật.
- Chuỗi giao diện tiếng Anh theo trang; không thêm chữ mới vào cảnh (nội thất không có chữ).
- Chuẩn truy cập: danh sách 17 nút, thứ tự và tiêu điểm giữ nguyên; nội thất là trang trí, không vào cây truy cập (không có nút, không có nhãn), `prefers-reduced-motion` vẫn tôn trọng.

## 4. Trải nghiệm theo từng phòng (Claude chốt)

Phương án: A + B của khảo sát. A là làm giàu vỏ thủ tục dùng chung; B là bộ 7 GLB nội thất nhỏ dùng lại giữa các phòng. Không chọn C (vỏ GLB riêng cho từng phòng): tệp lớn (0,75 đến 1,6 MB mỗi phòng), khó giữ va chạm và cắt tường, rủi ro A06 cao nhất.

Vỏ dùng chung (A), cho cả năm khu:
- Sàn và tường mỗi khu có vật liệu riêng, tô bằng màu theme nhân với một texture nhỏ dùng chung (atlas ≤ 512 px: gỗ ván, vữa, gạch nhỏ, thảm vải), để theme đổi màu mà bản sắc vẫn khác nhau: sảnh gạch sáng, Duckcy gỗ ấm, Skills sàn ván xanh xám, Projects bê tông mịn, Experience gỗ sẫm.
- Phào chân tường và phào trần chạy theo bốn tường mỗi khu (một mesh gộp mỗi khu), cắt đúng ô cửa; ẩn cùng tường khi cutaway.
- Khung cửa có chiều sâu và nẹp cho bốn ô cửa quanh sảnh (thay hai trụ và lanh tô), vật liệu riêng để dễ thấy so với tường (bài học cửa vô hình lần trước).
- Trần chỉ hiện trong Walk, có hai đến bốn tấm đèn phát sáng mỗi khu và một vệt sáng mềm trên sàn (decal hình tròn, không phải ánh sáng thật). Trong Overview và khi chuyển chế độ, trần ẩn.
- Giữ nóc mở trong Overview; nền trời giữ như cũ.

Nội thất (B), 7 mẫu GLB, 13 vị trí:
- Sảnh: `hall-bench` (ghế chờ dựa tường, ngoài đường đi qua cửa), `planter` (chậu cây thấp ở góc).
- Phòng Duckcy: `window-frame` (khung dày bao ô kính đổi theme đã có ở tường Bắc), `planter`, thảm hiện có.
- Skills: `wall-shelf`, `desk-console` (bàn làm việc thấp, chừa khoảng đứng), `planter`.
- Projects: `wall-shelf`, `display-plinth` (bục cạnh vùng trưng bày), `wall-display` (khung nền họa tiết, không chữ).
- Experience: `wall-shelf`, `display-plinth`, `wall-display`.
Vị trí chính xác do bước lập kế hoạch chốt trên bản đồ 17 vật và 17 điểm xem để không chặn gì; bất kỳ vị trí nào làm hỏng một phép kiểm "17 điểm xem vẫn tới được" thì dời đi.

Hành vi:
- Nội thất không chọn được và không có hiệu ứng. Vật đặc dưới sàn (ghế, bàn, bục, chậu) có collider hình chữ nhật đơn giản; Walk không đi xuyên. Vật gắn tường (kệ, khung, màn) không va chạm, thuộc nhóm tường của nó để ẩn khi cutaway.
- Một món nội thất che tia chọn tới một vật thật thì bị coi là lỗi bố trí (di chuyển), không phải tính năng.
- Tier phần cứng tải nội thất sau khung đầu, sau 17 GLB; tier phần mềm bỏ nội thất GLB (chỉ có vỏ A, vốn thủ tục).

## 5. Kiến trúc (gợi ý, người dựng chỉnh)

- `src/room/shell-details.ts` (mới): dựng phào, khung cửa, trần, tấm đèn và decal sáng từ `house.ts` (đọc hình học tường và ô cửa), trả về nhóm theo khu và theo tường để cutaway.
- `src/room/decor.ts` (mới): bảng đặt nội thất (id mẫu, khu, vị trí, góc, thuộc tường nào hay đứng sàn, collider), loader dùng lại hạ tầng GLB, dọn tài nguyên khi dispose, tải lười.
- `src/room/house.ts`: thêm collider nội thất vào bản đồ va chạm; `walk.ts` đọc cùng bản đồ. `scene.ts`/`theme-scene.ts`: vật liệu theo khu và theo theme (đổi màu, không đổi texture).
- `src/room/models.ts` và `scripts/room-assets.mjs`: registry thêm nhóm decor (tên, kiểm định, nằm trong `src/room/models/decor/` hoặc cùng thư mục với tiền tố `decor-`).
- Texture: một atlas ≤ 512 px dùng chung, nén WebP, sinh từ mã (canvas thủ tục) khi được, tránh tệp nhị phân mới nếu không cần.

## 6. Tài sản Meshy (Claude chốt)

- Bảy mẫu như bảng ở mục 4, mỗi mẫu ≤ 1.000 tam giác (tổng ≤ 4.700 tam giác với 13 vị trí; mốc ban đầu 3.850 đã được thay thế ngày 13/12/2026 vì lưới Meshy không giảm tới đó mà vẫn giữ hình dạng, thực đo 4.612), ≤ 45.000 byte, màu theo bảng màu của `~/work/portfolio-room-assets/PROMPTS.md` (kem ấm, than xanh, xanh ngọc trầm, xanh lá xám, xanh thép, cam đất), low-poly mềm, không chữ, không logo.
- Quy trình giữ như đợt trước (`~/work/portfolio-room-assets/tools/`): text-to-image, image-to-3D, Remesh, Retexture, nén bằng `scripts/room-assets.mjs`. Chạy bởi Codex `room-assets` (có mạng); khóa API chỉ đọc trong script Python, không bao giờ in ra.
- Trần chi tiêu: tối đa 300 credit cho đợt này (ước tính 175 đến 270; số dư trước đợt khoảng 553; khóa hết hạn 19/12/2026 00:00 UTC). Dừng ngay khi chạm trần, khi số dư dưới 150, hoặc khi một bước thất bại hai lần.
- Nếu một mẫu hỏng hai lần thì thay bằng hình thủ tục trong mã (hộp bo tròn có màu), không chi thêm.

## 7. Kiểm thử và chất lượng

- Đơn vị: bảng đặt nội thất không chồng lên 17 điểm đặt, 17 điểm xem, bốn cửa, đường qua cửa; collider nằm trong khu của nó; mọi vật gắn tường có tường chủ; dispose trả sạch tài nguyên; theme đổi màu mọi vật liệu mới.
- Trình duyệt (Playwright, desktop và Pixel 7): vào Walk, đi qua bốn cửa và về; chọn từng vật trong 17 vật bằng tia lẫn danh sách vẫn mở đúng bảng; Overview không còn tường hay phào chắn camera; trần ẩn trong Overview, hiện trong Walk; ảnh chụp từng khu ở theme tối và sáng được đọc bằng mắt.
- Gate: `npm run check`, `npm test`, `npm run verify` (ngân sách GLB, JS gzip, riêng tư), Lighthouse ≥ 90, `npm run qa`.
- Đo Galaxy A06 (kịch bản `scratchpad/phone-measure.mjs` và `phone-walk.mjs`) trên bản phát hành với nội thất; không đạt ngưỡng ở mục 2 thì giảm (bỏ decal, bỏ mẫu nặng nhất) trước khi phát hành.

## 8. Giai đoạn (gợi ý)

1. Vỏ và hạ tầng nội thất bằng mã (Codex `room-dev`), nội thất hiện bằng khối giữ chỗ thủ tục; giá trị phát hành độc lập (phào, khung cửa, trần, vật liệu).
2. Tài sản Meshy 7 mẫu (Codex `room-assets`, chạy song song với giai đoạn 1; không chạm repo portfolio).
3. Tích hợp GLB, bố trí và va chạm từng khu, kiểm thử, ảnh chụp, đo A06, review cả nhánh, PR, merge, kiểm tra trang thật.

## 8b. Quyết định bổ sung sau khi người dựng độc lập đọc tài liệu (Claude chốt)

1. Màu nội thất theo theme: GLB giữ màu albedo riêng (bảng màu kem ấm, than xanh, xanh ngọc, xanh lá xám, xanh thép, cam đất đã chọn vì tách được trên mọi theme), không nhân màu theme. Chỉ vỏ nhà (sàn, tường, phào, trần, cửa) đổi theo theme. Phép kiểm theme là ảnh chụp từng khu ở cả năm theme: nội thất phải còn nhìn tách khỏi sàn và tường.
2. Tier phần mềm: collider của nội thất tồn tại ở mọi tier (đi bộ phải giống nhau). Vật đặc đứng sàn hiện bằng khối giữ chỗ thủ tục cùng kích thước collider để thấy cái mình va vào; vật gắn tường bị bỏ. Không request GLB nội thất nào. Bản `dist-e2e` (hook) tải GLB nội thất trên SwiftShader như 17 GLB hiện có; dự án Playwright release kiểm đường giữ chỗ.
3. Chọn bằng tia: nội thất là vật chắn tia nhưng không chọn được; bấm trúng nội thất giống bấm trúng tường hay sàn (một lần trượt, Overview về toàn nhà như hiện nay). Quy tắc "nội thất không che tia tới vật thật" thành phép kiểm bố trí.
4. Trần cứng JS: 250.000 byte gzip không được nâng. Mã vỏ thêm mục tiêu ≤ 12 KB gzip, `decor.ts` ≤ 6 KB; vượt thì bỏ tính năng (bỏ decal vệt sáng trước, rồi giảm phào), không nâng trần.
5. 17 điểm xem giữ nguyên số: phép kiểm đối chiếu với giá trị hiện tại của `viewPoint()` cho 17 vật (lấy từ `main d6b87b2`); nội thất dời đi, điểm xem không được đổi.
6. Đo A06 do controller chạy bằng kịch bản ngoài repo (`~/work/portfolio-room-assets/tools/a06/`), chặn việc merge vào `main`: không đạt ngưỡng ở mục 2 thì phải cắt (hằng `FURNISHING` có công tắc riêng cho decal vệt sáng, từng mẫu nội thất, trần) rồi đo lại. Kế hoạch phải có các công tắc đó và một bước bàn giao cho controller.
7. Một mẫu Meshy bị coi là hỏng khi vượt giới hạn tam giác hoặc byte, sai định dạng, có chữ hay logo, hoặc controller từ chối khi xem bản dựng (hình khối không đọc được, sai tỉ lệ, ô trống của khung cửa sổ bị lấp). Controller đánh giá khi nhận tệp. Hỏng hai lượt trả phí thì thay bằng hình thủ tục.

## 9. Để người dựng quyết

- Cách tạo texture dùng chung (canvas thủ tục hay WebP đã tạo sẵn) và cách nhân với màu theme mà không thêm shader tùy chỉnh.
- Cấu trúc cutaway cho phào, khung và nội thất gắn tường.
- Vị trí chính xác và góc của 13 nội thất, miễn qua được các phép kiểm ở mục 7.
- Cách mô phỏng vệt sáng trần không dùng `PointLight`.
