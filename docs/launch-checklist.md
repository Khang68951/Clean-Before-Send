# Launch checklist (việc người dùng làm)

Làm theo thứ tự. Mỗi bước có dòng **Xong khi** để biết đã đúng chưa.
Tên nút trên Cloudflare/Google có thể đổi chút theo thời gian; nếu không thấy đúng chữ, tìm mục gần giống.

Không ai (kể cả Claude) cần mật khẩu hay thông tin thẻ của bạn. Bạn tự nhập trên trang chính thức.

---

## 1. Mua tên miền

1. Chọn tên `.com` ngắn, dễ đọc, không gắn với một nước (ví dụ kiểu `presendcheck.com`). Tránh dấu gạch ngang và số.
2. Mua ở **Cloudflare Registrar** (dash.cloudflare.com → *Domain Registration* → *Register Domains*). Mua ở đây thì DNS đã nằm sẵn trong Cloudflare, bớt một bước. Mua ở nơi khác cũng được, nhưng phải đổi nameserver sang Cloudflare.
3. Bật tự động gia hạn.

**Xong khi:** tên miền hiện trong danh sách *Websites* của Cloudflare với trạng thái *Active*.

## 2. Tạo dự án Cloudflare Pages từ repo GitHub

1. dash.cloudflare.com → *Workers & Pages* → *Create* → tab *Pages* → *Connect to Git* (hoặc *Import an existing Git repository*).
2. Cho Cloudflare truy cập GitHub, **chỉ chọn repo `Pre-send-Check`** (không cần cấp quyền mọi repo).
3. Cài đặt build:
   | Mục | Giá trị |
   |---|---|
   | Production branch | `main` |
   | Framework preset | `Astro` |
   | Build command | `npm run build` |
   | Build output directory | `dist` |
4. *Environment variables* (cho **Production**, và cả **Preview** nếu có ô riêng):
   | Tên | Giá trị |
   |---|---|
   | `SITE_URL` | `https://TEN-MIEN-CUA-BAN.com` (không có `/` ở cuối, không có `www`) |
   | `DEPLOY` | `1` |

   Phiên bản Node lấy từ file `.node-version` trong repo, không cần đặt thêm.
5. *Save and Deploy*. Đợi build xong (khoảng 1–2 phút).

**Xong khi:** mở được địa chỉ `https://<ten-du-an>.pages.dev` và thấy trang chủ.
Nếu build báo lỗi `SITE_URL must be set for a deploy build` → bạn quên bước 4.

## 3. Gắn tên miền

1. Trong dự án Pages → *Custom domains* → *Set up a custom domain* → nhập `TEN-MIEN-CUA-BAN.com` → làm theo hướng dẫn.
2. Làm thêm một lần nữa với `www.TEN-MIEN-CUA-BAN.com`.
3. Cho `www` chuyển về tên miền chính: vào tên miền trong Cloudflare → *Rules* → *Redirect Rules* → *Create rule* → chọn mẫu **"Redirect from WWW to root"** (hoặc tự tạo: hostname là `www.TEN-MIEN-CUA-BAN.com` → chuyển tới `https://TEN-MIEN-CUA-BAN.com${uri}`, mã **301**, giữ query string).
4. *SSL/TLS* → *Edge Certificates* → bật **Always Use HTTPS**.

**Xong khi:** gõ `http://www.TEN-MIEN-CUA-BAN.com/about` thì trình duyệt tự về `https://TEN-MIEN-CUA-BAN.com/about`.

## 4. Tắt các thứ Cloudflare tự chèn vào trang

Trang có chính sách bảo mật chặt (CSP). Cloudflare chèn script thì script đó bị chặn, và nếu là analytics thì trái với trang `/privacy` (ghi là không có analytics).

- Dự án Pages → *Metrics* (hoặc *Web Analytics*): **tắt** Web Analytics.
- Tên miền → *Speed* → *Optimization*: **tắt** Rocket Loader.
- Tên miền → *Scrape Shield*: **tắt** Email Address Obfuscation.
- Tên miền → *Zaraz*: không bật.
- *AI Crawl Control* / *Bots* (nếu có mục quản lý robots.txt): bạn được chọn chặn bot lấy dữ liệu huấn luyện AI, nhưng **đừng chặn Googlebot, Bingbot**. Nếu Cloudflare tự sửa robots.txt, bước 5 sẽ kiểm tra là dòng `Sitemap:` vẫn còn.

**Xong khi:** bước 5 báo PASS ở dòng "No injected or third-party scripts".

## 5. Chạy kiểm tra sau deploy

Trên máy bạn, trong thư mục dự án:

```
npm run verify:deploy -- https://TEN-MIEN-CUA-BAN.com
```

Script chỉ đọc các trang công khai của site bạn. Nó kiểm tra:
- Header bảo mật có thật (CSP chặn gửi dữ liệu ra site khác, HSTS, nosniff, no-referrer).
- Không có script lạ bị chèn.
- `http://` → `https://`, `www` → tên miền chính, `/about.html` → `/about`, `/about/` → `/about` (đều là chuyển hướng vĩnh viễn).
- Trang không tồn tại trả mã **404** và có `noindex`.
- `robots.txt` trỏ đúng sitemap; mọi URL trong sitemap trả 200, canonical đúng chính nó, không bị `noindex`.

**Xong khi:** dòng cuối ghi `All checks passed`. Nếu có FAIL, gửi nguyên kết quả cho Claude để sửa.

Thêm 1 phút kiểm tra bằng tay: mở site trên điện thoại, thả thử một file PDF, xem báo cáo hiện ra. Mở DevTools → tab *Network* trên máy tính, thả file: không có request nào mang nội dung file đi.

## 6. Google Search Console

1. search.google.com/search-console → *Add property* → chọn **Domain** → nhập `TEN-MIEN-CUA-BAN.com`.
2. Google đưa một bản ghi TXT. Nếu Google đề nghị tự xác minh qua Cloudflare thì đồng ý; không thì vào Cloudflare → *DNS* → *Add record* → loại `TXT`, tên `@`, nội dung là chuỗi Google đưa.
3. Sau khi xác minh: *Sitemaps* → nhập `sitemap.xml` → *Submit*.
4. *URL inspection* → dán `https://TEN-MIEN-CUA-BAN.com/` → *Request indexing*. Làm thêm cho 2–3 trang công cụ quan trọng.

**Xong khi:** mục Sitemaps ghi *Success* và số trang phát hiện = 11.

## 7. Bing Webmaster Tools

1. bing.com/webmasters → đăng nhập → chọn **Import from Google Search Console** (nhanh nhất, tự lấy cả sitemap).
2. Nếu không import được: thêm site thủ công, xác minh bằng bản ghi CNAME/TXT trong Cloudflare DNS, rồi gửi `https://TEN-MIEN-CUA-BAN.com/sitemap.xml`.

**Xong khi:** Bing hiện sitemap với trạng thái *Success*.

## 8. Báo lại cho Claude

Gửi Claude:
- Tên miền đã dùng.
- Kết quả của `npm run verify:deploy`.
- Tên thật + 2–3 câu tiểu sử (để thay `AUTHOR_NAME_TODO`). Có thể làm trước khi ra mắt.

## 9. Ra mắt (bạn tự đăng)

Bài viết sẵn nằm trong `docs/launch/`. Đọc file `docs/launch/README.md` trước: thứ tự đăng, thay chỗ trống, và những điều không nên làm.
