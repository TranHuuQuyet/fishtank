import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeMotionBatch } from '../../shared/index.js';
import { FishRepository } from '../db/repository.js';
import { TankWorld } from '../sim/world.js';

interface BenchSummary {
  readonly scenario: string;
  readonly startFish: number;
  readonly endFish: number;
  readonly ticks: number;
  readonly simOnlyAvgMs: number;
  readonly simOnlyP99Ms: number;
  readonly prodTickAvgMs: number;
  readonly prodTickP95Ms: number;
  readonly prodTickP99Ms: number;
  readonly avgDbFlush1sMs: number;
  readonly avgMotionPerTick: number;
  readonly totalEats: number;
  readonly totalBites: number;
}

function runScenario(scenario: string, equalPoints: number | null): BenchSummary {
  const tmpDir = mkdtempSync(join(tmpdir(), 'fishtank-bench-'));
  const repo = new FishRepository(join(tmpDir, 'bench.sqlite'));
  try {
    let seed = 1337;
    const rng = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // Start at peaceful slot (21:12 UTC+7, neither 15m hunt nor 5m rain) so warm-up keeps all 1,000 fish alive
    const warmStartMs = Date.parse('2026-12-09T14:12:00.000Z');
    const world = new TankWorld({
      repo,
      serverId: 'server-1',
      maxFish: 1000,
      nowMs: warmStartMs,
      devForceHunt: false,
      rng,
    });

    const seeded = world.seedBotFish(1000, warmStartMs);
    if (equalPoints !== null) {
      const snapshot = world.getSnapshotMessage(warmStartMs);
      if (snapshot.t === 'snapshot') {
        repo.batchSetBenchPoints(
          snapshot.fish.map((f) => ({
            id: f[0],
            points: equalPoints,
            shieldBroken: true,
            nowMs: warmStartMs,
          })),
        );
      }
    }

    const activeWorld =
      equalPoints !== null
        ? new TankWorld({
            repo,
            serverId: 'server-1',
            maxFish: 1000,
            nowMs: warmStartMs,
            devForceHunt: false,
            rng,
          })
        : world;

    let simNow = warmStartMs;
    for (let i = 0; i < 20; i += 1) {
      simNow += 100;
      activeWorld.step(0.1, simNow);
    }

    const startFish = activeWorld.fishCount;
    activeWorld.setDevHunt(true, 300, simNow);

    const totalTicks = 300;
    const simDurations: number[] = [];
    const prodDurations: number[] = [];
    const flushDurations: number[] = [];
    let totalMotionRecords = 0;
    let totalEats = 0;
    let totalBites = 0;

    for (let i = 0; i < totalTicks; i += 1) {
      simNow += 100;
      const t0 = performance.now();
      const out = activeWorld.step(0.1, simNow);
      const tSimEnd = performance.now();
      simDurations.push(tSimEnd - t0);

      // Include realistic production wire serialization (binary encode + event JSON.stringify)
      if (out.motionBatch) {
        encodeMotionBatch(out.motionBatch);
        totalMotionRecords += out.motionBatch.records.length;
      }
      for (const ev of out.events) {
        JSON.stringify(ev);
        if (ev.t === 'eat') totalEats += 1;
        else if (ev.t === 'bite') totalBites += 1;
      }

      if ((i + 1) % 10 === 0) {
        const f0 = performance.now();
        activeWorld.flushPendingMutations();
        activeWorld.runMaintenance(simNow);
        flushDurations.push(performance.now() - f0);
      }
      prodDurations.push(performance.now() - t0);
    }
    activeWorld.flushPendingMutations();

    simDurations.sort((a, b) => a - b);
    prodDurations.sort((a, b) => a - b);
    const simOnlyAvgMs = simDurations.reduce((a, b) => a + b, 0) / simDurations.length;
    const simOnlyP99Ms = simDurations[Math.floor(simDurations.length * 0.99)] ?? 0;
    const prodTickAvgMs = prodDurations.reduce((a, b) => a + b, 0) / prodDurations.length;
    const prodTickP95Ms = prodDurations[Math.floor(prodDurations.length * 0.95)] ?? 0;
    const prodTickP99Ms = prodDurations[Math.floor(prodDurations.length * 0.99)] ?? 0;
    const avgDbFlush1sMs =
      flushDurations.length > 0
        ? flushDurations.reduce((a, b) => a + b, 0) / flushDurations.length
        : 0;

    return {
      scenario,
      startFish: Math.min(seeded, startFish),
      endFish: activeWorld.fishCount,
      ticks: totalTicks,
      simOnlyAvgMs: Number(simOnlyAvgMs.toFixed(3)),
      simOnlyP99Ms: Number(simOnlyP99Ms.toFixed(3)),
      prodTickAvgMs: Number(prodTickAvgMs.toFixed(3)),
      prodTickP95Ms: Number(prodTickP95Ms.toFixed(3)),
      prodTickP99Ms: Number(prodTickP99Ms.toFixed(3)),
      avgDbFlush1sMs: Number(avgDbFlush1sMs.toFixed(3)),
      avgMotionPerTick: Number((totalMotionRecords / totalTicks).toFixed(1)),
      totalEats,
      totalBites,
    };
  } finally {
    repo.close();
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

// Warm up V8 JIT through Maglev -> TurboFan tier-up for both mixed-tier eats and equal-size bite paths
runScenario('warmup-mixed', null);
runScenario('warmup-equal-1', 40);
runScenario('warmup-equal-2', 40);

const mixed = runScenario('mixed-tiers-1000-hunt', null);
const equalStart = runScenario('equal-start-1000-unshielded-hunt', 40);
console.log(JSON.stringify([mixed, equalStart], null, 2));

for (const res of [mixed, equalStart]) {
  if (res.startFish < 1000) {
    console.error(`FAIL [${res.scenario}]: expected 1000 startFish, got ${res.startFish}`);
    process.exitCode = 1;
  }
  if (res.simOnlyP99Ms >= 5.0) {
    console.error(`FAIL [${res.scenario}]: simOnlyP99Ms ${res.simOnlyP99Ms}ms exceeded 5.0ms`);
    process.exitCode = 1;
  }
  if (res.avgMotionPerTick > 150) {
    console.error(
      `FAIL [${res.scenario}]: avgMotionPerTick ${res.avgMotionPerTick} exceeded 150 cap`,
    );
    process.exitCode = 1;
  }
}
