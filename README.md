# huuanh.shop

Mã nguồn cửa hàng tại [www.huuanh.shop](https://www.huuanh.shop/). Vercel phục vụ giao diện tĩnh và API tra cứu. Supabase quản lý đăng nhập, đơn hàng, ví và xác nhận thanh toán qua payOS.

## Cấu trúc và đặt tên

| Đường dẫn | Chức năng |
| --- | --- |
| `index.html` | Trang chủ, bảng giá, tra cứu tài khoản và xác nhận giá Gold |
| `tai-khoan/index.html` | Ha Account · Đăng nhập, hồ sơ, ví và đơn hàng tại www.huuanh.shop/tai-khoan/ |
| `gioi-thieu/`, `install-guide/`, `tuy-chinh/` | Giới thiệu, hướng dẫn cài DNS và thư viện khung |
| `payment.html`, `gold-payment.html` | Thanh toán Mod và Gold |
| `assets/css/`, `assets/js/` | Kiểu hiển thị và mã trình duyệt dùng chung |
| `assets/js/account/`, `assets/js/payment/` | Mô-đun tài khoản và thanh toán |
| `api/locket-profile.js` | Tra cứu dự phòng từ trang mời công khai khi API CTV không phản hồi |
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
node --test tests/*.test.mjs
deno check --no-lock supabase/functions/*/index.ts
python3 -m pip install playwright
python3 -m playwright install chromium
python3 tests/test_storefront.py
python3 tests/test_home.py
python3 tests/test_admin.py
python3 tests/test_referrals.py
```

Kiểm thử trình duyệt dùng bản SDK cục bộ và mô phỏng toàn bộ phản hồi mạng. Để kiểm tra SQL, dùng một dự án Supabase cục bộ trống, chạy các migration theo thứ tự, rồi chạy `psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/checkout.sql -f tests/mod-checkout.sql -f tests/full-discount.sql -f tests/referrals.sql`. Kịch bản tự hoàn tác các thay đổi. Migration lập lịch cần pg_cron, pg_net, pgcrypto và Vault của Supabase.

## Vận hành

1. Kiểm tra dự án đã liên kết bằng `supabase migration list`. Đối chiếu lịch sử trước khi chạy `supabase db push`. Với cơ sở dữ liệu mới, kiểm tra các cờ `enabled`, `wallet_enabled` và `discounts_enabled` trong `gold_qr_checkout_control` trước khi nhận đơn.
2. Cấu hình các bí mật `PAYOS_CLIENT_ID`, `PAYOS_API_KEY` và `PAYOS_CHECKSUM_KEY` trong Supabase. Triển khai các hàm bằng `supabase functions deploy`. Các hàm có `verify_jwt = false` trong `supabase/config.toml` tự xác thực theo chức năng bằng phiên người dùng, chữ ký payOS hoặc khóa lịch chạy.
3. Đặt webhook payOS về `/functions/v1/payos-webhook` của dự án. Hàm cũ `register-payos-webhook` đã ngừng hoạt động và trả HTTP 410. Kiểm tra URL trong `supabase/admin/schedule-reconciliation.sql` và chạy tệp này một lần bằng quyền quản trị sau khi triển khai `reconcile-payments`. Lịch kiểm tra mỗi 5 phút và dùng khóa trong Vault.
4. Cho phép Auth trả về `https://www.huuanh.shop/tai-khoan/`. Trong workflow `customer-email.yml`, chọn `callback_only` để chuyển đường dẫn đăng nhập mà vẫn giữ mẫu email OTP, SMTP và các miền khác. Workflow dùng bí mật GitHub Actions `SUPABASE_ACCESS_TOKEN`. Đăng nhập Google cần OAuth Client ID, Client Secret và URL callback `https://kvhqzctzfaukormgtbov.supabase.co/auth/v1/callback` trên Google Cloud. Nút đăng nhập chỉ hiện khi Supabase báo Google đang bật.
5. Vercel dùng cùng dự án cho tên miền chính và `payment.huuanh.shop`. Đối chiếu địa chỉ dịch vụ trong mã trình duyệt, danh sách miền được phép trong Edge Functions và các URL trả về nếu chuyển dự án. Giữ khóa quản trị và khóa payOS ở máy chủ.

## Phiên Ha Account

- Tài khoản, đăng nhập Google, ví và lịch sử đơn dùng chung `https://www.huuanh.shop/tai-khoan/`. Địa chỉ cũ chuyển về trang chính. Liên kết cũ đến trang tài khoản chỉ giữ lựa chọn đăng ký, gói mua, ví, đơn hàng và tham chiếu thanh toán hợp lệ.
- Trang bán hàng và tài khoản dùng chung phiên Supabase trên miền đang phục vụ cửa hàng. Địa chỉ www được Supabase cho phép và chuyển hướng sang huuanh.shop kèm mã PKCE. Trình duyệt lưu phiên khách vào `huuanh-shop-session` để tránh khôi phục nhầm tài khoản từ trước khi tách miền. Khách cần đăng nhập lại một lần sau khi chuyển. Quản trị viên vẫn đăng nhập riêng tại `adminhuuanh.huuanh.shop`.
- Hàm `customer-wallet` chỉ chấp nhận yêu cầu từ huuanh.shop và www.huuanh.shop, đưa khách về trang ví sau khi nạp tiền hoặc hủy thanh toán.

## Giới thiệu nhận 1 tháng Locket Gold Mod

1. Khách mở [Mời bạn bè](https://huuanh.shop/tai-khoan/?view=invite) để lấy mã 10 ký tự hoặc link ngắn `https://huuanh.shop/ref/<mã>` (tự chuyển hướng sang `/tai-khoan/?mode=signup&ref=<mã>`; link cũ vẫn dùng được). Khi mở link, hệ thống tự ghi nhận và ẩn ô nhập mã ở bước hoàn tất hồ sơ. Nếu chưa có vé mời (hoặc mất phiên do mở từ Zalo/Messenger), bạn mới có thể tự nhập mã 10 ký tự ngay ở bước **Hoàn tất hồ sơ** (trong vòng 24 giờ từ lúc tạo tài khoản và trước khi có lượt kích hoạt nào).
2. Tiến độ chỉ tính lần kích hoạt Gold thành công đầu tiên của mỗi tài khoản mới. Gói Mod cần có link DNS, bao gồm cả gói dùng thử 3 ngày. Gold gốc cần thông tin kết nối đã xác thực và trạng thái giao thành công. Đăng ký, tạo đơn, chờ xử lý hoặc mua lại sau dùng thử đều không tăng thêm lượt.
3. Cứ 3 bạn mới hợp lệ, khách gửi một yêu cầu nhận 1 tháng Locket Gold Mod. Khách được dùng cùng tên Locket cho các đợt tiếp theo. Mỗi lượt chỉ được dùng trong một yêu cầu, kể cả khi yêu cầu bị từ chối. Vào [Ưu đãi → Giới thiệu](https://adminhuuanh.huuanh.shop/quan-tri/?view=referrals), kiểm tra số đợt, tên người nhận, thời gian và 3 lượt kích hoạt tương ứng. Duyệt hoặc từ chối kèm lý do. **Duyệt chỉ cập nhật trạng thái.** Chủ shop cấp đủ một tháng Gold Mod thủ công rồi chọn **Đánh dấu đã cấp**. Khách xem được ghi chú, tránh đưa thông tin riêng tư vào đây.
4. Các bảng trong `ha_invites` lưu mã HMAC của IP từ phiên Supabase Auth, mã trình duyệt và email đã chuẩn hóa. Giữ schema này ngoài danh sách schema công khai của Data API và giữ nguyên khóa trong `ha_invites.secrets`. Mỗi IP IPv4 hoặc dải IPv6 /64, trình duyệt và email được tính tối đa một lần. Có thể loại nhầm người dùng chung mạng. Đổi cả thiết bị, mạng và danh tính vẫn có thể qua bộ lọc, vì vậy cần duyệt thủ công.
5. Migration cần `pgcrypto` trong schema `extensions` và phiên Supabase có `auth.sessions.ip`. Các hàm giới thiệu chỉ đọc dữ liệu đơn hàng và kích hoạt. Chạy `tests/referrals.sql` trên cơ sở dữ liệu thử nghiệm cục bộ trống sau khi áp dụng migration.

## Đơn hàng và ví

- Khách chọn gói tại cửa hàng. Sau khi xác nhận, trang thanh toán mở bằng đường dẫn riêng `/o/<token>` cho Mod hoặc `/gold-payment.html#<token>` cho Gold. Bảo mật các liên kết này như biên nhận cá nhân.
- Khách có thể xem bảng giá trước khi đăng nhập. Cần đăng nhập Ha Account để dùng thử Mod 3 ngày hoặc tạo đơn Gold gốc và Mod trả phí, kể cả khi giảm 100%. Máy chủ xác minh tài khoản trước khi tạo đơn. Đơn thanh toán bằng ví có bút toán liên kết. Không tự gán các đơn khách vãng lai cho tài khoản dựa trên tên Locket.
- Máy chủ chốt giá và mã giảm giá khi đặt đơn. Ví chỉ bị trừ sau khi khách xác nhận. Trạng thái thanh toán dựa trên chữ ký webhook hoặc đối soát với payOS. Kiểm tra thủ công khi số tiền chưa khớp. Không chuyển thêm tiền khi đơn đang được đối soát.
- Khi đã thanh toán, khách có 10 giây trước khi trở về trang chủ và có thể chọn ở lại. Hỗ trợ kích hoạt Gold qua Zalo.

## ManhLocket CTV v1

Web dùng `mod-ctv` để tra cứu tên hoặc liên kết mời. Khách không nhận được DNS riêng qua tra cứu.
Trong **Quản trị → Bảo mật**, chủ cửa hàng có quyền cập nhật có thể kiểm tra số dư và lịch sử CTV.
Khóa chỉ nằm trong Supabase Edge Function Secrets với tên `LOCKET_MOD_PROVIDER_API_KEY`.
Đặt `LOCKET_MOD_AUTO_ACTIVATE=false` để tạm dừng đơn trả phí. Khi đã có khóa, mặc định tự động bật.
Trong **Quản trị → Mã ưu đãi**, chọn **Tất cả gói Mod trả phí** hoặc riêng từng thời hạn. Mã Gold cũ giữ nguyên phạm vi. Mã Mod áp dụng cho cả VietQR và ví Ha Account. Với Gold và Mod, giảm 100% tạo đơn 0 ₫ khi khách xác nhận, không tạo QR và không trừ ví. Giảm dưới 100% giữ mức thanh toán tối thiểu 2.000 ₫. Đơn Mod 0 ₫ vẫn dùng số dư CTV như đơn trả phí. Giá sau giảm có thể thấp hơn chi phí kích hoạt.
Khách đăng nhập có thể thanh toán bằng số dư ở bước xác nhận. Ví và đơn hàng được cập nhật trong cùng giao dịch. Bấm lại với cùng mã yêu cầu sẽ trả về đơn cũ. Đơn đã tạo QR giữ nguyên giá và phương thức thanh toán.

| Gói Mod | Giá bán | Chi phí dự kiến |
| --- | ---: | ---: |
| Dùng thử 3 ngày | 0 ₫ | 0 ₫ |
| 1 tháng | 10.000 ₫ | 5.000 ₫ |
| 3 tháng | 25.000 ₫ | 15.000 ₫ |
| 6 tháng | 45.000 ₫ | 30.000 ₫ |
| 1 năm | 65.000 ₫ | 45.000 ₫ |
| Trọn đời | 99.000 ₫ | 55.000 ₫ |

- Tra cứu tài khoản, mở Locket Mod và chọn dùng thử. Gói dùng thử 0đ yêu cầu đăng nhập Ha Account khi kích hoạt và khi mở lại biên nhận. Khi khách xác nhận, máy chủ kiểm tra điều kiện và gọi `/trial` một lần theo UID. Không tạo QR. Sau khi cấp gói hoặc mở liên kết riêng, trình duyệt ghi nhớ mã biên nhận tối đa 3 ngày. Khi khách mở lại gói ở thẻ khác, máy chủ xác minh mã và UID trước khi hiện DNS. Dùng nút **Sao chép biên nhận riêng** để mở trên thiết bị khác. Ha Account đã được máy chủ xác thực khi kích hoạt hoặc khi mở đúng biên nhận có thể xem lại DNS trong thời hạn của gói. Không thay tài khoản đã gắn. Nếu nhận phản hồi không rõ kết quả, kiểm tra lịch sử CTV trước khi xử lý.
- Với gói dùng thử còn hạn, khách đăng nhập và mở biên nhận riêng hoặc dùng Ha Account đã liên kết để xem lại DNS. Máy chủ không cấp mã biên nhận mới khi khôi phục qua Ha Account. Nếu đơn đã cấp nhưng thiếu link do mất phản hồi, máy chủ đối chiếu UID và hạn dùng rồi lấy lại DNS qua tra cứu. Khi hỗ trợ đã xác minh chủ tài khoản, có thể cấp biên nhận riêng trong `mod_trials` cho UID chưa có đơn nội bộ, dùng UUID ngẫu nhiên, thời hạn thực tế và `recovery_pending`. Lần xác nhận với đúng mã sẽ tiêu thụ quyền khôi phục một lần. Nếu nhà cung cấp từ chối cấp thử, hệ thống chỉ nhận lại liên kết từ tra cứu khi đúng UID và còn hạn. Không tự gia hạn. Đường dẫn biên nhận dùng `/payment.html?plan=trial#handle=<username>&receipt=<mã riêng>`. Mở đường dẫn không gọi kích hoạt hay gia hạn.
- Cả 5 gói Mod trả phí nhận thanh toán bằng ví Ha Account hoặc VietQR. Máy chủ kiểm tra lại UID trước khi tạo QR. Sau khi ví đã ghi nợ hoặc payOS xác nhận đủ tiền, máy chủ kiểm tra số dư CTV rồi mới gọi `/activate`.
- Nếu số dư CTV không đủ, hoặc `/activate` từ chối rõ ràng vì thiếu số dư, hệ thống hoàn đúng số tiền đã thanh toán sau giảm giá vào ví Ha Account của người mua. Đơn QR cũng hoàn vào ví. Biên nhận, lịch sử đơn và lịch sử ví hiển thị “Lý do hoàn tiền: Kích hoạt thất bại”. Đơn 0 ₫ không phát sinh tiền hoàn.
- Mỗi đơn chỉ có một dòng trong `mod_wallet_refunds`. Giao dịch ghi có đồng thời chuyển đơn sang `refunded`, giữ dữ liệu thanh toán gốc và trả lại lượt dùng mã ưu đãi. Không gửi lại lệnh kích hoạt cho đơn đã hoàn và không cộng tiền thủ công cho đơn này.
- Khi chưa đọc được số dư, thiếu bằng chứng thanh toán hoặc chưa xác định được kết quả kích hoạt, kiểm tra đơn `review` và đối chiếu lịch sử CTV trước khi xử lý. Không tự hoàn các đơn cũ đang chờ đối soát.
- Chỉ một tiến trình chuyển được đơn từ `queued` sang `sending`. Sau khi kiểm tra lại UID, máy chủ gửi 1, 3, 6 hoặc 12 tháng, hoặc `package: lifetime`. Đơn thành công hiển thị liên kết DNS trên biên nhận riêng `/o/<token>`. Giữ kín đường dẫn này.
- Áp dụng migration `20261214164442_mod_activation.sql`, `20261214164453_mod_prices_and_trials.sql`, `20261214165334_guest_mod_trials.sql`, `20261214165608_mod_trial_recovery.sql`, `20261215010412_mod_trial_receipt_account.sql`, `20261215114736_mod_coupon_wallet.sql`, `20261215114834_mod_coupon_scope.sql` và `20261215134153_full_discount_checkout.sql`. Triển khai `mod-ctv`, `create-locket-order`, `payos-webhook`, `reconcile-payments` rồi chạy `supabase/admin/schedule-reconciliation.sql` sau khi kiểm tra URL dự án. Lịch chạy mỗi 5 phút.
- Áp dụng migration `*_mod_wallet_refunds.sql` sau các migration trước đó rồi cập nhật giao diện và các hàm `payos-webhook`, `reconcile-payments`, `create-locket-order`. Trạng thái `availability` trong `mod-ctv` chỉ để tra cứu. Giá bán và phí CTV tách riêng. Hệ thống vẫn nhận diện các mức phí cũ trên biên nhận khi đối chiếu.
- Nếu thiếu phản hồi kích hoạt, máy chủ đối chiếu 50 giao dịch CTV gần nhất theo mã đơn, UID, tên, kỳ hạn, phí và thời điểm. Chỉ khôi phục DNS nếu có một giao dịch khớp, tài khoản đang có Gold và hạn dùng khớp. Với gói trọn đời, giao dịch phải xác nhận trọn đời, không có giao dịch mới hơn hoặc không xác định được thời gian cho cùng UID. Khi mở lại đơn đã cấp, tài khoản Gold không có ngày hết hạn chỉ được lấy DNS đã lưu từ đơn trọn đời đúng chủ. Không tự gửi lại lệnh kích hoạt.
- Khi mất phản hồi, nhà cung cấp có thể đã trừ tiền. Đối chiếu lịch sử CTV trước khi xử lý đơn sau đây, tránh gửi lệnh trùng.

```sql
select order_code, locket_handle, plan, mod_state, mod_started_at
from public.locket_orders
where mod_state = 'review'
   or (mod_state = 'sending' and mod_started_at < now() - interval '1 minute');
```

## ZiokatzHub

- Lưu hai secret trong Supabase. `ZIOKATZ_RETAIL_API_KEY` thuộc tài khoản member dùng để đọc giá gốc. `ZIOKATZ_API_KEY` thuộc tài khoản thực hiện mua hàng. Không đưa khóa vào Vercel frontend, URL hay log.
- Triển khai cả `ziokatz` và `create-locket-gold-order` khi thay đổi `ziokatz/provider.mjs`. Giá DNS được tải lại khi tạo đơn. Nếu giá Gold thay đổi, cập nhật đồng thời giá trong hàm SQL, ràng buộc giá, checkout-core và giao diện, giữ khả năng đọc biên nhận cũ. Đơn mới sẽ bị chặn nếu báo giá Gold lệch giá member. Số dư CTV chỉ được kiểm tra sau khi khách đã trả tiền.
- Tại `/#gold-connect`, khách đăng nhập tài khoản shop để kiểm tra tài khoản Locket đã liên kết. Chỉ trả về tên hiển thị và UUID nội bộ. `gold_account_status` yêu cầu mã Zio trong Supabase Vault và quyền còn hạn, chưa bị thu hồi. Mỗi lần cấp quyền dùng một UUID mới.
- Tại `/#gold-connect`, khách đăng nhập tài khoản shop rồi thực hiện 3 bước kết nối Locket (`gold_login` → `gold_send_otp` → `gold_verify_otp` gọi `/gold/login` và `/gold/verify-phone` của Zio qua Edge Function `ziokatz`). Mật khẩu, OTP và số điện thoại gốc không được lưu ở trình duyệt hay bảng cơ sở dữ liệu. `sessionToken` (`lkt_...`) chỉ tạm giữ trong Supabase Vault tối đa 10 phút và bị xóa ngay khi hoàn tất, hủy hoặc sai OTP quá 5 lần. Chỉ `accountToken` (`acc_...`) được lưu trong Vault dưới tên `gold_account_<connectionId>`. Khách có thể đổi/ngắt kết nối qua `gold_disconnect`.
- Gold gốc, thẻ kết nối `#gold-connect`, VIP, Gian hàng số và mục Mời bạn bè đã được mở lại trên giao diện chính (`index.html` và `tai-khoan/index.html`). Để tạm đóng lại sản phẩm ngoài Mod, thêm `data-mod-only` vào `<main>` trong `index.html`.
- Đơn mới phải khớp tài khoản shop và mã kết nối khi đặt, khi xác nhận và khi xử lý. Chỉ tác vụ đã nhận xử lý một đơn trả tiền mới lấy được `accountToken` qua `gold_fulfillment_token`. Sau khi ghi nhận thanh toán, trigger tự đưa đơn đủ điều kiện vào hàng chờ. Mỗi đơn Gold có duy nhất một bản ghi Zio và chỉ một tác vụ được chuyển từ `queued` sang `sending`.
- Với Gold gốc, khi xác nhận thiếu số dư CTV, đơn chuyển sang `waiting` và mất quyền gửi mua ngay. Dù nạp thêm tiền, đơn này vẫn chỉ chờ hoàn ví khi đủ 120 giây kể từ lúc ghi nhận thanh toán. Nếu kết nối không sử dụng được trước khi gửi hoặc Zio báo đơn thất bại thì dừng đơn. Đơn chưa gửi quá 120 giây tính từ khi ghi nhận thanh toán cũng phải dừng. Lịch `zio-gold-expire` quét mỗi giây, kể cả khi khách đã đóng trang. Không xóa bản ghi cũ. Đơn `refunded` hoặc `closed` không được đưa lại vào hàng chờ.
- Hoàn số tiền thực trả bằng ví hoặc QR vào ví Ha Account. Ghi một giao dịch trong `gold_wallet_refunds` kèm lý do “Kích hoạt thất bại”. Đơn 0đ chỉ đóng. Bản ghi thanh toán và lịch sử trừ ví được giữ để đối soát.
- Lịch `zio-gold-check` kiểm tra đơn Gold trong 2 phút đầu. Lịch `zio-check` tiếp tục đọc kết quả của mã tác vụ đang xử lý. Một yêu cầu mua đã gửi nhưng mất phản hồi có thể đã trừ tiền nhà cung cấp. Không gửi lại. Nếu Zio chưa xác nhận kết quả, kiểm tra mã đơn và lịch sử nhà cung cấp trước khi xử lý thủ công.
- Áp dụng migration `*_gold_zio_refunds.sql` trước khi cập nhật các hàm `ziokatz`, `customer-wallet`, `payos-webhook` và `create-locket-gold-order`. Bốn hàm dùng chung mô-đun xử lý đơn Zio. Luồng mua DNS, ứng dụng và Locket Mod giữ nguyên.
