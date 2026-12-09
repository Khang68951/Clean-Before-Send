# PROGRESS

## Đã xong
- **Phase 0** (2026-12-09): Astro 6 + TS strict, ESLint, Vitest, Playwright, Lighthouse CI, CI GitHub Actions, cấu trúc thư mục, skill dự án trong `.claude/skills/`. Build, lint, typecheck, test, e2e xanh; Lighthouse mobile 100/100/100/100 trên trang chủ trống.

- **Phase 1** (2026-12-09): MVP PDF + Word.
  - Engine PDF: chữ dưới hình đặc (bôi đen giả, whiteout), Redact chưa áp dụng, chữ trắng, chữ vô hình, chữ siêu nhỏ, chữ ngoài trang, comment/markup, file đính kèm, link tới file nội bộ, layer ẩn, JavaScript, metadata (author/title/software/dates/custom/XMP), lưu chồng nhiều phiên bản.
  - Engine Word: tracked changes, comment, chữ ẩn/trắng/siêu nhỏ, field trỏ tới file, link nội bộ, file nhúng, macro, thumbnail, metadata (tác giả, công ty, template path, tiêu đề, số lần lưu, custom).
  - Bản sạch: PDF vẽ lại thành ảnh; Word xóa comment + metadata, chọn "Keep and just warn" (mặc định) hoặc "Accept all and clean".
  - Giao diện: vùng thả file, báo cáo theo mức độ, khung đỏ trên ảnh trang, tải bản sạch, tải báo cáo PDF, danh sách `notChecked`. Trang `/how-it-works`.
  - Test: 63 Vitest (mỗi kiểm tra có test phát hiện + test không báo nhầm), 9 Playwright (luồng PDF/Word, kiểm tra lại bản sạch, offline, riêng tư, bàn phím). 31 fixture tạo bằng `npm run fixtures`.
  - Lighthouse mobile: performance 99–100, a11y/best-practices/SEO 100; LCP ~0,9 s, CLS 0, TBT ≤ 97 ms. (INP thật cần đo bằng `web-vitals` sau khi ra mắt.)

- **Bảo trì** (2026-12-09): Node 22.23.5, Astro 7.4.14, @lhci/cli 0.16.1; hết cảnh báo bảo mật của Astro. Repo: github.com/Khang68951/Pre-send-Check.

- **Phase 2** (2026-12-09): Excel, PowerPoint, ảnh, file chữ, quét bí mật, hồ sơ theo nghề.
  - Excel: sheet ẩn và "very hidden", hàng/cột ẩn có dữ liệu, comment/note (cả threaded), liên kết workbook khác (đường dẫn + giá trị lưu sẵn), đường dẫn thư mục lưu file, named range (ẩn/thường), pivot cache, data connection, link nội bộ, file nhúng, macro, metadata. Bản sạch: comment, metadata, đường dẫn.
  - PowerPoint: slide ẩn, speaker notes, comment cũ và mới, nội dung nằm ngoài slide, link nội bộ, file nhúng, macro, metadata. Bản sạch: notes, comment, metadata.
  - Ảnh JPEG/PNG/WebP/HEIC: GPS (hiển thị làm tròn ~1 km), tên địa điểm, chủ sở hữu/tác giả, máy ảnh + số serial (che bớt), ảnh xem trước nhúng, chú thích/prompt AI, lịch sử chỉnh sửa, phần mềm, ngày chụp. Bản sạch không nén lại (giữ nguyên chất lượng), giữ hướng xoay. HEIC chỉ kiểm tra.
  - Quét bí mật trong mọi định dạng (cả PDF, Word, comment, notes) và file chữ: private key, API key (AWS, GitHub, Slack, Stripe, Google, OpenAI, Anthropic, npm, SendGrid), JWT, mật khẩu, thẻ (Luhn), SSN, NI, SIN, TFN, IRD, PPS, email, điện thoại.
  - Hồ sơ: General, opposing counsel/court, candidate profile, financials, AI chatbot, posting publicly. Chọn trước khi kiểm tra, đổi được sau.
  - Fixture: Excel 9 lỗi + 3 sạch, PowerPoint 8 lỗi + 3 sạch, ảnh 11 lỗi + 4 sạch, file chữ 7 lỗi + 3 sạch (tổng 80 fixture).
  - Test: 188 Vitest, 14 Playwright (thêm Excel, PowerPoint, ảnh, file chữ, hồ sơ; test riêng tư chạy cả Excel, ảnh, file chữ). Lighthouse mobile vẫn đạt ngưỡng.

## Đang làm
- Chưa bắt đầu Phase 3.

## Chờ người dùng
- Không có.

## Việc tiếp theo
- Phase 3 (`PLAN.md` mục 5): trang SEO và nội dung. Mỗi trang là một việc thật với chế độ công cụ riêng (dùng `Tool` với `profile`).
