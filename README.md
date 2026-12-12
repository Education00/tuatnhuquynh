# Uplocket

Mã nguồn cửa hàng tại [www.huuanh.shop](https://www.huuanh.shop/). Vercel phục vụ giao diện tĩnh và API tra cứu. Supabase quản lý đăng nhập, đơn hàng, ví và xác nhận thanh toán qua payOS.

## Cấu trúc và đặt tên

| Đường dẫn | Chức năng |
| --- | --- |
| `index.html` | Trang chủ, bảng giá, tra cứu tài khoản và xác nhận giá Gold |
| `tai-khoan/index.html` | Đăng nhập, hồ sơ, ví, đơn hàng và quản trị theo quyền |
| `gioi-thieu/`, `install-guide/`, `tuy-chinh/` | Giới thiệu, hướng dẫn cài DNS và thư viện khung |
| `payment.html`, `gold-payment.html` | Thanh toán Mod và Gold |
| `assets/css/`, `assets/js/` | Kiểu hiển thị và mã trình duyệt dùng chung |
| `assets/js/account/`, `assets/js/payment/` | Mô-đun tài khoản và thanh toán |
| `api/locket-profile.js` | Tra cứu hồ sơ công khai. Chỉ kết luận trạng thái Gold khi nguồn trả dữ liệu xác nhận |
| `supabase/functions/` | Edge Functions. Thư mục `_shared/` chứa mã dùng chung |
| `supabase/migrations/`, `supabase/admin/` | Lịch sử cơ sở dữ liệu và tác vụ cấu hình |
| `tests/` | Kiểm thử JavaScript, trình duyệt và SQL |

- Đặt tên tệp và thư mục do dự án quản lý bằng chữ thường không dấu, dùng dấu gạch nối giữa các từ, ví dụ `mod-checkout.js`. Tên mô tả chức năng. Mỗi trang có đường dẫn thư mục dùng `index.html`.
- Theo quy ước Python, đặt tên mô-đun bằng `snake_case`. Tên migration có dạng `YYYYMMDDHHMMSS_ten_thay_doi.sql`, khớp lịch sử Supabase. Mọi thay đổi tiếp theo tạo migration mới.
- Giữ tên thư viện, giấy phép, phông chữ, CSS đã biên dịch trong `_next/` và ảnh đã xuất bản trong `uploads/`. Nếu đổi URL đã phát hành, thêm đường dẫn tương thích trong `vercel.json`.
- Viết câu tiếng Việt tự nhiên, viết hoa đầu câu và tên riêng. Dùng `assets/js/format.js` cho số tiền VND và thời gian Việt Nam. Chỉ hiển thị thông tin đã có dữ liệu.

## Chạy và kiểm thử

Từ thư mục gốc, dùng `python3 -m http.server 3000` để xem trang tĩnh. Dùng `vercel dev` khi cần API trong `api/` và định tuyến Vercel. Các trang cấu hình sẵn dịch vụ thật. Dùng bộ kiểm thử bên dưới để thử giao dịch trên máy phát triển mà không gọi dịch vụ bên ngoài.

```sh
node --test tests/payments.test.mjs
deno check --no-lock supabase/functions/*/index.ts
python3 -m pip install playwright
python3 -m playwright install chromium
python3 tests/test_storefront.py
```

Kiểm thử trình duyệt dùng bản SDK cục bộ và mô phỏng toàn bộ phản hồi mạng. Để kiểm tra SQL, dùng một dự án Supabase cục bộ trống, chạy các migration theo thứ tự, rồi chạy `psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/checkout.sql`. Kịch bản tự hoàn tác các thay đổi. Migration lập lịch cần pg_cron, pg_net, pgcrypto và Vault của Supabase.

## Vận hành

1. Kiểm tra dự án đã liên kết bằng `supabase migration list`. Đối chiếu lịch sử trước khi chạy `supabase db push`. Với cơ sở dữ liệu mới, kiểm tra các cờ `enabled`, `wallet_enabled` và `discounts_enabled` trong `gold_qr_checkout_control` trước khi nhận đơn.
2. Cấu hình các bí mật `PAYOS_CLIENT_ID`, `PAYOS_API_KEY` và `PAYOS_CHECKSUM_KEY` trong Supabase. Triển khai các hàm bằng `supabase functions deploy`. Các hàm có `verify_jwt = false` trong `supabase/config.toml` tự xác thực theo chức năng bằng phiên người dùng, chữ ký payOS hoặc khóa lịch chạy.
3. Đặt webhook payOS về `/functions/v1/payos-webhook` của dự án. Hàm cũ `register-payos-webhook` đã ngừng hoạt động và trả HTTP 410. Kiểm tra URL trong `supabase/admin/schedule-reconciliation.sql` và chạy tệp này một lần bằng quyền quản trị sau khi triển khai `reconcile-payments`. Lịch kiểm tra mỗi 5 phút và dùng khóa trong Vault.
4. Đặt URL quay lại Auth là `https://www.huuanh.shop/tai-khoan/`. Có thể cấu hình mẫu email OTP bằng workflow `customer-email.yml` với bí mật GitHub Actions `SUPABASE_ACCESS_TOKEN`. Kiểm tra SMTP và giới hạn gửi trước khi mở đăng ký công khai. Đăng nhập Google cần OAuth Client ID, Client Secret và URL callback của Supabase trong Google Cloud. Giao diện đọc trạng thái nhà cung cấp từ Supabase Auth.
5. Vercel dùng cùng dự án cho tên miền chính và `payment.huuanh.shop`. Đối chiếu địa chỉ dịch vụ trong mã trình duyệt, danh sách miền được phép trong Edge Functions và các URL trả về nếu chuyển dự án. Giữ khóa quản trị và khóa payOS ở máy chủ.

## Đơn hàng và ví

- Khách chọn gói tại cửa hàng. Sau khi xác nhận, trang thanh toán mở bằng đường dẫn riêng `/o/<token>` cho Mod hoặc `/gold-payment.html#<token>` cho Gold. Bảo mật các liên kết này như biên nhận cá nhân.
- Đơn tạo khi đăng nhập được gắn với người mua do máy chủ xác minh. Đơn thanh toán bằng ví có bút toán liên kết. Không tự gán các đơn khách vãng lai cho tài khoản dựa trên tên Locket.
- Máy chủ chốt giá và mã giảm giá khi đặt đơn. Ví chỉ bị trừ sau khi khách xác nhận. Trạng thái thanh toán dựa trên chữ ký webhook hoặc đối soát với payOS. Kiểm tra thủ công khi số tiền chưa khớp. Không chuyển thêm tiền khi đơn đang được đối soát.
- Khi đã thanh toán, khách có 10 giây trước khi trở về trang chủ và có thể chọn ở lại. Hỗ trợ kích hoạt Gold qua Zalo. API `locket-original-demo` chỉ tạo tham chiếu thử và không được dùng để kích hoạt.
