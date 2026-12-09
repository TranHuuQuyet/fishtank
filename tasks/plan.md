# Implementation Plan: ASCII FishTank (`asciifishtank.online` — V1)

> **Spec tổng thể:** [SPEC.md](../SPEC.md)  
> **Hiến pháp Nexus Kit:** [.specify/constitution.md](../.specify/constitution.md)  
> **Danh sách task chi tiết:** [tasks/todo.md](todo.md)

---

## Overview

Xây dựng hoàn chỉnh phiên bản V1 của **ASCII FishTank (`asciifishtank.online`)** trong một dự án TypeScript đơn gói sạch sẽ dưới `src/` (`src/shared/`, `src/server/`, `src/client/`) + `tests/`, tuân thủ 100% quy trình Nexus Kit SDD (`.specify/tasks/`), chịu tải 1.000 cá sống đồng thời ở `< 5ms/tick`, tối ưu băng thông cho gói AWS Lightsail 2–3 TB/tháng sau Cloudflare Free, và sẵn sàng deploy same-origin bằng 1 lệnh Docker.

---

## Architecture Decisions

1. **Cấu trúc `src/{shared,server,client}` đơn gói (khớp 100% Nexus Kit `Target Path: src/...`):** Gọn hơn monorepo 3 package (1 `package.json`, 1 `vite.config.ts`, 0 lỗi linking), nhưng vẫn giữ ranh giới sạch bằng ESLint (cấm `src/shared/` import Node/DOM).
2. **Authoritative In-Memory + SQLite (WAL) Batching + Downtime Grace:** Tách riêng `last_fed_at` (nullable) khỏi `hunger_updated_at`, thêm `peak_points`, `shield_broken`, `death_logs.recovery_hash` và `server_meta.last_heartbeat_at` để không giết đói oan khi bảo trì/restart; gom mutation chiến đấu thành 1 SQLite transaction/tick.
3. **12-Byte Binary (`uint16 x*10/y*10`, `uint32 serverUptimeMs`) + Re-steer Lệch Pha + Page Visibility Heartbeat:** Tránh tràn `uint32` epoch, giữ băng thông Giờ đi săn < 1 TB/tháng kể cả 1.000 viewer, giữ kết nối tab ẩn sống qua mốc 100s của Cloudflare bằng `ws.ping()` mỗi 30s, và phòng thủ DoS WS (`maxPayload: 4KB`, `perMessageDeflate: false`, rate-limit `resume`).
4. **Canvas 2D + Lazy LRU `SpriteCache` (cap 250) + Preact (~4KB):** Chống 100% Stored XSS, giữ VRAM thấp trên Safari iOS, key cache gồm `(id, tier, dir, hasShield)` và xóa ngay khi cá chết.
5. **Same-Origin Deploy (`asciifishtank.online`):** `node:22-slim` (glibc) Docker non-root + Caddy dùng **Cloudflare Origin Certificate (`Full Strict`)**, `/assets/*` `immutable`, `index.html` `no-cache`, đọc IP thật qua `CF-Connecting-IP` sau origin firewall.

---

## Dependency Graph (Khớp 100% với `tasks/todo.md`)

```text
Task 1: Bootstrap Project, Vite/TS Config & Tooling
  │
  └── Task 2: Shared Constants, 6 Tiers, ASCII 5×10 (32 chars) & Name Filter
        │
        └── Task 3: Shared Wire Protocol & 12-Byte Binary Codec
              │
              ├── Task 4: SQLite WAL Repository, Atomic Ops & Downtime Grace
              │
              ├── Task 5: Hunting Schedule, Spatial Hash Grid (300px) & Combat Engine (High-Risk Early)
              │     │
              │     └── Task 6: In-Memory Tank World, 1,000-Fish Sim & Benchmark (cần Task 4 & 5)
              │           │
              │           └── Task 7: Fastify REST API, Hardened WS Hub & Page Visibility
              │                 │
              │                 └── Task 8: Client API/WS (Jitter + Clock Sync), Camera & LRU SpriteCache
              │                       │
              │                       └── Task 9: 60fps Tank Canvas, Interpolation & ASCII Ocean Scenery
              │                             │
              │                             └── Task 10: Fish Creator 5×10 (Mobile Palette), HUD, Top 10 & Modals
              │                                   │
              │                                   └── Task 11: Same-Origin Static Serving, Docker + Caddy & AWS Guide
```

---

## Nexus Kit Spec Phases & Checkpoints

Mỗi Phase được chốt qua một spec chuẩn trong `.specify/tasks/` (duyệt hash trước khi `sdd-coder` chạy):

- **Spec 001 (Phase 1 — Tasks 1–3):** `.specify/tasks/001-foundation-and-shared-spec.md` → *Checkpoint 1: `typecheck + lint + shared tests` xanh.*
- **Spec 002 (Phase 2 — Tasks 4–7):** `.specify/tasks/002-server-sim-and-net-spec.md` → *Checkpoint 2: `server tests` xanh + `bench:sim` đạt `p99 < 5ms/tick` cho 1.000 cá.*
- **Spec 003 (Phase 3 — Tasks 8–10):** `.specify/tasks/003-client-canvas-and-ui-spec.md` → *Checkpoint 3: `npm run build` sạch + test thực tế trình duyệt Desktop (`1440×900`) & Mobile (`390×844`) với bot & Giờ đi săn.*
- **Spec 004 (Phase 4 — Task 11):** `.specify/tasks/004-production-docker-and-deploy-spec.md` → *Checkpoint 4: Same-origin production chạy mượt, sẵn sàng deploy `asciifishtank.online`.*

---

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Va chạm 1.000 cá trong Giờ đi săn gây giật tick server | High | Spatial Hash Grid `cellSize=300` + bán kính săn co giãn `R(N)` + 1 SQLite transaction/tick + `bench:sim` ngay ở Phase 2. |
| Đốt quá 2–3 TB/tháng Lightsail trong Giờ đi săn | High | Re-steer lệch pha `1.5–2.5s/cá` + ngưỡng delta `2 px/s` + binary 12B + Page Visibility `pause` giữ lưu lượng < 1 TB/tháng. |
| Cloudflare proxy cắt WS / lỗi rate-limit / lỗi ACME Caddy | High | Heartbeat `ws.ping()` 30s, reconnect jitter ±30%, đọc `CF-Connecting-IP` + origin firewall, dùng Cloudflare Origin Cert (`Full Strict`). |
| Safari iOS crash VRAM do 1.000 canvas | High | Lazy viewport `SpriteCache` + LRU 250 + evict khi cá chết + `dpr <= 2`. |
| Lệch build native `better-sqlite3` hoặc quyền `/data` trong Docker | Med | Dùng chung `node:22-slim` (glibc) cho builder & runtime + chuẩn hóa quyền `/data` cho user `node`. |
