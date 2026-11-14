# IG Archive Studio

Trình xem & phân tích lịch sử tin nhắn Instagram Direct chạy cục bộ (**local-first**) bằng **Node.js thuần (zero external dependencies)** kết hợp **SQLite (`node:sqlite`)** và chỉ mục toàn văn **FTS5 trigram**. Thiết kế tối ưu để mở, cuộn 60fps và tìm kiếm tức thì trên các file JSON hàng trăm nghìn tin nhắn (500MB–1GB+) trên cả Máy tính và Điện thoại (qua LAN).

## Tính năng chính

- **Xử lý Streaming JSON + Worker Thread**: Đọc file JSON theo từng luồng nhỏ (`createReadStream`) trong background worker, tránh tràn RAM trình duyệt và Node.js khi nạp file hàng trăm nghìn tin nhắn.
- **Tự động nhận diện định dạng**: Hỗ trợ cả JSON thu thập từ Instagram Web GraphQL lẫn JSON xuất từ Meta Accounts Center (tự động sửa lỗi mã hóa tiếng Việt của Meta).
- **Tìm kiếm tiếng Việt siêu nhanh (`FTS5 trigram` + Hybrid)**:
  - Hỗ trợ tìm **Bỏ dấu (Fuzzy)** (`kim chien` → `kím chiện`), **Chính xác dấu**, phân biệt `Aa`, **`/regex/`**, chuỗi ngắn `< 3` ký tự và emoji đơn.
  - Tự động tô sáng (`<mark>`) chuẩn xác ngay cả khi tìm không dấu trên văn bản có dấu.
- **Cuộn cửa sổ 2 chiều (Bidirectional Windowing)**: Chỉ giữ tối đa `360` node DOM đang hiển thị và tự neo vị trí cuộn, kèm thanh **Timeline Scrubber** kéo nhảy tức thì tới bất kỳ mốc nào trong hội thoại.
- **Media CDN Preview & Lightbox**: Xem trước ảnh, video, GIF, sticker, audio và XMA share (`no-referrer`), lưới Thư viện Media phân trang, Lightbox vuốt ngang trên mobile + nút **Tới tin nhắn**, và trang Thống kê chi tiết.
- **Giao diện tối giản Mobile-First**: Hỗ trợ theme Dark (*Obsidian Studio*) & Light (*Warm Paper*), thanh tìm kiếm **Bottom Thumb Dock** & **Filter Bottom Sheet** trên mobile, không vỡ layout chiều ngang.

## Yêu cầu hệ thống

- **Node.js `>= 22.13`** (khuyến nghị Node `22.19+` để dùng sẵn `node:sqlite` + FTS5 trigram tích hợp mà không cần cài `npm install`).

## Cách sử dụng

1. Khởi chạy server tại thư mục dự án:
   ```bash
   npm start
   ```
2. Mở trình duyệt:
   - **Máy tính**: `http://localhost:3456`
   - **Điện thoại (cùng Wi-Fi)**: mở địa chỉ LAN hiển thị trên terminal (ví dụ `http://192.168.1.x:3456`).
3. Đặt file `.json` tin nhắn vào thư mục gốc dự án hoặc `archives/`, hoặc kéo thả / tải trực tiếp ngay trên giao diện web.

## Bảo mật & Quyền riêng tư

- Toàn bộ quá trình đọc JSON, lập chỉ mục SQLite (`.cache/`) và truy vấn tìm kiếm diễn ra **100% cục bộ trên máy bạn**.
- File `.gitignore` đã mặc định chặn toàn bộ `*.har`, `*.json` (trừ `package.json`), `archives/` và `.cache/` để tránh lộ dữ liệu trò chuyện cá nhân hoặc cookie phiên đăng nhập.

