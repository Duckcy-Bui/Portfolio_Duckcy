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

## Known gaps of the release gates

- **N1.** Ngoại lệ Chatbot dựa vào tên chunk, các marker và khả năng được nạp từ Home. Xác minh nguồn gốc cần đối chiếu với một baseline của entry kế thừa.
- **N2.** QA có thể chấp nhận lượt Playwright chỉ chạy một phần qua regex vị trí vì bộ nhận diện filter chưa bao quát cú pháp này. QA đối chiếu digest của hai bản dựng nhưng chưa so commit trong browser binding với commit nguồn của QA.
- **N3.** QA có thể chấp nhận ba bản sao của một raw Lighthouse vì kiểm tính riêng biệt theo đường dẫn thực.
- **Preflight giải nén và accessor.** Kiểm này được hoãn vì cần tính riêng kích thước đầu ra trước khi Three.js cấp phát. Cap hiện tại giới hạn byte truyền.
