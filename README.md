# IG Archive Studio

Trình xem & phân tích lịch sử tin nhắn Instagram Direct hỗ trợ **2 chế độ chạy tự động (Dual-Runtime)** không cần bước build:

1. **Vercel Static + Trình duyệt 100% Client-Side (`SQLite WASM` + `OPFS` + `FTS5 trigram`)**:
   - Deploy thẳng lên **Vercel** như static site (`vercel.json` với `outputDirectory: "public"`).
   - File JSON hàng trăm MB – 1GB+ được đọc bằng `ReadableStream` trong Web Worker và lập chỉ mục **ngay trong trình duyệt của bạn** bằng `@sqlite.org/sqlite-wasm` (`opfs-sahpool`, tự fallback sang RAM tạm nếu trình duyệt không bật OPFS).
   - **Không bao giờ upload file JSON lên server**, nên hoàn toàn tránh được giới hạn body `4.5 MB` của Vercel Serverless Functions và bảo vệ tuyệt đối quyền riêng tư.
2. **Local Node.js Server (`node:sqlite` + `FTS5 trigram`, zero dependencies)**:
   - Chạy `npm start` trên máy tính với Node.js `>= 22.13` (khuyến nghị `22.19+`) để đọc trực tiếp các file JSON từ ổ đĩa / `archives/`, hoặc truy cập từ điện thoại qua mạng LAN Wi-Fi.

Ứng dụng tự dò môi trường khi mở trang: nếu có `/api/threads` thì dùng engine Node.js; nếu chạy trên Vercel Static thì tự chuyển sang engine SQLite WASM trong trình duyệt.

## Tính năng chính

- **Xử lý Streaming JSON + Worker**: Đọc file JSON theo từng chunk nhỏ trong Worker (`worker_threads` trên Node / Web Worker trên trình duyệt), tránh tràn RAM khi nạp file hàng trăm nghìn tin nhắn.
- **Tự động nhận diện định dạng**: Hỗ trợ cả JSON thu thập từ Instagram Web GraphQL lẫn JSON xuất từ Meta Accounts Center (tự động sửa lỗi mã hóa tiếng Việt mojibake của Meta).
- **Tìm kiếm tiếng Việt siêu nhanh (`FTS5 trigram` + Hybrid)**:
  - Hỗ trợ tìm **Bỏ dấu (Fuzzy)** (`kim chien` → `kím chiện`), **Chính xác dấu**, phân biệt `Aa`, **`/regex/`**, chuỗi ngắn `< 3` ký tự và emoji đơn.
  - Tự động tô sáng (`<mark>`) chuẩn xác ngay cả khi tìm không dấu trên văn bản có dấu.
- **Cuộn cửa sổ 2 chiều (Bidirectional Windowing)**: Chỉ giữ tối đa `360` node DOM đang hiển thị và tự neo vị trí cuộn, kèm thanh **Timeline Scrubber** kéo nhảy tức thì tới bất kỳ mốc nào trong hội thoại.
- **Media CDN Preview & Lightbox**: Xem trước ảnh, video, GIF, sticker, audio và XMA share (`no-referrer`), lưới Thư viện Media phân trang, Lightbox vuốt ngang trên mobile + nút **Tới tin nhắn**, và trang Thống kê chi tiết.
- **Giao diện tối giản Mobile-First**: Hỗ trợ theme Dark (*Obsidian Studio*) & Light (*Warm Paper*), thanh tìm kiếm **Bottom Thumb Dock** & **Filter Bottom Sheet** trên mobile, có nút xoá từng bản lưu cache OPFS trong chế độ trình duyệt.

## Deploy lên Vercel

1. Kết nối repository GitHub này với project mới trên **Vercel** (hoặc chạy `vercel --prod`).
2. Vercel tự đọc [vercel.json](vercel.json) (`outputDirectory: "public"`, kèm header `Content-Type: application/wasm` cho `/vendor/sqlite/sqlite3.wasm`). Không cần cấu hình Build Command hay biến môi trường.
3. Mở trang web đã deploy, kéo thả hoặc chọn file `ig_messages_*.json` / `message_1.json` để xử lý 100% cục bộ trên trình duyệt.

## Chạy Local bằng Node.js

- Yêu cầu **Node.js `>= 22.13`** (khuyến nghị `22.19+` — không cần `npm install`).
1. Khởi chạy server tại thư mục dự án:
   ```bash
   npm start
   ```
2. Mở trình duyệt:
   - **Máy tính**: `http://localhost:3456`
   - **Điện thoại (cùng Wi-Fi)**: mở địa chỉ LAN hiển thị trên terminal (ví dụ `http://192.168.1.x:3456`).
3. Đặt file `.json` tin nhắn vào thư mục gốc dự án hoặc `archives/`, hoặc kéo thả trực tiếp ngay trên giao diện web.

## Bảo mật & Quyền riêng tư

- Ở chế độ **Vercel / Trình duyệt**, file JSON không bao giờ rời khỏi máy của bạn; toàn bộ chỉ mục SQLite nằm cục bộ trong OPFS (hoặc RAM tạm của tab) của trình duyệt.
- Ở chế độ **Node Local**, toàn bộ dữ liệu và cache SQLite (`.cache/`) nằm hoàn toàn trên máy bạn.
- File `.gitignore` mặc định chặn toàn bộ `*.har`, `*.json` (trừ `package.json`, `package-lock.json`, `vercel.json`), `archives/` và `.cache/` để tránh lộ dữ liệu trò chuyện cá nhân hoặc cookie phiên đăng nhập lên GitHub.
