# Thêm một store Shopify vào app Customize

**Dùng cho `tool_sync_customize` bản `storefront-runtime` · Cập nhật 31/12/2026**

Mục tiêu là khách mở một sản phẩm trên store mới, bấm **Customize**, chọn ảnh, nhập tên, thấy ảnh ghép và bấm **Add to cart**. Chủ shop tìm được ảnh gốc trong **Content → Files** của đúng store. Bạn có thể nghiệm thu toàn bộ phần này mà không tạo đơn.

> **Hai điều cần biết trước khi bắt đầu**
>
> - Quy trình dưới đây dùng app nội bộ do **cùng tổ chức Shopify sở hữu store mới** tạo. Nếu store thuộc tổ chức khác, xem mục 1 trước khi dựng server.
> - [Shopify Files dùng cho tệp công khai](https://help.shopify.com/en/manual/shopify-admin/productivity-tools/file-uploads). Ai có URL có thể xem ảnh. App bắt đầu tải lên ngay khi khách chọn tệp, kể cả khi khách bỏ giỏ. Chỉ dùng luồng này cho nội dung phù hợp để công khai. Hãy thông báo trước nút tải ảnh. Nếu nhận ảnh cá nhân, ảnh riêng tư hoặc tài liệu nhạy cảm, cần chuyển phần lưu trữ và phát ảnh sang kho riêng có kiểm soát truy cập trước khi mở bán. Xóa khỏi giỏ không xóa ảnh trong Files.

## Lộ trình

| Việc | Thực hiện ở đâu | Dấu hiệu hoàn tất |
|---|---|---|
| [1. Tạo app](#1-chọn-đúng-cửa-hàng-app-và-tên-miền) · [2. Đóng gói code](#2-đóng-gói-đúng-phiên-bản-trên-windows) | Dev Dashboard, Windows | Có Client ID mới và gói runtime không chứa bí mật |
| [3. Chạy backend](#3-tạo-runtime-riêng-trên-vps) · [4. Cấp HTTPS](#4-cấu-hình-nginx-và-https-trên-vps) | VPS | Domain mới trả `200` và `storefront-runtime` |
| [5. Cài app và extension](#5-phát-hành-app-và-extension-từ-windows) · [6. Lấy và gia hạn token](#6-kết-nối-shopify-files-và-tự-gia-hạn-token) | Windows, Shopify, VPS | Đúng shop, đúng quyền, có lịch gia hạn |
| [7. Tạo sản phẩm mẫu](#7-chuẩn-bị-một-sản-phẩm-có-thể-tùy-chỉnh) · [8. Bật theme](#8-bật-customize-và-preview-giỏ-hàng-trên-theme) | Shopify Admin | Hiện form gồm một ảnh và một tên |
| [9. Thử bằng phiên khách](#9-nghiệm-thu-từ-đầu-đến-cuối-không-cần-đặt-đơn) | Storefront | Files có ảnh, giỏ giữ đúng biến thể, tên và ảnh |
| [10. Mở bán và bảo trì](#10-mở-bán-theo-dõi-và-quay-lại-nếu-có-lỗi) · [11. Tra lỗi](#11-tìm-lỗi-theo-triệu-chứng) | Shopify Admin, VPS | Có cách kiểm tra sau gia hạn và quay lại bản trước |

Trong VS Code, mở bản xem trước bằng **Ctrl+Shift+V** để dùng các liên kết trên. Mỗi khối lệnh ghi rõ môi trường chạy. Các ví dụ dùng tên giả. Hãy thay các giá trị của store mới trước khi chạy, kiểm tra kết quả từng khối và dừng khi có lỗi.

## 1. Chọn đúng cửa hàng, app và tên miền

### Kiến trúc đang dùng

Mỗi store dùng **một Shopify app riêng, một domain backend, một thư mục, một file `.env.shopify`, một port và một tiến trình PM2**. Nhiều store có thể dùng cùng VPS và cùng mã nguồn. Runtime chỉ biết một shop. Nếu cài app cũ vào shop mới và giữ nguyên URL proxy, ảnh có thể bị lưu nhầm shop.

```text
Trang sản phẩm → Product personalizer đọc metafield của sản phẩm
Khách chọn ảnh → /apps/amazon-customizer/upload trên tên miền bán hàng
               → Shopify ký yêu cầu → Nginx HTTPS của store mới
               → /api/shopify/proxy/upload → Node.js của store mới
               → lấy đích tải tạm → trình duyệt gửi ảnh trực tiếp tới Shopify
               → Node.js xác nhận tệp trong Shopify Files
Khách thêm giỏ → /cart/add.js của store → dòng sản phẩm lưu tên, ảnh và dữ liệu preview
```

Tool đồng bộ chạy ở server khác, phụ trách cấu hình sản phẩm, biến thể và phụ phí. Không cần cài lại tool đó lên VPS chạy Customize. Có thể thử độc lập bằng JSON tại mục 7.

| Store | Thư mục trên VPS | Port |
|---|---|---:|
| PreAureum / Leather-bag | `/var/www/leather-bag/tool_sync_customize` | 3000 |
| ChillGen | `/var/www/chillgen/tool_sync_customize` | 3001 |
| Jeminise | `/var/www/jeminise/tool_sync_customize` | 3002 |
| **Ví dụ store mới** | `/var/www/store04/tool_sync_customize` | **3003 nếu còn trống** |

### Điền các giá trị của store mới

| Giá trị ví dụ | Lấy ở đâu hoặc thay bằng gì |
|---|---|
| `store04` | Tên ngắn chưa dùng, chỉ chữ thường, số và dấu gạch ngang. Nếu đổi, thay đồng nhất trong cả tài liệu. |
| `store04.myshopify.com` | **Settings → Domains** của shop mới. Dùng đúng địa chỉ `.myshopify.com`, không có `https://` hay dấu `/` cuối. |
| `www.store04.example` | Domain khách truy cập để mua hàng. Chỉ dùng để thử storefront. |
| `customize.example.com` | Subdomain bạn quản lý, dành riêng cho backend. Tạo bản ghi DNS **A** trỏ về IP VPS. Nếu có AAAA, IPv6 cũng phải tới đúng VPS. Không đổi DNS của website bán hàng. |
| `customizer-store04` | Tên PM2 và file cấu hình Nginx mới. |
| `3003` | Port nội bộ mới. Nếu đã dùng, đổi cả biến trên VPS, file env và các lệnh kiểm tra tương ứng. |

### Tạo app nội bộ

1. Đăng nhập [Shopify Dev Dashboard](https://dev.shopify.com/). Chọn **đúng tổ chức sở hữu store mới**. Tài khoản cần quyền tạo app, cài app, sửa theme, sản phẩm và xem Files.
2. Vào **Apps → Create app → Start from Dev Dashboard**. Đặt tên `Customize Store04`, chọn **Create**. Vào **Settings** của app để lấy **Client ID** và **Client secret**. Cất secret trong trình quản lý mật khẩu. Chỉ Client ID được đặt trong TOML.
3. Dùng CLI ở mục 5 để phát hành phiên bản chứa extension và App Proxy trước khi cài. Nếu Dashboard yêu cầu tạo phiên bản ban đầu, dùng URL và quyền ở mục 5, vẫn triển khai extension bằng CLI.
4. Nếu chỉ thấy **Distribution**, hoặc không thấy store trong danh sách cài đặt, kiểm tra lại tổ chức và quyền. Với store của merchant khác, quyền cộng tác viên chưa đủ để dùng `client_credentials`. Cách sát với code này nhất là để chủ shop tạo app nội bộ trong tổ chức của họ và cấp quyền triển khai. Nếu cần phân phối ngoài tổ chức, phải thiết kế luồng xác thực tương ứng. Backend hiện tại chưa có callback OAuth đa shop.

Tham khảo [tạo và cài app trong Dev Dashboard](https://shopify.dev/docs/apps/build/dev-dashboard/create-apps-using-dev-dashboard), [phạm vi sử dụng client credentials](https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/client-credentials-grant) và [cách Shopify phân biệt tổ chức sở hữu store với Partner](https://shopify.dev/docs/apps/launch/distribution/select-distribution-method).

## 2. Đóng gói đúng phiên bản trên Windows

Mở **PowerShell**. Dùng bản source runtime đang chạy tốt. Khi còn thay đổi chưa commit, clone lại nhánh Git có thể lấy nhầm bản cũ. Thư mục làm việc sau đây tách biệt với các store trước.

Dùng Node.js **22.19.0 trở lên** theo `undici` trong lockfile, npm, Git, Python 3 và [Shopify CLI](https://shopify.dev/docs/api/shopify-cli). Có thể dùng Node 24 LTS cho môi trường mới. Tránh đổi Node toàn máy trên VPS đang phục vụ các shop khác.

```powershell
node --version
npm --version
git --version
shopify version
```

Nếu chưa có CLI, chạy `npm install -g @shopify/cli@latest` trên Windows. Sau đó thực hiện trong cùng cửa sổ PowerShell.

```powershell
$ErrorActionPreference = 'Stop'
$Src = 'D:\all_about_shopify\tools\tool_sync_customize'
$Key = 'store04'
$Work = Join-Path $HOME "customizer-deploy\$Key"
if (Test-Path -LiteralPath $Work) { throw "Thu muc da ton tai. Kiem tra dung shop." }
New-Item -ItemType Directory -Path "$Work\extensions" | Out-Null
Set-Location -LiteralPath $Src
Copy-Item -LiteralPath 'extensions\amazon-customizer' -Destination "$Work\extensions" -Recurse
Copy-Item -LiteralPath 'package.json','package-lock.json' -Destination $Work
$Bundle = Join-Path $Work "$Key-runtime.tar.gz"
tar -czf $Bundle server.js package.json package-lock.json lib/env.js lib/proxy.js lib/shopify-admin.js shopify_codex_tool.py scripts/refresh-shopify-token.sh scripts/cleanup-shopify-files.js
if ($LASTEXITCODE -ne 0) { throw "Dong goi that bai" }
tar -tzf $Bundle
Get-FileHash -Algorithm SHA256 -LiteralPath $Bundle | Format-List
Set-Location -LiteralPath $Work
```

Gói VPS có **9 file**. Kiểm tra danh sách trước khi gửi. Không đóng gói `.env.shopify`, `.shopify`, `shopify.app.toml` cũ, `node_modules`, dữ liệu HAR hay cấu hình store khác. Extension được giữ trong `$Work\extensions` để Shopify CLI triển khai riêng. Nếu thư mục đã có từ lần thử trước, mở lại đúng thư mục đó và kiểm tra Client ID trước khi tiếp tục.

```powershell
$Vps = Read-Host 'Nhap user@IP cua VPS'
ssh $Vps
```

## 3. Tạo runtime riêng trên VPS

Ví dụ dùng Ubuntu/Debian, **Bash**, cùng tài khoản quản lý PM2 hiện tại và có quyền quản trị Nginx. Các lệnh quản trị dưới đây giả định tài khoản `root` đang quản lý PM2 trên VPS. Nếu PM2 chạy dưới user khác, dùng user đó cho app và lịch gia hạn, chỉ dùng quyền quản trị cho phần hệ thống.

### 3.1 Kiểm tra trước khi tạo

Giữ phiên SSH mở. Khi đăng nhập lại, khai báo lại nhóm biến này với các giá trị đã chọn.

```bash
KEY=store04
APP_HOST=customize.example.com
APP_PORT=3003
APP_DIR="/var/www/$KEY/tool_sync_customize"
PM2_NAME="customizer-$KEY"
SITE="/etc/nginx/sites-available/$PM2_NAME"
ARCHIVE="/var/www/$KEY/$KEY-runtime.tar.gz"
```

```bash
node --version
python3 --version
command -v node npm python3 pm2 nginx certbot curl openssl flock
pm2 status
ss -lntp "sport = :$APP_PORT"
getent ahostsv4 "$APP_HOST"
nginx -T 2>/dev/null | grep -F "$APP_HOST"
ls -ld "/var/www/$KEY" "$SITE" "/etc/nginx/sites-enabled/$PM2_NAME" "/etc/cron.d/$PM2_NAME"
env | cut -d= -f1 | grep -E '^(SHOPIFY_|CUSTOMIZER_|PORT$)'
```

**Dừng nếu có trùng.** Domain phải về đúng VPS, không có tiến trình nghe port, PM2 chưa có tên mới, Nginx chưa có host mới. Ở riêng bước này, `ls` báo đường dẫn chưa tồn tại và `grep` không tìm thấy kết quả là đúng dự kiến. Lệnh cuối chỉ liệt kê tên biến. Nếu thấy biến của store khác, dùng phiên shell sạch vì biến hệ thống có thể ghi đè file env.

Trên VPS đã chạy ba store thường đã có đủ công cụ. Nếu thiếu, bổ sung đúng gói còn thiếu, ví dụ `python3-certbot-nginx` cho Certbot cài bằng APT. Kiểm tra `certbot plugins` có `nginx`. Firewall chỉ cần cho khách tới 80/443, giữ nguyên quyền SSH quản trị. **Chặn truy cập Internet trực tiếp tới port Node** tại firewall máy chủ hoặc nhà cung cấp. `server.js` gọi `listen(PORT)` nên port có thể lắng nghe trên mọi giao diện.

```bash
umask 077
mkdir "/var/www/$KEY" && mkdir "$APP_DIR"
```

Từ **PowerShell thứ hai** trên Windows, gửi gói đến đúng thư mục vừa tạo.

```powershell
$Key = 'store04'
$Work = Join-Path $HOME "customizer-deploy\$Key"
$Vps = Read-Host 'Nhap cung user@IP cua VPS'
scp "$Work\$Key-runtime.tar.gz" ("{0}:/var/www/{1}/" -f $Vps,$Key)
```

Quay lại **VPS**. So SHA-256 với `Get-FileHash` ở mục 2, bỏ qua khác biệt chữ hoa và chữ thường. Chỉ giải nén khi hai giá trị giống nhau.

```bash
sha256sum "$ARCHIVE"
tar -tzf "$ARCHIVE"
```

```bash
cd "$APP_DIR" && tar -xzf "$ARCHIVE" && npm ci --omit=dev
node --check server.js
sed -i 's/\r$//' scripts/refresh-shopify-token.sh
```

Nếu `npm ci` lỗi tải gói, kiểm tra DNS và khả năng truy cập registry ghi trong `package-lock.json`. Sửa lỗi cài đặt trước khi chạy PM2.

### 3.2 Tạo env đúng một lần

Chạy trong thư mục mới. Lệnh tạo các khóa riêng ngay trên VPS. Phần `noclobber` ngăn ghi đè nội dung đã có.

```bash
cd "$APP_DIR" && (
  set -eC
  umask 077
  cat > .env.shopify <<EOF
SHOPIFY_SHOP="store04.myshopify.com"
SHOPIFY_CLIENT_ID="THAY_CLIENT_ID_CUA_APP_MOI"
SHOPIFY_CLIENT_SECRET="THAY_CLIENT_SECRET_CUA_APP_MOI"
SHOPIFY_ACCESS_TOKEN=""
SHOPIFY_API_VERSION="2026-04"
SHOPIFY_PROXY_ENABLED="0"
CUSTOMIZER_UPLOAD_SECRET="$(openssl rand -hex 32)"
CUSTOMIZER_PREVIEW_SECRET="$(openssl rand -hex 32)"
CUSTOMIZER_CRON_SECRET="$(openssl rand -hex 32)"
PORT="$APP_PORT"
EOF
)
nano "$APP_DIR/.env.shopify"
```

Sửa ba dòng đầu trong nano. Lưu bằng **Ctrl+O**, Enter, **Ctrl+X**. Để trống `SHOPIFY_ACCESS_TOKEN` đến khi cài xong app ở mục 6. Không dán dấu ngoặc nhọn, chú thích cuối dòng hay giá trị thử. Chỉ một dòng cho mỗi khóa. Giữ quyền file `600`.

- `SHOPIFY_CLIENT_SECRET` xác minh chữ ký yêu cầu từ Shopify. `CUSTOMIZER_UPLOAD_SECRET` dành cho lời gọi nội bộ. Không đưa bất kỳ secret nào vào theme, metafield, DevTools hay URL.
- `CUSTOMIZER_PREVIEW_SECRET` dùng cho preview theo đơn. `CUSTOMIZER_CRON_SECRET` bảo vệ endpoint dọn tệp, độc lập với tác vụ gia hạn token.
- `SHOPIFY_PROXY_ENABLED` điều khiển proxy **đầu ra từ VPS** khi gọi Shopify. Giá trị `0` dùng mạng trực tiếp. Nếu hạ tầng yêu cầu proxy riêng, cấu hình `SHOPIFY_PROXY_URL`, `SHOPIFY_PROXY_USERNAME` và `SHOPIFY_PROXY_PASSWORD` cho đúng store và xác nhận đường đi trước khi chạy. **App Proxy trên storefront vẫn phải cấu hình ở mục 5**.

### 3.3 Khởi động

```bash
cd "$APP_DIR" && chmod 600 .env.shopify
pm2 start "$APP_DIR/server.js" --name "$PM2_NAME" --cwd "$APP_DIR"
pm2 describe "$PM2_NAME"
curl -fsS "http://127.0.0.1:$APP_PORT/"
```

Kiểm tra `exec cwd` là thư mục mới và trạng thái `online`. Kết quả dự kiến có `"ok": true` và `"mode": "storefront-runtime"`. Trang gốc hoạt động ngay cả khi chưa có token. Bước này mới xác nhận Node chạy.

## 4. Cấu hình Nginx và HTTPS trên VPS

Dùng phiên Bash có các biến ở mục 3.1. Kiểm tra `echo "$APP_HOST $APP_PORT $SITE"` trước khi ghi. Dấu `\` trước biến của Nginx trong khối lệnh dưới đây là cần thiết khi dùng heredoc của Bash.

```bash
(
  set -eC
  cat > "$SITE" <<EOF
server {
    listen 80;
    server_name $APP_HOST;
    client_max_body_size 20m;

    location / {
        proxy_pass http://127.0.0.1:$APP_PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_read_timeout 90s;
    }
}
EOF
  ln -s "$SITE" "/etc/nginx/sites-enabled/$PM2_NAME"
  nginx -t
  systemctl reload nginx
)
curl -fsS "http://$APP_HOST/"
```

Khi HTTP đã về đúng runtime, xin chứng chỉ riêng cho host mới. Nếu `nginx -t` lỗi, sửa file mới và kiểm tra lại trước khi reload. Giữ nguyên các site cũ.

```bash
certbot --nginx -d "$APP_HOST" --redirect
nginx -t && systemctl reload nginx
curl -fsS "https://$APP_HOST/"
certbot certificates
```

Thử từ một mạng ngoài VPS bằng trình duyệt. `https://customize.example.com/` phải có HTTPS hợp lệ và trả đúng JSON. Kiểm tra cấu hình tự gia hạn TLS của Certbot. Không thêm `/upload` vào cuối `proxy_pass`. Shopify sẽ tự chuyển phần đường dẫn còn lại. Xem [Nginx proxy_pass](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_pass) và [hướng dẫn Certbot cho Nginx](https://certbot.eff.org/instructions?ws=nginx&os=ubuntufocal).

## 5. Phát hành app và extension từ Windows

### 5.1 Cấu hình app mới

Trong **PowerShell** đang có `$Work`, chạy các lệnh sau. Nếu mở cửa sổ mới, khai báo lại `$Work` như mục 2.

```powershell
Set-Location -LiteralPath $Work
Get-Location
Get-ChildItem -Name
Get-ChildItem Env:SHOPIFY_FLAG_* | Select-Object -ExpandProperty Name
npm ci
notepad.exe "$Work\shopify.app.toml"
```

Nếu có biến CLI trỏ sẵn tới app, thư mục hay cấu hình khác, chuyển sang terminal sạch. Tạo file `shopify.app.toml` trong **thư mục mới**. Kiểm tra phần mở rộng không thành `.toml.txt`. Thay Client ID và **cả hai** địa chỉ backend. Giữ nguyên UID trong `extensions/amazon-customizer/shopify.extension.toml` vì [Shopify quản lý UID theo từng app](https://shopify.dev/docs/apps/launch/deployment).

```toml
client_id = "THAY_CLIENT_ID_CUA_APP_MOI"
name = "Customize Store04"
application_url = "https://customize.example.com/"
embedded = false

[webhooks]
api_version = "2026-04"

[access_scopes]
scopes = "write_app_proxy,write_files,read_orders"
use_legacy_install_flow = false

[auth]
redirect_urls = []

[app_proxy]
url = "https://customize.example.com/api/shopify/proxy"
prefix = "apps"
subpath = "amazon-customizer"
```

- `write_app_proxy` cho phép khai báo [Shopify App Proxy](https://shopify.dev/docs/apps/build/online-store/app-proxies). `write_files` dùng cho [tạo file](https://shopify.dev/docs/api/admin-graphql/2026-04/mutations/fileCreate) và đã bao gồm quyền đọc tệp.
- `read_orders` dành cho trang xem lại thiết kế sau khi có đơn. Nếu chỉ cần tải ảnh và thêm giỏ, có thể bỏ quyền này. Khi cần đọc đơn, bổ sung lại, phát hành phiên bản mới, duyệt quyền và lấy token mới. Tuân thủ yêu cầu Shopify về dữ liệu khách hàng nếu áp dụng. Xem [quyền API](https://shopify.dev/docs/api/usage/access-scopes).
- Bản runtime không cần quyền ghi sản phẩm, theme hoặc đơn hàng. Không chép nguyên danh sách quyền từ TOML cũ. `embedded = false` phù hợp với app không có màn hình quản trị nhúng. Mốc `2026-04` khớp code hiện tại, cần [kiểm tra thời hạn hỗ trợ](https://shopify.dev/docs/api/usage/versioning) khi dùng tài liệu về sau.

### 5.2 Kiểm tra và deploy

```powershell
Set-Location -LiteralPath $Work
shopify app config validate
shopify app build
```

Đăng nhập theo hướng dẫn của CLI. Nếu CLI hỏi liên kết, chọn **app đã tạo ở mục 1**. Xác minh lại file TOML nếu CLI có tải cấu hình từ Dashboard. Chỉ tiếp tục khi hai lệnh đều thành công.

```powershell
shopify app deploy
```

**Đọc màn hình xác nhận**. Phải đúng tổ chức, đúng app mới, thấy extension `amazon-customizer`, cấu hình URL, App Proxy và quyền dự kiến. Hủy nếu thấy tên app cũ hoặc đề xuất xóa extension lạ. Sau khi xác nhận, vào **Dev Dashboard → Apps → Customize Store04 → Versions**, kiểm tra bản vừa phát hành đang **Active** và có theme extension.

[Shopify CLI deploy](https://shopify.dev/docs/api/shopify-cli/app/app-deploy) chỉ phát hành phần Shopify. Tiến trình Node trên VPS được quản lý riêng ở mục 3. Tránh tạo tiếp một version thủ công thiếu extension sau bước này.

### 5.3 Cài vào store mới và kiểm tra đường dẫn

1. Vào **Dev Dashboard → Apps → Customize Store04 → Home → Installs → Install app**. Chọn chính xác store mới, kiểm tra quyền và bấm **Install**.
2. Trong **Shopify Admin → Settings → Apps** của store mới, kiểm tra app đã cài. Nếu có yêu cầu cập nhật quyền, duyệt quyền trước khi lấy token. Mở app thấy JSON trạng thái là bình thường.
3. Trong chi tiết app, kiểm tra đường dẫn **App proxy** thực tế. Với cài đặt mới, dùng `/apps/amazon-customizer`. Nếu merchant đã đổi prefix hoặc subpath, đặt lại cho khớp hoặc cập nhật đường dẫn trên block ở mục 8. Việc deploy lại TOML không nhất thiết đổi đường dẫn đã lưu trên store.

| Vị trí | Giá trị nếu dùng cấu hình mặc định |
|---|---|
| Theme block, trình duyệt khách | `/apps/amazon-customizer/upload` |
| Đích App Proxy đã khai báo | `https://customize.example.com/api/shopify/proxy` |
| Route mà Node nhận khi tải ảnh | `POST /api/shopify/proxy/upload` |

## 6. Kết nối Shopify Files và tự gia hạn token

### 6.1 Lấy token trên VPS sau khi cài app

```bash
cd "$APP_DIR" || exit 1
python3 shopify_codex_tool.py --env-file .env.shopify token-client-credentials --save
```

Phải thấy `"saved": true` và `"tokenReceived": true` trong JSON. Lệnh chỉ thay dòng token của file trong thư mục này. Tránh dùng `--show-token`. Bước sau dùng công cụ có sẵn để đọc đúng domain và [các quyền đã cấp cho app](https://shopify.dev/docs/api/admin-graphql/2026-04/queries/currentAppInstallation), không in token.

```bash
python3 shopify_codex_tool.py --env-file .env.shopify graphql \
  --query 'query CheckStore { shop { myshopifyDomain } currentAppInstallation { accessScopes { handle } } }'
```

Đối chiếu với `.myshopify.com` đã ghi ở mục 1 và các scope ở mục 5. Nếu sai domain, **dừng trước khi tải ảnh**. Khi đúng, nạp token vào tiến trình.

```bash
pm2 restart "$PM2_NAME"
pm2 status
curl -fsS "https://$APP_HOST/"
```

### 6.2 Đặt lịch tự gia hạn trước khi mở bán

[Token client credentials có thời hạn khoảng 24 giờ](https://shopify.dev/docs/apps/build/dev-dashboard/create-apps-using-dev-dashboard). Nếu bỏ bước này, ngày đầu có thể tải được ảnh nhưng hôm sau upload báo lỗi mặc dù trang chủ vẫn trả `200`. Script có sẵn ghi token mới vào file env và restart PM2 để Node đọc lại. Mỗi lần restart có thể gián đoạn ngắn.

Ví dụ dành cho cron hệ thống trên Ubuntu, PM2 chạy bởi `root` với thư mục PM2 mặc định. Nếu dùng tài khoản khác, thay `root` trong dòng cron bằng tài khoản đó và đặt HOME, quyền ghi log, PATH đúng với user đang chạy app. Tên PM2 phải chỉ rõ vì mặc định của script là `amazon-customizer`.

```bash
cd "$APP_DIR" || exit 1
JOB_PATH="$(dirname "$(command -v node)"):$(dirname "$(command -v pm2)"):/usr/local/bin:/usr/bin:/bin"
PY="$(command -v python3)"
systemctl is-active cron
env -i HOME="$HOME" PATH="$JOB_PATH" PM2_APP_NAME="$PM2_NAME" PYTHON_BIN="$PY" \
  /bin/bash "$APP_DIR/scripts/refresh-shopify-token.sh"
```

Lần chạy thử này chủ động cấp lại token. Phải thấy **Token refreshed and PM2 app restarted successfully**. Nếu chỉ thấy đã cấp token mà không restart, sửa tên PM2, user, HOME hoặc PATH. Nếu cron chưa hoạt động, bật dịch vụ cron trước khi tạo lịch.

```bash
(
  set -eC
  umask 077
  cat > "/etc/cron.d/$PM2_NAME" <<EOF
SHELL=/bin/bash
HOME=$HOME
PATH=$JOB_PATH
17 2,14 * * * root cd $APP_DIR && PM2_APP_NAME=$PM2_NAME PYTHON_BIN=$PY /usr/bin/flock -n $APP_DIR/refresh.lock /bin/bash $APP_DIR/scripts/refresh-shopify-token.sh >> $APP_DIR/refresh.log 2>&1
EOF
  chmod 644 "/etc/cron.d/$PM2_NAME"
)
pm2 status
```

Lịch chạy lúc **02:17 và 14:17 theo giờ VPS**. Dùng `date` để xem múi giờ. Sau lần chạy đầu tiên, kiểm tra `tail -n 15 "$APP_DIR/refresh.log"` và `pm2 status`. Nếu có lỗi, xử lý trước khi token hiện tại hết hạn. Tránh tạo lịch lặp trong crontab khác.

Kiểm tra `systemctl is-enabled pm2-root` nếu đang dùng root. Nếu chưa có dịch vụ khởi động, chạy `pm2 startup` và làm theo lệnh PM2 in ra cho user tương ứng. Kiểm tra danh sách tiến trình đúng như mong muốn rồi chạy `pm2 save`. Lệnh này lưu **toàn bộ** danh sách của user PM2 để khôi phục khi reboot. Xem [PM2 startup](https://pm2.keymetrics.io/docs/usage/startup/).

## 7. Chuẩn bị một sản phẩm có thể tùy chỉnh

### Cách A — Dùng tool đồng bộ đang chạy ở server riêng

1. Trong tool quản lý sản phẩm, thêm kết nối đúng store mới với quyền riêng của tool đó. Đối chiếu domain trước khi ghi. Không dùng token runtime để đồng bộ danh mục.
2. Chọn một sản phẩm thử, cấu hình một trường ảnh, một trường tên, ảnh nền và vùng đặt từng trường. Đồng bộ riêng sản phẩm đó. Nếu có phụ phí, chuẩn bị biến thể và giá bán ở nguồn đồng bộ.
3. Mở đúng sản phẩm trong Shopify Admin, kiểm tra metafield sản phẩm `custom.amazon_customizer` kiểu `json`, các trường và vị trí như cách B. Kiểm tra URL ảnh nền tải được và variant đang bán. Không ghi đè JSON đã được đồng bộ bằng mẫu thử.

### Cách B — Tự tạo sản phẩm thử trên Shopify Admin

Cách này dùng để kiểm tra app trước khi cấu hình tool đồng bộ. Dùng một sản phẩm thử riêng, không sửa cấu hình sản phẩm đang có đơn.

1. **Products → Add product**. Tạo sản phẩm thử, thêm ảnh nền vuông, giá bán, một biến thể còn hàng. Chọn thị trường phù hợp, cho phép bán qua **Online Store**. Để thử thêm giỏ trên storefront, sản phẩm phải khả dụng cho khách tại thị trường đó. Dùng chế độ **Unlisted** nếu cửa hàng hỗ trợ để hạn chế xuất hiện trong danh mục. Người có link vẫn có thể mở sản phẩm.
2. **Content → Files**. Chọn hình nền sản phẩm đã có hoặc tải một hình mẫu công khai. Bấm **Copy link** để lấy URL ảnh HTTPS trên CDN, mở URL bằng cửa sổ ẩn danh để kiểm tra. Đây là ảnh nền tĩnh của thiết kế.
3. Vào **Settings → Metafields and metaobjects → Products**. Tìm `custom.amazon_customizer`. Nếu chưa có, chọn **Add definition**, đặt tên `Amazon customizer`, nhập đúng namespace và key `custom.amazon_customizer`, chọn kiểu **JSON**, lưu. Nếu có sẵn nhưng sai kiểu, kiểm tra với người quản lý dữ liệu trước khi đổi. Không tạo nhầm dưới Variants.
4. Quay lại **Products → sản phẩm thử → Metafields**, chọn **View all** nếu trường bị ẩn. Dán JSON dưới đây, thay toàn bộ URL ở `productImageUrl` bằng link ảnh vừa lấy. Lưu rồi mở lại để kiểm tra. Nếu Admin không cho sửa JSON, dùng tool đồng bộ ở cách A để ghi đúng đối tượng JSON vào cùng trường.
5. Trên sản phẩm thử, kiểm tra không có `custom.product_personalizer` với `mode = personalization_form` và `questions` khác rỗng. Nếu cả hai cùng có, block sẽ ưu tiên form này. Chọn sản phẩm thử khác nếu đang có form hợp lệ cần giữ.

```json
{
  "schemaVersion": 1,
  "product": {
    "previewSize": 400,
    "productImageUrl": "https://cdn.shopify.com/THAY_BANG_URL_ANH_NEN"
  },
  "placements": [
    {
      "id": "photo_box",
      "position": { "x": 80, "y": 50 },
      "dimension": { "width": 240, "height": 240 }
    },
    {
      "id": "name_box",
      "position": { "x": 50, "y": 300 },
      "dimension": { "width": 300, "height": 50 }
    }
  ],
  "imageInputs": [
    { "id": "photo", "label": "Your photo", "required": true, "placementId": "photo_box" }
  ],
  "textInputs": [
    {
      "id": "name", "label": "Your name", "placementId": "name_box",
      "required": true, "maxLength": 20, "maxLines": 1
    }
  ],
  "controlOrder": [
    { "type": "image", "id": "photo" },
    { "type": "text", "id": "name" }
  ]
}
```

Mẫu dùng khung vuông **400 × 400**. Góc trên trái là `(0, 0)`. Ảnh nằm trong vùng `240 × 240`, tên nằm bên dưới. Chỉnh các tọa độ cho đúng vùng in trước khi bán từng mẫu thật. `placementId` phải khớp chính xác với một `placements[].id`. Thiếu liên kết này có thể khiến khách tải ảnh thành công nhưng không nhìn thấy ảnh ghép.

Mẫu không có phụ phí hoặc điều kiện ẩn hiện. Không sao chép từ shop khác các ID sản phẩm, ID biến thể hoặc quy tắc ràng buộc chưa kiểm tra. Nếu tool đồng bộ sẽ quản lý sản phẩm này về sau, lưu cấu hình vào nguồn đồng bộ để lần chạy kế tiếp không ghi đè thay đổi thủ công.

Xem [cách tạo định nghĩa metafield](https://help.shopify.com/en/manual/custom-data/metafields/metafield-definitions/creating-custom-metafield-definitions/) và [các kiểu dữ liệu Shopify](https://shopify.dev/docs/apps/build/custom-data/metafields/list-of-data-types).

## 8. Bật Customize và preview giỏ hàng trên theme

1. **Online Store → Themes**. Tạo một bản sao của theme đang bán bằng **Duplicate**. Mở **Customize / Edit theme** trên bản sao để thử trước. Ghi lại theme hiện tại để có thể khôi phục.
2. Trong menu chọn trang, chọn **Products → đúng template mà sản phẩm thử sử dụng**. Mở sản phẩm thử trong trình chỉnh sửa. Với nhiều template, thêm block vào từng template cần dùng.
3. Trong **Product information → Add block → Apps**, chọn **Product personalizer** của app mới. Đặt cạnh phần chọn biến thể. Giữ một block duy nhất. Đặt **Button label** là `Customize` và **App proxy upload path** là `/apps/amazon-customizer/upload`. Nếu mục 5.3 xác nhận một prefix khác, dùng đường dẫn thực tế kèm `/upload`. Bấm **Save**.
4. Mở **App embeds**, bật **Customizer cart previews**, bấm **Save**. Embed này vẽ hình thu nhỏ dựa trên dữ liệu preview của dòng giỏ. Kiểm tra cả trang `/cart` và giỏ trượt nếu theme có hỗ trợ.
5. Dùng **Preview** của bản sao theme, mở trang sản phẩm trong tab riêng. Giữ đúng phiên preview của theme khi đi sang giỏ. Nếu theme đã có nút Customize riêng, thử chính nút khách nhìn thấy. Nếu không tìm thấy **Apps**, kiểm tra section có hỗ trợ app block và phiên bản app đã phát hành extension.

> **Tránh nhận đơn thiếu ảnh.** Với sản phẩm bắt buộc tùy chỉnh, kiểm tra cả nút Add to cart mặc định, Buy now, thanh mua nhanh trên điện thoại và Quick add ở trang bộ sưu tập. Những nút này có thể bỏ qua form. Trên template dành riêng cho hàng cá nhân hóa, tắt những đường mua bỏ qua form hoặc nối chúng với nút Customize. Giữ bộ chọn biến thể và form mà theme cần. Thử cả một sản phẩm thường để chắc rằng khách vẫn mua được. Kiểm tra bắt buộc hiện tại nằm ở giao diện, không bảo đảm chặn mọi yêu cầu thêm giỏ từ bên ngoài.

Tham khảo [cơ chế app block và app embed](https://shopify.dev/docs/apps/build/online-store/theme-app-extensions/configuration).

## 9. Nghiệm thu từ đầu đến cuối, không cần đặt đơn

Dùng một phiên khách với giỏ trống và một ảnh thử có chữ **QA**, không chứa dữ liệu cá nhân. Mỗi lần chọn lại hoặc lưu ảnh chỉnh sửa có thể tạo thêm file. Nếu cửa hàng có mật khẩu, đăng nhập hợp lệ trước khi thử.

### 9.1 Thao tác của khách và kết quả cần nhìn thấy

| Bước | Làm gì | Đạt khi |
|---|---|---|
| 1 | Mở đúng sản phẩm, chọn biến thể có hàng và số lượng 1 | Đúng giá, nút **Customize** mở form có **Your photo** và **Your name** |
| 2 | Bấm thêm giỏ khi chưa nhập | Form yêu cầu đủ tên và ảnh, giỏ vẫn trống |
| 3 | Nhập `Linh`, chọn **Upload** rồi chọn PNG, JPEG hoặc WebP nhỏ hơn 1 MB để thử | Có ảnh QA và chữ Linh trên hình nền. Luồng chuẩn giới hạn 10 MiB mỗi file. |
| 4 | Thử di chuyển ảnh trong vùng in, kiểm tra ảnh và chữ không che nhau | Ảnh cập nhật trong đúng khung của sản phẩm |
| 5 | Bấm **Add to cart** một lần, chờ xử lý, mở trang giỏ và tải lại | Có một dòng đúng sản phẩm, đúng variant, số lượng, giá, nội dung tên và ảnh. Mở **More** nếu theme thu gọn. |
| 6 | Vào **Content → Files** trong Admin store mới, tìm `amzcustom-order-` và kiểm tra theo giờ | Tệp mới mở được và đúng ảnh QA. Nếu không có, dừng để kiểm tra shop đích. |
| 7 | Kiểm tra lại trên điện thoại hoặc chế độ mobile | Nút không bị che, chọn ảnh, xem preview và thêm giỏ được. Có thể dùng ảnh QA lần nữa nếu chấp nhận tạo thêm file thử. |

### 9.2 Xác minh yêu cầu mạng nếu cần

Mở **F12 → Network → Preserve log** trước khi chọn ảnh. Trình duyệt có thể nhóm yêu cầu theo tên `upload`. Không gửi HAR, token, tham số ký hoặc URL ảnh khách vào nhóm chat.

| Thứ tự | Yêu cầu | Dấu hiệu đúng |
|---|---|---|
| 1 | `POST /apps/amazon-customizer/upload` với `action=prepare` | HTTP 200, `ok=true` và có đích upload tạm |
| 2 | Trình duyệt gửi ảnh tới URL tạm do Shopify cấp | HTTP 2xx, thường 201 |
| 3 | Cùng đường dẫn ở bước 1 với `action=complete` | HTTP 200, `ok=true`, có `file.id` và `file.url` tải được |
| 4 | Bấm Add to cart, kiểm tra `POST /cart/add.js`, có thể kèm tiền tố ngôn ngữ | HTTP 200, không có lỗi 422, giỏ có dòng mới |

Xem [quy trình tải tệp theo từng bước của Shopify](https://shopify.dev/docs/api/admin-graphql/2026-04/mutations/stagedUploadsCreate). Ảnh vừa chọn có thể được dựng trực tiếp từ máy khách trước khi Shopify lưu xong. Chỉ nhìn hình trong form chưa đủ để xác nhận upload thành công.

### 9.3 Kiểm tra dữ liệu trong giỏ, không in đường dẫn ảnh

Tùy chọn cho người kỹ thuật. Sau khi thêm mẫu ở mục 7 với tên `Linh`, mở **Console** trên trang giỏ của đúng store và chạy đoạn JavaScript sau. Đoạn này chỉ đọc giỏ hiện tại. Nếu dùng JSON khác, thay `photo` và `name` bằng ID trường tương ứng.

```javascript
(async () => {
  const res = await fetch(window.Shopify.routes.root + 'cart.js', { cache: 'no-store' })
  if (!res.ok) throw Error('cart.js HTTP ' + res.status)
  const cart = await res.json()
  console.table(cart.items.map(item => {
    const p = item.properties || {}
    const n = Number(p._customization_payload_count || 0)
    const b64 = Array.from({length: n}, (_, i) => p['_customization_payload_' + (i+1)]).join('')
    const data = b64 ? JSON.parse(new TextDecoder().decode(
      Uint8Array.from(atob(b64), c => c.charCodeAt(0))
    )) : {}
    const file = data.selections?.images?.photo
    return {
      variant: item.variant_id, qty: item.quantity,
      idOK: !!p._customization_id && p._customization_id === data.customizationId,
      nameOK: data.selections?.texts?.name === 'Linh',
      fileOK: !!file?.id && !!file?.url?.startsWith('https://'),
      previewOK: !!file?.url && !!data.previewModel?.layers?.some(
        layer => layer.type === 'clipped-image' && layer.src === file.url
      )
    }
  }))
})()
```

Dòng thử phải có `qty = 1`, đúng `variant` và bốn cột `idOK`, `nameOK`, `fileOK`, `previewOK` đều là `true`. Kiểm tra này xác nhận dữ liệu dòng giỏ và lớp ảnh preview. Kiểm tra Files ở 9.1 xác nhận tệp thật nằm trong store. Nếu không cần tạo đơn, **dừng ở đây**, xóa dòng thử trong giỏ khách.

## 10. Mở bán, theo dõi và quay lại nếu có lỗi

- [ ] App cài đúng store, đúng tổ chức, token đọc đúng domain. PM2 hoạt động và lịch gia hạn đã chạy thử thành công.
- [ ] Có thông tin rõ ràng cho khách về cách lưu ảnh. Nội dung được phép tải phù hợp với Shopify Files.
- [ ] Sản phẩm thật có đúng vị trí ghép ảnh và đúng giá từng biến thể. Không có lối mua bỏ qua phần bắt buộc.
- [ ] Tên, ảnh lưu đúng trong giỏ sau khi tải lại. Admin thấy đúng file trên đúng store. Thử cả desktop và mobile.
- [ ] Chuyển thay đổi đã thử sang theme bán hàng. Nếu publish bản sao, kiểm tra không mất chỉnh sửa theme mới phát sinh từ khi sao chép. Mở lại website chính bằng phiên ẩn danh không có tham số preview, kiểm tra đúng nút và giỏ.
- [ ] Sau lần gia hạn tự động đầu tiên, kiểm tra log, chạy lại truy vấn đọc ở 6.1 và thử luồng ảnh nếu cần. Ẩn sản phẩm QA nếu không bán.

**Khi có đơn thật.** Trong dòng sản phẩm tùy chỉnh, kiểm tra các thuộc tính và liên kết **Production preview** nếu thiết kế có lớp hiển thị. Mở liên kết ở môi trường được phép để đối chiếu. Tra theo mã đơn qua API cần `CUSTOMIZER_PREVIEW_SECRET` và quyền đọc đơn. Tài liệu chi tiết nằm trong [PRODUCTION_PREVIEW_API_GUIDE.md](PRODUCTION_PREVIEW_API_GUIDE.md). Đơn chưa tạo sẽ không có dữ liệu để truy vấn theo mã đơn.

**Bảo trì tệp.** Chạy `cd "$APP_DIR" && npm run cleanup` khi cần xem danh sách dự kiến dọn. Mặc định script xem tối đa 250 tệp khớp tiền tố `amzcustom-order-` rồi lọc theo tuổi trên 30 ngày. Danh sách có thể chứa URL, chỉ xem ở nơi riêng tư. Việc cài app không tự xóa tệp sau 30 ngày. Lịch gia hạn token cũng không xóa file. Chỉ xóa file QA sau khi xác định đúng tệp. Tránh tự động xóa ảnh cần cho in, đổi trả hoặc xử lý lại đơn.

**Khi cập nhật code.** Backend và giao diện có hai cách cập nhật riêng. Với backend, sao lưu bản đang chạy và chỉ thay file code cần thiết, giữ `.env.shopify`, cron và cấu hình Nginx. Với giao diện, cập nhật extension trong đúng thư mục triển khai của store rồi phát hành qua CLI. Không triển khai bằng TOML của shop khác.

**Nếu phải quay lại.** Khôi phục theme trước đó hoặc tắt block mới và tạm ngừng bán sản phẩm bắt buộc tùy chỉnh nếu có nguy cơ khách mua thiếu ảnh. Nếu lỗi ở extension, phát hành lại phiên bản tốt gần nhất của đúng app trong **Versions**. Nếu cần dừng riêng runtime mới, tạm vô hiệu hóa lịch của đúng store trước vì script gia hạn có thể khởi động lại PM2. Chỉ dùng `pm2 stop "$PM2_NAME"` sau khi kiểm tra tên. Giữ file env, ảnh và dữ liệu đơn để đối soát. Không dùng `pm2 restart all`.

## 11. Tìm lỗi theo triệu chứng

Trên VPS, xem nhanh bằng `pm2 logs "$PM2_NAME" --lines 60 --nostream` và `curl -fsS "https://$APP_HOST/"`. Tránh chia sẻ nguyên log. Đối chiếu với Network ở mục 9.

| Triệu chứng | Cần kiểm tra |
|---|---|
| Không hiện nút Customize | Đúng theme, template, app block, metafield cấp **Product** kiểu JSON, có trường thực để render và variant còn hàng. |
| Form trống hoặc sai kiểu | Kiểm tra ưu tiên `custom.product_personalizer`, `controlOrder`, `conditionalRules`. Điều kiện phụ thuộc nhóm lựa chọn đã bị xóa có thể ẩn cả ảnh lẫn tên. |
| Upload 404 hoặc trả HTML | Kiểm tra URL proxy thực tế trong Admin, extension đã phát hành, đường dẫn block, mật khẩu cửa hàng và domain. Mở URL upload bằng GET không phải bài thử hợp lệ. |
| HTTP 400, `Unauthorized upload request` | Kiểm tra `SHOPIFY_CLIENT_SECRET` thuộc đúng app, request đi qua App Proxy và Nginx giữ nguyên query string. Không nhúng khóa để bỏ qua bước xác minh. |
| Upload lỗi 401, `ACCESS_DENIED` hoặc hôm qua chạy hôm nay lỗi | Kiểm tra `write_files`, duyệt lại quyền, token, log cron, tên PM2 và `cwd` ở mục 6. Mã lỗi Shopify có thể nằm trong body HTTP 400 từ runtime. |
| 502, TLS lỗi hoặc không thấy request tới Node | Kiểm tra DNS, chứng chỉ, `nginx -t`, port, PM2 và URL gốc. |
| Ảnh hiện nhưng báo đang tải | Kiểm tra `prepare`, đích tạm, `complete` và Files trước khi thử lại. Dòng trạng thái có thể còn hiện sau khi lưu thành công. |
| Đã nhập nhưng vẫn báo `This field is required` | Sau lần bấm trống, cảnh báo có thể chưa được vẽ lại. Nhập đủ, kiểm tra một lần bấm hợp lệ và kết quả `cart/add.js`. |
| Đã lưu file nhưng không ghép ảnh | Kiểm tra `placementId`, kích thước, ảnh nền và `previewModel.layers`. Nếu giỏ có lớp ảnh nhưng thumbnail vẫn gốc, kiểm tra app embed và HTML cart của theme. |
| Nút thêm giỏ lỗi 422 hoặc lệch giá | Kiểm tra variant đã chọn, tồn kho, thị trường, số lượng, giá biến thể và cấu hình phụ phí từ tool đồng bộ. |
| File xuất hiện nhầm shop | Tạm ngừng nhận ảnh. Đối chiếu app → URL proxy → Nginx → port → PM2 cwd → domain và token. Chỉ mở lại sau khi xác minh Files đúng store. |

**Thông tin nên lưu sau khi nghiệm thu** gồm domain Shopify, domain backend, tên app, thư mục triển khai Windows, đường dẫn VPS, port, tên PM2, tên template, sản phẩm đã thử, ngày thử và vị trí lưu mật khẩu an toàn. Không ghi token hoặc secret vào tài liệu.
