# WebMCP: tool cho AI agent trong trình duyệt

## Đã có gì
Mọi trang có công cụ đều khai báo 3 tool cho agent (chỉ khi trình duyệt hỗ trợ WebMCP; trình duyệt khác không thấy gì thay đổi):

| Tool | Làm gì | Thay đổi trang? |
|---|---|---|
| `scan_text_for_secrets` | Quét đoạn chữ agent đưa (mật khẩu, API key, số thẻ, số giấy tờ, email, điện thoại) | Không |
| `get_file_report` | Đọc báo cáo của file **người dùng tự thả vào** (agent không truyền file được) | Không |
| `set_destination` | Đổi "Where is this file going?" và cập nhật báo cáo đang hiện | Có (đổi lại được) |

Tất cả chạy trên máy người dùng, không gửi gì lên máy chủ. Kết quả chỉ có đoạn đã che bớt, không có tên file.
Code: `src/scripts/agent-tools.ts`. Test: `tests/e2e/webmcp.spec.ts` (dùng API thật của Chromium), `tests/unit/agent-tools.test.ts`. Lighthouse "Agentic Browsing": 100.

## Tình trạng WebMCP (10/12/2026)
- Chrome đang cho dùng thử (origin trial). Các bài tổng hợp cho biết bản thử kéo dài tới **30/03/2027**, chưa có ngày chính thức. Kiểm tra lại trên chromestatus.com trước khi đăng ký.
- Không có token: chỉ người tự bật cờ `chrome://flags/#enable-webmcp-testing` mới dùng được tool.
- Có token: người dùng Chrome bình thường (bản hỗ trợ) dùng được.

## Việc người dùng làm: đăng ký origin trial (tùy chọn, khoảng 5 phút)
1. Vào **developer.chrome.com/origintrials** → *Active trials* → tìm **WebMCP** → *Register*.
2. Đăng nhập bằng tài khoản Google của bạn.
3. *Web Origin*: `https://cleanbeforesend.com`. Không tích *third-party matching*. Có thể tích *Match all subdomains* nếu muốn dùng cả `www`.
4. Đồng ý điều khoản → *Register*. Chép **token** (chuỗi dài).
5. Cloudflare Pages → dự án → *Settings* → *Environment variables* (Production) → thêm:
   | Tên | Giá trị |
   |---|---|
   | `WEBMCP_ORIGIN_TRIAL_TOKEN` | token vừa chép |
6. Build lại (*Retry deployment* hoặc push một commit). Script sẽ thêm header `Origin-Trial` vào mọi trang.

**Xong khi:** mở site bằng Chrome, F12 → *Console*, gõ `'modelContext' in document` → `true` (không cần bật cờ).

Token là thông tin công khai (trình duyệt nào cũng thấy trong header), không phải mật khẩu.
Khi trial hết hạn, Google gửi email; gia hạn hoặc xóa biến môi trường. Khi WebMCP chính thức, xóa biến này.

## Chưa làm (cần bạn đồng ý)
`PLAN.md` mục 8.4: thiết kế API thu phí theo lượt cho agent (x402 hoặc Cloudflare). Mình **chưa làm** vì cần bạn đồng ý trước. Lưu ý: một API như vậy chạy trên máy chủ, tức là file sẽ rời trình duyệt, trái với nguyên tắc số 1 hiện nay. Nếu muốn làm, cần quyết định lại nguyên tắc đó cho riêng API.
