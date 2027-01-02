# Thiết kế tích hợp Bot Telegram & Zalo hỏi-đáp BCVDT qua Gemini API

- **Ngày thiết kế**: 2027-01-02
- **Phạm vi dự án**: BCVDT v2.20+ (KBNN Khu vực VII — Thái Nguyên, nhánh `feat/bcvdt-unified`)
- **Mức độ công việc**: Dự án (module mới tích hợp trực tiếp vào backend + Admin UI + kiểm thử + hướng dẫn phối hợp triển khai)

---

## 1. Mục tiêu & Lý do (Intent & Why)

Cho phép cán bộ, lãnh đạo và chuyên viên trong các nhóm chat **Telegram** và **Zalo** đặt câu hỏi bằng tiếng Việt tự nhiên để **tra cứu số liệu giải ngân, dự án, chủ đầu tư, dư tạm ứng 3–6–9, đối chiếu và văn bản chế độ (NĐ 254, NĐ 347, CV 3545/2888)** ngay trên nhóm chat mà không cần mở trình duyệt web, được AI **Gemini** tổng hợp, phân tích và gợi ý giải pháp nghiệp vụ dựa trên **số liệu thật** của BCVDT.

Toàn bộ giải pháp phải:
1. **Miễn phí 100% (0 đồng)** — tận dụng Cloud Run Starter Tier (`https://bcvdt-kv7.cloud.run`), Firestore `bcvdt-db`, Telegram Bot (`@BotFather`), Zalo Bot Platform (`bot.zapps.me`), và **Gemini API Free Tier** lấy từ **tài khoản Gmail được phân quyền tham gia hệ thống BCVDT**.
2. **Tuân thủ tuyệt đối phân quyền RBAC BCVDT** — mỗi nhóm chat (hoặc chat 1-1) được Admin duyệt (whitelist) và gắn với một **email Gmail** đã khai báo trong `accessControl/settings`; mọi truy vấn dữ liệu đều đi qua [`scopeDatasetForUser`](file:///home/antigravity/dzungnm/BCVDT2026/server.js#L1068) nên không bao giờ rò rỉ dữ liệu ngoài đơn vị hay chi tiết Tabmis cho tài khoản không phải Admin.
3. **Chỉ đọc (Read-only)** — bot chỉ tra cứu, phân tích, tư vấn giải pháp; tuyệt đối không tạo/sửa/xóa dữ liệu nghiệp vụ hay thay đổi cấu hình hệ thống từ khung chat.

---

## 2. Mục tiêu, Phi mục tiêu & Điều tuyệt đối tránh

### Mục tiêu (Goals)
- Nhận và trả lời câu hỏi trên **nhóm chat Telegram**, **nhóm chat Zalo (Zalo Bot Platform)**, và **chat 1-1** (nếu được Admin duyệt).
- Gọi **Gemini Interactions API v1** (`POST https://generativelanguage.googleapis.com/v1/interactions`) bằng native `fetch` của Node.js 22 (giữ nguyên kiến trúc **zero npm dependencies** của BCVDT) với **Function Calling** để tra cứu chính xác số liệu thật thay vì để AI đoán số.
- Hỗ trợ 7 công cụ tra cứu read-only: KPI tổng quan, tìm/lọc dự án, tổng hợp theo Chủ đầu tư, so sánh 11 đơn vị giải ngân, Dư tạm ứng 3–6–9 theo tuổi nợ, tổng hợp đối chiếu (tôn trọng ẩn Tabmis với non-Admin), và tìm kiếm trích đoạn 3 văn bản pháp lý trong `public/docs/`.
- Hỗ trợ hội thoại liên tiếp (multi-turn context ngắn theo từng nhóm/chat) và các lệnh nhanh (`/id`, `/help`, `/reset`, `/hoi`).
- Quản trị trọn gói ngay trong modal **Quản trị** của web BCVDT (**Tab 6: Bot Telegram & Zalo**): nhập Gemini API Key, Telegram Bot Token, Zalo Bot Token, chọn model, bấm 1 nút đăng ký/kiểm tra Webhook, duyệt nhóm chờ từ danh sách `/id`, gán email Gmail & niên độ mặc định cho từng nhóm.

### Phi mục tiêu (Non-goals)
- Không thực hiện bất kỳ thao tác ghi/sửa/xóa dữ liệu nghiệp vụ nào từ bot (không duyệt DC/C205a, không sửa Sổ QĐ, không upload file Excel từ chat).
- Không dùng Zalo OA trả phí (GMF) hay thư viện giả lập Zalo cá nhân không chính thức.
- Không dựng lịch gửi báo cáo tự động định kỳ (cron/scheduler) trong giai đoạn này.
- Không trả về biểu đồ hình ảnh hay file `.xlsx` đính kèm trong giai đoạn này (chỉ trả văn bản có cấu trúc gọn, rõ ràng).

### Điều tuyệt đối tránh (Anti-goals)
- **Bịa số liệu (hallucination)**: Bot không được tự ước lượng hay nội suy con số không đến từ kết quả Function Calling. Nếu không có dữ liệu hoặc tài khoản Gmail gắn với nhóm không có quyền xem, bot phải nói rõ.
- **Lộ bí mật (secrets)**: Gemini API Key, Bot Token, và `webhookSecret` tuyệt đối không trả về nguyên bản trong API GET của frontend (chỉ trả dạng che `****xxxx` + cờ `configured: true/false`), không log ra console/auditLogs, không commit lên GitHub.
- **Lộ dữ liệu ngoài quyền (RBAC leak)**: Nhóm chưa có trong whitelist bị từ chối hoàn toàn (chỉ phản hồi lệnh `/id` để lấy mã nhóm gửi Admin duyệt); nhóm đã duyệt bị khóa cứng theo `scopeDatasetForUser(merged, boundUser)`.
- **Vi phạm bất biến BCVDT**: Không sửa [`rebuildProjectsFromLedger`](file:///home/antigravity/dzungnm/BCVDT2026/lib/processors.js), không sửa [lib/offline-builder.js](file:///home/antigravity/dzungnm/BCVDT2026/lib/offline-builder.js), không làm hỏng 32 unit tests hiện có.

---

## 3. Ràng buộc hệ thống

1. **Hạ tầng GCP Starter Tier** (`utopian-breaker-vtpdm`, region `asia-southeast1`, Cloud Run `bcvdt`, Firestore `bcvdt-db`):
   - Không có Secret Manager (chỉ có trên gói nâng cấp) → lưu bí mật bot trong Firestore document riêng `botConfig/settings` (bảo vệ mặc định bởi `match /{document=**} { allow read, write: if false; }` trong [firestore.rules](file:///home/antigravity/dzungnm/BCVDT2026/firestore.rules#L97-L99), chỉ backend Cloud Run đọc/ghi qua IAM). Cho phép override bằng biến môi trường (`GEMINI_API_KEY`, `TELEGRAM_BOT_TOKEN`, `ZALO_BOT_TOKEN`) nếu có.
   - **Vòng đời xử lý webhook & chống trùng lặp (Engineering call)**:
     - Cloud Run Starter Tier mặc định chỉ cấp CPU trong lúc request HTTP đang mở — nếu trả `200 OK` sớm rồi mới chạy Gemini ở nền, CPU sẽ bị bóp (throttle) làm treo/rớt `fetch`.
     - Do đó mọi request webhook có tin nhắn hợp lệ được xử lý **đồng bộ trong phạm vi HTTP request** với **ngân sách timeout cứng 18 giây** (thực tế `gemini-helium` + tool RAM hoàn tất trong 2–5 giây), gửi `sendMessage` xong mới trả `200 OK { ok: true, message: "Success" }`. Với request kiểm tra webhook (`setWebhook`/`testWebhook` không có `message`) hoặc lệnh `/id`/`/help`/`/reset`, trả `200 OK` ngay trong < 50ms.
     - **Chống lặp 2 tầng (RAM + Firestore `botDedup`)**: tầng 1 là RAM LRU Map (TTL 10 phút, tối đa 500 khóa); tầng 2 là Firestore document `botDedup/{platform}_{safeUpdateKey}` (TTL 15 phút, tự dọn tối đa 10 doc quá hạn khi phát sinh tin mới). Nếu Zalo/Telegram retry do mạng chậm sang instance khác, bản sao bị chặn ngay và trả `200 OK` mà không đốt thêm quota Gemini hay gửi tin lặp.
2. **Nền tảng Zalo Bot (`bot.zapps.me` / `docs.zaloplatforms.com`)**:
   - **Hạn mức gói Basic (miễn phí)**: tối đa 3 bot, 50 người dùng/bot, **3.000 tin nhắn/tháng** (~100 tin/ngày), tối đa **3 nhóm chat (Beta)**. Mỗi lần gọi `sendMessage` trừ 1 tin → system prompt yêu cầu trả lời gọn trong **1 tin (≤ 1.900 ký tự)** khi có thể.
   - Base URL chính thức: `https://bot-api.zaloplatforms.com/bot{TOKEN}/{method}` (phân biệt hoa/thường):
     - `GET /getMe` → `{ ok, result: { id, account_name, account_type, display_name } }`
     - `POST /setWebhook` với `{ url, secret_token }` (8–256 ký tự) → `{ ok, result: { url, verification: { ok, outcome, hint } } }`
     - `POST /testWebhook` → kiểm tra lại kết nối webhook
     - `POST /sendMessage` với `{ chat_id: String, text: String }` (1–2.000 ký tự; ưu tiên văn bản thuần để tránh lỗi cú pháp markdown với mã dự án/số liệu)
     - `POST /sendChatAction` với `{ chat_id: String, action: "typing" }` (best-effort, bỏ qua lỗi)
   - Header xác thực webhook: `X-Bot-Api-Secret-Token` (so sánh constant-time bằng `crypto.timingSafeEqual`). Request thiếu/sai secret → HTTP `403`. Request kiểm tra webhook (body rỗng hoặc không có `event_name`/`message`) → HTTP `200 { "message": "Success" }`.
   - **Cấu trúc payload webhook chính thức (`message.text.received`)**:
     - Chấp nhận cả dạng trực tiếp `{ event_name, message }` lẫn dạng bọc `{ ok, result: { event_name, message } }` (unwrap `const evt = body?.result?.message ? body.result : body`).
     - Chỉ xử lý `evt.event_name === 'message.text.received'` (hoặc `evt.message?.message_type === 'CHAT_TEXT'`) và bỏ qua nếu `evt.message?.from?.is_bot === true`.
     - Trường chuẩn bên trong `evt.message`:
       - `message_id`: string (dùng làm `updateKey`)
       - `from.id`, `from.display_name`, `from.is_bot`
       - `chat.id`: string — **luôn dùng `chat.id` để gửi `sendMessage`** (trong chat 1-1 `chat.id === from.id`; trong nhóm `chat.id` khác `from.id`, thường có tiền tố `zgr-` — tuyệt đối không trả lời vào `from.id` vì sẽ nhảy sang tin nhắn riêng)
       - `chat.chat_type`: `'PRIVATE'` hoặc `'GROUP'` (phòng thủ thêm: nếu `chat.chat_type === 'GROUP'` hoặc `String(chat.id).startsWith('zgr-')` hoặc (`chat.id && from.id && chat.id !== from.id`) thì phân loại là `'group'`, ngược lại `'private'`)
       - `chat.title || chat.name`: nếu Zalo có gửi thì lấy làm `chatTitle`, nếu thiếu trong nhóm thì mặc định `Nhóm Zalo ${chat.id.slice(0, 12)}` (Admin có thể đặt lại tên hiển thị trong Tab 6).
       - `text`: string — trước khi nhận diện lệnh (`/id`, `/hoi`, `/help`, `/reset`), tự động bóc tiền tố `@<botDisplayName>` hoặc `@<botAccountName>` (không phân biệt hoa/thường) nếu có.
   - Trong nhóm chat Zalo, server Zalo tự lọc sẵn và chỉ đẩy event khi người dùng `@mention` bot hoặc trả lời (quote) tin nhắn của bot.
3. **Nền tảng Telegram Bot (`api.telegram.org`)**:
   - Base URL: `https://api.telegram.org/bot{TOKEN}/{method}` (`getMe`, `setWebhook`, `deleteWebhook`, `getWebhookInfo`, `sendMessage`, `sendChatAction`).
   - Header xác thực webhook: `X-Telegram-Bot-Api-Secret-Token` (1–256 ký tự `[A-Za-z0-9_-]`, so sánh constant-time).
   - Giới hạn độ dài `sendMessage`: **4.096 ký tự** (cắt gọn ở ngưỡng 3.900 ký tự).
   - Trong nhóm chat (`chat.type === 'group' || chat.type === 'supergroup'`): phản hồi khi tin nhắn chứa `@<botUsername>`, là reply tới tin nhắn của bot (`reply_to_message.from.is_bot && username === botUsername`), hoặc bắt đầu bằng `/hoi`, `/ask`, `/id`, `/help`, `/reset` (kể cả dạng `/id@botUsername`).
4. **Gemini API Free Tier**:
   - Endpoint: `POST https://generativelanguage.googleapis.com/v1/interactions` với header `x-goog-api-key`.
   - Model mặc định: `gemini-helium`; tự động fallback sang `gemini-3.5-flash-lite` khi gặp HTTP `429` (rate limit) hoặc `503` (overloaded).
   - `tools` và `system_instruction` là **interaction-scoped** → phải gửi lại ở **mọi** request (kể cả khi truyền `previous_interaction_id` trong vòng lặp tool call hoặc lượt chat tiếp theo).
   - Free Tier lưu `previous_interaction_id` trong 1 ngày → nếu API trả `404` / `INVALID_ARGUMENT` do interaction cũ hết hạn, tự động retry 1 lần không kèm `previous_interaction_id`.
   - Lưu ý quyền riêng tư Free Tier: chỉ truyền dữ liệu tóm tắt tối thiểu trả về từ tool (giới hạn top N dòng, không dump toàn bộ DB) để vừa nhanh, vừa tiết kiệm token, vừa hạn chế phạm vi dữ liệu gửi ra ngoài.
5. **Quy tắc nghiệp vụ kế toán & đồng nhất RBAC với Web UI (Engineering calls)**:
   - **Đơn vị lưu trữ thực tế**: `projects` (`khv26`, `tt26`, `khv25`, `tt25`) lưu theo **Triệu đồng**; riêng `advance_groups` / `advance_summary` (mốc v6) lưu chính xác theo **Đồng (VND)** — tool `get_advances_report` phải dùng [`deriveAdvanceSummaryFromGroups`](file:///home/antigravity/dzungnm/BCVDT2026/lib/processors.js#L1348) và quy đổi rõ ràng sang **Triệu đồng** (kèm `VND` gốc khi cần) để đồng nhất 100% với Tab 3.
   - Tách biệt rõ **Chủ đầu tư (CĐT)** với **11 Đơn vị thực hiện giải ngân** (`NV 1`, `NV 3`, `NV 4`, `PGD 1–8`; `Thái Nguyên (ALL)`).
   - `C302` (thu hồi tạm ứng) không cộng vào số giải ngân Tab 1 & Tab 2; `CKC` chưa kết sổ không cộng vào Tổng GN Tabmis; ẩn `#DIV/0!` (hiển thị `—` khi `KHV = 0`).
   - **Khớp chặt RBAC của web UI** (không mở rộng quyền qua bot):
     - Dữ liệu mọi tool luôn đi qua [`scopeDatasetForUser`](file:///home/antigravity/dzungnm/BCVDT2026/server.js#L1068).
     - **Tab Đối chiếu (`get_reconcile_summary`)**: chỉ cho phép và chỉ khai báo trong danh sách `tools` gửi Gemini khi `boundUser.isAdmin || boundUser.allowedTabs.includes('reconcile')` (tức tài khoản `leader` không có tab `reconcile` trong `extraTabs` sẽ không truy vấn được số liệu đối chiếu, khớp 100% web UI). Khi non-Admin có quyền `reconcile`, chỉ thấy ĐTKB ↔ THBC và **tuyệt đối ẩn Tabmis**.
     - **Niên độ đã đóng (`meta.status === 'closed'`)**: giống `GET /api/years`, tài khoản không phải Admin **chỉ được tra cứu các niên độ đang mở (`active`)**; nếu `defaultYear` của nhóm bị Admin đóng về sau, bot tự lùi về niên độ `active` mới nhất cho tài khoản non-Admin (chỉ Admin mới tra cứu được niên độ đã đóng).

---

## 4. Các phương án đã cân nhắc & Lý do chọn

| Phương án | Mô tả | Đánh đổi | Quyết định |
| --- | --- | --- | --- |
| **PA1: Webhook tích hợp trực tiếp vào `server.js` (Cloud Run) + Gemini Function Calling** | Thêm 2 webhook + module `lib/chat-bot.js` + Admin UI Tab 6 ngay trong BCVDT hiện tại. | 0 đồng, 1 hệ thống duy nhất, chạy 24/7, không qua bên thứ 3, dùng trực tiếp `scopeDatasetForUser` và `public/docs/`. Cold start 1–3s cho câu đầu. | **ĐÃ CHỌN** |
| **PA2: Nền tảng trung gian (n8n / Make)** | Nối Telegram/Zalo qua n8n tới API BCVDT và Gemini. | Cần thêm server/phí duy trì, dữ liệu đi qua trung gian, khó bảo toàn RBAC & tra cứu văn bản nội bộ. | Loại |
| **PA3: Script Polling chạy cục bộ trên máy văn phòng** | Node.js gọi `getUpdates` từ máy cá nhân. | Tắt máy/mất mạng là ngưng; rủi ro lưu credential GCP trên máy trạm. | Loại |

---

## 5. Kiến trúc chi tiết

### 5.1. Cấu trúc file thay đổi / thêm mới

| File | Hành động | Vai trò |
| --- | --- | --- |
| `lib/chat-bot.js` | **Tạo mới** | Toàn bộ lõi bot: quản lý `botConfig/settings`, dedup update, xác thực chữ ký webhook Telegram & Zalo, chuẩn hóa message, bộ 7 read-only tools BCVDT + bộ lập chỉ mục & tìm kiếm văn bản `public/docs/*.html`, vòng lặp Gemini Interactions API Function Calling (tối đa 5 vòng), chia nhỏ tin nhắn (2000/4096 ký tự), quản lý phiên `botSessions`. |
| `server.js` | **Cập nhật nhỏ** | Khai báo 2 route public (xác thực bằng secret header, không cần Firebase JWT): `POST /api/webhooks/telegram` và `POST /api/webhooks/zalo`; khai báo 5 route Admin-only (`/api/admin/bot-config` GET/PUT, `/api/admin/bot-webhook/register` POST, `/api/admin/bot-test` POST, `/api/admin/bot-pending/approve` POST); truyền helper `loadScopedDatasetForEmail(year, email)` và `logAudit` vào `lib/chat-bot.js`. |
| `public/index.html` | **Cập nhật nhỏ** | Thêm Tab `6. Bot Telegram & Zalo` (`data-admin-tab="bots"`, `#admin-panel-bots`) vào `#admin-modal`. |
| `public/app.js` | **Cập nhật nhỏ** | Logic tải/lưu cấu hình bot, nút 1-click đăng ký & kiểm tra Webhook Telegram/Zalo, nút kiểm tra Gemini API Key, bảng quản lý danh sách nhóm được duyệt & mục **Yêu cầu chờ duyệt (`/id`)**, kèm hộp hướng dẫn tóm tắt 3 bước ngay trong UI. |
| `tests/chat-bot.test.mjs` | **Tạo mới** | Unit tests cho toàn bộ lõi bot: xác thực secret token (hợp lệ/sai/thiếu), parse payload Telegram & Zalo (1-1 & nhóm, dạng bọc & trực tiếp), lọc trigger nhóm (`@mention`/reply/`/hoi`), bảo vệ RBAC (ẩn Tabmis với non-Admin, lọc đúng đơn vị PGD), 7 read-only tools (KPI, tìm dự án, CĐT, so sánh đơn vị, dư tạm ứng 3-6-9, đối chiếu, tra cứu văn bản NĐ 254/347/CV 3545), vòng lặp Function Calling mock + fallback model `gemini-3.5-flash-lite`, cắt tin nhắn dài theo giới hạn 2000/4096 ký tự, không lộ API key/token ra response admin GET. |
| `docs/huong-dan-cau-hinh-bot.md` | **Tạo mới** | Hướng dẫn tiếng Việt trực quan từng bước dành riêng cho Admin phối hợp thao tác ngoài hệ thống (Google AI Studio, Telegram `@BotFather`, Zalo Bot Manager, và gắn vào BCVDT). |

### 5.2. Mô hình dữ liệu Firestore (`bcvdt-db`)

Cả 2 collection mới đều nằm dưới nhánh default-deny của [firestore.rules](file:///home/antigravity/dzungnm/BCVDT2026/firestore.rules#L97-L99) (chỉ server IAM truy cập, client bị chặn 100%):

1. **`botConfig/settings`**:
```json
{
  "enabled": true,
  "gemini": {
    "apiKey": "AIza...",
    "model": "gemini-helium",
    "fallbackModel": "gemini-3.5-flash-lite",
    "accountEmail": "bot-owner@gmail.com"
  },
  "telegram": {
    "enabled": true,
    "botToken": "123456:ABC...",
    "botUsername": "bcvdt_kv7_bot",
    "webhookSecret": "tgs_32hex..."
  },
  "zalo": {
    "enabled": true,
    "botToken": "987654:XYZ...",
    "botName": "Bot BCVDT KV7",
    "webhookSecret": "zls_32hex..."
  },
  "defaultYear": 2026,
  "defaultBoundEmail": "tonghop.nv1@gmail.com",
  "securityPolicy": {
    "allowLegalDocs": true,
    "allowDisbursement": true,
    "allowAdvances": true,
    "allowReconcile": false,
    "blockTabmisAlways": true,
    "rateLimitPerChatPerHour": 30
  },
  "approvedChats": [
    {
      "platform": "telegram",
      "chatId": "-1001234567890",
      "chatType": "group",
      "title": "Nhóm Giao ban NV1",
      "boundEmail": "tonghop.nv1@gmail.com",
      "defaultYear": 2026,
      "active": true,
      "approvedAt": "2027-01-02T08:00:00Z",
      "approvedBy": "dzungnguyen1703@gmail.com"
    }
  ],
  "pendingChats": [
    {
      "platform": "zalo",
      "chatId": "5128471675483426707",
      "chatType": "group",
      "title": "Nhóm PGD 1",
      "lastSenderName": "Nguyễn Văn A",
      "lastSeenAt": "2027-01-02T08:05:00Z"
    }
  ],
  "updatedAt": "2027-01-02T08:05:00Z",
  "updatedBy": "dzungnguyen1703@gmail.com"
}
```
- **Lưu ý bảo mật khi trả cho UI Admin (`GET /api/admin/bot-config`)**:
  - `gemini.apiKey`, `telegram.botToken`, `zalo.botToken` không bao giờ trả nguyên văn; trả `{ configured: true, masked: "AIza...9xYz" }`.
  - Khi Admin lưu (`PUT /api/admin/bot-config`), nếu ô nhập key/token để trống hoặc giữ nguyên chuỗi masked → giữ nguyên bí mật cũ trong Firestore; chỉ ghi đè khi Admin nhập giá trị mới (hoặc bấm nút "Xóa key").
  - `webhookSecret` được server tự sinh ngẫu nhiên 32 ký tự hex (`[a-f0-9]{32}`) lần đầu kích hoạt (không cần Admin tự nghĩ).

2. **`botSessions/{platform}_{sanitizedChatId}`**:
```json
{
  "platform": "telegram",
  "chatId": "-1001234567890",
  "lastInteractionId": "v1_...",
  "lastInteractionAt": "2027-01-02T08:10:00Z",
  "boundEmail": "tonghop.nv1@gmail.com",
  "turnCount": 3
}
```
- Dùng để nối mạch hội thoại tự nhiên trong cùng nhóm chat qua `previous_interaction_id` của Gemini Interactions API.
- Tự động reset mạch nếu:
  - Người dùng gõ `/reset` hoặc `/moi`, HOẶC
  - Quá **4 giờ** kể từ lượt hỏi trước (tránh kéo ngữ cảnh cũ gây tốn token/nhầm lẫn), HOẶC
  - `boundEmail` của nhóm thay đổi, HOẶC
  - Gemini trả lỗi interaction hết hạn (`404`/`400`).

3. **`botDedup/{platform}_{safeUpdateKey}`** (tầng dedup 2, nằm dưới default-deny của `firestore.rules`):
```json
{
  "platform": "zalo",
  "updateKey": "2d758cb5e222177a4e35",
  "createdAt": "2027-01-02T08:10:00Z",
  "expiresAtMs": 1798878300000
}
```
- Chống xử lý trùng lặp khi Telegram/Zalo retry webhook sang Cloud Run instance khác (TTL 15 phút; định kỳ dọn tối đa 10 doc quá hạn một cách best-effort để không phình collection).

### 5.3. Luồng xử lý tin nhắn Webhook

```
Người dùng gửi tin trong nhóm Telegram / Zalo
        │
        ▼
POST /api/webhooks/telegram  (hoặc /api/webhooks/zalo)
        │
        ├─ 1. Kiểm tra header secret token (constant-time compare)
        │     Sai/thiếu → HTTP 403 + ghi log cảnh báo
        ├─ 2. Kiểm tra verification ping (Zalo setWebhook/testWebhook không có message):
        │     Không có message text hợp lệ → HTTP 200 { ok: true, message: "Success" } (< 50ms)
        ├─ 3. Parse JSON payload → chuẩn hóa thành:
        │     { platform, updateKey, chatId, chatType, chatTitle,
        │       senderId, senderName, text, cleanText, isMentionOrReply }
        │     (Bỏ qua ngay nếu from.is_bot === true)
        ├─ 4. Dedup 2 tầng theo updateKey (RAM LRU TTL 10p → Firestore botDedup TTL 15p):
        │     Trùng → HTTP 200 { ok: true, dedup: true, message: "Success" }
        ├─ 5. Kiểm tra lệnh /id (sau khi bóc @TenBot / @botUsername):
        │     - Lưu/cập nhật nhóm vào pendingChats (tối đa 30 mục gần nhất)
        │     - Trả lời thẳng chatId & trạng thái (Đã duyệt / Chờ Admin duyệt) → HTTP 200
        ├─ 6. Kiểm tra whitelist approvedChats (platform + chatId + active === true):
        │     - Chưa duyệt → nếu là nhóm và không phải /id thì im lặng; nếu là chat 1-1 thì báo ngắn gọn "Tài khoản/nhóm chưa được cấp quyền, gửi /id để lấy mã gửi Quản trị viên BCVDT".
        ├─ 7. Kiểm tra điều kiện kích hoạt trong nhóm:
        │     - Telegram group: chỉ xử lý khi có @botUsername, reply tin của bot, hoặc bắt đầu bằng /hoi, /ask, /help, /reset.
        │     - Zalo group: Zalo đã lọc sẵn @mention/reply phía server; cũng hỗ trợ /hoi, /help, /reset.
        │     - Chat 1-1 (đã duyệt): xử lý mọi tin nhắn văn bản.
        ├─ 8. Kiểm tra lệnh nhanh:
        │     - /help → trả hướng dẫn ngắn các câu hỏi mẫu (không tốn quota Gemini)
        │     - /reset → xóa session `lastInteractionId`, xác nhận đã làm mới hội thoại
        ├─ 9. Nạp người dùng RBAC từ `accessControl/settings` theo `chat.boundEmail`:
        │     - Nếu email không tồn tại hoặc `active === false` → báo "Tài khoản Gmail gắn với nhóm đang bị khóa/chưa phân quyền trên BCVDT" → dừng.
        │     - Gửi trạng thái `typing` (`sendChatAction`) tới Telegram/Zalo (best-effort, không chặn nếu lỗi).
        ├─ 10. Chạy Gemini Agent (`lib/chat-bot.js`):
        │     - Nạp dataset niên độ hợp lệ (non-Admin chỉ xem niên độ `status !== 'closed'`, tự lùi về niên độ active mới nhất nếu `defaultYear` đã đóng) và lọc cứng qua `scopeDatasetForUser(merged, boundUser)`.
        │     - Lọc danh sách `tools` theo quyền `boundUser` (chỉ cấp `get_reconcile_summary` nếu `isAdmin || allowedTabs.includes('reconcile')`).
        │     - Gọi `POST https://generativelanguage.googleapis.com/v1/interactions` với `model` (`gemini-helium`, fallback `gemini-3.5-flash-lite`), `system_instruction`, `tools`, `input`, và `previous_interaction_id` (nếu còn hiệu lực).
        │     - Vòng lặp Function Calling (tối đa 5 vòng, tổng timeout cứng 18 giây): thực thi các tool read-only trả JSON gọn → gửi lại `function_result`.
        ├─ 11. Hậu xử lý & gửi trả lời:
        │     - Định dạng văn bản thuần gọn dễ đọc trên điện thoại (tránh bảng Markdown phức tạp gây vỡ khung trên Zalo/Telegram; khuyến khích gọn trong 1 tin ≤ 1.900 ký tự cho Zalo để tiết kiệm quota 3.000 tin/tháng).
        │     - Cắt thành nhiều đoạn nếu vượt giới hạn (Telegram: 3.900 ký tự, Zalo: 1.900 ký tự).
        │     - Gọi `sendMessage` của Telegram/Zalo (luôn gửi vào `chat.id`).
        │     - Cập nhật `botSessions` & ghi 1 dòng tóm tắt vào `auditLogs` (`action: 'BOT_QUERY'`, không lưu nội dung nhạy cảm quá 200 ký tự).
        └─ 12. Trả HTTP 200 `{ ok: true, message: "Success" }`.
```

### 5.4. Bộ 7 công cụ tra cứu Read-only (Gemini Function Calling Tools)

Mọi tool nhận `scopedDataset` (đã qua `scopeDatasetForUser` và kiểm tra niên độ active cho non-Admin) và `boundUser`:

1. **`get_overview_kpi({ year?, unit? })`**
   - Trả về: niên độ, đơn vị đang xem, tổng KHV năm (`khv26`), KHVKD (`khv25`), tổng KHV, đã giải ngân năm (`tt26`), giải ngân KHVKD (`tt25`), tổng giải ngân, tồn vốn còn lại, tỷ lệ % giải ngân (`null` nếu `KHV = 0`), số dự án, nhận xét kỳ (`period_notes` mới nhất), và danh sách đơn vị user được phép xem.
2. **`search_projects({ year?, query?, unit?, investor?, filter?, sortBy?, limit? })`**
   - `filter`: `'all' | 'slow' | 'zero_khv' | 'has_khvkd' | 'top_remaining'`.
   - `sortBy`: `'khv_desc' | 'remaining_desc' | 'rate_asc' | 'rate_desc' | 'code_asc'`.
   - `limit`: mặc định 10, tối đa 20 (tránh phình prompt).
   - Tìm không phân biệt dấu tiếng Việt trên `code`, `name`, `investor`. Trả về mã DA, tên DA, CĐT, đơn vị GN, KHV năm, KHVKD, GN năm, GN KHVKD, còn lại, tỷ lệ %, cờ `manualDisb`/`outsideKhv`.
3. **`get_investor_summary({ year?, investor?, unit?, limit? })`**
   - Gom nhóm theo **Chủ đầu tư** (tách biệt với đơn vị GN), trả về top N (mặc định 12, tối đa 25) hoặc chi tiết 1 CĐT cụ thể (số dự án, tổng KHV, tổng GN, tồn vốn, tỷ lệ %, top 5 dự án tồn vốn lớn nhất của CĐT đó).
4. **`get_unit_comparison({ year? })`**
   - So sánh tiến độ giải ngân giữa các đơn vị mà `boundUser` được phép xem theo đúng thứ tự chuẩn (`Thái Nguyên (ALL)`, `NV 1`, `NV 3`, `NV 4`, `PGD 1–8`), gồm KHV, GN, tồn vốn, tỷ lệ %, số dự án.
5. **`get_advances_report({ year?, asOfDate?, query?, ageBucket?, ndkt9251Only?, limit? })`**
   - **Ngày chốt mặc định (Engineering call)**: mặc định lấy `advance_baseline.refDate || meta.advance_ref_date` (khớp 100% số liệu hiển thị trên Tab 3); chỉ tính theo ngày hiện tại (`UTC+7`) hoặc ngày cụ thể khi người dùng yêu cầu rõ (vd *"tính đến hôm nay"*, *"tính đến 31/12/2026"*). Kết quả luôn trả kèm `asOfDate` để bot ghi rõ ngày chốt trong câu trả lời.
   - **Tính toán đúng cấu trúc v6 (VND)**: dùng [`deriveAdvanceSummaryFromGroups`](file:///home/antigravity/dzungnm/BCVDT2026/lib/processors.js#L1348) trên `scopedDataset.advance_groups` (lưu theo Đồng VND), quy đổi chính xác sang **Triệu đồng** (chia `1e6`, làm tròn 2 chữ số) kèm giá trị VND gốc.
   - Trả về tổng dư tạm ứng, phân bổ `<3T`, `3–<6T`, `6–<9T`, `≥9T`, tách năm nay/năm trước, và top N nhóm/CĐT có dư lớn nhất khớp điều kiện lọc (ẩn nhóm dư `= 0`).
6. **`get_reconcile_summary({ year?, query?, limit? })`**
   - **Khóa bảo mật 3 lớp (tuân thủ quy định KBNN)**:
     1. Chỉ được bật khi `securityPolicy.allowReconcile === true` (**mặc định TẮT** để hạn chế tối đa dữ liệu nhạy cảm gửi qua nền tảng chat/AI miễn phí).
     2. Chỉ được khai báo cho Gemini và chỉ cho thực thi khi `boundUser.isAdmin || boundUser.allowedTabs.includes('reconcile')` (khớp 100% phân quyền Tab 4 trên web).
     3. **Khóa cứng Tabmis (`blockTabmisAlways: true` mặc định)**: sổ cái 8 tài khoản Tabmis (`1813/1713/8211`, `1466/1416/1417/8956/8957`, `CKC`, đối chiếu ODA) **luôn bị chặn gửi qua Bot** kể cả khi tài khoản gắn với nhóm là Admin, để ngăn tuyệt đối rò rỉ dữ liệu sổ cái gốc qua dịch vụ bên ngoài.
   - Tương tự, các nhóm công cụ khác đều kiểm tra `securityPolicy` ở tầng code trước khi đưa vào `tools`:
     - `allowLegalDocs`: bật/tắt `search_legal_docs` (mặc định BẬT).
     - `allowDisbursement`: bật/tắt `get_overview_kpi`, `search_projects`, `get_investor_summary`, `get_unit_comparison` (mặc định BẬT).
     - `allowAdvances`: bật/tắt `get_advances_report` (mặc định BẬT).
     - `rateLimitPerChatPerHour`: mặc định **30 câu/nhóm/giờ** (chống spam làm cạn quota miễn phí của Gemini & Zalo).
7. **`search_legal_docs({ query, doc? })`**
   - Đọc và cache 1 lần trên RAM (khi khởi động/lần đầu gọi) nội dung text đã trích xuất sạch HTML theo từng `<section>` từ 3 file trong `public/docs/`:
     - `nd254`: `nd254-von-dau-tu.html` (NĐ 254/2025/NĐ-CP — hồ sơ, tạm ứng, thanh toán vốn ĐTC)
     - `nd347`: `nd347-tthc-kbnn.html` (NĐ 347/2025/NĐ-CP — TTHC lĩnh vực KBNN)
     - `cv3545`: `cv3545-2888-ke-toan-kbnn.html` (CV 3545 & 2888/KBNN-KTNN — hạch toán kế toán KBNN)
   - Chấm điểm khớp từ khóa tiếng Việt (có dấu & bỏ dấu) theo từng mục/điều, trả về tối đa 4 đoạn trích phù hợp nhất (mỗi đoạn ≤ 1.800 ký tự) kèm tên văn bản và tiêu đề mục để Gemini trích dẫn chính xác điều khoản và đề xuất giải pháp.

### 5.5. Giao diện Admin Tab 6 (`6. Trợ lý Bot Chat`) — Tối ưu cho người ít kinh nghiệm quản trị

Trong `#admin-modal` của [public/index.html](file:///home/antigravity/dzungnm/BCVDT2026/public/index.html), thiết kế Tab 6 theo dạng **hướng dẫn 4 bước đánh số rõ ràng**, ẩn mọi thuật ngữ kỹ thuật không cần thiết:

- **Thanh trạng thái & Nút dừng khẩn cấp (trên cùng)**:
  - 3 đèn trạng thái trực quan: `Gemini AI` (Xanh/Xám), `Telegram` (Xanh/Xám), `Zalo` (Xanh/Xám) + số nhóm đang hoạt động.
  - **Nút gạt lớn "Bật / Tạm dừng khẩn cấp toàn bộ Bot"**: 1 bấm là ngưng trả lời ngay lập tức trên mọi nhóm nếu nghi ngờ rò rỉ hoặc nhóm có người lạ.
  - Hộp cảnh báo ngắn dễ hiểu về **quy định an toàn thông tin** khi dùng gói miễn phí (nhắc không đưa số liệu thuộc danh mục mật lên nhóm chat công cộng; hệ thống đã tự động khóa cứng Tabmis & không gửi thông tin cá nhân).
- **Bước 1 — Chọn dữ liệu cho phép Bot trả lời & Tài khoản Gmail mặc định**:
  - Dropdown chọn **Tài khoản Gmail mặc định** từ danh sách RBAC BCVDT (dùng tự động khi duyệt nhóm mới) + Niên độ mặc định.
  - 4 ô tích rõ nghĩa bằng tiếng Việt thường:
    - `[✓] Văn bản pháp lý (NĐ 254, NĐ 347, CV 3545/2888)`
    - `[✓] Tiến độ giải ngân, Dự án & Chủ đầu tư`
    - `[✓] Dư tạm ứng (3–6–9 tháng)`
    - `[ ] Đối chiếu ĐTKB ↔ THBC` *(tắt mặc định)*
  - Nhãn khóa cố định: `🔒 Sổ cái Tabmis (8 TK) & dữ liệu chứng từ chi tiết luôn bị CHẶN trên Bot`.
  - Giới hạn số câu hỏi/nhóm/giờ (mặc định `30`, không cần sửa).
- **Bước 2 — Kết nối AI Gemini (từ tài khoản Gmail)**:
  - Link mở thẳng `Google AI Studio` + hướng dẫn 3 dòng ngay bên cạnh.
  - 1 ô dán **Gemini API Key** (tự ẩn sau khi lưu, chỉ hiện `Đã cấu hình • AIza...xxxx`) + nút **"Kiểm tra kết nối AI"**.
  - Mục gập `<details>` **"Tùy chọn nâng cao (không cần chỉnh)"**: chọn model chính (`gemini-helium`) & dự phòng (`gemini-3.5-flash-lite`).
- **Bước 3 — Kết nối Telegram & Zalo (2 thẻ song song)**:
  - Thẻ **Telegram**: công tắc Bật/Tắt + 1 ô dán **Mã Bot Telegram** + 1 nút **"Lưu & Tự động kết nối Telegram"** (server tự kiểm tra token, tự tạo khóa bảo mật và tự đăng ký Webhook; người quản trị không cần thao tác kỹ thuật).
  - Thẻ **Zalo (`bot.zapps.me`)**: công tắc Bật/Tắt + 1 ô dán **Mã Bot Zalo** + 1 nút **"Lưu & Tự động kết nối Zalo"** (kèm ghi chú ngắn hạn mức miễn phí 3.000 tin/tháng & tối đa 3 nhóm Beta).
- **Bước 4 — Duyệt nhóm chat & Hỏi thử ngay tại đây**:
  - **Nhóm đang chờ duyệt**: hướng dẫn 1 dòng *"Vào nhóm chat gõ `/id`, sau đó bấm Tải lại và chọn Cho phép"*. Mỗi dòng có sẵn dropdown email Gmail (điền sẵn từ Bước 1) + nút **"✓ Cho phép"** / **"Bỏ qua"**.
  - **Nhóm đang hoạt động**: danh sách gọn với nút **"Tạm khóa"** / **"Mở lại"** / **"Xóa"** và cho phép đổi email Gmail của từng nhóm.
  - **Hộp "Thử hỏi Bot ngay trên web"** (`POST /api/admin/bot-test`): Admin chọn email Gmail giả lập quyền → gõ câu hỏi thử (có sẵn 3 nút câu hỏi mẫu 1-click) → xem ngay câu trả lời của Bot **trước khi** bật cho cả nhóm dùng!

---

## 6. Hướng dẫn phối hợp cho người dùng (những thao tác thực hiện ngoài hệ thống)

Tài liệu đầy đủ sẽ được lưu tại `docs/huong-dan-cau-hinh-bot.md`, tóm tắt quy trình 4 bước (~10 phút):

1. **Bước 1 — Lấy Gemini API Key miễn phí (bằng tài khoản Gmail được phân quyền trên BCVDT)**:
   - Đảm bảo tài khoản Gmail đó đã có trong mục **Quản trị → 1. Người dùng & RBAC** với đúng vai trò và đơn vị mong muốn.
   - Truy cập `https://aistudio.google.com/apikey` và đăng nhập bằng chính tài khoản Gmail đó.
   - Bấm **Create API key** → chọn project mới hoặc có sẵn → sao chép chuỗi khóa (bắt đầu bằng `AIza...`). Không cần gắn thẻ thanh toán để dùng Free Tier.
2. **Bước 2 — Tạo Telegram Bot miễn phí**:
   - Mở Telegram, tìm tài khoản có tick xanh **`@BotFather`** → bấm **Start**.
   - Nhắn `/newbot` → đặt tên hiển thị (vd: `Trợ lý BCVDT KV7`) → đặt username kết thúc bằng `bot` (vd: `bcvdt_kv7_bot`).
   - Sao chép **HTTP API Token** (`123456789:AAH...`).
   - Nhắn `/setprivacy` → chọn bot vừa tạo → chọn **Enable** (khuyến nghị để bot chỉ đọc tin nhắn khi được `@tag`, reply hoặc gõ lệnh `/hoi` — bảo vệ quyền riêng tư trao đổi chung trong nhóm).
   - Thêm bot vào nhóm Telegram của đơn vị.
3. **Bước 3 — Tạo Zalo Bot miễn phí (`bot.zapps.me`)**:
   - Mở ứng dụng **Zalo** trên điện thoại → tìm OA **`Zalo Bot Manager`** → mở chat và chọn **Tạo bot** (mở mini app **Zalo Bot Creator**).
   - Nhập tên bot (bắt buộc bắt đầu bằng chữ `Bot `, vd: `Bot BCVDT KV7`) và mô tả ngắn → xác nhận tạo.
   - Hệ thống gửi **Bot Token** dạng `{bot_id}:{access_token}` qua tin nhắn Zalo → sao chép toàn bộ chuỗi token (gồm cả dấu `:`).
   - Để thêm vào nhóm Zalo: mở lại **Zalo Bot Creator** → lấy **link chia sẻ bot** → dán vào nhóm Zalo → trưởng/phó nhóm bấm kích hoạt xác nhận. *(Nếu tài khoản Zalo chưa mở quyền thêm bot vào nhóm, anh/chị vẫn nhắn 1-1 với bot để tra cứu ngay lập tức; khi Zalo mở nhóm cho tài khoản, bot hoạt động ngay không cần sửa code.)*
4. **Bước 4 — Dán vào web BCVDT & kích hoạt (1-click)**:
   - Đăng nhập web `https://bcvdt-kv7.cloud.run` bằng tài khoản **Admin** → mở **Quản trị → Tab 6. Bot Telegram & Zalo**.
   - Dán 3 chuỗi (Gemini API Key, Telegram Bot Token, Zalo Bot Token) → bấm **Lưu cấu hình Bot**.
   - Bấm **"Kiểm tra kết nối Gemini"**, **"Đăng ký Webhook Telegram"**, và **"Đăng ký Webhook Zalo"**.
   - Vào nhóm Telegram / Zalo vừa thêm bot, gõ `/id` (hoặc `@TenBot /id` trên Zalo).
   - Quay lại Tab 6 trên web BCVDT → bấm **Tải lại** mục *Nhóm chờ duyệt* → chọn **tài khoản Gmail phân quyền** tương ứng → bấm **✓ Duyệt**. Hoàn tất!

---

## 7. Những phần giao lại cho bước lập kế hoạch & cài đặt (Left to Builder)

- Cách tổ chức chi tiết parser bỏ dấu tiếng Việt & chấm điểm BM25/TF đơn giản cho `search_legal_docs` (chỉ cần tìm chính xác tiêu đề mục, điều khoản, từ khóa chuyên ngành như `9251`, `tạm ứng`, `hoàn ứng`, `C205a`, `hồ sơ thanh toán`).
- Format hiển thị số liệu tiếng Việt thân thiện trong tin nhắn Telegram/Zalo (ví dụ: dùng gạch đầu dòng gọn, đơn vị `tỷ đồng` khi ≥ 1.000 triệu đồng kèm số triệu đồng chính xác).
- Cách xử lý rate-limit / backoff ngắn 1 lần nếu gặp lỗi mạng tạm thời khi gọi Telegram/Zalo/Gemini.
- Chi tiết CSS gọn cho Tab 6 trong modal Quản trị (tái sử dụng tối đa class có sẵn trong `public/styles.css`).
