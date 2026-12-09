# PROGRESS

## Đã xong
- **Phase 0** (2026-12-09): Astro 6 + TS strict, ESLint, Vitest, Playwright, Lighthouse CI, CI GitHub Actions, cấu trúc thư mục, skill dự án trong `.claude/skills/`. Build, lint, typecheck, test, e2e xanh; Lighthouse mobile 100/100/100/100 trên trang chủ trống.

## Đang làm
- Phase 1: MVP PDF và Word.

## Chờ người dùng
1. **Nâng Node lên ≥ 22.23.4 (khuyên dùng Node 24 LTS)** để mình nâng Astro lên ≥ 7.4.7 và hết cảnh báo bảo mật. Ví dụ: `winget upgrade OpenJS.NodeJS.LTS`.
2. **Plugin Claude Code** (tùy chọn, cần gõ trong phiên Claude):
   - `/plugin marketplace add AgriciDaniel/claude-seo` rồi `/plugin install claude-seo@agricidaniel-claude-seo`. Lưu ý: plugin này thêm hook chạy Python mỗi lần đọc/sửa file và audit đầy đủ gửi request ra ngoài. Đã đọc repo (commit `b209a09`).
   - `modern-web-guidance` đã có sẵn dạng skill dự án, không cần cài plugin.
3. Tạo repo GitHub và push để CI chạy (CI chưa chạy lần nào trên GitHub).

## Việc tiếp theo
- Phase 1 theo `PLAN.md` mục 3.
