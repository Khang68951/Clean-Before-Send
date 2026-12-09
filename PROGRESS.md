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

## Đang làm
- Phase 2: bắt đầu với Excel.

## Chờ người dùng
- Không có. (Đã nâng Node 22.23.5 + Astro 7.4.14, đã push lên GitHub, plugin `seo-audit` đã cài.)

## Việc tiếp theo
- Phase 2 (`PLAN.md` mục 4): Excel, PowerPoint, ảnh (EXIF/GPS), quét bí mật trong văn bản, hồ sơ theo nghề. Mỗi định dạng ≥ 5 fixture lỗi + 3 fixture sạch.
