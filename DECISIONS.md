# DECISIONS

| Ngày | Quyết định | Lý do |
|---|---|---|
| 2026-12-09 | Bỏ toàn bộ phần donate (Ko-fi, `DonateBox`). Đã sửa `PLAN.md`. | Người dùng yêu cầu. |
| 2026-12-09 | Dùng **Astro 6.4.8** thay vì Astro 7 mới nhất. `engines.node` = `>=22.12.0`. | Astro 7 cần Node ≥ 22.23.4, máy đang có Node 22.14. Không tự nâng Node trên máy người dùng. |
| 2026-12-09 | Chấp nhận tạm cảnh báo `npm audit` của Astro ≤ 7.4.6 (XSS khi SSR, RCE khi tối ưu ảnh AVIF, esbuild dev server đọc file trên Windows). | Site xuất tĩnh, nội dung do mình viết, không dùng `astro:assets` cho ảnh người dùng, không có server. Chỉ dev server chạy local là còn rủi ro nhỏ. Sẽ nâng lên Astro ≥ 7.4.7 ngay khi máy có Node ≥ 22.23.4 (xem PROGRESS "Chờ người dùng"). |
| 2026-12-09 | Ghim `@astrojs/language-server` = 2.16.16 qua `overrides`. | Bản 2.17.x dùng `@astrojs/astro2tsx` mới, lỗi `convertToTsx is not a function` khi chạy `astro check` với Astro 6. |
| 2026-12-09 | Giữ `pdf-lib` 1.17.1 và `exifr` 7.1.3 dù không cập nhật từ 2022. | Không có lỗ hổng trong `npm audit`. Mình chỉ dùng phần cơ bản (pdf-lib: ghép ảnh thành PDF; exifr: đọc EXIF). Bản sạch ảnh dùng canvas, không phụ thuộc exifr. |
| 2026-12-09 | Cài skill bằng cách clone repo gốc, đọc, rồi copy vào `.claude/skills/` thay vì `npx skills add`. | Đảm bảo bản cài đúng là bản đã đọc. Commit nguồn: marketingskills `911ac97`, anthropics/skills `c82f95b`, modern-web-guidance `583b65a`. |
| 2026-12-09 | Trong `marketingskills`, skill `schema-markup` nay tên là `schema`. Đã cài `seo-audit`, `copywriting`, `schema`. | Repo đổi tên. |
| 2026-12-09 | Không cài plugin `claude-seo`; `modern-web-guidance` cài dưới dạng skill dự án. | Không có `claude` CLI trong PATH, lệnh `/plugin` chỉ người dùng gõ được. `claude-seo` thêm hook chạy Python ở mọi lần Read/Write/Edit và audit đầy đủ có gửi request ra ngoài (Common Crawl, web search) → để người dùng tự quyết. |
| 2026-12-09 | Lighthouse CI chạy trên `dist/` tĩnh, mobile, ngưỡng performance ≥ 0.95, TBT ≤ 200 ms (thay cho INP vì Lighthouse không đo INP trong lab). | INP chỉ đo được với tương tác thật; TBT là chỉ số lab tương ứng. INP thật sẽ đo bằng `web-vitals` sau khi ra mắt. |
