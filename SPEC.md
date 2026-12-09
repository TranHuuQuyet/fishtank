# Spec: ASCII FishTank — `asciifishtank.online` (V1 — Single Test Server)

> **Tham chiếu thiết kế gameplay:** [docs/GAME_DESIGN.md](docs/GAME_DESIGN.md)  
> **Hiến pháp kỹ thuật Nexus Kit:** [.specify/constitution.md](.specify/constitution.md)  
> **Trạng thái:** Approved v1.1 (đã vá toàn bộ lỗi phản biện sâu vòng 2; từng đợt code triển khai qua spec duyệt hash trong `.specify/tasks/`).

---

## 1. Objective

Xây dựng bản V1 hoàn chỉnh, sẵn sàng chạy local và deploy public tại **`asciifishtank.online`** — một web game bể cá ASCII realtime chạy mượt trên cả PC và Mobile, hỗ trợ tối đa **1.000 cá sống đồng thời** trong **1 server thử nghiệm (`server-1`)** (kiến trúc gắn sẵn `serverId` để scale ngang sang nhiều server ở V2).

### Yêu cầu chức năng cốt lõi
1. **Chơi ngay không cần đăng ký:** Mở web thấy ngay bể cá sống động (hoặc chế độ Spectator nếu bể đạt `1.000/1.000`). Tạo cá xong trình duyệt lưu `playerToken` (`localStorage` + nhắc copy Mã khôi phục, cảnh báo thêm cho Safari iOS & in-app browser Zalo/FB/TikTok). Mỗi người tối đa **1 cá sống/server** (`409 ALREADY_HAS_FISH` nếu token đang có cá sống).
2. **Tạo cá ASCII 5×10:** Khung tối đa 5 dòng × 10 cột, tối thiểu **3 ký tự thực**, dùng **chính xác 32 ký tự đặc biệt ASCII + dấu cách** (`!@#$%^&*()_-+=~<>[]{}|/\:;.,'"` + `` ` `` + `?`), cấm tuyệt đối chữ/số/emoji/Unicode/Zalgo/zero-width/RTL. Có mũi tên hướng dẫn `"Đầu / Miệng →"`, tự lật gương trái/phải (`<↔>`, `(↔)`, `[↔]`, `{↔}`, `/↔\`, `` `↔' ``), auto-trim, nút **"Tự ghép / Ngẫu nhiên"** và bàn phím ký tự bấm chạm cho mobile. Tên cá 1–16 code points (NFC, lọc URL/từ nhạy cảm/Zalgo/zero-width/RTL).
3. **Nuôi & Tiến hóa:** Cooldown cho ăn **60 giây** kiểm tra nguyên tử (cá mới tạo cho ăn được **ngay lập tức** vì tách riêng `last_fed_at` nullable và `hunger_updated_at`). **60 lần đầu/ngày** (reset 00:00 UTC+7) cộng `+1` điểm & hồi đầy no 12h; từ lần 61 vẫn hồi đầy no 12h nhưng `+0` điểm. Quá **12 tiếng** không ăn cá chết (tự cộng bù downtime khi server bảo trì/restart). Kích thước (`12px → 46px`), màu sắc và hệ số tốc độ tiến hóa qua **6 bậc rời rạc**.
4. **Giờ đi săn (5 phút đầu mỗi giờ chẵn UTC+7):** Tốc độ bơi tăng `+25%`, cá re-steer lệch pha mỗi `1.5–2.5s` hướng nhẹ về vùng săn bán kính `R(N) = clamp(450 + sqrt(N)*35, 500, 1600)`. Khiên tân thủ hết vĩnh viễn (`shield_broken = 1`) khi đủ **2 tiếng HOẶC đạt 20 điểm** (không bao giờ bật lại khi bị cắn tụt điểm). Lớn ăn chết nhỏ (`bonus = pts_B < 5 ? 0 : min(floor(pts_B * 0.25), 50)`). Hai con bằng điểm: nửa đầu đâm nửa sau thân `-2` điểm (rơi `≤ 0` chết `'bitten'`, kẻ cắn nhận `+1` nếu nạn nhân có `≥ 5` điểm trước cú cắn); trực diện/mơ hồ hòa bật ra; miễn va chạm cặp **2 giây (i-frames)**.
5. **Báo tử (Death Log) & BXH Top 10:** Lưu `peak_points` + `token_hash` + `recovery_hash` trong `death_logs` (dọn sau 30 ngày) để cả thiết bị cũ lẫn thiết bị nhập Mã khôi phục đều xem được lý do chết. BXH Top 10 live (tie-breaker: `points DESC, created_at ASC, id ASC`), bấm cá Top bay camera tới xem (bỏ qua gọn nếu cá vừa chết).
6. **Bể 2D Pan/Zoom & Cảnh quan ASCII:** Nền tối retro đại dương, cảnh quan ASCII động (sóng, cát, san hô, rương, rong biển, bọt khí), hạt thức ăn, hiệu ứng `*!`, pan/zoom mượt (`touch-action: none`), nút **Về cá của tôi** + **Follow**.

---

## 2. Tech Stack & Approved Dependencies

Dự án TypeScript ESM **đơn gói gọn nhẹ** dưới `src/` (khớp 100% quy chuẩn Nexus Kit, không cần overhead đa workspace):

- **Runtime:** Node.js `v22.x` + npm `v10.x`
- **Language:** TypeScript `^5.8` (`strict: true`, `noUncheckedIndexedAccess: true`, cấm `any`)
- **Backend (`src/server/`):** `fastify ^5`, `@fastify/cors`, `@fastify/rate-limit`, `@fastify/static ^11`, `ws ^8`, `better-sqlite3 ^11` (WAL mode), `zod ^4`
- **Frontend (`src/client/`):** `vite ^6`, `preact ^10`, `@preact/preset-vite`, HTML5 Canvas 2D
- **Shared (`src/shared/`):** Pure TypeScript (0 import Node/DOM)
- **Dev & Test Tooling:** `tsx`, `concurrently`, `vitest ^3`, `@vitest/coverage-v8`, `eslint ^9`, `@eslint/js`, `typescript-eslint`, `prettier ^3`, `@types/node`, `@types/ws`, `@types/better-sqlite3`
- **Production Infra:** Docker (`node:22-slim` glibc multi-stage), **Caddy** + **Cloudflare Origin Certificate** (`SSL Full (Strict)`), Same-Origin trên AWS Lightsail Singapore sau Cloudflare Free Proxy.

---

## 3. Commands

```bash
# Cài dependencies
npm install

# Chạy dev song song server (tsx watch) + client (Vite HMR + proxy /api & /ws)
npm run dev

# Build production (server TS → dist/server + client Vite → dist/client)
npm run build

# Kiểm tra TypeScript (server + client + shared + tests)
npm run typecheck

# Chạy toàn bộ test Vitest
npm test
npm test -- --coverage

# Lint & format
npm run lint
npm run lint -- --fix

# Benchmark 1.000 cá trong Giờ đi săn (yêu cầu p99 < 5ms/tick)
npm run bench:sim

# Chạy production server đã build (phục vụ chung cả dist/client, REST & WS)
npm start
```

---

## 4. Project Structure

```text
fishtank/
├── docs/
│   ├── GAME_DESIGN.md              # Thiết kế gameplay đã duyệt
│   └── DEPLOY_AWS.md               # Hướng dẫn deploy AWS Lightsail + Cloudflare + backup WAL
├── SPEC.md                         # Đặc tả kỹ thuật tổng thể này
├── package.json                    # Scripts & dependencies (single package)
├── tsconfig.json                   # TypeScript strict (shared + server + tests)
├── tsconfig.client.json            # TypeScript strict riêng cho DOM/Preact (src/client)
├── vite.config.ts                  # Vite root='src/client', outDir='../../dist/client', proxy /api & /ws
├── vitest.config.ts                # Cấu hình Vitest
├── eslint.config.js                # ESLint flat config (cấm Node/DOM trong src/shared)
├── Dockerfile                      # Multi-stage node:22-slim glibc, non-root user
├── docker-compose.yml              # App + Caddy + persistent volume /data
├── deploy/
│   └── Caddyfile                   # Same-Origin TLS (Cloudflare Origin Cert) + WSS
├── src/
│   ├── shared/                     # Pure TS dùng chung FE & BE
│   │   ├── constants.ts            # 32-char whitelist, 6 tiers, world/hitbox/physics constants
│   │   ├── types.ts                # Domain models, REST DTOs, WS JSON events
│   │   ├── ascii.ts                # Validate 5x10, auto-trim, mirror, generator mẫu/ngẫu nhiên
│   │   ├── nameFilter.ts           # NFC, 1–16 code points, chặn URL/Zalgo/RTL/zero-width
│   │   ├── protocol.ts             # 12-byte binary codec (uint32 id, uint16 x*10/y*10, int16 vx*10/vy*10)
│   │   └── index.ts
│   ├── server/                     # Authoritative Game Server + HTTP + SQLite
│   │   ├── config.ts               # Env vars (PORT, SERVER_ID, DB_PATH, TRUST_CF_HEADER, DEV_MODE)
│   │   ├── db/
│   │   │   ├── schema.sql          # Bảng fish, death_logs, server_meta (WAL)
│   │   │   └── repository.ts       # SQLite WAL, SHA-256 hash, batched transactions, downtime grace
│   │   ├── sim/
│   │   │   ├── schedule.ts         # Lịch giờ chẵn UTC+7 (5 phút) + DEV_MODE override
│   │   │   ├── spatialGrid.ts      # Spatial Hash Grid (cellSize=300, multi-cell AABB, pair dedup)
│   │   │   ├── combat.ts           # Khiên 1 chiều, lớn ăn nhỏ, đầu-đâm-thân -2đ, i-frames 2s
│   │   │   └── world.ts            # Authoritative 4000x2400 world, staggered re-steer, starvation, Top 10
│   │   ├── net/
│   │   │   ├── httpRoutes.ts       # Đủ 7 REST APIs + dev routes + Zod + CF-Connecting-IP rate limit
│   │   │   └── wsHub.ts            # 1-Buffer broadcast, maxPayload 4KB, pause/resume, 30s heartbeat
│   │   ├── bench/
│   │   │   └── simBench.ts         # Benchmark 1.000 cá trong Giờ đi săn
│   │   └── index.ts                # Entrypoint + static dist/client serving + graceful shutdown
│   └── client/                     # Web App (Vite + Preact + HTML5 Canvas 2D)
│       ├── index.html
│       ├── main.tsx
│       ├── net/
│       │   ├── apiClient.ts        # REST client + localStorage token + in-app browser detector
│       │   └── wsClient.ts         # Auto-reconnect (jitter ±30%) + Page Visibility pause/resume + clock sync
│       ├── render/
│       │   ├── camera.ts           # 2D pan/zoom, pinch-to-zoom, clamp, Follow mode
│       │   ├── spriteCache.ts      # Lazy viewport cache (id,tier,dir,hasShield), LRU 250, evict on death
│       │   ├── scenery.ts          # Cảnh quan ASCII: sóng, cát, san hô, rương, rong biển, bọt khí
│       │   └── tankCanvas.ts       # 60fps interpolation, frustum culling, boundary clamp, *! FX
│       ├── ui/
│       │   ├── App.tsx
│       │   ├── FishCreatorModal.tsx # Lưới 5x10, mũi tên "Đầu →", bảng phím 32 ký tự chạm mobile, Tự ghép
│       │   ├── HudOverlay.tsx      # Nhãn server, đếm ngược săn, Cho ăn 60s/12h/60đ, Follow, Top 10
│       │   ├── RecoveryModal.tsx   # Copy/nhập/xoay Mã khôi phục + cảnh báo iOS/in-app browser
│       │   └── DeathLogModal.tsx   # Báo tử (peak_points, nguyên nhân, giờ chết) + Tạo cá mới
│       └── styles/
│           └── main.css
└── tests/
    ├── shared/                     # ascii, nameFilter, tiers, protocol round-trip
    ├── server/                     # repository, combat, world, api + ws integration
    └── client/                     # camera, spriteCache LRU, interpolation
```

---

## 5. Exact Data Model, Physics Constants, API & Wire Protocol

### 5.1. SQLite Schema (`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;`)

- **`fish`** (cá đang sống):
  - `id INTEGER PRIMARY KEY AUTOINCREMENT` (`uint32` trong binary protocol)
  - `server_id TEXT NOT NULL DEFAULT 'server-1'`
  - `token_hash TEXT NOT NULL UNIQUE` (SHA-256 hex)
  - `recovery_hash TEXT NOT NULL UNIQUE` (SHA-256 hex của mã đã chuẩn hóa)
  - `name TEXT NOT NULL`
  - `ascii_grid TEXT NOT NULL` (đã auto-trim, phân cách `\n`)
  - `width_chars INTEGER NOT NULL`, `height_lines INTEGER NOT NULL`
  - `points INTEGER NOT NULL DEFAULT 0`
  - `peak_points INTEGER NOT NULL DEFAULT 0` (luôn `MAX(peak_points, points)`)
  - `shield_broken INTEGER NOT NULL DEFAULT 0` (`1` vĩnh viễn khi đạt 20 điểm hoặc đủ 2h)
  - `daily_pts_fed INTEGER NOT NULL DEFAULT 0`
  - `daily_pts_day TEXT NOT NULL` (`YYYY-MM-DD` theo UTC+7)
  - `last_fed_at INTEGER` (**NULLABLE** — `NULL` khi mới tạo để cho ăn ngay được; dùng kiểm tra cooldown 60s)
  - `hunger_updated_at INTEGER NOT NULL` (khởi tạo `= created_at`, cập nhật mỗi lần ăn; chết đói khi `now - hunger_updated_at >= 43_200_000`)
  - `created_at INTEGER NOT NULL`
  - `x REAL NOT NULL`, `y REAL NOT NULL`, `vx REAL NOT NULL`, `vy REAL NOT NULL`
- **`death_logs`** (báo tử gần nhất, dọn định kỳ bản ghi `> 30 ngày`):
  - `token_hash TEXT PRIMARY KEY`
  - `recovery_hash TEXT NOT NULL` *(có index `idx_death_logs_recovery` để khôi phục trên máy khác vẫn thấy báo tử!)*
  - `fish_name TEXT NOT NULL`
  - `peak_points INTEGER NOT NULL`
  - `lived_ms INTEGER NOT NULL`
  - `cause TEXT NOT NULL` (`'starved' | 'eaten' | 'bitten'`)
  - `killer_name TEXT`
  - `killer_tier INTEGER`
  - `died_at INTEGER NOT NULL`
  - `acknowledged INTEGER NOT NULL DEFAULT 0`
- **`server_meta`** (cơ chế grace period chống giết đói oan khi bảo trì/restart):
  - `key TEXT PRIMARY KEY` (`'last_heartbeat_at'`)
  - `value TEXT NOT NULL` (epoch ms, cập nhật mỗi 30s; khi boot nếu `downtime = now - last_heartbeat_at > 60_000`, cộng bù `downtime` vào `hunger_updated_at` của toàn bộ cá sống).

### 5.2. Physics, Hitbox & Combat Constants (Dùng chung `src/shared/constants.ts`)

- **World bounds:** `WORLD_WIDTH = 4000`, `WORLD_HEIGHT = 2400`, `WATER_TOP_Y = 80`, `FLOOR_BOTTOM_Y = 2240`, `SIDE_MARGIN = 40`.
- **Base swim speed:** `BASE_SPEED = 55` px/s (normal), nhân `tier.speedMultiplier` (`1.00, 0.95, 0.90, 0.85, 0.80, 0.75`), nhân `1.25` trong Giờ đi săn.
- **Re-steer intervals (lệch pha từng cá để giữ băng thông < 1 TB/tháng):**
  - Bình thường: `6000–10000 ms`, emit motion update khi re-steer hoặc bật tường.
  - Giờ đi săn: `1500–2500 ms`, hướng ngẫu nhiên pha trộn lực hút về tâm bể khi cá ở ngoài bán kính săn `R(N) = clamp(450 + Math.sqrt(N) * 35, 500, 1600)`; ngưỡng delta vận tốc tối thiểu `EPSILON_V = 2` px/s.
- **Hitbox formula (khớp chính xác giữa server và Canvas 2D):**
  - `CHAR_WIDTH_RATIO = 0.6`, `LINE_HEIGHT_RATIO = 1.15`
  - `minHitboxW = [28, 36, 48, 60, 76, 96]`, `minHitboxH = [16, 20, 26, 34, 42, 52]`
  - `w = Math.max(widthChars * fontSize * 0.6, minHitboxW[tierIndex])`, `h = Math.max(heightLines * fontSize * 1.15, minHitboxH[tierIndex])`.
- **Spatial Hash Grid:** `CELL_SIZE = 300` (> max Bậc 6 fish ~276px), multi-cell AABB insertion, canonical pair `(minId, maxId)`.
- **Deterministic multi-collision order:** Sắp xếp cặp ứng viên theo `(max(ptsA, ptsB) DESC, min(idA, idB) ASC, max(idA, idB) ASC)`, bỏ qua nếu 1 trong 2 cá đã chết trong tick đó.
- **Equal-size front-into-back bite rule:**
  - Hướng mặt `dirA = vxA >= 0 ? 1 : -1`, `dirB = vxB >= 0 ? 1 : -1`.
  - A cắn vào thân/đuôi B nếu: `(xB - xA) * dirA > 0` (B ở phía trước miệng A), **và** `(dirA === dirB)` (cùng chiều — A đuổi kịp cắn đuôi B) **và** `Math.abs(yB - yA) <= (hA + hB) * 0.35`. (Đối xứng cho B cắn A). Mọi góc trực diện (`dirA !== dirB`) hoặc va chạm dọc trên/dưới đều **Hòa bật ra**.
  - Đẩy bật: tách hết phần chồng lấn AABB + lật vận tốc tách nhau (`120 px/s`) + ghi `pairIframes` `2000 ms` (chặn cả cắn lẫn ăn cho cặp đó trong 2s; prune mỗi tick và xóa sạch khi hết Giờ đi săn).
  - Cắn trừ `2` điểm: nếu nạn nhân rơi về `≤ 0` → chết `'bitten'`, kẻ cắn cộng `+1` điểm nếu nạn nhân có `≥ 5` điểm trước cú cắn (ngược lại `+0`).

### 5.3. REST HTTP API (JSON + Zod Validation)

Mã lỗi chuẩn: `INVALID_INPUT`, `TANK_FULL`, `ALREADY_HAS_FISH`, `UNAUTHORIZED`, `FEED_COOLDOWN`, `NOT_FOUND`, `RATE_LIMITED`.

| Method & Path | Input | Output / Behavior | Bảo vệ |
|---|---|---|---|
| `GET /api/health` | — | `{ ok, serverId, fishCount, maxFish, onlineViewers, isHunting, serverNow }` | Public |
| `GET /api/me` | Header `X-Player-Token` | `{ fish: FishSelf \| null, deathLog: DeathLog \| null, serverNow }` | Token auth |
| `POST /api/fish` | `{ name: string, grid: string }` (chuẩn hóa `\r\n` → `\n`) + optional `X-Player-Token` | Kiểm tra token chưa có cá sống (`409 ALREADY_HAS_FISH`) và `fishCount < 1000` (`409 TANK_FULL`). Trả `{ fish, playerToken, recoveryCode }` (`FISH-XXXX-XXXX-XXXX`, 12 ký tự Crockford Base32 = 60-bit entropy). Tự ack death log cũ nếu có. | **15 req / IP / giờ** |
| `POST /api/fish/feed` | Header `X-Player-Token` | Kiểm tra atomic (`lastFedAt === null \|\| now - lastFedAt >= 60_000`). Trả `{ fish, pointsAdded, cooldownEndsAt }` hoặc `429 FEED_COOLDOWN` kèm `retryAfterMs`. | Token auth |
| `POST /api/recover` | `{ recoveryCode: string }` (bỏ khoảng trắng/dấu `-`, uppercase) | Tìm trong `fish` (xoay `token_hash` mới, thu hồi token cũ ngay trong 1 transaction → trả `{ fish, playerToken, deathLog: null }`); nếu không thấy cá sống thì tìm trong `death_logs` theo `recovery_hash` → trả `{ fish: null, playerToken: null, deathLog }`. | **5 req / IP / 15 phút** |
| `POST /api/recover/rotate` | Header `X-Player-Token` | Sinh `recoveryCode` mới, cập nhật `recovery_hash`, trả `{ recoveryCode }`. | Token auth, **5 req / IP / 15 phút** |
| `POST /api/death-log/ack` | Header `X-Player-Token` | Đánh dấu `acknowledged = 1`. | Token auth |
| `POST /api/dev/seed` & `/api/dev/hunt` | `{ count }` / `{ active, durationSec? }` | Chỉ đăng ký khi `DEV_MODE=true` (trả `404` ở production). | Dev only |

### 5.4. WebSocket Protocol (`/ws`) & DoS Hardening

- **Server limits:** `maxPayload: 4096` (4 KB), `perMessageDeflate: false`, tối đa `2000` kết nối toàn server & `20` kết nối/IP, server gửi `ws.ping()` mỗi **30 giây** (sống tốt dưới 100s idle timeout của Cloudflare kể cả khi tab `paused`; cắt socket nếu không `pong` sau 2 chu kỳ), bỏ qua binary frame nếu `ws.bufferedAmount > 65536`.
- **Client → Server (JSON):**
  - `{"t":"pause"}` — đánh dấu socket ngủ (ngừng gửi binary motion ticks, vẫn giữ heartbeat 30s).
  - `{"t":"resume"}` — rate-limit **tối đa 1 lần / 3 giây / socket** (chống amplification DoS); gửi lại 1 gói `snapshot`.
  - `{"t":"ping","clientSentAt":<epochMs>}` → server trả `{"t":"pong","clientSentAt":<epochMs>,"serverNow":<epochMs>}` (tính chuẩn RTT/2 offset).
- **Server → Client (JSON sự kiện):**
  - `snapshot`: `{ t:"snapshot", serverId, serverNow, world:{w,h,waterTop,floorBottom}, hunt:{isHunting,nextHuntAt,huntEndsAt}, fish:[FishCompactTuple...], leaderboard:[LeaderboardEntry...] }` (mỗi `FishCompactTuple` có đủ `id, name, asciiGrid, points, createdAt, shieldBroken, x, y, vx, vy`).
  - `spawn`, `feed`, `bite`, `eat`, `die`, `hunt_state`, `leaderboard`.
- **Server → Client (Binary `MOTION_BATCH` — 5Hz thường / 10Hz săn, 1 Buffer duy nhất/tick):**
  - Header **7 bytes** (Little-Endian): `uint8 opcode (0x01)` + `uint16 count` + `uint32 serverUptimeMs` (relative ms từ lúc boot, modulo `2^32`).
  - Mỗi cá (**12 bytes**):
    - `uint32 fishId`
    - `uint16 x_q` (`clamp(Math.round(x * 10), 0, 40000)` → độ chính xác `0.1px`)
    - `uint16 y_q` (`clamp(Math.round(y * 10), 0, 24000)` → độ chính xác `0.1px`)
    - `int16 vx_q` (`clamp(Math.round(vx * 10), -32767, 32767)` → độ chính xác `0.1px/s`)
    - `int16 vy_q` (`clamp(Math.round(vy * 10), -32767, 32767)` → độ chính xác `0.1px/s`)
  - Client validate `byteLength === 7 + count * 12` và `opcode === 0x01`.

---

## 6. Code Style & Boundaries

- Tuân thủ tuyệt đối [.specify/constitution.md](.specify/constitution.md): `strict: true`, `noUncheckedIndexedAccess: true`, cấm `any`, `src/shared/` 0 import Node/DOM, hàm luật chơi thuần túy nhận `nowMs`.
- **Always:** Server-authoritative; Canvas 2D cho cá/tên (0 `innerHTML`); chạy `npm run typecheck && npm run lint && npm test` sau mỗi task; chỉ code khi spec tương ứng trong `.specify/tasks/` đã được duyệt (`--verify-spec`).
- **Ask first:** Thay đổi hằng số cân bằng cốt lõi, thêm dependency ngoài `constitution.md`, đổi schema SQLite sau khi có dữ liệu thật.
- **Never:** Commit secrets/file `.env*`/file `.sqlite*`; thêm tính năng ngoài V1; bỏ qua test fail hoặc dùng `@ts-ignore`/`any`.

---

## 7. Success Criteria (Tiêu Chí Nghiệm Thu V1)

1. **Vòng lặp lõi end-to-end:** Tạo cá 5×10 (hoặc Tự ghép) → cho ăn **ngay lập tức lần đầu** (không bị chặn 60s) → chặn ăn lần 2 trong 60s → tải lại trang giữ đúng cá → nhập Mã khôi phục ở máy khác thu hồi token cũ thành công; nếu cá đã chết offline, nhập Mã khôi phục vẫn hiện đúng Death Log kèm `peak_points`.
2. **Giờ đi săn & Chống exploit chuẩn xác:** Kích hoạt đúng khung giờ chẵn UTC+7 (5 phút) + dev-mode test nhanh; khiên vỡ 1 chiều (`shield_broken = 1`, không bật lại khi bị cắn tụt điểm); lớn ăn nhỏ chống alt-feeding; bằng điểm đầu-đâm-thân `-2` điểm + i-frames 2s + trực diện hòa.
3. **Chịu tải & Băng thông:** Benchmark 1.000 cá trong Giờ đi săn đạt **p99 < 5ms/tick**; binary 12 byte/cá với re-steer lệch pha; Page Visibility `pause` giữ sống qua heartbeat 30s và rate-limit `resume`.
4. **Desktop & Mobile mượt, không tràn VRAM:** `390×844` vẽ 5×10 bằng bảng phím 32 ký tự chạm thoải mái; `SpriteCache` lazy + LRU 250 + evict khi chết; 0 lỗi console, 0 XSS kể cả khi tên/cá chứa `<script>`, Zalgo, `\u202E`.
5. **Production Same-Origin sẵn sàng cho `asciifishtank.online`:** `npm run build && npm start` phục vụ trọn gói (`/assets/*` `immutable`, `index.html` `no-cache`); Docker `node:22-slim` non-root + Caddy Cloudflare Origin Cert + `DEPLOY_AWS.md` có hướng dẫn backup SQLite WAL online (`VACUUM INTO`).
