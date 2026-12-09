# AdSense: việc người dùng làm

Code quảng cáo đã có sẵn nhưng đang **tắt**. Nó chỉ bật khi bạn đặt biến môi trường trên Cloudflare Pages. Làm theo thứ tự dưới đây.

Không ai (kể cả Claude) cần mật khẩu, thông tin ngân hàng hay giấy tờ của bạn. Bạn tự nhập trên trang của Google.

## Điều kiện trước
- Site đã chạy trên tên miền thật, `npm run verify:deploy` báo `All checks passed` (xem `docs/launch-checklist.md`).
- Bạn từ 18 tuổi trở lên, có tài khoản ngân hàng nhận được tiền từ nước ngoài.
- Nên chờ đến khi site có chút lượt truy cập thật. Google có thể từ chối site quá mới hoặc ít nội dung; nếu bị từ chối, sửa theo lý do Google đưa rồi gửi lại.

## Bước 1. Đăng ký và xác minh site
1. Vào adsense.google.com, đăng ký bằng tài khoản Google của bạn, thêm site `TEN-MIEN-CUA-BAN.com`.
2. Google cho bạn mã nhà xuất bản dạng `ca-pub-` + 16 chữ số.
3. Cloudflare Pages → dự án → *Settings* → *Environment variables* (Production) → thêm:
   | Tên | Giá trị |
   |---|---|
   | `PUBLIC_ADSENSE_CLIENT` | `ca-pub-xxxxxxxxxxxxxxxx` |
4. *Deployments* → *Retry deployment* (hoặc push bất kỳ commit nào) để build lại.
5. Lúc này site có thẻ `<meta name="google-adsense-account">` và file `/ads.txt`, **nhưng chưa tải quảng cáo nào**. CSP vẫn chặt như cũ.
6. Trong AdSense, chọn cách xác minh **"Meta tag"** (hoặc **"ads.txt snippet"**), bấm *Verify*, rồi *Request review*.

**Xong khi:** `npm run verify:deploy -- https://TEN-MIEN-CUA-BAN.com` có dòng `PASS ads.txt lists ca-pub-…`. Chờ Google duyệt (thường vài ngày đến vài tuần).

## Bước 2. Sau khi được duyệt: tắt Auto ads
*Ads* → *By site* → bút chì cạnh tên miền:
- **Tắt Auto ads.** Mình chỉ dùng 2 ô quảng cáo đặt tay, ở chỗ đã kiểm tra là xa vùng thả file và các nút.
- Nếu sau này bạn vẫn muốn bật Auto ads, **bắt buộc**: tắt *Vignette ads*, tắt *Anchor ads* (hoặc chỉ cho ở đáy màn hình), tắt *Side rail*, tắt mọi *additional triggers* / *intent-driven formats*; trong *Excluded areas* chọn khung công cụ (vùng thả file, báo cáo và các nút). Sau đó nhờ Claude kiểm tra lại.

## Bước 3. Tạo 2 ô quảng cáo
*Ads* → *By ad unit* → *Display ads*:
1. Tên `report`, chọn kiểu **Responsive** → *Create* → trong đoạn code Google đưa, chép số trong `data-ad-slot="…"`.
2. Làm lại với tên `content`.

Bạn không cần dán đoạn code của Google vào site. Code site đã có sẵn và đặt sẵn kích thước cố định (để trang không bị giật khi quảng cáo hiện).

## Bước 4. Bật quảng cáo
Cloudflare Pages → *Environment variables* (Production) → thêm:
| Tên | Giá trị |
|---|---|
| `PUBLIC_ADSENSE_SLOT_REPORT` | số của ô `report` |
| `PUBLIC_ADSENSE_SLOT_CONTENT` | số của ô `content` |

Build lại. Từ bản build này:
- Ô `report` nằm dưới cùng báo cáo (sau mục "What we did not check"); ô `content` ở cuối các trang hướng dẫn, trước dòng tác giả.
- Script quảng cáo chỉ tải sau khi công cụ đã sẵn sàng; mỗi ô chỉ xin quảng cáo khi người dùng cuộn gần tới.
- Trang `/privacy` và `/how-it-works` tự đổi chữ để nói có quảng cáo Google, cookie, và link chính sách của Google.
- CSP mở thêm cho các tên miền quảng cáo của Google (danh sách trong `scripts/csp.mjs`).

Thiếu một trong hai số, hoặc sai định dạng → build báo lỗi, không deploy nửa vời.

## Bước 5. Privacy & messaging (bắt buộc cho khách châu Âu)
*Privacy & messaging* → *European regulations* → *Create message*:
- Chọn site, ngôn ngữ English, bật cho **EEA, UK và Switzerland**.
- Giữ lựa chọn "Do not consent" hiện rõ (mặc định của Google).
- *Publish*.

Thông báo đồng ý do script của Google tự hiện; không cần sửa code.

## Bước 6. Kiểm tra sau khi bật
1. `npm run verify:deploy -- https://TEN-MIEN-CUA-BAN.com` → `All checks passed`.
2. Mở site bằng Chrome, F12 → *Console*, mở một trang công cụ, thả một file, cuộn xuống báo cáo và cuối trang. Nếu thấy dòng có chữ **"Content Security Policy"** hoặc **"Refused to"**, chép nguyên dòng gửi Claude: đó là một tên miền Google cần thêm vào `scripts/csp.mjs`.
3. Ô quảng cáo trống vài ngày đầu là bình thường. Trống lâu + có lỗi CSP ở console → làm như mục 2.
4. Đo tốc độ: pagespeed.web.dev → dán `https://TEN-MIEN-CUA-BAN.com/check-pdf-redaction` → tab *Mobile*. Điểm Performance phải **≥ 90**. Nếu thấp hơn, gửi Claude kết quả.

## Không bao giờ làm
- Không tự bấm vào quảng cáo của mình, không nhờ người khác bấm (Google sẽ khóa tài khoản).
- Không thêm chữ kiểu "hãy bấm vào quảng cáo để ủng hộ".
- Không đặt thêm quảng cáo gần vùng thả file hay các nút, kể cả bằng Auto ads.
