import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DAILY_FEED_POINTS_CAP,
  FEED_COOLDOWN_MS,
  STARVATION_MS,
} from '../../src/shared/index.js';
import { FishRepository } from '../../src/server/db/repository.js';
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

  it('allows immediate first feed, enforces atomic 60s cooldown, 60 pts/day UTC+7 cap, and daily reset', () => {
    let t = Date.parse('2026-12-09T03:00:00.000Z'); // 10:00 UTC+7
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

    // Second feed within 60s fails with FEED_COOLDOWN
    const tooSoon = world.feedFish(token, t + 30_000);
    expect(tooSoon.ok).toBe(false);
    if (!tooSoon.ok) {
      expect(tooSoon.code).toBe('FEED_COOLDOWN');
      expect(tooSoon.retryAfterMs).toBe(30_000);
    }

    // Complete 60 daily feeds
    for (let i = 1; i < DAILY_FEED_POINTS_CAP; i += 1) {
      t += FEED_COOLDOWN_MS;
      const f = world.feedFish(token, t);
      expect(f.ok).toBe(true);
      if (f.ok) expect(f.value.pointsAdded).toBe(1);
    }

    // 61st feed same UTC+7 day: resets hungerUpdatedAt but adds +0 points
    t += FEED_COOLDOWN_MS;
    const feed61 = world.feedFish(token, t);
    expect(feed61.ok).toBe(true);
    if (!feed61.ok) return;
    expect(feed61.value.pointsAdded).toBe(0);
    expect(feed61.value.fish.points).toBe(60);
    expect(feed61.value.fish.hungerUpdatedAt).toBe(t);

    // Next UTC+7 day (2026-12-10 00:01 UTC+7): daily cap resets!
    const nextDay = Date.parse('2026-12-09T17:01:00.000Z');
    const feedNextDay = world.feedFish(token, nextDay);
    expect(feedNextDay.ok).toBe(true);
    if (!feedNextDay.ok) return;
    expect(feedNextDay.value.pointsAdded).toBe(1);
    expect(feedNextDay.value.fish.points).toBe(61);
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
    const oddHour = Date.parse('2026-12-09T14:30:00.000Z');
    const seeded = world.seedBotFish(1000, oddHour);
    expect(seeded).toBe(1000);

    let simNow = oddHour;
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
});
