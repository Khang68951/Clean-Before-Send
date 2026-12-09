# CLAUDE.md — Luật làm việc cho dự án Pre-send Check

Đọc file này mỗi lần bắt đầu. Kế hoạch đầy đủ nằm trong `PLAN.md`.

## Cách làm việc
- Làm tự động theo `PLAN.md`, từng Phase một. Không hỏi lại những gì `PLAN.md` đã quyết.
- Khi phải tự quyết một điều chưa có trong kế hoạch: chọn cách đơn giản và an toàn nhất, ghi vào `DECISIONS.md` (ngày, quyết định, lý do).
- Cuối mỗi phiên hoặc mỗi Phase: cập nhật `PROGRESS.md` (đã xong, đang làm, chờ người dùng, việc tiếp theo) và commit với message rõ ràng.
- Gặp mục **[NGƯỜI LÀM]**: dừng mục đó, ghi vào "Chờ người dùng" trong `PROGRESS.md`, làm tiếp phần khác.
- Không tự đăng bài lên mạng xã hội, không tự tạo tài khoản, không nhập thông tin thanh toán hay mật khẩu.

## Nguyên tắc sản phẩm (không được vi phạm)
1. **File người dùng không bao giờ rời trình duyệt.** Không gửi nội dung file, tên file hay kết quả kiểm tra lên bất kỳ máy chủ nào, kể cả analytics. Test riêng tư trong Playwright phải luôn xanh.
2. **Kiểm tra bằng quy tắc, không dùng AI đoán.**
3. **Trung thực:** không hứa "100% safe". Luôn hiển thị danh sách những gì chưa kiểm tra (`notChecked`).
4. **Không hiển thị lại toàn bộ dữ liệu nhạy cảm** trong báo cáo: chỉ hiện đoạn đã che bớt (ví dụ `AKIA…7Q2X`).
5. **Quảng cáo không bao giờ nằm trong hoặc sát vùng thả file và các nút.** Không vignette, không popup.

## Chất lượng
- TypeScript strict. Không dùng `any` nếu không có lý do ghi trong comment.
- Mỗi kiểm tra trong `src/engine/` phải có test phát hiện đúng và test không báo nhầm.
- Trước khi commit: `npm run lint && npm run typecheck && npm test`.
- Ngân sách tốc độ (mobile): LCP < 2,5 s, INP < 200 ms, CLS < 0,1, Lighthouse performance ≥ 95 (≥ 90 sau khi có quảng cáo).
- Xử lý file nặng trong Web Worker.
- Hỗ trợ bàn phím, có focus rõ ràng, đạt WCAG AA về tương phản.

## Nội dung và SEO
- Ngôn ngữ trên web: tiếng Anh, câu ngắn, từ đơn giản, viết cho người không rành kỹ thuật.
- Mọi con số và ví dụ thật phải có link nguồn. Kiểm tra lại mọi câu AI viết.
- Không bịa tác giả, không dùng ảnh chân dung AI. Dùng placeholder `AUTHOR_NAME_TODO` cho tới khi người dùng cung cấp.
- Không tạo trang chỉ đổi từ khóa. Mỗi trang phải là một việc thật với chế độ công cụ riêng.
- Dùng skill/plugin đã cài: `modern-web-guidance` khi viết code giao diện, `webapp-testing` khi test, `seo-audit` / `claude-seo` / `schema-markup` / `copywriting` khi làm trang SEO.

## Bảo mật khi dùng mã bên ngoài
- Đọc README/SKILL.md trước khi cài bất kỳ skill, plugin hay package nào.
- Chỉ cài từ repo gốc ghi trong `PLAN.md`. Không chạy lệnh kiểu `curl ... | bash` mà chưa đọc nội dung.
- Kiểm tra `npm audit` sau khi thêm package.
