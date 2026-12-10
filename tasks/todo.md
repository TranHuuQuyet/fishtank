# Task Checklist: ASCII FishTank (`asciifishtank.online` — V1)

> Kế hoạch tổng thể: [tasks/plan.md](plan.md) • Đặc tả kỹ thuật: [SPEC.md](../SPEC.md) • Quy trình Nexus Kit: `.specify/tasks/`

---

## Phase 1 — Spec `001-foundation-and-shared-spec.md`

### Task 1: Bootstrap Project, Vite/TS Config & Tooling
**Description:** Khởi tạo dự án TypeScript ESM đơn gói (`package.json`, `tsconfig.json`, `tsconfig.client.json`, `vite.config.ts` với dev proxy `/api` & `/ws`, `vitest.config.ts`, `eslint.config.js` cấm Node/DOM trong `src/shared/`), tạo entrypoint rỗng sạch cho server & client để toàn bộ lệnh gốc chạy xanh từ đầu.

**Acceptance criteria:**
- [x] `npm install` cài đúng các dependency đã phê duyệt trong `.specify/constitution.md`.
- [x] `vite.config.ts` đặt `root: 'src/client'`, `outDir: '../../dist/client'` và proxy `/api` + `/ws` sang `http://localhost:3000`.
- [x] `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` chạy thành công.

**Verification:** `npm run typecheck && npm run lint && npm test && npm run build`  
**Dependencies:** None  
**Files likely touched:** `package.json`, `tsconfig.json`, `tsconfig.client.json`, `vite.config.ts`, `eslint.config.js`  
**Estimated scope:** Medium (5 files)

### Task 2: Shared Constants, 6 Tiers, ASCII 5×10 (32 chars) & Name Filter
**Description:** Hiện thực toàn bộ hằng số game/vật lý/hitbox, 6 bậc tiến hóa, bộ lọc strict **32 ký tự đặc biệt ASCII + dấu cách** (lưới tối đa 5×10, tối thiểu 3 ký tự thực, auto-trim), hàm lật gương trái/phải (`normalizeAsciiGrid` → `mirrorAsciiLines`), trình sinh "Tự ghép / Ngẫu nhiên", và bộ lọc tên cá (NFC, 1–16 code points, chặn URL/từ nhạy cảm/Zalgo/zero-width/RTL).

**Acceptance criteria:**
- [x] Chấp nhận đúng 32 ký tự đặc biệt (`!@#$%^&*()_-+=~<>[]{}|/\:;.,'"` + `` ` `` + `?`) + dấu cách; reject chữ, số, emoji, Zalgo, zero-width, RTL, và lưới `< 3` ký tự thực.
- [x] `mirrorAsciiLines` giữ đúng chiều rộng chuẩn sau `normalizeAsciiGrid` và đảo chính xác 6 cặp `<↔>`, `(↔)`, `[↔]`, `{↔}`, `/↔\`, `` `↔' ``.
- [x] `validateFishName` chặn URL, Zalgo (> 2 combining marks), zero-width, `\u202E` và tên ngoài `1..16` code points.
- [x] `computeFishHitbox` và `getTierForPoints` khớp công thức `SPEC.md` §5.2.

**Verification:** `npm test -- tests/shared/ascii.test.ts` & `npm run typecheck`  
**Dependencies:** Task 1  
**Files likely touched:** `src/shared/constants.ts`, `src/shared/types.ts`, `src/shared/ascii.ts`, `src/shared/nameFilter.ts`, `tests/shared/ascii.test.ts`  
**Estimated scope:** Medium (5 files)

### Task 3: Shared Wire Protocol & 12-Byte Binary Codec
**Description:** Định nghĩa đầy đủ kiểu JSON cho REST/WS và hiện thực codec binary `MOTION_BATCH` (header 7 bytes gồm `uint8 opcode`, `uint16 count`, `uint32 serverUptimeMs`; mỗi cá 12 bytes gồm `uint32 id`, `uint16 x*10`, `uint16 y*10`, `int16 vx*10`, `int16 vy*10` có clamp chống wrap và kiểm tra `byteLength` nghiêm ngặt).

**Acceptance criteria:**
- [x] Round-trip encode → decode sai số vị trí `≤ 0.1px`, sai số vận tốc `≤ 0.1px/s`, không tràn số khi tọa độ/vận tốc vượt biên (clamp sạch).
- [x] Gói 100 cá đúng `7 + 100 * 12 = 1207` bytes; decode reject buffer sai `byteLength` hoặc `opcode` lạ.
- [x] Export đầy đủ types cho `snapshot` (kèm `serverNow`), `ping/pong` (kèm `clientSentAt`), và các sự kiện game.

**Verification:** `npm test -- tests/shared/protocol.test.ts` & `npm run typecheck`  
**Dependencies:** Task 2  
**Files likely touched:** `src/shared/protocol.ts`, `src/shared/index.ts`, `tests/shared/protocol.test.ts`  
**Estimated scope:** Small (3 files)

### Checkpoint 1: Foundation Verified
- [x] `npm run typecheck && npm run lint && npm test` xanh 100%

---

## Phase 2 — Spec `002-server-sim-and-net-spec.md`

### Task 4: SQLite WAL Repository, Atomic Ops & Downtime Grace
**Description:** Cấu hình biến môi trường (`config.ts`) và tầng lưu trữ SQLite WAL (`schema.sql`, `repository.ts`): tách `last_fed_at` (nullable) & `hunger_updated_at`, thêm `peak_points`, `shield_broken`, `death_logs.recovery_hash` (có index + dọn bản ghi > 30 ngày), `server_meta.last_heartbeat_at` (bù thời gian downtime khi restart), SHA-256 cho token/recovery (Crockford Base32 12 ký tự = 60-bit), và batch transaction.

**Acceptance criteria:**
- [x] Cá mới tạo có `last_fed_at = NULL`, `hunger_updated_at = created_at`, `peak_points = 0`, `shield_broken = 0`.
- [x] Khôi phục bằng `recoveryCode` xoay vòng `token_hash` trong 1 transaction; nếu cá đã chết vẫn tìm ra `death_logs` qua `recovery_hash`.
- [x] Khởi động lại DB sau downtime `> 60s` tự cộng bù downtime vào `hunger_updated_at` của cá sống.

**Verification:** `npm test -- tests/server/repository.test.ts`  
**Dependencies:** Task 3  
**Files likely touched:** `src/server/config.ts`, `src/server/db/schema.sql`, `src/server/db/repository.ts`, `tests/server/repository.test.ts`  
**Estimated scope:** Medium (4 files)

### Task 5: Hunting Schedule, Spatial Hash Grid & Combat Engine
**Description:** Hiện thực lịch Giờ đi săn UTC+7 (5 phút đầu mỗi giờ chẵn + `DEV_MODE` override), Spatial Hash Grid (`cellSize = 300`, multi-cell AABB + canonical pair dedup), và động cơ chiến đấu xác định: khiên 1 chiều (`shield_broken = 1`), thứ tự đa va chạm xác định, lớn ăn nhỏ (`< 5` điểm = `+0`), bằng điểm đầu-đâm-nửa-sau-thân `-2` điểm (rơi `≤ 0` chết `'bitten'`), trực diện/mơ hồ hòa bật ra, và i-frames 2 giây có prune.

**Acceptance criteria:**
- [x] Spatial Grid khớp 100% cặp va chạm với brute-force trên 200 cá nhiều kích cỡ (kể cả Bậc 6 `~276px`).
- [x] Khiên tân thủ không bao giờ bật lại sau khi `shield_broken = 1` dù cá bị cắn tụt xuống `< 20` điểm.
- [x] 3+ cá đụng cùng 1 tick xử lý xác định và bỏ qua cá đã chết trong tick; i-frames 2s chặn trừ điểm lặp và tự dọn bộ nhớ.

**Verification:** `npm test -- tests/server/combat.test.ts`  
**Dependencies:** Task 3  
**Files likely touched:** `src/server/sim/schedule.ts`, `src/server/sim/spatialGrid.ts`, `src/server/sim/combat.ts`, `tests/server/combat.test.ts`  
**Estimated scope:** Medium (4 files)

### Task 6: In-Memory Tank World, 1,000-Fish Sim & Benchmark
**Description:** Xây dựng `TankWorld` authoritative (`4000×2400`, vùng nước `80..2240`): giới hạn 1.000 cá (`TANK_FULL`), AI re-steer lệch pha (`6–10s` thường; `1.5–2.5s` lúc săn với bán kính hút `R(N)` & ngưỡng delta `2 px/s`), emit ngay khi bật tường, cho ăn atomic (ăn lần đầu ngay lập tức, cooldown 60s, 60 điểm/ngày UTC+7), quét chết đói 12h, BXH Top 10 (`points DESC, created_at ASC, id ASC`), gom 1 SQLite transaction/tick và script benchmark 1.000 cá.

**Acceptance criteria:**
- [x] Cá mới tạo cho ăn lần đầu thành công ngay; lần 2 trong 60s bị `FEED_COOLDOWN`; lần 61 trong ngày UTC+7 hồi no nhưng `+0` điểm.
- [x] `npm run bench:sim` mô phỏng 1.000 cá trong Giờ đi săn đạt **p99 < 5ms/tick**.
- [x] Lượng motion update trung bình trong Giờ đi săn giữ ở mức lệch pha (~50–70 cá/tick @ 10Hz, không phải 1.000 cá/tick).

**Verification:** `npm test -- tests/server/world.test.ts` & `npm run bench:sim`  
**Dependencies:** Task 4, Task 5  
**Files likely touched:** `src/server/sim/world.ts`, `src/server/bench/simBench.ts`, `tests/server/world.test.ts`  
**Estimated scope:** Medium (3 files)

### Task 7: Fastify REST API, Hardened WS Hub & Page Visibility
**Description:** Hiện thực đủ 7 REST routes + dev routes (`DEV_MODE=true`), Zod validation, `trustProxy` + `CF-Connecting-IP` rate limit (`15/h` tạo cá, `5/15m` recover/rotate), `WsHub` tối ưu 1-Buffer binary broadcast (5Hz/10Hz), hardening WS (`maxPayload: 4096`, `perMessageDeflate: false`, max 2000 global / 20 IP, `resume` 1 req/3s, backpressure `bufferedAmount`, `ws.ping()` 30s giữ tab `paused` sống qua Cloudflare 100s), và graceful shutdown flush SQLite.

**Acceptance criteria:**
- [x] Đủ 7 API + trả `409 ALREADY_HAS_FISH` / `409 TANK_FULL` / `429 FEED_COOLDOWN` đúng hợp đồng; dev routes trả `404` khi `DEV_MODE` tắt.
- [x] `pause` ngừng gửi binary nhưng vẫn giữ sống kết nối qua heartbeat; `resume` bị rate-limit khi spam và trả `snapshot` kèm `serverNow`.
- [x] `ping` trả `pong` kèm `clientSentAt` & `serverNow`.

**Verification:** `npm test -- tests/server/api.test.ts` & `npm run typecheck`  
**Dependencies:** Task 6  
**Files likely touched:** `src/server/net/httpRoutes.ts`, `src/server/net/wsHub.ts`, `src/server/index.ts`, `tests/server/api.test.ts`  
**Estimated scope:** Medium (4 files)

### Checkpoint 2: Backend & 1,000-Fish Load Verified
- [x] Toàn bộ test `shared` + `server` xanh 100%
- [x] `npm run bench:sim` đạt `p99 < 5ms/tick` với 1.000 cá

---

## Phase 3 — Spec `003-client-canvas-and-ui-spec.md`

### Task 8: Client API/WS (Jitter + Clock Sync), Camera & LRU SpriteCache
**Description:** Xây dựng tầng mạng client (`apiClient.ts` lưu token `localStorage` + nhận diện Safari iOS / in-app browser, `wsClient.ts` tự reconnect với exponential backoff + random jitter ±30%, đồng bộ offset đồng hồ bằng RTT/2, tự gửi `pause`/`resume` theo `visibilitychange`), `Camera2D` (pan/zoom/pinch-to-zoom/Follow), và `SpriteCache` lazy viewport + key `(id, tier, dir, hasShield)` + giới hạn **LRU 250** + evict khi cá chết.

**Acceptance criteria:**
- [x] `SpriteCache` không vượt quá 250 entries, tự cập nhật khi `hasShield` đổi từ `true → false`, và xóa ngay khi nhận sự kiện `eat`/`die`.
- [x] `wsClient` tự gửi `pause`/`resume` khi đổi visibility và xác thực strict binary framing trước khi decode.
- [x] `Camera2D` giữ đúng điểm tâm zoom và bám mượt cá mục tiêu.

**Verification:** `npm test -- tests/client/render.test.ts` & `npm run typecheck`  
**Dependencies:** Task 3, Task 7  
**Files likely touched:** `src/client/index.html`, `src/client/net/apiClient.ts`, `src/client/net/wsClient.ts`, `src/client/render/camera.ts`, `src/client/render/spriteCache.ts`  
**Estimated scope:** Medium (5 files)

### Task 9: Live 60fps Tank Canvas, Interpolation & ASCII Ocean Scenery
**Description:** Xây dựng vòng lặp render Canvas 2D 60fps (`tankCanvas.ts`) với nội suy vận tốc, clamp biên mượt, frustum culling chỉ vẽ cá trong viewport (`dpr <= 2`), cảnh quan ASCII đại dương retro (`scenery.ts`: sóng mặt nước, đáy cát đá, san hô, rương kho báu, rong biển đung đưa, bọt khí `° o O`), hạt thức ăn rơi, hiệu ứng Giờ đi săn (viền đỏ nhẹ, `*!` khi cắn/ăn) và `touch-action: none` cho mobile.

**Acceptance criteria:**
- [x] 100% cá, tên cá và cảnh quan vẽ trên Canvas 2D (0 DOM node per fish, 0 `innerHTML`).
- [x] Frustum culling hoạt động chính xác; pan 1 ngón & pinch-zoom 2 ngón không dính pull-to-refresh trên mobile.

**Verification:** `npm test -- tests/client/` & `npm run build`  
**Dependencies:** Task 8  
**Files likely touched:** `src/client/render/scenery.ts`, `src/client/render/tankCanvas.ts`, `src/client/styles/main.css`, `tests/client/render.test.ts`  
**Estimated scope:** Medium (4 files)

### Task 10: Fish Creator 5×10 (Mobile Palette), HUD, Top 10 & Modals
**Description:** Xây dựng giao diện Preact phía trên Canvas: `FishCreatorModal` (lưới 5×10, mũi tên `"Đầu / Miệng →"`, bảng phím chạm 32 ký tự đặc biệt cho mobile, xem trước lật trái/phải, nút "Tự ghép / Ngẫu nhiên", ô tên), `HudOverlay` (`asciifishtank.online • Server 1 • X/1000`, đồng hồ Giờ đi săn, nút Cho ăn 60s + thanh no 12h + `X/60` điểm ngày, nút Về cá của tôi + Follow, BXH Top 10 bấm bay camera), `RecoveryModal` (copy/nhập/xoay mã + cảnh báo iOS/in-app browser + xử lý phiên bị thu hồi `401`), `DeathLogModal` và thanh Spectator.

**Acceptance criteria:**
- [x] Mobile `390×844` tạo được cá 5×10 hoàn toàn bằng chạm bảng phím 32 ký tự mà không vỡ bố cục.
- [x] Bấm cá trong Top 10 đưa camera tới ngay (nếu cá vừa chết thì thông báo nhẹ, không crash).
- [x] Thử đặt tên `<img src=x onerror=alert(1)>` hoặc Zalgo/RTL bị chặn/hiển thị an toàn tuyệt đối (0 XSS).

**Verification:** `npm test && npm run build` + kiểm tra thực tế trình duyệt Desktop (`1440×900`) & Mobile (`390×844`)  
**Dependencies:** Task 9  
**Files likely touched:** `src/client/main.tsx`, `src/client/ui/App.tsx`, `src/client/ui/FishCreatorModal.tsx`, `src/client/ui/HudOverlay.tsx`, `src/client/ui/RecoveryModal.tsx`, `src/client/ui/DeathLogModal.tsx`  
**Estimated scope:** Medium (6 nhỏ gọn, chỉ UI Preact)

### Checkpoint 3: End-to-End Desktop & Mobile Verification
- [x] Kiểm thử trình duyệt thật cả Desktop & Mobile với dev-mode 500–1.000 bot + Giờ đi săn, 0 lỗi console, 0 XSS

---

## Phase 4 — Spec `004-production-docker-and-deploy-spec.md`

### Task 11: Same-Origin Static Serving, Docker + Caddy & AWS Deploy Guide
**Description:** Cấu hình `@fastify/static` phục vụ `dist/client` ở production (`/assets/*` gắn `Cache-Control: public, max-age=31536000, immutable`, `index.html` gắn `Cache-Control: no-cache`), tạo `Dockerfile` multi-stage `node:22-slim` (glibc khớp `better-sqlite3`, non-root `node` sở hữu `/data`), `docker-compose.yml` + `deploy/Caddyfile` dùng **Cloudflare Origin Certificate (`Full Strict`)**, và `docs/DEPLOY_AWS.md` (Lightsail Singapore, Cloudflare firewall, Budget alert, backup WAL bằng `VACUUM INTO`).

**Acceptance criteria:**
- [x] `npm run build && npm start` phục vụ đồng thời UI, REST API và WebSocket trên cùng 1 cổng (same-origin) với đúng header `Cache-Control`.
- [x] `Dockerfile` dùng `node:22-slim` ở cả 2 stage, chạy user non-root và có healthcheck `/api/health`.
- [x] `docs/DEPLOY_AWS.md` hướng dẫn đầy đủ từng bước cấu hình `asciifishtank.online` + Cloudflare Origin Cert + online SQLite backup (`VACUUM INTO`).

**Verification:** `npm run lint && npm run typecheck && npm test && npm run build` + chạy thử `npm start` cục bộ  
**Dependencies:** Task 10  
**Files likely touched:** `src/server/index.ts`, `Dockerfile`, `docker-compose.yml`, `deploy/Caddyfile`, `infra/terraform/*`, `docs/DEPLOY_AWS.md`  
**Estimated scope:** Medium (5+ files)

### Checkpoint 4: Release Ready
- [x] Toàn bộ tiêu chí trong `SPEC.md` đạt 100%, sẵn sàng deploy `asciifishtank.online`
