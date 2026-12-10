import {
  SHIELD_BREAK_POINTS,
  SHIELD_MAX_AGE_MS,
  getTierForPoints,
  type EvolutionTier,
} from '../../shared/index.js';

export const DEFAULT_SPRITE_CACHE_MAX = 250;

export interface ClientFishEntity {
  readonly id: number;
  readonly name: string;
  readonly asciiGrid: string;
  readonly lines: readonly string[];
  readonly mirroredLines: readonly string[];
  points: number;
  likes: number;
  readonly createdAt: number;
  shieldBroken: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facingDir: 1 | -1;
  lastMotionAt: number;
}

export interface SpriteKeyParts {
  readonly id: number;
  readonly tier: EvolutionTier['tier'];
  readonly dir: 1 | -1;
  readonly hasShield: boolean;
}

export function isFishShieldActive(fish: ClientFishEntity, nowMs: number): boolean {
  if (fish.shieldBroken) return false;
  if (fish.points >= SHIELD_BREAK_POINTS) return false;
  return nowMs - fish.createdAt < SHIELD_MAX_AGE_MS;
}

export function buildSpriteKey(parts: SpriteKeyParts): string {
  return `${parts.id}:${parts.tier}:${parts.dir}:${parts.hasShield ? 1 : 0}`;
}

interface CacheEntry<TSurface> {
  readonly fishId: number;
  readonly surface: TSurface;
}

/**
 * Lazy viewport-driven LRU SpriteCache (default cap: 250 sprites) to prevent
 * Safari iOS GPU/VRAM crashes while smoothly rendering up to 1,000 live fish.
 */
export class SpriteCache<TSurface> {
  private readonly maxEntries: number;
  private readonly entries = new Map<string, CacheEntry<TSurface>>();
  private readonly keysByFishId = new Map<number, Set<string>>();

  constructor(maxEntries: number = DEFAULT_SPRITE_CACHE_MAX) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new RangeError(`SpriteCache maxEntries must be >= 1, got ${String(maxEntries)}`);
    }
    this.maxEntries = maxEntries;
  }

  get size(): number {
    return this.entries.size;
  }

  hasFish(fishId: number): boolean {
    const keys = this.keysByFishId.get(fishId);
    return keys !== undefined && keys.size > 0;
  }

  getOrCreate(
    fish: ClientFishEntity,
    nowMs: number,
    renderFn: (
      key: string,
      fish: ClientFishEntity,
      tier: EvolutionTier,
      hasShield: boolean,
    ) => TSurface,
  ): TSurface {
    const tier = getTierForPoints(fish.points);
    const hasShield = isFishShieldActive(fish, nowMs);
    const key = buildSpriteKey({
      id: fish.id,
      tier: tier.tier,
      dir: fish.facingDir,
      hasShield,
    });

    const existing = this.entries.get(key);
    if (existing !== undefined) {
      // Promote to most-recently-used in O(1) via Map insertion order
      this.entries.delete(key);
      this.entries.set(key, existing);
      return existing.surface;
    }

    const surface = renderFn(key, fish, tier, hasShield);
    this.entries.set(key, { fishId: fish.id, surface });

    let fishKeys = this.keysByFishId.get(fish.id);
    if (!fishKeys) {
      fishKeys = new Set<string>();
      this.keysByFishId.set(fish.id, fishKeys);
    }
    fishKeys.add(key);

    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const evicted = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      if (evicted) {
        const ownerKeys = this.keysByFishId.get(evicted.fishId);
        if (ownerKeys) {
          ownerKeys.delete(oldestKey);
          if (ownerKeys.size === 0) {
            this.keysByFishId.delete(evicted.fishId);
          }
        }
      }
    }

    return surface;
  }

  evictFish(fishId: number): void {
    const keys = this.keysByFishId.get(fishId);
    if (!keys) return;
    for (const key of keys) {
      this.entries.delete(key);
    }
    this.keysByFishId.delete(fishId);
  }

  clear(): void {
    this.entries.clear();
    this.keysByFishId.clear();
  }
}
