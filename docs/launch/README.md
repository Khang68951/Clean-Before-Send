# Bài ra mắt: cách dùng

Bài viết bằng tiếng Anh, bạn tự đăng bằng tài khoản của bạn. Claude không đăng.

## Trước khi đăng
1. Site đã chạy trên tên miền thật và `npm run verify:deploy` báo `All checks passed` (xem `docs/launch-checklist.md`).
2. Thay mọi chỗ trống trong bài:
   - `YOUR-DOMAIN.com` → tên miền thật.
   - `[YOUR NAME]` → tên của bạn.
   - `[1–2 sentences about you]` → vài dòng thật về bạn (ví dụ: bạn là sinh viên, vì sao làm công cụ này). Đừng bịa nghề nghiệp.
3. Tự thử lại mọi tính năng được nhắc trong bài, trên đúng site thật.
4. Đọc lại bài bằng giọng của bạn. Sửa chỗ nào nghe không giống bạn nói.

## Thứ tự đề xuất
1. **Show HN** (`show-hn.md`): sáng thứ Ba–Thứ Năm giờ Mỹ (khoảng 19:00–22:00 giờ Việt Nam). Ở lại 2–3 giờ để trả lời bình luận.
2. **Reddit** (`reddit.md`): mỗi ngày tối đa 1–2 sub, không đăng cùng nội dung lên nhiều sub một lúc.
3. **Product Hunt** (`product-hunt.md`): sau khi đã sửa các lỗi người dùng HN/Reddit báo. Product Hunt tính ngày theo giờ Thái Bình Dương; đăng ngay sau 00:01 giờ đó để có trọn một ngày.

## Không nên làm
- Không nhờ bạn bè upvote, không dùng nhiều tài khoản. Hacker News, Reddit và Product Hunt đều phạt chuyện này.
- Không đăng nếu luật của sub cấm tự quảng cáo. **Đọc luật (sidebar / "Rules") của từng sub trước khi đăng.** Nếu không rõ, nhắn mod hỏi trước. Một số sub chỉ cho đăng trong thread hằng tuần.
- Không hứa "100% safe" hay "removes everything". Công cụ có danh sách "What we did not check"; hãy nói rõ giới hạn.
- Không dùng file thật của khách hàng hay người khác làm ví dụ. Ảnh chụp màn hình trong `screenshots/` dùng file thử tự tạo.

## Ảnh
`screenshots/` có 4 ảnh 1270×760 (độ nét x2), làm lại bằng `npm run build` rồi `node scripts/launch-screenshots.mjs`:
1. `1-home.png`: trang chủ.
2. `2-fake-redaction.png`: PDF có chữ còn đọc được dưới ô đen.
3. `3-excel-hidden-sheet.png`: Excel có sheet ẩn.
4. `4-photo-location.png`: ảnh có vị trí GPS.

## Khi có người báo lỗi
Ghi lại: loại file, công cụ tạo file (Word, Google Docs, máy scan…), báo nhầm hay bỏ sót. **Đừng xin họ gửi file thật.** Mang lại cho Claude để thêm fixture và test.
