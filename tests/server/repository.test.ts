import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FishRepository,
  generatePlayerToken,
  generateRecoveryCode,
  hashSecret,
  normalizeRecoveryCode,
} from '../../src/server/db/repository.js';

describe('FishRepository & SQLite WAL persistence (AC-1)', () => {
  let tmpDir: string;
  let dbPath: string;
  let repo: FishRepository;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'fishtank-repo-'));
    dbPath = join(tmpDir, 'test.sqlite');
    repo = new FishRepository(dbPath);
  });

  afterEach(() => {
    repo.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('generates strong tokens and Crockford Base32 recovery codes with typo normalization', () => {
    const token = generatePlayerToken();
    expect(token.length).toBeGreaterThanOrEqual(40);

    const code = generateRecoveryCode();
    expect(code).toMatch(/^FISH-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    const stripped = code.replace(/-/g, '');
    expect(normalizeRecoveryCode(`  ${code.toLowerCase()}  `)).toBe(stripped);
    expect(normalizeRecoveryCode(stripped.toLowerCase())).toBe(stripped);
    // Crockford typo mapping: O -> 0, I/L -> 1
    expect(normalizeRecoveryCode('fish-oooo-iiii-llll')).toBe('FISH000011111111');
    expect(normalizeRecoveryCode('INVALID-CODE')).toBeNull();
  });

  it('persists living fish with nullable last_fed_at, peak_points, shield_broken, and hashed secrets across restart', () => {
    const token = generatePlayerToken();
    const recovery = generateRecoveryCode();
    const tokenHash = hashSecret(token);
    const recoveryHash = hashSecret(normalizeRecoveryCode(recovery)!);
    const now = 1_700_000_000_000;

    const id = repo.insertFish({
      serverId: 'server-1',
      tokenHash,
      recoveryHash,
      name: 'Cá Vàng',
      asciiGrid: '><(((*>',
      widthChars: 7,
      heightLines: 1,
      points: 0,
      peakPoints: 0,
      shieldBroken: false,
      dailyPtsFed: 0,
      dailyPtsDay: '2026-12-09',
      lastFedAt: null,
      hungerUpdatedAt: now,
      createdAt: now,
      x: 1200,
      y: 800,
      vx: 30,
      vy: -10,
    });
    expect(id).toBeGreaterThan(0);

    repo.close();
    repo = new FishRepository(dbPath);

    const loaded = repo.loadAllFish('server-1');
    expect(loaded).toHaveLength(1);
    const fish = loaded[0];
    expect(fish?.id).toBe(id);
    expect(fish?.lastFedAt).toBeNull();
    expect(fish?.hungerUpdatedAt).toBe(now);
    expect(fish?.peakPoints).toBe(0);
    expect(fish?.shieldBroken).toBe(false);
    expect(fish?.tokenHash).toBe(tokenHash);
    expect(fish?.tokenHash).not.toBe(token);
    expect(fish?.recoveryHash).toBe(recoveryHash);
    expect(fish?.recoveryHash).not.toBe(recovery);
  });

  it('isolates recovery by server_id, rotates token_hash atomically, and finds death_logs by recovery_hash', () => {
    const oldTokenHash = hashSecret(generatePlayerToken());
    const newTokenHash = hashSecret(generatePlayerToken());
    const recoveryHash = hashSecret('FISH123456789ABC');
    const now = 1_700_000_000_000;

    const id = repo.insertFish({
      serverId: 'server-1',
      tokenHash: oldTokenHash,
      recoveryHash,
      name: 'Săn Mồi',
      asciiGrid: '><(((*>',
      widthChars: 7,
      heightLines: 1,
      points: 35,
      peakPoints: 42,
      shieldBroken: true,
      dailyPtsFed: 5,
      dailyPtsDay: '2026-12-09',
      lastFedAt: now - 10_000,
      hungerUpdatedAt: now - 10_000,
      createdAt: now - 100_000,
      x: 500,
      y: 500,
      vx: 20,
      vy: 5,
    });

    // Attempting recovery against a DIFFERENT server_id must NOT match or rotate server-1's token!
    const wrongServer = repo.recoverByRecoveryHash('server-2', recoveryHash, newTokenHash);
    expect(wrongServer.kind).toBe('not_found');
    expect(repo.loadAllFish('server-1')[0]?.tokenHash).toBe(oldTokenHash);

    const recoveredAlive = repo.recoverByRecoveryHash('server-1', recoveryHash, newTokenHash);
    expect(recoveredAlive).toEqual({ kind: 'alive', fishId: id });
    expect(repo.loadAllFish('server-1')[0]?.tokenHash).toBe(newTokenHash);

    // Offline death recorded in batched tick transaction
    repo.applyTickMutations({
      updatedFish: [],
      deadFishIds: [id],
      deathLogs: [
        {
          tokenHash: newTokenHash,
          recoveryHash,
          fishName: 'Săn Mồi',
          peakPoints: 42,
          livedMs: 200_000,
          cause: 'eaten',
          killerName: 'Thủy Quái',
          killerTier: 6,
          diedAt: now + 100_000,
        },
      ],
    });

    expect(repo.loadAllFish('server-1')).toHaveLength(0);

    // Recovering from another device returns DeathLog via recovery_hash
    const anotherTokenHash = hashSecret(generatePlayerToken());
    const recoveredDead = repo.recoverByRecoveryHash('server-1', recoveryHash, anotherTokenHash);
    expect(recoveredDead.kind).toBe('dead');
    if (recoveredDead.kind === 'dead') {
      expect(recoveredDead.deathLog.fishName).toBe('Săn Mồi');
      expect(recoveredDead.deathLog.peakPoints).toBe(42);
      expect(recoveredDead.deathLog.cause).toBe('eaten');
      expect(recoveredDead.deathLog.killerName).toBe('Thủy Quái');
      expect(recoveredDead.deathLog.killerTier).toBe(6);
    }
  });

  it('applies downtime grace > 60s (capped at nowMs, ignoring <= 60s) and prunes death_logs > 30 days', () => {
    const t0 = 1_700_000_000_000;
    const tokenHash = hashSecret('tok-grace');
    const recoveryHash = hashSecret('FISHAAAA22223333');

    repo.insertFish({
      serverId: 'server-1',
      tokenHash,
      recoveryHash,
      name: 'Bền Bỉ',
      asciiGrid: '><(((*>',
      widthChars: 7,
      heightLines: 1,
      points: 10,
      peakPoints: 10,
      shieldBroken: false,
      dailyPtsFed: 1,
      dailyPtsDay: '2026-12-09',
      lastFedAt: t0,
      hungerUpdatedAt: t0,
      createdAt: t0,
      x: 400,
      y: 400,
      vx: 10,
      vy: 10,
    });
    repo.updateHeartbeat(t0);

    // Downtime <= 60s does NOT extend hunger
    expect(repo.applyDowntimeGrace('server-1', t0 + 30_000)).toBe(0);
    expect(repo.loadAllFish('server-1')[0]?.hungerUpdatedAt).toBe(t0);

    // Simulate 3 hours of server downtime
    const downtimeMs = 3 * 3_600_000;
    const bootTime = t0 + 30_000 + downtimeMs;
    const applied = repo.applyDowntimeGrace('server-1', bootTime);
    expect(applied).toBe(downtimeMs);

    const fish = repo.loadAllFish('server-1')[0];
    expect(fish?.hungerUpdatedAt).toBe(t0 + downtimeMs);
    expect(fish?.hungerUpdatedAt).toBeLessThanOrEqual(bootTime);

    // Insert old death log (> 30 days) and verify pruning
    const oldTokenHash = hashSecret('tok-old-dead');
    repo.applyTickMutations({
      updatedFish: [],
      deadFishIds: [],
      deathLogs: [
        {
          tokenHash: oldTokenHash,
          recoveryHash: hashSecret('FISHOLD123456789'),
          fishName: 'Cổ Đại',
          peakPoints: 100,
          livedMs: 10_000,
          cause: 'starved',
          killerName: null,
          killerTier: null,
          diedAt: t0,
        },
      ],
    });
    expect(repo.getDeathLogByTokenHash(oldTokenHash)).not.toBeNull();

    const pruned = repo.pruneOldDeathLogs(t0 + 31 * 86_400_000);
    expect(pruned).toBe(1);
    expect(repo.getDeathLogByTokenHash(oldTokenHash)).toBeNull();
  });
});
