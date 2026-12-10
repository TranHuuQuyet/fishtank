# Hướng dẫn Triển khai Production — `asciifishtank.online` (AWS Lightsail + Terraform + Docker + Caddy + Cloudflare)

Tài liệu này hướng dẫn từng bước triển khai **ASCII FishTank (`server-1`, tối đa 1.000 cá)** lên **1 máy chủ AWS Lightsail Singapore (`ap-southeast-1`)** tận dụng tối ưu AWS credits, khóa bảo mật 2 lớp qua **Cloudflare Free Proxy (`Full (Strict)`)**, và sao lưu SQLite WAL nóng hàng ngày bằng `VACUUM INTO`.

---

## Kiến trúc tổng thể

```text
Người chơi (PC / Mobile)
   │  HTTPS / WSS (asciifishtank.online)
   ▼
Cloudflare Free Proxy (Orange Cloud ON, SSL/TLS = Full Strict)
   │  Chỉ cho phép 15 dải IPv4 Cloudflare vào port 80/443
   ▼
AWS Lightsail Firewall (ap-southeast-1, Static IP cố định)
   ▼
Docker: Caddy 2 (Cloudflare Origin Cert, HSTS, Gzip/Zstd, redirect www -> apex)
   │  Mạng nội bộ Docker (app:3000 — KHÔNG mở port 3000 ra Internet)
   ▼
Docker: Node 22 Slim (non-root `node`, Fastify Static + REST + WS Hub + SQLite WAL `/data`)
```

---

## Bước 1: Tạo IAM User riêng trên AWS (KHÔNG dùng Root Access Key)

1. Đăng nhập AWS Console → vào **IAM → Users → Create user** (ví dụ `fishtank-terraform`).
2. Gắn quyền cần thiết cho user này (tạo inline policy cấp quyền `lightsail:*` và `budgets:*` — tuyệt đối không dùng Access Key của tài khoản Root).
3. Vào tab **Security credentials → Create access key (CLI)** và lưu `AWS_ACCESS_KEY_ID` + `AWS_SECRET_ACCESS_KEY`.
4. Trên máy Mac cục bộ, cài AWS CLI & Terraform (miễn phí `$0`):
   ```bash
   brew install awscli terraform
   aws configure
   # Region: ap-southeast-1 | Output: json
   ```

---

## Bước 2: Dựng hạ tầng AWS Lightsail bằng Terraform IaC

```bash
cd infra/terraform
cp terraform.tfvars.example terraform.tfvars
```

Mở `infra/terraform/terraform.tfvars` (file này đã nằm trong `.gitignore`, không bao giờ bị commit) và điền:
- `bundle_id`: giữ `"micro_3_0"` (`1 GB RAM / 2 vCPU / 40 GB SSD / 2 TB`, ~$7/tháng — chạy ~17 tháng từ `$119.51` credit) hoặc đổi `"small_3_0"` (`2 GB RAM / 3 TB`, ~$12/tháng) nếu lượng người chơi tăng cao.
- `ssh_public_key`: nội dung file `~/.ssh/id_ed25519.pub` của bạn.
- `ssh_allowed_cidrs`: IP mạng hiện tại của bạn, ví dụ `["113.xxx.xxx.xxx/32"]` (lấy nhanh bằng `curl -s https://checkip.amazonaws.com`). *(Lightsail Browser SSH trên AWS Console vẫn luôn mở sẵn qua `lightsail-connect` làm kênh dự phòng khi IP nhà mạng thay đổi.)*
- `alert_email`: email nhận cảnh báo **AWS Budgets** khi chi phí vượt 80%/100% hạn mức `$15/tháng`.

Chạy Terraform:
```bash
terraform init
terraform plan    # Kiểm tra kỹ toàn bộ tài nguyên trước khi tạo
terraform apply   # Gõ `yes` để khởi tạo
```

Sau ~1–2 phút, Terraform in ra:
- `static_ip`: địa chỉ IPv4 cố định của máy chủ Lightsail.
- Script `cloud-init.sh` sẽ tự chạy ngầm trong ~2 phút đầu để tạo swap 1 GB, cài Docker Engine + Docker Compose + `sqlite3`, và gắn lịch cron backup SQLite lúc `03:00 UTC+7` hàng ngày.

---

## Bước 3: Cấu hình Cloudflare DNS & Origin Certificate (`Full (Strict)`)

1. Trên **Cloudflare Dashboard** chọn domain `asciifishtank.online`:
   - **DNS → Records:** Tạo 2 bản ghi `A` (đều bật **Proxied / Đám mây cam**):
     - `A` | `@` (`asciifishtank.online`) → `<static_ip>`
     - `A` | `www` → `<static_ip>`
   - **SSL/TLS → Overview:** Chọn chế độ **`Full (strict)`**.
   - **Network:** Đảm bảo mục **WebSockets** đang bật (**ON**).
2. Tạo chứng chỉ Origin miễn phí (hạn 15 năm):
   - Vào **SSL/TLS → Origin Server → Create Certificate** (RSA 2048, hostnames: `asciifishtank.online`, `*.asciifishtank.online`).
   - Lưu nội dung **Origin Certificate** và **Private Key** để chép lên VPS ở Bước 4.

---

## Bước 4: Đưa mã nguồn & Chứng chỉ lên VPS và chạy Docker Compose

SSH vào máy chủ Lightsail:
```bash
ssh ubuntu@<static_ip>
```

Kiểm tra `cloud-init` đã cài xong Docker chưa (nếu bạn SSH vào lúc `cloud-init` đang chạy, hãy gõ `newgrp docker` hoặc đăng nhập SSH lại sau khi xong để nhận quyền nhóm `docker`):
```bash
cloud-init status --wait
newgrp docker
docker --version && docker compose version
```

Tải mã nguồn vào `/opt/fishtank` (clone repo Git của bạn hoặc `rsync` từ máy cá nhân):
```bash
cd /opt/fishtank
git clone <YOUR_REPO_URL> .
```

Tạo 2 file chứng chỉ Cloudflare Origin Certificate (chỉ cho quyền đọc `600` với private key):
```bash
mkdir -p /opt/fishtank/deploy/certs
nano /opt/fishtank/deploy/certs/origin.pem   # Dán Origin Certificate từ Cloudflare
nano /opt/fishtank/deploy/certs/origin.key   # Dán Private Key từ Cloudflare
chmod 600 /opt/fishtank/deploy/certs/origin.key
```

Khởi chạy toàn bộ stack production (Fastify + Static + WS + Caddy):
```bash
docker compose up -d --build
docker compose ps
docker compose logs -f --tail=50
```

---

## Bước 5: Xác minh hoạt động Production

1. Kiểm tra API health:
   ```bash
   curl -fsS https://asciifishtank.online/api/health
   ```
   Kết quả phải trả JSON `{"ok":true,"serverId":"server-1",...}` và `devMode` đã tắt (`POST /api/dev/seed` phải trả `404`).
2. Kiểm tra `Cache-Control`:
   - `curl -I https://asciifishtank.online/` → có `cache-control: no-cache`, `strict-transport-security`, `x-content-type-options: nosniff`.
   - File trong `/assets/index-*.js` → có `cache-control: public, max-age=31536000, immutable`.
3. Mở `https://asciifishtank.online` trên cả PC & Mobile (4G/Wi-Fi): xác nhận dấu chấm xanh WS kết nối, tạo cá, cho ăn, lái cá, âm thanh nền hoạt động mượt, và `https://www.asciifishtank.online` tự chuyển hướng `301` về `https://asciifishtank.online`.

---

## Vận hành thường ngày

### Cập nhật bản mới (giữ nguyên 100% dữ liệu cá trong volume `fishtank_data`)
```bash
cd /opt/fishtank
git pull origin main
docker compose up -d --build
```
*(Khi container dừng bằng `SIGTERM`, `stop_grace_period: 15s` giúp server kịp flush toàn bộ tọa độ và điểm vào SQLite WAL trước khi container mới khởi động.)*

### Backup thủ công & Khôi phục SQLite WAL (`VACUUM INTO`)
Hệ thống tự động backup mỗi ngày lúc `03:00 UTC+7` vào `/var/backups/fishtank/fishtank-YYYYMMDD-HHMMSS.sqlite.gz` (chạy bên trong container bằng quyền `node` UID 1000 để không làm hỏng quyền file WAL/SHM, tự giữ 7 ngày gần nhất).
- Chạy backup tay bất cứ lúc nào:
  ```bash
  sudo /usr/local/bin/fishtank-backup.sh
  ls -lh /var/backups/fishtank/
  ```
- Khôi phục từ 1 bản backup:
  ```bash
  cd /opt/fishtank
  docker compose stop app
  gunzip -c /var/backups/fishtank/fishtank-YYYYMMDD-HHMMSS.sqlite.gz > /tmp/restore.sqlite
  VOL_NAME="$(sudo docker volume ls --format '{{.Name}}' | grep -E '(^|_)fishtank_data$' | head -n 1)"
  VOL_PATH="$(sudo docker volume inspect --format '{{.Mountpoint}}' "${VOL_NAME}")"
  sudo rm -f "${VOL_PATH}/fishtank.sqlite-wal" "${VOL_PATH}/fishtank.sqlite-shm"
  sudo cp /tmp/restore.sqlite "${VOL_PATH}/fishtank.sqlite"
  sudo chown 1000:1000 "${VOL_PATH}/fishtank.sqlite"
  rm -f /tmp/restore.sqlite
  docker compose start app
  ```

### Dọn sạch 100% tài nguyên AWS khi ngừng chạy (chống trừ credit)
```bash
cd infra/terraform
terraform destroy
```
*(Lệnh này xóa sạch cả Lightsail Instance, Static IP, Firewall và Budget — bảo đảm `$0` phát sinh sau khi tắt.)*
