import {
  BITE_DAMAGE_POINTS,
  BITE_IFRAMES_MS,
  BITE_KNOCKBACK_SPEED,
  EAT_BONUS_MAX,
  EAT_BONUS_RATIO,
  FLOOR_BOTTOM_Y,
  MIN_PREY_POINTS_FOR_BONUS,
  SHIELD_BREAK_POINTS,
  SHIELD_MAX_AGE_MS,
  SIDE_MARGIN,
  WATER_TOP_Y,
  WORLD_WIDTH,
  computeFishHitbox,
  getTierForPoints,
} from '../../shared/index.js';
import type { DeathLogInsert, LiveFish } from '../db/repository.js';
import type { SpatialHashGrid } from './spatialGrid.js';

const PAIR_STRIDE = 67_108_864; // 2^26

// Reusable scratch buffers to eliminate per-tick pair-tuple GC allocations in hot hunting ticks
const scratchPairA: LiveFish[] = [];
const scratchPairB: LiveFish[] = [];
const scratchOrder: number[] = [];
const scratchDeadSet = new Set<number>();

export type CombatBox = LiveFish;

export interface EatOutcome {
  readonly predatorId: number;
  readonly predatorPoints: number;
  readonly preyId: number;
  readonly bonus: number;
  readonly x: number;
  readonly y: number;
}

export interface BiteOutcome {
  readonly attackerId: number;
  readonly victimId: number;
  readonly victimPoints: number;
  readonly lethal: boolean;
  readonly attackerPoints: number;
  readonly x: number;
  readonly y: number;
}

export interface CombatTickResult {
  readonly eats: EatOutcome[];
  readonly bites: BiteOutcome[];
  readonly bounces: Array<[number, number]>;
  readonly deadFishIds: number[];
  readonly deathLogs: DeathLogInsert[];
  readonly mutatedFishIds: Set<number>;
}

export function pairKey(idA: number, idB: number): number {
  const min = idA < idB ? idA : idB;
  const max = idA < idB ? idB : idA;
  return min * PAIR_STRIDE + max;
}

export function syncFishHitbox(fish: LiveFish): void {
  const hb = computeFishHitbox(fish.widthChars, fish.heightLines, fish.points);
  fish.width = hb.width;
  fish.height = hb.height;
}

export function updateShieldStatuses(fishes: Iterable<LiveFish>, nowMs: number): LiveFish[] {
  const newlyBroken: LiveFish[] = [];
  for (const fish of fishes) {
    if (!fish.shieldBroken) {
      if (fish.points >= SHIELD_BREAK_POINTS || nowMs - fish.createdAt >= SHIELD_MAX_AGE_MS) {
        fish.shieldBroken = true;
        newlyBroken.push(fish);
      }
    }
  }
  return newlyBroken;
}

function clampFishPosition(fish: LiveFish): void {
  const minX = SIDE_MARGIN + fish.width * 0.5;
  const maxX = WORLD_WIDTH - SIDE_MARGIN - fish.width * 0.5;
  const minY = WATER_TOP_Y + fish.height * 0.5;
  const maxY = FLOOR_BOTTOM_Y - fish.height * 0.5;
  if (fish.x < minX) fish.x = minX;
  else if (fish.x > maxX) fish.x = maxX;
  if (fish.y < minY) fish.y = minY;
  else if (fish.y > maxY) fish.y = maxY;
}

function separateAndKnockback(a: LiveFish, b: LiveFish): void {
  let dx = b.x - a.x;
  let dy = b.y - a.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 0.001) {
    dx = 1;
    dy = 0;
  } else {
    dx /= dist;
    dy /= dist;
  }

  const overlapX = (a.width + b.width) * 0.5 - Math.abs(b.x - a.x);
  const overlapY = (a.height + b.height) * 0.5 - Math.abs(b.y - a.y);
  const push = Math.max(4, Math.min(overlapX, overlapY) * 0.55 + 2);

  a.x -= dx * push;
  a.y -= dy * push;
  b.x += dx * push;
  b.y += dy * push;

  clampFishPosition(a);
  clampFishPosition(b);

  a.vx = -dx * BITE_KNOCKBACK_SPEED;
  a.vy = -dy * BITE_KNOCKBACK_SPEED;
  b.vx = dx * BITE_KNOCKBACK_SPEED;
  b.vy = dy * BITE_KNOCKBACK_SPEED;
  a.motionDirty = true;
  b.motionDirty = true;
}

function isHorizontalSwimmer(fish: LiveFish): boolean {
  return Math.abs(fish.vx) > 0 && Math.abs(fish.vx) >= Math.abs(fish.vy);
}

/**
 * Checks whether `attacker`'s front mouth edge lands inside `victim`'s rear half (tail -> center)
 * while both fish swim horizontally in the same direction with vertical alignment.
 */
function isFrontIntoRearBite(attacker: LiveFish, victim: LiveFish, dir: 1 | -1): boolean {
  const verticalAligned = Math.abs(victim.y - attacker.y) <= (attacker.height + victim.height) * 0.35;
  if (!verticalAligned) return false;

  const mouthX = attacker.x + dir * attacker.width * 0.5;
  if (dir === 1) {
    const victimRearStart = victim.x - victim.width * 0.5;
    return attacker.x < victim.x && mouthX >= victimRearStart && mouthX <= victim.x;
  }
  const victimRearEnd = victim.x + victim.width * 0.5;
  return attacker.x > victim.x && mouthX <= victimRearEnd && mouthX >= victim.x;
}

export function resolveHuntingTick(
  fishes: Iterable<LiveFish>,
  grid: SpatialHashGrid<LiveFish>,
  pairIframes: Map<number, number>,
  nowMs: number,
): CombatTickResult {
  const result: CombatTickResult = {
    eats: [],
    bites: [],
    bounces: [],
    deadFishIds: [],
    deathLogs: [],
    mutatedFishIds: new Set<number>(),
  };

  // 1. Prune expired pair i-frames to keep map bounded
  for (const [key, expiresAt] of pairIframes) {
    if (expiresAt <= nowMs) {
      pairIframes.delete(key);
    }
  }

  // 2. Single pass: break expired/20-pt shields permanently and insert unshielded fish into grid
  grid.clear();
  for (const fish of fishes) {
    if (!fish.shieldBroken) {
      if (fish.points >= SHIELD_BREAK_POINTS || nowMs - fish.createdAt >= SHIELD_MAX_AGE_MS) {
        fish.shieldBroken = true;
        result.mutatedFishIds.add(fish.id);
      } else {
        continue;
      }
    }
    grid.insert(fish);
  }

  // 3. Zero-allocation pair query + deterministic ordering for multi-collisions in the same tick
  const pairCount = grid.queryPairsInto(scratchPairA, scratchPairB);
  if (pairCount === 0) {
    return result;
  }

  scratchOrder.length = pairCount;
  for (let i = 0; i < pairCount; i += 1) {
    scratchOrder[i] = i;
  }

  scratchOrder.sort((idx1, idx2) => {
    const a1 = scratchPairA[idx1]!;
    const b1 = scratchPairB[idx1]!;
    const a2 = scratchPairA[idx2]!;
    const b2 = scratchPairB[idx2]!;
    const max1 = a1.points > b1.points ? a1.points : b1.points;
    const max2 = a2.points > b2.points ? a2.points : b2.points;
    if (max2 !== max1) return max2 - max1;
    if (a1.id !== a2.id) return a1.id - a2.id;
    return b1.id - b2.id;
  });

  scratchDeadSet.clear();

  try {
    for (let i = 0; i < pairCount; i += 1) {
      const idx = scratchOrder[i]!;
      const a = scratchPairA[idx]!;
      const b = scratchPairB[idx]!;

      if (scratchDeadSet.has(a.id) || scratchDeadSet.has(b.id)) continue;
      if (!a.shieldBroken || !b.shieldBroken) continue;

      // Re-check AABB overlap in case an earlier knockback in this tick pushed either fish away
      const stillOverlaps =
        Math.abs(a.x - b.x) < (a.width + b.width) * 0.5 &&
        Math.abs(a.y - b.y) < (a.height + b.height) * 0.5;
      if (!stillOverlaps) continue;

      const pk = pairKey(a.id, b.id);
      const iframeUntil = pairIframes.get(pk);
      if (iframeUntil !== undefined && iframeUntil > nowMs) continue;

      if (a.points !== b.points) {
        const predator = a.points > b.points ? a : b;
        const prey = a.points > b.points ? b : a;
        const bonus =
          prey.points < MIN_PREY_POINTS_FOR_BONUS
            ? 0
            : Math.min(Math.floor(prey.points * EAT_BONUS_RATIO), EAT_BONUS_MAX);

        predator.points += bonus;
        if (predator.points > predator.peakPoints) {
          predator.peakPoints = predator.points;
        }
        if (predator.points >= SHIELD_BREAK_POINTS) {
          predator.shieldBroken = true;
        }
        if (bonus > 0) {
          syncFishHitbox(predator);
        }

        scratchDeadSet.add(prey.id);
        result.deadFishIds.push(prey.id);
        result.mutatedFishIds.add(predator.id);
        result.eats.push({
          predatorId: predator.id,
          predatorPoints: predator.points,
          preyId: prey.id,
          bonus,
          x: prey.x,
          y: prey.y,
        });
        result.deathLogs.push({
          tokenHash: prey.tokenHash,
          recoveryHash: prey.recoveryHash,
          fishName: prey.name,
          peakPoints: prey.peakPoints,
          livedMs: Math.max(0, nowMs - prey.createdAt),
          cause: 'eaten',
          killerName: predator.name,
          killerTier: getTierForPoints(predator.points).tier,
          diedAt: nowMs,
        });
        continue;
      }

      // Equal-size collision: check horizontal front-into-rear bite geometry
      let attacker: LiveFish | null = null;
      let victim: LiveFish | null = null;

      if (isHorizontalSwimmer(a) && isHorizontalSwimmer(b)) {
        const dirA: 1 | -1 = a.vx > 0 ? 1 : -1;
        const dirB: 1 | -1 = b.vx > 0 ? 1 : -1;
        if (dirA === dirB) {
          if (isFrontIntoRearBite(a, b, dirA)) {
            attacker = a;
            victim = b;
          } else if (isFrontIntoRearBite(b, a, dirB)) {
            attacker = b;
            victim = a;
          }
        }
      }

      separateAndKnockback(a, b);
      pairIframes.set(pk, nowMs + BITE_IFRAMES_MS);

      if (!attacker || !victim) {
        result.bounces.push([a.id, b.id]);
        continue;
      }

      result.mutatedFishIds.add(a.id);
      result.mutatedFishIds.add(b.id);

      victim.points = Math.max(0, victim.points - BITE_DAMAGE_POINTS);
      syncFishHitbox(victim);
      const lethal = victim.points <= 0;

      if (lethal) {
        // Spec 002: award +1 if victim EVER reached >= 5 points (peakPoints)
        if (victim.peakPoints >= MIN_PREY_POINTS_FOR_BONUS) {
          attacker.points += 1;
          if (attacker.points > attacker.peakPoints) {
            attacker.peakPoints = attacker.points;
          }
          if (attacker.points >= SHIELD_BREAK_POINTS) {
            attacker.shieldBroken = true;
          }
          syncFishHitbox(attacker);
        }
        scratchDeadSet.add(victim.id);
        result.deadFishIds.push(victim.id);
        result.deathLogs.push({
          tokenHash: victim.tokenHash,
          recoveryHash: victim.recoveryHash,
          fishName: victim.name,
          peakPoints: victim.peakPoints,
          livedMs: Math.max(0, nowMs - victim.createdAt),
          cause: 'bitten',
          killerName: attacker.name,
          killerTier: getTierForPoints(attacker.points).tier,
          diedAt: nowMs,
        });
      }

      result.bites.push({
        attackerId: attacker.id,
        victimId: victim.id,
        victimPoints: victim.points,
        lethal,
        attackerPoints: attacker.points,
        x: (a.x + b.x) * 0.5,
        y: (a.y + b.y) * 0.5,
      });
    }
  } finally {
    // Release LiveFish references immediately so GC never retains dead fish across ticks
    scratchPairA.length = 0;
    scratchPairB.length = 0;
    scratchOrder.length = 0;
    scratchDeadSet.clear();
  }

  return result;
}
