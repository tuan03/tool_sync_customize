# Shopify Storefront Customizer

Ứng dụng này phục vụ khách tùy chỉnh sản phẩm trên Shopify. Công cụ đồng bộ trên server riêng chuẩn bị sản phẩm, biến thể và cấu hình trước khi khách mở trang sản phẩm.

## Luồng hoạt động

1. App block trong `extensions/amazon-customizer` đọc metafield `custom.amazon_customizer` hoặc `custom.product_personalizer` từ Shopify.
2. Khách nhập nội dung, chọn tùy chỉnh và tải ảnh lên. Extension hiển thị bản xem trước theo cấu hình sản phẩm.
3. Shopify App Proxy chuyển yêu cầu upload đến Node.js. Server lưu tệp trong Shopify Files.
4. Extension thêm sản phẩm cùng thông tin tùy chỉnh vào giỏ hàng. Server đọc dữ liệu trên từng dòng đơn hàng để tạo [bản xem trước cho sản xuất](PRODUCTION_PREVIEW_API_GUIDE.md).

## Chạy tại máy

1. Chạy `npm ci`. Nếu chưa có `.env.shopify`, tạo từ `.env.shopify.example` và điền thông tin của shop.
2. Chạy `npm start`. Mở `http://localhost:3000/` để kiểm tra trạng thái `storefront-runtime`.
3. Mở trang sản phẩm có app block **Product personalizer** trên Shopify để dùng giao diện tùy chỉnh. Xem [hướng dẫn cài đặt](guild.txt).

## Khi chuyển từ bản có chức năng đồng bộ

- Đổi đường dẫn `application_url` từ `/admin.html` về `/` trên domain của từng shop. Giữ đường dẫn App Proxy `/api/shopify/proxy`.
- Các đường dẫn Admin, Convert, Sync và demo trả về HTTP 404. Công cụ đồng bộ dùng server riêng.
- Ứng dụng đọc đơn hàng dùng `CUSTOMIZER_PREVIEW_SECRET`. Với shop cũ chưa đặt khóa này, server tiếp tục nhận `CUSTOMIZER_ADMIN_SECRET` riêng cho preview. Giữ `SHOPIFY_CLIENT_SECRET` để xác minh yêu cầu App Proxy.
- Mỗi tiến trình chạy cho một shop với `.env.shopify` riêng.

## Kiểm thử và bảo trì

| Lệnh | Chức năng |
| --- | --- |
| `npm test` | Kiểm tra các API với Shopify mô phỏng |
| `npm run test:smoke` | Kiểm tra extension Amazon, giỏ hàng và giao diện desktop/mobile với dữ liệu HAR cục bộ |
| `npm run test:etsy-smoke` | Kiểm tra biểu mẫu Etsy và theme LeatherBag. Có thể đặt `LEATHERBAG_THEME_DIR` để chỉ định thư mục theme |
| `npm run cleanup` | Liệt kê các tệp `amzcustom-order-*` cũ hơn 30 ngày |
| `npm run cleanup:apply` | Xóa vĩnh viễn các tệp thỏa điều kiện |

Các bài kiểm thử giao diện dùng Playwright Chromium. Có thể cài trình duyệt bằng `npx playwright install chromium`. Dữ liệu trong `public/` chỉ phục vụ kiểm thử cục bộ.
