# Tài sản cho phòng 3D

## Xuất từ Meshy

1. Duyệt hình dáng, hướng nhìn và tỉ lệ trong Meshy trước khi tải. Dùng cùng hướng trục Y lên cho các mô hình. Với Duckcy, giữ rig và các clip tên `Idle`, `Wave`, `Thinking` trong GLB.
2. Tải GLB có texture nhúng để dùng cho web. Lưu GLB thô, ảnh nguồn và các bản tải khác trong `~/work/portfolio-room-assets/`, ngoài repository. Đặt tên bản GLB thô theo ID bên dưới hoặc chọn tên đích bằng `--out`.
3. Chạy script từ repository và kiểm tra mô hình trong `/room/` ở cả góc toàn phòng lẫn khi chọn đồ vật. Chỉ đưa GLB đã tối ưu trong `src/room/models/` vào repository. Mỗi GLB thay hình giữ chỗ cùng ID khi tải thành công.

## Nén và kiểm tra

```sh
node scripts/room-assets.mjs ~/work/portfolio-room-assets/duck.glb --dry-run
node scripts/room-assets.mjs ~/work/portfolio-room-assets/duck.glb
node scripts/room-assets.mjs ~/work/portfolio-room-assets/duck-export.glb --out src/room/models/duck.glb
```

Mặc định kết quả nằm ở `src/room/models/<id>.glb`. Dùng `--out` để chọn ID hợp lệ khác trong cùng thư mục. Script đối chiếu thư mục đích theo đường dẫn thực và từ chối nếu đích trỏ tới tệp nguồn. `--dry-run` hiển thị lệnh với ký hiệu thay cho các đường dẫn và không gọi `npx`. Lần chạy thật gọi `npx --yes @gltf-transform/cli@4.5.1 optimize` với meshopt, WebP và giới hạn kích thước texture 1024 px. Script kiểm tệp tạm sau khi nén và chỉ thay tệp đích nếu kết quả đạt ngân sách.

Phòng nạp tệp có buffer fallback EXT meshopt khi `extensionsRequired` chứa `EXT_meshopt_compression`. Loader từ chối buffer fallback chỉ khai báo KHR meshopt.

| Phạm vi | Giới hạn |
| --- | --- |
| Mỗi mô hình | Tối đa 8.000 tam giác, và loader giới hạn mỗi tệp GLB ở 3.000.000 byte khi tải |
| Mỗi texture | Cạnh dài nhất tối đa 1024 px |
| Toàn bộ GLB trong `dist` | Tối đa 8.000.000 byte |
| JavaScript chỉ dùng cho phòng | Tối đa 250.000 byte gzip |

Nếu vượt số tam giác, giảm lưới ở bản nguồn rồi xuất lại. Với tệp báo thiếu kích thước texture, kiểm tra ảnh có nhúng trong GLB dưới dạng PNG, JPEG hoặc WebP. Chạy `npm run build` rồi `npm run verify` để kiểm tra ngân sách toàn bản phát hành.

## GLB nội thất

Tên nguồn đưa vào repository có dạng `src/room/models/decor/decor-<id>.glb`. Bản dựng có tên `decor-<id>.<hash>.glb`. Các ID gồm `hall-bench`, `planter`, `window-frame`, `wall-shelf`, `desk-console`, `display-plinth` và `wall-display`. Cần chỉ định rõ `--out` trong thư mục decor.

```sh
mkdir -p src/room/models/decor
node scripts/room-assets.mjs ~/work/portfolio-room-assets/out-furnish/planter/planter.glb --out src/room/models/decor/decor-planter.glb --dry-run
npm_config_offline=true node scripts/room-assets.mjs ~/work/portfolio-room-assets/out-furnish/planter/planter.glb --out src/room/models/decor/decor-planter.glb
```

Chạy khô chỉ in lệnh đã ẩn đường dẫn. Lệnh nén offline cần `@gltf-transform/cli@4.5.1` có sẵn trong cache npm. Nén Meshopt và WebP với cạnh texture tối đa 512 px.

Tầng phần cứng và bản hooks tải từng mẫu nội thất sau khi batch 17 vật tương tác hoàn tất. Mỗi mẫu thay các khối giữ chỗ tương ứng và giữ collider theo bố cục đã duyệt.

- Hai thư mục chuẩn `models/` và `models/decor/` phải là thư mục thật. Có thể dùng đường dẫn alias dẫn vào đúng thư mục thật. CLI kiểm tên, đường dẫn thực và cặp device/inode để nhận đúng nhóm của GLB đã đăng ký, kể cả qua hard link.
- Mỗi GLB nội thất tối đa 45.000 byte, 1.000 tam giác đã tính số instance, 64 node và cạnh texture 512 px.
- Verify yêu cầu tên trần đúng mẫu trong `models/decor/` và nhận tên có hash trong thư mục phẳng của bản dựng. Cổng từ chối ID lạ hoặc hai tệp cùng ID, đồng thời quét khóa và giá trị JSON của mọi GLB, kể cả thành viên có khóa lặp. Với số, cổng quét token gốc và dạng chuẩn hóa nếu giá trị hữu hạn. Tổng tam giác nội thất tối đa 4.700 sau khi nhân số tam giác mỗi mẫu với số vị trí trong `DECOR_LAYOUT`. Lưới Meshy không đạt mục tiêu ban đầu khi cần giữ hình dạng đã duyệt. Bộ mẫu phát hành dùng 4.612 tam giác theo cách đếm này. Ngân sách toàn bản phát hành vẫn là 8.000.000 byte GLB và 250.000 byte gzip cho JavaScript riêng của phòng.
- Sau hai lượt thử mà một mẫu vẫn trượt cổng hoặc lệch hình dáng hay kích thước đã duyệt, giữ hình thủ tục cho vị trí đó và bỏ tệp GLB của mẫu khỏi thư mục decor.

## ID mô hình

| ID | Đồ vật |
| --- | --- |
| `duck` | Duckcy |
| `bookshelf` | About me |
| `skill-devops` | DevOps skills |
| `skill-languages` | Languages & frameworks |
| `skill-data` | Data & storage |
| `skill-practices` | Engineering practices |
| `project-sblt-cup` | SBLT CUP |
| `project-classes369` | Classes369 |
| `project-investor-ai` | Investor AI |
| `exp-nestscale` | NestScale |
| `exp-utc` | UTC |
| `exp-sfit` | SFIT Club |
| `certificate` | Certificate |
| `contact` | Contact |
| `cv` | Download CV |
| `arcade` | Cloud Rescue |
| `theme-lamp` | Change theme |

## Cổng phát hành và dựng để kiểm thử

`npm run build` tạo bản phát hành trong `dist`. Playwright tự chạy `npm run build:e2e` để dựng bản có hook trong `dist-e2e`. Hai bản preview ở cổng 4322 và 4321 tương ứng. Project release kiểm các biến thể URL trên đúng `dist`. Lighthouse chỉ đo `dist` ở cổng 4323 và vẫn chạy intro theo quy tắc lần ghé đầu. QA đối chiếu digest của cả hai bản. Mục tiêu hiện khung đầu trong 6 giây được nghiệm thu trên điện thoại thật.

Bản phát hành giữ 17 hình giữ chỗ tương tác ở tầng render phần mềm. Tầng này không phát request GLB, không nạp parser và không hiện tiến trình mô hình. Tầng GPU phần cứng vẫn tải GLB. Bản hooks trong `dist-e2e` cũng tải đủ GLB trên SwiftShader để giữ phạm vi kiểm thử mô hình thật.

Trong phép đo Lighthouse cold mobile của controller trên SwiftShader, phòng đạt 63–68 điểm với GLB thật và 91–93 điểm khi bỏ GLB, khi đó TBT khoảng 120 ms. Việc tải và xử lý 17 GLB thêm khoảng 500–600 ms TBT. Các thử nghiệm texture 256 px, bỏ texture và parse tuần tự chỉ đạt 73–78 quanh ngưỡng 75. Chi phí mô hình thật trên GPU được đo riêng trên Galaxy A06 của chủ dự án.

Bộ tài sản có 33 texture WebP, trong đó 16 texture ở 1024 px. Dung lượng GPU sau giải mã và tạo mipmap ước khoảng 100 MB. Nếu điện thoại gặp khó khăn, bước đầu tiên là xuất lại texture ở 512 px.

Các pane nhận màu theme thuộc cảnh cố định. GLB đèn không cần mang node pane. CLI kiểm tối đa 8.000 tam giác trên định nghĩa mesh và cạnh texture 1.024 px sau tối ưu. Loader cắt tải từng tệp ở 3.000.000 byte. Verify lặp kiểm byte và texture trên từng GLB phát hành, đếm tam giác theo số instance, yêu cầu transform hữu hạn và tối đa 64 node. GLB hiện tại lớn nhất có 30 node. Verify cũng kiểm tổng GLB 8.000.000 byte và tổng JS riêng của phòng 250.000 byte gzip.

Khi đưa tài sản mới vào, kiểm cả lỗi giải mã texture, xác nhận thu hồi blob URL và kiểm đường loader không báo model đã tải nếu texture bắt buộc giải mã lỗi.

## Bố cục và điều khiển ngôi nhà

- Sảnh nối bốn phòng Duckcy, Skills, Projects và Experience. `src/room/house.ts` định nghĩa tường, ô cửa, vật cản và điểm đáp. `src/room/registry.ts` đặt 17 đồ vật trong các phòng.
- **Overview** dùng góc nhìn từ trên. Kéo để xoay, dùng bánh xe hoặc chụm ngón để zoom. Chọn sàn hoặc chip để tập trung một phòng. Đóng bảng đưa camera về phòng của vật. Escape khi bảng đóng đưa camera về cả nhà.
- **Walk** dùng góc nhìn ngang mắt. WASD hoặc phím mũi tên để đi, Q/E để xoay, kéo để nhìn. Trên điện thoại, cần gạt trái điều khiển di chuyển và vùng vuốt bên phải điều khiển hướng nhìn. Cửa tự mở khi tới gần. Chọn vật trong tầm 3,5 m hoặc dùng danh sách để đi thẳng tới điểm xem. Chip đưa người chơi tới cửa phòng. Escape đóng game, bảng rồi thoát Walk.
- 17 đồ vật dùng hiệu ứng thủ tục như vẫy tay, mở nắp, rút giấy, nâng cúp hoặc bật màn hình. Các hiệu ứng dùng cùng nhóm mesh với GLB hoặc hình giữ chỗ. Walk và hiệu ứng tải theo nhu cầu. Chế độ giảm chuyển động mở bảng ngay và giữ trình bày tĩnh. Nếu khung hình ngừng khi đang chọn, bảng mở sau khoảng hai giây và vật trở về tư thế gốc.

## Kiểm thử ngôi nhà và giới hạn

`room-house.spec.ts` kiểm hai chế độ, đường đi qua cửa, joystick cảm ứng, thứ tự Escape, bố cục điện thoại và đường danh sách dự phòng. Bản hook bật bằng `/room/?room-test` cung cấp chế độ hiện tại, vị trí Walk, điểm dịch chuyển, trạng thái hiệu ứng và ID tường đang ẩn. Các ca dùng nút thật để kiểm chuyển động chuyển chế độ. `setMode()` của hook chỉ dùng để đặt chế độ vào trạng thái sẵn sàng cho ca kế tiếp.

Ngưỡng Lighthouse tự động của trang phòng vẫn là 75, còn mục tiêu nghiệm thu cho ngôi nhà là điểm trung vị di động ít nhất 90. Bản dựng phần mềm dùng hình giữ chỗ nên kết quả này không đo chi phí dựng GLB thật trên GPU. Phép đo Galaxy A06 gồm thời gian đến khung sẵn sàng, FPS khi đứng yên, đi bộ và xoay Overview, JS heap với mục tiêu tối đa 10 MB và các long task. Kết quả trên máy thật do controller ghi.

## Số đo hiệu năng ngôi nhà

Galaxy A06 (Mali-G57 MC2, khung nhìn 384×692 CSS px, DPR 1,875, màn hình 90 Hz) được đo ngày 13/12/2026 trên bản phát hành của ngôi nhà, phục vụ từ máy dựng qua `adb reverse`, tắt cache và xóa storage của origin để intro chạy như khách mới. Trang sẵn sàng ở 1343 ms (phòng đơn trước đây 973 ms, nay có thêm 17 GLB, tổng 1,5 MB, tải xong ở 1651 ms). FCP và LCP đều 708 ms, CLS 0. Khi tải có bốn long task (456, 412, 111 và 88 ms). FPS đạt mức tối đa của màn hình: 89,8 khi Overview đứng yên, 89,9 khi xoay Overview bằng cảm ứng, 90,2 khi Walk đứng yên, 90,3 khi đẩy cần gạt, 89 khi vuốt để nhìn quanh và 90 khi quay lại Overview, p95 11,2 ms và không khung nào quá 50 ms. Lúc chọn một đồ vật từ danh sách (hiệu ứng cộng bảng) FPS còn 86,6 với một khung 121,8 ms. JS heap theo `Performance.getMetrics` là 6 MB sau khi ổn định, trong ngưỡng 10 MB; `performance.memory` báo 15 MB ngay sau khi sẵn sàng vì còn rác chưa thu. Ở Walk, stage cao 692 px, đúng bằng `innerHeight` và `visualViewport`, nên không thừa dải trống dưới màn hình. Bảng chi tiết dạng tờ trượt cao 485 px, nằm trọn trong khung nhìn. Phép đo này không đo nhiệt độ hay pin khi dùng lâu.

Trước khi có máy thật, controller đo thay bằng Chromium SwiftShader giả lập Pixel 7 với CPU giảm 4 lần: JS mỗi khung 2,7 đến 3,8 ms. Con số đó chỉ phản ánh chi phí JavaScript, không phản ánh GPU. Lighthouse cold mobile của `/room/` đạt 95 đến 96 điểm trên bản phần mềm (bản phòng đơn cũ 91 đến 93).

## Bàn giao nghiệm thu nội thất

### Cổng tại máy dựng

```sh
npm test
npm run check
npm run build && npm run verify
npm run build:e2e
npx --offline playwright test --list --reporter=list
```

`dist` là bản phát hành dùng cho verify, Lighthouse và Galaxy A06. `dist-e2e` bật hook để Playwright kiểm thao tác và GLB thật, kể cả trên renderer phần mềm. Controller chạy Playwright đầy đủ với cả hai bản. Lệnh `--list` chỉ kiểm nhận diện ca. Nếu sandbox làm `tests/flappy-cloud-game/evidence.test.js` lỗi `listen EPERM: operation not permitted 127.0.0.1` hoặc `SyntaxError: Unexpected end of JSON input`, controller chạy lại `npm test` ngoài sandbox để hoàn tất cổng.

### Ngân sách JavaScript và nhận dạng bản dựng

Tính JavaScript riêng của `/room/` bằng `jsReach` trên tất cả trang HTML, `roomOnlyFiles` để loại tệp dùng chung và `gzipBytes` trên từng tệp như cổng verify. Dựng lại các mốc Git từ archive offline với cùng toolchain Node 24.21.0, Astro 7.4.13 và Vite 8.4.0.

| Hạng mục | Mốc trước → sau | JS riêng của phòng (B gzip) | Tăng (B gzip) |
| --- | --- | ---: | ---: |
| Vỏ Task 2, trần và vệt sáng | `6ada1fd` → `b1288ac` | 205.352 → 206.082 | 730 |
| Vỏ từ trước Task 1 đến hết Task 2 | `40dd02d` → `b1288ac` | 202.681 → 206.082 | 3.401 |
| Decor thủ tục Task 3 | `b1288ac` → `633543f` | 206.082 → 207.308 | 1.226 |
| Tải và thay GLB decor Task 5 | `35fc714` → `ad8cc96` | 207.784 → 208.804 | 1.020 |
| Tổng bản release bàn giao | `aa8c99a` | 209.403 | |

Phần tăng của vỏ đạt mục tiêu ≤ 12 KB gzip. Decor thủ tục đạt mục tiêu ≤ 6 KB gzip. Task 5 thêm chunk tải lười `decor-models`, chiếm 330 B gzip trong cả bản Task 5 và bản release bàn giao. Bản release bàn giao tăng 4.051 B so với `6ada1fd` và 3.321 B so với `b1288ac`, còn 40.597 B đến trần cứng 250.000 B.

Cả hai bản dưới đây dựng từ nguồn `aa8c99a4765f081117853dd9fbb9cd404a8b4837`. Digest là SHA-256 của manifest QA, tính từ các dòng `đường-dẫn-tương-đối\0sha256-tệp\n` theo thứ tự đường dẫn. Xác nhận lại digest khi dựng bản dùng để nghiệm thu.

| Bản dựng | Lệnh | Manifest SHA-256 |
| --- | --- | --- |
| Release `dist` | `npm run build` | `57f46d834a4f8a2c1c6455eb5b9a76769938f7f3651c581024368052454ff02f` |
| Hooks `dist-e2e` | `npm run build:e2e` | `bc2d5d8fc7ccd7c70cc4803ae73d8153e5f933a0e7ea2ce607f1e8f1ca6ae847` |

```sh
node --input-type=module -e 'import { artifactManifest } from "./scripts/verify-site.mjs"; for (const dir of ["dist", "dist-e2e"]) console.log(dir, (await artifactManifest(dir)).digest);'
```

### Checklist công tắc `FURNISHING`

Đối chiếu cấu hình trong `src/room/furnishing.ts` với bản dựng. Khi cần tắt một mục, ghi giá trị thay đổi và xác nhận lại các ca chịu ảnh hưởng.

| Công tắc | Hạng mục kiểm |
| --- | --- |
| `FURNISHING.baseboards` | Phào chân tường trong năm khu và khi cắt tường. |
| `FURNISHING.crownMolding` | Phào trần cắt theo tường ở Overview. |
| `FURNISHING.doorFrames` | Khung ở bốn ô cửa và lối đi Walk. |
| `FURNISHING.ceiling` | Trần và đèn trần hiện khi camera đã đáp trong Walk, ẩn khi rời Walk. |
| `FURNISHING.lightDecals` | Vệt sáng sàn trong Walk và chi phí dựng khung hình. |
| `FURNISHING.models["hall-bench"]` | Ghế sảnh và lối qua cửa. |
| `FURNISHING.models["planter"]` | Chậu cây và collider tại ba vị trí. |
| `FURNISHING.models["window-frame"]` | Vùng kính thông thoáng và khung ẩn theo tường. |
| `FURNISHING.models["wall-shelf"]` | Ba kệ treo và trạng thái khi cắt tường. |
| `FURNISHING.models["desk-console"]` | Bàn Skills và đường Walk đi qua. |
| `FURNISHING.models["display-plinth"]` | Hai bệ trưng bày và collider. |
| `FURNISHING.models["wall-display"]` | Hai bảng treo và trạng thái khi cắt tường. |

### Nghiệm thu trên trình duyệt và Galaxy A06

1. Chạy `npm run test:e2e` đầy đủ trên hai bản dựng, rà ảnh năm khu × năm theme và kiểm Axe trên Overview, Walk và danh sách. Số phát hiện Axe mức `serious` và `critical` phải bằng 0.
2. Chạy `npm run test:performance` trên release cho ba lượt cold mobile. Lighthouse `/room/` phải đạt điểm hiệu năng trung vị ≥ 90 và accessibility ≥ 95 ở từng lượt. Thu kết quả unit bằng `npm test -- --reporter=default --reporter=json --outputFile=artifacts/vitest.json`, rồi chạy `npm run qa` để ghép bằng chứng với hai digest thực tế.
3. Dùng script trong `~/work/portfolio-room-assets/tools/a06/`, phục vụ đúng `dist` qua `adb reverse`, tắt cache và xóa storage của origin. Đo cold intro trên Galaxy A06 với GLB thật. Ghi thiết bị, viewport/DPR, danh sách GLB và hash, thời điểm tải đủ, long task và p95 khung hình. Ngưỡng sẵn sàng ≤ 2.000 ms, ≥ 55 FPS riêng cho xoay Overview, đi Walk và chọn đồ có hiệu ứng, JS heap sau ổn định ≤ 10 MB. Mốc để so là 1.343 ms, ~90 FPS và 6 MB ở phép đo phía trên.
4. Nếu A06 trượt, tắt `FURNISHING.lightDecals` trước. Nếu vẫn trượt, dùng phép đo để tắt đúng mẫu `FURNISHING.models[id]` nặng nhất hoặc tắt `FURNISHING.ceiling` khi trần là nguồn chi phí. Nếu vượt ngân sách JS, bỏ decal trước rồi giảm phào theo §8b của thiết kế. Dựng lại và chạy các cổng chịu ảnh hưởng theo digest mới, đo lại trên A06 trước khi merge. Chỉ merge khi đủ bằng chứng và tất cả ngưỡng đạt.

### Bảng controller điền bằng chứng nghiệm thu

| Bằng chứng trên bản nghiệm thu | Kết quả controller |
| --- | --- |
| Commit và SHA-256 manifest release `dist` | `ba81e4e`; digest `b165b6b26254991090206d0a9d582d6d1a4b61f7f3b787b93cc00ac403bac73a` (bản lưu `git archive` của commit, dựng và đo ngày 13/12/2026) |
| Commit và SHA-256 manifest hooks `dist-e2e` | `ba81e4e`; digest `99c483f2a25d6d1efcca03be75956f2e2d9259f51d20e1cd5724af87104e54c8` |
| Playwright cả hai bản, Axe và ảnh năm khu × năm theme | 214/214 qua (desktop, mobile Pixel 7 và release; Axe serious/critical bằng 0 trong các ca đó). Ảnh năm khu × năm theme do controller rà trên bản có GLB thật, đạt |
| Ba lượt Lighthouse, trung vị hiệu năng và accessibility từng lượt | `/room/` hiệu năng 92, 93, 93 (trung vị 93), accessibility 100, 100, 100; `/` và `/projects/` đều 99 và 100 |
| Báo cáo QA, unit, check và verify | `npm run qa` thoát 0; unit 1.017/1.017; `npm run check` 0 lỗi, 0 cảnh báo; verify PASS 12 trang, 0 vấn đề |
| GLB thực tế đã dùng và SHA-256 hoặc manifest kèm theo | 24 GLB, 1.602.124 B qua mạng (1.594.924 B trên đĩa), nằm trong manifest release ở dòng đầu; SHA-256 mười sáu ký tự đầu của bảy mẫu decor: hall-bench `727e6e0c0c3c68c2`, planter `b72fceb90bc28a11`, window-frame `9cfa6c9eb07b55f6`, wall-shelf `6ef0d717b6de7932`, desk-console `aa4966c6220523b2`, display-plinth `fc1df98397b10f28`, wall-display `ad8c952f6318d07c` |
| Galaxy A06, cấu hình renderer, viewport và DPR | Galaxy A06, Chrome 158, ANGLE (ARM, Mali-G57 MC2, OpenGL ES 3.2), khung nhìn 384×692 CSS px, DPR 1,875; bản release phục vụ từ máy dựng qua `adb reverse`, tắt cache, xóa storage origin, ba lượt cold |
| Cold intro, thời điểm sẵn sàng và thời điểm tải đủ | Sẵn sàng (`data-room-ready`) ở 772, 822 và 632 ms (ngưỡng ≤ 2.000 ms, đạt). GLB cuối tải xong ở 2.253, 2.128 và 1.767 ms; mốc này không phải ngưỡng, và 24 GLB đều đến sau khi phòng đã tương tác được. FCP và LCP 360 ms, CLS 0 |
| FPS khi xoay Overview | 79,2, 89,9 và 84,4 FPS (p95 22,2, 11,2 và 22,1 ms); đứng yên 81,8, 89,9 và 88,4. Ngưỡng ≥ 55, đạt |
| FPS khi đi Walk | Đứng yên 87,2; đẩy cần gạt 81,8 (p95 22,2 ms); vuốt nhìn quanh 89; không khung nào quá 50 ms. Ngưỡng ≥ 55, đạt |
| FPS khi chọn đồ có hiệu ứng | 88 FPS, p95 11,2 ms, một khung 55 ms (bảng chi tiết cao 485 px nằm trọn khung nhìn); quay lại Overview 87,5 FPS. Ngưỡng ≥ 55, đạt |
| JS heap sau ổn định, long task và p95 khung hình | Heap sau ép GC qua CDP: 5,9 MB sau tải, 6,1 MB trong Walk, 6,1 MB khi quay lại Overview, và vẫn 6,1 MB sau vòng Walk thứ hai (không tăng; ngưỡng ≤ 10 MB, đạt). `Performance.getMetrics` không ép GC ghi 6, 17 và 11 MB ở ba lượt vì rác chưa thu. Long task khi tải: tối đa 305 ms (lượt hai; lượt một 289 ms), kèm 53 đến 104 ms rải rác; một lượt Walk ghi một task 250 ms; ba vòng Walk và Overview riêng chỉ có task lớn nhất 96 ms. Sau mốc 1.000 ms của lúc tải, long task chỉ còn tối đa 95 ms |
| Công tắc đã đổi, bằng chứng đo lại và quyết định merge | Không đổi công tắc nào: mọi ngưỡng A06 đạt với cấu hình phát hành đầy đủ (12 công tắc bật). Merge vẫn chờ chủ dự án đồng ý |

## Known gaps of the release gates

- **N1.** Ngoại lệ Chatbot dựa vào tên chunk, các marker và khả năng được nạp từ Home. Xác minh nguồn gốc cần đối chiếu với một baseline của entry kế thừa.
- **N2.** QA có thể chấp nhận lượt Playwright chỉ chạy một phần qua regex vị trí vì bộ nhận diện filter chưa bao quát cú pháp này. QA đối chiếu digest của hai bản dựng nhưng chưa so commit trong browser binding với commit nguồn của QA.
- **N3.** QA có thể chấp nhận ba bản sao của một raw Lighthouse vì kiểm tính riêng biệt theo đường dẫn thực.
- **Preflight giải nén và accessor.** Kiểm này được hoãn vì cần tính riêng kích thước đầu ra trước khi Three.js cấp phát. Cap hiện tại giới hạn byte truyền.
