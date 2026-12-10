import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import {
  STARVATION_MS,
  decodeMotionBatch,
  type ApiErrorResponse,
  type CreateFishResponse,
  type HealthResponse,
  type LikeFishResponse,
  type MeResponse,
  type RecoverResponse,
  type RotateRecoveryResponse,
  type WsServerMessage,
} from '../../src/shared/index.js';
import type { ServerConfig } from '../../src/server/config.js';
import { createServerApp, type RunningServer } from '../../src/server/index.js';

function makeConfig(dbPath: string, overrides?: Partial<ServerConfig>): ServerConfig {
  return {
    port: 0,
    host: '127.0.0.1',
    serverId: 'server-1',
    dbPath,
    maxFish: 1000,
    trustCfHeader: false,
    allowedOrigin: undefined,
    devMode: false,
    devForceHunt: false,
    clientDistDir: undefined,
    ...overrides,
  };
}

interface WsMessageQueue {
  next(timeoutMs?: number): Promise<{ readonly data: WebSocket.RawData; readonly isBinary: boolean }>;
  tryDrain(waitMs: number): Promise<Array<{ readonly data: WebSocket.RawData; readonly isBinary: boolean }>>;
}

function attachWsQueue(ws: WebSocket): WsMessageQueue {
  const buffered: Array<{ readonly data: WebSocket.RawData; readonly isBinary: boolean }> = [];
  const waiters: Array<(msg: { readonly data: WebSocket.RawData; readonly isBinary: boolean }) => void> = [];

  ws.on('message', (data, isBinary) => {
    const item = { data, isBinary };
    const waiter = waiters.shift();
    if (waiter) {
      waiter(item);
    } else {
      buffered.push(item);
    }
  });

  return {
    next(timeoutMs = 3000) {
      const existing = buffered.shift();
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('WS timeout waiting for message')), timeoutMs);
        waiters.push((msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
      });
    },
    async tryDrain(waitMs: number) {
      await new Promise((r) => setTimeout(r, waitMs));
      return buffered.splice(0, buffered.length);
    },
  };
}

describe('REST API, Rate Limiting & Hardened WebSocket Hub (AC-6, AC-7)', () => {
  let tmpDir: string;
  let server: RunningServer;
  let wsUrl: string;

  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'fishtank-api-'));
    server = await createServerApp({
      config: makeConfig(join(tmpDir, 'api.sqlite'), { trustCfHeader: true }),
    });
    const address = await server.start();
    wsUrl = address.wsUrl;
  });

  afterEach(async () => {
    await server.stop();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('serves all 7 REST endpoints, returns HTTP 429 RATE_LIMITED (not 500), enforces CF-Connecting-IP, bodyLimit, and real death-log ack', async () => {
    const inject = server.app.inject.bind(server.app);

    // 1. GET /api/health
    const healthRes = await inject({ method: 'GET', url: '/api/health' });
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.json<HealthResponse>().ok).toBe(true);

    // Dev routes return 404 when DEV_MODE=false
    expect((await inject({ method: 'POST', url: '/api/dev/seed', payload: { count: 5 } })).statusCode).toBe(404);
    expect((await inject({ method: 'POST', url: '/api/dev/hunt', payload: { active: true } })).statusCode).toBe(404);
    expect((await inject({ method: 'POST', url: '/api/dev/rain', payload: { active: true } })).statusCode).toBe(404);

    // Oversized body (> 8KB) rejected with 413
    const hugeRes = await inject({
      method: 'POST',
      url: '/api/fish',
      payload: { name: 'A', grid: '!'.repeat(9000) },
    });
    expect(hugeRes.statusCode).toBe(413);

    // Missing auth returns 401
    expect((await inject({ method: 'POST', url: '/api/fish/feed' })).statusCode).toBe(401);
    expect((await inject({ method: 'POST', url: '/api/death-log/ack' })).statusCode).toBe(401);

    // 2. POST /api/fish rejects invalid ASCII grid (400)
    expect(
      (await inject({ method: 'POST', url: '/api/fish', payload: { name: 'Cá Độc', grid: 'abc' } }))
        .statusCode,
    ).toBe(400);

    // 3. POST /api/fish creates valid fish
    const createRes = await inject({
      method: 'POST',
      url: '/api/fish',
      headers: { 'cf-connecting-ip': '203.0.113.10' },
      payload: { name: 'Cá Kiếm', grid: '><(((*>' },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json<CreateFishResponse>();
    expect(created.recoveryCode).toMatch(/^FISH-/);

    // Duplicate with same live token returns 409 ALREADY_HAS_FISH
    const dupRes = await inject({
      method: 'POST',
      url: '/api/fish',
      headers: { 'x-player-token': created.playerToken, 'cf-connecting-ip': '203.0.113.10' },
      payload: { name: 'Cá Hai', grid: '>=<(*>' },
    });
    expect(dupRes.statusCode).toBe(409);
    expect(dupRes.json<ApiErrorResponse>().code).toBe('ALREADY_HAS_FISH');

    // 4. Concurrent POST /api/fish/feed: atomic — exactly 1 succeeds (200) and 1 gets 429 FEED_COOLDOWN with retryAfterMs
    const [concA, concB] = await Promise.all([
      inject({ method: 'POST', url: '/api/fish/feed', headers: { 'x-player-token': created.playerToken } }),
      inject({ method: 'POST', url: '/api/fish/feed', headers: { 'x-player-token': created.playerToken } }),
    ]);
    const statuses = [concA.statusCode, concB.statusCode].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 429]);
    const cooled = concA.statusCode === 429 ? concA : concB;
    expect(cooled.json<ApiErrorResponse>().code).toBe('FEED_COOLDOWN');
    expect(cooled.json<ApiErrorResponse>().retryAfterMs).toBeGreaterThan(0);

    // Unhandled HTTP 500 redacts internal error message (CWE-209)
    const errSpy = vi.spyOn(server.world, 'feedFish').mockImplementationOnce(() => {
      throw new Error('SQLITE_INTERNAL_SECRET_DETAIL');
    });
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const err500 = await inject({
      method: 'POST',
      url: '/api/fish/feed',
      headers: { 'x-player-token': created.playerToken },
    });
    errSpy.mockRestore();
    consoleSpy.mockRestore();
    expect(err500.statusCode).toBe(500);
    expect(err500.json<ApiErrorResponse>().message).toBe('Lỗi máy chủ nội bộ.');
    expect(err500.body).not.toContain('SQLITE_INTERNAL_SECRET_DETAIL');

    // 5. POST /api/recover/rotate generates new code and invalidates old code (old code -> 404)
    const rotRes = await inject({
      method: 'POST',
      url: '/api/recover/rotate',
      headers: { 'x-player-token': created.playerToken, 'cf-connecting-ip': '203.0.113.11' },
    });
    expect(rotRes.statusCode).toBe(200);
    const rotated = rotRes.json<RotateRecoveryResponse>();
    expect(rotated.recoveryCode).not.toBe(created.recoveryCode);

    const oldCodeRes = await inject({
      method: 'POST',
      url: '/api/recover',
      headers: { 'cf-connecting-ip': '203.0.113.12' },
      payload: { recoveryCode: created.recoveryCode },
    });
    expect(oldCodeRes.statusCode).toBe(404);

    // 6. Rate-limit on /api/recover returns TRUE HTTP 429 RATE_LIMITED (not 500!) on 6th request from same CF IP
    for (let i = 0; i < 4; i += 1) {
      await inject({
        method: 'POST',
        url: '/api/recover',
        headers: { 'cf-connecting-ip': '203.0.113.12' },
        payload: { recoveryCode: 'FISH-0000-0000-0000' },
      });
    }
    const rateLimited = await inject({
      method: 'POST',
      url: '/api/recover',
      headers: { 'cf-connecting-ip': '203.0.113.12' },
      payload: { recoveryCode: 'FISH-0000-0000-0000' },
    });
    expect(rateLimited.statusCode).toBe(429);
    expect(rateLimited.json<ApiErrorResponse>().code).toBe('RATE_LIMITED');
    expect(rateLimited.json<ApiErrorResponse>().retryAfterMs).toBeGreaterThan(0);

    // Different CF IP is NOT blocked by 203.0.113.12's bucket and recovers living fish cleanly
    const recRes = await inject({
      method: 'POST',
      url: '/api/recover',
      headers: { 'cf-connecting-ip': '203.0.113.13' },
      payload: { recoveryCode: rotated.recoveryCode.toLowerCase() },
    });
    expect(recRes.statusCode).toBe(200);
    const recovered = recRes.json<RecoverResponse>();
    expect(recovered.fish?.id).toBe(created.fish.id);
    expect(recovered.playerToken).toBeTruthy();
    expect(recovered.playerToken).not.toBe(created.playerToken);

    // Old token revoked; new token works
    expect(
      (await inject({ method: 'GET', url: '/api/me', headers: { 'x-player-token': created.playerToken } }))
        .json<MeResponse>().fish,
    ).toBeNull();
    expect(
      (await inject({ method: 'GET', url: '/api/me', headers: { 'x-player-token': recovered.playerToken! } }))
        .json<MeResponse>().fish?.id,
    ).toBe(created.fish.id);

    // 7. Kill fish via starvation -> verify /api/recover returns deathLog over HTTP -> real /api/death-log/ack clears /api/me
    server.world.step(0.1, Date.now() + STARVATION_MS + 15_000);
    const deadRec = await inject({
      method: 'POST',
      url: '/api/recover',
      headers: { 'cf-connecting-ip': '203.0.113.14' },
      payload: { recoveryCode: rotated.recoveryCode },
    });
    expect(deadRec.statusCode).toBe(200);
    expect(deadRec.json<RecoverResponse>().deathLog?.cause).toBe('starved');

    const beforeAck = (
      await inject({ method: 'GET', url: '/api/me', headers: { 'x-player-token': recovered.playerToken! } })
    ).json<MeResponse>();
    expect(beforeAck.deathLog?.cause).toBe('starved');

    const ackRes = await inject({
      method: 'POST',
      url: '/api/death-log/ack',
      headers: { 'x-player-token': recovered.playerToken! },
    });
    expect(ackRes.statusCode).toBe(200);
    expect(ackRes.json<{ ok: boolean; acknowledged: boolean }>().acknowledged).toBe(true);

    const afterAck = (
      await inject({ method: 'GET', url: '/api/me', headers: { 'x-player-token': recovered.playerToken! } })
    ).json<MeResponse>();
    expect(afterAck.deathLog).toBeNull();
  });

  it('supports DEV_MODE routes (/api/dev/seed, /api/dev/hunt) and enforces 409 TANK_FULL', async () => {
    const devDir = mkdtempSync(join(tmpdir(), 'fishtank-dev-'));
    const devServer = await createServerApp({
      config: makeConfig(join(devDir, 'dev.sqlite'), { devMode: true, maxFish: 2 }),
    });
    try {
      const seedRes = await devServer.app.inject({
        method: 'POST',
        url: '/api/dev/seed',
        payload: { count: 2 },
      });
      expect(seedRes.statusCode).toBe(200);
      expect(seedRes.json<{ added: number }>().added).toBe(2);

      // Tank is now full (2/2) -> 409 TANK_FULL
      const fullRes = await devServer.app.inject({
        method: 'POST',
        url: '/api/fish',
        payload: { name: 'Quá Tải', grid: '><(((*>' },
      });
      expect(fullRes.statusCode).toBe(409);
      expect(fullRes.json<ApiErrorResponse>().code).toBe('TANK_FULL');

      // Toggle hunt ON and OFF cleanly
      const huntOn = await devServer.app.inject({
        method: 'POST',
        url: '/api/dev/hunt',
        payload: { active: true, durationSec: 60 },
      });
      expect(huntOn.statusCode).toBe(200);
      expect(huntOn.json<{ hunt: { isHunting: boolean } }>().hunt.isHunting).toBe(true);

      const huntOff = await devServer.app.inject({
        method: 'POST',
        url: '/api/dev/hunt',
        payload: { active: false },
      });
      expect(huntOff.statusCode).toBe(200);
      expect(huntOff.json<{ hunt: { isHunting: boolean } }>().hunt.isHunting).toBe(false);

      // Toggle Plankton Rain ON and OFF cleanly
      const rainOn = await devServer.app.inject({
        method: 'POST',
        url: '/api/dev/rain',
        payload: { active: true, durationSec: 60 },
      });
      expect(rainOn.statusCode).toBe(200);
      expect(rainOn.json<{ rain: { active: boolean } }>().rain.active).toBe(true);

      const rainOff = await devServer.app.inject({
        method: 'POST',
        url: '/api/dev/rain',
        payload: { active: false },
      });
      expect(rainOff.statusCode).toBe(200);
      expect(rainOff.json<{ rain: { active: boolean } }>().rain.active).toBe(false);
    } finally {
      await devServer.stop();
      rmSync(devDir, { recursive: true, force: true });
    }
  });

  it('enforces WS snapshot, ping/pong, pause suppression, resume rate-limit, binary frames, maxPayload, Origin & 20/IP pre-upgrade caps', async () => {
    const ws = new WebSocket(wsUrl);
    const queue = attachWsQueue(ws);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    // 1. Initial snapshot
    const snapMsg = await queue.next();
    const snap = JSON.parse(snapMsg.data.toString()) as WsServerMessage;
    expect(snap.t).toBe('snapshot');

    // 2. Malformed JSON is ignored without closing socket; valid ping returns pong
    ws.send('{not-valid-json');
    ws.send(JSON.stringify({ t: 'ping', clientSentAt: 987654 }));
    const pongMsg = await queue.next();
    const pong = JSON.parse(pongMsg.data.toString()) as WsServerMessage;
    expect(pong.t).toBe('pong');
    if (pong.t === 'pong') {
      expect(pong.clientSentAt).toBe(987654);
      expect(typeof pong.serverNow).toBe('number');
    }

    // 3. Pause suppresses spawn broadcast; immediate resume within 3s of connect is rate-limited (no duplicate snapshot!)
    ws.send(JSON.stringify({ t: 'pause' }));
    await new Promise((r) => setTimeout(r, 30));
    await server.app.inject({
      method: 'POST',
      url: '/api/fish',
      headers: { 'cf-connecting-ip': '203.0.113.50' },
      payload: { name: 'Paused Fish', grid: '><(((*>' },
    });
    const whilePaused = await queue.tryDrain(150);
    expect(whilePaused).toHaveLength(0);

    // Resume immediately (< 3s since connect) unpauses socket WITHOUT sending duplicate snapshot
    ws.send(JSON.stringify({ t: 'resume' }));
    const immediateAfterResume = await queue.tryDrain(120);
    expect(
      immediateAfterResume.some((m) => !m.isBinary && (JSON.parse(m.data.toString()) as WsServerMessage).t === 'snapshot'),
    ).toBe(false);

    // 4. Guaranteed binary MOTION_BATCH delivery & decoding
    server.wsHub.broadcastMotionBatch({
      serverUptimeMs: 1234,
      records: [{ fishId: 1, x: 500, y: 500, vx: 20, vy: -10 }],
    });
    let decodedBinary = false;
    for (let i = 0; i < 8; i += 1) {
      const msg = await queue.next();
      if (msg.isBinary) {
        const buf = Buffer.isBuffer(msg.data) ? msg.data : Buffer.concat(msg.data as Buffer[]);
        const batch = decodeMotionBatch(buf);
        if (batch.serverUptimeMs === 1234) {
          expect(batch.records[0]?.fishId).toBe(1);
          decodedBinary = true;
          break;
        }
      }
    }
    expect(decodedBinary).toBe(true);

    // 5. Payload > 4096 bytes terminates socket with 1009
    const closedPromise = new Promise<number>((resolve) => {
      ws.once('close', (code) => resolve(code));
    });
    ws.send('x'.repeat(5000));
    expect(await closedPromise).toBe(1009);

    // 6. Pre-upgrade Origin enforcement (403) & 20/IP cap (429) on isolated server
    const secDir = mkdtempSync(join(tmpdir(), 'fishtank-ws-sec-'));
    const secServer = await createServerApp({
      config: makeConfig(join(secDir, 'sec.sqlite'), {
        allowedOrigin: 'https://asciifishtank.online',
      }),
    });
    const openedSockets: WebSocket[] = [];
    try {
      const secAddr = await secServer.start();

      // Bad Origin rejected before upgrade with HTTP 403
      const badOriginStatus = await new Promise<number>((resolve, reject) => {
        const badWs = new WebSocket(secAddr.wsUrl, { headers: { origin: 'https://evil.example' } });
        badWs.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
        badWs.once('open', () => reject(new Error('Expected 403 rejection')));
      });
      expect(badOriginStatus).toBe(403);

      // Open 20 valid sockets -> 21st rejected before upgrade with HTTP 429
      for (let i = 0; i < 20; i += 1) {
        const okWs = new WebSocket(secAddr.wsUrl, {
          headers: { origin: 'https://asciifishtank.online' },
        });
        await new Promise<void>((resolve, reject) => {
          okWs.once('open', () => resolve());
          okWs.once('error', reject);
        });
        openedSockets.push(okWs);
      }

      const capStatus = await new Promise<number>((resolve, reject) => {
        const extraWs = new WebSocket(secAddr.wsUrl, {
          headers: { origin: 'https://asciifishtank.online' },
        });
        extraWs.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
        extraWs.once('open', () => reject(new Error('Expected 429 per-IP rejection')));
      });
      expect(capStatus).toBe(429);
    } finally {
      for (const s of openedSockets) s.terminate();
      await secServer.stop();
      rmSync(secDir, { recursive: true, force: true });
    }
  });

  it('verifies WS resume resync after cooldown, 10 msg/s cap, paused heartbeat ping/dead termination, and backpressure skip', async () => {
    const wsDir = mkdtempSync(join(tmpdir(), 'fishtank-ws-adv-'));
    const advServer = await createServerApp({
      config: makeConfig(join(wsDir, 'adv.sqlite')),
      wsOptions: { resumeMinIntervalMs: 120, heartbeatIntervalMs: 70 },
    });

    const sockets: WebSocket[] = [];
    try {
      const addr = await advServer.start();

      // 1. Connect client, pause, spawn a fish while paused, wait > 120ms cooldown, then resume -> MUST receive fresh snapshot!
      const c1 = new WebSocket(addr.wsUrl);
      sockets.push(c1);
      const q1 = attachWsQueue(c1);
      let serverPingsReceived = 0;
      c1.on('ping', () => {
        serverPingsReceived += 1;
      });
      await new Promise<void>((resolve, reject) => {
        c1.once('open', () => resolve());
        c1.once('error', reject);
      });
      const initSnap = JSON.parse((await q1.next()).data.toString()) as WsServerMessage;
      expect(initSnap.t).toBe('snapshot');

      c1.send(JSON.stringify({ t: 'pause' }));
      await new Promise((r) => setTimeout(r, 150)); // > 120ms resume cooldown AND > 70ms heartbeat!

      // Even while paused, server ws.ping() must reach client to survive Cloudflare 100s idle timeout
      expect(serverPingsReceived).toBeGreaterThanOrEqual(1);

      await advServer.app.inject({
        method: 'POST',
        url: '/api/fish',
        payload: { name: 'Resynced Fish', grid: '><(((*>' },
      });
      // Drain anything (should be empty because paused)
      expect(await q1.tryDrain(40)).toHaveLength(0);

      // Resume after cooldown -> receives fresh snapshot containing the fish spawned during pause!
      c1.send(JSON.stringify({ t: 'resume' }));
      let resyncSnap: WsServerMessage | null = null;
      for (let i = 0; i < 6; i += 1) {
        const m = await q1.next();
        if (!m.isBinary) {
          const parsed = JSON.parse(m.data.toString()) as WsServerMessage;
          if (parsed.t === 'snapshot') {
            resyncSnap = parsed;
            break;
          }
        }
      }
      expect(resyncSnap?.t).toBe('snapshot');
      if (resyncSnap?.t === 'snapshot') {
        expect(resyncSnap.fish.some((f) => f[1] === 'Resynced Fish')).toBe(true);
      }

      // Immediate 2nd resume within 120ms cooldown -> suppressed (no duplicate snapshot)
      c1.send(JSON.stringify({ t: 'resume' }));
      const dupDrain = await q1.tryDrain(60);
      expect(
        dupDrain.some((m) => !m.isBinary && (JSON.parse(m.data.toString()) as WsServerMessage).t === 'snapshot'),
      ).toBe(false);

      // 2. Per-socket 10 msg/s rate limit drops excess messages
      const c2 = new WebSocket(addr.wsUrl);
      sockets.push(c2);
      const q2 = attachWsQueue(c2);
      await new Promise<void>((resolve, reject) => {
        c2.once('open', () => resolve());
        c2.once('error', reject);
      });
      await q2.next(); // consume initial snapshot

      for (let i = 1; i <= 15; i += 1) {
        c2.send(JSON.stringify({ t: 'ping', clientSentAt: i }));
      }
      const burstMsgs = await q2.tryDrain(150);
      const pongCount = burstMsgs.filter(
        (m) => !m.isBinary && (JSON.parse(m.data.toString()) as WsServerMessage).t === 'pong',
      ).length;
      expect(pongCount).toBeLessThanOrEqual(10);
      expect(pongCount).toBeGreaterThanOrEqual(1);

      // 3. Backpressure skip: simulate slow client with bufferedAmount > 65536
      // Access the internal server-side client state via server.wsHub broadcast check
      const c3 = new WebSocket(addr.wsUrl);
      sockets.push(c3);
      const q3 = attachWsQueue(c3);
      await new Promise<void>((resolve, reject) => {
        c3.once('open', () => resolve());
        c3.once('error', reject);
      });
      await q3.next(); // consume initial snapshot

      // Patch the server-side WebSocket instance for c3 to report bufferedAmount = 100_000
      const hubInternal = advServer.wsHub as unknown as { clients: Set<{ ws: WebSocket }> };
      const allServerClients = Array.from(hubInternal.clients);
      const slowServerWs = allServerClients[allServerClients.length - 1]?.ws;
      expect(slowServerWs).toBeDefined();
      Object.defineProperty(slowServerWs!, 'bufferedAmount', { value: 100_000, configurable: true });

      advServer.wsHub.broadcastMotionBatch({
        serverUptimeMs: 7777,
        records: [{ fishId: 1, x: 500, y: 500, vx: 10, vy: 5 }],
      });
      const [c2Msgs, c3Msgs] = await Promise.all([q2.tryDrain(80), q3.tryDrain(80)]);
      const has7777 = (list: typeof c2Msgs) =>
        list.some((m) => {
          if (!m.isBinary) return false;
          const buf = Buffer.isBuffer(m.data) ? m.data : Buffer.concat(m.data as Buffer[]);
          return decodeMotionBatch(buf).serverUptimeMs === 7777;
        });
      expect(has7777(c2Msgs)).toBe(true);
      expect(has7777(c3Msgs)).toBe(false);

      // 4. Dead client that ignores pings (autoPong: false) is terminated after missing 2 pongs
      const zombie = new WebSocket(addr.wsUrl, { autoPong: false });
      sockets.push(zombie);
      const zombieClosed = new Promise<boolean>((resolve) => {
        zombie.once('close', () => resolve(true));
      });
      await new Promise<void>((resolve, reject) => {
        zombie.once('open', () => resolve());
        zombie.once('error', reject);
      });
      expect(await zombieClosed).toBe(true);
    } finally {
      for (const s of sockets) s.terminate();
      await advServer.stop();
      rmSync(wsDir, { recursive: true, force: true });
    }
  });

  it('supports POST /api/fish/:id/like (blocking self-like/duplicates) and authenticated WS steer/dash/emote with token revocation', async () => {
    const inject = server.app.inject.bind(server.app);

    // Create two players
    const c1 = (
      await inject({
        method: 'POST',
        url: '/api/fish',
        headers: { 'cf-connecting-ip': '203.0.113.71' },
        payload: { name: 'Cá Một', grid: '><(((*>' },
      })
    ).json<CreateFishResponse>();
    const c2 = (
      await inject({
        method: 'POST',
        url: '/api/fish',
        headers: { 'cf-connecting-ip': '203.0.113.72' },
        payload: { name: 'Cá Hai', grid: '>=<(*>' },
      })
    ).json<CreateFishResponse>();

    // Self-like returns 400
    const selfLike = await inject({
      method: 'POST',
      url: `/api/fish/${c1.fish.id}/like`,
      headers: { 'x-player-token': c1.playerToken, 'cf-connecting-ip': '203.0.113.71' },
    });
    expect(selfLike.statusCode).toBe(400);

    // Like from player 2 succeeds (200) and duplicate fails (400)
    const okLike = await inject({
      method: 'POST',
      url: `/api/fish/${c1.fish.id}/like`,
      headers: { 'x-player-token': c2.playerToken, 'cf-connecting-ip': '203.0.113.72' },
    });
    expect(okLike.statusCode).toBe(200);
    expect(okLike.json<LikeFishResponse>().likes).toBe(1);

    const dupLike = await inject({
      method: 'POST',
      url: `/api/fish/${c1.fish.id}/like`,
      headers: { 'x-player-token': c2.playerToken, 'cf-connecting-ip': '203.0.113.72' },
    });
    expect(dupLike.statusCode).toBe(400);

    // Forged X-Player-Token MUST NOT bypass IP-based like dedup (Critical Audit #1)
    const forged1 = await inject({
      method: 'POST',
      url: `/api/fish/${c1.fish.id}/like`,
      headers: { 'x-player-token': 'forged-token-alpha', 'cf-connecting-ip': '203.0.113.75' },
    });
    expect(forged1.statusCode).toBe(200);
    expect(forged1.json<LikeFishResponse>().likes).toBe(2);

    const forged2 = await inject({
      method: 'POST',
      url: `/api/fish/${c1.fish.id}/like`,
      headers: { 'x-player-token': 'forged-token-beta', 'cf-connecting-ip': '203.0.113.75' },
    });
    expect(forged2.statusCode).toBe(400);

    // Non-existent fish -> 404
    const missingLike = await inject({
      method: 'POST',
      url: '/api/fish/999999/like',
      headers: { 'cf-connecting-ip': '203.0.113.73' },
    });
    expect(missingLike.statusCode).toBe(404);

    // Connect WS: test negative inputs first, then authenticated steer/dash/emote, then unmasked token revocation
    const ws = new WebSocket(wsUrl);
    const q = attachWsQueue(ws);
    try {
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      });
      await q.next(); // consume initial snapshot

      // Unauthenticated dash/emote & malformed payloads must be safely ignored without closing socket
      ws.send(JSON.stringify({ t: 'dash' }));
      ws.send(JSON.stringify({ t: 'emote', emote: '!' }));
      ws.send(JSON.stringify({ t: 'emote', emote: '<script>' }));
      ws.send(JSON.stringify({ t: 'steer', x: null, y: 100 }));
      ws.send(JSON.stringify({ t: 'ping', clientSentAt: 4242 }));
      const unauthFrames = await q.tryDrain(140);
      let sawPong = false;
      for (const m of unauthFrames) {
        if (m.isBinary) continue;
        const parsed = JSON.parse(m.data.toString()) as WsServerMessage;
        expect(parsed.t).not.toBe('dash');
        expect(parsed.t).not.toBe('emote');
        if (parsed.t === 'pong' && parsed.clientSentAt === 4242) sawPong = true;
      }
      expect(sawPong).toBe(true);

      // Authenticate with player 1's token -> steer, dash, emote succeed
      ws.send(JSON.stringify({ t: 'auth', token: c1.playerToken }));
      ws.send(JSON.stringify({ t: 'steer', x: 1500, y: 1200 }));
      ws.send(JSON.stringify({ t: 'dash' }));
      ws.send(JSON.stringify({ t: 'emote', emote: '♥' }));

      let sawDash = false;
      let sawEmote = false;
      const drained = await q.tryDrain(250);
      for (const m of drained) {
        if (m.isBinary) continue;
        const parsed = JSON.parse(m.data.toString()) as WsServerMessage;
        if (parsed.t === 'dash' && parsed.fishId === c1.fish.id) sawDash = true;
        if (parsed.t === 'emote' && parsed.fishId === c1.fish.id && parsed.emote === '♥') {
          sawEmote = true;
        }
      }
      expect(sawDash).toBe(true);
      expect(sawEmote).toBe(true);
    } finally {
      ws.terminate();
    }

    // Unmasked token revocation test on a fresh WS (ZERO prior emote/dash cooldown & well below 10 msg/s cap):
    // Authenticate with c2.playerToken, revoke via /api/recover, confirm emote & dash are rejected by revocation,
    // then re-auth with the new recovered token and confirm emote immediately broadcasts!
    const ws2 = new WebSocket(wsUrl);
    const q2 = attachWsQueue(ws2);
    try {
      await new Promise<void>((resolve, reject) => {
        ws2.once('open', () => resolve());
        ws2.once('error', reject);
      });
      await q2.next(); // consume initial snapshot

      ws2.send(JSON.stringify({ t: 'auth', token: c2.playerToken }));
      await q2.tryDrain(60);

      const rec2Res = await inject({
        method: 'POST',
        url: '/api/recover',
        headers: { 'cf-connecting-ip': '203.0.113.74' },
        payload: { recoveryCode: c2.recoveryCode },
      });
      expect(rec2Res.statusCode).toBe(200);
      const rec2 = rec2Res.json<RecoverResponse>();
      expect(rec2.playerToken).toBeTruthy();

      ws2.send(JSON.stringify({ t: 'emote', emote: '!' }));
      ws2.send(JSON.stringify({ t: 'dash' }));
      const afterRevoke = await q2.tryDrain(140);
      for (const m of afterRevoke) {
        if (m.isBinary) continue;
        const parsed = JSON.parse(m.data.toString()) as WsServerMessage;
        expect(parsed.t).not.toBe('emote');
        expect(parsed.t).not.toBe('dash');
      }

      // Re-authenticating with the new recovered token immediately restores emote (proving cooldown was NOT masking rejection!)
      ws2.send(JSON.stringify({ t: 'auth', token: rec2.playerToken! }));
      ws2.send(JSON.stringify({ t: 'emote', emote: '!' }));
      const afterReauth = await q2.tryDrain(200);
      const sawReauthEmote = afterReauth.some((m) => {
        if (m.isBinary) return false;
        const parsed = JSON.parse(m.data.toString()) as WsServerMessage;
        return parsed.t === 'emote' && parsed.fishId === c2.fish.id && parsed.emote === '!';
      });
      expect(sawReauthEmote).toBe(true);
    } finally {
      ws2.terminate();
    }
  });
});
