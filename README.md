# vBook Extensions (skyness0208)

Kho quản lý tập trung các extension vBook theo chuẩn Git.

## Link Repo (thêm vào vBook hoặc gửi lên kho ext)

```text
https://raw.githubusercontent.com/skyness0208/vbook-extensions/main/plugin.json
```

## Danh sách Extension

- **Gemini Web Translate Pro** (`gemini-web-translate-pro`) — v23 (`translate`)

## Cách cập nhật / thêm Extension mới

1. Sửa code trong thư mục extension tương ứng (nhớ tăng `metadata.version` trong `<tên-ext>/plugin.json`), hoặc tạo thư mục mới chứa `plugin.json`, `icon.png`, `src/`.
2. Push lên nhánh `main` — GitHub Actions sẽ tự động đóng gói lại `<tên-ext>/plugin.zip` và cập nhật `plugin.json` ở thư mục gốc.
