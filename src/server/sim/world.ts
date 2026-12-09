import {
  BASE_SWIM_SPEED,
  DAILY_FEED_POINTS_CAP,
  FEED_COOLDOWN_MS,
  FLOOR_BOTTOM_Y,
  HUNT_SPEED_MULTIPLIER,
  HUNT_STEER_MAX_MS,
  HUNT_STEER_MIN_MS,
  MAX_FISH_PER_SERVER,
  NORMAL_STEER_MAX_MS,
  NORMAL_STEER_MIN_MS,
  SHIELD_BREAK_POINTS,
  SIDE_MARGIN,
  SPATIAL_GRID_CELL_SIZE,
  STARVATION_MS,
  STEER_EPSILON_V,
  WATER_TOP_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  computeFishHitbox,
  generateRandomFishGrid,
  getTierForPoints,
  validateAndNormalizeAsciiGrid,
  validateFishName,
  type ApiErrorCode,
  type CreateFishResponse,
  type FeedFishResponse,
  type FishCompactTuple,
  type FishSelf,
  type HuntScheduleState,
  type LeaderboardEntry,
  type MeResponse,
  type MotionBatch,
  type MotionRecord,
  type RecoverResponse,
  type RotateRecoveryResponse,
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
import { getHuntScheduleState, getUtc7DateString, type DevHuntOverride } from './schedule.js';
import { SpatialHashGrid } from './spatialGrid.js';

const STARVE_SWEEP_INTERVAL_MS = 10_000;
const SNAPSHOT_INTERVAL_MS = 30_000;
const HEARTBEAT_CHECKPOINT_INTERVAL_MS = 30_000;
const PRUNE_INTERVAL_MS = 3_600_000;
const LEADERBOARD_TOP_N = 10;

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
  private lastHuntActive: boolean;
  private lastStarveSweepAt: number;
  private lastSnapshotAt: number;
  private lastHeartbeatAt: number;
  private lastPruneAt: number;
  private lastLeaderboardSignature = '';
  private leaderboardDirtyFlag = false;
  private readonly pendingUpdatedIds = new Set<number>();
  private readonly pendingDeadIds = new Set<number>();
  private readonly pendingDeathLogs = new Map<string, DeathLogInsert>();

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
    this.lastLeaderboardSignature = this.computeLeaderboardSignature(this.getLeaderboard());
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

    if (fish.lastFedAt !== null) {
      const elapsed = nowMs - fish.lastFedAt;
      if (elapsed < FEED_COOLDOWN_MS) {
        return {
          ok: false,
          code: 'FEED_COOLDOWN',
          message: 'Cá đang tiêu hóa, vui lòng đợi hết thời gian chờ 60 giây.',
          retryAfterMs: FEED_COOLDOWN_MS - elapsed,
        };
      }
    }

    const today = getUtc7DateString(nowMs);
    const nextDailyPtsDay = today;
    let nextDailyPtsFed = fish.dailyPtsDay === today ? fish.dailyPtsFed : 0;
    let pointsAdded = 0;
    let nextPoints = fish.points;
    let nextPeakPoints = fish.peakPoints;
    let nextShieldBroken = fish.shieldBroken;

    if (nextDailyPtsFed < DAILY_FEED_POINTS_CAP) {
      pointsAdded = 1;
      nextPoints += 1;
      if (nextPoints > nextPeakPoints) {
        nextPeakPoints = nextPoints;
      }
      nextDailyPtsFed += 1;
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
        cooldownEndsAt: nowMs + FEED_COOLDOWN_MS,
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
        width: hb.width,
        height: hb.height,
        nextSteerAt:
          nowMs +
          this.randomRange(
            0,
            this.lastHuntActive ? HUNT_STEER_MAX_MS : NORMAL_STEER_MAX_MS,
          ),
        motionDirty: false,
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
      tier: getTierForPoints(f.points).tier,
      createdAt: f.createdAt,
    }));
  }

  consumeLeaderboardIfChanged(): LeaderboardEntry[] | null {
    if (!this.leaderboardDirtyFlag) {
      return null;
    }
    this.leaderboardDirtyFlag = false;
    const board = this.getLeaderboard();
    const sig = this.computeLeaderboardSignature(board);
    if (sig === this.lastLeaderboardSignature) {
      return null;
    }
    this.lastLeaderboardSignature = sig;
    return board;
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
      fish: tuples,
      leaderboard: this.getLeaderboard(),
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

    const fishCount = this.fishesById.size;
    const huntRadius = Math.max(500, Math.min(1600, 450 + Math.sqrt(fishCount) * 35));
    const centerX = WORLD_WIDTH * 0.5;
    const centerY = (WATER_TOP_Y + FLOOR_BOTTOM_Y) * 0.5;

    // 1. Advance positions, wall bounces, and staggered re-steer
    for (const fish of this.fishesById.values()) {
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

      if (nowMs >= fish.nextSteerAt) {
        const prevVx = fish.vx;
        const prevVy = fish.vy;
        const nextVel = this.pickSteerVelocity(
          fish,
          isHunting,
          centerX,
          centerY,
          huntRadius,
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

  private pickSteerVelocity(
    fish: LiveFish,
    isHunting: boolean,
    centerX: number,
    centerY: number,
    huntRadius: number,
  ): { vx: number; vy: number } {
    const tier = getTierForPoints(fish.points);
    const speed = BASE_SWIM_SPEED * tier.speedMultiplier * (isHunting ? HUNT_SPEED_MULTIPLIER : 1);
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

  private computeLeaderboardSignature(board: readonly LeaderboardEntry[]): string {
    return board.map((e) => `${e.id}:${e.points}`).join('|');
  }
}
