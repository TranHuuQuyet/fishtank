# Bản Phác Thảo Thiết Kế Chi Tiết: Bể Cá ASCII Online (V1)

> **Trạng thái:** Đã duyệt thiết kế gameplay (Approved v1.1) — đã qua phỏng vấn (`interview-me`) và 2 vòng phản biện sâu độc lập (`doubt-driven-development`).

---

## 1. Tổng Quan & Mục Tiêu

- **Thể loại:** Web game giải trí / idle xã hội kết hợp sinh tồn theo khung giờ, phong cách đồ họa **ASCII retro đại dương**.
- **Nền tảng:** Trình duyệt web công cộng, tối ưu cho cả **PC và Mobile** (responsive, hỗ trợ chạm/kéo/zoom).
- **Quy mô V1:** **1 server thử nghiệm** (`server-1`), chứa tối đa **1.000 cá sống đồng thời** (kiến trúc chuẩn bị sẵn `serverId` để mở rộng nhiều server ở V2).
- **Trạng thái bể đầy (`1.000/1.000`):** Người chơi thứ 1.001 vẫn vào được ở **chế độ Quan sát (Spectator)** để ngắm bể cá & Bảng xếp hạng, và có thể tạo cá ngay khi có cá chết nhường chỗ.

### Vòng lặp cốt lõi (Core Loop)

```mermaid
flowchart LR
    A["Bấm Chơi ngay"] --> B["Vẽ cá ASCII 5x10 + Đặt tên"]
    B --> C["Thả vào bể 2D (có Khiên tân thủ)"]
    C --> D["Ngắm bể & Cho ăn mỗi 1 phút"]
    D --> E["Tăng điểm, to font-size, lên bậc màu"]
    E --> F{"Giờ đi săn (5p đầu giờ chẵn)"}
    F -- "Sống sót / Ăn cá nhỏ" --> D
    F -- "Bị ăn hoặc đói quá 12h" --> G["Hiển thị Báo tử (Death Log)"]
    G --> B
```

---

## 2. Định Danh Người Chơi & Quyền Sở Hữu (Không Cần Đăng Ký)

- **Vào chơi 1 chạm:** Không đăng ký email/mật khẩu. Khi tạo cá, server sinh:
  - `playerToken`: lưu tự động vào `localStorage` (kèm cookie dự phòng) để lần sau mở lại đúng trình duyệt/thiết bị sẽ tự kết nối lại con cá đang nuôi.
  - **Mã khôi phục (Recovery Code):** chuỗi ngẫu nhiên mạnh 16 ký tự dạng `FISH-XXXX-XXXX-XXXX` (chống đoán/brute-force), giúp người chơi tự chuyển cá giữa PC và điện thoại hoặc tránh mất cá khi dùng Safari iOS / in-app browser (Zalo, Facebook, TikTok).
- **Giới hạn sở hữu:** Mỗi người chơi chỉ nuôi tối đa **1 con cá sống tại một thời điểm** trên server. Chỉ khi cá chết mới được tạo con mới.
- **Nhắc nhở UX:** Ngay sau khi thả cá thành công, hiện thẻ nhỏ nhắc người chơi copy Mã khôi phục (và cảnh báo nhẹ nếu phát hiện mở trong in-app browser).
- **Chống spam tạo cá (Sybil DoS):** Giới hạn tạo cá mới theo IP ở mức thân thiện mạng chung (ví dụ tối đa **15 cá mới / IP / giờ**) để chặn script lấp kín 1.000 slot mà vẫn cho nhiều người cùng Wi-Fi chơi bình thường.

---

## 3. Hệ Thống Tạo Cá ASCII (Lưới 5 × 10)

### 3.1. Luật khung vẽ & Bộ ký tự
- **Kích thước lưới:** Tối đa **5 dòng × 10 ký tự**.
- **Số ký tự tối thiểu:** Ít nhất **3 ký tự không phải khoảng trắng** (chặn exploit "cá 1 dấu chấm").
- **Bộ ký tự được phép (Strict ASCII Whitelist — chính xác 32 ký tự đặc biệt + dấu cách):**
  ```text
  ! @ # $ % ^ & * ( ) _ - + = ~ < > [ ] { } | / \ : ; . , ' " ` ?
  ```
  - **Cấm tuyệt đối:** Chữ cái (`A–Z`, `a–z`), chữ số (`0–9`), emoji, Unicode Zalgo, ký tự tàng hình (zero-width) và ký tự đảo chiều văn bản (RTL override).
- **Quy ước hướng mặt:** Trên khung vẽ luôn hiển thị mũi tên hướng dẫn **"Đầu / Miệng hướng sang PHẢI →"**.
- **Tự động lật gương khi bơi sang trái:** Khi cá quay đầu bơi sang trái, game tự lật ngang lưới 5×10 và hoán đổi các cặp ký tự đối xứng:
  - `<` ↔ `>`, `(` ↔ `)`, `[` ↔ `]`, `{` ↔ `}`, `/` ↔ `\`, `` ` `` ↔ `'`
  - Các ký tự bất đối xứng khác (`?`, `%`, `&`, `$`, `~`...) giữ nguyên.
- **Cắt viền thừa (Auto-trim):** Hệ thống tự cắt các dòng/cột trống xung quanh hình vẽ thực để căn hitbox và đặt tên sát đỉnh đầu cá.

### 3.2. Hỗ trợ sáng tạo & Mobile UX
- **Nút "Tự ghép / Ngẫu nhiên":** Cho người chơi lười nghĩ — kết hợp giữa kho mẫu ASCII đẹp dựng sẵn (cá nhỏ, cá nóc, sứa, cá mập, cá voi mini...) và trình ghép ngẫu nhiên (Đuôi + Thân + Vây + Mắt + Miệng).
- **Bảng phím chạm (Mobile Palette):** Hiển thị sẵn các nút ký tự đặc biệt ngay dưới lưới 5×10 — người chơi trên điện thoại chỉ cần chạm chọn ký tự rồi chạm vào ô lưới (có nút Xóa ô, Xóa hết, Lật thử trái/phải), không phải dùng bàn phím ảo và tránh lỗi autocorrect (`--` → `—`).

### 3.3. Tên cá
- Độ dài **1–16 ký tự** (chuẩn hóa Unicode NFC, đếm theo code points; cho phép tiếng Việt có dấu, chữ cái, số, khoảng trắng gọn).
- Chặn link/URL, từ nhạy cảm cơ bản, và **cấm tuyệt đối** ký tự Zalgo (> 2 dấu ghép), zero-width và ký tự đảo chiều RTL (`\u202E`).
- Hiển thị căn giữa ngay phía trên đỉnh đầu con cá.

---

## 4. Cơ Chế Cho Ăn, Tăng Trưởng & Chết Đói

| Thông số | Quy định V1 | Ghi chú |
|---|---|---|
| **Cooldown cho ăn** | **60 giây / lần** | Kiểm tra nguyên tử (atomic) trên server theo `fishId` (chống mở nhiều tab bấm cùng lúc). |
| **Giới hạn điểm ăn/ngày** | **Tối đa 60 lần cộng điểm / ngày** | Reset 00:00 UTC+7. Chống auto-clicker 24/7 bỏ xa người thật. |
| **Cho ăn sau ngưỡng 60 lần** | **Vẫn hồi đầy no**, không cộng điểm | Người chơi vẫn bấm cho ăn mỗi 1 phút để giữ cá không bị đói. |
| **Ngưỡng chết đói** | **12 tiếng** không cho ăn | Đủ cho người chơi ngủ đêm 7–8 tiếng mà vẫn cần chăm đều hằng ngày. |
| **Điểm ban đầu** | **0 điểm** (Bậc 1) | Mỗi lần ăn hợp lệ (trong 60 lần/ngày) cộng **+1 điểm**. |

### Bảng 6 Bậc Tiến Hóa (Kích Thước & Màu Sắc)

Kích thước hiển thị (`font-size`) và màu sắc tự động tiến hóa theo điểm tích lũy, có **trần kích thước** để cá đầu bảng không phình che kín màn hình, đồng thời cá càng to bơi càng chậm hơn một chút để cân bằng:

| Bậc | Danh hiệu | Ngưỡng điểm | `font-size` | Màu hiển thị (Retro Dark) | Hệ số tốc độ bơi |
|---|---|---|---|---|---|
| 1 | Cá Bột | `0 – 19` | `12px` | Trắng bạc (`#CBD5E1`) | `1.00×` |
| 2 | Cá Con | `20 – 59` | `16px` | Xanh ngọc (`#38BDF8`) | `0.95×` |
| 3 | Cá Trưởng Thành | `60 – 149` | `22px` | Xanh lục bảo (`#34D399`) | `0.90×` |
| 4 | Cá Săn Mồi | `150 – 349` | `28px` | Vàng nắng (`#FBBF24`) | `0.85×` |
| 5 | Cá Vua | `350 – 799` | `36px` | Cam rực (`#FB923C`) | `0.80×` |
| 6 | Thủy Quái | `800+` | `46px` *(trần)* | Đỏ hồng neon (`#F43F5E`) + hào quang nhẹ | `0.75×` |

> **Lưu ý:** Điểm số vẫn tiếp tục tăng không giới hạn sau mốc 800 để cạnh tranh Bảng xếp hạng Top server.

---

## 5. Cơ Chế Giờ Đi Săn (Khung Giờ Chẵn)

### 5.1. Thời gian & Di chuyển
- **Lịch kích hoạt:** Đúng đầu mỗi giờ chẵn theo **UTC+7** (`00:00, 02:00, 04:00, ..., 22:00`), kéo dài cố định **5 phút**.
- **Đồng hồ đếm ngược:** Luôn hiển thị trên màn hình (chuyển trạng thái cảnh báo đỏ khi đang trong 5 phút đi săn).
- **Hành vi bơi khi đi săn:** Cá vẫn bơi ngẫu nhiên (không điều khiển tay), nhưng tốc độ bơi tăng nhẹ (**+25%**) và có xu hướng tụ nhẹ về vùng trung tâm bể (bán kính vùng săn co giãn theo số cá đang sống) để dù bể có 20 con hay 1.000 con đều có chạm trán kịch tính.

### 5.2. Khiên bảo vệ tân thủ
- Mọi con cá mới tạo đều có **Khiên bảo vệ** (hiển thị dấu hiệu khiên cạnh tên / viền sáng nhẹ).
- **Điều kiện hết khiên:** Hết sau **2 tiếng kể từ lúc tạo HOẶC khi đạt 20 điểm** (tùy điều kiện nào đến trước).
- **Hiệu lực:** Khi còn khiên, cá **không thể bị ăn/cắn** và cũng **không thể ăn/cắn** cá khác.

### 5.3. Luật va chạm & Sát thương
Hitbox của cá tính theo hình chữ nhật bao quanh phần ký tự thực (sau khi cắt viền trống), có kích thước tối thiểu chuẩn theo bậc.

1. **Con lớn hơn gặp con nhỏ hơn (`điểm A > điểm B`):**
   - Con lớn **nuốt chửng (chết vĩnh viễn)** con nhỏ.
   - Điểm thưởng hấp thụ cho con lớn:
     - Nếu con nhỏ có `< 5` điểm: cộng **+0 điểm** (triệt tiêu động cơ tạo hàng loạt cá clone làm mồi).
     - Nếu con nhỏ có `≥ 5` điểm: cộng `min(floor(điểm_B × 0.25), 50)` điểm (không bị tính vào giới hạn 60 lần ăn/ngày).
2. **Hai con bằng điểm nhau (`điểm A == điểm B`):**
   - Xét hướng di chuyển và vị trí tương đối giữa 2 hitbox:
     - Nếu **nửa đầu (phía miệng)** của con A đâm trúng **nửa sau (thân/đuôi)** của con B trước → con A cắn con B **trừ 2 điểm** (kèm hiệu ứng ASCII `*!` và đẩy bật 2 con ra xa nhau). Nếu điểm con B rơi về `≤ 0` thì con B chết.
     - Nếu 2 con đâm **trực diện đầu đối đầu** hoặc góc va chạm trên/dưới không rõ đầu-thân → **Hòa**, cả 2 bật ngược hướng nhau.
   - **Miễn va chạm (i-frames):** Sau khi cắn hoặc bật hòa, cặp cá đó được miễn va chạm nhau trong **2 giây** để tránh trừ điểm liên hoàn trong cùng 1 pha chạm.

### 5.4. Thông báo tử vong (Death Log)
Khi cá chết (dù người chơi đang online hay offline), server lưu lại 1 bản ghi gắn với `playerToken` chứa:
- Tên cá, điểm cao nhất đạt được, thời gian sống.
- Nguyên nhân chết cụ thể:
  - *"Cá [Tên] đã chết đói lúc HH:MM"*
  - *"Cá [Tên] đã bị [Tên kẻ săn] (Bậc X) nuốt chửng lúc HH:MM"*
  - *"Cá [Tên] đã kiệt sức sau cú cắn của [Tên đối thủ] lúc HH:MM"*
- Khi người chơi mở lại web, bảng Báo tử sẽ hiện ra trước khi họ bấm **"Tạo cá mới"**.

---

## 6. Không Gian Bể Cá, Cảnh Quan ASCII & Giao Diện

### 6.1. Thẩm mỹ & Cảnh quan bể cá ASCII
- **Phong cách:** Nền tối đại dương sâu (`#06101B` → `#0B1D33`), chữ monospace sắc nét, có chiều sâu nhẹ theo độ sâu mặt nước → đáy bể.
- **Cảnh quan ASCII:**
  - **Mặt nước:** Sóng ASCII động nhẹ `~  ~ ~   ~`.
  - **Đáy bể:** Lớp cát, sỏi đá (`._-~^~-_.`), rặng san hô nhiều tầng, rương kho báu / vỏ sò / mỏ neo ASCII rải dọc đáy bể.
  - **Thực vật động:** Rong biển ASCII (`( ) / \ |`) đung đưa chậm theo nhịp sóng.
  - **Hiệu ứng môi trường:** Bọt khí ASCII (`°`, `o`, `O`) nổi từ đáy lên mặt nước; khi cho ăn sẽ rơi hạt thức ăn `* ·` phía trước miệng cá; trong Giờ đi săn viền bể ánh đỏ nhẹ và có hiệu ứng va chạm `*!`.

### 6.2. Điều khiển Camera & HUD (PC & Mobile)
- **Bể 2D rộng (ví dụ `4000 × 2400` đơn vị thế giới):** Hỗ trợ kéo (pan) bằng chuột/ngón tay và phóng to/thu nhỏ (cuộn chuột / pinch-to-zoom). Đặt `touch-action: none` trên vùng bể để không đụng thao tác vuốt Back hay pull-to-refresh của trình duyệt mobile.
- **HUD tối giản (không che bể cá):**
- **Góc trên trái:** Nhãn `asciifishtank.online • Server 1 • 342/1000 cá` + Đồng hồ đếm ngược Giờ đi săn.
- **Góc trên phải:** **Bảng xếp hạng Top 10** (thu gọn được thành icon chiếc cúp trên mobile; bấm vào một con cá trong Top sẽ đưa camera tới xem trực tiếp). Quy tắc đồng điểm: ưu tiên con **sống lâu hơn** (`created_at ASC`), sau đó `id ASC`.
  - **Thanh dưới đáy:**
    - Nút **Cho ăn** (hiện đếm ngược `60s`, số lần cộng điểm còn lại `42/60`, thanh thời gian no `11h 45m`).
    - Nút **Về cá của tôi** + công tắc **Bám theo cá (Follow)** để camera tự đi theo cá mình trên màn hình điện thoại nhỏ.
    - Nút **Mã khôi phục** (mở popup copy mã hoặc nhập mã từ máy khác).

---

## 7. Kiến Trúc Kỹ Thuật, Chịu Tải & Chi Phí Deploy (V1)

Ưu tiên **đơn giản, 1 ngôn ngữ xuyên suốt (TypeScript), chạy mượt 1.000 cá / 1.000 người xem đồng thời trên 1 máy chủ nhỏ và tối ưu chi phí tối đa**:

### 7.1. Tech Stack (Cấu trúc chuẩn Nexus Kit: `src/shared/` • `src/server/` • `src/client/`)
- **Frontend (`src/client/`):** TypeScript + Vite + Preact (~4KB cho HUD/Modals) + **HTML5 Canvas 2D**
  - **Render & Bảo mật:** Toàn bộ cá, tên cá và cảnh quan vẽ trên Canvas 2D — **triệt tiêu hoàn toàn nguy cơ Stored XSS** từ các ký tự `< > / " '`.
  - **Tối ưu 60fps & VRAM trên Mobile Safari:** Lazy sprite cache theo viewport (key gồm `id, tier, dir, hasShield`) với giới hạn **LRU 250 sprite** và xóa ngay khi cá chết, tránh tràn VRAM trên iOS.
- **Backend (`src/server/`):** Node.js 22 + TypeScript + Fastify (`@fastify/static`, `@fastify/cors`, `@fastify/rate-limit`) + WebSocket (`ws`) + **SQLite (chế độ WAL)**
  - **Mô phỏng tập trung trên server (Server-authoritative):** Dùng **Spatial Hash Grid** (`cellSize = 300px`, multi-cell AABB) để kiểm tra va chạm 1.000 cá trong Giờ đi săn ở độ phức tạp gần `O(N)` (~1–2 ms/tick).
  - **Lưu trữ bền vững (`0 đ` hạ tầng DB):** Trạng thái nóng nằm trên RAM; gom batch transaction SQLite (WAL) theo tick chiến đấu và snapshot định kỳ 30s (ngoài tick đi săn); lưu `last_heartbeat_at` để tự bù thời gian downtime nếu server bảo trì/restart (không giết đói oan cá).
- **Thư viện dùng chung (`src/shared/`):** Pure TS không phụ thuộc Node/DOM — dùng chung 100% hằng số 6 bậc tiến hóa, strict 32-char ASCII whitelist, hàm chuẩn hóa/cắt viền/lật gương 5×10, lọc tên cá (chặn Zalgo/RTL/URL), công thức hitbox và bộ mã hóa/giải mã gói tin binary 12 byte/cá.

### 7.2. Tối Ưu Băng Thông & Chịu Tải
- **Snapshot ban đầu 1 lần:** Khi kết nối, tải danh sách cá đang sống (~25–35 KB sau nén) kèm `serverNow`.
- **Binary Batching + Re-steer lệch pha + Nội suy Client:** Server **không** gửi tọa độ mỗi frame; chỉ gửi gói **binary 12 byte/cá** (`uint32 id`, `uint16 x*10`, `uint16 y*10`, `int16 vx*10`, `int16 vy*10`) khi cá đổi hướng (lệch pha 6–10s lúc thường; **1.5–2.5s** lúc Giờ đi săn), bật tường hoặc va chạm — giữ băng thông Giờ đi săn ở mức ~6 KB/s/viewer (tổng < 1 TB/tháng ngay cả khi đông). Serialize **1 Buffer duy nhất** mỗi tick.
- **Tiết kiệm 70–80% băng thông bằng Page Visibility API:** Khi người chơi chuyển tab hoặc khóa màn hình điện thoại, client gửi `pause` để ngừng nhận luồng vị trí (vẫn giữ heartbeat 30s để không bị Cloudflare ngắt sau 100s idle); khi quay lại gửi `resume` (có rate-limit chống DoS) để đồng bộ snapshot.

### 7.3. Phương Án Deploy Tối Ưu Chi Phí (`asciifishtank.online` — Same-Origin)
- **Giai đoạn code & test local:** `0 đ` (chạy 100% trên máy local bằng Node.js + Vite + SQLite).
- **Giai đoạn Public thực tế (Gọn 1 nơi duy nhất):**
  - **DNS & Chống DDoS:** Trỏ tên miền `asciifishtank.online` qua **Cloudflare (Free Proxy)** — SSL `Full (Strict)` dùng **Cloudflare Origin Certificate**, ẩn IP gốc, đọc IP thật qua `CF-Connecting-IP` và khóa firewall Lightsail chỉ nhận lưu lượng từ dải IP Cloudflare.
  - **Same-Origin trên 1 máy chủ AWS Lightsail Singapore (`ap-southeast-1`):** Gói **\$7–12/tháng** (2 vCPU, 1–2 GB RAM, **2–3 TB băng thông/tháng**) chạy bằng AWS Free Plan credits. Container Docker (`node:22-slim`) + **Caddy** phục vụ chung cả file tĩnh Frontend (`/assets/*` gắn `Cache-Control: public, max-age=31536000, immutable` để Cloudflare Free tự cache miễn phí ở edge; `index.html` gắn `no-cache`) lẫn REST API & WebSocket trên cùng domain `https://asciifishtank.online`.
  - **Không dùng:** RDS, ElastiCache, NAT Gateway, ALB hay Serverless WebSocket tính tiền theo message.
  - **Backup & Di chuyển linh hoạt:** Backup an toàn bằng lệnh SQLite online (`VACUUM INTO`), dễ dàng mang nguyên 1 file SQLite chuyển sang bất kỳ VPS nào trong 5 phút.

---

## 8. Ngoài Phạm Vi V1 (Cố Tình Để Dành Cho V2+)

- Đăng ký tài khoản / đăng nhập email, mật khẩu, OAuth.
- Chat toàn server hoặc gửi biểu cảm tương tác giữa người chơi.
- Cửa hàng vật phẩm, tiền ảo, nạp tiền.
- Giao diện danh sách chọn nhiều server (V1 chỉ chạy `server-1` thử nghiệm).
- Tự do điều khiển hướng bơi của cá bằng tay trong Giờ đi săn.
- Cho phép gõ chữ cái, số hoặc emoji lên thân cá.
