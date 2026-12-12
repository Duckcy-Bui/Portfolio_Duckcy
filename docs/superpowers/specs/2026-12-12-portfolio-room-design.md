# Portfolio: phòng 3D "Tham quan phòng của Hải Đức" — thiết kế

Ngày: 12/12/2026. Người dùng: Đức. Repo: `Duckcy-Bui/Portfolio_Duckcy` (Astro 7.4.13, TypeScript, Node 24, tĩnh, GitHub Pages, duckcy.me). Nhánh làm việc: `feat/room` trong bản clone cục bộ `~/work/portfolio-room`; không push khi chưa hỏi Đức.

## 1. Ý định và lý do

Đức muốn portfolio có thêm một lối vào 3D, lấy cảm hứng từ cách Meshy trình bày và từ gói Meshy Pro 1 tháng (giá tháng đầu 26.000 đ, 1.000 credit) mà Đức muốn tận dụng hết. Khách mới vào vẫn thấy trang 2D như hiện nay. Trên trang chủ có một nút to "Tham quan phòng của Hải Đức". Bấm vào thì khách bước vào một căn phòng toàn mô hình 3D, mỗi thông tin của trang 2D là một đồ vật khách bấm vào được.

Lý do giữ 2D làm mặc định: điểm Lighthouse (hiệu năng trung vị di động ≥ 90, tiếp cận ≥ 95, đã là cổng CI), SEO và nhà tuyển dụng đọc nhanh đều cần trang 2D. Phòng 3D là phần thưởng, không phải rào cản.

## 2. Mục tiêu, không mục tiêu, phản mục tiêu

Mục tiêu:
1. Một trang `/room/` dựng cảnh three.js, mỗi mục thông tin của trang 2D có đúng một đồ vật (bảng ánh xạ ở mục 4).
2. Bấm đồ vật thì camera bay tới và mở khung thông tin lấy từ cùng nguồn dữ liệu với trang 2D.
3. Dùng được bằng bàn phím và trình đọc màn hình, trên điện thoại, và khi không có WebGL thì rơi về 2D.
4. Trang 2D không nặng thêm (không có mã three.js trong gói của các trang khác).
5. Đức tận dụng hết 1.000 credit Meshy trong tháng Pro: mọi mô hình đã tải về đủ định dạng trước khi hết kỳ.

Không mục tiêu: thay trang 2D; nhiều phòng; đa người chơi; vật lý; âm thanh bắt buộc; bản tiếng Việt của trang (chưa làm).

Phản mục tiêu (làm được nhưng là thất bại): điểm Lighthouse của các trang 2D tụt dưới ngưỡng; phòng chỉ đẹp mà khách không tìm được thông tin; lộ ngày sinh, địa chỉ hoặc số điện thoại trong cảnh hay trong gói JavaScript của phòng; khóa API Meshy xuất hiện trong trình duyệt hoặc trong repo.

## 3. Ràng buộc

- Stack giữ nguyên: Astro 7.4.13, TypeScript, Node 24, static output, `trailingSlash: 'always'`, GitHub Pages (không đặt được header, nên tệp tài sản dùng tên có mã băm để cache an toàn).
- Dữ liệu: `src/data/portfolio.ts` là nguồn chuẩn cho phòng (dự án, kỹ năng, kinh nghiệm, chứng chỉ, tóm tắt hồ sơ). Các trang 2D about, skills, experience, certificate, contact và hero hiện viết tay nội dung (ví dụ trang Skills có 6 tab, dữ liệu có 4 nhóm), nên dự án này KHÔNG sửa các trang 2D. Lệch nhỏ giữa khung thông tin và trang 2D được chấp nhận; mỗi khung có liên kết "Xem bản 2D". Bản đồ id đồ vật ↔ mục dữ liệu nằm trong `registry.ts` (không có tệp `room.ts` riêng).
- Riêng tư: cảnh và khung thông tin không dùng `dateOfBirth`, `location` của hồ sơ, `phone`/`telephone`. Mã chạy trên trình duyệt của phòng không bao giờ nhập `profile`: nội dung khung thông tin được Astro dựng lúc build từ danh sách trường cho phép (allow-list) và nhúng thành một khối JSON trong trang `/room/`. `verify` quét các gói JS chỉ của `/room/` và HTML của nó, tìm nguyên văn số điện thoại, ngày sinh và địa chỉ, thấy là hỏng. Gói chatbot dùng chung (tải ở mọi trang, kể cả `/room/`) đã chứa các trường này từ trước; việc đó nằm ngoài phạm vi này, khuyến nghị riêng là bỏ chúng khỏi `portfolio.ts`. Chuỗi `experiences[].location` (nơi làm việc) được phép vì trang 2D đã công khai.
- Chuyển động: tôn trọng `prefers-reduced-motion` và cờ `data-effects-paused` / `portfolio-motion` có sẵn. Khi bật thì không bay camera, không xoay tự động; đồ vật vẫn bấm được.
- Chủ đề: năm chủ đề (`dark`, `light`, `forest`, `ocean`, `sunset`) lưu ở `localStorage['portfolio-theme']`. Đèn hoặc cửa sổ dùng cơ chế đổi chủ đề sẵn có của `site.ts` (phải xuất hàm đặt chủ đề ra; hiện nó là riêng tư, và chỉ ghi khoá thì chỉ tab khác mới nghe được qua sự kiện `storage`). Phòng nghe sự kiện `portfolio:themechange` để đổi ánh sáng và cảnh ngoài cửa khi chủ đề đổi từ nơi khác, ví dụ nút trên header.
- Chatbot sẵn có (`src/scripts/chatbot.ts`, `Chatbot.astro`) không viết lại. Nó không có API mở: nút "Chat" trong khung vịt gọi `click()` lên `#chatbot-fab` (SiteLayout đã dựng nút này trên `/room/`); trạng thái chờ đọc từ `aria-busy` của `.chatbot-messages`. Thêm `/room/` vào `internalPaths` của `chatbot.ts` để chatbot dẫn được tới phòng.
- Meshy: khóa API chỉ dùng lúc thiết kế trên máy Đức, không vào repo. Mô hình tạo bằng gói miễn phí theo CC BY 4.0 (phải ghi công); mô hình tạo lúc đang trả phí giữ quyền riêng tư và thương mại sau khi hạ gói. Mọi mô hình phải tạo trong kỳ Pro.
- Không có đoạn mã nào gọi dịch vụ ngoài lúc chạy trên trình duyệt (ngoài proxy chatbot sẵn có).

## 4. Trải nghiệm

Nút lớn trên trang chủ, trong hero, cạnh các nút hiện có (Download CV, Let's Connect, Play Game). Nhãn tiếng Anh vì site là tiếng Anh: "Take a tour of Hai Duc's room" (Claude tự chốt, Đức sửa được). Là một liên kết thường tới `/room/`, nên hoạt động cả khi tắt JavaScript (trang `/room/` khi đó hiện danh sách đồ vật và liên kết về các trang 2D).

Bảng ánh xạ (Đức đã duyệt 12/12):

| Thông tin 2D | Đồ vật trong phòng |
|---|---|
| Hồ sơ và chatbot | Vịt Duckcy ở giữa phòng; bấm mở khung tóm tắt hồ sơ kèm nút "Chat" mở chatbot |
| About | Giá sách có khung ảnh (một mô hình) |
| Skills (4 nhóm) | Thùng container (DevOps), màn hình code (ngôn ngữ), cột CSDL (dữ liệu), hộp dụng cụ (thực hành) |
| Projects (3) | Cúp (SBLT CUP), bàn học (Classes369), tháp biểu đồ (Investor AI) |
| Experience (3) | Thẻ nhân viên (NestScale), mũ tốt nghiệp (UTC), cờ (SFIT) |
| Certificate | Huy chương hoặc khung bằng (hình trung tính, không dùng logo AWS) |
| Contact | Điện thoại hoặc hộp thư (chỉ email công khai và liên kết mạng xã hội) |
| CV | Tập hồ sơ trên bàn; bấm tải CV |
| Game Cloud Rescue | Máy chơi game; khung thông tin có nút Play (nhúng `GameLaunch`, vì `initGameLoader` chỉ gắn vào nút `.cr-cta`) |
| 5 chủ đề giao diện | Đèn hoặc cửa sổ; bấm đổi chủ đề |

17 đồ vật: vịt và 16 món. Tường, sàn, bàn, thảm, rèm và kệ trơn dựng bằng hình khối trong mã, không tốn credit.

Hành vi:
- Camera quỹ đạo: kéo xoay, chuột phải hoặc Shift+kéo dịch, cuộn zoom về phía con trỏ, bấm một lần vào đồ vật bay tới (khách không biết nhấp đúp), Esc hoặc bấm chỗ trống về toàn cảnh, chụm hai ngón trên cảm ứng, giới hạn gần xa. Spike `~/work/bando-phong/web/rooms/engine.mjs` (Three.js r170, Đức đã duyệt cảm giác điều khiển) là nguồn ý tưởng, không phải mã dùng thẳng: nó là ứng dụng top-level-await gắn cứng vào id DOM và dữ liệu của Bản đồ, và bắt phím WASD, mũi tên trên cả cửa sổ (sẽ chặn gõ trong khung chat). Người dựng viết lại thành mô-đun TypeScript, chỉ nghe phím khi canvas có focus. `GLTFLoader` và `MeshoptDecoder` lấy từ gói npm `three` (`three/examples/jsm`, tree-shake), không chép bản vendor.
- Bấm đồ vật: camera bay tới, khung thông tin mở bên phải (điện thoại: tấm kéo từ dưới lên) với nội dung từ `portfolio.ts` qua allow-list, một liên kết "Xem bản 2D" tới đúng trang, nút đóng.
- Hover hoặc focus: đồ vật sáng nhẹ (emissive) và hiện nhãn.
- Vòng vẽ tạm dừng khi tab ẩn hoặc khi trò chơi đang mở (`#cloud-rescue-root` hiện; trò chơi đặt các phần tử anh em ở trạng thái `inert`).
- Vịt: ba trạng thái hoạt hình (đứng chờ, vẫy khi được bấm, ngẫm nghĩ khi chatbot đang chờ proxy).
- Màn hình tải: thanh tiến trình thật theo số byte tải được; nút "Về trang 2D" luôn hiện.
- Bàn phím và trình đọc màn hình: một danh sách HTML các đồ vật theo thứ tự Tab nằm ngoài canvas, mỗi mục là nút có nhãn; Enter mở khung thông tin như bấm chuột. Canvas là `aria-hidden` kèm mô tả.
- Không có WebGL, lỗi tải, hoặc kết nối yếu (`saveData`): trang `/room/` chỉ hiện danh sách và liên kết 2D, không tải three.js.

## 5. Kiến trúc

- `src/pages/room.astro` dùng `SiteLayout`; script phòng nạp bằng `import()` động từ một mô-đun riêng, nên three.js nằm trong gói tải riêng chỉ của `/room/`.
- `src/room/`: `registry.ts` (đồ vật: id, tệp GLB, vị trí, vùng bấm, nhãn, mục dữ liệu nguồn, trạng thái hoạt hình; là nơi duy nhất ánh xạ đồ vật ↔ dữ liệu), `scene.ts` (dựng cảnh), `theme-scene.ts` (chủ đề → màu trời, hướng và cường độ đèn, màu cửa sổ), `camera.ts` (quỹ đạo, bay tới), `panel.ts` (khung thông tin), `a11y.ts` (danh sách bàn phím), `loader.ts` (GLTFLoader + meshopt, tiến trình, hết hạn, rơi về 2D).
- Đồ vật giữ chỗ: mỗi id trong registry có sẵn hình khối thay thế bằng mã (hộp màu đúng kích thước). Khi có GLB cùng id thì thay vào; không có thì dùng giữ chỗ. Nhờ vậy khung chạy được trước khi có mô hình nào.
- Tài sản: `public/room/*.glb` đã nén (meshopt, texture WebP). Script `scripts/room-assets.mjs` chạy `gltf-transform optimize` thủ công trên máy (nó sửa tệp nguồn và cần sharp); kết quả nén được commit. `npm run verify` (đọc `dist/` sau build) chỉ kiểm ngân sách trên `dist/room/*.glb`, không chạy gltf-transform.
- Kiểm gói: `verify` bảo đảm không tệp JS của trang nào ngoài `/room/` chứa three.js, và quét chuỗi riêng tư như mục 3.
- Nút ở trang chủ: thêm vào `LegacyHero.astro` làm phần tử anh em của `.cta-group`, kiểu `btn primary` lớn hơn, có `order` rõ ràng vì `hero.css` dùng `display: contents` ở di động; phải giữ các ràng buộc của `hero.spec.ts` (nhóm nút nằm trong 32 px dưới tiêu đề và kết thúc trên y=844 ở di động).
- Trò chơi: trang `/room/` có `GameLaunch` (nút `.cr-cta`) nằm trong khung thông tin của máy chơi game.

## 6. Tài sản Meshy

Vịt và 16 đồ vật, phong cách thống nhất: low-poly mềm, bảng màu hợp năm chủ đề, vẽ ảnh tham chiếu cùng một lô bằng ảnh AI không giới hạn của Pro rồi mới tạo 3D từ ảnh (kiểm soát hình dáng hơn tạo từ chữ).

Ngân sách (số liệu trang web của Meshy ngày 12/12, cần xem lại lúc dùng): ảnh thành 3D 20 credit (Meshy 7.5/7.1/6), Ultra 2K/4K 25, Meshy 6 Lite 10; texture lúc tạo +10; tách phần +10; low-poly +10; AI Texturing 10; remesh, rigging, animate 0 (trang API ghi rigging 5 và animation 3 mỗi hành động, hai trang không khớp). Dự kiến: vịt khoảng 100 (3 bản nháp Lite rồi 1–2 bản chốt có texture, gắn xương, 4–5 chuyển động), 16 đồ vật khoảng 20–35 mỗi cái (khoảng 480), dự phòng khoảng 400 cho thử lại. Pro có 4 lần thử lại miễn phí mỗi tác vụ.

Quy tắc: đồ vật nhỏ làm bằng Lite; chỉ vịt và vài món chính dùng Ultra. Xuất GLB cho web, USDZ nếu muốn xem AR vịt, STL nếu muốn in móc khóa. Tải hết trước khi hết kỳ.

Ngân sách tài sản (Claude đề xuất, chưa đo): mỗi mô hình ≤ 8.000 tam giác, texture ≤ 1024 px, tổng `public/room` ≤ 8 MB.

Ai làm: Đức tự chạy giao diện web của Meshy (tài khoản và khóa API của Đức không đưa cho agent). Claude hoặc Codex soạn bảng prompt và hướng dẫn phong cách, rồi kiểm và nén từng GLB Đức đưa. Đức duyệt phong cách và bản vịt chốt trước khi tiêu credit cho các món còn lại. Ảnh tham chiếu tạo sau khi trả tiền bằng ảnh AI không giới hạn của Pro; giai đoạn P0 chỉ chuẩn bị danh sách đồ vật, hướng dẫn phong cách và prompt. Tệp gốc (USDZ, STL, FBX, GLB thô) nằm ngoài repo ở `~/work/portfolio-room-assets/`; chỉ GLB đã nén cho web được commit vào `public/room/`.

## 7. Kiểm thử và chất lượng

- Vitest: registry hợp lệ (mọi id có nguồn nội dung tồn tại trong `portfolio.ts`, không đồ vật nào dùng trường riêng tư, mỗi mục 2D có đồ vật), `room.ts` đủ năm chủ đề.
- Playwright (GL phần mềm): `/room/` tải; bấm đồ vật mở đúng khung; đường bàn phím (Tab, Enter, Esc); đường reduced-motion (không bay); đường không WebGL (chỉ danh sách); nút ở trang chủ dẫn tới `/room/`; chủ đề đổi lưu `portfolio-theme`.
- Axe trên `/room/` (cả chế độ có và không có canvas); Lighthouse giữ nguyên cổng cho các trang 2D; thêm kiểm tra không có three.js ngoài `/room/`.
- Ngân sách hiệu năng (Claude đề xuất, chưa đo, chỉnh sau khi có số): gói JS lazy của three.js ≤ 250 KB gzip; cảnh hiện lần đầu ≤ 6 s trong Lighthouse di động; tự giảm chất lượng (pixelRatio ≤ 1.5, tắt bóng) khi `hardwareConcurrency` ≤ 4 hoặc `deviceMemory` ≤ 4; `saveData` hoặc `prefers-reduced-data` thì chỉ hiện danh sách. `scripts/lighthouse-check.mjs` hiện chỉ kiểm `/` và `/projects/`: thêm `/room/` với mốc đầu tiếp cận ≥ 95, hiệu năng ≥ 75.
- Nghiệm thu thật: Đức mở trên Galaxy A06 (máy tầm thấp), cảnh toàn thể ≥ 30 fps. CI chỉ kiểm chức năng bằng GL phần mềm.

## 8. Giai đoạn

P0 (miễn phí, làm trước khi trả tiền Meshy): khung phòng bằng đồ vật giữ chỗ — trang, cảnh, camera, khung thông tin, bàn phím, tải trễ, rơi về 2D, kiểm thử, kiểm gói. Chuẩn bị bộ ảnh tham chiếu và hướng dẫn phong cách.
P1 (kỳ Pro, 1 tháng): tạo, nén, thay mô hình theo id; vịt có hoạt hình; tải đủ định dạng.
P2: đèn và cảnh ngoài cửa theo năm chủ đề; vịt ngẫm nghĩ khi chatbot chờ; cảnh khui hộp lần đầu vào phòng (Đức thích ở spike Phòng); AR cho vịt nếu còn thời gian.
Chỉ trả 26.000 đ khi P0 chạy được. Nhớ tắt tự gia hạn (từ tháng sau 527.000 đ/tháng).
Phát hành: toàn bộ nằm trên `feat/room`; không push hay gộp vào `main` (tự triển khai lên duckcy.me) khi chưa có đồng ý của Đức. `/room/` được lập chỉ mục (có nội dung danh sách), không có mục trên thanh điều hướng, chỉ có nút ở hero; thêm vào `REQUIRED_ROUTES` của `verify-site.mjs` nếu cần.

## 9. Claude tự chốt (Đức xem và sửa)

1. Nhãn nút tiếng Anh "Take a tour of Hai Duc's room".
2. Trang riêng `/room/` thay vì lớp phủ trên trang chủ.
3. three.js trực tiếp (cần cảnh có nhiều đồ vật), không dùng `<model-viewer>`.
4. Khung giữ chỗ bằng hình khối trong mã.
5. Ngân sách tài sản ở mục 6 và hướng giảm khi đo thật.
6. Chủ đề đổi qua đèn hoặc cửa sổ (một trong hai), không thêm nút ngoài cảnh.
7. Cảnh khui hộp để P2, không bắt buộc.
8. Không sửa các trang 2D hiện có; chấp nhận lệch nhỏ nội dung với khung thông tin (mục 3).
9. Bấm vịt mở khung tóm tắt có nút Chat, không mở chat thẳng; About là một mô hình (giá sách có khung ảnh).
10. Đức tự chạy giao diện web Meshy, agent không giữ khóa API; ảnh tham chiếu tạo sau khi trả tiền.
11. Ngân sách hiệu năng ở mục 7 và nghiệm thu trên Galaxy A06.
12. `/room/` được lập chỉ mục, không có mục trên thanh điều hướng; không push hay gộp vào `main` khi chưa có đồng ý của Đức.

## 10. Để người dựng quyết

Bố trí cụ thể trong phòng; hình dáng từng đồ vật; chọn đèn hay cửa sổ; cách điều khiển hoạt hình vịt (clip theo tên hay máy trạng thái); chia gói three.js; cách đặt tên và băm tệp GLB; hiệu ứng viền khi hover.
