import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BASE_SWIM_SPEED,
  DAILY_FEED_POINTS_CAP,
  DASH_COOLDOWN_MS,
  DASH_DURATION_MS,
  DASH_SPEED_MULTIPLIER,
  EMOTE_COOLDOWN_MS,
  FEED_COOLDOWN_MS,
  PLANKTON_RAIN_FEED_BONUS,
  PLANKTON_RAIN_FEED_COOLDOWN_MS,
  SHIELD_BREAK_POINTS,
  STARVATION_MS,
  STEER_HOLD_MS,
  STEER_SPEED_MULTIPLIER,
} from '../../src/shared/index.js';
import { FishRepository, hashSecret } from '../../src/server/db/repository.js';
import { TankWorld } from '../../src/server/sim/world.js';

describe('TankWorld simulation, feeding, starvation, durability & Top 10 (AC-5)', () => {
  let tmpDir: string;
  let dbPath: string;
  let repo: FishRepository;
  let world: TankWorld;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'fishtank-world-'));
    dbPath = join(tmpDir, 'world.sqlite');
    repo = new FishRepository(dbPath);
    world = new TankWorld({ repo, serverId: 'server-1', maxFish: 1000, nowMs: 1_700_000_000_000 });
  });

  afterEach(() => {
    repo.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('allows immediate first feed, enforces atomic 30s cooldown, 300 pts/day UTC+7 cap, and daily reset', () => {
    let t = Date.parse('2026-12-09T03:00:00.000Z'); // 10:00 UTC+7
    // Keep rain OFF for baseline normal-feeding verification (Plankton Rain bonus is tested separately)
    world.setDevRain(false, undefined, t);
    const created = world.createFish({ name: 'Béo Ú', grid: '><(((*>' }, t);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const token = created.value.playerToken;

    // Duplicate fish creation with same live token is rejected (ALREADY_HAS_FISH)
    const dup = world.createFish({ name: 'Con 2', grid: '><(((*>', existingToken: token }, t);
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.code).toBe('ALREADY_HAS_FISH');

    // First feed is DB-first: if SQLite throws SQLITE_BUSY, RAM must remain unmutated (no phantom points/cooldown)
    const feedSpy = vi.spyOn(repo, 'updateFishFeed').mockImplementationOnce(() => {
      throw new Error('SQLITE_BUSY');
    });
    expect(() => world.feedFish(token, t)).toThrow('SQLITE_BUSY');
    feedSpy.mockRestore();
    const afterFailedFeed = world.getMe(token, t).fish;
    expect(afterFailedFeed?.points).toBe(0);
    expect(afterFailedFeed?.lastFedAt).toBeNull();
    expect(afterFailedFeed?.dailyPtsFed).toBe(0);

    // First feed works IMMEDIATELY at t=0 after transient error clears
    const feed1 = world.feedFish(token, t);
    expect(feed1.ok).toBe(true);
    if (!feed1.ok) return;
    expect(feed1.value.pointsAdded).toBe(1);
    expect(feed1.value.fish.points).toBe(1);

    // Second feed within 30s fails with FEED_COOLDOWN
    const tooSoon = world.feedFish(token, t + 10_000);
    expect(tooSoon.ok).toBe(false);
    if (!tooSoon.ok) {
      expect(tooSoon.code).toBe('FEED_COOLDOWN');
      expect(tooSoon.retryAfterMs).toBe(FEED_COOLDOWN_MS - 10_000);
      expect(tooSoon.message).toContain('30 giây');
    }

    // Complete daily cap feeds (120/day)
    for (let i = 1; i < DAILY_FEED_POINTS_CAP; i += 1) {
      t += FEED_COOLDOWN_MS;
      const f = world.feedFish(token, t);
      expect(f.ok).toBe(true);
      if (f.ok) expect(f.value.pointsAdded).toBe(1);
    }

    // Next feed same UTC+7 day: resets hungerUpdatedAt but adds +0 points
    t += FEED_COOLDOWN_MS;
    const feedAfterCap = world.feedFish(token, t);
    expect(feedAfterCap.ok).toBe(true);
    if (!feedAfterCap.ok) return;
    expect(feedAfterCap.value.pointsAdded).toBe(0);
    expect(feedAfterCap.value.fish.points).toBe(DAILY_FEED_POINTS_CAP);
    expect(feedAfterCap.value.fish.hungerUpdatedAt).toBe(t);

    // Next UTC+7 day (2026-12-10 00:01 UTC+7): daily cap resets!
    const nextDay = Date.parse('2026-12-09T17:01:00.000Z');
    const feedNextDay = world.feedFish(token, nextDay);
    expect(feedNextDay.ok).toBe(true);
    if (!feedNextDay.ok) return;
    expect(feedNextDay.value.pointsAdded).toBe(1);
    expect(feedNextDay.value.fish.points).toBe(DAILY_FEED_POINTS_CAP + 1);
  });

  it('grants 10s cooldown and +2 bonus during Plankton Rain while clamping strictly to 300 pts/day cap', () => {
    let t = Date.parse('2026-12-09T03:10:05.000Z'); // 10:10:05 UTC+7 (natural Plankton Rain!)
    const created = world.createFish({ name: 'Bắt Mưa', grid: '><(((*>' }, t);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const token = created.value.playerToken;

    const first = world.feedFish(token, t);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.value.pointsAdded).toBe(PLANKTON_RAIN_FEED_BONUS);
    expect(first.value.cooldownEndsAt).toBe(t + PLANKTON_RAIN_FEED_COOLDOWN_MS);

    // 5s later -> still on 10s rain cooldown
    const tooEarly = world.feedFish(token, t + 5_000);
    expect(tooEarly.ok).toBe(false);
    if (!tooEarly.ok) {
      expect(tooEarly.code).toBe('FEED_COOLDOWN');
      expect(tooEarly.message).toContain('10 giây');
    }

    // 15s later -> succeeds with +2!
    t += PLANKTON_RAIN_FEED_COOLDOWN_MS;
    const second = world.feedFish(token, t);
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.value.pointsAdded).toBe(2);

    // Verify daily cap clamping at (DAILY_FEED_POINTS_CAP - 1) -> rain feed adds only +1 (never exceeds cap!)
    world.setDevRain(false, undefined, t);
    t += FEED_COOLDOWN_MS;
    // Currently at 4; feed (DAILY_FEED_POINTS_CAP - 5) normal times (+1 each) -> DAILY_FEED_POINTS_CAP - 1
    for (let i = 0; i < DAILY_FEED_POINTS_CAP - 5; i += 1) {
      const f = world.feedFish(token, t);
      expect(f.ok).toBe(true);
      t += FEED_COOLDOWN_MS;
    }
    world.setDevRain(true, 120, t);
    const clamped = world.feedFish(token, t);
    expect(clamped.ok).toBe(true);
    if (clamped.ok) {
      expect(clamped.value.pointsAdded).toBe(1);
      expect(clamped.value.fish.dailyPtsFed).toBe(DAILY_FEED_POINTS_CAP);
    }
  });

  it('preserves unread death log on failed createFish and acks cleanly without race on successful createFish', () => {
    const t0 = Date.parse('2026-12-09T04:00:00.000Z');
    const created = world.createFish({ name: 'Bỏ Quên', grid: '><(((*>' }, t0);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const token = created.value.playerToken;

    // Starve fish (death log sits in pendingDeathLogs before DB flush!)
    const starveTime = t0 + STARVATION_MS + 11_000;
    const out = world.step(0.1, starveTime);
    expect(out.events.some((e) => e.t === 'die' && e.cause === 'starved')).toBe(true);
    expect(out.deadFishIds).toEqual([created.value.fish.id]);

    // Failed createFish (invalid grid) must NOT acknowledge/wipe the unread death log
    const badAttempt = world.createFish(
      { name: 'Thử Sai', grid: 'abc', existingToken: token },
      starveTime + 100,
    );
    expect(badAttempt.ok).toBe(false);
    expect(world.getMe(token, starveTime + 200).deathLog?.fishName).toBe('Bỏ Quên');

    // Successful createFish cleanly acks old death log and never resurrects it on subsequent flush
    const respawn = world.createFish(
      { name: 'Cá Mới', grid: '>=<(*>', existingToken: token },
      starveTime + 300,
    );
    expect(respawn.ok).toBe(true);
    world.flushPendingMutations();
    expect(world.getMe(token, starveTime + 400).deathLog).toBeNull();
  });

  it('retains pending DB mutations if applyTickMutations throws so no deaths are lost on transient error', () => {
    const t0 = Date.parse('2026-12-09T04:00:00.000Z');
    const created = world.createFish({ name: 'Chống Mất', grid: '><(((*>' }, t0);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    world.step(0.1, t0 + STARVATION_MS + 11_000);

    const spy = vi.spyOn(repo, 'applyTickMutations').mockImplementationOnce(() => {
      throw new Error('SQLITE_BUSY');
    });

    expect(() => world.flushPendingMutations()).toThrow('SQLITE_BUSY');
    spy.mockRestore();

    // Retry flush succeeds and persists the retained death!
    world.flushPendingMutations();
    expect(repo.loadAllFish('server-1')).toHaveLength(0);
    expect(world.getMe(created.value.playerToken, t0 + STARVATION_MS + 12_000).deathLog?.cause).toBe(
      'starved',
    );

    // Periodic maintenance runs heartbeat + WAL checkpoint even during Hunting Hour
    const hbSpy = vi.spyOn(repo, 'heartbeatAndCheckpoint');
    world.setDevHunt(true, 300, t0 + STARVATION_MS + 12_000);
    world.runMaintenance(t0 + STARVATION_MS + 50_000);
    expect(hbSpy).toHaveBeenCalledTimes(1);
    hbSpy.mockRestore();
  });

  it('enforces maxFish capacity (TANK_FULL), Top 10 tie-breaking, and monotonic serverUptimeMs', () => {
    const smallWorld = new TankWorld({ repo, serverId: 'server-1', maxFish: 3, nowMs: 1000 });
    const a = smallWorld.createFish({ name: 'Cá A', grid: '><(((*>' }, 1000);
    const b = smallWorld.createFish({ name: 'Cá B', grid: '><(((*>' }, 1000);
    const c = smallWorld.createFish({ name: 'Cá C', grid: '><(((*>' }, 2000);
    expect(a.ok && b.ok && c.ok).toBe(true);

    const overflow = smallWorld.createFish({ name: 'Cá D', grid: '><(((*>' }, 3000);
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) expect(overflow.code).toBe('TANK_FULL');

    if (c.ok) smallWorld.feedFish(c.value.playerToken, 2000);
    expect(smallWorld.getLeaderboard().map((e) => e.name)).toEqual(['Cá C', 'Cá A', 'Cá B']);

    const t1 = smallWorld.step(0.1, 2100);
    const t2 = smallWorld.step(0.1, 2200);
    expect(t2.serverUptimeMs).toBeGreaterThan(t1.serverUptimeMs);
    expect(t2.serverUptimeMs - t1.serverUptimeMs).toBe(100);
  });

  it('persists hunting combat results across SQLite restart and keeps 1,000-fish hunting ticks staggered', () => {
    const peacefulTime = Date.parse('2026-12-09T14:12:00.000Z'); // 21:12 UTC+7 (neither 15m hunt nor 5m rain)
    const seeded = world.seedBotFish(1000, peacefulTime);
    expect(seeded).toBe(1000);

    let simNow = peacefulTime;
    for (let i = 0; i < 15; i += 1) {
      simNow += 100;
      world.step(0.1, simNow);
    }

    world.setDevHunt(true, 300, simNow);
    const tickTimes: number[] = [];
    let totalMotionUpdates = 0;
    const ticks = 100;
    for (let i = 1; i <= ticks; i += 1) {
      simNow += 100;
      const start = performance.now();
      const res = world.step(0.1, simNow);
      tickTimes.push(performance.now() - start);
      totalMotionUpdates += res.motionBatch?.records.length ?? 0;
    }

    world.flushSnapshot(simNow);
    const survivorCount = world.fishCount;

    // Reload from SQLite and verify exact survivor count persisted
    const reloaded = new TankWorld({ repo, serverId: 'server-1', maxFish: 1000, nowMs: simNow + 1000 });
    expect(reloaded.fishCount).toBe(survivorCount);

    tickTimes.sort((a, b) => a - b);
    const median = tickTimes[Math.floor(tickTimes.length * 0.5)] ?? 999;
    expect(median).toBeLessThan(5);
    expect(totalMotionUpdates / ticks).toBeLessThan(150);
  });

  it('supports Click-to-Lure 1.35x steer boost (with idle cruise fallback), 4.5s Dash cooldown, 4s Emote cooldown, and floating pellet pickups (Spec 005/006)', () => {
    let t = Date.parse('2026-12-09T14:12:00.000Z');
    const created = world.createFish({ name: 'Cá Đua', grid: '><(((*>' }, t);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const tokenHash = hashSecret(created.value.playerToken);

    // 1. Steer fish smoothly toward an open-water target at 1.35x boosted lure speed
    const getSnap = (ts: number) => {
      const msg = world.getSnapshotMessage(ts);
      if (msg.t !== 'snapshot') throw new Error('Expected snapshot message');
      return msg;
    };
    const snapBefore = getSnap(t);
    const meBefore = snapBefore.fish.find((f) => f[0] === created.value.fish.id)!;
    const targetX = meBefore[6] < 2000 ? meBefore[6] + 400 : meBefore[6] - 400;
    const targetY = 1200;
    expect(world.steerFish(tokenHash, targetX, targetY, t)).toBe(true);

    t += 100;
    world.step(0.1, t);
    const afterSteer = getSnap(t).fish.find((f) => f[0] === created.value.fish.id)!;
    const expectedSignX = Math.sign(targetX - meBefore[6]);
    expect(Math.sign(afterSteer[8])).toBe(expectedSignX);
    expect(Math.hypot(afterSteer[8], afterSteer[9])).toBeCloseTo(
      BASE_SWIM_SPEED * STEER_SPEED_MULTIPLIER,
      0,
    );

    // After STEER_HOLD_MS expires without input, fish settles smoothly back to base cruise speed
    t += STEER_HOLD_MS + 100;
    world.step(0.1, t);
    const afterIdle = getSnap(t).fish.find((f) => f[0] === created.value.fish.id)!;
    expect(Math.hypot(afterIdle[8], afterIdle[9])).toBeCloseTo(BASE_SWIM_SPEED, 0);

    // 2. Dash enforces 4.5s server-authoritative cooldown, boosts speed 2.4x, and decays cleanly after DASH_DURATION_MS
    const dash1 = world.dashFish(tokenHash, t);
    expect(dash1.ok).toBe(true);
    if (dash1.ok) {
      expect(dash1.cooldownEndsAt).toBe(t + DASH_COOLDOWN_MS);
    }
    t += 100;
    world.step(0.1, t);
    const duringDash = getSnap(t).fish.find((f) => f[0] === created.value.fish.id)!;
    expect(Math.hypot(duringDash[8], duringDash[9])).toBeCloseTo(
      BASE_SWIM_SPEED * DASH_SPEED_MULTIPLIER,
      0,
    );

    // After DASH_DURATION_MS expires, fish speed returns to normal cruise speed
    t += DASH_DURATION_MS + 100;
    world.step(0.1, t);
    const afterDash = getSnap(t).fish.find((f) => f[0] === created.value.fish.id)!;
    expect(Math.hypot(afterDash[8], afterDash[9])).toBeCloseTo(BASE_SWIM_SPEED, 0);

    const dashTooSoon = world.dashFish(tokenHash, t);
    expect(dashTooSoon.ok).toBe(false);
    const dashAfterCd = world.dashFish(tokenHash, t + DASH_COOLDOWN_MS + 1);
    expect(dashAfterCd.ok).toBe(true);

    // 3. Emote enforces 4s server-authoritative cooldown
    expect(world.emoteFish(tokenHash, '♥', t).ok).toBe(true);
    expect(world.emoteFish(tokenHash, '!', t + 1000).ok).toBe(false);
    expect(world.emoteFish(tokenHash, '!', t + EMOTE_COOLDOWN_MS + 1).ok).toBe(true);

    // 4. Floating pellet pool exists & steering directly into a pellet eats it for points + hunger refill
    const snapPellets = getSnap(t);
    expect(snapPellets.pellets.length).toBeGreaterThan(0);
    const firstPellet = snapPellets.pellets[0]!;
    const pointsBefore = world.getMe(created.value.playerToken, t).fish!.points;
    // Steer repeatedly with dashes/steps until fish touches the pellet
    let atePellet = false;
    for (let stepIdx = 0; stepIdx < 400; stepIdx += 1) {
      const currentPellets = getSnap(t).pellets;
      const liveP = currentPellets.find((p) => p[0] === firstPellet[0]);
      if (!liveP) {
        atePellet = true;
        break;
      }
      if (stepIdx % 10 === 0) {
        world.steerFish(tokenHash, liveP[2], liveP[3], t);
      }
      t += 100;
      const stepOut = world.step(0.1, t);
      if (stepOut.events.some((ev) => ev.t === 'pellet_eat' && ev.fishId === created.value.fish.id)) {
        atePellet = true;
        break;
      }
    }
    expect(atePellet).toBe(true);
    expect(world.getMe(created.value.playerToken, t).fish!.points).toBeGreaterThan(pointsBefore);
  });

  it('prevents self-like and duplicate 24h likes, ranks topLiked, and migrates legacy SQLite DB missing likes column', () => {
    const t0 = Date.parse('2026-12-09T14:15:00.000Z');
    const a = world.createFish({ name: 'Cá A', grid: '><(((*>' }, t0);
    const b = world.createFish({ name: 'Cá B', grid: '>=<(*>' }, t0);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;

    const hashA = hashSecret(a.value.playerToken);
    const hashB = hashSecret(b.value.playerToken);

    // Self-like blocked
    const selfLike = world.likeFish(a.value.fish.id, 'ip:1.1.1.1', hashA, t0);
    expect(selfLike.ok).toBe(false);
    if (!selfLike.ok) expect(selfLike.code).toBe('INVALID_INPUT');

    // Valid like from another player succeeds and updates topLiked
    const okLike = world.likeFish(a.value.fish.id, 'tok:B', hashB, t0);
    expect(okLike.ok).toBe(true);
    if (okLike.ok) expect(okLike.value.likes).toBe(1);
    expect(world.getTopLiked().map((e) => e.id)).toEqual([a.value.fish.id]);

    // Duplicate like within 24h blocked
    const dupLike = world.likeFish(a.value.fish.id, 'tok:B', hashB, t0 + 10_000);
    expect(dupLike.ok).toBe(false);

    // Online migration: SQLite DB created BEFORE Spec 005 (without `likes` column) upgrades seamlessly
    const legacyPath = join(tmpDir, 'legacy.sqlite');
    const rawDb = new Database(legacyPath);
    rawDb.exec(`
      CREATE TABLE fish (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        server_id TEXT NOT NULL DEFAULT 'server-1',
        token_hash TEXT NOT NULL UNIQUE,
        recovery_hash TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        ascii_grid TEXT NOT NULL,
        width_chars INTEGER NOT NULL,
        height_lines INTEGER NOT NULL,
        points INTEGER NOT NULL DEFAULT 0,
        peak_points INTEGER NOT NULL DEFAULT 0,
        shield_broken INTEGER NOT NULL DEFAULT 0,
        daily_pts_fed INTEGER NOT NULL DEFAULT 0,
        daily_pts_day TEXT NOT NULL,
        last_fed_at INTEGER,
        hunger_updated_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        x REAL NOT NULL,
        y REAL NOT NULL,
        vx REAL NOT NULL,
        vy REAL NOT NULL
      );
      INSERT INTO fish (
        server_id, token_hash, recovery_hash, name, ascii_grid, width_chars, height_lines,
        points, peak_points, shield_broken, daily_pts_fed, daily_pts_day, last_fed_at,
        hunger_updated_at, created_at, x, y, vx, vy
      ) VALUES (
        'server-1', 'old-tok', 'old-rec', 'Cá Cũ', '><(((*>', 7, 1,
        12, 12, 0, 0, '2026-12-09', NULL, 1000, 1000, 500, 500, 20, 0
      );
    `);
    rawDb.close();

    const migratedRepo = new FishRepository(legacyPath);
    try {
      const loaded = migratedRepo.loadAllFish('server-1');
      expect(loaded).toHaveLength(1);
      expect(loaded[0]?.name).toBe('Cá Cũ');
      expect(loaded[0]?.likes).toBe(0);
      migratedRepo.incrementFishLikes(loaded[0]!.id);
      expect(migratedRepo.loadAllFish('server-1')[0]?.likes).toBe(1);
    } finally {
      migratedRepo.close();
    }
  });

  it('maintains RAM-only 3-tier Wild NPC Prey (eatable 24/7 by tier, never hurts player, shared 300/day cap) (Spec 007)', () => {
    let t = Date.parse('2026-12-09T14:12:00.000Z'); // peaceful slot outside Hunting Hour
    // Wild prey exist on boot without taking any player slots or SQLite rows
    expect(world.wildPreyCount).toBeGreaterThanOrEqual(20);
    expect(world.fishCount).toBe(0);
    expect(repo.loadAllFish('server-1')).toHaveLength(0);
    expect(world.getLeaderboard()).toHaveLength(0);
    expect(DAILY_FEED_POINTS_CAP).toBe(300);

    const getSnap = (ts: number) => {
      const msg = world.getSnapshotMessage(ts);
      if (msg.t !== 'snapshot') throw new Error('Expected snapshot');
      return msg;
    };

    const rookie = world.createFish({ name: 'Tân Thủ', grid: '><(((*>' }, t);
    expect(rookie.ok).toBe(true);
    if (!rookie.ok) return;
    const rookieHash = hashSecret(rookie.value.playerToken);

    // Find a Tier 0 minnow (kind 0, eatable at 0 pts) and steer rookie directly to eat it!
    const snap0 = getSnap(t);
    const minnow = snap0.wildPrey.find((wp) => wp[1] === 0);
    expect(minnow).toBeDefined();

    let ateMinnow = false;
    for (let stepIdx = 0; stepIdx < 450; stepIdx += 1) {
      const liveM = getSnap(t).wildPrey.find((wp) => wp[0] === minnow![0]);
      if (!liveM) {
        ateMinnow = true;
        break;
      }
      if (stepIdx % 8 === 0) {
        world.steerFish(rookieHash, liveM[2], liveM[3], t);
      }
      t += 100;
      const out = world.step(0.1, t);
      if (out.events.some((ev) => ev.t === 'wild_eat' && ev.fishId === rookie.value.fish.id)) {
        ateMinnow = true;
        break;
      }
    }
    expect(ateMinnow).toBe(true);
    expect(world.getMe(rookie.value.playerToken, t).fish).not.toBeNull();
    expect(world.getMe(rookie.value.playerToken, t).fish!.points).toBeGreaterThanOrEqual(1);

    // Verify tier gating, Flee AI, multi-fish overlap, shared 300/day cap & shieldBroken persistence:
    // Create a brand-new 0-pt fish & a 25-pt veteran, place both directly on a Tier 2 rare prey (min 20 pts)
    const tiny = world.createFish({ name: 'Cá Bé', grid: '><(((*>' }, t);
    const vet = world.createFish({ name: 'Thợ Săn', grid: '><(((*>' }, t);
    expect(tiny.ok && vet.ok).toBe(true);
    if (!tiny.ok || !vet.ok) return;

    // Access internal map only to position deterministically for exact tier-gating & Flee AI verification
    const internal = world as unknown as {
      fishesById: Map<
        number,
        {
          x: number;
          y: number;
          points: number;
          peakPoints: number;
          dailyPtsFed: number;
          dailyPtsDay: string;
          shieldBroken: boolean;
          hungerUpdatedAt: number;
        }
      >;
      wildPrey: Array<{
        id: number;
        kind: 0 | 1 | 2;
        x: number;
        y: number;
        vx: number;
        vy: number;
        nextSteerAt: number;
        nextFleeCheckAt: number;
        dirty: boolean;
      }>;
    };
    const tinyFish = internal.fishesById.get(tiny.value.fish.id)!;
    const vetFish = internal.fishesById.get(vet.value.fish.id)!;

    // Flee AI check: Tier 1 Sardine (speed 78, min 5 pts) ignores tinyFish (0 pts) at 90px, then flees away from vetFish (25 pts) at 90px!
    const SARDINE_BASE_SPEED = 78;
    const fleeId = 99_002;
    internal.wildPrey.push({
      id: fleeId,
      kind: 1,
      x: 2200,
      y: 1200,
      vx: -SARDINE_BASE_SPEED,
      vy: 0,
      nextSteerAt: t + 99_999,
      nextFleeCheckAt: 0,
      dirty: false,
    });
    tinyFish.x = 2110; // 90px to the left of sardine
    tinyFish.y = 1200;
    tinyFish.points = 0;
    vetFish.x = 3400; // far away
    vetFish.y = 1200;
    vetFish.points = 25;
    vetFish.peakPoints = 25;

    t += 100;
    world.step(0.1, t);
    const sardineIgnored = internal.wildPrey.find((w) => w.id === fleeId)!;
    expect(sardineIgnored.vx).toBeLessThan(0); // Did NOT flee from 0-pt fish

    // Now move vetFish (25 pts >= 5) 90px to the left of sardine and allow flee check -> sardine flees rightward (+x) at >= 1.2x speed!
    vetFish.x = sardineIgnored.x - 90;
    vetFish.y = sardineIgnored.y;
    sardineIgnored.nextFleeCheckAt = 0;
    t += 100;
    world.step(0.1, t);
    const sardineFled = internal.wildPrey.find((w) => w.id === fleeId)!;
    expect(sardineFled.vx).toBeGreaterThan(SARDINE_BASE_SPEED * 1.2);

    // Put a Tier 2 rare prey directly on tinyFish (0 pts) while vetFish is far away -> tinyFish MUST NOT eat it AND MUST NOT die!
    const rareId = 99_001;
    internal.wildPrey.push({
      id: rareId,
      kind: 2,
      x: 1500,
      y: 1200,
      vx: 0,
      vy: 0,
      nextSteerAt: t + 9999,
      nextFleeCheckAt: t + 9999,
      dirty: false,
    });
    tinyFish.x = 1500;
    tinyFish.y = 1200;
    tinyFish.points = 0;
    vetFish.x = 3200;
    vetFish.y = 1200;
    vetFish.points = 25;
    vetFish.peakPoints = 25;

    t += 100;
    const blockedStep = world.step(0.1, t);
    expect(blockedStep.events.some((ev) => ev.t === 'wild_eat' && ev.preyId === rareId)).toBe(false);
    expect(world.getMe(tiny.value.playerToken, t).fish).not.toBeNull(); // NEVER hurt/killed!

    // Now move vetFish (25 pts >= 20) onto the SAME spot as tinyFish -> predicate skips tinyFish and vetFish eats the +8 rare prey!
    tinyFish.x = 1500;
    tinyFish.y = 1200;
    vetFish.x = 1500;
    vetFish.y = 1200;
    const liveRare = internal.wildPrey.find((w) => w.id === rareId)!;
    liveRare.x = 1500;
    liveRare.y = 1200;

    t += 100;
    const eatStep = world.step(0.1, t);
    const rareEat = eatStep.events.find((ev) => ev.t === 'wild_eat' && ev.preyId === rareId);
    expect(rareEat).toBeDefined();
    if (rareEat && rareEat.t === 'wild_eat') {
      expect(rareEat.fishId).toBe(vet.value.fish.id);
      expect(rareEat.bonus).toBe(8);
      expect(rareEat.points).toBe(33);
    }

    // Crossing SHIELD_BREAK_POINTS via wild prey breaks shield AND persists to SQLite across restart!
    expect(vetFish.points).toBeGreaterThanOrEqual(SHIELD_BREAK_POINTS);
    expect(vetFish.shieldBroken).toBe(true);
    world.flushPendingMutations();
    const reloaded = new TankWorld({ repo, serverId: 'server-1', maxFish: 1000, nowMs: t + 500 });
    const reloadedVet = reloaded.getMe(vet.value.playerToken, t + 500).fish;
    expect(reloadedVet?.points).toBe(33);
    expect(reloadedVet?.shieldBroken).toBe(true);

    // Unified 300 pts/day cap on WildPrey eating: fish already at DAILY_FEED_POINTS_CAP gets bonus=0 + hunger refill
    tinyFish.x = 400;
    tinyFish.y = 400;
    vetFish.dailyPtsFed = DAILY_FEED_POINTS_CAP;
    const cappedPreyId = 99_003;
    internal.wildPrey.push({
      id: cappedPreyId,
      kind: 0,
      x: vetFish.x,
      y: vetFish.y,
      vx: 0,
      vy: 0,
      nextSteerAt: t + 9999,
      nextFleeCheckAt: t + 9999,
      dirty: false,
    });
    const prevHunger = vetFish.hungerUpdatedAt;
    t += 500;
    const capStep = world.step(0.1, t);
    const capEat = capStep.events.find((ev) => ev.t === 'wild_eat' && ev.preyId === cappedPreyId);
    expect(capEat).toBeDefined();
    if (capEat && capEat.t === 'wild_eat') {
      expect(capEat.fishId).toBe(vet.value.fish.id);
      expect(capEat.bonus).toBe(0);
      expect(capEat.points).toBe(33);
    }
    expect(vetFish.hungerUpdatedAt).toBe(t);
    expect(vetFish.hungerUpdatedAt).toBeGreaterThan(prevHunger);
  });
});
