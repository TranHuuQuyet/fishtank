import Database from 'better-sqlite3';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  computeFishHitbox,
  type DeathCause,
  type DeathLog,
  type EvolutionTier,
} from '../../shared/index.js';

const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const NORMALIZED_RECOVERY_RE = /^FISH[0-9A-HJKMNP-TV-Z]{12}$/;
const DEFAULT_DEATH_LOG_TTL_MS = 30 * 86_400_000;
const DOWNTIME_GRACE_THRESHOLD_MS = 60_000;

export const SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS fish (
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
  likes INTEGER NOT NULL DEFAULT 0,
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

CREATE INDEX IF NOT EXISTS idx_fish_server_id ON fish (server_id);

CREATE TABLE IF NOT EXISTS death_logs (
  token_hash TEXT PRIMARY KEY,
  recovery_hash TEXT NOT NULL,
  fish_name TEXT NOT NULL,
  peak_points INTEGER NOT NULL,
  lived_ms INTEGER NOT NULL,
  cause TEXT NOT NULL CHECK (cause IN ('starved', 'eaten', 'bitten')),
  killer_name TEXT,
  killer_tier INTEGER,
  died_at INTEGER NOT NULL,
  acknowledged INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_death_logs_recovery ON death_logs (recovery_hash);
CREATE INDEX IF NOT EXISTS idx_death_logs_died_at ON death_logs (died_at);

CREATE TABLE IF NOT EXISTS server_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

export interface LiveFish {
  readonly id: number;
  readonly serverId: string;
  tokenHash: string;
  recoveryHash: string;
  readonly name: string;
  readonly asciiGrid: string;
  readonly widthChars: number;
  readonly heightLines: number;
  width: number;
  height: number;
  points: number;
  peakPoints: number;
  likes: number;
  shieldBroken: boolean;
  dailyPtsFed: number;
  dailyPtsDay: string;
  lastFedAt: number | null;
  hungerUpdatedAt: number;
  readonly createdAt: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  nextSteerAt: number;
  motionDirty: boolean;
  steerTargetX: number | null;
  steerTargetY: number | null;
  steerUntil: number;
  dashUntil: number;
  dashCooldownUntil: number;
  lastEmoteAt: number;
}

export type NewFishRecord = Omit<
  LiveFish,
  | 'id'
  | 'width'
  | 'height'
  | 'likes'
  | 'nextSteerAt'
  | 'motionDirty'
  | 'steerTargetX'
  | 'steerTargetY'
  | 'steerUntil'
  | 'dashUntil'
  | 'dashCooldownUntil'
  | 'lastEmoteAt'
>;

export interface DeathLogInsert {
  readonly tokenHash: string;
  readonly recoveryHash: string;
  readonly fishName: string;
  readonly peakPoints: number;
  readonly livedMs: number;
  readonly cause: DeathCause;
  readonly killerName: string | null;
  readonly killerTier: EvolutionTier['tier'] | null;
  readonly diedAt: number;
}

export interface TickFishMutation {
  readonly id: number;
  readonly points: number;
  readonly peakPoints: number;
  readonly shieldBroken: boolean;
  readonly dailyPtsFed: number;
  readonly dailyPtsDay: string;
  readonly hungerUpdatedAt: number;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
}

export interface TickMutationBatch {
  readonly updatedFish: readonly TickFishMutation[];
  readonly deadFishIds: readonly number[];
  readonly deathLogs: readonly DeathLogInsert[];
}

export type RecoveryLookupResult =
  | { readonly kind: 'alive'; readonly fishId: number }
  | { readonly kind: 'dead'; readonly deathLog: DeathLog }
  | { readonly kind: 'not_found' };

interface FishRow {
  id: number;
  server_id: string;
  token_hash: string;
  recovery_hash: string;
  name: string;
  ascii_grid: string;
  width_chars: number;
  height_lines: number;
  points: number;
  peak_points: number;
  likes: number;
  shield_broken: number;
  daily_pts_fed: number;
  daily_pts_day: string;
  last_fed_at: number | null;
  hunger_updated_at: number;
  created_at: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface DeathLogRow {
  token_hash: string;
  recovery_hash: string;
  fish_name: string;
  peak_points: number;
  lived_ms: number;
  cause: DeathCause;
  killer_name: string | null;
  killer_tier: EvolutionTier['tier'] | null;
  died_at: number;
  acknowledged: number;
}

interface MetaRow {
  value: string;
}

export function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

export function generatePlayerToken(): string {
  return randomBytes(32).toString('base64url');
}

export function generateRecoveryCode(): string {
  const bytes = randomBytes(12);
  let chars = '';
  for (let i = 0; i < 12; i += 1) {
    const b = bytes[i] ?? 0;
    // 32 === 2^5 => (b & 31) is uniform over CROCKFORD_ALPHABET (60-bit entropy).
    chars += CROCKFORD_ALPHABET[b & 31] ?? '0';
  }
  return `FISH-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function normalizeRecoveryCode(raw: string): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const stripped = raw.trim().toUpperCase().replace(/[\s-]+/g, '');
  if (!stripped.startsWith('FISH') || stripped.length !== 16) {
    return null;
  }
  // Apply standard Crockford Base32 typo normalization (O -> 0, I/L -> 1) on the 12-char suffix
  const suffix = stripped.slice(4).replace(/O/g, '0').replace(/[IL]/g, '1');
  const candidate = `FISH${suffix}`;
  if (!NORMALIZED_RECOVERY_RE.test(candidate)) {
    return null;
  }
  return candidate;
}

function rowToLiveFish(row: FishRow): LiveFish {
  const hb = computeFishHitbox(row.width_chars, row.height_lines, row.points);
  return {
    id: row.id,
    serverId: row.server_id,
    tokenHash: row.token_hash,
    recoveryHash: row.recovery_hash,
    name: row.name,
    asciiGrid: row.ascii_grid,
    widthChars: row.width_chars,
    heightLines: row.height_lines,
    width: hb.width,
    height: hb.height,
    points: row.points,
    peakPoints: row.peak_points,
    likes: row.likes ?? 0,
    shieldBroken: row.shield_broken !== 0,
    dailyPtsFed: row.daily_pts_fed,
    dailyPtsDay: row.daily_pts_day,
    lastFedAt: row.last_fed_at,
    hungerUpdatedAt: row.hunger_updated_at,
    createdAt: row.created_at,
    x: row.x,
    y: row.y,
    vx: row.vx,
    vy: row.vy,
    nextSteerAt: 0,
    motionDirty: false,
    steerTargetX: null,
    steerTargetY: null,
    steerUntil: 0,
    dashUntil: 0,
    dashCooldownUntil: 0,
    lastEmoteAt: 0,
  };
}

function rowToDeathLog(row: DeathLogRow): DeathLog {
  return {
    fishName: row.fish_name,
    peakPoints: row.peak_points,
    livedMs: row.lived_ms,
    cause: row.cause,
    killerName: row.killer_name,
    killerTier: row.killer_tier,
    diedAt: row.died_at,
    acknowledged: row.acknowledged !== 0,
  };
}

export class FishRepository {
  private readonly db: Database.Database;

  private readonly stmtInsertFish: Database.Statement;
  private readonly stmtLoadAllFish: Database.Statement;
  private readonly stmtUpdateFeed: Database.Statement;
  private readonly stmtUpdateTickFish: Database.Statement;
  private readonly stmtDeleteFish: Database.Statement;
  private readonly stmtUpsertDeathLog: Database.Statement;
  private readonly stmtUpdatePos: Database.Statement;
  private readonly stmtGetMeta: Database.Statement;
  private readonly stmtSetMeta: Database.Statement;
  private readonly stmtExtendHunger: Database.Statement;
  private readonly stmtPruneDeathLogs: Database.Statement;
  private readonly stmtGetDeathByToken: Database.Statement;
  private readonly stmtGetDeathByRecovery: Database.Statement;
  private readonly stmtAckDeath: Database.Statement;
  private readonly stmtFindFishByRecovery: Database.Statement;
  private readonly stmtRotateTokenHash: Database.Statement;
  private readonly stmtRotateRecoveryHash: Database.Statement;
  private readonly stmtIncrementLikes: Database.Statement;

  private readonly txInsertFishBatch: (records: readonly NewFishRecord[]) => number[];
  private readonly txApplyTick: (batch: TickMutationBatch) => void;
  private readonly txSaveSnapshot: (fishes: readonly LiveFish[], nowMs: number) => void;
  private readonly txRecover: (
    serverId: string,
    recoveryHash: string,
    newTokenHash: string,
  ) => RecoveryLookupResult;
  private readonly txApplyDowntimeGrace: (serverId: string, nowMs: number) => number;
  private readonly txBatchSetPoints: (
    updates: readonly { readonly id: number; readonly points: number; readonly shieldBroken: boolean; readonly nowMs: number }[],
  ) => void;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    this.db.pragma('wal_autocheckpoint = 1000');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('busy_timeout = 5000');
    this.db.exec(SCHEMA_SQL);

    // Safe online migration for pre-Spec-005 SQLite files missing the `likes` column
    const cols = this.db.pragma('table_info(fish)') as Array<{ readonly name: string }>;
    if (!cols.some((c) => c.name === 'likes')) {
      this.db.exec('ALTER TABLE fish ADD COLUMN likes INTEGER NOT NULL DEFAULT 0');
    }

    this.stmtInsertFish = this.db.prepare(`
      INSERT INTO fish (
        server_id, token_hash, recovery_hash, name, ascii_grid,
        width_chars, height_lines, points, peak_points, shield_broken,
        daily_pts_fed, daily_pts_day, last_fed_at, hunger_updated_at,
        created_at, x, y, vx, vy
      ) VALUES (
        @serverId, @tokenHash, @recoveryHash, @name, @asciiGrid,
        @widthChars, @heightLines, @points, @peakPoints, @shieldBroken,
        @dailyPtsFed, @dailyPtsDay, @lastFedAt, @hungerUpdatedAt,
        @createdAt, @x, @y, @vx, @vy
      )
    `);

    this.stmtLoadAllFish = this.db.prepare(`
      SELECT * FROM fish WHERE server_id = ? ORDER BY id ASC
    `);

    this.stmtUpdateFeed = this.db.prepare(`
      UPDATE fish
      SET points = @points,
          peak_points = @peakPoints,
          shield_broken = @shieldBroken,
          daily_pts_fed = @dailyPtsFed,
          daily_pts_day = @dailyPtsDay,
          last_fed_at = @lastFedAt,
          hunger_updated_at = @hungerUpdatedAt
      WHERE id = @id
    `);

    this.stmtUpdateTickFish = this.db.prepare(`
      UPDATE fish
      SET points = @points,
          peak_points = @peakPoints,
          shield_broken = @shieldBroken,
          daily_pts_fed = @dailyPtsFed,
          daily_pts_day = @dailyPtsDay,
          hunger_updated_at = @hungerUpdatedAt,
          x = @x,
          y = @y,
          vx = @vx,
          vy = @vy
      WHERE id = @id
    `);

    this.stmtDeleteFish = this.db.prepare(`DELETE FROM fish WHERE id = ?`);

    this.stmtUpsertDeathLog = this.db.prepare(`
      INSERT OR REPLACE INTO death_logs (
        token_hash, recovery_hash, fish_name, peak_points, lived_ms,
        cause, killer_name, killer_tier, died_at, acknowledged
      ) VALUES (
        @tokenHash, @recoveryHash, @fishName, @peakPoints, @livedMs,
        @cause, @killerName, @killerTier, @diedAt, 0
      )
    `);

    this.stmtUpdatePos = this.db.prepare(`
      UPDATE fish SET x = @x, y = @y, vx = @vx, vy = @vy, shield_broken = @shieldBroken WHERE id = @id
    `);

    this.stmtGetMeta = this.db.prepare(`SELECT value FROM server_meta WHERE key = ?`);
    this.stmtSetMeta = this.db.prepare(
      `INSERT OR REPLACE INTO server_meta (key, value) VALUES (?, ?)`,
    );
    this.stmtExtendHunger = this.db.prepare(
      `UPDATE fish SET hunger_updated_at = MIN(hunger_updated_at + ?, ?) WHERE server_id = ?`,
    );
    this.stmtPruneDeathLogs = this.db.prepare(`DELETE FROM death_logs WHERE died_at < ?`);

    this.stmtGetDeathByToken = this.db.prepare(`SELECT * FROM death_logs WHERE token_hash = ?`);
    this.stmtGetDeathByRecovery = this.db.prepare(
      `SELECT * FROM death_logs WHERE recovery_hash = ? ORDER BY died_at DESC LIMIT 1`,
    );
    this.stmtAckDeath = this.db.prepare(
      `UPDATE death_logs SET acknowledged = 1 WHERE token_hash = ? AND acknowledged = 0`,
    );
    this.stmtFindFishByRecovery = this.db.prepare(
      `SELECT id FROM fish WHERE recovery_hash = ? AND server_id = ?`,
    );
    this.stmtRotateTokenHash = this.db.prepare(`UPDATE fish SET token_hash = ? WHERE id = ?`);
    this.stmtRotateRecoveryHash = this.db.prepare(`UPDATE fish SET recovery_hash = ? WHERE id = ?`);
    this.stmtIncrementLikes = this.db.prepare(`UPDATE fish SET likes = likes + 1 WHERE id = ?`);

    this.txInsertFishBatch = this.db.transaction((records: readonly NewFishRecord[]): number[] => {
      const ids: number[] = [];
      for (const fish of records) {
        const info = this.stmtInsertFish.run({
          ...fish,
          shieldBroken: fish.shieldBroken ? 1 : 0,
        });
        ids.push(Number(info.lastInsertRowid));
      }
      return ids;
    });

    this.txApplyTick = this.db.transaction((batch: TickMutationBatch) => {
      for (const f of batch.updatedFish) {
        this.stmtUpdateTickFish.run({
          id: f.id,
          points: f.points,
          peakPoints: f.peakPoints,
          shieldBroken: f.shieldBroken ? 1 : 0,
          dailyPtsFed: f.dailyPtsFed,
          dailyPtsDay: f.dailyPtsDay,
          hungerUpdatedAt: f.hungerUpdatedAt,
          x: f.x,
          y: f.y,
          vx: f.vx,
          vy: f.vy,
        });
      }
      for (const id of batch.deadFishIds) {
        this.stmtDeleteFish.run(id);
      }
      for (const log of batch.deathLogs) {
        this.stmtUpsertDeathLog.run(log);
      }
    });

    this.txSaveSnapshot = this.db.transaction((fishes: readonly LiveFish[], nowMs: number) => {
      for (const f of fishes) {
        this.stmtUpdatePos.run({
          id: f.id,
          x: f.x,
          y: f.y,
          vx: f.vx,
          vy: f.vy,
          shieldBroken: f.shieldBroken ? 1 : 0,
        });
      }
      this.stmtSetMeta.run('last_heartbeat_at', String(nowMs));
    });

    this.txRecover = this.db.transaction(
      (serverId: string, recoveryHash: string, newTokenHash: string): RecoveryLookupResult => {
        const alive = this.stmtFindFishByRecovery.get(recoveryHash, serverId) as
          | { id: number }
          | undefined;
        if (alive) {
          this.stmtRotateTokenHash.run(newTokenHash, alive.id);
          return { kind: 'alive', fishId: alive.id };
        }
        const deadRow = this.stmtGetDeathByRecovery.get(recoveryHash) as DeathLogRow | undefined;
        if (deadRow) {
          return { kind: 'dead', deathLog: rowToDeathLog(deadRow) };
        }
        return { kind: 'not_found' };
      },
    );

    this.txApplyDowntimeGrace = this.db.transaction((serverId: string, nowMs: number): number => {
      const row = this.stmtGetMeta.get('last_heartbeat_at') as MetaRow | undefined;
      let applied = 0;
      if (row) {
        const last = Number(row.value);
        if (Number.isFinite(last) && nowMs - last > DOWNTIME_GRACE_THRESHOLD_MS) {
          applied = Math.floor(nowMs - last);
          this.stmtExtendHunger.run(applied, nowMs, serverId);
        }
      }
      this.stmtSetMeta.run('last_heartbeat_at', String(nowMs));
      return applied;
    });

    this.txBatchSetPoints = this.db.transaction(
      (
        updates: readonly {
          readonly id: number;
          readonly points: number;
          readonly shieldBroken: boolean;
          readonly nowMs: number;
        }[],
      ) => {
        for (const u of updates) {
          this.stmtUpdateFeed.run({
            id: u.id,
            points: u.points,
            peakPoints: u.points,
            shieldBroken: u.shieldBroken ? 1 : 0,
            dailyPtsFed: 0,
            dailyPtsDay: '2026-12-09',
            lastFedAt: u.nowMs,
            hungerUpdatedAt: u.nowMs,
          });
        }
      },
    );
  }

  applyDowntimeGrace(serverId: string, nowMs: number): number {
    return this.txApplyDowntimeGrace(serverId, nowMs);
  }

  updateHeartbeat(nowMs: number): void {
    this.stmtSetMeta.run('last_heartbeat_at', String(nowMs));
  }

  heartbeatAndCheckpoint(nowMs: number): void {
    this.stmtSetMeta.run('last_heartbeat_at', String(nowMs));
    this.db.pragma('wal_checkpoint(PASSIVE)');
  }

  pruneOldDeathLogs(nowMs: number, maxAgeMs: number = DEFAULT_DEATH_LOG_TTL_MS): number {
    const info = this.stmtPruneDeathLogs.run(nowMs - maxAgeMs);
    return info.changes;
  }

  loadAllFish(serverId: string): LiveFish[] {
    const rows = this.stmtLoadAllFish.all(serverId) as FishRow[];
    return rows.map(rowToLiveFish);
  }

  insertFish(fish: NewFishRecord): number {
    const info = this.stmtInsertFish.run({
      ...fish,
      shieldBroken: fish.shieldBroken ? 1 : 0,
    });
    return Number(info.lastInsertRowid);
  }

  insertFishBatch(records: readonly NewFishRecord[]): number[] {
    if (records.length === 0) return [];
    return this.txInsertFishBatch(records);
  }

  updateFishFeed(
    fishId: number,
    fields: {
      readonly points: number;
      readonly peakPoints: number;
      readonly shieldBroken: boolean;
      readonly dailyPtsFed: number;
      readonly dailyPtsDay: string;
      readonly lastFedAt: number;
      readonly hungerUpdatedAt: number;
    },
  ): void {
    this.stmtUpdateFeed.run({
      id: fishId,
      points: fields.points,
      peakPoints: fields.peakPoints,
      shieldBroken: fields.shieldBroken ? 1 : 0,
      dailyPtsFed: fields.dailyPtsFed,
      dailyPtsDay: fields.dailyPtsDay,
      lastFedAt: fields.lastFedAt,
      hungerUpdatedAt: fields.hungerUpdatedAt,
    });
  }

  batchSetBenchPoints(
    updates: readonly {
      readonly id: number;
      readonly points: number;
      readonly shieldBroken: boolean;
      readonly nowMs: number;
    }[],
  ): void {
    if (updates.length === 0) return;
    this.txBatchSetPoints(updates);
  }

  applyTickMutations(batch: TickMutationBatch): void {
    if (
      batch.updatedFish.length === 0 &&
      batch.deadFishIds.length === 0 &&
      batch.deathLogs.length === 0
    ) {
      return;
    }
    this.txApplyTick(batch);
  }

  savePositionSnapshot(fishes: readonly LiveFish[], nowMs: number): void {
    this.txSaveSnapshot(fishes, nowMs);
    this.db.pragma('wal_checkpoint(PASSIVE)');
  }

  getDeathLogByTokenHash(tokenHash: string): DeathLog | null {
    const row = this.stmtGetDeathByToken.get(tokenHash) as DeathLogRow | undefined;
    return row ? rowToDeathLog(row) : null;
  }

  getDeathLogByRecoveryHash(recoveryHash: string): DeathLog | null {
    const row = this.stmtGetDeathByRecovery.get(recoveryHash) as DeathLogRow | undefined;
    return row ? rowToDeathLog(row) : null;
  }

  acknowledgeDeathLog(tokenHash: string): boolean {
    const info = this.stmtAckDeath.run(tokenHash);
    return info.changes > 0;
  }

  recoverByRecoveryHash(
    serverId: string,
    recoveryHash: string,
    newTokenHash: string,
  ): RecoveryLookupResult {
    return this.txRecover(serverId, recoveryHash, newTokenHash);
  }

  rotateRecoveryHash(fishId: number, newRecoveryHash: string): void {
    this.stmtRotateRecoveryHash.run(newRecoveryHash, fishId);
  }

  incrementFishLikes(fishId: number): void {
    this.stmtIncrementLikes.run(fishId);
  }

  close(): void {
    this.db.close();
  }
}
