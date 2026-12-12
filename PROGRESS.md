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

- **Bảo trì** (2026-12-09): Node 22.23.5, Astro 7.4.14, @lhci/cli 0.16.1; hết cảnh báo bảo mật của Astro. Repo: github.com/Khang68951/Clean-Before-Send.

- **Phase 2** (2026-12-09): Excel, PowerPoint, ảnh, file chữ, quét bí mật, hồ sơ theo nghề.
  - Excel: sheet ẩn và "very hidden", hàng/cột ẩn có dữ liệu, comment/note (cả threaded), liên kết workbook khác (đường dẫn + giá trị lưu sẵn), đường dẫn thư mục lưu file, named range (ẩn/thường), pivot cache, data connection, link nội bộ, file nhúng, macro, metadata. Bản sạch: comment, metadata, đường dẫn.
  - PowerPoint: slide ẩn, speaker notes, comment cũ và mới, nội dung nằm ngoài slide, link nội bộ, file nhúng, macro, metadata. Bản sạch: notes, comment, metadata.
  - Ảnh JPEG/PNG/WebP/HEIC: GPS (hiển thị làm tròn ~1 km), tên địa điểm, chủ sở hữu/tác giả, máy ảnh + số serial (che bớt), ảnh xem trước nhúng, chú thích/prompt AI, lịch sử chỉnh sửa, phần mềm, ngày chụp. Bản sạch không nén lại (giữ nguyên chất lượng), giữ hướng xoay. HEIC chỉ kiểm tra.
  - Quét bí mật trong mọi định dạng (cả PDF, Word, comment, notes) và file chữ: private key, API key (AWS, GitHub, Slack, Stripe, Google, OpenAI, Anthropic, npm, SendGrid), JWT, mật khẩu, thẻ (Luhn), SSN, NI, SIN, TFN, IRD, PPS, email, điện thoại.
  - Hồ sơ: General, opposing counsel/court, candidate profile, financials, AI chatbot, posting publicly. Chọn trước khi kiểm tra, đổi được sau.
  - Fixture: Excel 9 lỗi + 3 sạch, PowerPoint 8 lỗi + 3 sạch, ảnh 11 lỗi + 4 sạch, file chữ 7 lỗi + 3 sạch (tổng 80 fixture).
  - Test: 188 Vitest, 14 Playwright (thêm Excel, PowerPoint, ảnh, file chữ, hồ sơ; test riêng tư chạy cả Excel, ảnh, file chữ). Lighthouse mobile vẫn đạt ngưỡng.

- **Phase 3** (2026-12-09): trang SEO và nội dung.
  - 6 trang công cụ theo việc, mỗi trang mở sẵn hồ sơ phù hợp: `/check-pdf-redaction` (court), `/remove-pdf-metadata`, `/remove-tracked-changes-and-comments` (court), `/find-hidden-sheets-excel` (financials), `/remove-location-from-photo` (posting publicly), `/scan-text-for-secrets` (AI chatbot, có ô dán chữ).
  - Mỗi trang: title ≤ 60 ký tự, description, H1, công cụ ở màn hình đầu, "Why this matters" có ví dụ thật kèm link nguồn, hướng dẫn từng bước, 5–6 FAQ, 4 công cụ liên quan, "Last updated" + `AUTHOR_NAME_TODO`.
  - Trang `/about`, `/privacy`, `/terms`, `404`. Footer có link mọi trang. Link "Skip to content".
  - `sitemap.xml`, `robots.txt`, canonical, hreflang (`en` + `x-default`), Open Graph, JSON-LD (`WebApplication`, `BreadcrumbList`, `WebSite`).
  - Audit code SEO: không có lỗi chặn index; đã chặn rủi ro thiếu `SITE_URL` khi deploy.
  - Test: 188 Vitest, 36 Playwright (thêm kiểm tra metadata mọi trang, sitemap, link nội bộ, 404, hồ sơ mặc định, ô dán chữ). Lighthouse mobile đạt ngưỡng trên cả 12 trang.

- **Phase 4 — phần của Claude** (2026-12-09): sẵn sàng deploy.
  - `dist/_headers` sinh tự động khi build: CSP chặt (`connect-src 'self'`, không `unsafe-inline`/`unsafe-eval`), HSTS, nosniff, no-referrer, COOP, Permissions-Policy; cache `immutable` cho `/_astro/*`; `noindex` cho `*.pages.dev`.
  - `.node-version`, `npm run verify:deploy -- https://ten-mien` (kiểm tra header, script lạ, http→https, www, `.html`, dấu `/` cuối, 404, robots, sitemap, canonical từng trang).
  - `docs/launch-checklist.md`: hướng dẫn từng bước mua tên miền, Cloudflare Pages, gắn tên miền, tắt script Cloudflare tự chèn, Search Console, Bing.
  - `docs/launch/`: bài Show HN, Product Hunt, 5 subreddit, 4 ảnh chụp màn hình (`node scripts/launch-screenshots.mjs`).
  - Test: thêm 4 Playwright chạy công cụ dưới đúng CSP thật (40 Playwright tổng).

- **Phase 5 — phần của Claude** (2026-12-09): quảng cáo làm sẵn, **đang tắt**.
  - Bật bằng biến môi trường Cloudflare: chỉ `PUBLIC_ADSENSE_CLIENT` → thẻ meta xác minh + `ads.txt`; thêm 2 `PUBLIC_ADSENSE_SLOT_*` → hiện 2 ô quảng cáo (dưới báo cáo, cuối trang hướng dẫn).
  - Ô có chiều cao cố định (không CLS), tải sau khi công cụ sẵn sàng và khi sắp cuộn tới. CSP, Referrer-Policy, `/privacy`, `/how-it-works` tự đổi theo cấu hình.
  - `docs/adsense-settings.md`: các bước trong bảng điều khiển AdSense (tắt Auto ads, tạo 2 ô, Privacy & messaging, kiểm tra sau khi bật).
  - Test: 195 Vitest, 46 Playwright (thêm bản build có quảng cáo với script Google giả: vị trí, CLS, thời điểm tải, riêng tư). Lighthouse đạt trên 12 trang (khi tắt quảng cáo).

- **Phase 6** (2026-12-10): WebMCP.
  - 3 tool cho AI agent trong trình duyệt (chỉ bật khi trình duyệt hỗ trợ): `scan_text_for_secrets`, `get_file_report`, `set_destination`. Kết quả đã che bớt, không có tên file, kèm `notChecked`.
  - Header `Origin-Trial` tự thêm khi có `WEBMCP_ORIGIN_TRIAL_TOKEN`. Trang `/how-it-works` giải thích cho người dùng.
  - Test: 12 unit mới (tổng 200 Vitest), 4 Playwright dùng API WebMCP thật của Chromium (tổng 50). Lighthouse Agentic Browsing 100.
  - `docs/webmcp.md`: cách đăng ký origin trial.
- **Đổi tên** (2026-12-10): Clean Before Send, `cleanbeforesend.com`, repo `Khang68951/Clean-Before-Send`.

## Đang làm
- **Video + chọn định dạng** (2026-12-12): kiểm tra và làm sạch video MP4/MOV (vị trí, track GPS của GoPro/drone, máy, tên, ghi chú, XMP, ngày; đọc từng phần nên video lớn vẫn chạy); "Save the clean copy as": PDF → Word/TXT (chỉ chữ nhìn thấy), ảnh JPEG/PNG/WebP. Trang mới `/remove-location-from-video`. 242 unit + 61 Playwright test, Lighthouse đạt trên 13 trang.
- **Thêm tính năng** (2026-12-11): IBAN, ký tự ẩn (+ bản sạch file chữ), tự kiểm tra lại bản sạch, nhiều file một lần (tối đa 20). 212 unit + 55 Playwright test, Lighthouse 100.
- **Đã deploy** (2026-12-10): `https://cleanbeforesend.com` trên Cloudflare Pages (project `clean-before-send`, tự deploy khi push `main`). `verify:deploy`: All checks passed (kể cả `www` → 301 về tên miền chính).
- **Search Console + Bing** (2026-12-11): đã xác minh `cleanbeforesend.com` (loại Miền), gửi sitemap, Bing báo Success; đã yêu cầu lập chỉ mục trang chủ.
- Phase 4–5 — chờ người dùng deploy và đăng ký AdSense (xem dưới).

## Chờ người dùng
1. **Tự đăng bài ra mắt** trong `docs/launch/` (đọc `docs/launch/README.md` trước; đọc luật từng subreddit).
2. **Sau khi ra mắt:** kiểm tra lượng tìm kiếm của 6 cụm từ trong Google Search Console. Gộp trang nào không có ai tìm.
3. **AdSense (sau khi site chạy):** làm theo `docs/adsense-settings.md`. Sau khi bật, gửi Claude lỗi CSP trong console (nếu có) và điểm PageSpeed mobile (phải ≥ 90).
4. **WebMCP origin trial (tùy chọn):** đăng ký theo `docs/webmcp.md`, đặt `WEBMCP_ORIGIN_TRIAL_TOKEN` trên Cloudflare.

## Việc tiếp theo
- Sau 2–3 tuần: đọc số liệu Search Console người dùng gửi, làm vòng cải thiện hằng tuần (`PLAN.md` mục 9).
- Hết các Phase trong `PLAN.md`. Sau ra mắt: vòng lặp hằng tuần (`PLAN.md` mục 9).
- Chờ người dùng quyết: có thiết kế API thu phí cho agent không (`PLAN.md` 8.4).
