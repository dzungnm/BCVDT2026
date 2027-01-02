# Hướng dẫn tự cấu hình Trợ lý Bot Telegram & Zalo cho BCVDT (Miễn phí 100%)

Tài liệu này viết riêng cho cán bộ quản trị **chưa cần kinh nghiệm lập trình**. Tổng thời gian thực hiện khoảng **10 phút**, hoàn toàn miễn phí.

---

## 0. Cần chuẩn bị gì & Quy tắc an toàn thông tin (Đọc trước 1 phút)

### 3 thứ anh/chị cần lấy để dán vào BCVDT
1. **Khóa AI Gemini** (lấy miễn phí bằng tài khoản Gmail đã được phân quyền trên BCVDT).
2. **Mã Bot Telegram** (tạo miễn phí trên Telegram qua `@BotFather`).
3. **Mã Bot Zalo** (tạo miễn phí ngay trong app Zalo qua `Zalo Bot Manager`, không cần Zalo OA doanh nghiệp).

> **🛡 Lưu ý bảo mật bắt buộc tại cơ quan nhà nước (KBNN):**
> - Bot hoạt động ở chế độ **CHỈ ĐỌC** (chỉ tra cứu, phân tích, trích văn bản — không thể sửa hay xóa số liệu BCVDT).
> - **Sổ cái Tabmis (8 tài khoản) và chứng từ chi tiết đã bị khóa cứng trên Bot** — không gửi lên AI kể cả khi gắn tài khoản Admin.
> - Do dùng gói **Gemini miễn phí**, tuyệt đối **không gửi thông tin thuộc danh mục bí mật nhà nước** hay thông tin cá nhân (CCCD, số tài khoản, SĐT) lên nhóm chat.
> - Bot **im lặng với mọi nhóm/người lạ** cho đến khi Admin bấm **Cho phép** trên web BCVDT. Nếu nghi ngờ nhóm có người ngoài, bấm ngay nút đỏ **⛔ Tạm dừng khẩn cấp toàn bộ Bot** trên web để ngắt trong 1 giây.

---

## Phần 1. Lấy khóa AI Gemini miễn phí (từ tài khoản Gmail)

1. Kiểm tra trên web BCVDT (**Quản trị → 1. Người dùng & RBAC**) xem tài khoản Gmail dự kiến dùng cho Bot đã có trong danh sách và đúng vai trò/đơn vị mong muốn chưa.
2. Mở trình duyệt, truy cập: **https://aistudio.google.com/apikey**
3. Đăng nhập bằng **chính tài khoản Gmail đó**.
4. Nếu hiện màn hình chào mừng, tích đồng ý điều khoản → bấm **Continue**.
5. Bấm nút **Create API key** (Tạo khóa API) → chọn dự án mặc định (hoặc tạo dự án mới) → bấm **Create**.
6. Bấm **Copy** để sao chép chuỗi khóa (có dạng bắt đầu bằng `AIza...`, dài khoảng 39 ký tự) và lưu tạm vào Notepad.
   - *Không cần nhập thẻ ngân hàng — dùng trực tiếp gói miễn phí (Free Tier).*

---

## Phần 2. Tạo Bot Telegram miễn phí & bật chế độ riêng tư

1. Mở ứng dụng **Telegram** trên điện thoại hoặc máy tính.
2. Ở ô tìm kiếm, gõ **`@BotFather`** → chọn tài khoản **BotFather có dấu tích xanh chính chủ** → bấm **Start**.
3. Nhắn lệnh: `/newbot`
4. BotFather hỏi **tên hiển thị của bot** → nhập tên dễ nhớ, ví dụ: `Trợ lý BCVDT KV7` → gửi.
5. BotFather hỏi **username của bot** (viết liền không dấu, bắt buộc kết thúc bằng chữ `bot`) → nhập ví dụ: `bcvdt_kv7_bot` → gửi.
6. BotFather trả về một tin nhắn chứa đoạn **`Use this token to access the HTTP API:`** — sao chép toàn bộ dòng mã ngay bên dưới (dạng `1234567890:AAH...`). Đây là **Mã Bot Telegram**.
7. **Bật chế độ riêng tư (rất quan trọng để Bot không đọc lén hội thoại chung trong nhóm)**:
   - Nhắn tiếp cho `@BotFather`: `/setprivacy`
   - Chọn đúng bot vừa tạo (`@bcvdt_kv7_bot`) → chọn **`Enable`**.
   - *(Khi bật Enable, trong nhóm chat bot chỉ nhận tin khi ai đó `@tag` tên bot, trả lời tin của bot hoặc gõ lệnh `/hoi`.)*
8. Mở nhóm Telegram của đơn vị → chọn **Thêm thành viên (Add Members)** → tìm `@bcvdt_kv7_bot` và thêm vào nhóm.

---

## Phần 3. Tạo Bot Zalo miễn phí (không cần Zalo OA trả phí)

> **Lưu ý về gói Zalo Bot miễn phí (Basic):** Tối đa **3 bot**, **50 người dùng/bot**, **3.000 tin nhắn/tháng** (~100 câu trả lời/ngày), và thêm được tối đa **3 nhóm chat** (tính năng nhóm đang ở chế độ Beta của Zalo). Tuyệt đối **không dùng** các công cụ quét QR tài khoản Zalo cá nhân vì có nguy cơ bị Zalo khóa tài khoản vĩnh viễn.

1. Mở ứng dụng **Zalo** trên điện thoại.
2. Ở thanh tìm kiếm, gõ **`Zalo Bot Manager`** → mở trang Official Account **Zalo Bot Manager** → bấm **Nhắn tin**.
3. Trong cửa sổ chat, bấm nút **Tạo bot** (sẽ mở mini app **Zalo Bot Creator**).
4. Điền thông tin tạo bot:
   - **Tên bot**: **Bắt buộc bắt đầu bằng chữ `Bot `** (có dấu cách), ví dụ: `Bot BCVDT KV7`.
   - **Mô tả**: `Trợ lý tra cứu số liệu giải ngân & văn bản KBNN`.
   - Bấm **Tạo bot**.
5. Ngay sau đó, Zalo sẽ gửi một tin nhắn chứa **Bot Token** vào tài khoản Zalo của anh/chị (dạng `123456789:abcdef...` có dấu hai chấm `:` ở giữa).
   - Sao chép **toàn bộ chuỗi Token gồm cả dấu `:`**. Đây là **Mã Bot Zalo**.
6. **Cách thêm Bot vào nhóm Zalo**:
   - Mở lại mini app **Zalo Bot Creator** → chọn bot vừa tạo → tìm mục **Mời bot vào nhóm (Invite bot to group)** → sao chép hoặc chia sẻ **đường link mời bot** vào nhóm Zalo của đơn vị.
   - **Trưởng nhóm (hoặc Phó nhóm)** bấm vào link đó và xác nhận **Thêm Bot vào nhóm**. *(Thành viên thường không tự bấm thêm được.)*
   - *Ghi chú:* Nếu tài khoản Zalo của anh/chị chưa hiện mục *Mời bot vào nhóm* (do Zalo mở theo đợt Beta), anh/chị vẫn nhắn tin trực tiếp **1-1** với `Bot BCVDT KV7` để tra cứu ngay lập tức; khi Zalo mở nhóm cho tài khoản, bot sẽ chạy trong nhóm ngay mà không cần cài lại.

---

## Phần 4. Gắn vào web BCVDT & Kích hoạt (4 bước ngay trên màn hình)

1. Mở trình duyệt vào **https://bcvdt-kv7.cloud.run**, đăng nhập bằng tài khoản **Admin**.
2. Bấm nút **⚙ Quản trị** (góc trên bên phải) → chọn thẻ **6. Trợ lý Bot Chat**.
3. Làm lần lượt từ trên xuống dưới:
   - **Bước 1 — Chọn phạm vi dữ liệu & Tài khoản Gmail mặc định**:
     - Chọn **Tài khoản Gmail mặc định** (tài khoản được phân quyền muốn Bot sử dụng).
     - Kiểm tra 3 ô đã tích sẵn: **Văn bản pháp lý**, **Tiến độ giải ngân, Dự án & Chủ đầu tư**, **Dư tạm ứng (3–6–9 tháng)**. Ô *Đối chiếu* đang tắt mặc định và *Tabmis* đã khóa cứng.
     - Bấm **💾 Lưu toàn bộ cấu hình**.
   - **Bước 2 — Kết nối AI Gemini**:
     - Dán chuỗi `AIza...` lấy ở Phần 1 vào ô **Gemini API Key** → bấm **✓ Lưu & Kiểm tra AI**.
     - Thấy hiện chữ xanh **`✅ Thành công`** là xong (không cần mở *Tùy chọn nâng cao*).
   - **Bước 3 — Kết nối Telegram & Zalo**:
     - Ở thẻ **Telegram**: dán **Mã Bot Telegram** → bấm **🔗 Lưu & Tự động kết nối Telegram**.
     - Ở thẻ **Zalo**: dán **Mã Bot Zalo** → bấm **🔗 Lưu & Tự động kết nối Zalo**.
     - *Máy chủ tự động lấy tên bot, tự tạo khóa bảo mật và tự đăng ký kết nối — anh/chị không cần cài đặt gì thêm.*
   - **Bước 4 — Duyệt nhóm chat & Hỏi thử**:
     - Trước hết, có thể dùng ngay khung **🧪 Hỏi thử Bot ngay tại đây** (bấm 1 trong 3 nút **Mẫu 1 / Mẫu 2 / Mẫu 3** → bấm **▶ Gửi câu hỏi thử**) để xem Bot trả lời chuẩn số liệu chưa.
     - Vào nhóm **Telegram** (hoặc nhóm **Zalo**) đã thêm bot, nhắn lệnh:
       - Trên Telegram: `/id`
       - Trên Zalo (trong nhóm): `@Bot BCVDT KV7 /id` *(hoặc nhắn `/id` nếu chat 1-1)*
     - Quay lại web BCVDT (Bước 4) → bấm **↻ Tải lại danh sách**.
     - Thấy nhóm vừa nhắn hiện ở mục **Nhóm đang chờ duyệt** → kiểm tra đúng **Tài khoản Gmail áp quyền** → bấm **✓ Cho phép**.
     - Kiểm tra thanh trên cùng: nếu thấy nút xanh **▶ Đang TẠM DỪNG — Bấm để Bật Bot**, bấm 1 lần để bật hoạt động chính thức!

---

## Phần 5. Cách sử dụng trong nhóm & Xử lý lỗi thường gặp

### Các lệnh & cách hỏi trong nhóm chat
- **Hỏi bất kỳ câu nào**:
  - Telegram: gõ `@bcvdt_kv7_bot Tiến độ giải ngân năm 2026 hiện tại?` hoặc `/hoi Top 5 dự án còn tồn vốn lớn nhất?` (hoặc bấm **Reply** trực tiếp tin nhắn trước của bot).
  - Zalo: gõ `@Bot BCVDT KV7 Hồ sơ tạm ứng theo NĐ 254 cần gì?` (hoặc bấm **Trả lời** tin nhắn của bot).
- **`/id`**: Xem mã nhóm chat và gửi yêu cầu chờ duyệt lên web BCVDT.
- **`/help`**: Xem nhanh hướng dẫn & câu hỏi mẫu (không tốn lượt AI).
- **`/reset`**: Xóa ngữ cảnh hội thoại cũ để hỏi sang chủ đề mới sạch sẽ.

### 4 lỗi thường gặp & cách xử lý nhanh

| Biểu hiện | Nguyên nhân | Cách xử lý |
| --- | --- | --- |
| Gõ `/id` trong nhóm **Zalo** nhưng Bot không phản hồi | **Zalo chỉ chuyển tin nhắn vào Bot khi được `@tag` tên Bot hoặc bấm Trả lời (Reply)** — gõ `/id` trần sẽ không bao giờ tới máy chủ. | Trong nhóm Zalo, gõ dấu `@` → **bấm chọn tên Bot** trong danh sách gợi ý của Zalo → gõ tiếp `/id` (vd: `@Bot BCVDT KV7 /id`) và gửi. *(Chat 1-1 với Bot thì gõ `/id` trực tiếp được.)* |
| Gõ câu hỏi trong nhóm nhưng Bot im lặng | Nhóm chưa được duyệt, chưa `@tag` tên bot, hoặc Bot đang ở chế độ Tạm dừng khẩn cấp. | 1) Gõ `/id` (Telegram) hoặc `@TênBot /id` (nhóm Zalo) để kiểm tra trạng thái; 2) Vào **Tab 6** duyệt nhóm & đảm bảo Bot đang Bật; 3) Nhớ `@tag` bot hoặc dùng `/hoi`. |
| Bấm **Kiểm tra AI** báo lỗi `400` / `403` / `API key not valid` | Copy thiếu ký tự đầu/cuối của Gemini API Key hoặc khóa đã bị xóa trên AI Studio. | Vào lại `aistudio.google.com/apikey` copy lại đủ chuỗi `AIza...`, dán vào Bước 2 và bấm **Lưu & Kiểm tra AI**. |
| Bot báo *"Nhóm đã đạt giới hạn 30 câu hỏi/giờ"* | Nhóm hỏi nhiều liên tục trong 1 giờ (chức năng bảo vệ hạn mức miễn phí). | Chờ sang giờ tiếp theo, hoặc Admin tăng nhẹ số ở ô **Giới hạn câu hỏi / nhóm / giờ** tại Bước 1. |
| Bot Zalo báo hết hạn mức hoặc lỗi `429` | Gói Zalo Bot miễn phí đã dùng hết 3.000 tin nhắn trong tháng. | Dùng song song trên nhóm **Telegram** (không giới hạn tin nhắn/tháng) trong thời gian chờ Zalo reset hạn mức tháng mới. |
