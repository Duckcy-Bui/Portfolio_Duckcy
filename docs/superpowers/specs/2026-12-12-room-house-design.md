# Portfolio: ngôi nhà nhiều phòng, hai góc nhìn và hiệu ứng chọn đồ — thiết kế

Ngày: 12/12/2026. Người dùng: Đức. Repo: `Duckcy-Bui/Portfolio_Duckcy` (Astro 7.4.13, TypeScript, Node 24, tĩnh, GitHub Pages, duckcy.me). Nhánh làm việc: `feat/room-house`, tách từ `main` tại `c7115fb`. Tài liệu này mở rộng `2026-12-12-portfolio-room-design.md` (phòng 3D đã chạy trên duckcy.me/room/); nó không thay tài liệu đó, và mọi ràng buộc của tài liệu đó vẫn giữ trừ chỗ được nêu rõ dưới đây.

Quy ước: câu nào ghi "Đức nói" là lời hoặc quyết định của Đức. Câu ghi "Claude chốt" là lựa chọn của Claude, Đức chưa duyệt và có thể sửa. Phần "Để người dựng quyết" là việc người lập kế hoạch tự quyết.

## 1. Ý định và lý do

Phòng 3D hiện tại là một phòng vuông, 17 đồ vật, một camera xoay quanh. Đức chụp màn hình cho thấy camera đi ra phía ngoài tường và nhìn thấy mặt ngoài tối đen của tường, nên khách bị tường chắn. Đức muốn thay cả cách khách đi lại: có hai góc nhìn để chọn, góc nhìn thứ 3 là toàn cảnh, góc nhìn thứ 1 là đi bộ trong một ngôi nhà có nhiều phòng để tìm hiểu từng phòng, có hiệu ứng khi di chuyển, và khi chọn một đồ vật thì đồ vật đó có động tác riêng rồi hiện thông tin chi tiết (Đức nói).

Mục đích của trang vẫn là giới thiệu Đức cho nhà tuyển dụng và bạn bè theo cách gây nhớ. Phần 3D là lối vào phụ; 2D vẫn là mặc định (xem tài liệu gốc).

## 2. Mục tiêu, không mục tiêu, phản mục tiêu

Mục tiêu:
- Hết lỗi camera nằm ngoài hoặc sau tường ở mọi cách đi lại, trên máy tính và điện thoại.
- Hai góc nhìn, khách chuyển qua lại bất cứ lúc nào bằng một nút: "Toàn cảnh" (góc nhìn thứ 3) và "Đi bộ" (góc nhìn thứ 1).
- Ngôi nhà có sảnh ở giữa và bốn phòng bao quanh (Đức chọn phương án A).
- Hiệu ứng di chuyển và hiệu ứng riêng cho từng đồ vật khi chọn, rồi bảng thông tin chi tiết.
- Giữ chất lượng đã đạt: Lighthouse `/room/` trung vị di động ≥ 90 (hiện 93/91/91), Axe không có lỗi nghiêm trọng, danh sách 17 đồ vật bằng bàn phím vẫn là lối thay thế đầy đủ.

Không mục tiêu: âm thanh; nhiều người chơi; engine vật lý; kính VR; mô hình GLB mới (dùng lại 17 GLB đã có, xem mục 3); sửa nội dung các trang 2D; đổi chính sách tier phần mềm (mục 3).

Phản mục tiêu (thành công kỹ thuật nhưng vẫn hỏng):
- Khách bị kẹt trong chế độ đi bộ, không thoát ra được (luôn có nút "Toàn cảnh" và phím Esc).
- Hiệu ứng che mất thông tin hoặc làm chậm việc đọc.
- Người bật giảm chuyển động bị rung lắc, bay camera hoặc lắc đầu khi đi.
- Máy yếu (điện thoại tầm trung, bộ dựng phần mềm) bị giật khiến không dùng được.
- Làm rò số điện thoại, ngày sinh, địa chỉ vào bản phát hành (cổng kiểm tra hiện có vẫn chạy).

## 3. Ràng buộc

Giữ nguyên từ tài liệu gốc và các phán quyết đã ghi trong sổ `.superpowers/sdd/2026-12-12-portfolio-room/progress.md` (tệp git-ignore, không cần đọc để dựng):
- Bản phát hành (`npm run build`) không có `window.__room` và không đọc `?room-test`; bản hook (`npm run build:e2e`) có. Mọi trạng thái mới cần cho kiểm thử (chế độ, vị trí khách, trạng thái hiệu ứng) chỉ lộ qua hook của bản e2e.
- Chính sách tier phần mềm (SwiftShader, llvmpipe): bản phát hành giữ vật thay thế bằng khối nguyên thủy và không tải 17 GLB; tier phần cứng tải GLB. Mọi hiệu ứng và chế độ đi bộ phải chạy được với cả khối nguyên thủy lẫn GLB.
- Giới hạn GLB: ≤ 8.000 tam giác (tính cả instancing), texture ≤ 1.024 px, ≤ 64 node, mỗi tệp ≤ 3.000.000 byte. Tài liệu này không thêm GLB.
- Phụ thuộc chạy: chỉ `three` 0.187.0. Không thêm thư viện mới.
- Không để lộ giá trị riêng tư (điện thoại, ngày sinh, địa chỉ) trong trang `/room/`, JS của nó hay tệp JSON; cổng `scripts/room-checks.mjs` và `scripts/verify-site.mjs` phải vẫn xanh.
- Văn bản giao diện bám theo cách hiện có của trang (nhãn tiếng Anh như "Back to the 2D site", riêng liên kết "Xem bản 2D" giữ tiếng Việt). Chuỗi mới: "Overview", "Walk", "Move", "Look" và các thông báo trạng thái liên quan (Claude chốt).
- Chuẩn truy cập: lối thay thế bằng danh sách 17 nút giữ nguyên thứ tự và việc trả tiêu điểm về nút mở; có tôn trọng `prefers-reduced-motion`.
- Thiết bị đo chấp nhận: Galaxy A06 (Mali-G57 MC2, Chrome 158). Hiện: sẵn sàng 973 ms, 85 fps đứng yên, 60 fps khi vuốt xoay. Ngưỡng cho tài liệu này: giữ ≥ 55 fps khi đi bộ và khi vuốt xoay, JS heap không tăng đáng kể so với hiện nay (Claude chốt).

## 4. Trải nghiệm

### 4.1 Ngôi nhà (Đức chọn phương án A: sảnh giữa, bốn phòng quanh)

Một sảnh ở giữa, bốn phòng bao quanh, mỗi phòng nối với sảnh bằng một cửa. Chỗ đặt 17 đồ vật theo nhóm (Đức đã xem và đồng ý sơ đồ này):
- Phòng của Duckcy: vịt `duck`, tủ sách `bookshelf` (About me), `contact`, `cv`.
- Phòng kỹ năng: `skill-devops`, `skill-languages`, `skill-data`, `skill-practices`.
- Phòng dự án: `project-sblt-cup`, `project-classes369`, `project-investor-ai`, máy `arcade`.
- Phòng kinh nghiệm: `exp-nestscale`, `exp-utc`, `exp-sfit`, `certificate`.
- Sảnh: `theme-lamp` (đèn đổi giao diện).

Claude chốt (hình học, người dựng có thể chỉnh miễn giữ các điều kiện sau): sảnh khoảng 5 × 5 m, mỗi phòng khoảng 5 × 5 m, trần 2,6 m, tường dày 0,15 m, cửa rộng 1,2 m và cao 2,1 m; hình dạng chữ thập (bốn phòng ở bốn phía của sảnh, rộng bằng sảnh nên không chồng nhau), mỗi phòng có đúng một cửa ra sảnh. Điều kiện bắt buộc: mọi đồ vật nằm gọn trong phòng của nó, không xuyên tường và cách mặt tường ít nhất 0,05 m, không hai đồ vật nào chồng lên nhau, và từ vị trí xuất phát ở sảnh có đường đi tới trước mặt mọi đồ vật mà không phải đi xuyên đồ vật khác. Các `id`, nhãn, `sourceRef` và mô hình của 17 đồ vật không đổi; chỉ đổi `position`, `rotationY` (và `size` nếu cần).

Màu và vật liệu của nhà vẫn theo năm giao diện (`dark`, `light`, `forest`, `ocean`, `sunset`) qua `theme-scene`; đèn ở sảnh vẫn là nút đổi giao diện.

### 4.2 Góc nhìn thứ 3: "Toàn cảnh" (mặc định khi mở trang, Claude chốt)

Camera ở trên cao nhìn xuống cả ngôi nhà, vẫn xoay và zoom được. Không có mái. Tường quay mặt về phía camera được ẩn hoặc làm trong suốt (kiểu nhà búp bê), tường phía sau camera vẫn thấy. Camera bị giới hạn nằm trong bán cầu phía trên bên ngoài ngôi nhà: nó không bao giờ vào bên trong thể tích của nhà hay nằm sau tường, nên lỗi trong ảnh Đức gửi không thể xảy ra.

Bấm một phòng thì camera bay mượt xuống phòng đó (vẫn nhìn từ trên, gần hơn). Bấm một đồ vật thì chạy hiệu ứng của đồ vật (mục 4.4).

### 4.3 Góc nhìn thứ 1: "Đi bộ"

Camera ngang tầm mắt khoảng 1,55 m, trường nhìn khoảng 70°. Tường, đồ vật và khung cửa là vật cản cứng, khách không đi xuyên được và không ra ngoài ngôi nhà.
- Máy tính: W A S D hoặc phím mũi tên để đi, kéo chuột để xoay đầu, Q và E để xoay bằng bàn phím. Khóa con trỏ (pointer lock) là tùy chọn của người dựng, không bắt buộc.
- Điện thoại: cần gạt ảo bên trái để đi, vuốt phía bên phải để xoay đầu (Claude chốt).
- Chọn đồ vật: đồ vật trong tầm với khoảng 3,5 m và đang nằm trong tầm nhìn được tô viền khi rê tới hoặc nhắm vào; bấm hoặc chạm (hoặc Enter khi đang nhắm) để chọn. Đồ vật xa hơn thì hiện gợi ý "Lại gần hơn".
- Vào chế độ này từ "Toàn cảnh": camera hạ từ trên cao xuống tầm mắt ở cửa của phòng khách đang xem (hoặc ở sảnh nếu chưa chọn phòng). Mở trang lần đầu bắt đầu ở "Toàn cảnh" nên không có chuyện khách vào thẳng chế độ đi bộ.
- Thoát: nút "Toàn cảnh" luôn thấy trên màn hình, và phím Esc (khi không có bảng chi tiết đang mở) đưa về "Toàn cảnh". Esc khi bảng đang mở thì đóng bảng trước.
- Nhớ lựa chọn lần trước trong `localStorage`, bọc `try/catch` và vẫn chạy đúng khi không có (Claude chốt). Nếu giá trị được nhớ là "Đi bộ" thì vẫn bắt đầu ở "Toàn cảnh" trên điện thoại (Claude chốt, tránh làm khách bất ngờ).

### 4.4 Hiệu ứng chọn đồ vật, rồi thông tin chi tiết

Trình tự chung (Đức chốt): chọn đồ vật, đồ vật làm động tác riêng (khoảng 0,8 giây), camera tiến lại gần nếu cần, bảng chi tiết hiện ra. Đóng bảng hoặc chọn đồ vật khác thì đồ vật trước về đúng chỗ cũ, rồi mới tới hiệu ứng mới. Động tác riêng (Claude chốt nội dung, Đức chốt ý "hiệu ứng khi chọn và hiện thông tin chi tiết" và hai ví dụ cúp nâng lên, sách lôi ra khỏi tủ):
- Vịt `duck`: quay mặt về phía khách và vẫy tay (dùng hoạt hình Wave đã có).
- `bookshelf`: một cuốn sách trượt ra khỏi kệ, bay tới trước camera rồi mở ra.
- `contact`: nắp mở ra, các biểu tượng liên kết nổi lên.
- `cv`: một tờ giấy rút ra khỏi khay, bay lên và lật phẳng trước camera.
- Bốn đồ vật kỹ năng: nhấc lên và xoay chậm, các thẻ kỹ năng bay ra xếp thành vòng quanh nó.
- `project-sblt-cup`: cúp nâng lên khỏi bệ và xoay. `project-classes369`, `project-investor-ai`: nhấc lên khỏi bệ và xoay, một màn hình nhỏ bật sáng phía sau.
- `arcade`: màn hình bật sáng, camera tiến sát vào màn hình, rồi bảng chi tiết mở ra với nút "Play" như hiện nay. Trò chơi Cloud Rescue chỉ bắt đầu khi khách bấm "Play" (không tự chạy), nên luồng mở trò chơi, thứ tự phím Esc và việc trả tiêu điểm giữ nguyên.
- `exp-nestscale`, `exp-utc`, `exp-sfit`: nhấc lên, tấm biển tên tổ chức bật ra phía trên.
- `certificate`: khung chứng chỉ rời khỏi tường, bay ra và lật phẳng trước camera.
- `theme-lamp`: đèn sáng lên rồi bảng mở ra với năm nút giao diện như hiện nay. Chọn một giao diện thì giao diện của cả trang đổi và ánh sáng cả nhà đổi theo qua `theme-scene`. Đèn không tự chuyển giao diện khi vừa được chọn.

Vì không thêm GLB, các chi tiết phụ như cuốn sách, tờ giấy, thẻ kỹ năng, biển tên được dựng bằng mã (khối hộp, mặt phẳng, texture chữ vẽ bằng canvas) hoặc tách từ GLB nếu GLB có node tách được; việc chọn cách nào do người dựng quyết. Nếu GLB không tách được cuốn sách khỏi kệ thì dùng một khối sách dựng bằng mã đặt đúng vị trí kệ, và hiệu ứng vẫn phải đọc được rõ ràng trên khối nguyên thủy của tier phần mềm.

Bảng chi tiết (Đức nói "hiện ra thông tin đó chi tiết"): lớn hơn bảng hiện nay. Màn hình rộng: ngăn kéo bên phải khoảng 420 px. Điện thoại: tờ trượt từ dưới lên cao khoảng 70% màn hình (Claude chốt). Nội dung lấy từ dữ liệu đã có: dự án có tên, thể loại, tóm tắt, vai trò, thời gian, công nghệ, liên kết GitHub; kinh nghiệm có tổ chức, vai trò, mô tả, thời gian, nơi làm, thể loại; chứng chỉ có tên, nơi cấp, ngày cấp, mô tả, kỹ năng, liên kết xác minh; nhóm kỹ năng có tên, mô tả và toàn bộ mục. Nếu Đức muốn nhiều chữ hơn dữ liệu hiện có thì Đức sẽ viết bổ sung sau; việc đó không chặn tài liệu này.

### 4.5 Hiệu ứng di chuyển

- Toàn cảnh: bay camera mượt giữa các phòng và các đồ vật, thời gian khoảng 600 ms với đường cong ease sẵn có (`ease` trong `camera.ts`).
- Chuyển chế độ: hạ xuống hoặc nâng lên khoảng 900 ms.
- Đi bộ: rung nhẹ khi bước; cửa trượt vào tường khi khách lại gần trong khoảng 1,5 m, khoảng 0,4 s.
- Tôn trọng `prefers-reduced-motion` và cài đặt "Pause decorations" đã có: không rung khi bước, không bay camera, hiệu ứng đồ vật chuyển trạng thái tức thì (đồ vật ở trạng thái cuối, bảng vẫn hiện), cửa mở tức thì.

## 5. Kiến trúc (gợi ý, người dựng chỉnh)

Mã nằm trong `src/room/`. Đã có: `camera.ts` (OrbitControls, `flyTo`), `scene.ts` (sàn, tường phía sau và hai bên, cửa sổ), `picking.ts` (raycast chọn đồ vật), `registry.ts` (17 đồ vật), `panel.ts` (bảng thông tin), `motion.ts`, `theme-scene.ts`, `duck.ts` (hoạt hình vịt), `app.ts` (nối các phần). Đề xuất tách thêm:
- Mô tả nhà (dữ liệu thuần): các phòng, tường, cửa, hình chữ nhật vật cản; một nguồn duy nhất cho dựng tường, va chạm, nhìn xuyên tường ở Toàn cảnh và kiểm tra đồ vật nằm trong phòng.
- Va chạm đi bộ (hàm thuần, dễ kiểm thử): di chuyển một hình tròn bán kính khoảng 0,3 m trên mặt phẳng, trượt dọc tường thay vì dính.
- Bộ điều khiển đi bộ (bàn phím, chuột, cần gạt ảo, vuốt) tách khỏi bộ điều khiển Toàn cảnh; một máy trạng thái chế độ (`overview`, `walk`, đang chuyển) quyết định bộ nào đang bật và thoát sạch bộ kia.
- Sổ hiệu ứng theo `id` đồ vật: mỗi hiệu ứng có `start`, `finish` (về chỗ cũ), `update(dt)`, và có thể hủy giữa chừng về đúng trạng thái đầu.
- Camera Toàn cảnh: thay giới hạn `cameraRoomLimit` và các giới hạn góc hiện có bằng giới hạn theo hình học nhà, bảo đảm camera ở bên ngoài thể tích nhà.

## 6. Kiểm thử và chất lượng

- Đơn vị: va chạm (không xuyên tường, trượt dọc tường, không ra ngoài nhà, qua được cửa), máy trạng thái chế độ, từng hiệu ứng (bắt đầu, hoàn tất, hủy giữa chừng, về đúng chỗ cũ), mọi đồ vật nằm trong phòng và không chồng nhau, đường đi tới mọi đồ vật tồn tại (tìm đường trên lưới), camera Toàn cảnh không bao giờ vào trong nhà ở một lưới góc nhìn dày.
- E2E (Playwright, dự án desktop và mobile): chuyển qua lại hai chế độ; đi bộ tới và chọn một đồ vật ở mỗi phòng; Esc và nút "Toàn cảnh" thoát đi bộ; cần gạt ảo hoạt động trên mobile; bảng chi tiết và trả tiêu điểm; giảm chuyển động; bản phát hành không có `window.__room`.
- Cổng hiện có phải vẫn xanh: `npm run check`, vitest, `npm run verify`, Playwright, Lighthouse, QA.
- Đo trên Galaxy A06 sau khi xong: fps khi đi bộ và khi xoay, thời gian sẵn sàng, heap.

## 7. Giai đoạn (gợi ý để lập kế hoạch)

1. Ngôi nhà và Toàn cảnh: mô tả nhà, dựng tường và cửa, đặt lại 17 đồ vật, camera Toàn cảnh có giới hạn theo hình học (sửa lỗi tường chắn), nhà búp bê ẩn tường.
2. Chế độ đi bộ: va chạm, điều khiển máy tính và điện thoại, chuyển chế độ, chọn đồ vật trong tầm với, cửa trượt.
3. Hiệu ứng chọn đồ vật và bảng chi tiết lớn.
4. Hoàn thiện: hiệu năng, giảm chuyển động, khả năng truy cập, đo A06, cập nhật tài liệu `docs/room-assets.md` và README.

## 8. Claude tự chốt (Đức xem và sửa)

Mặc định mở trang ở "Toàn cảnh"; nhớ chế độ trong `localStorage` nhưng điện thoại luôn bắt đầu ở "Toàn cảnh"; kích thước nhà (sảnh 5 × 5 m, phòng 5 × 5 m, trần 2,6 m); tầm mắt 1,55 m, trường nhìn 70°; tầm với 3,5 m; cần gạt ảo bên trái và vuốt bên phải; bảng chi tiết ngăn kéo 420 px hoặc tờ trượt 70%; toàn bộ danh sách động tác riêng của từng đồ vật; ngưỡng ≥ 55 fps trên A06; chuỗi giao diện mới bằng tiếng Anh.

## 8b. Quyết định bổ sung sau khi người dựng độc lập đọc tài liệu (Claude chốt, Đức ngủ nên chưa xem)

1. Chọn đồ vật khi đang Đi bộ. Chọn từ cảnh: nếu đồ vật trong tầm với thì camera tự quay và tiến tới một "điểm xem" trước mặt đồ vật trong khoảng 0,6 s (đầu vào bị tạm khóa trong lúc đó), hiệu ứng chạy, rồi bảng mở. Điểm xem của mỗi đồ vật được tính sẵn trong cùng phòng, cách đồ vật từ 1,0 đến 1,9 m (ưu tiên 1,4 m) về phía nó quay mặt, chọn điểm trống gần nhất, và có kiểm thử chứng minh không nằm trong vật cản. Chọn từ danh sách 17 nút khi đang Đi bộ: khách được dịch chuyển tới điểm xem đó (không cần tìm đường), rồi chạy hiệu ứng. Đóng bảng thì đồ vật về chỗ cũ và khách ở nguyên điểm xem, tự đi tiếp được. Thứ tự: bấm, hiệu ứng, bảng mở khi hiệu ứng đạt trạng thái "đã trình bày" (tối đa khoảng 0,8 s; giảm chuyển động thì mở ngay). Nút mở có `aria-expanded="true"` ngay khi kích hoạt; tiêu điểm chuyển vào bảng khi bảng hiện, và trả về nút mở khi đóng như hiện nay.
2. Đi bộ chiếm gần cả màn hình. Vào Đi bộ thì `#room-stage` phủ toàn khung nhìn (`position: fixed`, `100svh`, không dùng API toàn màn hình của trình duyệt), khóa cuộn của trang, ẩn tiêu đề trang và nút chat; cần gạt, vùng vuốt, nút "Overview" và các nút tên phòng nằm trong khung. Thoát thì phục hồi bố cục và vị trí cuộn cũ. Làm như vậy trên cả máy tính, vì phím mũi tên và W A S D xung đột với cuộn trang.
3. Hiệu năng. Lighthouse `/room/` trung vị di động ≥ 90 là ngưỡng chấp nhận của việc này (cổng thực thi trong `room-checks.mjs` là 75, không hạ ngưỡng 90 trong kế hoạch). Mã Đi bộ, cần gạt, va chạm và các hiệu ứng nặng nạp bằng `import()` lười khi khách vào Đi bộ lần đầu hoặc chọn đồ vật lần đầu, không nằm trong gói đầu; đo lại Lighthouse sau giai đoạn 1 và sau giai đoạn 3. Ngân sách JS riêng của `/room/` giữ dưới giới hạn gzip hiện có trong `verify-site.mjs`. Đo Galaxy A06 do Claude làm (qua laptop và adb) sau khi dựng xong; kết quả đo là báo cáo, không chặn việc mở PR. Tiêu chí heap: JS heap ≤ 10 MB (hiện 6 MB).
4. Phần mở đầu lần đầu vào. Giữ lại và đưa vào ngôi nhà: hộp có nắp và vịt đặt đúng chỗ của vịt trong phòng Duckcy (lấy từ `registry`, không còn cố định ở gốc tọa độ), camera đi từ trên cao bên ngoài nhà xuống tư thế "Toàn cảnh" tiêu chuẩn. Nút "Skip intro", tham số `?room-intro` ở bản hook và các kiểm thử của phần mở đầu được cập nhật theo, không bỏ.
5. Chọn phòng trong Toàn cảnh. Có một hàng nút tên phòng bằng DOM (bàn phím và trình đọc màn hình dùng được): "Hall", "Duckcy's room", "Skills", "Projects", "Experience". Bấm nút hoặc bấm sàn của phòng thì camera bay tới phòng đó (cũng gần hơn và vẫn nhìn từ trên). Bấm vào khoảng trống hoặc Esc khi không có bảng thì về toàn cảnh cả nhà, như hiện nay. Trong Đi bộ, các nút tên phòng dịch chuyển khách tới cửa phòng đó. "Phòng khách đang xem" là phòng được chọn gần nhất; chưa chọn thì là sảnh.
6. Đèn `theme-lamp` và trò chơi `arcade`: xem mục 4.4 (đã sửa).

## 9. Để người dựng quyết

Hình học cụ thể của nhà trong các điều kiện ở mục 4.1; cách ẩn tường kiểu nhà búp bê (làm trong suốt, hạ thấp hay ẩn theo góc camera); dùng pointer lock hay không; cách dựng chi tiết phụ của hiệu ứng (tách từ GLB hay dựng bằng mã); thư viện tìm đường chỉ cho kiểm thử thì tự viết trong test, không thêm phụ thuộc chạy.
