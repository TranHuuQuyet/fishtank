import {
  CHAR_WIDTH_RATIO,
  FLOOR_BOTTOM_Y,
  LINE_HEIGHT_RATIO,
  SHIELD_BREAK_POINTS,
  SIDE_MARGIN,
  STEER_ARRIVAL_RADIUS,
  STEER_HOLD_MS,
  WATER_TOP_Y,
  WILD_PREY_MIN_PLAYER_POINTS,
  WORLD_WIDTH,
  computeFishHitbox,
  getTierForPoints,
  mirrorAsciiLines,
  type EmoteKind,
  type EvolutionTier,
  type FishCompactTuple,
  type MotionBatch,
  type PelletCompactTuple,
  type PelletKindCode,
  type PlanktonRainState,
  type WildPreyCompactTuple,
  type WildPreyKindCode,
} from '../../shared/index.js';
import { Camera2D } from './camera.js';
import {
  createSceneryLayout,
  renderOceanBackground,
  stepAmbientScenery,
  type SceneryLayout,
} from './scenery.js';
import {
  DEFAULT_SPRITE_CACHE_MAX,
  SpriteCache,
  type ClientFishEntity,
} from './spriteCache.js';
import {
  DEFAULT_THEME_ID,
  getTankTheme,
  getTierColorForTheme,
  getUiTierColorForTheme,
  type TankTheme,
} from '../theme/themes.js';

const FONT_FAMILY = '"JetBrains Mono", "Fira Code", Menlo, Monaco, Consolas, monospace';
const NAME_FONT_SIZE = 12;
const NAME_GAP_PX = 6;
const SPRITE_PAD_X = 14;
const SPRITE_PAD_Y = 12;
const MAX_PARTICLES = 300;
const MAX_RIPPLES = 18;
const POP_DURATION_MS = 380;
const EMOTE_DURATION_MS = 3200;

interface CachedSprite {
  readonly surface: HTMLCanvasElement | OffscreenCanvas;
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly bodyCenterOffsetY: number;
}

interface ClientPellet {
  readonly id: number;
  readonly kind: PelletKindCode;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface ClientWildPrey {
  readonly id: number;
  readonly kind: WildPreyKindCode;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facingDir: 1 | -1;
}

interface ActiveEmote {
  readonly emote: EmoteKind;
  readonly expiresAt: number;
}

interface SteerMarker {
  readonly x: number;
  readonly y: number;
  readonly expiresAt: number;
}

export interface SelectedFishInfo {
  readonly id: number;
  readonly name: string;
  readonly points: number;
  readonly likes: number;
  readonly tierLabel: string;
  readonly tierColor: string;
  readonly x: number;
  readonly y: number;
}

export interface ParticleEffect {
  readonly kind: 'food' | 'bite' | 'eat' | 'die' | 'bubble' | 'evo' | 'dash' | 'like';
  x: number;
  y: number;
  vx: number;
  vy: number;
  lifeMs: number;
  maxLifeMs: number;
  readonly text: string;
  readonly color: string;
}

interface WaterRipple {
  readonly x: number;
  readonly y: number;
  lifeMs: number;
  readonly maxLifeMs: number;
}

export interface TankCanvasCallbacks {
  readonly onFollowChange?: (followingFishId: number | null) => void;
  readonly onFishSelect?: (fish: SelectedFishInfo | null) => void;
  readonly onWaterTap?: (worldX: number, worldY: number) => void;
  readonly onFishEvolved?: (fishId: number, fishName: string, newTier: EvolutionTier, x: number, y: number) => void;
}

export function tupleToClientFish(tuple: FishCompactTuple, nowMs: number): ClientFishEntity {
  const [id, name, asciiGrid, points, createdAt, shieldBrokenNum, x, y, vx, vy, likes] = tuple;
  const lines = asciiGrid.split('\n');
  return {
    id,
    name,
    asciiGrid,
    lines,
    mirroredLines: mirrorAsciiLines(lines),
    points,
    likes: likes ?? 0,
    createdAt,
    shieldBroken: shieldBrokenNum === 1,
    x,
    y,
    vx,
    vy,
    facingDir: vx < -0.5 ? -1 : 1,
    lastMotionAt: nowMs,
  };
}

function tupleToClientPellet(tuple: PelletCompactTuple): ClientPellet {
  const [id, kind, x, y, vx, vy] = tuple;
  return { id, kind, x, y, vx, vy };
}

function tupleToClientWildPrey(tuple: WildPreyCompactTuple): ClientWildPrey {
  const [id, kind, x, y, vx, vy] = tuple;
  return { id, kind, x, y, vx, vy, facingDir: vx < -0.5 ? -1 : 1 };
}

function createOffscreenSurface(pixelW: number, pixelH: number): {
  readonly surface: HTMLCanvasElement | OffscreenCanvas;
  readonly ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
} {
  if (typeof OffscreenCanvas !== 'undefined') {
    const surface = new OffscreenCanvas(pixelW, pixelH);
    const ctx = surface.getContext('2d');
    if (ctx) return { surface, ctx };
  }
  const canvas = document.createElement('canvas');
  canvas.width = pixelW;
  canvas.height = pixelH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not acquire 2D context for SpriteCache');
  }
  return { surface: canvas, ctx };
}

function renderFishSprite(
  fish: ClientFishEntity,
  tier: EvolutionTier,
  hasShield: boolean,
  dpr: number,
  theme: TankTheme,
): CachedSprite {
  const drawLines = fish.facingDir === -1 ? fish.mirroredLines : fish.lines;
  const maxCols = drawLines.reduce((m, l) => Math.max(m, l.length), 1);
  const lineH = tier.fontSize * LINE_HEIGHT_RATIO;
  const asciiW = Math.max(maxCols * tier.fontSize * CHAR_WIDTH_RATIO + 10, tier.minHitboxW);
  const asciiH = Math.max(drawLines.length * lineH, tier.minHitboxH);
  const nameEstW = Math.max(fish.name.length * NAME_FONT_SIZE * 0.65 + 12, 40);

  const cssWidth = Math.ceil(Math.max(asciiW, nameEstW) + SPRITE_PAD_X * 2);
  const nameBandH = NAME_FONT_SIZE + NAME_GAP_PX;
  const cssHeight = Math.ceil(asciiH + nameBandH + SPRITE_PAD_Y * 2);

  const pixelW = Math.max(1, Math.ceil(cssWidth * dpr));
  const pixelH = Math.max(1, Math.ceil(cssHeight * dpr));
  const { surface, ctx } = createOffscreenSurface(pixelW, pixelH);

  ctx.scale(dpr, dpr);

  const centerX = cssWidth * 0.5;
  const bodyTopY = SPRITE_PAD_Y + nameBandH;
  const bodyCenterY = bodyTopY + asciiH * 0.5;
  const bodyColor = getTierColorForTheme(theme, tier.tier);

  if (hasShield) {
    ctx.save();
    ctx.strokeStyle = theme.shieldStroke;
    ctx.fillStyle = theme.shieldFill;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.ellipse(centerX, bodyCenterY, asciiW * 0.56 + 4, asciiH * 0.58 + 4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Fish name rendered strictly via Canvas fillText (zero DOM, zero XSS)
  ctx.font = `700 ${NAME_FONT_SIZE}px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = theme.nameShadow;
  ctx.fillText(fish.name, centerX + 1, SPRITE_PAD_Y + 1);
  ctx.fillStyle = hasShield ? theme.nameShieldInk : theme.nameInk;
  ctx.fillText(fish.name, centerX, SPRITE_PAD_Y);

  // Fish ASCII body
  ctx.font = `700 ${tier.fontSize}px ${FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const startY = bodyCenterY - ((drawLines.length - 1) * lineH) * 0.5;
  for (let i = 0; i < drawLines.length; i += 1) {
    const line = drawLines[i] ?? '';
    const ly = startY + i * lineH;
    ctx.fillStyle = theme.bodyShadow;
    ctx.fillText(line, centerX + 1, ly + 1);
    ctx.fillStyle = bodyColor;
    ctx.fillText(line, centerX, ly);
  }

  const bodyCenterOffsetY = bodyCenterY - cssHeight * 0.5;
  return { surface, cssWidth, cssHeight, bodyCenterOffsetY };
}

export class TankCanvasController {
  readonly camera: Camera2D;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly callbacks: TankCanvasCallbacks;
  private readonly scenery: SceneryLayout;
  private readonly spriteCache = new SpriteCache<CachedSprite>(DEFAULT_SPRITE_CACHE_MAX);
  private readonly fishes = new Map<number, ClientFishEntity>();
  private readonly pellets = new Map<number, ClientPellet>();
  private readonly wildPrey = new Map<number, ClientWildPrey>();
  private readonly fishPopStartMs = new Map<number, number>();
  private readonly fishEmotes = new Map<number, ActiveEmote>();
  private readonly particles: ParticleEffect[] = [];
  private readonly ripples: WaterRipple[] = [];

  private dpr = 1;
  private theme: TankTheme = getTankTheme(DEFAULT_THEME_ID);
  private rafId: number | null = null;
  private lastFrameTs = 0;
  private timeSec = 0;
  private clockOffsetMs = 0;
  private isHunting = false;
  private rainState: PlanktonRainState | null = null;
  private myFishId: number | null = null;
  private followFishId: number | null = null;
  private steerMarker: SteerMarker | null = null;
  private hasInitialFocus = false;
  private bubbleSpawnAccumSec = 0;
  private destroyed = false;

  // Pointer & touch gesture state
  private readonly activePointers = new Map<number, { x: number; y: number }>();
  private lastSinglePos: { x: number; y: number } | null = null;
  private pointerDownPos: { x: number; y: number } | null = null;
  private pointerMoved = false;
  private lastPinchDist: number | null = null;

  private readonly onResizeBound: () => void;
  private readonly onWheelBound: (ev: WheelEvent) => void;
  private readonly onPointerDownBound: (ev: PointerEvent) => void;
  private readonly onPointerMoveBound: (ev: PointerEvent) => void;
  private readonly onPointerUpBound: (ev: PointerEvent) => void;

  constructor(canvas: HTMLCanvasElement, callbacks: TankCanvasCallbacks = {}) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('HTML5 Canvas 2D context unavailable');
    }
    this.canvas = canvas;
    this.ctx = ctx;
    this.callbacks = callbacks;
    this.scenery = createSceneryLayout();
    this.camera = new Camera2D(window.innerWidth, window.innerHeight);

    this.onResizeBound = () => this.resizeToViewport();
    this.onWheelBound = (ev) => this.handleWheel(ev);
    this.onPointerDownBound = (ev) => this.handlePointerDown(ev);
    this.onPointerMoveBound = (ev) => this.handlePointerMove(ev);
    this.onPointerUpBound = (ev) => this.handlePointerUp(ev);

    this.resizeToViewport();
    window.addEventListener('resize', this.onResizeBound);
    canvas.addEventListener('wheel', this.onWheelBound, { passive: false });
    canvas.addEventListener('pointerdown', this.onPointerDownBound);
    canvas.addEventListener('pointermove', this.onPointerMoveBound);
    canvas.addEventListener('pointerup', this.onPointerUpBound);
    canvas.addEventListener('pointercancel', this.onPointerUpBound);
  }

  get fishCount(): number {
    return this.fishes.size;
  }

  getFishSummary(fishId: number): SelectedFishInfo | null {
    const fish = this.fishes.get(fishId);
    if (!fish) return null;
    const tier = getTierForPoints(fish.points);
    return {
      id: fish.id,
      name: fish.name,
      points: fish.points,
      likes: fish.likes,
      tierLabel: tier.label,
      tierColor: getUiTierColorForTheme(this.theme, tier.tier),
      x: fish.x,
      y: fish.y,
    };
  }

  setTheme(nextTheme: TankTheme): void {
    if (this.theme.id === nextTheme.id) return;
    this.theme = nextTheme;
    this.spriteCache.clear();
  }

  start(): void {
    if (this.rafId !== null || this.destroyed) return;
    this.lastFrameTs = performance.now();
    const loop = (ts: number) => {
      if (this.destroyed) return;
      this.rafId = requestAnimationFrame(loop);
      if (document.hidden) {
        this.lastFrameTs = ts;
        return;
      }
      const dtSec = Math.min(0.1, Math.max(0.001, (ts - this.lastFrameTs) / 1000));
      this.lastFrameTs = ts;
      this.timeSec += dtSec;
      this.stepAndRender(dtSec, ts);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  dispose(): void {
    this.destroyed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.onResizeBound);
    this.canvas.removeEventListener('wheel', this.onWheelBound);
    this.canvas.removeEventListener('pointerdown', this.onPointerDownBound);
    this.canvas.removeEventListener('pointermove', this.onPointerMoveBound);
    this.canvas.removeEventListener('pointerup', this.onPointerUpBound);
    this.canvas.removeEventListener('pointercancel', this.onPointerUpBound);
    this.spriteCache.clear();
    this.fishes.clear();
    this.pellets.clear();
    this.wildPrey.clear();
    this.fishPopStartMs.clear();
    this.fishEmotes.clear();
  }

  setClockOffset(offsetMs: number): void {
    this.clockOffsetMs = offsetMs;
  }

  setHunting(active: boolean): void {
    this.isHunting = active;
  }

  setRainState(rain: PlanktonRainState): void {
    this.rainState = rain;
  }

  setMyFishId(id: number | null): void {
    this.myFishId = id;
    if (id === null) {
      this.steerMarker = null;
      if (this.followFishId !== null) {
        this.setFollowFishId(null);
      }
    }
  }

  setFollowFishId(fishId: number | null): void {
    if (this.followFishId === fishId) return;
    this.followFishId = fishId;
    this.callbacks.onFollowChange?.(fishId);
  }

  setSteerMarker(worldX: number, worldY: number): void {
    this.steerMarker = { x: worldX, y: worldY, expiresAt: performance.now() + STEER_HOLD_MS };
  }

  focusOnPoint(worldX: number, worldY: number): void {
    this.setFollowFishId(null);
    this.camera.focusOn(worldX, worldY);
  }

  focusOnFish(fishId: number): boolean {
    const fish = this.fishes.get(fishId);
    if (!fish) return false;
    this.camera.focusOn(fish.x, fish.y);
    return true;
  }

  zoomStep(factor: number): void {
    this.camera.zoomAt(this.camera.width * 0.5, this.camera.height * 0.5, factor);
  }

  fitHeight(): void {
    this.setFollowFishId(null);
    this.camera.fitHeight();
  }

  applySnapshot(
    tuples: readonly FishCompactTuple[],
    pellets: readonly PelletCompactTuple[],
    wildPrey: readonly WildPreyCompactTuple[],
    isHunting: boolean,
    rain: PlanktonRainState,
  ): void {
    const now = Date.now() + this.clockOffsetMs;
    this.isHunting = isHunting;
    this.rainState = rain;
    this.fishes.clear();
    this.pellets.clear();
    this.wildPrey.clear();
    this.spriteCache.clear();
    for (const tuple of tuples) {
      const entity = tupleToClientFish(tuple, now);
      this.fishes.set(entity.id, entity);
    }
    for (const p of pellets) {
      const item = tupleToClientPellet(p);
      this.pellets.set(item.id, item);
    }
    for (const wp of wildPrey) {
      const item = tupleToClientWildPrey(wp);
      this.wildPrey.set(item.id, item);
    }

    if (this.followFishId !== null && !this.fishes.has(this.followFishId)) {
      this.setFollowFishId(null);
    }

    if (!this.hasInitialFocus && this.myFishId === null) {
      this.hasInitialFocus = true;
      this.focusDensestCluster();
    }
  }

  applySpawn(tuple: FishCompactTuple): void {
    const entity = tupleToClientFish(tuple, Date.now() + this.clockOffsetMs);
    this.fishes.set(entity.id, entity);
    this.triggerFishPop(entity.id);
  }

  applyFeed(fishId: number, points: number, shieldBroken: 0 | 1, x: number, y: number): void {
    const fish = this.fishes.get(fishId);
    if (fish) {
      const oldTier = getTierForPoints(fish.points);
      const newTier = getTierForPoints(points);
      fish.points = points;
      if (shieldBroken === 1) fish.shieldBroken = true;
      this.triggerFishPop(fishId);
      if (newTier.tier > oldTier.tier) {
        this.spawnEvolutionBurst(fish.x, fish.y, newTier);
        this.callbacks.onFishEvolved?.(fishId, fish.name, newTier, fish.x, fish.y);
      }
    }

    const pellets = ['.', 'o', '*'];
    for (let i = 0; i < 4; i += 1) {
      this.pushParticle({
        kind: 'food',
        x: x + (i - 1.5) * 14,
        y: Math.max(WATER_TOP_Y + 8, y - 48 - i * 8),
        vx: (Math.random() - 0.5) * 8,
        vy: 36 + i * 4,
        lifeMs: 0,
        maxLifeMs: 1250,
        text: pellets[i % pellets.length] ?? '.',
        color: this.theme.pelletColors[1],
      });
    }
  }

  applyPelletSpawn(tuple: PelletCompactTuple): void {
    const p = tupleToClientPellet(tuple);
    this.pellets.set(p.id, p);
  }

  applyPelletEat(
    pelletId: number,
    fishId: number,
    points: number,
    bonus: number,
    kind: PelletKindCode,
    x: number,
    y: number,
  ): void {
    this.pellets.delete(pelletId);
    const fish = this.fishes.get(fishId);
    if (fish) {
      const oldTier = getTierForPoints(fish.points);
      const newTier = getTierForPoints(points);
      fish.points = points;
      if (points >= SHIELD_BREAK_POINTS) fish.shieldBroken = true;
      this.triggerFishPop(fishId);
      if (newTier.tier > oldTier.tier) {
        this.spawnEvolutionBurst(fish.x, fish.y, newTier);
        this.callbacks.onFishEvolved?.(fishId, fish.name, newTier, fish.x, fish.y);
      }
    }
    const label = bonus > 0 ? `+${bonus}` : 'no';
    const color = this.theme.pelletColors[kind];
    this.pushParticle({
      kind: 'food',
      x,
      y: y - 10,
      vx: 0,
      vy: -30,
      lifeMs: 0,
      maxLifeMs: 1050,
      text: kind === 2 ? `(@) ${label}` : label,
      color,
    });
  }

  applyWildSpawn(tuple: WildPreyCompactTuple): void {
    const wp = tupleToClientWildPrey(tuple);
    this.wildPrey.set(wp.id, wp);
  }

  applyWildSync(tuples: readonly WildPreyCompactTuple[]): void {
    for (const tuple of tuples) {
      const [id, , x, y, vx, vy] = tuple;
      const existing = this.wildPrey.get(id);
      if (!existing) {
        this.wildPrey.set(id, tupleToClientWildPrey(tuple));
        continue;
      }
      const dx = x - existing.x;
      const dy = y - existing.y;
      if (dx * dx + dy * dy > 4900) {
        existing.x = x;
        existing.y = y;
      } else {
        existing.x += dx * 0.45;
        existing.y += dy * 0.45;
      }
      existing.vx = vx;
      existing.vy = vy;
      if (vx > 0.5) existing.facingDir = 1;
      else if (vx < -0.5) existing.facingDir = -1;
    }
  }

  applyWildEat(
    preyId: number,
    fishId: number,
    points: number,
    bonus: number,
    kind: WildPreyKindCode,
    x: number,
    y: number,
  ): void {
    this.wildPrey.delete(preyId);
    const fish = this.fishes.get(fishId);
    if (fish) {
      const oldTier = getTierForPoints(fish.points);
      const newTier = getTierForPoints(points);
      fish.points = points;
      if (points >= SHIELD_BREAK_POINTS) fish.shieldBroken = true;
      this.triggerFishPop(fishId);
      if (newTier.tier > oldTier.tier) {
        this.spawnEvolutionBurst(fish.x, fish.y, newTier);
        this.callbacks.onFishEvolved?.(fishId, fish.name, newTier, fish.x, fish.y);
      }
    }
    const label = bonus > 0 ? `+${bonus}` : 'no';
    const text = kind === 2 ? `★ ${label}` : `*! ${label}`;
    const color = this.theme.wildColors[kind];
    this.pushParticle({
      kind: 'eat',
      x,
      y: y - 10,
      vx: 0,
      vy: -32,
      lifeMs: 0,
      maxLifeMs: kind === 2 ? 1400 : 1000,
      text,
      color,
    });
  }

  applyDash(fishId: number): void {
    const fish = this.fishes.get(fishId);
    if (!fish) return;
    this.triggerFishPop(fishId);
    for (let i = 0; i < 4; i += 1) {
      this.pushParticle({
        kind: 'dash',
        x: fish.x - fish.facingDir * (16 + i * 14),
        y: fish.y + (Math.random() - 0.5) * 12,
        vx: -fish.facingDir * 24,
        vy: (Math.random() - 0.5) * 10,
        lifeMs: 0,
        maxLifeMs: 650,
        text: i % 2 === 0 ? '~~~' : '°',
        color: this.theme.dashTrailInk,
      });
    }
  }

  applyEmote(fishId: number, emote: EmoteKind): void {
    this.fishEmotes.set(fishId, { emote, expiresAt: performance.now() + EMOTE_DURATION_MS });
    this.triggerFishPop(fishId);
  }

  applyLike(fishId: number, likes: number): void {
    const fish = this.fishes.get(fishId);
    if (!fish) return;
    fish.likes = likes;
    this.triggerFishPop(fishId);
    this.pushParticle({
      kind: 'like',
      x: fish.x,
      y: fish.y - 20,
      vx: (Math.random() - 0.5) * 12,
      vy: -32,
      lifeMs: 0,
      maxLifeMs: 1200,
      text: '<3 +1',
      color: this.theme.emoteHeartInk,
    });
  }

  applyBite(victimId: number, victimPoints: number, x: number, y: number): void {
    const victim = this.fishes.get(victimId);
    if (victim) {
      victim.points = victimPoints;
      this.triggerFishPop(victimId);
    }
    this.pushParticle({
      kind: 'bite',
      x,
      y: y - 10,
      vx: 0,
      vy: -24,
      lifeMs: 0,
      maxLifeMs: 900,
      text: '*! -2',
      color: this.theme.huntAccent,
    });
  }

  applyEat(
    predatorId: number,
    predatorPoints: number,
    preyId: number,
    bonus: number,
    x: number,
    y: number,
  ): void {
    const predator = this.fishes.get(predatorId);
    if (predator) {
      const oldTier = getTierForPoints(predator.points);
      const newTier = getTierForPoints(predatorPoints);
      predator.points = predatorPoints;
      if (predatorPoints >= SHIELD_BREAK_POINTS) predator.shieldBroken = true;
      this.triggerFishPop(predatorId);
      if (newTier.tier > oldTier.tier) {
        this.spawnEvolutionBurst(predator.x, predator.y, newTier);
        this.callbacks.onFishEvolved?.(predatorId, predator.name, newTier, predator.x, predator.y);
      }
    }
    this.fishes.delete(preyId);
    this.fishPopStartMs.delete(preyId);
    this.fishEmotes.delete(preyId);
    this.spriteCache.evictFish(preyId);
    if (this.followFishId === preyId) this.setFollowFishId(null);
    this.pushParticle({
      kind: 'eat',
      x,
      y: y - 12,
      vx: 0,
      vy: -28,
      lifeMs: 0,
      maxLifeMs: 1100,
      text: bonus > 0 ? `*! +${bonus}` : '*!',
      color: this.theme.huntAccent,
    });
  }

  applyDie(fishId: number, killerId?: number, killerPoints?: number): void {
    const fish = this.fishes.get(fishId);
    if (fish) {
      this.pushParticle({
        kind: 'die',
        x: fish.x,
        y: fish.y,
        vx: 0,
        vy: -20,
        lifeMs: 0,
        maxLifeMs: 1200,
        text: 'x_x °',
        color: this.theme.dieInk,
      });
    }
    if (killerId !== undefined && killerPoints !== undefined) {
      const killer = this.fishes.get(killerId);
      if (killer) {
        killer.points = killerPoints;
        if (killerPoints >= SHIELD_BREAK_POINTS) killer.shieldBroken = true;
        this.triggerFishPop(killerId);
      }
    }
    this.fishes.delete(fishId);
    this.fishPopStartMs.delete(fishId);
    this.fishEmotes.delete(fishId);
    this.spriteCache.evictFish(fishId);
    if (this.followFishId === fishId) this.setFollowFishId(null);
  }

  applyMotionBatch(batch: MotionBatch): void {
    const now = Date.now() + this.clockOffsetMs;
    for (const rec of batch.records) {
      const fish = this.fishes.get(rec.fishId);
      if (!fish) continue;
      const dx = rec.x - fish.x;
      const dy = rec.y - fish.y;
      if (dx * dx + dy * dy > 6400) {
        fish.x = rec.x;
        fish.y = rec.y;
      } else {
        fish.x += dx * 0.5;
        fish.y += dy * 0.5;
      }
      fish.vx = rec.vx;
      fish.vy = rec.vy;
      if (rec.vx > 0.5) fish.facingDir = 1;
      else if (rec.vx < -0.5) fish.facingDir = -1;
      fish.lastMotionAt = now;
    }
  }

  private focusDensestCluster(): void {
    if (this.fishes.size === 0) {
      this.camera.focusOn(WORLD_WIDTH * 0.5, FLOOR_BOTTOM_Y - 260);
      return;
    }
    const counts = new Map<string, { count: number; sumX: number; sumY: number }>();
    let bestBucket = { count: 0, sumX: WORLD_WIDTH * 0.5, sumY: (WATER_TOP_Y + FLOOR_BOTTOM_Y) * 0.5 };
    for (const fish of this.fishes.values()) {
      const key = `${Math.floor(fish.x / 600)}:${Math.floor(fish.y / 600)}`;
      const entry = counts.get(key) ?? { count: 0, sumX: 0, sumY: 0 };
      entry.count += 1;
      entry.sumX += fish.x;
      entry.sumY += fish.y;
      counts.set(key, entry);
      if (entry.count > bestBucket.count) {
        bestBucket = entry;
      }
    }
    this.camera.focusOn(bestBucket.sumX / bestBucket.count, bestBucket.sumY / bestBucket.count);
  }

  private triggerFishPop(fishId: number): void {
    this.fishPopStartMs.set(fishId, performance.now());
  }

  private spawnEvolutionBurst(x: number, y: number, tier: EvolutionTier): void {
    const glyphs = ['★', '✦', '+', '*'] as const;
    const tierInk = getTierColorForTheme(this.theme, tier.tier);
    for (let i = 0; i < 8; i += 1) {
      const angle = (i / 8) * Math.PI * 2;
      this.pushParticle({
        kind: 'evo',
        x,
        y,
        vx: Math.cos(angle) * 58,
        vy: Math.sin(angle) * 48 - 10,
        lifeMs: 0,
        maxLifeMs: 1100,
        text: glyphs[i % glyphs.length]!,
        color: tierInk,
      });
    }
    this.pushParticle({
      kind: 'evo',
      x,
      y: y - 24,
      vx: 0,
      vy: -26,
      lifeMs: 0,
      maxLifeMs: 1600,
      text: `★ ${tier.label.toUpperCase()}!`,
      color: tierInk,
    });
  }

  private spawnWaterRipple(worldX: number, worldY: number): void {
    if (this.ripples.length >= MAX_RIPPLES) {
      this.ripples.shift();
    }
    this.ripples.push({ x: worldX, y: worldY, lifeMs: 0, maxLifeMs: 850 });
    this.pushParticle({
      kind: 'bubble',
      x: worldX,
      y: worldY,
      vx: 0,
      vy: -22,
      lifeMs: 0,
      maxLifeMs: 750,
      text: '(( ))',
      color: this.theme.rippleInk,
    });

    let nudged = 0;
    for (const fish of this.fishes.values()) {
      if (nudged >= 5) break;
      const dx = fish.x - worldX;
      const dy = fish.y - worldY;
      if (dx * dx + dy * dy <= 240 * 240) {
        this.triggerFishPop(fish.id);
        this.pushParticle({
          kind: 'bubble',
          x: fish.x + fish.facingDir * 16,
          y: fish.y - 6,
          vx: fish.facingDir * 6,
          vy: -28,
          lifeMs: 0,
          maxLifeMs: 900,
          text: '°',
          color: this.theme.bubbleInk,
        });
        nudged += 1;
      }
    }
  }

  private resizeToViewport(): void {
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    if (nextDpr !== this.dpr) {
      this.dpr = nextDpr;
      this.spriteCache.clear();
    }
    this.canvas.width = Math.floor(width * this.dpr);
    this.canvas.height = Math.floor(height * this.dpr);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.camera.resize(width, height);
  }

  private pushParticle(p: ParticleEffect): void {
    if (this.particles.length >= MAX_PARTICLES) {
      this.particles.shift();
    }
    this.particles.push(p);
  }

  private stepAndRender(dtSec: number, frameTs: number): void {
    const serverNowMs = Date.now() + this.clockOffsetMs;

    // 1. Interpolate fish & pellets smoothly
    for (const fish of this.fishes.values()) {
      fish.x += fish.vx * dtSec;
      fish.y += fish.vy * dtSec;

      if (fish.x < SIDE_MARGIN) {
        fish.x = SIDE_MARGIN;
        fish.vx = Math.abs(fish.vx);
        fish.facingDir = 1;
      } else if (fish.x > WORLD_WIDTH - SIDE_MARGIN) {
        fish.x = WORLD_WIDTH - SIDE_MARGIN;
        fish.vx = -Math.abs(fish.vx);
        fish.facingDir = -1;
      }

      if (fish.y < WATER_TOP_Y + 14) {
        fish.y = WATER_TOP_Y + 14;
        fish.vy = Math.abs(fish.vy);
      } else if (fish.y > FLOOR_BOTTOM_Y - 14) {
        fish.y = FLOOR_BOTTOM_Y - 14;
        fish.vy = -Math.abs(fish.vy);
      }
    }

    for (const p of this.pellets.values()) {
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
    }

    for (const wp of this.wildPrey.values()) {
      wp.x += wp.vx * dtSec;
      wp.y += wp.vy * dtSec;
      if (wp.x < SIDE_MARGIN + 24) {
        wp.x = SIDE_MARGIN + 24;
        wp.vx = Math.abs(wp.vx);
        wp.facingDir = 1;
      } else if (wp.x > WORLD_WIDTH - SIDE_MARGIN - 24) {
        wp.x = WORLD_WIDTH - SIDE_MARGIN - 24;
        wp.vx = -Math.abs(wp.vx);
        wp.facingDir = -1;
      }
      if (wp.y < WATER_TOP_Y + 24) {
        wp.y = WATER_TOP_Y + 24;
        wp.vy = Math.abs(wp.vy);
      } else if (wp.y > FLOOR_BOTTOM_Y - 28) {
        wp.y = FLOOR_BOTTOM_Y - 28;
        wp.vy = -Math.abs(wp.vy);
      }
    }

    // Clear active steer marker when expired or fish arrived
    if (this.steerMarker) {
      const mine = this.myFishId !== null ? this.fishes.get(this.myFishId) : undefined;
      const arrived =
        mine !== undefined &&
        Math.hypot(this.steerMarker.x - mine.x, this.steerMarker.y - mine.y) <=
          STEER_ARRIVAL_RADIUS + 8;
      if (frameTs >= this.steerMarker.expiresAt || arrived) {
        this.steerMarker = null;
      }
    }

    // 2. Camera follow mode (own fish or any inspected fish)
    if (this.followFishId !== null) {
      const target = this.fishes.get(this.followFishId);
      if (target) {
        this.camera.updateFollow(target.x, target.y, dtSec);
      }
    }

    // 3. Ambient scenery, ripples & particles
    stepAmbientScenery(this.scenery, dtSec);
    const dtMs = dtSec * 1000;
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const p = this.particles[i]!;
      p.lifeMs += dtMs;
      if (p.lifeMs >= p.maxLifeMs) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
    }
    for (let i = this.ripples.length - 1; i >= 0; i -= 1) {
      const rip = this.ripples[i]!;
      rip.lifeMs += dtMs;
      if (rip.lifeMs >= rip.maxLifeMs) {
        this.ripples.splice(i, 1);
      }
    }

    // 4. Render frame
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = this.theme.clearBg;
    ctx.fillRect(0, 0, this.camera.width, this.camera.height);

    ctx.translate(this.camera.width * 0.5, this.camera.height * 0.5);
    ctx.scale(this.camera.zoom, this.camera.zoom);
    ctx.translate(-this.camera.x, -this.camera.y);

    const bounds = this.camera.getVisibleWorldBounds(150);
    renderOceanBackground(
      ctx,
      this.scenery,
      bounds,
      this.camera.x,
      this.camera.y,
      this.timeSec,
      this.isHunting,
      this.fishes.size,
      this.rainState,
      this.theme,
    );

    // 5. Render floating collectibles (Shrimp ,~>, Star (★), Pearl (@))
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const p of this.pellets.values()) {
      if (p.x < bounds.minX || p.x > bounds.maxX || p.y < bounds.minY || p.y > bounds.maxY) {
        continue;
      }
      const bob = Math.sin(this.timeSec * 4 + p.id) * 3.5;
      const py = p.y + bob;
      if (p.kind === 2) {
        // Pearl (+5): glowing luminous halo!
        const pulseR = 16 + Math.sin(this.timeSec * 5 + p.id) * 3;
        ctx.save();
        ctx.globalAlpha = 0.22;
        ctx.fillStyle = this.theme.pelletColors[2];
        ctx.beginPath();
        ctx.arc(p.x, py, pulseR, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.8;
        ctx.strokeStyle = this.theme.pelletColors[1];
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.restore();
        ctx.font = `700 15px ${FONT_FAMILY}`;
        ctx.fillStyle = this.theme.pelletColors[2];
        ctx.fillText('(@)', p.x, py);
      } else if (p.kind === 1) {
        // Golden Star (+2)
        ctx.font = `700 14px ${FONT_FAMILY}`;
        ctx.fillStyle = this.theme.pelletColors[1];
        ctx.fillText('(★)', p.x, py);
      } else {
        // Little Shrimp (+1)
        ctx.font = `700 13px ${FONT_FAMILY}`;
        ctx.fillStyle = this.theme.pelletColors[0];
        ctx.fillText(p.vx < 0 ? '<~,' : ',~>', p.x, py);
      }
    }

    // 5b. Render living 3-tier Wild NPC Prey (no name tags, automatic mirror flip, safe & eatable 24/7)
    const myPoints =
      this.myFishId !== null ? (this.fishes.get(this.myFishId)?.points ?? 0) : Number.POSITIVE_INFINITY;
    for (const wp of this.wildPrey.values()) {
      if (
        wp.x + 50 < bounds.minX ||
        wp.x - 50 > bounds.maxX ||
        wp.y + 40 < bounds.minY ||
        wp.y - 40 > bounds.maxY
      ) {
        continue;
      }
      const bob = Math.sin(this.timeSec * 4.4 + wp.id * 1.1) * 2.6;
      const wy = wp.y + bob;
      const pitch = Math.max(-0.2, Math.min(0.2, wp.vy / 220)) * wp.facingDir;
      const canEat = myPoints >= WILD_PREY_MIN_PLAYER_POINTS[wp.kind];

      ctx.save();
      ctx.translate(wp.x, wy);
      if (Math.abs(pitch) > 0.01) ctx.rotate(pitch);

      if (wp.kind === 2) {
        // Tier 2: Glowing Rare Lantern Prey (+8, Tier 3+)
        const pulseR = 24 + Math.sin(this.timeSec * 4.5 + wp.id) * 4;
        ctx.globalAlpha = canEat ? 0.18 : 0.09;
        ctx.fillStyle = this.theme.wildColors[2];
        ctx.beginPath();
        ctx.arc(0, 0, pulseR, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = canEat ? 0.95 : 0.5;
        ctx.font = `700 15px ${FONT_FAMILY}`;
        ctx.fillStyle = this.theme.wildColors[2];
        ctx.fillText('  /\\  ', 0, -9);
        ctx.fillText(wp.facingDir === -1 ? '<(★)=>' : '<=(★)>', 0, 8);
      } else if (wp.kind === 1) {
        // Tier 1: Wild Sardine (+3, Tier 2+)
        ctx.globalAlpha = canEat ? 0.9 : 0.48;
        ctx.font = `700 14px ${FONT_FAMILY}`;
        ctx.fillStyle = this.theme.wildColors[1];
        const glyph =
          wp.id % 2 === 0
            ? wp.facingDir === -1
              ? '<°>=>'
              : '>=<°>'
            : wp.facingDir === -1
              ? '<°))><'
              : '><((°>';
        ctx.fillText(glyph, 0, 0);
      } else {
        // Tier 0: Wild Minnow (+1, Tier 1+)
        ctx.globalAlpha = 0.84;
        ctx.font = `600 12px ${FONT_FAMILY}`;
        ctx.fillStyle = this.theme.wildColors[0];
        const glyph =
          wp.id % 2 === 0
            ? wp.facingDir === -1
              ? '<><'
              : '><>'
            : wp.facingDir === -1
              ? '<°><'
              : '><°>';
        ctx.fillText(glyph, 0, 0);
      }
      ctx.restore();
    }

    // 6. Active Click-to-Lure waypoint marker ◎ + subtle guide line
    if (this.steerMarker) {
      const m = this.steerMarker;
      const mine = this.myFishId !== null ? this.fishes.get(this.myFishId) : undefined;
      ctx.save();
      if (mine) {
        ctx.strokeStyle = this.theme.steerLine;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        ctx.moveTo(mine.x, mine.y);
        ctx.lineTo(m.x, m.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      const pulse = 0.72 + 0.28 * Math.sin(this.timeSec * 7);
      ctx.globalAlpha = pulse;
      ctx.fillStyle = this.theme.steerInk;
      ctx.font = `700 16px ${FONT_FAMILY}`;
      ctx.fillText('◎', m.x, m.y);
      ctx.restore();
    }

    // 7. Expanding circular water tap ripples
    for (const rip of this.ripples) {
      const progress = rip.lifeMs / rip.maxLifeMs;
      const radius = 12 + progress * 68;
      ctx.save();
      ctx.globalAlpha = (1 - progress) * 0.65;
      ctx.strokeStyle = this.theme.rippleInk;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(rip.x, rip.y, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Occasional organic mouth bubble from visible fish
    this.bubbleSpawnAccumSec += dtSec;
    let shouldEmitMouthBubble = false;
    if (this.bubbleSpawnAccumSec >= 0.35) {
      this.bubbleSpawnAccumSec = 0;
      shouldEmitMouthBubble = true;
    }

    // 8. Frustum-culled organic fish rendering using lazy LRU-250 SpriteCache
    const bobFreq = this.isHunting ? 5.2 : 2.6;
    const bobAmp = this.isHunting ? 4.2 : 2.8;
    let bubbleCandidates = 0;

    for (const fish of this.fishes.values()) {
      const cols = fish.lines.reduce((m, l) => Math.max(m, l.length), 1);
      const hb = computeFishHitbox(cols, fish.lines.length, fish.points);
      if (!this.camera.isRectVisible(fish.x, fish.y, hb.width + 65, hb.height + 55, bounds)) {
        continue;
      }

      const sprite = this.spriteCache.getOrCreate(fish, serverNowMs, (_key, f, tier, hasShield) =>
        renderFishSprite(f, tier, hasShield, this.dpr, this.theme),
      );

      const bobY = Math.sin(this.timeSec * bobFreq + fish.id * 1.37) * bobAmp;
      const rawPitch = Math.max(-0.22, Math.min(0.22, fish.vy / 260));
      const pitch = rawPitch * fish.facingDir;

      let scale = 1;
      const popStart = this.fishPopStartMs.get(fish.id);
      if (popStart !== undefined) {
        const elapsed = frameTs - popStart;
        if (elapsed >= POP_DURATION_MS) {
          this.fishPopStartMs.delete(fish.id);
        } else {
          scale = 1 + Math.sin((elapsed / POP_DURATION_MS) * Math.PI) * 0.22;
        }
      }

      const renderY = fish.y + bobY;
      ctx.save();
      ctx.translate(fish.x, renderY);
      if (Math.abs(pitch) > 0.008) ctx.rotate(pitch);
      if (scale !== 1) ctx.scale(scale, scale);
      ctx.drawImage(
        sprite.surface,
        -sprite.cssWidth * 0.5,
        -sprite.cssHeight * 0.5 - sprite.bodyCenterOffsetY,
        sprite.cssWidth,
        sprite.cssHeight,
      );
      ctx.restore();

      const topEdge = renderY - sprite.cssHeight * 0.5 - sprite.bodyCenterOffsetY;

      // Active ASCII Emote Bubble above fish name
      const activeEmote = this.fishEmotes.get(fish.id);
      if (activeEmote) {
        if (frameTs >= activeEmote.expiresAt) {
          this.fishEmotes.delete(fish.id);
        } else {
          const floatY = topEdge - 14 - ((EMOTE_DURATION_MS - (activeEmote.expiresAt - frameTs)) / EMOTE_DURATION_MS) * 10;
          ctx.save();
          ctx.font = `700 13px ${FONT_FAMILY}`;
          ctx.fillStyle =
            activeEmote.emote === '♥' ? this.theme.emoteHeartInk : this.theme.emoteOtherInk;
          ctx.fillText(`[ ${activeEmote.emote === '♥' ? '<3' : activeEmote.emote} ]`, fish.x, floatY);
          ctx.restore();
        }
      }

      // Occasional mouth bubble
      if (shouldEmitMouthBubble && bubbleCandidates < 12 && Math.random() < 0.16) {
        shouldEmitMouthBubble = false;
        this.pushParticle({
          kind: 'bubble',
          x: fish.x + fish.facingDir * (hb.width * 0.52),
          y: renderY - 2,
          vx: fish.facingDir * 4,
          vy: -24 - Math.random() * 14,
          lifeMs: 0,
          maxLifeMs: 1100,
          text: '°',
          color: this.theme.bubbleInk,
        });
      }
      bubbleCandidates += 1;

      // Owner marker ring + pointer for player's own fish
      if (this.myFishId === fish.id) {
        ctx.save();
        ctx.strokeStyle = this.theme.myFishRing;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.ellipse(fish.x, renderY, hb.width * 0.62 + 8, hb.height * 0.68 + 8, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = this.theme.myFishRing;
        ctx.font = `700 12px ${FONT_FAMILY}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText('▼', fish.x, topEdge - 2);
        ctx.restore();
      }
    }

    // 9. Particles
    ctx.font = `700 14px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const p of this.particles) {
      if (p.x < bounds.minX || p.x > bounds.maxX || p.y < bounds.minY || p.y > bounds.maxY) {
        continue;
      }
      ctx.globalAlpha = Math.max(0, 1 - p.lifeMs / p.maxLifeMs);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // Screen-space subtle themed edge frame during Hunting Hour
    if (this.isHunting) {
      const pulse = 0.35 + Math.sin(this.timeSec * 4.5) * 0.15;
      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.globalAlpha = pulse;
      ctx.strokeStyle = this.theme.huntAccent;
      ctx.lineWidth = 8;
      ctx.strokeRect(4, 4, this.camera.width - 8, this.camera.height - 8);
      ctx.restore();
    }
  }

  private handleWheel(ev: WheelEvent): void {
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
    this.camera.zoomAt(ev.clientX, ev.clientY, factor);
  }

  private handlePointerDown(ev: PointerEvent): void {
    this.canvas.setPointerCapture(ev.pointerId);
    this.activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

    if (this.activePointers.size === 1) {
      this.lastSinglePos = { x: ev.clientX, y: ev.clientY };
      this.pointerDownPos = { x: ev.clientX, y: ev.clientY };
      this.pointerMoved = false;
      this.lastPinchDist = null;
    } else if (this.activePointers.size === 2) {
      this.lastSinglePos = null;
      this.pointerMoved = true;
      const pts = Array.from(this.activePointers.values());
      const p0 = pts[0]!;
      const p1 = pts[1]!;
      this.lastPinchDist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    }
  }

  private handlePointerMove(ev: PointerEvent): void {
    if (!this.activePointers.has(ev.pointerId)) return;
    this.activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

    if (this.activePointers.size === 1 && this.lastSinglePos) {
      const dx = ev.clientX - this.lastSinglePos.x;
      const dy = ev.clientY - this.lastSinglePos.y;
      if (this.pointerDownPos) {
        const totalMove = Math.hypot(
          ev.clientX - this.pointerDownPos.x,
          ev.clientY - this.pointerDownPos.y,
        );
        if (totalMove > 6) this.pointerMoved = true;
      }
      if (this.pointerMoved) {
        this.setFollowFishId(null);
        this.camera.panBy(dx, dy);
      }
      this.lastSinglePos = { x: ev.clientX, y: ev.clientY };
    } else if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values());
      const p0 = pts[0]!;
      const p1 = pts[1]!;
      const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      const midX = (p0.x + p1.x) * 0.5;
      const midY = (p0.y + p1.y) * 0.5;
      if (this.lastPinchDist && this.lastPinchDist > 8 && dist > 8) {
        this.camera.zoomAt(midX, midY, dist / this.lastPinchDist);
      }
      this.lastPinchDist = dist;
    }
  }

  private handlePointerUp(ev: PointerEvent): void {
    this.activePointers.delete(ev.pointerId);
    if (this.activePointers.size === 0) {
      if (!this.pointerMoved && this.pointerDownPos) {
        this.handleTap(this.pointerDownPos.x, this.pointerDownPos.y);
      }
      this.lastSinglePos = null;
      this.pointerDownPos = null;
      this.lastPinchDist = null;
    } else if (this.activePointers.size === 1) {
      const remaining = Array.from(this.activePointers.values())[0] ?? null;
      this.lastSinglePos = remaining;
      this.lastPinchDist = null;
    }
  }

  private handleTap(screenX: number, screenY: number): void {
    const worldPt = this.camera.screenToWorld(screenX, screenY);
    let best: ClientFishEntity | null = null;
    let bestDist = Infinity;

    for (const fish of this.fishes.values()) {
      const cols = fish.lines.reduce((m, l) => Math.max(m, l.length), 1);
      const hb = computeFishHitbox(cols, fish.lines.length, fish.points);
      const dx = Math.abs(worldPt.x - fish.x);
      const dy = Math.abs(worldPt.y - fish.y);
      if (dx <= hb.width * 0.65 + 16 && dy <= hb.height * 0.65 + 16) {
        const d = dx * dx + dy * dy;
        if (d < bestDist) {
          bestDist = d;
          best = fish;
        }
      }
    }

    if (best) {
      this.triggerFishPop(best.id);
      const tier = getTierForPoints(best.points);
      this.callbacks.onFishSelect?.({
        id: best.id,
        name: best.name,
        points: best.points,
        likes: best.likes,
        tierLabel: tier.label,
        tierColor: getUiTierColorForTheme(this.theme, tier.tier),
        x: best.x,
        y: best.y,
      });
      return;
    }

    // Check if tapping a living Wild NPC Prey -> immediately steer player fish to chase it!
    let tappedPrey: ClientWildPrey | null = null;
    let bestPreyDist = Infinity;
    for (const wp of this.wildPrey.values()) {
      const dx = Math.abs(worldPt.x - wp.x);
      const dy = Math.abs(worldPt.y - wp.y);
      if (dx <= 40 && dy <= 28) {
        const d = dx * dx + dy * dy;
        if (d < bestPreyDist) {
          bestPreyDist = d;
          tappedPrey = wp;
        }
      }
    }

    // Tap on open water or Wild NPC Prey -> dismiss inspect card, spawn ripple + Click-to-Lure waypoint!
    this.callbacks.onFishSelect?.(null);
    const targetX = tappedPrey ? tappedPrey.x : worldPt.x;
    const targetY = tappedPrey ? tappedPrey.y : worldPt.y;
    if (
      targetX >= 0 &&
      targetX <= WORLD_WIDTH &&
      targetY >= WATER_TOP_Y &&
      targetY <= FLOOR_BOTTOM_Y
    ) {
      this.spawnWaterRipple(targetX, targetY);
      if (this.myFishId !== null) {
        this.setSteerMarker(targetX, targetY);
      }
      this.callbacks.onWaterTap?.(targetX, targetY);
    }
  }
}
