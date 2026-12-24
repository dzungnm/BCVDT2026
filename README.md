# BCVDT — Hệ thống Báo cáo & Xử lý Dữ liệu Chi Đầu Tư Công (Đa niên độ)

Hợp nhất và nâng cấp từ **BCVDT2026** và **TreasuryVN**, đổi tên thành **BCVDT** để sử dụng lâu dài qua nhiều niên độ ngân sách (2026, 2027...).

## Kiến trúc 2 phiên bản song song

1. **Bản chính — Mức 3 (Bảo mật máy chủ + Đăng nhập Google)**:
   - Giao diện web hợp nhất **5 tab**: `1. Tổng quan`, `2. Báo cáo giải ngân` (Tổng hợp & Báo cáo Họp 4 sheet), `3. Dư tạm ứng (3–6–9 tháng)`, `4. Đối chiếu & So sánh` (Tabmis ↔ ĐTKB ↔ THBC + Đối chiếu mã), `5. Xử lý & Nạp dữ liệu` (Đa file ĐTKB 9.6 End v21, GDN 9.5 nguồn 53–54, Tra cứu 8.11 bù cột I, Tabmis `.tsv`, THBC + Bộ lọc 10 phân đoạn).
   - Toàn bộ dữ liệu nghiệp vụ và mã xử lý nằm trên máy chủ (`server.js`, `lib/processors.js`) và cơ sở dữ liệu đám mây; giao diện khách không chứa dữ liệu tĩnh.
   - Xác thực bằng Google Sign-In + kiểm soát danh sách Email được cấp phép (`Phân quyền` cho Quản trị viên), watermark theo email người dùng và khóa thao tác sao chép/DevTools phổ thông.

2. **Bản dự phòng — Mức 2 (Offline Backup để test)**:
   - Tệp độc lập: [`backup-offline/bcvdt-offline.html`](backup-offline/bcvdt-offline.html).
   - Chạy trực tiếp trên trình duyệt không cần máy chủ; dữ liệu nén & mã hóa che giấu, mã JS đã minify & obfuscate, chặn copy/chuột phải/in trái phép và gắn watermark nội bộ.

## Lệnh vận hành

```bash
# Cài đặt gói phụ thuộc
bun install   # hoặc npm install

# Nạp dữ liệu chuẩn hóa lên cơ sở dữ liệu
npm run seed

# Chạy máy chủ Mức 3 cục bộ
npm start

# Tái tạo bản backup Offline Mức 2
npm run build:offline

# Kiểm tra quy tắc bảo mật Firestore
npm run lint:rules
```
