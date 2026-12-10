import { describe, expect, it } from 'vitest';
import {
  BITE_IFRAMES_MS,
  SHIELD_MAX_AGE_MS,
  SPATIAL_GRID_CELL_SIZE,
  computeFishHitbox,
} from '../../src/shared/index.js';
import type { LiveFish } from '../../src/server/db/repository.js';
import { resolveHuntingTick, type CombatBox } from '../../src/server/sim/combat.js';
import {
  getHuntScheduleState,
  getPlanktonRainState,
  getUtc7DateString,
} from '../../src/server/sim/schedule.js';
import { SpatialHashGrid } from '../../src/server/sim/spatialGrid.js';

function makeFish(overrides: Partial<LiveFish> & { id: number }): LiveFish {
  const createdAt = overrides.createdAt ?? 1_700_000_000_000;
  const widthChars = overrides.widthChars ?? 7;
  const heightLines = overrides.heightLines ?? 1;
  const points = overrides.points ?? 25;
  const hb = computeFishHitbox(widthChars, heightLines, points);
  return {
    id: overrides.id,
    serverId: 'server-1',
    tokenHash: `tok-${overrides.id}`,
    recoveryHash: `rec-${overrides.id}`,
    name: `Fish-${overrides.id}`,
    asciiGrid: '><(((*>',
    widthChars,
    heightLines,
    width: hb.width,
    height: hb.height,
    points,
    peakPoints: overrides.peakPoints ?? points,
    likes: overrides.likes ?? 0,
    shieldBroken: overrides.shieldBroken ?? true,
    dailyPtsFed: 0,
    dailyPtsDay: '2026-12-09',
    lastFedAt: null,
    hungerUpdatedAt: createdAt,
    createdAt,
    x: overrides.x ?? 1000,
    y: overrides.y ?? 1000,
    vx: overrides.vx ?? 40,
    vy: overrides.vy ?? 0,
    nextSteerAt: createdAt + 5000,
    motionDirty: false,
    steerTargetX: null,
    steerTargetY: null,
    steerUntil: 0,
    dashUntil: 0,
    dashCooldownUntil: 0,
    lastEmoteAt: 0,
  };
}

describe('UTC+7 Hunting Schedule (15m/2m) & Plankton Rain (5m/60s) (AC-2 / Spec 006)', () => {
  it('activates hunting for exact 2 minutes every 15 minutes UTC+7 including :15/:30/:45 and midnight rollover', () => {
    const huntStart = Date.parse('2026-12-09T15:00:00.000Z'); // 22:00 UTC+7
    expect(getUtc7DateString(huntStart)).toBe('2026-12-09');

    const atStart = getHuntScheduleState(huntStart);
    expect(atStart.isHunting).toBe(true);
    expect(atStart.huntEndsAt).toBe(huntStart + 2 * 60_000);

    const atEnd = getHuntScheduleState(huntStart + 2 * 60_000);
    expect(atEnd.isHunting).toBe(false);
    expect(atEnd.huntEndsAt).toBeNull();
    expect(atEnd.nextHuntAt).toBe(Date.parse('2026-12-09T15:15:00.000Z')); // 22:15 UTC+7

    const quarterHour = Date.parse('2026-12-09T15:15:30.000Z'); // 22:15:30 UTC+7
    expect(getHuntScheduleState(quarterHour).isHunting).toBe(true);

    const beforeMidnight = Date.parse('2026-12-09T16:59:30.000Z');
    expect(getUtc7DateString(beforeMidnight)).toBe('2026-12-09');
    expect(getHuntScheduleState(beforeMidnight).isHunting).toBe(false);

    const atMidnight = Date.parse('2026-12-09T17:00:00.000Z');
    expect(getUtc7DateString(atMidnight)).toBe('2026-12-10');
    expect(getHuntScheduleState(atMidnight).isHunting).toBe(true);
  });

  it('activates Plankton Rain for 60s every 5 minutes without colliding with :00/:15/:30/:45 hunts', () => {
    // 22:00 UTC+7 (hunt slot) -> NEVER rain, nextRainAt = 22:05
    const atHunt = Date.parse('2026-12-09T15:00:30.000Z');
    const rHunt = getPlanktonRainState(atHunt);
    expect(rHunt.active).toBe(false);
    expect(rHunt.nextRainAt).toBe(Date.parse('2026-12-09T15:05:00.000Z'));

    // 22:05:20 UTC+7 -> rain active for 60s, nextRainAt = 22:10
    const atRain05 = Date.parse('2026-12-09T15:05:20.000Z');
    const r05 = getPlanktonRainState(atRain05);
    expect(r05.active).toBe(true);
    expect(r05.endsAt).toBe(Date.parse('2026-12-09T15:06:00.000Z'));
    expect(r05.nextRainAt).toBe(Date.parse('2026-12-09T15:10:00.000Z'));

    // 22:10:10 UTC+7 -> rain active, nextRainAt skips 22:15 hunt and points to 22:20!
    const atRain10 = Date.parse('2026-12-09T15:10:10.000Z');
    const r10 = getPlanktonRainState(atRain10);
    expect(r10.active).toBe(true);
    expect(r10.nextRainAt).toBe(Date.parse('2026-12-09T15:20:00.000Z'));

    // 22:15:10 UTC+7 (hunt slot) -> NEVER rain
    expect(getPlanktonRainState(Date.parse('2026-12-09T15:15:10.000Z')).active).toBe(false);

    // Dev override ON and OFF
    const forcedOn = getPlanktonRainState(atHunt, {
      active: true,
      endsAt: atHunt + 60_000,
      x: 1500,
      y: 1000,
    });
    expect(forcedOn.active).toBe(true);
    expect(forcedOn.x).toBe(1500);
    const forcedOff = getPlanktonRainState(atRain10, {
      active: false,
      endsAt: null,
      x: 1500,
      y: 1000,
    });
    expect(forcedOff.active).toBe(false);
  });

  it('honors DEV_MODE override for both forcing ON and forcing OFF during a natural hunt hour', () => {
    const peaceful = Date.parse('2026-12-09T14:12:00.000Z'); // 21:12 UTC+7
    expect(getHuntScheduleState(peaceful).isHunting).toBe(false);
    const forcedOn = getHuntScheduleState(peaceful, { active: true, endsAt: peaceful + 60_000 });
    expect(forcedOn.isHunting).toBe(true);
    expect(forcedOn.huntEndsAt).toBe(peaceful + 60_000);

    // Forced OFF suppresses even a natural UTC+7 15-min hunt window
    const naturalHunt = Date.parse('2026-12-09T15:01:00.000Z'); // 22:01 UTC+7
    expect(getHuntScheduleState(naturalHunt).isHunting).toBe(true);
    const forcedOff = getHuntScheduleState(naturalHunt, { active: false, endsAt: null });
    expect(forcedOff.isHunting).toBe(false);
    expect(forcedOff.huntEndsAt).toBeNull();
  });
});

describe('SpatialHashGrid accuracy & boundary cases (AC-3)', () => {
  it('matches 100% of brute-force overlapping pairs across 200 mixed-size fish (including Tier 6)', () => {
    let seed = 42;
    const rng = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const boxes: CombatBox[] = [];
    for (let i = 1; i <= 200; i += 1) {
      const points = i % 10 === 0 ? 900 : Math.floor(rng() * 120);
      const cols = i % 10 === 0 ? 10 : 3 + Math.floor(rng() * 7);
      const rows = i % 10 === 0 ? 5 : 1 + Math.floor(rng() * 4);
      boxes.push(
        makeFish({
          id: i,
          points,
          widthChars: cols,
          heightLines: rows,
          x: 500 + rng() * 1400,
          y: 500 + rng() * 1000,
        }),
      );
    }

    const grid = new SpatialHashGrid<CombatBox>(SPATIAL_GRID_CELL_SIZE);
    for (const box of boxes) grid.insert(box);

    const gridPairs = new Set(grid.queryOverlappingPairs().map(([a, b]) => `${a.id}:${b.id}`));
    const brutePairs = new Set<string>();
    for (let i = 0; i < boxes.length; i += 1) {
      const a = boxes[i]!;
      for (let j = i + 1; j < boxes.length; j += 1) {
        const b = boxes[j]!;
        if (Math.abs(a.x - b.x) < (a.width + b.width) * 0.5 && Math.abs(a.y - b.y) < (a.height + b.height) * 0.5) {
          brutePairs.add(`${a.id}:${b.id}`);
        }
      }
    }

    expect(gridPairs.size).toBeGreaterThan(0);
    expect(gridPairs).toEqual(brutePairs);

    // Exact cell boundary (x = 300), negative/beyond-world clamping, clear() reuse, and invalid cellSize guard
    grid.clear();
    expect(grid.queryOverlappingPairs()).toEqual([]);
    const edgeA = makeFish({ id: 1, x: 295, y: 300 });
    const edgeB = makeFish({ id: 2, x: 305, y: 300 });
    const negA = makeFish({ id: 3, x: -50, y: -20 });
    const negB = makeFish({ id: 4, x: -40, y: -20 });
    const farA = makeFish({ id: 5, x: 5000, y: 3000 });
    const farB = makeFish({ id: 6, x: 5010, y: 3000 });
    for (const f of [edgeA, edgeB, negA, negB, farA, farB]) grid.insert(f);
    expect(grid.queryOverlappingPairs().map(([a, b]) => `${a.id}:${b.id}`).sort()).toEqual([
      '1:2',
      '3:4',
      '5:6',
    ]);
    // findFirstOverlap fast broadphase lookup for collectibles
    expect(grid.findFirstOverlap(295, 300, 18, 18)?.id).toBe(1);
    expect(grid.findFirstOverlap(1500, 1500, 18, 18)).toBeNull();
    expect(() => new SpatialHashGrid(0)).toThrow(RangeError);
  });
});

describe('Combat engine rules & edge cases (AC-4)', () => {
  it('enforces one-way spawn shield (breaks at 2h or 20 pts, never re-activates if bitten below 20)', () => {
    const t0 = 1_700_000_000_000;
    const grid = new SpatialHashGrid<CombatBox>(SPATIAL_GRID_CELL_SIZE);
    const iframes = new Map<number, number>();

    const newborn = makeFish({ id: 1, points: 5, shieldBroken: false, createdAt: t0, x: 500, y: 500 });
    const predator = makeFish({ id: 2, points: 100, shieldBroken: true, createdAt: t0 - 10_000_000, x: 505, y: 500 });

    const protectedRes = resolveHuntingTick([newborn, predator], grid, iframes, t0 + 1000);
    expect(protectedRes.eats).toHaveLength(0);

    const afterTwoHours = resolveHuntingTick([newborn, predator], grid, iframes, t0 + SHIELD_MAX_AGE_MS);
    expect(newborn.shieldBroken).toBe(true);
    expect(afterTwoHours.eats).toHaveLength(1);
    expect(afterTwoHours.deadFishIds).toEqual([1]);

    // Fish < 2h reaches 20 pts -> shield breaks permanently, then gets rear-bitten to 18 -> stays broken!
    // Tier 2 hitbox width = 7*16*0.6 = 67.2 (half = 33.6). Place attacker at x=750 (mouth=783.6) behind victim at x=800 (rear=[766.4, 800]).
    const risingA = makeFish({ id: 3, points: 20, shieldBroken: false, createdAt: t0, x: 800, y: 800, vx: 40 });
    const risingB = makeFish({ id: 4, points: 20, shieldBroken: true, createdAt: t0, x: 750, y: 800, vx: 40 });
    const biteRes = resolveHuntingTick([risingA, risingB], grid, new Map(), t0 + 5000);
    expect(risingA.shieldBroken).toBe(true);
    expect(biteRes.bites).toHaveLength(1);
    expect(risingA.points).toBe(18);
    expect(risingA.shieldBroken).toBe(true);
  });

  it('applies anti-alt-feeding bonus (<5 pts => +0; >=5 pts => min(floor(pts*0.25), 50))', () => {
    const t0 = 1_700_000_000_000;
    const grid = new SpatialHashGrid<CombatBox>(SPATIAL_GRID_CELL_SIZE);

    const pred1 = makeFish({ id: 1, points: 40, x: 300, y: 300 });
    const tinyPrey = makeFish({ id: 2, points: 4, shieldBroken: true, x: 305, y: 300 });
    const res1 = resolveHuntingTick([pred1, tinyPrey], grid, new Map(), t0);
    expect(res1.eats[0]?.bonus).toBe(0);
    expect(pred1.points).toBe(40);

    const predMid = makeFish({ id: 5, points: 80, x: 900, y: 600 });
    const midPrey = makeFish({ id: 6, points: 40, x: 905, y: 600 });
    const resMid = resolveHuntingTick([predMid, midPrey], grid, new Map(), t0);
    expect(resMid.eats[0]?.bonus).toBe(10); // floor(40 * 0.25) = 10
    expect(predMid.points).toBe(90);

    const pred2 = makeFish({ id: 3, points: 400, x: 600, y: 600 });
    const bigPrey = makeFish({ id: 4, points: 300, x: 610, y: 600 });
    const res2 = resolveHuntingTick([pred2, bigPrey], grid, new Map(), t0);
    expect(res2.eats[0]?.bonus).toBe(50);
    expect(pred2.points).toBe(450);
    expect(pred2.peakPoints).toBe(450);
  });

  it('enforces exact front-into-rear bite geometry, vertical/nose bounce, i-frames expiry, and peakPoints>=5 lethal +1 bonus', () => {
    const t0 = 1_700_000_000_000;
    const grid = new SpatialHashGrid<CombatBox>(SPATIAL_GRID_CELL_SIZE);
    const iframes = new Map<number, number>();

    // Valid rear bite: chaser at 500 (mouth=533.6) lands inside victim rear [516.4, 550]
    const chaser = makeFish({ id: 10, points: 30, x: 500, y: 500, vx: 50, vy: 0 });
    const victim = makeFish({ id: 11, points: 30, x: 550, y: 502, vx: 30, vy: 0 });
    const bite1 = resolveHuntingTick([chaser, victim], grid, iframes, t0);
    expect(bite1.bites).toHaveLength(1);
    expect(bite1.bites[0]?.attackerId).toBe(10);
    expect(victim.points).toBe(28);
    expect(iframes.size).toBe(1);

    // Within 2s i-frames: blocked
    chaser.x = 500;
    victim.x = 520;
    const blocked = resolveHuntingTick([chaser, victim], grid, iframes, t0 + BITE_IFRAMES_MS - 100);
    expect(blocked.bites).toHaveLength(0);
    expect(blocked.eats).toHaveLength(0);

    // After 2s i-frames expire: entry is pruned and interaction resolves again
    const afterExpiry = resolveHuntingTick([chaser, victim], grid, iframes, t0 + BITE_IFRAMES_MS + 10);
    expect(afterExpiry.eats).toHaveLength(1); // chaser (30) now eats victim (28)
    expect(iframes.size).toBe(0);

    // Leftward rear bite (dir === -1): chaser at 2550 (mouth=2516.4) lands inside victim rear [2500, 2533.6]
    const leftVictim = makeFish({ id: 14, points: 30, x: 2500, y: 500, vx: -30, vy: 0 });
    const leftChaser = makeFish({ id: 15, points: 30, x: 2550, y: 500, vx: -50, vy: 0 });
    const leftBite = resolveHuntingTick([leftVictim, leftChaser], grid, new Map(), t0);
    expect(leftBite.bites).toHaveLength(1);
    expect(leftBite.bites[0]?.attackerId).toBe(15);
    expect(leftVictim.points).toBe(28);

    // Head-on collision -> neutral bounce
    const left = makeFish({ id: 20, points: 30, x: 900, y: 900, vx: 40, vy: 0 });
    const right = makeFish({ id: 21, points: 30, x: 940, y: 900, vx: -40, vy: 0 });
    expect(resolveHuntingTick([left, right], grid, new Map(), t0).bites).toHaveLength(0);

    // Vertical collision (vx = 0, vy = ±40) -> neutral bounce (NEVER a rear bite!)
    const topV = makeFish({ id: 22, points: 30, x: 1100, y: 900, vx: 0, vy: 40 });
    const botV = makeFish({ id: 23, points: 30, x: 1105, y: 910, vx: 0, vy: 40 });
    const vertRes = resolveHuntingTick([topV, botV], grid, new Map(), t0);
    expect(vertRes.bites).toHaveLength(0);
    expect(vertRes.bounces).toHaveLength(1);

    // Nose-to-nose same direction overlap (b.x - a.x = 2px -> mouth past victim center!) -> neutral bounce
    const noseA = makeFish({ id: 24, points: 30, x: 1300, y: 900, vx: 40, vy: 0 });
    const noseB = makeFish({ id: 25, points: 30, x: 1302, y: 900, vx: 40, vy: 0 });
    const noseRes = resolveHuntingTick([noseA, noseB], grid, new Map(), t0);
    expect(noseRes.bites).toHaveLength(0);
    expect(noseRes.bounces).toHaveLength(1);

    // Lethal bite on victim with peakPoints >= 5 awards +1 bonus to attacker!
    // Tier 1 width = 7*12*0.6 = 50.4 (half=25.2). Attacker at 1500 (mouth=1525.2), victim at 1540 (rear=[1514.8, 1540]).
    const killer1 = makeFish({ id: 30, points: 2, peakPoints: 2, shieldBroken: true, x: 1500, y: 1200, vx: 40 });
    const veteranPrey = makeFish({ id: 31, points: 2, peakPoints: 12, shieldBroken: true, x: 1540, y: 1200, vx: 20 });
    const lethalVeteran = resolveHuntingTick([killer1, veteranPrey], grid, new Map(), t0);
    expect(lethalVeteran.bites[0]?.lethal).toBe(true);
    expect(lethalVeteran.deadFishIds).toEqual([31]);
    expect(lethalVeteran.deathLogs[0]?.cause).toBe('bitten');
    expect(lethalVeteran.deathLogs[0]?.peakPoints).toBe(12);
    expect(killer1.points).toBe(3); // +1 bonus because victim's peakPoints (12) >= 5!

    // Lethal bite on victim with peakPoints < 5 awards +0 bonus (anti-alt-feeding)
    const killer2 = makeFish({ id: 32, points: 2, peakPoints: 2, shieldBroken: true, x: 1800, y: 1200, vx: 40 });
    const rookiePrey = makeFish({ id: 33, points: 2, peakPoints: 4, shieldBroken: true, x: 1840, y: 1200, vx: 20 });
    const lethalRookie = resolveHuntingTick([killer2, rookiePrey], grid, new Map(), t0);
    expect(lethalRookie.bites[0]?.lethal).toBe(true);
    expect(killer2.points).toBe(2);
  });

  it('re-checks AABB overlap after knockback in 3-way multi-collision', () => {
    const t0 = 1_700_000_000_000;
    const grid = new SpatialHashGrid<CombatBox>(SPATIAL_GRID_CELL_SIZE);

    // Big eats Mid and Small deterministically
    const big = makeFish({ id: 1, points: 100, x: 500, y: 500 });
    const mid = makeFish({ id: 2, points: 50, x: 505, y: 500 });
    const small = makeFish({ id: 3, points: 10, x: 510, y: 500 });
    const res = resolveHuntingTick([small, mid, big], grid, new Map(), t0);
    expect(res.deadFishIds).toEqual([2, 3]);
    expect(res.eats.every((e) => e.predatorId === 1)).toBe(true);

    // 3-way knockback separation (mutation-proof check of stillOverlaps!):
    // Tier 2 (points 5..19) width = 67.2, height = 20.
    // Initially: A(1000,1000) & B(1040,1015) overlap (dx=40<67.2, dy=15<20);
    //            B(1040,1015) & C(975,1030) overlap (dx=65<67.2, dy=15<20);
    //            A(1000,1000) & C(975,1030) do NOT overlap (dy=30>=20), so A never kills C!
    // After (A,B) bounce apart, B moves right to x≈1044.45 -> |B.x - C.x| ≈ 69.45 >= 67.2,
    // so stillOverlaps MUST reject (B,C) and prevent B(15) from eating C(14).
    const fishA = makeFish({ id: 10, points: 15, x: 1000, y: 1000, vx: 40, vy: 0 });
    const fishB = makeFish({ id: 11, points: 15, x: 1040, y: 1015, vx: -40, vy: 0 });
    const fishC = makeFish({ id: 12, points: 14, x: 975, y: 1030, vx: 0, vy: 0 });
    const triRes = resolveHuntingTick([fishA, fishB, fishC], grid, new Map(), t0);
    expect(triRes.bounces).toEqual([[10, 11]]);
    expect(triRes.eats).toHaveLength(0);
    expect(triRes.deadFishIds).toEqual([]);
  });
});
