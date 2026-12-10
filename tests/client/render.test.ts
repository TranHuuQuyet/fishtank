import { describe, expect, it, vi } from 'vitest';
import {
  FLOOR_BOTTOM_Y,
  SHIELD_MAX_AGE_MS,
  WATER_TOP_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  encodeMotionBatch,
  type FishCompactTuple,
} from '../../src/shared/index.js';
import {
  AUDIO_MODE_STORAGE_KEY,
  AUDIO_MUTE_STORAGE_KEY,
  RetroAudioEngine,
} from '../../src/client/audio/retroAudio.js';
import {
  ApiClient,
  ApiClientError,
  detectVolatileBrowser,
  type StorageLike,
} from '../../src/client/net/apiClient.js';
import {
  WsClient,
  computeClockOffsetMs,
  computeReconnectDelayMs,
  type SocketLike,
  type VisibilityTargetLike,
} from '../../src/client/net/wsClient.js';
import { Camera2D, MAX_CAMERA_ZOOM, MIN_CAMERA_ZOOM } from '../../src/client/render/camera.js';
import {
  createSceneryLayout,
  renderOceanBackground,
  type CanvasDrawCtx,
} from '../../src/client/render/scenery.js';
import {
  DEFAULT_SPRITE_CACHE_MAX,
  SpriteCache,
  buildSpriteKey,
  isFishShieldActive,
  type ClientFishEntity,
} from '../../src/client/render/spriteCache.js';
import {
  DEFAULT_THEME_ID,
  TANK_THEMES,
  TANK_THEME_ORDER,
  THEME_STORAGE_KEY,
  formatAsciiBar,
  getNextThemeId,
  getTankTheme,
  getTierColorForTheme,
  getUiTierColorForTheme,
  loadSavedTheme,
  saveTheme,
} from '../../src/client/theme/themes.js';

function makeFishEntity(overrides: Partial<ClientFishEntity> & { id: number }): ClientFishEntity {
  return {
    id: overrides.id,
    name: overrides.name ?? `Fish-${overrides.id}`,
    asciiGrid: overrides.asciiGrid ?? '><(((*>',
    lines: overrides.lines ?? ['><(((*>'],
    mirroredLines: overrides.mirroredLines ?? ['<*)))><'],
    points: overrides.points ?? 0,
    likes: overrides.likes ?? 0,
    createdAt: overrides.createdAt ?? 1_700_000_000_000,
    shieldBroken: overrides.shieldBroken ?? false,
    x: overrides.x ?? 1000,
    y: overrides.y ?? 1000,
    vx: overrides.vx ?? 30,
    vy: overrides.vy ?? 0,
    facingDir: overrides.facingDir ?? 1,
    lastMotionAt: overrides.lastMotionAt ?? 0,
  };
}

class MemoryStorage implements StorageLike {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

class FakeSocket implements SocketLike {
  readyState = 0; // CONNECTING
  binaryType = 'arraybuffer';
  readonly sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((ev: { readonly data: unknown }) => void) | null = null;

  open(): void {
    this.readyState = 1; // OPEN
    this.onopen?.();
  }
  emitMessage(data: unknown): void {
    this.onmessage?.({ data });
  }
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
    this.readyState = 3;
    this.onclose?.();
  }
}

class FakeVisibility implements VisibilityTargetLike {
  visibilityState: 'visible' | 'hidden' = 'visible';
  private readonly listeners = new Set<() => void>();
  addEventListener(_type: 'visibilitychange', listener: () => void): void {
    this.listeners.add(listener);
  }
  removeEventListener(_type: 'visibilitychange', listener: () => void): void {
    this.listeners.delete(listener);
  }
  setState(next: 'visible' | 'hidden'): void {
    this.visibilityState = next;
    for (const fn of this.listeners) fn();
  }
}

describe('Camera2D Fit-to-Height framing, edge clamping, zoom-at-cursor & frustum culling (AC-1 / Spec 006 / Spec 010)', () => {
  it('defaults to full-height framing (0..WORLD_HEIGHT), preserves zoom cursor, supports fitHeight & safe bounds on all viewports', () => {
    expect(MIN_CAMERA_ZOOM).toBe(0.2);

    // Default constructor on 1440x900, 1920x1080, 1280x720 and 390x844 fits full tank height immediately!
    const desktopCam = new Camera2D(1440, 900);
    expect(desktopCam.zoom).toBeCloseTo(900 / WORLD_HEIGHT, 5); // 0.375
    expect(desktopCam.screenToWorld(0, 0).y).toBeCloseTo(0, 4);
    expect(desktopCam.screenToWorld(0, 900).y).toBeCloseTo(WORLD_HEIGHT, 4);

    // resize() tracks fitHeight automatically when already fitted, but preserves manual zoom when zoomed in
    desktopCam.resize(1280, 720);
    expect(desktopCam.zoom).toBeCloseTo(720 / WORLD_HEIGHT, 5); // 0.30
    desktopCam.setZoom(1.2);
    desktopCam.resize(1440, 900);
    expect(desktopCam.zoom).toBeCloseTo(1.2, 5);

    const laptopCam = new Camera2D(1280, 720);
    expect(laptopCam.zoom).toBeCloseTo(720 / WORLD_HEIGHT, 5); // 0.30
    expect(laptopCam.screenToWorld(0, 0).y).toBeCloseTo(0, 4);
    expect(laptopCam.screenToWorld(0, 720).y).toBeCloseTo(WORLD_HEIGHT, 4);

    // Short / tiny viewports clamp safely to MIN_CAMERA_ZOOM (0.2) without NaN
    const tinyCam = new Camera2D(320, 480);
    expect(tinyCam.zoom).toBeCloseTo(480 / WORLD_HEIGHT, 5); // 0.20
    const landscapeShort = new Camera2D(667, 375);
    expect(landscapeShort.zoom).toBe(MIN_CAMERA_ZOOM); // 375/2400=0.15625 -> clamped to 0.2
    expect(landscapeShort.screenToWorld(0, 0).y).toBeGreaterThanOrEqual(-0.001);
    expect(landscapeShort.screenToWorld(0, 375).y).toBeLessThanOrEqual(WORLD_HEIGHT + 0.001);

    const fhdCam = new Camera2D(1920, 1080);
    expect(fhdCam.getFitHeightZoom()).toBeCloseTo(1080 / WORLD_HEIGHT, 5); // 0.45
    expect(fhdCam.zoom).toBeCloseTo(0.45, 5);
    expect(fhdCam.x).toBeCloseTo(WORLD_WIDTH * 0.5, 4); // Horizontally centered when wider than 5:3 tank
    expect(fhdCam.screenToWorld(0, 0).y).toBeCloseTo(0, 4);
    expect(fhdCam.screenToWorld(0, 1080).y).toBeCloseTo(WORLD_HEIGHT, 4);

    const cam = new Camera2D(1000, 800);
    cam.setZoom(1.0);
    cam.focusOn(2000, 1200);

    const screenX = 720;
    const screenY = 260;
    const before = cam.screenToWorld(screenX, screenY);

    cam.zoomAt(screenX, screenY, 1.5);
    const after = cam.screenToWorld(screenX, screenY);

    expect(after.x).toBeCloseTo(before.x, 4);
    expect(after.y).toBeCloseTo(before.y, 4);

    // fitHeight() snaps cleanly back to full vertical fit
    cam.fitHeight();
    expect(cam.zoom).toBeCloseTo(cam.getFitHeightZoom(), 5);
    expect(cam.screenToWorld(0, 0).y).toBeCloseTo(0, 4);
    expect(cam.screenToWorld(0, 800).y).toBeCloseTo(WORLD_HEIGHT, 4);

    // Zoom clamps strictly to [getMinZoom(), MAX_CAMERA_ZOOM]
    cam.zoomAt(500, 400, 100);
    expect(cam.zoom).toBe(MAX_CAMERA_ZOOM);
    cam.zoomAt(500, 400, 0.001);
    expect(cam.zoom).toBe(cam.getMinZoom());
    expect(cam.zoom).toBeGreaterThanOrEqual(MIN_CAMERA_ZOOM);

    // Pan to extreme corners when zoomed in NEVER exposes negative or >WORLD coordinates!
    cam.setZoom(1.0);
    cam.panBy(999_999, 999_999);
    const topLeft = cam.screenToWorld(0, 0);
    expect(topLeft.x).toBeCloseTo(0, 5);
    expect(topLeft.y).toBeCloseTo(0, 5);

    cam.panBy(-999_999, -999_999);
    const botRight = cam.screenToWorld(cam.width, cam.height);
    expect(botRight.x).toBeCloseTo(WORLD_WIDTH, 5);
    expect(botRight.y).toBeCloseTo(WORLD_HEIGHT, 5);

    // Mobile 390x844 fits full tank height and clamps top/left cleanly
    const mobileCam = new Camera2D(390, 844);
    expect(mobileCam.zoom).toBeCloseTo(844 / WORLD_HEIGHT, 5);
    mobileCam.focusOn(10, 10);
    expect(mobileCam.screenToWorld(0, 0).x).toBeGreaterThanOrEqual(-0.001);
    expect(mobileCam.screenToWorld(0, 0).y).toBeGreaterThanOrEqual(-0.001);

    // Ultrawide 5120x1440 centers horizontally at fitHeight while keeping vertical bounds exact
    const ultraWide = new Camera2D(5120, 1440);
    expect(ultraWide.zoom).toBeCloseTo(1440 / WORLD_HEIGHT, 5);
    expect(ultraWide.x).toBeCloseTo(WORLD_WIDTH * 0.5, 5);
    expect(ultraWide.screenToWorld(0, 0).y).toBeCloseTo(0, 4);
    expect(ultraWide.screenToWorld(0, 1440).y).toBeCloseTo(WORLD_HEIGHT, 4);

    // Follow smoothly converges toward target
    cam.setZoom(1.0);
    cam.focusOn(1000, 1000);
    cam.updateFollow(2000, 1400, 0.1);
    expect(cam.x).toBeGreaterThan(1000);
    expect(cam.x).toBeLessThan(2000);

    // Visible bounds include nearby fish and exclude faraway fish
    cam.focusOn(2000, 1200);
    cam.setZoom(1);
    const bounds = cam.getVisibleWorldBounds(120);
    expect(cam.isRectVisible(2000, 1200, 60, 20, bounds)).toBe(true);
    expect(cam.isRectVisible(50, 50, 40, 20, bounds)).toBe(false);
  });
});

describe('SpriteCache lazy LRU-250 cap, state invalidation & eviction (AC-2)', () => {
  it('enforces LRU 250 limit, promotes hot entries, invalidates on shield/tier/dir change, and evicts on death', () => {
    expect(DEFAULT_SPRITE_CACHE_MAX).toBe(250);
    const cache = new SpriteCache<{ readonly key: string; readonly ver: number }>(250);
    const now = 1_700_000_005_000;
    let renderCalls = 0;

    // Insert 250 fish (ids 1..250)
    for (let id = 1; id <= 250; id += 1) {
      const fish = makeFishEntity({ id, createdAt: now - 1000, shieldBroken: false });
      cache.getOrCreate(fish, now, (key) => {
        renderCalls += 1;
        return { key, ver: renderCalls };
      });
    }
    expect(cache.size).toBe(250);

    // Touch fish #1 so it becomes most-recently-used (should survive eviction of oldest!)
    const fish1 = makeFishEntity({ id: 1, createdAt: now - 1000, shieldBroken: false });
    const cached1 = cache.getOrCreate(fish1, now, (key) => {
      renderCalls += 1;
      return { key, ver: renderCalls };
    });
    expect(cached1.ver).toBe(1); // Cache hit!

    // Insert 50 more fish (ids 251..300) -> size stays strictly capped at 250
    for (let id = 251; id <= 300; id += 1) {
      const fish = makeFishEntity({ id, createdAt: now - 1000, shieldBroken: false });
      cache.getOrCreate(fish, now, (key) => {
        renderCalls += 1;
        return { key, ver: renderCalls };
      });
    }
    expect(cache.size).toBe(250);

    // Fish #1 survived because it was touched; Fish #2 was evicted!
    const hit1 = cache.getOrCreate(fish1, now, (key) => {
      renderCalls += 1;
      return { key, ver: renderCalls };
    });
    expect(hit1.ver).toBe(1);

    const fish2 = makeFishEntity({ id: 2, createdAt: now - 1000, shieldBroken: false });
    const miss2 = cache.getOrCreate(fish2, now, (key) => {
      renderCalls += 1;
      return { key, ver: renderCalls };
    });
    expect(miss2.ver).toBeGreaterThan(300);

    // Shield state change (shieldBroken false -> true OR age >= 2h) generates a distinct key
    expect(isFishShieldActive(fish1, now)).toBe(true);
    expect(isFishShieldActive(fish1, now + SHIELD_MAX_AGE_MS)).toBe(false);
    const keyShieldOn = buildSpriteKey({ id: 1, tier: 1, dir: 1, hasShield: true });
    const keyShieldOff = buildSpriteKey({ id: 1, tier: 1, dir: 1, hasShield: false });
    expect(keyShieldOn).not.toBe(keyShieldOff);

    fish1.shieldBroken = true;
    const unshielded = cache.getOrCreate(fish1, now, (key) => {
      renderCalls += 1;
      return { key, ver: renderCalls };
    });
    expect(unshielded.key).toBe(keyShieldOff);

    // Flip direction -> new cache variant
    fish1.facingDir = -1;
    cache.getOrCreate(fish1, now, (key) => {
      renderCalls += 1;
      return { key, ver: renderCalls };
    });

    // Evicting fish #1 on eat/die removes ALL variants for fish #1 immediately
    const beforeEvict = cache.size;
    cache.evictFish(1);
    expect(cache.size).toBeLessThan(beforeEvict);
    expect(cache.hasFish(1)).toBe(false);
  });
});

describe('WsClient backoff+jitter, clock sync, visibility pause/resume & strict binary decode (AC-1)', () => {
  it('computes exponential backoff with ±30% jitter and RTT/2 clock offset', () => {
    expect(computeReconnectDelayMs(0, () => 0)).toBe(700);
    expect(computeReconnectDelayMs(0, () => 1)).toBe(1300);
    expect(computeReconnectDelayMs(1, () => 0.5)).toBe(2000);
    expect(computeReconnectDelayMs(10, () => 0.5)).toBe(30_000);

    // clientSentAt=1000, clientRecvAt=1100 (rtt=100, mid=1050), serverNow=1550 -> offset=+500ms
    expect(computeClockOffsetMs(1000, 1550, 1100)).toBe(500);
  });

  it('sends pause/resume on visibilitychange, decodes valid binary batches, and ignores corrupted binary frames', () => {
    const sockets: FakeSocket[] = [];
    const vis = new FakeVisibility();
    const receivedBatches: number[] = [];
    const receivedTypes: string[] = [];

    const client = new WsClient({
      url: 'ws://localhost:3000/ws',
      createSocket: () => {
        const s = new FakeSocket();
        sockets.push(s);
        return s;
      },
      visibilityTarget: vis,
      onMessage: (msg) => receivedTypes.push(msg.t),
      onMotionBatch: (batch) => receivedBatches.push(batch.serverUptimeMs),
    });

    client.connect();
    const sock = sockets[0]!;
    sock.open();

    // Valid snapshot JSON (with Spec 005 pellets, topLiked & 11-item FishCompactTuple)
    const sampleFish: FishCompactTuple = [1, 'Cá Test', '><(((*>', 10, 1000, 0, 500, 500, 20, 0, 3];
    sock.emitMessage(
      JSON.stringify({
        t: 'snapshot',
        serverId: 'server-1',
        serverNow: 2000,
        maxFish: 1000,
        world: { w: WORLD_WIDTH, h: WORLD_HEIGHT, waterTop: WATER_TOP_Y, floorBottom: FLOOR_BOTTOM_Y },
        hunt: { isHunting: false, nextHuntAt: 5000, huntEndsAt: null },
        rain: { active: false, x: 2000, y: 1200, radius: 520, endsAt: null, nextRainAt: 9000 },
        fish: [sampleFish],
        pellets: [[1, 2, 1200, 900, 4, -2]],
        wildPrey: [[1, 2, 1400, 1000, 40, 0]],
        leaderboard: [],
        topLiked: [],
      }),
    );
    expect(receivedTypes).toEqual(['snapshot']);

    // Valid binary MOTION_BATCH
    const validBuf = encodeMotionBatch({
      serverUptimeMs: 4321,
      records: [{ fishId: 1, x: 510, y: 500, vx: 20, vy: 0 }],
    });
    sock.emitMessage(validBuf.buffer.slice(validBuf.byteOffset, validBuf.byteOffset + validBuf.byteLength));
    expect(receivedBatches).toEqual([4321]);

    // Corrupted/truncated binary frame must NOT throw or dispatch
    sock.emitMessage(new Uint8Array([0x01, 0x05, 0x00]).buffer);
    expect(receivedBatches).toEqual([4321]);

    // Page Visibility hidden -> pause, visible -> resume
    vis.setState('hidden');
    vis.setState('visible');
    expect(sock.sent).toContain(JSON.stringify({ t: 'pause' }));
    expect(sock.sent).toContain(JSON.stringify({ t: 'resume' }));

    client.dispose();
    expect(sock.closed).toBe(true);
  });
});

describe('ApiClient storage, volatile browser detection & 401 session revocation (AC-1)', () => {
  it('detects Safari iOS / in-app WebViews and clears revoked token on 401 UNAUTHORIZED', async () => {
    expect(
      detectVolatileBrowser(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
      ),
    ).toEqual({ isIosSafari: true, isInApp: false });

    expect(detectVolatileBrowser('Mozilla/5.0 FBAN/FBIOS Zalo/24.1')).toEqual({
      isIosSafari: false,
      isInApp: true,
    });

    expect(
      detectVolatileBrowser(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      ),
    ).toEqual({ isIosSafari: false, isInApp: false });

    const storage = new MemoryStorage();
    const onRevoked = vi.fn();
    const fakeFetch = vi.fn(async () => ({
      ok: false,
      status: 401,
      json: async () => ({ code: 'UNAUTHORIZED', message: 'Phiên đã bị thu hồi.' }),
    })) as unknown as typeof fetch;

    const api = new ApiClient({
      storage,
      fetchImpl: fakeFetch,
      onSessionRevoked: onRevoked,
    });
    api.setToken('stale-token-123');
    expect(api.getToken()).toBe('stale-token-123');

    await expect(api.feedFish()).rejects.toBeInstanceOf(ApiClientError);
    expect(onRevoked).toHaveBeenCalledTimes(1);
    expect(api.getToken()).toBeNull();
  });

  it('handles Safari Private Mode storage errors gracefully without crashing', () => {
    const brokenStorage: StorageLike = {
      getItem: () => {
        throw new Error('QuotaExceededError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    const api = new ApiClient({ storage: brokenStorage });
    expect(() => api.setToken('tok-mem')).not.toThrow();
    expect(api.getToken()).toBe('tok-mem');
  });
});

describe('ASCII Ocean Scenery parallax & RetroAudioEngine (AC-3, Spec 004)', () => {
  it('places all corals, seaweeds, parallax layers, plankton motes, treasure chest, and bubbles inside bounds', () => {
    const layout = createSceneryLayout();
    expect(layout.seaweeds.length).toBeGreaterThanOrEqual(8);
    expect(layout.corals.length).toBeGreaterThanOrEqual(4);
    expect(layout.bubbles.length).toBeGreaterThanOrEqual(15);
    expect(layout.parallaxRidges.length).toBeGreaterThanOrEqual(6);
    expect(layout.distantSchools.length).toBeGreaterThanOrEqual(8);
    expect(layout.planktonMotes.length).toBeGreaterThanOrEqual(80);
    expect(layout.pebbles.length).toBeGreaterThanOrEqual(100);
    expect(layout.rocks.length).toBeGreaterThanOrEqual(5);
    expect(layout.airStoneBubbles.length).toBeGreaterThanOrEqual(30);
    expect(layout.chest.x).toBeGreaterThan(0);
    expect(layout.chest.x).toBeLessThan(WORLD_WIDTH);
    expect(layout.chest.y).toBeGreaterThanOrEqual(FLOOR_BOTTOM_Y - 120);
    expect(layout.chest.y).toBeLessThanOrEqual(WORLD_HEIGHT);
    for (const b of layout.bubbles) {
      expect(b.y).toBeGreaterThanOrEqual(WATER_TOP_Y);
      expect(b.y).toBeLessThanOrEqual(FLOOR_BOTTOM_Y);
    }
  });

  it('synthesizes boosted 8-bit tones + 2-layer ambient soundscape, cycles 3 audio modes (full/sfx/muted) & stays safe without AudioContext (Spec 010)', () => {
    const storage = new MemoryStorage();
    let startedOscillators = 0;
    let peakGain = 0;
    const fakeCtx = {
      currentTime: 0,
      state: 'running',
      destination: {},
      resume: vi.fn(async () => {}),
      createOscillator: () => ({
        type: 'sine' as const,
        frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
        connect: vi.fn(),
        start: () => {
          startedOscillators += 1;
        },
        stop: vi.fn(),
      }),
      createGain: () => ({
        gain: {
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: (val: number) => {
            if (val > peakGain) peakGain = val;
          },
        },
        connect: vi.fn(),
      }),
    };

    const audio = new RetroAudioEngine({ storage, createContext: () => fakeCtx });
    expect(audio.mode).toBe('full');
    expect(audio.isMuted).toBe(false);
    audio.playFeed();
    expect(startedOscillators).toBe(2);
    expect(peakGain).toBeGreaterThanOrEqual(0.14); // Boosted ~2.5x SFX gain!

    audio.playDash();
    audio.playPellet(0);
    audio.playPellet(1);
    audio.playPellet(2);
    audio.playLike();
    audio.playWildEat(0);
    audio.playWildEat(1);
    audio.playWildEat(2);
    expect(startedOscillators).toBe(17); // 10 + 1 + 2 + 4

    // Cycle 3 modes: full -> sfx -> muted -> full
    expect(audio.cycleMode()).toBe('sfx');
    expect(storage.getItem(AUDIO_MODE_STORAGE_KEY)).toBe('sfx');
    expect(audio.isMuted).toBe(false);

    expect(audio.cycleMode()).toBe('muted');
    expect(storage.getItem(AUDIO_MODE_STORAGE_KEY)).toBe('muted');
    expect(audio.isMuted).toBe(true);
    const countBeforeMuted = startedOscillators;
    audio.playEvolution();
    expect(startedOscillators).toBe(countBeforeMuted);

    expect(audio.cycleMode()).toBe('full');
    expect(storage.getItem(AUDIO_MODE_STORAGE_KEY)).toBe('full');
    audio.setMood('hunt');
    audio.setMood('rain');
    audio.setMood('normal');
    audio.setPaused(true);
    audio.setPaused(false);
    audio.dispose();

    // Legacy muted='1' migration works seamlessly when new key is absent
    const legacyStorage = new MemoryStorage();
    legacyStorage.setItem(AUDIO_MUTE_STORAGE_KEY, '1');
    const migrated = new RetroAudioEngine({ storage: legacyStorage, createContext: () => null });
    expect(migrated.mode).toBe('muted');
    expect(migrated.isMuted).toBe(true);
    expect(() => {
      migrated.setMode('full');
      migrated.unlock();
      migrated.playHuntStart();
      migrated.playRainStart();
      migrated.dispose();
    }).not.toThrow();
  });

  it('exercises 2-layer ambient soundscape timers, async resume, cached water buffer reuse, mood fades & dispose cleanup (Spec 010)', async () => {
    vi.useFakeTimers();
    try {
      let state: 'suspended' | 'running' = 'suspended';
      let currentTime = 1.0;
      let createBufferCalls = 0;
      let waterBedStarts = 0;
      let waterBedStops = 0;
      let ambientOscStarts = 0;
      let cancelScheduledCalls = 0;
      let closeCalls = 0;
      const bedRamps: number[] = [];

      const fullCtx = {
        get currentTime() {
          return currentTime;
        },
        get state() {
          return state;
        },
        sampleRate: 22_050,
        destination: {},
        resume: async () => {
          state = 'running';
        },
        close: async () => {
          closeCalls += 1;
        },
        createOscillator: () => ({
          type: 'sine' as const,
          frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
          start: () => {
            ambientOscStarts += 1;
          },
          stop: vi.fn(),
        }),
        createGain: () => ({
          gain: {
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: (val: number) => {
              bedRamps.push(val);
            },
            cancelScheduledValues: () => {
              cancelScheduledCalls += 1;
            },
          },
          connect: vi.fn(),
          disconnect: vi.fn(),
        }),
        createBuffer: (_ch: number, len: number) => {
          createBufferCalls += 1;
          const arr = new Float32Array(len);
          return { getChannelData: () => arr };
        },
        createBufferSource: () => ({
          buffer: null,
          loop: false,
          connect: vi.fn(),
          start: () => {
            waterBedStarts += 1;
          },
          stop: () => {
            waterBedStops += 1;
          },
          disconnect: vi.fn(),
        }),
        createBiquadFilter: () => ({
          type: 'bandpass' as const,
          frequency: { setValueAtTime: vi.fn() },
          Q: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
        }),
      };

      const audio = new RetroAudioEngine({
        storage: new MemoryStorage(),
        createContext: () => fullCtx,
      });

      // Pre-gesture SFX while context is suspended MUST NOT queue oscillators
      audio.playHuntStart();
      expect(ambientOscStarts).toBe(0);
      expect(audio.isRunning).toBe(false);

      // Unlock resolves async resume(), starts looping water bed once, and schedules ambient melody ticks
      audio.unlock();
      await Promise.resolve();
      expect(audio.isRunning).toBe(true);
      expect(createBufferCalls).toBe(1);
      expect(waterBedStarts).toBe(1);

      // Advance timers across normal, rain, and hunt moods -> spawns real ambient oscillators & anchors gain fades
      vi.advanceTimersByTime(5000);
      const afterNormal = ambientOscStarts;
      expect(afterNormal).toBeGreaterThan(0);

      currentTime = 6.0;
      audio.setMood('rain');
      expect(cancelScheduledCalls).toBeGreaterThanOrEqual(1);
      expect(bedRamps).toContain(0.052);
      vi.advanceTimersByTime(3000);
      const afterRain = ambientOscStarts;
      expect(afterRain).toBeGreaterThan(afterNormal);

      currentTime = 9.0;
      audio.setMood('hunt');
      expect(bedRamps).toContain(0.03);
      vi.advanceTimersByTime(2500);
      const afterHunt = ambientOscStarts;
      expect(afterHunt).toBeGreaterThan(afterRain);

      // Pausing stops water bed & halts ticks; unpausing restarts water bed REUSING cached buffer (zero realloc!)
      audio.setPaused(true);
      expect(waterBedStops).toBe(1);
      const pausedCount = ambientOscStarts;
      vi.advanceTimersByTime(3000);
      expect(ambientOscStarts).toBe(pausedCount);

      audio.setPaused(false);
      expect(waterBedStarts).toBe(2);
      expect(createBufferCalls).toBe(1); // Cached noise buffer reused!

      // Switching to 'sfx' stops water bed & ambient ticks
      audio.setMode('sfx');
      expect(waterBedStops).toBe(2);
      const sfxCount = ambientOscStarts;
      vi.advanceTimersByTime(3000);
      expect(ambientOscStarts).toBe(sfxCount);

      // Dispose closes AudioContext and prevents any future restart
      audio.setMode('full');
      audio.dispose();
      expect(closeCalls).toBe(1);
      const disposedCount = ambientOscStarts;
      audio.unlock();
      vi.advanceTimersByTime(3000);
      expect(ambientOscStarts).toBe(disposedCount);
    } finally {
      vi.useRealTimers();
    }
  });

  it('provides 4 artisanal material themes (default glass BỂ KÍNH, lcd, paper, crt), safe persistence & ASCII hunger bars (Spec 008/009)', () => {
    expect(DEFAULT_THEME_ID).toBe('glass');
    expect(TANK_THEME_ORDER).toEqual(['glass', 'lcd', 'paper', 'crt']);
    expect(getNextThemeId('glass')).toBe('lcd');
    expect(getNextThemeId('lcd')).toBe('paper');
    expect(getNextThemeId('paper')).toBe('crt');
    expect(getNextThemeId('crt')).toBe('glass');

    // Every material defines 6 distinct canvas tier colors + 6 WCAG-accessible UI tier colors, 3 pellet & 3 wild colors
    for (const id of TANK_THEME_ORDER) {
      const theme = getTankTheme(id);
      expect(theme).toBe(TANK_THEMES[id]);
      expect(theme.tierColors).toHaveLength(6);
      expect(theme.uiTierColors).toHaveLength(6);
      expect(theme.pelletColors).toHaveLength(3);
      expect(theme.wildColors).toHaveLength(3);
      expect(getTierColorForTheme(theme, 6)).toBe(theme.tierColors[5]);
      expect(getUiTierColorForTheme(theme, 6)).toBe(theme.uiTierColors[5]);
    }
    // BỂ KÍNH (glass) separates bright canvas fish colors from dark high-contrast ivory-HUD inks
    expect(getUiTierColorForTheme(TANK_THEMES.glass, 1)).not.toBe(
      getTierColorForTheme(TANK_THEMES.glass, 1),
    );
    expect(getUiTierColorForTheme(TANK_THEMES.glass, 4)).not.toBe(
      getTierColorForTheme(TANK_THEMES.glass, 4),
    );

    // Rendering all 4 themes across wide viewports (including exterior bezels minX < 0 / maxX > WORLD_WIDTH) runs cleanly
    // and paints exterior bezels AFTER shifted ASCII surface waves so waves never bleed onto the side frame
    const layout = createSceneryLayout();
    const bounds = { minX: -300, maxX: WORLD_WIDTH + 300, minY: 0, maxY: WORLD_HEIGHT };
    const rain = { active: true, x: 2000, y: 1200, radius: 520, endsAt: 99999, nextRainAt: 199999 };
    for (const id of TANK_THEME_ORDER) {
      let curveCalls = 0;
      let textCalls = 0;
      let lastLeftBezelOp = -1;
      let lastWaveTextOp = -1;
      let opSeq = 0;
      const mockCtx: CanvasDrawCtx = {
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        lineCap: 'butt',
        font: '',
        textAlign: 'left',
        textBaseline: 'alphabetic',
        globalAlpha: 1,
        fillRect: (x: number) => {
          opSeq += 1;
          if (x < 0) lastLeftBezelOp = opSeq;
        },
        fillText: (text: string) => {
          opSeq += 1;
          textCalls += 1;
          if (text.includes('~^~')) lastWaveTextOp = opSeq;
        },
        beginPath: () => {},
        closePath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        quadraticCurveTo: () => {
          curveCalls += 1;
        },
        arc: () => {},
        ellipse: () => {},
        fill: () => {},
        stroke: () => {},
        setLineDash: () => {},
        createLinearGradient: () => ({ addColorStop: () => {} }),
      };
      expect(() =>
        renderOceanBackground(mockCtx, layout, bounds, 2000, 1200, 12.5, true, 50, rain, TANK_THEMES[id]),
      ).not.toThrow();
      expect(lastLeftBezelOp).toBeGreaterThan(0);
      if (id === 'glass') {
        expect(curveCalls).toBeGreaterThan(20);
      } else {
        expect(textCalls).toBeGreaterThan(50);
        expect(lastLeftBezelOp).toBeGreaterThan(lastWaveTextOp);
      }
    }

    // Persistence round-trip + corrupted value fallback + Safari Private Mode safety
    const storage = new MemoryStorage();
    expect(loadSavedTheme(storage)).toBe('glass');
    saveTheme('paper', storage);
    expect(storage.getItem(THEME_STORAGE_KEY)).toBe('paper');
    expect(loadSavedTheme(storage)).toBe('paper');

    storage.setItem(THEME_STORAGE_KEY, 'corrupted-theme-xyz');
    expect(loadSavedTheme(storage)).toBe('glass');

    const brokenStorage: StorageLike = {
      getItem: () => {
        throw new Error('Blocked');
      },
      setItem: () => {
        throw new Error('Blocked');
      },
      removeItem: () => {
        throw new Error('Blocked');
      },
    };
    expect(loadSavedTheme(brokenStorage)).toBe('glass');
    expect(() => saveTheme('crt', brokenStorage)).not.toThrow();

    // ASCII bar rendering (0%, 50%, 100%, NaN & out-of-range clamped cleanly)
    expect(formatAsciiBar(0, 10)).toBe('[░░░░░░░░░░]');
    expect(formatAsciiBar(50, 10)).toBe('[█████░░░░░]');
    expect(formatAsciiBar(100, 10)).toBe('[██████████]');
    expect(formatAsciiBar(Number.NaN, 10)).toBe('[░░░░░░░░░░]');
    expect(formatAsciiBar(150, 10)).toBe('[██████████]');
  });
});
