# PLAN: Pre-send Check

> **Claude Code:** Đọc toàn bộ file này và `CLAUDE.md` trước khi làm. Làm lần lượt từng Phase. Cuối mỗi Phase, cập nhật `PROGRESS.md` và commit. Khi gặp mục có nhãn **[NGƯỜI LÀM]** thì dừng, ghi vào `PROGRESS.md` mục "Chờ người dùng", rồi làm tiếp phần khác không phụ thuộc vào mục đó.

---

## 0. Overview

### Sản phẩm
**Pre-send Check** là web công cụ miễn phí bằng tiếng Anh. Người dùng thả một file vào. Công cụ báo file đang để lộ gì, giải thích bằng lời dễ hiểu, rồi tạo một bản sạch để gửi đi. **Mọi xử lý chạy trên trình duyệt, file không bao giờ rời máy người dùng.**

### Vì sao làm cái này (tóm tắt nghiên cứu 12/2026)
- 79% nhân viên Mỹ ở công ty lớn đã nhập thông tin nhạy cảm vào AI (Zapier, 5/2026).
- File Epstein (12/2025) để lộ chữ dưới ô bôi đen chỉ bằng copy-paste. Nghiên cứu PETS 2023 cho thấy 11 công cụ che PDF phổ biến đều làm lộ thông tin.
- Công ty luật trả tiền cho phần mềm xóa metadata (Litera, Draftable). Người ngoài chỉ có công cụ rời rạc cho từng định dạng.
- Mô hình "công cụ nội bộ chạy trên máy → bản public" đã thành công: CyberChef (GCHQ, 1,4 triệu người dùng), HAR Sanitizer (Cloudflare).
- Lợi thế cạnh tranh: **một chỗ cho mọi định dạng + chứng minh được là không upload + báo cáo cho người không rành kỹ thuật.**

### Người dùng chính
Luật sư và trợ lý luật, HR, người làm tuyển dụng, kế toán, nhà báo, nhân viên công ty nhỏ ở Mỹ, Anh, Canada, Úc, NZ, Ireland.

### Kiếm tiền
1. Google AdSense: quảng cáo nằm trong trang, **không vignette, không popup, không chen vào vùng công cụ**.
2. (Sau này) API thu tiền theo lượt cho AI agent.

> Đã bỏ donate (Ko-fi) theo yêu cầu người dùng ngày 2026-12-09.

### Không làm (non-goals)
- Không có tài khoản, không đăng nhập, không backend xử lý file.
- Không dùng AI để "đoán" kết quả kiểm tra: chỉ dùng quy tắc rõ ràng.
- Không tạo hàng loạt trang chỉ đổi từ khóa (Google coi là spam).
- Không hứa "an toàn 100%". Luôn ghi "helps you check".

---

## 1. Tech stack (đã chốt, không cần hỏi lại)

| Phần | Lựa chọn | Lý do |
|---|---|---|
| Framework | **Astro** + TypeScript, xuất trang tĩnh | Trang nhẹ, SEO tốt, mỗi công cụ là một trang |
| UI tương tác | Vanilla TS hoặc Preact island nhỏ | Giữ INP thấp |
| PDF đọc | `pdfjs-dist` | Lấy text, vị trí chữ, vẽ trang |
| PDF ghi | `pdf-lib` | Tạo bản sạch |
| DOCX/XLSX/PPTX | `jszip` + đọc XML trực tiếp | Office là file zip chứa XML |
| Ảnh | `exifr` (đọc), canvas (ghi lại ảnh không có EXIF) | |
| Xử lý nặng | Web Worker | Không làm đơ giao diện |
| Test | Vitest (logic), Playwright (giao diện) | |
| Đo tốc độ | Lighthouse CI | |
| Host | Cloudflare Pages | Miễn phí, nhanh |

Nếu một thư viện không còn được duy trì hoặc có lỗi bảo mật, được phép thay bằng thư viện tương đương. Ghi lý do vào `DECISIONS.md`.

---

## 2. Phase 0: Cài skill, plugin và dựng dự án

### 2.1 Cài skill và plugin hỗ trợ (chạy theo thứ tự)

Trước khi cài, mở và đọc `SKILL.md` hoặc README của từng repo. Chỉ cài từ repo gốc dưới đây, không cài bản sao.

```bash
# 1. Best practice web hiện đại + Core Web Vitals (của đội Chrome)
claude plugin marketplace add GoogleChrome/modern-web-guidance
claude plugin install modern-web-guidance@googlechrome

# 2. Audit SEO toàn diện: schema, sitemap, hreflang, AI search
#    (chạy trong phiên Claude Code)
/plugin marketplace add AgriciDaniel/claude-seo
/plugin install claude-seo@agricidaniel-claude-seo

# 3. Skill marketing và SEO: seo-audit, schema, copywriting, programmatic-seo
npx skills add coreyhaines31/marketingskills --skill seo-audit
npx skills add coreyhaines31/marketingskills --skill copywriting
npx skills add coreyhaines31/marketingskills --skill schema-markup

# 4. Test web app bằng Playwright, và skill thiết kế giao diện
npx skills add https://github.com/anthropics/skills --skill webapp-testing
npx skills add https://github.com/anthropics/skills --skill frontend-design
```

Nếu một lệnh lỗi do cú pháp đã đổi: đọc README mới nhất của repo đó và dùng lệnh đúng. Nếu tên skill trong `marketingskills` khác với ở trên, liệt kê các skill có sẵn và chọn skill tương ứng. Ghi lại lệnh thực tế đã dùng vào `DECISIONS.md`.

Công cụ dev cài trong dự án (không phải skill):
```bash
npm i -D @lhci/cli vitest @playwright/test
npm i web-vitals
```
- Lighthouse CI: https://github.com/GoogleChrome/lighthouse-ci
- web-vitals: https://github.com/GoogleChrome/web-vitals

### 2.2 Dựng dự án
1. `git init`, tạo Astro project (template minimal, TypeScript strict).
2. Tạo các file: `PROGRESS.md`, `DECISIONS.md`, `README.md`.
3. Cấu trúc thư mục:
```
src/
  engine/           # logic kiểm tra, KHÔNG import gì từ UI
    pdf/  docx/  xlsx/  image/  text/
    types.ts        # Finding, Severity, Report
  worker/           # Web Worker gọi engine
  components/       # DropZone, ReportView, CleanButton, AdSlot
  pages/            # mỗi công cụ một trang
  content/          # nội dung hướng dẫn, FAQ (markdown)
tests/
  fixtures/         # file mẫu có lỗi và không lỗi
  engine/           # Vitest
  e2e/              # Playwright
```
4. Cài CI (GitHub Actions): lint, typecheck, Vitest, Playwright, Lighthouse CI.

**Xong Phase 0 khi:** `npm run build` chạy được, CI xanh, trang chủ trống deploy được ở local.

---

## 3. Phase 1: MVP cho PDF và Word

### 3.1 Kiểu dữ liệu chung
```ts
type Severity = "high" | "medium" | "info";
interface Finding {
  id: string;               // ví dụ "pdf.text-under-box"
  severity: Severity;
  title: string;            // tiếng Anh, dễ hiểu, ví dụ "Text is still readable under a black box"
  explanation: string;      // 1–2 câu: vì sao nguy hiểm
  location?: { page?: number; sheet?: string; bbox?: [number,number,number,number] };
  evidence?: string;        // đoạn trích đã che bớt, KHÔNG hiển thị đầy đủ dữ liệu nhạy cảm
  fixable: boolean;
}
interface Report { fileName: string; fileType: string; findings: Finding[]; checkedAt: string; notChecked: string[]; }
```
`notChecked` liệt kê những loại rò rỉ công cụ CHƯA kiểm tra được, để hiển thị trung thực cho người dùng.

### 3.2 Kiểm tra PDF
- **Bôi đen giả:** tìm hình chữ nhật tô màu đậm, kiểm tra có ký tự text nằm dưới không (cùng ý tưởng với Free Law Project x-ray: https://github.com/freelawproject/x-ray, có thể đọc code để tham khảo thuật toán).
- Chữ trắng trên nền trắng, chữ cỡ quá nhỏ, chữ nằm ngoài vùng trang.
- Metadata: Author, Creator, Producer, ngày tạo, XMP.
- File đính kèm nhúng trong PDF, annotation và comment.
- **Bản sạch:** vẽ từng trang thành ảnh rồi ghép thành PDF mới (giống cách in ra rồi scan lại). Ghi rõ cho người dùng: bản sạch sẽ không còn chọn được chữ.

### 3.3 Kiểm tra Word (.docx)
- Track changes (`w:ins`, `w:del`), comment, tên tác giả trong comment và revision.
- `docProps/core.xml`, `docProps/app.xml`: tác giả, công ty, người sửa cuối, số lần sửa, template.
- Chữ ẩn (`w:vanish`), field code, liên kết tới đường dẫn nội bộ.
- **Bản sạch:** xóa comment, xóa metadata cá nhân. Với track changes: **không tự chấp nhận thay đổi**. Báo cho người dùng và để họ chọn "Accept all and clean" hay "Keep and just warn".

### 3.4 Giao diện
- Trang chủ: tiêu đề rõ, một DropZone lớn, dòng nhỏ "Your file never leaves your device. Works offline."
- Báo cáo: nhóm theo mức độ, mỗi mục có giải thích ngắn và chỉ vị trí (với PDF thì vẽ khung đỏ trên ảnh trang).
- Nút "Download clean copy" và nút "Download report (PDF)".
- Trang **/how-it-works**: hướng dẫn người dùng tự kiểm chứng (ngắt mạng rồi dùng thử, mở tab Network).
- Ngôn ngữ trên web: **tiếng Anh**, giọng đơn giản, câu ngắn.

### 3.5 Test
- Tạo bộ file mẫu trong `tests/fixtures/` bằng script (pdf-lib, docx tự build bằng jszip): mỗi loại lỗi một file "có lỗi" và một file "sạch".
- Mỗi kiểm tra phải có test "phát hiện đúng" và test "không báo nhầm".
- Playwright: thả file, thấy báo cáo, tải bản sạch, rồi kiểm tra lại bản sạch thì không còn lỗi.
- Test chạy khi offline: chặn toàn bộ request mạng sau khi trang tải, công cụ vẫn chạy.
- **Test riêng tư:** Playwright ghi lại mọi request trong lúc xử lý file. Test phải fail nếu có bất kỳ request nào chứa dữ liệu của file.

**Xong Phase 1 khi:** mọi test xanh, Lighthouse mobile ≥ 95 điểm performance, LCP < 2,5 s, INP < 200 ms, CLS < 0,1.

---

## 4. Phase 2: Excel, ảnh, văn bản, hồ sơ theo nghề

- **Excel (.xlsx):** sheet ẩn và very hidden, hàng/cột ẩn, comment và note, liên kết ngoài (`externalLinks`, lộ đường dẫn thư mục), named range, metadata.
- **PowerPoint (.pptx):** slide ẩn, speaker notes, comment, metadata.
- **Ảnh (JPG/PNG/HEIC nếu được):** GPS, thiết bị, ngày chụp. Bản sạch: vẽ lại qua canvas để bỏ toàn bộ EXIF.
- **Văn bản và nội dung trong mọi file:** API key, private key, JWT, mật khẩu dạng `password=`, email, số điện thoại, số thẻ (kiểm tra Luhn), SSN (US), National Insurance (UK), SIN (CA), TFN (AU), IRD (NZ), PPS (IE). Mỗi mẫu phải có test không báo nhầm.
- **Hồ sơ theo nghề** (chọn trước khi kiểm tra, quyết định mức độ nghiêm trọng):
  - "Sending to opposing counsel / court"
  - "Sending a candidate profile to a client"
  - "Sharing financials outside the company"
  - "Pasting into an AI chatbot"
  - "Posting publicly"

**Xong Phase 2 khi:** như Phase 1, cộng thêm mỗi định dạng có ít nhất 5 fixture lỗi và 3 fixture sạch.

---

## 5. Phase 3: Trang SEO và nội dung

Dùng skill `seo-audit`, `copywriting`, `schema-markup` và plugin `claude-seo` cho phase này.

### 5.1 Danh sách trang
Mỗi trang là **một việc thật**, mở sẵn đúng chế độ của công cụ, có hướng dẫn và FAQ riêng. Không nhân bản nội dung.

| URL | Việc người dùng muốn làm |
|---|---|
| `/` | Check any file before you send it |
| `/check-pdf-redaction` | Check if a PDF redaction is really secure |
| `/remove-pdf-metadata` | Remove author and hidden data from a PDF |
| `/remove-tracked-changes-and-comments` | Clean a Word file before sending |
| `/find-hidden-sheets-excel` | Find hidden and very hidden sheets, external links |
| `/remove-location-from-photo` | Remove GPS and camera data from photos |
| `/scan-text-for-secrets` | Find API keys and passwords before sharing |
| `/how-it-works` | Chứng minh xử lý trên máy |
| `/about`, `/privacy`, `/terms` | Trang tin cậy |

Trước khi viết mỗi trang: tìm lượng tìm kiếm và đối thủ cho cụm từ đó (nếu có công cụ; nếu không, ghi vào `PROGRESS.md` để người dùng kiểm tra bằng Google Search Console sau). Nếu cụm từ không có ai tìm thì gộp vào trang khác thay vì tạo trang mới.

### 5.2 Mỗi trang cần có
- `<title>` và meta description viết bằng từ người dùng thật sự gõ.
- H1 rõ ràng, công cụ nằm ngay màn hình đầu.
- Dưới công cụ: "Why this matters" (có ví dụ thật như vụ file Epstein, có link nguồn), hướng dẫn từng bước, 4–6 câu hỏi FAQ.
- Ghi "Last updated" và tên tác giả thật (người dùng sẽ cung cấp **[NGƯỜI LÀM]**; trước đó để placeholder dễ tìm, ví dụ `AUTHOR_NAME_TODO`).
- Schema: `WebApplication` (hoặc `SoftwareApplication`), `FAQPage` nếu phù hợp, `BreadcrumbList`.
- Liên kết nội bộ tới 3–5 công cụ liên quan.
- `sitemap.xml`, `robots.txt`, canonical cho mọi trang.
- Cấu trúc URL sẵn sàng cho bản dịch sau này: `/de/...`, `/fr/...` + `hreflang`. **Chưa dịch ở phase này.**

### 5.3 Quy tắc nội dung
- Nội dung AI viết phải được kiểm tra lại từng câu. Mọi con số phải có link nguồn.
- Không bịa tác giả, không dùng ảnh chân dung AI.
- Không viết bài chung chung kiểu "What is metadata" chỉ để kéo traffic nếu không gắn với công cụ.

**Xong Phase 3 khi:** chạy `/seo audit` trên bản build local không còn lỗi mức nghiêm trọng, mọi trang qua Lighthouse như Phase 1.

---

## 6. Phase 4: Deploy và ra mắt

**[NGƯỜI LÀM]** trước khi bắt đầu phase này:
- Mua tên miền `.com` ngắn, không gắn với một nước.
- Tạo tài khoản Cloudflare, kết nối repo GitHub với Cloudflare Pages.
- Xác minh tên miền trong Google Search Console và Bing Webmaster Tools.

Claude Code làm:
1. Cấu hình build cho Cloudflare Pages, header bảo mật (CSP chặt, không cho gửi dữ liệu ra ngoài trừ domain quảng cáo), cache tĩnh.
2. Viết sẵn hướng dẫn từng bước cho các mục [NGƯỜI LÀM] vào `docs/launch-checklist.md`.
3. Soạn sẵn bài ra mắt cho Product Hunt, Reddit (r/LawFirm, r/Paralegal, r/humanresources, r/Accounting, r/privacy) và Hacker News (Show HN). **Không tự đăng. Người dùng tự đăng.**

---

## 7. Phase 5: Quảng cáo

**[NGƯỜI LÀM]:** đăng ký AdSense (cần 18+, tài khoản ngân hàng nhận chuyển khoản quốc tế).

Claude Code làm:
1. Component `AdSlot`: chỉ hiển thị ở **dưới báo cáo** và **cuối nội dung hướng dẫn**. Giữ chỗ sẵn chiều cao để không làm CLS tăng. Tải script quảng cáo sau khi công cụ đã sẵn sàng.
2. **Không bao giờ đặt quảng cáo trong hoặc sát DropZone và các nút bấm** (tránh bấm nhầm, vi phạm chính sách AdSense).
3. Tạo `ads.txt` với placeholder publisher ID.
4. Ghi vào `docs/adsense-settings.md` các bước người dùng phải làm trong bảng điều khiển AdSense:
   - Auto ads: **TẮT Vignette ads và "additional triggers"**. Anchor ads chỉ ở dưới đáy hoặc tắt.
   - Thêm vùng công cụ vào "Excluded areas".
   - Bật Privacy & messaging (CMP của Google) cho khách EEA, Anh, Thụy Sĩ.
5. Chạy lại Lighthouse sau khi gắn quảng cáo. Nếu điểm tụt dưới 90, sửa cách tải quảng cáo.

---

## 8. Phase 6: Sẵn sàng cho AI agent

1. Đọc tài liệu WebMCP mới nhất (developer.chrome.com và Chromium blink-dev). Chrome đang thử nghiệm từ bản 149, dự kiến chính thức bản 157.
2. Khai báo các công cụ chính bằng WebMCP, ưu tiên kiểu khai báo trên form. **Chỉ bật khi trình duyệt hỗ trợ (feature detection)**, không được làm hỏng trang ở trình duyệt khác.
3. Đảm bảo HTML ngữ nghĩa: `<button>`, `<label>`, `<form>` đúng chuẩn. Chạy mục "Agentic browsing" của Lighthouse nếu có.
4. Thiết kế (chưa làm) API cho agent: endpoint, giới hạn miễn phí, thu tiền theo lượt qua x402 hoặc Cloudflare Monetization Gateway. Ghi vào `docs/agent-api-design.md`. **Chỉ làm khi người dùng đồng ý.**
5. **Không** cần làm `llms.txt` (Google bỏ qua, gần như không ai đọc).

---

## 9. Vòng lặp hằng tuần sau khi ra mắt

Mỗi tuần, khi người dùng mở Claude Code và nói "weekly review":
1. Người dùng xuất số liệu Search Console (CSV) vào `data/gsc/`. **[NGƯỜI LÀM]**
2. Claude Code phân tích: trang nào có lượt hiển thị nhưng ít click (sửa title và mô tả), cụm từ nào xuất hiện mà chưa có trang (đề xuất trang mới hoặc gộp), nước nào nhiều khách (gợi ý bản dịch tiếp theo).
3. Chạy lại `/seo audit`, Lighthouse, toàn bộ test.
4. Ghi kết quả và việc tuần tới vào `PROGRESS.md`.

---

## 10. Danh sách việc chỉ người dùng làm được [NGƯỜI LÀM]

- Mua tên miền, tạo tài khoản Cloudflare, GitHub.
- Xác minh Google Search Console, Bing Webmaster Tools.
- Đăng ký AdSense, chỉnh cài đặt AdSense theo `docs/adsense-settings.md`.
- Cung cấp tên thật và tiểu sử ngắn cho trang About.
- Tự đăng bài ra mắt lên Product Hunt, Reddit, Hacker News.
- Xuất số liệu Search Console hằng tuần.
- Đồng ý trước khi làm API thu tiền cho agent.
