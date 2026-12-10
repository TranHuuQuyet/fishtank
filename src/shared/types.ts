export interface EvolutionTier {
  readonly tier: 1 | 2 | 3 | 4 | 5 | 6;
  readonly label: string;
  readonly minPoints: number;
  readonly fontSize: number;
  readonly color: string;
  readonly speedMultiplier: number;
  readonly minHitboxW: number;
  readonly minHitboxH: number;
}

export interface NormalizedAsciiGrid {
  readonly grid: string;
  readonly lines: readonly string[];
  readonly widthChars: number;
  readonly heightLines: number;
  readonly nonSpaceCount: number;
}

export type ValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

export interface FishHitbox {
  readonly width: number;
  readonly height: number;
}

export interface FishPreset {
  readonly label: string;
  readonly grid: string;
}

export type DeathCause = 'starved' | 'eaten' | 'bitten';
export type PelletKind = 'shrimp' | 'star' | 'pearl';
export type PelletKindCode = 0 | 1 | 2;
export type WildPreyKindCode = 0 | 1 | 2;
export type EmoteKind = '♥' | '!' | '?' | 'zzz';

/**
 * Compact wire tuple for floating collectibles:
 * [id, kindCode (0=shrimp, 1=star, 2=pearl), x, y, vx, vy]
 */
export type PelletCompactTuple = readonly [
  id: number,
  kind: PelletKindCode,
  x: number,
  y: number,
  vx: number,
  vy: number,
];

/**
 * Compact wire tuple for living Wild NPC Prey (RAM-only, eatable 24/7 by bigger player fish):
 * [id, kindCode (0=minnow +1, 1=sardine +3, 2=lantern +8), x, y, vx, vy]
 */
export type WildPreyCompactTuple = readonly [
  id: number,
  kind: WildPreyKindCode,
  x: number,
  y: number,
  vx: number,
  vy: number,
];

/**
 * Compact wire tuple for snapshot payloads:
 * [id, name, asciiGrid, points, createdAt, shieldBroken, x, y, vx, vy, likes]
 */
export type FishCompactTuple = readonly [
  id: number,
  name: string,
  asciiGrid: string,
  points: number,
  createdAt: number,
  shieldBroken: 0 | 1,
  x: number,
  y: number,
  vx: number,
  vy: number,
  likes: number,
];

export interface FishSelf {
  readonly id: number;
  readonly serverId: string;
  readonly name: string;
  readonly asciiGrid: string;
  readonly widthChars: number;
  readonly heightLines: number;
  readonly points: number;
  readonly peakPoints: number;
  readonly likes: number;
  readonly shieldBroken: boolean;
  readonly dailyPtsFed: number;
  readonly dailyPtsDay: string;
  readonly lastFedAt: number | null;
  readonly hungerUpdatedAt: number;
  readonly createdAt: number;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
}

export interface DeathLog {
  readonly fishName: string;
  readonly peakPoints: number;
  readonly livedMs: number;
  readonly cause: DeathCause;
  readonly killerName: string | null;
  readonly killerTier: EvolutionTier['tier'] | null;
  readonly diedAt: number;
  readonly acknowledged: boolean;
}

export interface LeaderboardEntry {
  readonly id: number;
  readonly name: string;
  readonly points: number;
  readonly likes: number;
  readonly tier: EvolutionTier['tier'];
  readonly createdAt: number;
}

export interface HuntScheduleState {
  readonly isHunting: boolean;
  readonly nextHuntAt: number;
  readonly huntEndsAt: number | null;
}

export interface PlanktonRainState {
  readonly active: boolean;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly endsAt: number | null;
  readonly nextRainAt: number;
}

export interface WorldBoundsInfo {
  readonly w: number;
  readonly h: number;
  readonly waterTop: number;
  readonly floorBottom: number;
}

export interface MotionRecord {
  readonly fishId: number;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
}

export interface MotionBatch {
  readonly serverUptimeMs: number;
  readonly records: readonly MotionRecord[];
}

// --- REST API DTOs ---

export type ApiErrorCode =
  | 'INVALID_INPUT'
  | 'TANK_FULL'
  | 'ALREADY_HAS_FISH'
  | 'UNAUTHORIZED'
  | 'FEED_COOLDOWN'
  | 'NOT_FOUND'
  | 'RATE_LIMITED';

export interface ApiErrorResponse {
  readonly code: ApiErrorCode;
  readonly message: string;
  readonly retryAfterMs?: number;
}

export interface HealthResponse {
  readonly ok: true;
  readonly serverId: string;
  readonly fishCount: number;
  readonly maxFish: number;
  readonly onlineViewers: number;
  readonly isHunting: boolean;
  readonly serverNow: number;
}

export interface MeResponse {
  readonly fish: FishSelf | null;
  readonly deathLog: DeathLog | null;
  readonly serverNow: number;
}

export interface CreateFishRequest {
  readonly name: string;
  readonly grid: string;
}

export interface CreateFishResponse {
  readonly fish: FishSelf;
  readonly playerToken: string;
  readonly recoveryCode: string;
}

export interface FeedFishResponse {
  readonly fish: FishSelf;
  readonly pointsAdded: number;
  readonly cooldownEndsAt: number;
}

export interface RecoverRequest {
  readonly recoveryCode: string;
}

export interface RecoverResponse {
  readonly fish: FishSelf | null;
  readonly playerToken: string | null;
  readonly deathLog: DeathLog | null;
}

export interface RotateRecoveryResponse {
  readonly recoveryCode: string;
}

export interface LikeFishResponse {
  readonly fishId: number;
  readonly likes: number;
}

// --- WebSocket JSON Messages ---

export type WsClientMessage =
  | { readonly t: 'pause' }
  | { readonly t: 'resume' }
  | { readonly t: 'ping'; readonly clientSentAt: number }
  | { readonly t: 'auth'; readonly token: string }
  | { readonly t: 'steer'; readonly x: number; readonly y: number }
  | { readonly t: 'dash' }
  | { readonly t: 'emote'; readonly emote: EmoteKind };

export type WsServerMessage =
  | {
      readonly t: 'snapshot';
      readonly serverId: string;
      readonly serverNow: number;
      readonly maxFish: number;
      readonly world: WorldBoundsInfo;
      readonly hunt: HuntScheduleState;
      readonly rain: PlanktonRainState;
      readonly fish: readonly FishCompactTuple[];
      readonly pellets: readonly PelletCompactTuple[];
      readonly wildPrey: readonly WildPreyCompactTuple[];
      readonly leaderboard: readonly LeaderboardEntry[];
      readonly topLiked: readonly LeaderboardEntry[];
    }
  | { readonly t: 'spawn'; readonly fish: FishCompactTuple }
  | {
      readonly t: 'feed';
      readonly fishId: number;
      readonly points: number;
      readonly shieldBroken: 0 | 1;
      readonly x: number;
      readonly y: number;
    }
  | {
      readonly t: 'bite';
      readonly attackerId: number;
      readonly victimId: number;
      readonly victimPoints: number;
      readonly x: number;
      readonly y: number;
    }
  | {
      readonly t: 'eat';
      readonly predatorId: number;
      readonly predatorPoints: number;
      readonly preyId: number;
      readonly bonus: number;
      readonly x: number;
      readonly y: number;
    }
  | {
      readonly t: 'die';
      readonly fishId: number;
      readonly cause: DeathCause;
      readonly killerId?: number;
      readonly killerPoints?: number;
    }
  | { readonly t: 'dash'; readonly fishId: number; readonly cooldownEndsAt: number }
  | { readonly t: 'emote'; readonly fishId: number; readonly emote: EmoteKind }
  | { readonly t: 'like'; readonly fishId: number; readonly likes: number }
  | { readonly t: 'pellet_spawn'; readonly pellet: PelletCompactTuple }
  | {
      readonly t: 'pellet_eat';
      readonly pelletId: number;
      readonly fishId: number;
      readonly points: number;
      readonly bonus: number;
      readonly kind: PelletKindCode;
      readonly x: number;
      readonly y: number;
    }
  | { readonly t: 'wild_spawn'; readonly prey: WildPreyCompactTuple }
  | { readonly t: 'wild_sync'; readonly prey: readonly WildPreyCompactTuple[] }
  | {
      readonly t: 'wild_eat';
      readonly preyId: number;
      readonly fishId: number;
      readonly points: number;
      readonly bonus: number;
      readonly kind: WildPreyKindCode;
      readonly x: number;
      readonly y: number;
    }
  | { readonly t: 'hunt_state'; readonly hunt: HuntScheduleState; readonly serverNow: number }
  | { readonly t: 'rain_state'; readonly rain: PlanktonRainState; readonly serverNow: number }
  | {
      readonly t: 'leaderboard';
      readonly leaderboard: readonly LeaderboardEntry[];
      readonly topLiked: readonly LeaderboardEntry[];
    }
  | { readonly t: 'pong'; readonly clientSentAt: number; readonly serverNow: number };
