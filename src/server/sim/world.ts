import {
  BASE_SWIM_SPEED,
  DAILY_FEED_POINTS_CAP,
  DASH_COOLDOWN_MS,
  DASH_DURATION_MS,
  DASH_SPEED_MULTIPLIER,
  EMOTE_COOLDOWN_MS,
  FEED_COOLDOWN_MS,
  FLOOR_BOTTOM_Y,
  HUNT_SPEED_MULTIPLIER,
  HUNT_STEER_MAX_MS,
  HUNT_STEER_MIN_MS,
  MAX_FISH_PER_SERVER,
  MAX_WILD_PREY,
  MAX_WORLD_PELLETS,
  NORMAL_STEER_MAX_MS,
  NORMAL_STEER_MIN_MS,
  PELLET_POINTS,
  PLANKTON_RAIN_FEED_BONUS,
  PLANKTON_RAIN_FEED_COOLDOWN_MS,
  SHIELD_BREAK_POINTS,
  SIDE_MARGIN,
  SPATIAL_GRID_CELL_SIZE,
  STARVATION_MS,
  STEER_ARRIVAL_RADIUS,
  STEER_EPSILON_V,
  STEER_HOLD_MS,
  STEER_SPEED_MULTIPLIER,
  WATER_TOP_Y,
  WILD_PREY_MIN_PLAYER_POINTS,
  WILD_PREY_POINTS,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  computeFishHitbox,
  generateRandomFishGrid,
  getTierForPoints,
  validateAndNormalizeAsciiGrid,
  validateFishName,
  type ApiErrorCode,
  type CreateFishResponse,
  type EmoteKind,
  type FeedFishResponse,
  type FishCompactTuple,
  type FishSelf,
  type HuntScheduleState,
  type LeaderboardEntry,
  type LikeFishResponse,
  type MeResponse,
  type MotionBatch,
  type MotionRecord,
  type PelletCompactTuple,
  type PelletKindCode,
  type PlanktonRainState,
  type RecoverResponse,
  type RotateRecoveryResponse,
  type WildPreyCompactTuple,
  type WildPreyKindCode,
  type WsServerMessage,
} from '../../shared/index.js';
import {
  FishRepository,
  generatePlayerToken,
  generateRecoveryCode,
  hashSecret,
  normalizeRecoveryCode,
  type DeathLogInsert,
  type LiveFish,
  type NewFishRecord,
  type TickFishMutation,
} from '../db/repository.js';
import { resolveHuntingTick, syncFishHitbox, updateShieldStatuses } from './combat.js';
import {
  getHuntScheduleState,
  getPlanktonRainState,
  getUtc7DateString,
  type DevHuntOverride,
  type DevRainOverride,
} from './schedule.js';
import { SpatialHashGrid } from './spatialGrid.js';

const STARVE_SWEEP_INTERVAL_MS = 10_000;
const SNAPSHOT_INTERVAL_MS = 30_000;
const HEARTBEAT_CHECKPOINT_INTERVAL_MS = 30_000;
const PRUNE_INTERVAL_MS = 3_600_000;
const LEADERBOARD_TOP_N = 10;
const PELLET_SPAWN_INTERVAL_MS = 1800;
const PELLET_RAIN_SPAWN_INTERVAL_MS = 800;
const INITIAL_PELLET_COUNT = 36;
const WILD_PREY_SPAWN_INTERVAL_MS = 2200;
const WILD_PREY_RAIN_SPAWN_INTERVAL_MS = 1000;
const WILD_SYNC_INTERVAL_MS = 1200;
const INITIAL_WILD_PREY_COUNT = 32;
const MAX_RARE_WILD_PREY = 5;
const LIKE_DEDUP_TTL_MS = 86_400_000;
const MAX_LIKE_DEDUP_ENTRIES = 10_000;

interface WildPreySpec {
  readonly speed: number;
  readonly halfW: number;
  readonly halfH: number;
  readonly fleeRadius: number;
}

const WILD_PREY_SPECS: readonly [WildPreySpec, WildPreySpec, WildPreySpec] = [
  { speed: 52, halfW: 17, halfH: 9, fleeRadius: 0 }, // 0: Minnow (+1, Tier 1+)
  { speed: 78, halfW: 24, halfH: 11, fleeRadius: 165 }, // 1: Sardine (+3, Tier 2+)
  { speed: 102, halfW: 32, halfH: 17, fleeRadius: 205 }, // 2: Glowing Rare (+8, Tier 3+)
] as const;

interface WorldPellet {
  readonly id: number;
  readonly kind: PelletKindCode;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface WildPrey {
  readonly id: number;
  readonly kind: WildPreyKindCode;
  x: number;
  y: number;
  vx: number;
  vy: number;
  nextSteerAt: number;
  nextFleeCheckAt: number;
  dirty: boolean;
}

function toPelletCompactTuple(p: WorldPellet): PelletCompactTuple {
  return [
    p.id,
    p.kind,
    Math.round(p.x * 10) / 10,
    Math.round(p.y * 10) / 10,
    Math.round(p.vx * 10) / 10,
    Math.round(p.vy * 10) / 10,
  ];
}

function toWildPreyCompactTuple(p: WildPrey): WildPreyCompactTuple {
  return [
    p.id,
    p.kind,
    Math.round(p.x * 10) / 10,
    Math.round(p.y * 10) / 10,
    Math.round(p.vx * 10) / 10,
    Math.round(p.vy * 10) / 10,
  ];
}

export type WorldOpResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly code: ApiErrorCode;
      readonly message: string;
      readonly retryAfterMs?: number;
    };

export interface TickOutput {
  readonly serverUptimeMs: number;
  readonly motionBatch: MotionBatch | null;
  readonly events: WsServerMessage[];
  readonly deadFishIds: readonly number[];
  readonly leaderboardDirty: boolean;
  readonly huntStateChanged: boolean;
  readonly isHunting: boolean;
}

export interface TankWorldOptions {
  readonly repo: FishRepository;
  readonly serverId: string;
  readonly maxFish?: number;
  readonly nowMs?: number;
  readonly devForceHunt?: boolean;
  readonly rng?: () => number;
}

export function toFishSelf(fish: LiveFish): FishSelf {
  return {
    id: fish.id,
    serverId: fish.serverId,
    name: fish.name,
    asciiGrid: fish.asciiGrid,
    widthChars: fish.widthChars,
    heightLines: fish.heightLines,
    points: fish.points,
    peakPoints: fish.peakPoints,
    likes: fish.likes,
    shieldBroken: fish.shieldBroken,
    dailyPtsFed: fish.dailyPtsFed,
    dailyPtsDay: fish.dailyPtsDay,
    lastFedAt: fish.lastFedAt,
    hungerUpdatedAt: fish.hungerUpdatedAt,
    createdAt: fish.createdAt,
    x: fish.x,
    y: fish.y,
    vx: fish.vx,
    vy: fish.vy,
  };
}

export function toFishCompactTuple(fish: LiveFish): FishCompactTuple {
  return [
    fish.id,
    fish.name,
    fish.asciiGrid,
    fish.points,
    fish.createdAt,
    fish.shieldBroken ? 1 : 0,
    Math.round(fish.x * 10) / 10,
    Math.round(fish.y * 10) / 10,
    Math.round(fish.vx * 10) / 10,
    Math.round(fish.vy * 10) / 10,
    fish.likes,
  ];
}

export class TankWorld {
  readonly serverId: string;
  readonly maxFish: number;
  private readonly repo: FishRepository;
  private readonly rng: () => number;
  private readonly bootTimeMs: number;
  private readonly fishesById = new Map<number, LiveFish>();
  private readonly fishIdByTokenHash = new Map<string, number>();
  private readonly pairIframes = new Map<number, number>();
  private readonly spatialGrid = new SpatialHashGrid<LiveFish>(SPATIAL_GRID_CELL_SIZE);

  private devHuntOverride: DevHuntOverride | null;
  private devRainOverride: DevRainOverride | null = null;
  private lastHuntActive: boolean;
  private lastRainActive: boolean;
  private lastStarveSweepAt: number;
  private lastSnapshotAt: number;
  private lastHeartbeatAt: number;
  private lastPruneAt: number;
  private lastLeaderboardSignature = '';
  private leaderboardDirtyFlag = false;
  private readonly pendingUpdatedIds = new Set<number>();
  private readonly pendingDeadIds = new Set<number>();
  private readonly pendingDeathLogs = new Map<string, DeathLogInsert>();
  private readonly pellets: WorldPellet[] = [];
  private readonly wildPrey: WildPrey[] = [];
  private readonly recentLikes = new Map<string, number>();
  private nextPelletId = 1;
  private nextWildPreyId = 1;
  private lastPelletSpawnAt: number;
  private lastWildSpawnAt: number;
  private lastWildSyncAt: number;

  constructor(options: TankWorldOptions) {
    this.repo = options.repo;
    this.serverId = options.serverId;
    this.maxFish = options.maxFish ?? MAX_FISH_PER_SERVER;
    this.rng = options.rng ?? Math.random;
    const now = options.nowMs ?? Date.now();
    this.bootTimeMs = now;
    this.devHuntOverride = options.devForceHunt ? { active: true, endsAt: null } : null;

    // Apply downtime grace period (scoped to serverId) and prune expired death logs on boot
    this.repo.applyDowntimeGrace(this.serverId, now);
    this.repo.pruneOldDeathLogs(now);

    const initialHunt = getHuntScheduleState(now, this.devHuntOverride);
    this.lastHuntActive = initialHunt.isHunting;
    this.lastRainActive = getPlanktonRainState(now, this.devRainOverride).active;

    const loaded = this.repo.loadAllFish(this.serverId);
    const steerMin = this.lastHuntActive ? HUNT_STEER_MIN_MS : NORMAL_STEER_MIN_MS;
    const steerMax = this.lastHuntActive ? HUNT_STEER_MAX_MS : NORMAL_STEER_MAX_MS;
    for (const fish of loaded) {
      fish.nextSteerAt = now + this.randomRange(steerMin, steerMax);
      this.fishesById.set(fish.id, fish);
      this.fishIdByTokenHash.set(fish.tokenHash, fish.id);
    }

    this.lastStarveSweepAt = now;
    this.lastSnapshotAt = now;
    this.lastHeartbeatAt = now;
    this.lastPruneAt = now;
    this.lastPelletSpawnAt = now;
    this.lastWildSpawnAt = now;
    this.lastWildSyncAt = now;
    for (let i = 0; i < INITIAL_PELLET_COUNT; i += 1) {
      this.spawnPellet(null);
    }
    for (let i = 0; i < INITIAL_WILD_PREY_COUNT; i += 1) {
      this.spawnWildPrey(null, now);
    }
    this.lastLeaderboardSignature = this.computeCombinedLeaderboardSignature(
      this.getLeaderboard(),
      this.getTopLiked(),
    );
  }

  get fishCount(): number {
    return this.fishesById.size;
  }

  getUptimeMs(nowMs: number): number {
    return Math.max(0, Math.floor(nowMs - this.bootTimeMs)) >>> 0;
  }

  getHuntState(nowMs: number): HuntScheduleState {
    return getHuntScheduleState(nowMs, this.devHuntOverride);
  }

  getRainState(nowMs: number): PlanktonRainState {
    return getPlanktonRainState(nowMs, this.devRainOverride);
  }

  setDevRain(
    active: boolean,
    durationSec: number | undefined,
    nowMs: number,
  ): { readonly rain: PlanktonRainState; readonly changed: boolean } {
    const endsAt =
      durationSec !== undefined && durationSec > 0 ? nowMs + durationSec * 1000 : null;
    const x = Math.round(WORLD_WIDTH * 0.5 + (this.rng() - 0.5) * 1400);
    const y = Math.round((WATER_TOP_Y + FLOOR_BOTTOM_Y) * 0.5 + (this.rng() - 0.5) * 600);
    this.devRainOverride = { active, endsAt, x, y };

    const rain = this.getRainState(nowMs);
    const changed = rain.active !== this.lastRainActive;
    if (changed) {
      this.lastRainActive = rain.active;
    }
    return { rain, changed };
  }

  setDevHunt(
    active: boolean,
    durationSec: number | undefined,
    nowMs: number,
  ): { readonly hunt: HuntScheduleState; readonly changed: boolean } {
    const endsAt =
      durationSec !== undefined && durationSec > 0 ? nowMs + durationSec * 1000 : null;
    this.devHuntOverride = { active, endsAt };

    const hunt = this.getHuntState(nowMs);
    const changed = hunt.isHunting !== this.lastHuntActive;
    if (changed) {
      this.lastHuntActive = hunt.isHunting;
      if (!hunt.isHunting) {
        this.pairIframes.clear();
      } else {
        for (const fish of this.fishesById.values()) {
          fish.nextSteerAt = nowMs + this.randomRange(0, HUNT_STEER_MAX_MS);
        }
      }
    }
    return { hunt, changed };
  }

  createFish(
    input: { readonly name: string; readonly grid: string; readonly existingToken?: string },
    nowMs: number,
  ): WorldOpResult<CreateFishResponse & { readonly spawnEvent: WsServerMessage }> {
    const existingHash = input.existingToken ? hashSecret(input.existingToken) : undefined;
    if (existingHash && this.fishIdByTokenHash.has(existingHash)) {
      return {
        ok: false,
        code: 'ALREADY_HAS_FISH',
        message: 'Bạn đang nuôi một con cá sống trên server này.',
      };
    }

    if (this.fishesById.size >= this.maxFish) {
      return {
        ok: false,
        code: 'TANK_FULL',
        message: `Bể đang đầy ${this.maxFish}/${this.maxFish} cá. Hãy quan sát và thử lại khi có chỗ trống.`,
      };
    }

    const nameRes = validateFishName(input.name);
    if (!nameRes.ok) {
      return { ok: false, code: 'INVALID_INPUT', message: nameRes.error };
    }
    const gridRes = validateAndNormalizeAsciiGrid(input.grid);
    if (!gridRes.ok) {
      return { ok: false, code: 'INVALID_INPUT', message: gridRes.error };
    }

    const playerToken = generatePlayerToken();
    const recoveryCode = generateRecoveryCode();
    const normalizedRecovery = normalizeRecoveryCode(recoveryCode);
    if (!normalizedRecovery) {
      throw new Error('Generated invalid recovery code');
    }

    const tokenHash = hashSecret(playerToken);
    const recoveryHash = hashSecret(normalizedRecovery);
    const hb = computeFishHitbox(gridRes.value.widthChars, gridRes.value.heightLines, 0);

    const x = this.randomRange(SIDE_MARGIN + hb.width, WORLD_WIDTH - SIDE_MARGIN - hb.width);
    const y = this.randomRange(WATER_TOP_Y + hb.height, FLOOR_BOTTOM_Y - hb.height);
    const { vx, vy } = this.randomVelocity(0, this.lastHuntActive);
    const today = getUtc7DateString(nowMs);

    if (existingHash && this.pendingDeathLogs.has(existingHash)) {
      this.flushPendingMutations();
    }

    const id = this.repo.insertFish({
      serverId: this.serverId,
      tokenHash,
      recoveryHash,
      name: nameRes.value,
      asciiGrid: gridRes.value.grid,
      widthChars: gridRes.value.widthChars,
      heightLines: gridRes.value.heightLines,
      points: 0,
      peakPoints: 0,
      shieldBroken: false,
      dailyPtsFed: 0,
      dailyPtsDay: today,
      lastFedAt: null,
      hungerUpdatedAt: nowMs,
      createdAt: nowMs,
      x,
      y,
      vx,
      vy,
    });

    const steerMin = this.lastHuntActive ? HUNT_STEER_MIN_MS : NORMAL_STEER_MIN_MS;
    const steerMax = this.lastHuntActive ? HUNT_STEER_MAX_MS : NORMAL_STEER_MAX_MS;

    const live: LiveFish = {
      id,
      serverId: this.serverId,
      tokenHash,
      recoveryHash,
      name: nameRes.value,
      asciiGrid: gridRes.value.grid,
      widthChars: gridRes.value.widthChars,
      heightLines: gridRes.value.heightLines,
      width: hb.width,
      height: hb.height,
      points: 0,
      peakPoints: 0,
      likes: 0,
      shieldBroken: false,
      dailyPtsFed: 0,
      dailyPtsDay: today,
      lastFedAt: null,
      hungerUpdatedAt: nowMs,
      createdAt: nowMs,
      x,
      y,
      vx,
      vy,
      nextSteerAt: nowMs + this.randomRange(steerMin, steerMax),
      motionDirty: false,
      steerTargetX: null,
      steerTargetY: null,
      steerUntil: 0,
      dashUntil: 0,
      dashCooldownUntil: 0,
      lastEmoteAt: 0,
    };

    this.fishesById.set(id, live);
    this.fishIdByTokenHash.set(tokenHash, id);
    this.leaderboardDirtyFlag = true;

    // Auto-acknowledge prior death log only AFTER new fish is committed and registered in RAM
    if (existingHash) {
      this.repo.acknowledgeDeathLog(existingHash);
    }

    return {
      ok: true,
      value: {
        fish: toFishSelf(live),
        playerToken,
        recoveryCode,
        spawnEvent: { t: 'spawn', fish: toFishCompactTuple(live) },
      },
    };
  }

  feedFish(
    playerToken: string,
    nowMs: number,
  ): WorldOpResult<FeedFishResponse & { readonly feedEvent: WsServerMessage }> {
    const tokenHash = hashSecret(playerToken);
    const fishId = this.fishIdByTokenHash.get(tokenHash);
    if (fishId === undefined) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Không tìm thấy con cá đang sống của bạn.',
      };
    }
    const fish = this.fishesById.get(fishId);
    if (!fish) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Không tìm thấy con cá đang sống của bạn.',
      };
    }

    const rainActive = this.getRainState(nowMs).active;
    const effectiveCooldownMs = rainActive ? PLANKTON_RAIN_FEED_COOLDOWN_MS : FEED_COOLDOWN_MS;
    const feedGain = rainActive ? PLANKTON_RAIN_FEED_BONUS : 1;

    if (fish.lastFedAt !== null) {
      const elapsed = nowMs - fish.lastFedAt;
      if (elapsed < effectiveCooldownMs) {
        const cooldownSec = Math.round(effectiveCooldownMs / 1000);
        return {
          ok: false,
          code: 'FEED_COOLDOWN',
          message: rainActive
            ? `Mưa Phù Du: vui lòng đợi hết ${cooldownSec} giây chờ giữa mỗi lần vớt mồi.`
            : `Cá đang tiêu hóa, vui lòng đợi hết thời gian chờ ${cooldownSec} giây.`,
          retryAfterMs: effectiveCooldownMs - elapsed,
        };
      }
    }

    const today = getUtc7DateString(nowMs);
    const nextDailyPtsDay = today;
    let nextDailyPtsFed = fish.dailyPtsDay === today ? fish.dailyPtsFed : 0;
    const remainingDaily = Math.max(0, DAILY_FEED_POINTS_CAP - nextDailyPtsFed);
    const pointsAdded = Math.min(feedGain, remainingDaily);
    let nextPoints = fish.points;
    let nextPeakPoints = fish.peakPoints;
    let nextShieldBroken = fish.shieldBroken;

    if (pointsAdded > 0) {
      nextPoints += pointsAdded;
      if (nextPoints > nextPeakPoints) {
        nextPeakPoints = nextPoints;
      }
      nextDailyPtsFed += pointsAdded;
      if (nextPoints >= SHIELD_BREAK_POINTS) {
        nextShieldBroken = true;
      }
    }

    // Commit to SQLite FIRST so a transient DB error never mutates RAM (no phantom points/cooldown split-brain)
    this.repo.updateFishFeed(fish.id, {
      points: nextPoints,
      peakPoints: nextPeakPoints,
      shieldBroken: nextShieldBroken,
      dailyPtsFed: nextDailyPtsFed,
      dailyPtsDay: nextDailyPtsDay,
      lastFedAt: nowMs,
      hungerUpdatedAt: nowMs,
    });

    fish.dailyPtsDay = nextDailyPtsDay;
    fish.dailyPtsFed = nextDailyPtsFed;
    fish.points = nextPoints;
    fish.peakPoints = nextPeakPoints;
    fish.shieldBroken = nextShieldBroken;
    fish.lastFedAt = nowMs;
    fish.hungerUpdatedAt = nowMs;
    if (pointsAdded > 0) {
      syncFishHitbox(fish);
      this.leaderboardDirtyFlag = true;
    }

    return {
      ok: true,
      value: {
        fish: toFishSelf(fish),
        pointsAdded,
        cooldownEndsAt: nowMs + effectiveCooldownMs,
        feedEvent: {
          t: 'feed',
          fishId: fish.id,
          points: fish.points,
          shieldBroken: fish.shieldBroken ? 1 : 0,
          x: Math.round(fish.x * 10) / 10,
          y: Math.round(fish.y * 10) / 10,
        },
      },
    };
  }

  getMe(playerToken: string | undefined, nowMs: number): MeResponse {
    if (!playerToken) {
      return { fish: null, deathLog: null, serverNow: nowMs };
    }
    const tokenHash = hashSecret(playerToken);
    const fishId = this.fishIdByTokenHash.get(tokenHash);
    if (fishId !== undefined) {
      const fish = this.fishesById.get(fishId);
      if (fish) {
        return { fish: toFishSelf(fish), deathLog: null, serverNow: nowMs };
      }
    }
    if (this.pendingDeathLogs.has(tokenHash)) {
      this.flushPendingMutations();
    }
    const log = this.repo.getDeathLogByTokenHash(tokenHash);
    return {
      fish: null,
      deathLog: log && !log.acknowledged ? log : null,
      serverNow: nowMs,
    };
  }

  recover(rawCode: string): WorldOpResult<RecoverResponse> {
    // Validate syntax BEFORE flushing pending DB mutations
    const normalized = normalizeRecoveryCode(rawCode);
    if (!normalized) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        message: 'Mã khôi phục không đúng định dạng (FISH-XXXX-XXXX-XXXX).',
      };
    }

    this.flushPendingMutations();

    const recoveryHash = hashSecret(normalized);
    const newToken = generatePlayerToken();
    const newTokenHash = hashSecret(newToken);
    const lookup = this.repo.recoverByRecoveryHash(this.serverId, recoveryHash, newTokenHash);

    if (lookup.kind === 'not_found') {
      return { ok: false, code: 'NOT_FOUND', message: 'Không tìm thấy cá với mã khôi phục này.' };
    }

    if (lookup.kind === 'dead') {
      return {
        ok: true,
        value: {
          fish: null,
          playerToken: null,
          deathLog: lookup.deathLog,
        },
      };
    }

    const fish = this.fishesById.get(lookup.fishId);
    if (!fish) {
      return { ok: false, code: 'NOT_FOUND', message: 'Không tìm thấy cá với mã khôi phục này.' };
    }

    // Revoke old token in memory immediately
    this.fishIdByTokenHash.delete(fish.tokenHash);
    fish.tokenHash = newTokenHash;
    this.fishIdByTokenHash.set(newTokenHash, fish.id);

    return {
      ok: true,
      value: {
        fish: toFishSelf(fish),
        playerToken: newToken,
        deathLog: null,
      },
    };
  }

  rotateRecoveryCode(playerToken: string): WorldOpResult<RotateRecoveryResponse> {
    const tokenHash = hashSecret(playerToken);
    const fishId = this.fishIdByTokenHash.get(tokenHash);
    if (fishId === undefined) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Không tìm thấy cá đang sống.' };
    }
    const fish = this.fishesById.get(fishId);
    if (!fish) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Không tìm thấy cá đang sống.' };
    }

    const recoveryCode = generateRecoveryCode();
    const normalized = normalizeRecoveryCode(recoveryCode);
    if (!normalized) {
      throw new Error('Generated invalid recovery code');
    }
    const recoveryHash = hashSecret(normalized);
    this.repo.rotateRecoveryHash(fish.id, recoveryHash);
    fish.recoveryHash = recoveryHash;

    return { ok: true, value: { recoveryCode } };
  }

  ackDeathLog(playerToken: string): boolean {
    const tokenHash = hashSecret(playerToken);
    // Only flush pending DB queue if this specific token actually has an unflushed death log
    if (this.pendingDeathLogs.has(tokenHash)) {
      this.flushPendingMutations();
    }
    // Check read-only first so garbage tokens never acquire SQLite write locks
    const existing = this.repo.getDeathLogByTokenHash(tokenHash);
    if (!existing || existing.acknowledged) {
      return false;
    }
    return this.repo.acknowledgeDeathLog(tokenHash);
  }

  steerFish(tokenHash: string, targetX: number, targetY: number, nowMs: number): boolean {
    const fishId = this.fishIdByTokenHash.get(tokenHash);
    if (fishId === undefined) return false;
    const fish = this.fishesById.get(fishId);
    if (!fish) return false;
    if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) return false;

    const minX = SIDE_MARGIN + fish.width * 0.5;
    const maxX = WORLD_WIDTH - SIDE_MARGIN - fish.width * 0.5;
    const minY = WATER_TOP_Y + fish.height * 0.5;
    const maxY = FLOOR_BOTTOM_Y - fish.height * 0.5;
    const clampedX = Math.max(minX, Math.min(maxX, targetX));
    const clampedY = Math.max(minY, Math.min(maxY, targetY));
    fish.steerTargetX = clampedX;
    fish.steerTargetY = clampedY;
    fish.steerUntil = nowMs + STEER_HOLD_MS;

    const dx = clampedX - fish.x;
    const dy = clampedY - fish.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 1) {
      const speed = this.computeFishSpeed(fish, this.lastHuntActive, nowMs);
      fish.vx = (dx / dist) * speed;
      fish.vy = (dy / dist) * speed;
      fish.motionDirty = true;
    }
    return true;
  }

  dashFish(
    tokenHash: string,
    nowMs: number,
  ):
    | { readonly ok: true; readonly fishId: number; readonly cooldownEndsAt: number }
    | { readonly ok: false; readonly retryAfterMs: number } {
    const fishId = this.fishIdByTokenHash.get(tokenHash);
    if (fishId === undefined) return { ok: false, retryAfterMs: 0 };
    const fish = this.fishesById.get(fishId);
    if (!fish) return { ok: false, retryAfterMs: 0 };

    if (nowMs < fish.dashCooldownUntil) {
      return { ok: false, retryAfterMs: fish.dashCooldownUntil - nowMs };
    }

    fish.dashUntil = nowMs + DASH_DURATION_MS;
    fish.dashCooldownUntil = nowMs + DASH_COOLDOWN_MS;

    const mag = Math.hypot(fish.vx, fish.vy);
    const dirX = mag > 0.1 ? fish.vx / mag : 1;
    const dirY = mag > 0.1 ? fish.vy / mag : 0;
    const dashSpeed = this.computeFishSpeed(fish, this.lastHuntActive, nowMs);
    fish.vx = dirX * dashSpeed;
    fish.vy = dirY * dashSpeed;
    fish.motionDirty = true;

    return { ok: true, fishId: fish.id, cooldownEndsAt: fish.dashCooldownUntil };
  }

  emoteFish(
    tokenHash: string,
    emote: EmoteKind,
    nowMs: number,
  ): { readonly ok: true; readonly fishId: number; readonly emote: EmoteKind } | { readonly ok: false } {
    const fishId = this.fishIdByTokenHash.get(tokenHash);
    if (fishId === undefined) return { ok: false };
    const fish = this.fishesById.get(fishId);
    if (!fish) return { ok: false };
    if (nowMs - fish.lastEmoteAt < EMOTE_COOLDOWN_MS) return { ok: false };

    fish.lastEmoteAt = nowMs;
    return { ok: true, fishId: fish.id, emote };
  }

  likeFish(
    targetFishId: number,
    clientIp: string,
    voterTokenHash: string | undefined,
    nowMs: number,
  ): WorldOpResult<LikeFishResponse> {
    const target = this.fishesById.get(targetFishId);
    if (!target) {
      return { ok: false, code: 'NOT_FOUND', message: 'Không tìm thấy con cá này trong bể.' };
    }
    if (voterTokenHash && target.tokenHash === voterTokenHash) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        message: 'Bạn không thể tự thả tim cho cá của chính mình.',
      };
    }

    // Only trust tokenHash as voter identity if it belongs to a registered living fish;
    // forged/unknown/revoked X-Player-Token headers fall back to client IP to prevent like spam!
    const isVerifiedLiveVoter =
      voterTokenHash !== undefined && this.fishIdByTokenHash.has(voterTokenHash);
    const effectiveVoterKey = isVerifiedLiveVoter ? `tok:${voterTokenHash}` : `ip:${clientIp}`;
    const dedupKey = `${effectiveVoterKey}:${targetFishId}`;
    const prevExpiry = this.recentLikes.get(dedupKey);
    if (prevExpiry !== undefined && prevExpiry > nowMs) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        message: 'Bạn đã thả tim cho con cá này trong hôm nay rồi.',
      };
    }

    // DB-first increment
    this.repo.incrementFishLikes(targetFishId);
    target.likes += 1;
    this.leaderboardDirtyFlag = true;

    if (this.recentLikes.size >= MAX_LIKE_DEDUP_ENTRIES) {
      const targetSize = Math.floor(MAX_LIKE_DEDUP_ENTRIES * 0.8);
      for (const [k, exp] of this.recentLikes) {
        if (exp <= nowMs || this.recentLikes.size > targetSize) {
          this.recentLikes.delete(k);
        }
        if (this.recentLikes.size <= targetSize) break;
      }
    }
    this.recentLikes.set(dedupKey, nowMs + LIKE_DEDUP_TTL_MS);

    return { ok: true, value: { fishId: target.id, likes: target.likes } };
  }

  get pelletCount(): number {
    return this.pellets.length;
  }

  get wildPreyCount(): number {
    return this.wildPrey.length;
  }

  seedBotFish(count: number, nowMs: number): number {
    const allowed = Math.min(count, Math.max(0, this.maxFish - this.fishesById.size));
    if (allowed === 0) return 0;

    const today = getUtc7DateString(nowMs);
    const batchRecords: NewFishRecord[] = [];
    const baseCount = this.fishesById.size;

    for (let i = 0; i < allowed; i += 1) {
      const grid = generateRandomFishGrid(this.rng);
      const parsed = validateAndNormalizeAsciiGrid(grid);
      if (!parsed.ok) continue;

      const points = Math.floor(this.rng() * 180);
      const shieldBroken = points >= SHIELD_BREAK_POINTS || this.rng() < 0.8;
      const hb = computeFishHitbox(parsed.value.widthChars, parsed.value.heightLines, points);
      const x = this.randomRange(SIDE_MARGIN + hb.width, WORLD_WIDTH - SIDE_MARGIN - hb.width);
      const y = this.randomRange(WATER_TOP_Y + hb.height, FLOOR_BOTTOM_Y - hb.height);
      const { vx, vy } = this.randomVelocity(points, this.lastHuntActive);
      const tokenHash = hashSecret(generatePlayerToken());
      const recoveryHash = hashSecret(`FISHBOT${i}${nowMs}${this.rng()}`);
      const name = `Bot ${baseCount + batchRecords.length + 1}`;
      const createdAt = nowMs - Math.floor(this.rng() * 3 * 3_600_000);

      batchRecords.push({
        serverId: this.serverId,
        tokenHash,
        recoveryHash,
        name,
        asciiGrid: parsed.value.grid,
        widthChars: parsed.value.widthChars,
        heightLines: parsed.value.heightLines,
        points,
        peakPoints: points,
        shieldBroken,
        dailyPtsFed: 0,
        dailyPtsDay: today,
        lastFedAt: nowMs - 120_000,
        hungerUpdatedAt: nowMs,
        createdAt,
        x,
        y,
        vx,
        vy,
      });
    }

    const ids = this.repo.insertFishBatch(batchRecords);
    for (let i = 0; i < batchRecords.length; i += 1) {
      const rec = batchRecords[i];
      const id = ids[i];
      if (!rec || id === undefined) continue;
      const hb = computeFishHitbox(rec.widthChars, rec.heightLines, rec.points);
      const fish: LiveFish = {
        ...rec,
        id,
        likes: 0,
        width: hb.width,
        height: hb.height,
        nextSteerAt:
          nowMs +
          this.randomRange(
            0,
            this.lastHuntActive ? HUNT_STEER_MAX_MS : NORMAL_STEER_MAX_MS,
          ),
        motionDirty: false,
        steerTargetX: null,
        steerTargetY: null,
        steerUntil: 0,
        dashUntil: 0,
        dashCooldownUntil: 0,
        lastEmoteAt: 0,
      };
      this.fishesById.set(id, fish);
      this.fishIdByTokenHash.set(rec.tokenHash, id);
    }

    if (ids.length > 0) {
      this.leaderboardDirtyFlag = true;
    }
    return ids.length;
  }

  getLeaderboard(): LeaderboardEntry[] {
    const top: LiveFish[] = [];
    for (const fish of this.fishesById.values()) {
      let insertAt = top.length;
      for (let i = 0; i < top.length; i += 1) {
        const cur = top[i]!;
        const better =
          fish.points > cur.points ||
          (fish.points === cur.points &&
            (fish.createdAt < cur.createdAt ||
              (fish.createdAt === cur.createdAt && fish.id < cur.id)));
        if (better) {
          insertAt = i;
          break;
        }
      }
      if (insertAt < LEADERBOARD_TOP_N) {
        top.splice(insertAt, 0, fish);
        if (top.length > LEADERBOARD_TOP_N) {
          top.pop();
        }
      }
    }
    return top.map((f) => ({
      id: f.id,
      name: f.name,
      points: f.points,
      likes: f.likes,
      tier: getTierForPoints(f.points).tier,
      createdAt: f.createdAt,
    }));
  }

  getTopLiked(): LeaderboardEntry[] {
    const top: LiveFish[] = [];
    for (const fish of this.fishesById.values()) {
      if (fish.likes <= 0) continue;
      let insertAt = top.length;
      for (let i = 0; i < top.length; i += 1) {
        const cur = top[i]!;
        const better =
          fish.likes > cur.likes ||
          (fish.likes === cur.likes &&
            (fish.points > cur.points ||
              (fish.points === cur.points && fish.id < cur.id)));
        if (better) {
          insertAt = i;
          break;
        }
      }
      if (insertAt < LEADERBOARD_TOP_N) {
        top.splice(insertAt, 0, fish);
        if (top.length > LEADERBOARD_TOP_N) {
          top.pop();
        }
      }
    }
    return top.map((f) => ({
      id: f.id,
      name: f.name,
      points: f.points,
      likes: f.likes,
      tier: getTierForPoints(f.points).tier,
      createdAt: f.createdAt,
    }));
  }

  consumeLeaderboardIfChanged(): {
    readonly leaderboard: LeaderboardEntry[];
    readonly topLiked: LeaderboardEntry[];
  } | null {
    if (!this.leaderboardDirtyFlag) {
      return null;
    }
    this.leaderboardDirtyFlag = false;
    const leaderboard = this.getLeaderboard();
    const topLiked = this.getTopLiked();
    const sig = this.computeCombinedLeaderboardSignature(leaderboard, topLiked);
    if (sig === this.lastLeaderboardSignature) {
      return null;
    }
    this.lastLeaderboardSignature = sig;
    return { leaderboard, topLiked };
  }

  getSnapshotMessage(nowMs: number): WsServerMessage {
    const tuples: FishCompactTuple[] = [];
    for (const fish of this.fishesById.values()) {
      tuples.push(toFishCompactTuple(fish));
    }
    return {
      t: 'snapshot',
      serverId: this.serverId,
      serverNow: nowMs,
      maxFish: this.maxFish,
      world: {
        w: WORLD_WIDTH,
        h: WORLD_HEIGHT,
        waterTop: WATER_TOP_Y,
        floorBottom: FLOOR_BOTTOM_Y,
      },
      hunt: this.getHuntState(nowMs),
      rain: this.getRainState(nowMs),
      fish: tuples,
      pellets: this.pellets.map(toPelletCompactTuple),
      wildPrey: this.wildPrey.map(toWildPreyCompactTuple),
      leaderboard: this.getLeaderboard(),
      topLiked: this.getTopLiked(),
    };
  }

  flushPendingMutations(): void {
    if (
      this.pendingUpdatedIds.size === 0 &&
      this.pendingDeadIds.size === 0 &&
      this.pendingDeathLogs.size === 0
    ) {
      return;
    }

    const updatedFish: TickFishMutation[] = [];
    for (const id of this.pendingUpdatedIds) {
      if (this.pendingDeadIds.has(id)) continue;
      const f = this.fishesById.get(id);
      if (!f) continue;
      updatedFish.push({
        id: f.id,
        points: f.points,
        peakPoints: f.peakPoints,
        shieldBroken: f.shieldBroken,
        dailyPtsFed: f.dailyPtsFed,
        dailyPtsDay: f.dailyPtsDay,
        hungerUpdatedAt: f.hungerUpdatedAt,
        x: f.x,
        y: f.y,
        vx: f.vx,
        vy: f.vy,
      });
    }

    const deadFishIds = Array.from(this.pendingDeadIds);
    const deathLogs = Array.from(this.pendingDeathLogs.values());

    // Commit to SQLite FIRST; only clear pending queues AFTER commit succeeds (no split-brain on error!)
    this.repo.applyTickMutations({ updatedFish, deadFishIds, deathLogs });

    this.pendingUpdatedIds.clear();
    this.pendingDeadIds.clear();
    this.pendingDeathLogs.clear();
  }

  flushSnapshot(nowMs: number): void {
    this.flushPendingMutations();
    this.repo.savePositionSnapshot(Array.from(this.fishesById.values()), nowMs);
    this.lastSnapshotAt = nowMs;
    this.lastHeartbeatAt = nowMs;
  }

  /**
   * Periodic SQLite maintenance (30s snapshot outside hunt, 30s heartbeat + WAL checkpoint
   * even during hunt, and hourly 30d death_logs pruning). Kept out of the 10Hz hot step() path.
   */
  runMaintenance(nowMs: number): void {
    if (!this.lastHuntActive && nowMs - this.lastSnapshotAt >= SNAPSHOT_INTERVAL_MS) {
      this.flushSnapshot(nowMs);
    } else if (nowMs - this.lastHeartbeatAt >= HEARTBEAT_CHECKPOINT_INTERVAL_MS) {
      this.lastHeartbeatAt = nowMs;
      this.repo.heartbeatAndCheckpoint(nowMs);
    }

    if (nowMs - this.lastPruneAt >= PRUNE_INTERVAL_MS) {
      this.lastPruneAt = nowMs;
      this.repo.pruneOldDeathLogs(nowMs);
    }
  }

  step(dtSec: number, nowMs: number): TickOutput {
    const events: WsServerMessage[] = [];
    const tickDeadIds: number[] = [];
    const huntState = this.getHuntState(nowMs);
    const isHunting = huntState.isHunting;
    const huntStateChanged = isHunting !== this.lastHuntActive;

    if (huntStateChanged) {
      this.lastHuntActive = isHunting;
      events.push({ t: 'hunt_state', hunt: huntState, serverNow: nowMs });
      if (!isHunting) {
        this.pairIframes.clear();
      } else {
        for (const fish of this.fishesById.values()) {
          fish.nextSteerAt = nowMs + this.randomRange(0, HUNT_STEER_MAX_MS);
        }
      }
    }

    const rainState = this.getRainState(nowMs);
    if (rainState.active !== this.lastRainActive) {
      this.lastRainActive = rainState.active;
      events.push({ t: 'rain_state', rain: rainState, serverNow: nowMs });
    }

    const fishCount = this.fishesById.size;
    const huntRadius = Math.max(500, Math.min(1600, 450 + Math.sqrt(fishCount) * 35));
    const centerX = WORLD_WIDTH * 0.5;
    const centerY = (WATER_TOP_Y + FLOOR_BOTTOM_Y) * 0.5;

    // 1. Advance positions, wall bounces, active lure steering, dash decay & staggered AI re-steer
    for (const fish of this.fishesById.values()) {
      // Decay active dash back to normal speed smoothly
      if (fish.dashUntil > 0 && nowMs >= fish.dashUntil) {
        fish.dashUntil = 0;
        const mag = Math.hypot(fish.vx, fish.vy);
        if (mag > 0.1) {
          const normalSpeed = this.computeFishSpeed(fish, isHunting, nowMs);
          fish.vx = (fish.vx / mag) * normalSpeed;
          fish.vy = (fish.vy / mag) * normalSpeed;
          fish.motionDirty = true;
        }
      }

      fish.x += fish.vx * dtSec;
      fish.y += fish.vy * dtSec;

      const minX = SIDE_MARGIN + fish.width * 0.5;
      const maxX = WORLD_WIDTH - SIDE_MARGIN - fish.width * 0.5;
      const minY = WATER_TOP_Y + fish.height * 0.5;
      const maxY = FLOOR_BOTTOM_Y - fish.height * 0.5;

      let bounced = false;
      if (fish.x < minX) {
        fish.x = minX;
        fish.vx = Math.abs(fish.vx);
        bounced = true;
      } else if (fish.x > maxX) {
        fish.x = maxX;
        fish.vx = -Math.abs(fish.vx);
        bounced = true;
      }

      if (fish.y < minY) {
        fish.y = minY;
        fish.vy = Math.abs(fish.vy);
        bounced = true;
      } else if (fish.y > maxY) {
        fish.y = maxY;
        fish.vy = -Math.abs(fish.vy);
        bounced = true;
      }

      if (bounced) {
        fish.motionDirty = true;
      }

      // Click-to-Lure active steering (reverts seamlessly to auto-swim on arrival or after 6s)
      if (fish.steerTargetX !== null && fish.steerTargetY !== null) {
        const dx = fish.steerTargetX - fish.x;
        const dy = fish.steerTargetY - fish.y;
        const dist = Math.hypot(dx, dy);
        if (nowMs >= fish.steerUntil || dist <= STEER_ARRIVAL_RADIUS) {
          fish.steerTargetX = null;
          fish.steerTargetY = null;
          const mag = Math.hypot(fish.vx, fish.vy);
          if (mag > 0.1) {
            const cruiseSpeed = this.computeFishSpeed(fish, isHunting, nowMs);
            fish.vx = (fish.vx / mag) * cruiseSpeed;
            fish.vy = (fish.vy / mag) * cruiseSpeed;
            fish.motionDirty = true;
          }
          fish.nextSteerAt = nowMs + this.randomRange(1500, 3500);
        } else {
          const speed = this.computeFishSpeed(fish, isHunting, nowMs);
          const nextVx = (dx / dist) * speed;
          const nextVy = (dy / dist) * speed;
          if (Math.abs(nextVx - fish.vx) + Math.abs(nextVy - fish.vy) >= STEER_EPSILON_V) {
            fish.vx = nextVx;
            fish.vy = nextVy;
            fish.motionDirty = true;
          }
          continue;
        }
      }

      if (nowMs >= fish.nextSteerAt) {
        const prevVx = fish.vx;
        const prevVy = fish.vy;
        const nextVel = this.pickSteerVelocity(
          fish,
          isHunting,
          centerX,
          centerY,
          huntRadius,
          nowMs,
        );
        fish.vx = nextVel.vx;
        fish.vy = nextVel.vy;
        fish.nextSteerAt =
          nowMs +
          this.randomRange(
            isHunting ? HUNT_STEER_MIN_MS : NORMAL_STEER_MIN_MS,
            isHunting ? HUNT_STEER_MAX_MS : NORMAL_STEER_MAX_MS,
          );
        if (Math.abs(fish.vx - prevVx) + Math.abs(fish.vy - prevVy) >= STEER_EPSILON_V) {
          fish.motionDirty = true;
        }
      }
    }

    // 1b. Floating collectibles (Shrimp ,~>, Star (★), Pearl (@)) & 3-tier Wild NPC Prey
    const pelletInterval = rainState.active
      ? PELLET_RAIN_SPAWN_INTERVAL_MS
      : PELLET_SPAWN_INTERVAL_MS;
    if (
      this.pellets.length < MAX_WORLD_PELLETS &&
      nowMs - this.lastPelletSpawnAt >= pelletInterval
    ) {
      this.lastPelletSpawnAt = nowMs;
      const spawned = this.spawnPellet(rainState.active ? rainState : null);
      events.push({ t: 'pellet_spawn', pellet: toPelletCompactTuple(spawned) });
    }

    const wildInterval = rainState.active
      ? WILD_PREY_RAIN_SPAWN_INTERVAL_MS
      : WILD_PREY_SPAWN_INTERVAL_MS;
    if (
      this.wildPrey.length < MAX_WILD_PREY &&
      nowMs - this.lastWildSpawnAt >= wildInterval
    ) {
      this.lastWildSpawnAt = nowMs;
      const spawned = this.spawnWildPrey(rainState.active ? rainState : null, nowMs);
      events.push({ t: 'wild_spawn', prey: toWildPreyCompactTuple(spawned) });
    }

    const hasPlayers = this.fishesById.size > 0;
    const needGridForPreyOrPellets =
      hasPlayers && (this.pellets.length > 0 || this.wildPrey.length > 0);
    if (needGridForPreyOrPellets) {
      this.spatialGrid.clear();
      for (const fish of this.fishesById.values()) {
        this.spatialGrid.insert(fish);
      }
    }

    let today: string | null = null;
    if (this.pellets.length > 0) {
      for (let i = this.pellets.length - 1; i >= 0; i -= 1) {
        const p = this.pellets[i]!;
        p.x += p.vx * dtSec;
        p.y += p.vy * dtSec;
        if (p.x < SIDE_MARGIN + 20) {
          p.x = SIDE_MARGIN + 20;
          p.vx = Math.abs(p.vx);
        } else if (p.x > WORLD_WIDTH - SIDE_MARGIN - 20) {
          p.x = WORLD_WIDTH - SIDE_MARGIN - 20;
          p.vx = -Math.abs(p.vx);
        }
        if (p.y < WATER_TOP_Y + 24) {
          p.y = WATER_TOP_Y + 24;
          p.vy = Math.abs(p.vy);
        } else if (p.y > FLOOR_BOTTOM_Y - 24) {
          p.y = FLOOR_BOTTOM_Y - 24;
          p.vy = p.kind === 2 ? 0 : -Math.abs(p.vy) * 0.5;
        }

        const eatenBy = hasPlayers ? this.spatialGrid.findFirstOverlap(p.x, p.y, 18, 18) : null;

        if (eatenBy) {
          if (today === null) {
            today = getUtc7DateString(nowMs);
          }
          if (eatenBy.dailyPtsDay !== today) {
            eatenBy.dailyPtsDay = today;
            eatenBy.dailyPtsFed = 0;
          }
          const rawValue = PELLET_POINTS[p.kind];
          const remaining = Math.max(0, DAILY_FEED_POINTS_CAP - eatenBy.dailyPtsFed);
          const bonus = Math.min(rawValue, remaining);
          if (bonus > 0) {
            eatenBy.points += bonus;
            if (eatenBy.points > eatenBy.peakPoints) {
              eatenBy.peakPoints = eatenBy.points;
            }
            eatenBy.dailyPtsFed += bonus;
            if (eatenBy.points >= SHIELD_BREAK_POINTS) {
              eatenBy.shieldBroken = true;
            }
            syncFishHitbox(eatenBy);
            this.leaderboardDirtyFlag = true;
          }
          eatenBy.hungerUpdatedAt = nowMs;
          this.pendingUpdatedIds.add(eatenBy.id);
          this.pellets.splice(i, 1);
          events.push({
            t: 'pellet_eat',
            pelletId: p.id,
            fishId: eatenBy.id,
            points: eatenBy.points,
            bonus,
            kind: p.kind,
            x: Math.round(p.x * 10) / 10,
            y: Math.round(p.y * 10) / 10,
          });
        }
      }
    }

    // 1c. Wild NPC Prey movement, Flee AI (tier 1 & 2), 24/7 tier-gated eating (NEVER hurts player)
    if (this.wildPrey.length > 0) {
      for (let i = this.wildPrey.length - 1; i >= 0; i -= 1) {
        const prey = this.wildPrey[i]!;
        const spec = WILD_PREY_SPECS[prey.kind];
        const minPlayerPts = WILD_PREY_MIN_PLAYER_POINTS[prey.kind];

        prey.x += prey.vx * dtSec;
        prey.y += prey.vy * dtSec;

        const minX = SIDE_MARGIN + spec.halfW + 10;
        const maxX = WORLD_WIDTH - SIDE_MARGIN - spec.halfW - 10;
        const minY = WATER_TOP_Y + spec.halfH + 14;
        const maxY = FLOOR_BOTTOM_Y - spec.halfH - 18;
        if (prey.x < minX) {
          prey.x = minX;
          prey.vx = Math.abs(prey.vx);
          prey.dirty = true;
        } else if (prey.x > maxX) {
          prey.x = maxX;
          prey.vx = -Math.abs(prey.vx);
          prey.dirty = true;
        }
        if (prey.y < minY) {
          prey.y = minY;
          prey.vy = Math.abs(prey.vy);
          prey.dirty = true;
        } else if (prey.y > maxY) {
          prey.y = maxY;
          prey.vy = -Math.abs(prey.vy);
          prey.dirty = true;
        }

        // Flee reflex for Sardines & Glowing Rare prey when an eligible predator approaches
        if (hasPlayers && spec.fleeRadius > 0 && nowMs >= prey.nextFleeCheckAt) {
          prey.nextFleeCheckAt = nowMs + 250;
          const threat = this.spatialGrid.findFirstOverlap(
            prey.x,
            prey.y,
            spec.fleeRadius,
            spec.fleeRadius,
            (f) => f.points >= minPlayerPts,
          );
          if (threat) {
            let fx = prey.x - threat.x;
            let fy = prey.y - threat.y;
            const dist = Math.hypot(fx, fy);
            if (dist < 0.1) {
              fx = prey.vx >= 0 ? 1 : -1;
              fy = 0;
            } else {
              fx /= dist;
              fy /= dist;
            }
            const fleeSpeed = spec.speed * 1.28;
            prey.vx = fx * fleeSpeed;
            prey.vy = fy * fleeSpeed * 0.85;
            prey.nextSteerAt = nowMs + 1400;
            prey.dirty = true;
          }
        }

        if (nowMs >= prey.nextSteerAt) {
          const angle = this.rng() * Math.PI * 2;
          prey.vx = Math.cos(angle) * spec.speed;
          prey.vy = Math.sin(angle) * spec.speed * 0.55;
          prey.nextSteerAt = nowMs + this.randomRange(2500, 5200);
          prey.dirty = true;
        }

        if (hasPlayers) {
          const eatenBy = this.spatialGrid.findFirstOverlap(
            prey.x,
            prey.y,
            spec.halfW + 6,
            spec.halfH + 6,
            (f) => f.points >= minPlayerPts,
          );
          if (eatenBy) {
            if (today === null) {
              today = getUtc7DateString(nowMs);
            }
            if (eatenBy.dailyPtsDay !== today) {
              eatenBy.dailyPtsDay = today;
              eatenBy.dailyPtsFed = 0;
            }
            const rawValue = WILD_PREY_POINTS[prey.kind];
            const remaining = Math.max(0, DAILY_FEED_POINTS_CAP - eatenBy.dailyPtsFed);
            const bonus = Math.min(rawValue, remaining);
            if (bonus > 0) {
              eatenBy.points += bonus;
              if (eatenBy.points > eatenBy.peakPoints) {
                eatenBy.peakPoints = eatenBy.points;
              }
              eatenBy.dailyPtsFed += bonus;
              if (eatenBy.points >= SHIELD_BREAK_POINTS) {
                eatenBy.shieldBroken = true;
              }
              syncFishHitbox(eatenBy);
              this.leaderboardDirtyFlag = true;
            }
            eatenBy.hungerUpdatedAt = nowMs;
            this.pendingUpdatedIds.add(eatenBy.id);
            this.wildPrey.splice(i, 1);
            events.push({
              t: 'wild_eat',
              preyId: prey.id,
              fishId: eatenBy.id,
              points: eatenBy.points,
              bonus,
              kind: prey.kind,
              x: Math.round(prey.x * 10) / 10,
              y: Math.round(prey.y * 10) / 10,
            });
          }
        }
      }

      if (nowMs - this.lastWildSyncAt >= WILD_SYNC_INTERVAL_MS) {
        this.lastWildSyncAt = nowMs;
        const synced: WildPreyCompactTuple[] = [];
        for (const prey of this.wildPrey) {
          if (prey.dirty) {
            prey.dirty = false;
            synced.push(toWildPreyCompactTuple(prey));
          }
        }
        if (synced.length > 0) {
          events.push({ t: 'wild_sync', prey: synced });
        }
      }
    }

    // 2. Hunting combat OR non-hunting shield expiration check
    if (isHunting) {
      const combat = resolveHuntingTick(
        this.fishesById.values(),
        this.spatialGrid,
        this.pairIframes,
        nowMs,
      );
      if (combat.eats.length > 0 || combat.bites.length > 0 || combat.deadFishIds.length > 0) {
        this.leaderboardDirtyFlag = true;
      }
      for (const eat of combat.eats) {
        events.push({
          t: 'eat',
          predatorId: eat.predatorId,
          predatorPoints: eat.predatorPoints,
          preyId: eat.preyId,
          bonus: eat.bonus,
          x: Math.round(eat.x * 10) / 10,
          y: Math.round(eat.y * 10) / 10,
        });
      }
      for (const bite of combat.bites) {
        events.push({
          t: 'bite',
          attackerId: bite.attackerId,
          victimId: bite.victimId,
          victimPoints: bite.victimPoints,
          x: Math.round(bite.x * 10) / 10,
          y: Math.round(bite.y * 10) / 10,
        });
        if (bite.lethal) {
          events.push({
            t: 'die',
            fishId: bite.victimId,
            cause: 'bitten',
            killerId: bite.attackerId,
            killerPoints: bite.attackerPoints,
          });
        }
      }

      for (const id of combat.deadFishIds) {
        this.removeFishFromMemory(id);
        this.pendingUpdatedIds.delete(id);
        this.pendingDeadIds.add(id);
        tickDeadIds.push(id);
      }
      for (const log of combat.deathLogs) {
        this.pendingDeathLogs.set(log.tokenHash, log);
      }
      for (const id of combat.mutatedFishIds) {
        if (this.pendingDeadIds.has(id)) continue;
        this.pendingUpdatedIds.add(id);
      }
    } else {
      const broken = updateShieldStatuses(this.fishesById.values(), nowMs);
      for (const f of broken) {
        this.pendingUpdatedIds.add(f.id);
      }
    }

    // 3. Periodic starvation sweep (every 10s; ES2015 Map allows safe deletion during iteration)
    if (nowMs - this.lastStarveSweepAt >= STARVE_SWEEP_INTERVAL_MS) {
      this.lastStarveSweepAt = nowMs;
      for (const fish of this.fishesById.values()) {
        if (nowMs - fish.hungerUpdatedAt >= STARVATION_MS) {
          this.leaderboardDirtyFlag = true;
          this.removeFishFromMemory(fish.id);
          this.pendingUpdatedIds.delete(fish.id);
          this.pendingDeadIds.add(fish.id);
          tickDeadIds.push(fish.id);
          this.pendingDeathLogs.set(fish.tokenHash, {
            tokenHash: fish.tokenHash,
            recoveryHash: fish.recoveryHash,
            fishName: fish.name,
            peakPoints: fish.peakPoints,
            livedMs: Math.max(0, nowMs - fish.createdAt),
            cause: 'starved',
            killerName: null,
            killerTier: null,
            diedAt: nowMs,
          });
          events.push({ t: 'die', fishId: fish.id, cause: 'starved' });
        }
      }
    }

    // 4. Collect dirty motion records for binary broadcast using unified world uptime clock
    const serverUptimeMs = this.getUptimeMs(nowMs);
    const dirtyRecords: MotionRecord[] = [];
    for (const fish of this.fishesById.values()) {
      if (fish.motionDirty) {
        dirtyRecords.push({
          fishId: fish.id,
          x: fish.x,
          y: fish.y,
          vx: fish.vx,
          vy: fish.vy,
        });
        fish.motionDirty = false;
      }
    }

    const motionBatch: MotionBatch | null =
      dirtyRecords.length > 0
        ? { serverUptimeMs, records: dirtyRecords }
        : null;

    return {
      serverUptimeMs,
      motionBatch,
      events,
      deadFishIds: tickDeadIds,
      leaderboardDirty: this.leaderboardDirtyFlag,
      huntStateChanged,
      isHunting,
    };
  }

  private removeFishFromMemory(fishId: number): void {
    const fish = this.fishesById.get(fishId);
    if (!fish) return;
    this.fishesById.delete(fishId);
    if (this.fishIdByTokenHash.get(fish.tokenHash) === fishId) {
      this.fishIdByTokenHash.delete(fish.tokenHash);
    }
  }

  private randomRange(min: number, max: number): number {
    return min + this.rng() * (max - min);
  }

  private randomVelocity(points: number, isHunting: boolean): { vx: number; vy: number } {
    const tier = getTierForPoints(points);
    const speed = BASE_SWIM_SPEED * tier.speedMultiplier * (isHunting ? HUNT_SPEED_MULTIPLIER : 1);
    const angle = this.rng() * Math.PI * 2;
    const vx = Math.cos(angle) * speed;
    const vy = Math.sin(angle) * speed * 0.55;
    return { vx, vy };
  }

  private computeFishSpeed(fish: LiveFish, isHunting: boolean, nowMs: number): number {
    const tier = getTierForPoints(fish.points);
    const huntMul = isHunting ? HUNT_SPEED_MULTIPLIER : 1;
    const steerMul =
      fish.steerTargetX !== null && fish.steerUntil > nowMs ? STEER_SPEED_MULTIPLIER : 1;
    const dashMul = fish.dashUntil > nowMs ? DASH_SPEED_MULTIPLIER : 1;
    return BASE_SWIM_SPEED * tier.speedMultiplier * huntMul * steerMul * dashMul;
  }

  private spawnPellet(activeRain: PlanktonRainState | null): WorldPellet {
    const roll = this.rng();
    let kind: PelletKindCode = 0; // shrimp (+1)
    if (roll >= 0.9) kind = 2; // pearl (+5)
    else if (roll >= 0.68) kind = 1; // star (+2)

    let x: number;
    let y: number;
    let vx: number;
    let vy: number;

    if (activeRain) {
      const angle = this.rng() * Math.PI * 2;
      const dist = Math.sqrt(this.rng()) * (activeRain.radius - 40);
      x = Math.max(SIDE_MARGIN + 40, Math.min(WORLD_WIDTH - SIDE_MARGIN - 40, activeRain.x + Math.cos(angle) * dist));
      y = Math.max(WATER_TOP_Y + 40, Math.min(FLOOR_BOTTOM_Y - 40, activeRain.y + Math.sin(angle) * dist));
      vx = (this.rng() - 0.5) * 14;
      vy = 10 + this.rng() * 14;
    } else if (kind === 2) {
      // Pearl pops out from the Sunken Treasure Chest near center seabed!
      x = WORLD_WIDTH * 0.5 + (this.rng() - 0.5) * 240;
      y = FLOOR_BOTTOM_Y - 75 - this.rng() * 60;
      vx = (this.rng() - 0.5) * 16;
      vy = -8 - this.rng() * 10;
    } else if (kind === 1) {
      // Golden star drifts down from surface
      x = this.randomRange(SIDE_MARGIN + 80, WORLD_WIDTH - SIDE_MARGIN - 80);
      y = WATER_TOP_Y + 40 + this.rng() * 260;
      vx = (this.rng() - 0.5) * 14;
      vy = 12 + this.rng() * 12;
    } else {
      // Little shrimp cruises gently across mid-water
      x = this.randomRange(SIDE_MARGIN + 80, WORLD_WIDTH - SIDE_MARGIN - 80);
      y = this.randomRange(WATER_TOP_Y + 120, FLOOR_BOTTOM_Y - 140);
      vx = (this.rng() < 0.5 ? -1 : 1) * (14 + this.rng() * 16);
      vy = (this.rng() - 0.5) * 8;
    }

    const pellet: WorldPellet = { id: this.nextPelletId++, kind, x, y, vx, vy };
    this.pellets.push(pellet);
    return pellet;
  }

  private spawnWildPrey(activeRain: PlanktonRainState | null, nowMs: number): WildPrey {
    let rareCount = 0;
    for (const existing of this.wildPrey) {
      if (existing.kind === 2) rareCount += 1;
    }

    const roll = this.rng();
    let kind: WildPreyKindCode = 0;
    const rareThreshold = activeRain ? 0.8 : 0.88;
    if (rareCount < MAX_RARE_WILD_PREY && roll >= rareThreshold) {
      kind = 2;
    } else if (roll >= 0.45) {
      kind = 1;
    }

    const spec = WILD_PREY_SPECS[kind];
    let x: number;
    let y: number;
    if (activeRain) {
      const angle = this.rng() * Math.PI * 2;
      const dist = Math.sqrt(this.rng()) * (activeRain.radius - 40);
      x = Math.max(
        SIDE_MARGIN + 60,
        Math.min(WORLD_WIDTH - SIDE_MARGIN - 60, activeRain.x + Math.cos(angle) * dist),
      );
      y = Math.max(
        WATER_TOP_Y + 60,
        Math.min(FLOOR_BOTTOM_Y - 80, activeRain.y + Math.sin(angle) * dist),
      );
    } else {
      x = this.randomRange(SIDE_MARGIN + 90, WORLD_WIDTH - SIDE_MARGIN - 90);
      y = this.randomRange(WATER_TOP_Y + 110, FLOOR_BOTTOM_Y - 120);
    }

    const angle = this.rng() * Math.PI * 2;
    const vx = Math.cos(angle) * spec.speed;
    const vy = Math.sin(angle) * spec.speed * 0.55;
    const prey: WildPrey = {
      id: this.nextWildPreyId++,
      kind,
      x,
      y,
      vx,
      vy,
      nextSteerAt: nowMs + this.randomRange(2000, 4800),
      nextFleeCheckAt: nowMs + Math.floor(this.rng() * 250),
      dirty: false,
    };
    this.wildPrey.push(prey);
    return prey;
  }

  private pickSteerVelocity(
    fish: LiveFish,
    isHunting: boolean,
    centerX: number,
    centerY: number,
    huntRadius: number,
    nowMs: number,
  ): { vx: number; vy: number } {
    const speed = this.computeFishSpeed(fish, isHunting, nowMs);
    const randAngle = this.rng() * Math.PI * 2;
    let dx = Math.cos(randAngle);
    let dy = Math.sin(randAngle) * 0.6;

    if (isHunting) {
      const toCenterX = centerX - fish.x;
      const toCenterY = centerY - fish.y;
      const dist = Math.hypot(toCenterX, toCenterY);
      if (dist > huntRadius && dist > 1) {
        const pullWeight = 0.65;
        dx = dx * (1 - pullWeight) + (toCenterX / dist) * pullWeight;
        dy = dy * (1 - pullWeight) + (toCenterY / dist) * pullWeight;
      }
    }

    const mag = Math.hypot(dx, dy) || 1;
    return {
      vx: (dx / mag) * speed,
      vy: (dy / mag) * speed,
    };
  }

  private computeCombinedLeaderboardSignature(
    board: readonly LeaderboardEntry[],
    topLiked: readonly LeaderboardEntry[],
  ): string {
    const ptsSig = board.map((e) => `${e.id}:${e.points}:${e.likes}`).join('|');
    const likeSig = topLiked.map((e) => `${e.id}:${e.likes}`).join('|');
    return `${ptsSig}#${likeSig}`;
  }
}
