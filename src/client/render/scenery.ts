import {
  FLOOR_BOTTOM_Y,
  SIDE_MARGIN,
  WATER_TOP_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type PlanktonRainState,
} from '../../shared/index.js';
import type { VisibleWorldBounds } from './camera.js';
import { DEFAULT_THEME_ID, TANK_THEMES, type TankTheme } from '../theme/themes.js';

export interface ScenerySeaweed {
  readonly x: number;
  readonly baseY: number;
  readonly segments: number;
  readonly phase: number;
  readonly color: string;
}

export interface SceneryCoral {
  readonly x: number;
  readonly baseY: number;
  readonly lines: readonly string[];
  readonly color: string;
}

export interface SceneryProp {
  readonly x: number;
  readonly y: number;
  readonly lines: readonly string[];
  readonly color: string;
}

export interface AmbientBubble {
  x: number;
  y: number;
  readonly speedY: number;
  readonly swayAmp: number;
  readonly phase: number;
  readonly glyph: '°' | 'o' | 'O';
}

export interface ParallaxRidge {
  readonly x: number;
  readonly baseY: number;
  readonly lines: readonly string[];
}

export interface DistantSchoolFish {
  x: number;
  readonly y: number;
  readonly speedX: number;
  readonly glyph: string;
}

export interface AmbientPlanktonMote {
  readonly x: number;
  readonly y: number;
  readonly phase: number;
  readonly glyph: '·' | '.' | '+' | '°';
  readonly color: string;
}

export interface SceneryPebble {
  readonly x: number;
  readonly y: number;
  readonly rx: number;
  readonly ry: number;
  readonly color: string;
}

export interface SceneryRock {
  readonly x: number;
  readonly width: number;
  readonly height: number;
  readonly peakOffset: number;
  readonly tone: string;
  readonly highlight: string;
}

export interface AirStoneBubble {
  readonly originX: number;
  x: number;
  y: number;
  readonly radius: number;
  readonly speedY: number;
  readonly swayAmp: number;
  readonly phase: number;
}

export interface SceneryLayout {
  readonly seaweeds: readonly ScenerySeaweed[];
  readonly corals: readonly SceneryCoral[];
  readonly chest: SceneryProp;
  readonly props: readonly SceneryProp[];
  readonly bubbles: AmbientBubble[];
  readonly parallaxRidges: readonly ParallaxRidge[];
  readonly distantSchools: DistantSchoolFish[];
  readonly planktonMotes: readonly AmbientPlanktonMote[];
  readonly pebbles: readonly SceneryPebble[];
  readonly rocks: readonly SceneryRock[];
  readonly airStoneBubbles: AirStoneBubble[];
}

export interface CanvasDrawCtx {
  fillStyle: string | object;
  strokeStyle: string | object;
  lineWidth: number;
  lineCap: 'butt' | 'round' | 'square';
  font: string;
  textAlign: 'left' | 'right' | 'center' | 'start' | 'end';
  textBaseline: 'top' | 'hanging' | 'middle' | 'alphabetic' | 'ideographic' | 'bottom';
  globalAlpha: number;
  fillRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  arc(x: number, y: number, r: number, startAngle: number, endAngle: number): void;
  ellipse(
    x: number,
    y: number,
    radiusX: number,
    radiusY: number,
    rotation: number,
    startAngle: number,
    endAngle: number,
  ): void;
  fill(): void;
  stroke(): void;
  setLineDash(segments: number[]): void;
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): {
    addColorStop(offset: number, color: string): void;
  };
}

const CORAL_TEMPLATES: readonly { readonly lines: readonly string[]; readonly color: string }[] = [
  { lines: ['  \\|/  ', ' (\\|/) ', '  | |  ', '__|_|__'], color: '#D97706' },
  { lines: [' .~*~. ', '( /|\\ )', ' \\ | / ', '  \\|/  '], color: '#DB2777' },
  { lines: ['  /\\ /\\ ', ' (  v  )', '  \\ | / ', '  /_|_\\ '], color: '#0891B2' },
  { lines: ['  _*_  ', ' /\\|/\\ ', ' \\ | / ', '  \\|/  '], color: '#EA580C' },
];

const RIDGE_TEMPLATES: readonly (readonly string[])[] = [
  [
    '        /\\        ',
    '     __/  \\__     ',
    '   _/  /  \\  \\_   ',
    ' _/            \\_ ',
  ],
  [
    '      _.--._      ',
    '    _/      \\_    ',
    '  _/   /\\     \\_  ',
    '_/    /  \\      \\_',
  ],
  [
    '         /\\       ',
    '   /\\   /  \\_     ',
    ' _/  \\_/     \\_   ',
    '/              \\_ ',
  ],
];

const TREASURE_CHEST_LINES: readonly string[] = [
  '  ._________.  ',
  ' /  * $ * $  \\ ',
  '|=====[=]=====|',
  '|  . . . . .  |',
  '|_____________|',
];

const ANCHOR_LINES: readonly string[] = [
  '    (_)    ',
  '  ---|---  ',
  '     |     ',
  '  \\  |  /  ',
  '   \\_|_/   ',
];

const ROCK_ARCH_LINES: readonly string[] = [
  '   _.---._   ',
  ' ./  ___  \\. ',
  '/   /   \\   \\',
  '|__/     \\__|',
];

function createSeededRng(initialSeed: number): () => number {
  let s = initialSeed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function createSceneryLayout(): SceneryLayout {
  const rng = createSeededRng(20261209);
  const seaweedColors = ['#0F766E', '#115E59', '#15803D', '#0D9488'] as const;

  const seaweeds: ScenerySeaweed[] = [];
  for (let i = 0; i < 22; i += 1) {
    const x = Math.round(120 + (i * (WORLD_WIDTH - 240)) / 21 + (rng() - 0.5) * 90);
    seaweeds.push({
      x,
      baseY: FLOOR_BOTTOM_Y + 8,
      segments: 5 + Math.floor(rng() * 7),
      phase: rng() * Math.PI * 2,
      color: seaweedColors[i % seaweedColors.length] ?? '#0F766E',
    });
  }

  const corals: SceneryCoral[] = [];
  const coralXs = [320, 740, 1280, 1680, 2320, 2760, 3260, 3680];
  for (let i = 0; i < coralXs.length; i += 1) {
    const tpl = CORAL_TEMPLATES[i % CORAL_TEMPLATES.length]!;
    corals.push({
      x: coralXs[i]!,
      baseY: FLOOR_BOTTOM_Y + 6,
      lines: tpl.lines,
      color: tpl.color,
    });
  }

  const chest: SceneryProp = {
    x: Math.round(WORLD_WIDTH * 0.5),
    y: FLOOR_BOTTOM_Y - 56,
    lines: TREASURE_CHEST_LINES,
    color: '#CA8A04',
  };

  const props: SceneryProp[] = [
    { x: 960, y: FLOOR_BOTTOM_Y - 58, lines: ANCHOR_LINES, color: '#475569' },
    { x: 3040, y: FLOOR_BOTTOM_Y - 48, lines: ROCK_ARCH_LINES, color: '#334155' },
  ];

  const glyphs: readonly ('°' | 'o' | 'O')[] = ['°', 'o', 'O'];
  const bubbles: AmbientBubble[] = [];
  for (let i = 0; i < 42; i += 1) {
    bubbles.push({
      x: 100 + rng() * (WORLD_WIDTH - 200),
      y: WATER_TOP_Y + rng() * (FLOOR_BOTTOM_Y - WATER_TOP_Y),
      speedY: 16 + rng() * 24,
      swayAmp: 6 + rng() * 14,
      phase: rng() * Math.PI * 2,
      glyph: glyphs[i % glyphs.length] ?? '°',
    });
  }

  // Layer 1 Parallax (0.38x): distant underwater mountain ridges
  const parallaxRidges: ParallaxRidge[] = [];
  for (let i = 0; i < 10; i += 1) {
    parallaxRidges.push({
      x: Math.round(200 + i * 420 + (rng() - 0.5) * 100),
      baseY: Math.round(1450 + rng() * 480),
      lines: RIDGE_TEMPLATES[i % RIDGE_TEMPLATES.length]!,
    });
  }

  // Layer 2 Parallax (0.62x): distant tiny silhouette fish schools drifting gently
  const distantSchools: DistantSchoolFish[] = [];
  for (let i = 0; i < 16; i += 1) {
    const dir = i % 2 === 0 ? 1 : -1;
    distantSchools.push({
      x: 150 + rng() * (WORLD_WIDTH - 300),
      y: WATER_TOP_Y + 180 + rng() * (FLOOR_BOTTOM_Y - WATER_TOP_Y - 420),
      speedX: dir * (12 + rng() * 16),
      glyph: dir === 1 ? '><>  ><>' : '<><  <><',
    });
  }

  // Ambient glowing plankton motes spread across the entire water column (no empty black void!)
  const moteGlyphs: readonly ('·' | '.' | '+' | '°')[] = ['·', '.', '+', '°'];
  const moteColors = ['#38BDF8', '#34D399', '#7DD3FC', '#A5F3FC'] as const;
  const planktonMotes: AmbientPlanktonMote[] = [];
  for (let i = 0; i < 120; i += 1) {
    planktonMotes.push({
      x: Math.round(SIDE_MARGIN + rng() * (WORLD_WIDTH - SIDE_MARGIN * 2)),
      y: Math.round(WATER_TOP_Y + 40 + rng() * (FLOOR_BOTTOM_Y - WATER_TOP_Y - 80)),
      phase: rng() * Math.PI * 2,
      glyph: moteGlyphs[i % moteGlyphs.length] ?? '·',
      color: moteColors[i % moteColors.length] ?? '#38BDF8',
    });
  }

  // Pre-generated smooth river pebbles across seabed for real-life Glass Aquarium mode
  const pebblePalette = ['#9E825E', '#846C4F', '#B69A74', '#6E5E4E', '#CBB38E'] as const;
  const pebbles: SceneryPebble[] = [];
  for (let i = 0; i < 140; i += 1) {
    pebbles.push({
      x: Math.round(30 + rng() * (WORLD_WIDTH - 60)),
      y: Math.round(FLOOR_BOTTOM_Y + 12 + rng() * (WORLD_HEIGHT - FLOOR_BOTTOM_Y - 22)),
      rx: 6 + rng() * 11,
      ry: 4 + rng() * 5,
      color: pebblePalette[i % pebblePalette.length]!,
    });
  }

  // Sculpted aquascape hardscape rock formations
  const rockXs = [480, 1080, 1520, 2040, 2600, 3120, 3560];
  const rocks: SceneryRock[] = rockXs.map((rx, idx) => ({
    x: rx,
    width: 110 + (idx % 3) * 42,
    height: 58 + (idx % 4) * 22,
    peakOffset: (idx % 2 === 0 ? -1 : 1) * (14 + idx * 3),
    tone: idx % 2 === 0 ? '#46545B' : '#525E60',
    highlight: idx % 2 === 0 ? '#677B84' : '#748587',
  }));

  // Two realistic oxygen air-stone diffuser streams (left & right corners of the glass tank)
  const airStoneBubbles: AirStoneBubble[] = [];
  const airStoneOrigins = [210, WORLD_WIDTH - 210];
  for (const originX of airStoneOrigins) {
    for (let i = 0; i < 24; i += 1) {
      airStoneBubbles.push({
        originX,
        x: originX + (rng() - 0.5) * 26,
        y: WATER_TOP_Y + 20 + rng() * (FLOOR_BOTTOM_Y - WATER_TOP_Y - 40),
        radius: 2.5 + rng() * 5.2,
        speedY: 42 + rng() * 38,
        swayAmp: 6 + rng() * 12,
        phase: rng() * Math.PI * 2,
      });
    }
  }

  return {
    seaweeds,
    corals,
    chest,
    props,
    bubbles,
    parallaxRidges,
    distantSchools,
    planktonMotes,
    pebbles,
    rocks,
    airStoneBubbles,
  };
}

export function stepAmbientScenery(layout: SceneryLayout, dtSec: number): void {
  for (const b of layout.bubbles) {
    b.y -= b.speedY * dtSec;
    if (b.y < WATER_TOP_Y + 12) {
      b.y = FLOOR_BOTTOM_Y - 12;
    }
  }
  for (const ab of layout.airStoneBubbles) {
    ab.y -= ab.speedY * dtSec;
    if (ab.y < WATER_TOP_Y + 14) {
      ab.y = FLOOR_BOTTOM_Y - 10;
    }
  }
  for (const s of layout.distantSchools) {
    s.x += s.speedX * dtSec;
    if (s.x > WORLD_WIDTH + 120) s.x = -120;
    else if (s.x < -120) s.x = WORLD_WIDTH + 120;
  }
}

function drawGlossyBubble(ctx: CanvasDrawCtx, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(224, 247, 255, 0.14)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(224, 247, 255, 0.55)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Upper-left specular glass reflection dot
  ctx.beginPath();
  ctx.arc(x - r * 0.32, y - r * 0.32, Math.max(1, r * 0.28), 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.fill();
}

function renderGlassAquariumBackground(
  ctx: CanvasDrawCtx,
  layout: SceneryLayout,
  bounds: VisibleWorldBounds,
  cameraX: number,
  cameraY: number,
  timeSec: number,
  isHunting: boolean,
  fishCount: number,
  rain: PlanktonRainState | null,
  theme: TankTheme,
): void {
  // 1. Air gap & overhead LED aquarium hood glow above WATER_TOP_Y
  const hoodGrad = ctx.createLinearGradient(0, 0, 0, WATER_TOP_Y + 10);
  hoodGrad.addColorStop(0, isHunting ? '#2D1018' : '#0B2330');
  hoodGrad.addColorStop(0.65, isHunting ? '#521B28' : '#194D63');
  hoodGrad.addColorStop(1, isHunting ? '#7D283A' : '#2C8BA8');
  ctx.fillStyle = hoodGrad;
  ctx.fillRect(0, 0, WORLD_WIDTH, WATER_TOP_Y + 10);

  // Clear natural turquoise-teal planted aquarium water gradient
  const waterGrad = ctx.createLinearGradient(0, WATER_TOP_Y, 0, FLOOR_BOTTOM_Y);
  waterGrad.addColorStop(0, '#2287A8');
  waterGrad.addColorStop(0.18, '#1A6E8C');
  waterGrad.addColorStop(0.55, '#12526B');
  waterGrad.addColorStop(0.92, '#0B3B4E');
  waterGrad.addColorStop(1, '#0A3142');
  ctx.fillStyle = waterGrad;
  ctx.fillRect(0, WATER_TOP_Y, WORLD_WIDTH, FLOOR_BOTTOM_Y - WATER_TOP_Y);

  // 2. Diagonal underwater LED caustic light shafts pouring through the water
  if (bounds.minY < 1450) {
    for (let x = 180; x < WORLD_WIDTH - 120; x += 380) {
      if (x + 260 < bounds.minX || x - 220 > bounds.maxX) continue;
      const sway = Math.sin(timeSec * 0.55 + x * 0.007) * 38;
      const beamGrad = ctx.createLinearGradient(x, WATER_TOP_Y, x + 90, WATER_TOP_Y + 980);
      beamGrad.addColorStop(
        0,
        isHunting ? 'rgba(251, 113, 133, 0.16)' : 'rgba(224, 247, 255, 0.15)',
      );
      beamGrad.addColorStop(
        0.65,
        isHunting ? 'rgba(251, 113, 133, 0.04)' : 'rgba(186, 230, 253, 0.04)',
      );
      beamGrad.addColorStop(1, 'rgba(186, 230, 253, 0)');
      ctx.fillStyle = beamGrad;
      ctx.beginPath();
      ctx.moveTo(x + sway - 35, WATER_TOP_Y);
      ctx.lineTo(x + sway + 65, WATER_TOP_Y);
      ctx.lineTo(x + sway + 175, WATER_TOP_Y + 980);
      ctx.lineTo(x + sway - 85, WATER_TOP_Y + 980);
      ctx.closePath();
      ctx.fill();
    }
  }

  // 3. Soft parallax distant aquascape rock silhouettes (layered depth)
  const pShiftX1 = (cameraX - WORLD_WIDTH * 0.5) * 0.62;
  const pShiftY1 = (cameraY - WORLD_HEIGHT * 0.5) * 0.52;
  ctx.fillStyle = 'rgba(7, 42, 56, 0.55)';
  for (let i = 0; i < layout.parallaxRidges.length; i += 1) {
    const ridge = layout.parallaxRidges[i]!;
    const rx = ridge.x + pShiftX1;
    const ry = Math.min(FLOOR_BOTTOM_Y - 10, ridge.baseY + pShiftY1 + 260);
    if (rx + 280 < bounds.minX || rx - 280 > bounds.maxX) continue;
    const w = 240 + (i % 3) * 70;
    const h = 150 + (i % 4) * 45;
    ctx.beginPath();
    ctx.moveTo(rx - w, FLOOR_BOTTOM_Y + 20);
    ctx.quadraticCurveTo(rx - w * 0.35, ry - h, rx, ry - h * 0.78);
    ctx.quadraticCurveTo(rx + w * 0.4, ry - h * 1.05, rx + w, FLOOR_BOTTOM_Y + 20);
    ctx.closePath();
    ctx.fill();
  }

  // 4. Distant tiny natural fish silhouettes drifting softly in background water
  const pShiftX2 = (cameraX - WORLD_WIDTH * 0.5) * 0.38;
  const pShiftY2 = (cameraY - WORLD_HEIGHT * 0.5) * 0.35;
  ctx.fillStyle = 'rgba(186, 230, 253, 0.14)';
  for (const school of layout.distantSchools) {
    const sx = school.x + pShiftX2;
    const sy = school.y + pShiftY2 + Math.sin(timeSec * 1.4 + school.y) * 5;
    if (sx + 70 < bounds.minX || sx - 70 > bounds.maxX || sy + 30 < bounds.minY || sy - 30 > bounds.maxY) {
      continue;
    }
    const dir = school.speedX >= 0 ? 1 : -1;
    for (let k = 0; k < 2; k += 1) {
      const fx = sx + k * 24 * -dir;
      const fy = sy + (k === 1 ? 8 : 0);
      ctx.beginPath();
      ctx.ellipse(fx, fy, 7, 3.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(fx - 6 * dir, fy);
      ctx.lineTo(fx - 12 * dir, fy - 3.5);
      ctx.lineTo(fx - 12 * dir, fy + 3.5);
      ctx.closePath();
      ctx.fill();
    }
  }

  // 5. Shimmering suspended water micro-particles
  for (let i = 0; i < layout.planktonMotes.length; i += 1) {
    const mote = layout.planktonMotes[i]!;
    const mx = mote.x + Math.sin(timeSec * 0.7 + mote.phase) * 10;
    const my = mote.y + Math.cos(timeSec * 0.5 + mote.phase) * 8;
    if (mx < bounds.minX || mx > bounds.maxX || my < bounds.minY || my > bounds.maxY) continue;
    ctx.globalAlpha = 0.12 + 0.18 * (0.5 + 0.5 * Math.sin(timeSec * 2 + mote.phase));
    ctx.fillStyle = theme.moteColors[i % 4]!;
    ctx.beginPath();
    ctx.arc(mx, my, 1.4 + (i % 2) * 0.7, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // 6. Plankton Rain Zone (soft golden shimmer in real tank)
  if (rain?.active) {
    const r = rain.radius;
    if (
      rain.x + r >= bounds.minX &&
      rain.x - r <= bounds.maxX &&
      rain.y + r >= bounds.minY &&
      rain.y - r <= bounds.maxY
    ) {
      ctx.globalAlpha = 0.1 + Math.sin(timeSec * 3) * 0.03;
      ctx.fillStyle = theme.rainFill;
      ctx.beginPath();
      ctx.arc(rain.x, rain.y, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = theme.rainStroke;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([12, 10]);
      ctx.beginPath();
      ctx.arc(rain.x, rain.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      for (let i = 0; i < 64; i += 1) {
        const angle = (i * 2.39996) % (Math.PI * 2);
        const radial = Math.sqrt((i + 0.5) / 64) * (r - 24);
        const px = rain.x + Math.cos(angle) * radial + Math.sin(timeSec * 2 + i) * 10;
        const fallOffset = ((timeSec * (55 + (i % 5) * 14) + i * 37) % (r * 1.6)) - r * 0.8;
        const py = rain.y + fallOffset;
        if ((px - rain.x) * (px - rain.x) + (py - rain.y) * (py - rain.y) > r * r) continue;
        ctx.globalAlpha = 0.5 + 0.45 * (0.5 + 0.5 * Math.sin(timeSec * 5 + i));
        ctx.fillStyle = i % 2 === 0 ? theme.rainGlyphs[0] : theme.rainGlyphs[1];
        ctx.beginPath();
        ctx.arc(px, py, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  // 7. Hunting Hour convergence zone ring
  if (isHunting) {
    const huntRadius = Math.max(500, Math.min(1600, 450 + Math.sqrt(fishCount) * 35));
    const pulse = 0.25 + Math.sin(timeSec * 4) * 0.08;
    ctx.globalAlpha = pulse;
    ctx.strokeStyle = theme.huntAccent;
    ctx.lineWidth = 3;
    ctx.setLineDash([18, 14]);
    ctx.beginPath();
    ctx.arc(WORLD_WIDTH * 0.5, (WATER_TOP_Y + FLOOR_BOTTOM_Y) * 0.5, huntRadius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  // 8. Smooth animated water surface meniscus + LED specular shimmer along WATER_TOP_Y
  if (bounds.minY <= WATER_TOP_Y + 48 && bounds.maxY >= WATER_TOP_Y - 36) {
    const step = 80;
    const startX = Math.max(0, Math.floor((bounds.minX - step) / step) * step);
    const endX = Math.min(WORLD_WIDTH, bounds.maxX + step);
    ctx.beginPath();
    ctx.moveTo(startX, WATER_TOP_Y + Math.sin(startX * 0.012 + timeSec * 2.3) * 4.5);
    for (let x = startX; x <= endX; x += step) {
      const waveY = WATER_TOP_Y + Math.sin(x * 0.012 + timeSec * 2.3) * 4.5;
      const midX = x + step * 0.5;
      const midY = WATER_TOP_Y + Math.cos(midX * 0.012 + timeSec * 1.9) * 4.5;
      ctx.quadraticCurveTo(x + step * 0.25, waveY, midX, midY);
    }
    ctx.strokeStyle = isHunting ? 'rgba(253, 164, 175, 0.82)' : 'rgba(224, 247, 255, 0.78)';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Soft bright reflection ribbon right below the surface
    ctx.fillStyle = isHunting ? 'rgba(251, 113, 133, 0.14)' : 'rgba(224, 247, 255, 0.14)';
    ctx.fillRect(startX, WATER_TOP_Y + 2, Math.max(0, endX - startX), 12);
  }

  // 9. Natural river-sand seabed, smooth pebbles, hardscape rocks, driftwood chest, soft plants & air stones
  if (bounds.maxY >= FLOOR_BOTTOM_Y - 290) {
    // 9a. Layered sandy substrate
    const sandGrad = ctx.createLinearGradient(0, FLOOR_BOTTOM_Y - 8, 0, WORLD_HEIGHT);
    sandGrad.addColorStop(0, '#D4B98F');
    sandGrad.addColorStop(0.22, '#B99A6E');
    sandGrad.addColorStop(1, '#826A4A');
    ctx.fillStyle = sandGrad;
    ctx.beginPath();
    ctx.moveTo(0, WORLD_HEIGHT);
    ctx.lineTo(0, FLOOR_BOTTOM_Y);
    for (let x = 0; x <= WORLD_WIDTH; x += 200) {
      const dune = Math.sin(x * 0.004) * 8;
      ctx.lineTo(x, FLOOR_BOTTOM_Y + dune);
    }
    ctx.lineTo(WORLD_WIDTH, WORLD_HEIGHT);
    ctx.closePath();
    ctx.fill();

    // Soft bright sandy ridge highlight
    ctx.strokeStyle = 'rgba(250, 238, 212, 0.35)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = 0; x <= WORLD_WIDTH; x += 200) {
      const dune = Math.sin(x * 0.004) * 8;
      if (x === 0) ctx.moveTo(x, FLOOR_BOTTOM_Y + dune);
      else ctx.lineTo(x, FLOOR_BOTTOM_Y + dune);
    }
    ctx.stroke();

    // 9b. Rounded river pebbles
    for (const p of layout.pebbles) {
      if (p.x + p.rx < bounds.minX || p.x - p.rx > bounds.maxX) continue;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, p.rx, p.ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 248, 232, 0.22)';
      ctx.beginPath();
      ctx.ellipse(p.x - p.rx * 0.25, p.y - p.ry * 0.3, p.rx * 0.38, p.ry * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 9c. Sculpted aquascape volcanic rocks
    for (const rock of layout.rocks) {
      if (rock.x + rock.width < bounds.minX || rock.x - rock.width > bounds.maxX) continue;
      const base = FLOOR_BOTTOM_Y + 14;
      ctx.fillStyle = rock.tone;
      ctx.beginPath();
      ctx.moveTo(rock.x - rock.width * 0.5, base);
      ctx.quadraticCurveTo(
        rock.x - rock.width * 0.32,
        base - rock.height,
        rock.x + rock.peakOffset,
        base - rock.height * 0.92,
      );
      ctx.quadraticCurveTo(rock.x + rock.width * 0.38, base - rock.height * 0.65, rock.x + rock.width * 0.5, base);
      ctx.closePath();
      ctx.fill();

      // Sunlit upper rock facet
      ctx.fillStyle = rock.highlight;
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      ctx.moveTo(rock.x - rock.width * 0.36, base - rock.height * 0.24);
      ctx.quadraticCurveTo(
        rock.x - rock.width * 0.18,
        base - rock.height * 0.94,
        rock.x + rock.peakOffset,
        base - rock.height * 0.88,
      );
      ctx.lineTo(rock.x + rock.peakOffset * 0.5, base - rock.height * 0.32);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // 9d. Lush swaying planted aquatic Vallisneria ribbons (smooth bezier leaves!)
    ctx.lineCap = 'round';
    for (let swIdx = 0; swIdx < layout.seaweeds.length; swIdx += 1) {
      const sw = layout.seaweeds[swIdx]!;
      if (sw.x + 70 < bounds.minX || sw.x - 70 > bounds.maxX) continue;
      const height = sw.segments * 22 + 34;
      const baseColor = theme.seaweedColors[swIdx % 4]!;
      // Draw a natural cluster of 3 overlapping swaying blades per plant tuft
      for (let b = -1; b <= 1; b += 1) {
        const bladeH = height * (b === 0 ? 1 : 0.78);
        const bx = sw.x + b * 9;
        const sway = Math.sin(timeSec * 1.45 + sw.phase + b * 0.7) * (16 + bladeH * 0.08);
        ctx.strokeStyle = b === 0 ? '#2AB35E' : baseColor;
        ctx.lineWidth = b === 0 ? 6 : 4.5;
        ctx.beginPath();
        ctx.moveTo(bx, sw.baseY + 4);
        ctx.quadraticCurveTo(
          bx + sway * 0.45 + b * 6,
          sw.baseY - bladeH * 0.52,
          bx + sway + b * 12,
          sw.baseY - bladeH,
        );
        ctx.stroke();
      }
    }

    // 9e. Soft broadleaf decorative aquatic bush/anemone tufts
    for (let cIdx = 0; cIdx < layout.corals.length; cIdx += 1) {
      const coral = layout.corals[cIdx]!;
      if (coral.x + 80 < bounds.minX || coral.x - 80 > bounds.maxX) continue;
      const stemColor = theme.coralColors[cIdx % 4]!;
      for (let frond = -2; frond <= 2; frond += 1) {
        const sway = Math.sin(timeSec * 1.7 + cIdx + frond * 0.6) * 8;
        const fx = coral.x + frond * 12 + sway;
        const fy = coral.baseY - (36 + (2 - Math.abs(frond)) * 14);
        ctx.strokeStyle = stemColor;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(coral.x + frond * 4, coral.baseY + 4);
        ctx.quadraticCurveTo(coral.x + frond * 9, coral.baseY - 22, fx, fy);
        ctx.stroke();
        ctx.fillStyle = stemColor;
        ctx.beginPath();
        ctx.arc(fx, fy, 6, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 9f. Sunken wooden treasure chest near center seabed (Pearl spawn landmark!)
    const chest = layout.chest;
    if (chest.x + 120 >= bounds.minX && chest.x - 120 <= bounds.maxX) {
      const cx = chest.x - 42;
      const cy = FLOOR_BOTTOM_Y - 38;
      // Wood body
      ctx.fillStyle = '#784421';
      ctx.fillRect(cx, cy + 12, 84, 34);
      // Curved lid
      ctx.fillStyle = '#925429';
      ctx.beginPath();
      ctx.moveTo(cx - 2, cy + 12);
      ctx.quadraticCurveTo(cx + 42, cy - 12, cx + 86, cy + 12);
      ctx.closePath();
      ctx.fill();
      // Gold trim & clasp
      ctx.fillStyle = '#EAB308';
      ctx.fillRect(cx, cy + 11, 84, 4);
      ctx.fillRect(cx + 36, cy + 9, 12, 12);
      // Warm golden glow peeking from chest
      ctx.fillStyle = 'rgba(254, 240, 138, 0.35)';
      ctx.beginPath();
      ctx.arc(chest.x, cy + 6, 18 + Math.sin(timeSec * 3) * 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // 9g. Two oxygen air-stone diffusers resting on the gravel (left & right)
    const stoneXs = [210, WORLD_WIDTH - 210];
    for (const sx of stoneXs) {
      if (sx + 40 < bounds.minX || sx - 40 > bounds.maxX) continue;
      ctx.fillStyle = '#334155';
      ctx.beginPath();
      ctx.ellipse(sx, FLOOR_BOTTOM_Y + 4, 24, 9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#64748B';
      ctx.beginPath();
      ctx.ellipse(sx, FLOOR_BOTTOM_Y + 1, 18, 5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 10. Glossy translucent round bubbles (both oxygen air-stone streams + ambient bubbles)
  for (const ab of layout.airStoneBubbles) {
    const bx = ab.originX + Math.sin(timeSec * 2.4 + ab.phase) * ab.swayAmp;
    if (bx + 12 < bounds.minX || bx - 12 > bounds.maxX || ab.y + 12 < bounds.minY || ab.y - 12 > bounds.maxY) {
      continue;
    }
    drawGlossyBubble(ctx, bx, ab.y, ab.radius);
  }
  for (let i = 0; i < layout.bubbles.length; i += 1) {
    const b = layout.bubbles[i]!;
    const bx = b.x + Math.sin(timeSec * 1.8 + b.phase) * b.swayAmp;
    if (bx + 10 < bounds.minX || bx - 10 > bounds.maxX || b.y + 10 < bounds.minY || b.y - 10 > bounds.maxY) {
      continue;
    }
    drawGlossyBubble(ctx, bx, b.y, 2.6 + (i % 3) * 1.6);
  }

  // 11. Realistic thick glass aquarium walls + silicone seams + exterior cabinet frame on wide viewports
  if (bounds.minX < 0) {
    ctx.fillStyle = '#181310';
    ctx.fillRect(bounds.minX - 20, -20, Math.abs(bounds.minX) + 20, WORLD_HEIGHT + 40);
    ctx.fillStyle = '#2B221C';
    ctx.fillRect(-16, 0, 16, WORLD_HEIGHT);
  }
  if (bounds.maxX > WORLD_WIDTH) {
    ctx.fillStyle = '#181310';
    ctx.fillRect(WORLD_WIDTH, -20, bounds.maxX - WORLD_WIDTH + 20, WORLD_HEIGHT + 40);
    ctx.fillStyle = '#2B221C';
    ctx.fillRect(WORLD_WIDTH, 0, 16, WORLD_HEIGHT);
  }
  if (bounds.minX <= SIDE_MARGIN + 30) {
    ctx.fillStyle = 'rgba(15, 23, 30, 0.55)';
    ctx.fillRect(0, 0, 6, WORLD_HEIGHT);
    ctx.fillStyle = 'rgba(224, 247, 255, 0.24)';
    ctx.fillRect(6, 0, 10, WORLD_HEIGHT);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.52)';
    ctx.fillRect(8, 0, 2, WORLD_HEIGHT);
  }
  if (bounds.maxX >= WORLD_WIDTH - SIDE_MARGIN - 30) {
    ctx.fillStyle = 'rgba(15, 23, 30, 0.55)';
    ctx.fillRect(WORLD_WIDTH - 6, 0, 6, WORLD_HEIGHT);
    ctx.fillStyle = 'rgba(224, 247, 255, 0.24)';
    ctx.fillRect(WORLD_WIDTH - 16, 0, 10, WORLD_HEIGHT);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.52)';
    ctx.fillRect(WORLD_WIDTH - 10, 0, 2, WORLD_HEIGHT);
  }
}

export function renderOceanBackground(
  ctx: CanvasDrawCtx,
  layout: SceneryLayout,
  bounds: VisibleWorldBounds,
  cameraX: number,
  cameraY: number,
  timeSec: number,
  isHunting: boolean,
  fishCount: number,
  rain: PlanktonRainState | null,
  theme: TankTheme = TANK_THEMES[DEFAULT_THEME_ID],
): void {
  if (theme.id === 'glass') {
    renderGlassAquariumBackground(
      ctx,
      layout,
      bounds,
      cameraX,
      cameraY,
      timeSec,
      isHunting,
      fishCount,
      rain,
      theme,
    );
    return;
  }
  // 1. Ocean vertical gradient
  const grad = ctx.createLinearGradient(0, 0, 0, WORLD_HEIGHT);
  grad.addColorStop(0, theme.waterStops[0]);
  grad.addColorStop(0.05, theme.waterStops[1]);
  grad.addColorStop(0.5, theme.waterStops[2]);
  grad.addColorStop(0.92, theme.waterStops[3]);
  grad.addColorStop(1, theme.waterStops[4]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

  // 2. Underwater sun shafts reaching deep into mid-water
  if (bounds.minY < 1100) {
    ctx.fillStyle = isHunting ? theme.huntAccent : theme.sunColor;
    const baseAlpha = isHunting ? Math.min(0.1, theme.sunAlpha) : theme.sunAlpha;
    for (let x = 200; x < WORLD_WIDTH - 150; x += 420) {
      if (x + 180 < bounds.minX || x - 180 > bounds.maxX) continue;
      const sway = Math.sin(timeSec * 0.45 + x * 0.008) * 32;
      ctx.globalAlpha = baseAlpha + Math.sin(timeSec * 0.8 + x) * (baseAlpha * 0.22);
      ctx.fillRect(x + sway, WATER_TOP_Y, 95, 760);
    }
    ctx.globalAlpha = 1;
  }

  // 3. Parallax Layer 1 (0.38x): distant underwater ASCII ridges
  const pShiftX1 = (cameraX - WORLD_WIDTH * 0.5) * 0.62;
  const pShiftY1 = (cameraY - WORLD_HEIGHT * 0.5) * 0.55;
  ctx.font = '18px "JetBrains Mono", Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = theme.ridgeInk;
  for (const ridge of layout.parallaxRidges) {
    const rx = ridge.x + pShiftX1;
    const ry = ridge.baseY + pShiftY1;
    if (rx + 220 < bounds.minX || rx - 220 > bounds.maxX || ry + 120 < bounds.minY || ry - 120 > bounds.maxY) {
      continue;
    }
    for (let i = 0; i < ridge.lines.length; i += 1) {
      ctx.fillText(ridge.lines[i]!, rx, ry + i * 20);
    }
  }

  // 4. Parallax Layer 2 (0.62x): distant tiny silhouette fish schools
  const pShiftX2 = (cameraX - WORLD_WIDTH * 0.5) * 0.38;
  const pShiftY2 = (cameraY - WORLD_HEIGHT * 0.5) * 0.35;
  ctx.font = '12px "JetBrains Mono", Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = theme.schoolInk;
  for (const school of layout.distantSchools) {
    const sx = school.x + pShiftX2;
    const sy = school.y + pShiftY2 + Math.sin(timeSec * 1.4 + school.y) * 5;
    if (sx + 90 < bounds.minX || sx - 90 > bounds.maxX || sy + 30 < bounds.minY || sy - 30 > bounds.maxY) {
      continue;
    }
    ctx.fillText(school.glyph, sx, sy);
  }

  // 5. Twinkling ambient plankton motes across the full water column
  ctx.font = '12px "JetBrains Mono", Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < layout.planktonMotes.length; i += 1) {
    const mote = layout.planktonMotes[i]!;
    const mx = mote.x + Math.sin(timeSec * 0.7 + mote.phase) * 10;
    const my = mote.y + Math.cos(timeSec * 0.5 + mote.phase) * 8;
    if (mx < bounds.minX || mx > bounds.maxX || my < bounds.minY || my > bounds.maxY) {
      continue;
    }
    ctx.globalAlpha = 0.14 + 0.22 * (0.5 + 0.5 * Math.sin(timeSec * 2.1 + mote.phase));
    ctx.fillStyle = theme.moteColors[i % 4]!;
    ctx.fillText(mote.glyph, mx, my);
  }
  ctx.globalAlpha = 1;

  // 6. Plankton Rain Zone (when active!)
  if (rain?.active) {
    const r = rain.radius;
    if (
      rain.x + r >= bounds.minX &&
      rain.x - r <= bounds.maxX &&
      rain.y + r >= bounds.minY &&
      rain.y - r <= bounds.maxY
    ) {
      ctx.globalAlpha = 0.08 + Math.sin(timeSec * 3) * 0.03;
      ctx.fillStyle = theme.rainFill;
      ctx.beginPath();
      ctx.arc(rain.x, rain.y, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = 0.52;
      ctx.strokeStyle = theme.rainStroke;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([12, 10]);
      ctx.beginPath();
      ctx.arc(rain.x, rain.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Shimmering falling ASCII plankton shower inside the rain circle
      ctx.font = '15px "JetBrains Mono", Menlo, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const rainGlyphs = ['*', '°', '+', '·'] as const;
      for (let i = 0; i < 64; i += 1) {
        const angle = (i * 2.39996) % (Math.PI * 2);
        const radial = Math.sqrt((i + 0.5) / 64) * (r - 24);
        const px = rain.x + Math.cos(angle) * radial + Math.sin(timeSec * 2 + i) * 10;
        const fallOffset = ((timeSec * (55 + (i % 5) * 14) + i * 37) % (r * 1.6)) - r * 0.8;
        const py = rain.y + fallOffset;
        const distSq = (px - rain.x) * (px - rain.x) + (py - rain.y) * (py - rain.y);
        if (distSq > r * r) continue;
        ctx.globalAlpha = 0.45 + 0.45 * (0.5 + 0.5 * Math.sin(timeSec * 5 + i));
        ctx.fillStyle = i % 2 === 0 ? theme.rainGlyphs[0] : theme.rainGlyphs[1];
        ctx.fillText(rainGlyphs[i % rainGlyphs.length]!, px, py);
      }
      ctx.globalAlpha = 1;
    }
  }

  // 7. Hunting Hour convergence zone ring
  if (isHunting) {
    const huntRadius = Math.max(500, Math.min(1600, 450 + Math.sqrt(fishCount) * 35));
    const pulse = 0.22 + Math.sin(timeSec * 4) * 0.08;
    ctx.globalAlpha = pulse;
    ctx.strokeStyle = theme.huntAccent;
    ctx.lineWidth = 3;
    ctx.setLineDash([18, 14]);
    ctx.beginPath();
    ctx.arc(WORLD_WIDTH * 0.5, (WATER_TOP_Y + FLOOR_BOTTOM_Y) * 0.5, huntRadius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  // 8. Aquarium inner glass highlights & swim rails along x = 0..WORLD_WIDTH
  if (bounds.minX <= SIDE_MARGIN + 24) {
    ctx.fillStyle = theme.glassTint;
    ctx.fillRect(0, 0, 14, WORLD_HEIGHT);
    ctx.fillStyle = theme.glassEdge;
    ctx.fillRect(0, 0, 3, WORLD_HEIGHT);
  }
  if (bounds.maxX >= WORLD_WIDTH - SIDE_MARGIN - 24) {
    ctx.fillStyle = theme.glassTint;
    ctx.fillRect(WORLD_WIDTH - 14, 0, 14, WORLD_HEIGHT);
    ctx.fillStyle = theme.glassEdge;
    ctx.fillRect(WORLD_WIDTH - 3, 0, 3, WORLD_HEIGHT);
  }

  ctx.strokeStyle = theme.railStroke;
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 12]);
  ctx.beginPath();
  ctx.moveTo(SIDE_MARGIN, WATER_TOP_Y);
  ctx.lineTo(SIDE_MARGIN, FLOOR_BOTTOM_Y);
  ctx.moveTo(WORLD_WIDTH - SIDE_MARGIN, WATER_TOP_Y);
  ctx.lineTo(WORLD_WIDTH - SIDE_MARGIN, FLOOR_BOTTOM_Y);
  ctx.stroke();
  ctx.setLineDash([]);

  // 9. Animated ASCII surface waves along WATER_TOP_Y
  if (bounds.minY <= WATER_TOP_Y + 40 && bounds.maxY >= WATER_TOP_Y - 40) {
    ctx.font = '16px "JetBrains Mono", Menlo, Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isHunting ? theme.waveHuntInk : theme.waveInk;
    const waveTile = '~^~  ~~  ~^~  ';
    const tileWidth = 140;
    const shift = (timeSec * 24) % tileWidth;
    const startX = Math.max(0, Math.floor((bounds.minX - tileWidth) / tileWidth) * tileWidth);
    const endX = Math.min(WORLD_WIDTH, bounds.maxX + tileWidth);
    for (let x = startX; x < endX; x += tileWidth) {
      ctx.fillText(waveTile, x - shift, WATER_TOP_Y);
    }
  }

  // 10. Seabed sand, seaweeds, corals, anchor, rock arch & treasure chest
  if (bounds.maxY >= FLOOR_BOTTOM_Y - 220) {
    ctx.fillStyle = theme.sandBg;
    ctx.fillRect(0, FLOOR_BOTTOM_Y, WORLD_WIDTH, WORLD_HEIGHT - FLOOR_BOTTOM_Y);

    ctx.font = '14px "JetBrains Mono", Menlo, Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = theme.sandInk;
    const sandTile = '._.~._.,_~._.._~';
    const sandW = 160;
    const sStart = Math.max(0, Math.floor(bounds.minX / sandW) * sandW);
    const sEnd = Math.min(WORLD_WIDTH, bounds.maxX + sandW);
    for (let x = sStart; x < sEnd; x += sandW) {
      ctx.fillText(sandTile, x, FLOOR_BOTTOM_Y + 4);
      ctx.fillText(' .  _   .  ~  . ', x + 18, FLOOR_BOTTOM_Y + 34);
      ctx.fillText('  ,   .   _    .', x + 8, FLOOR_BOTTOM_Y + 68);
    }

    ctx.font = '15px "JetBrains Mono", Menlo, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let swIdx = 0; swIdx < layout.seaweeds.length; swIdx += 1) {
      const sw = layout.seaweeds[swIdx]!;
      if (sw.x + 40 < bounds.minX || sw.x - 40 > bounds.maxX) continue;
      ctx.fillStyle = theme.seaweedColors[swIdx % 4]!;
      for (let seg = 0; seg < sw.segments; seg += 1) {
        const sway = Math.sin(timeSec * 1.5 + sw.phase + seg * 0.55) * (seg * 2.2);
        const glyph = (seg + Math.floor(timeSec * 1.2 + sw.phase)) % 2 === 0 ? ')' : '(';
        ctx.fillText(glyph, sw.x + sway, sw.baseY - seg * 18);
      }
    }

    ctx.font = '14px "JetBrains Mono", Menlo, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let cIdx = 0; cIdx < layout.corals.length; cIdx += 1) {
      const coral = layout.corals[cIdx]!;
      if (coral.x + 80 < bounds.minX || coral.x - 80 > bounds.maxX) continue;
      ctx.fillStyle = theme.coralColors[cIdx % 4]!;
      const topY = coral.baseY - coral.lines.length * 16;
      for (let i = 0; i < coral.lines.length; i += 1) {
        ctx.fillText(coral.lines[i]!, coral.x, topY + i * 16);
      }
    }

    ctx.font = '14px "JetBrains Mono", Menlo, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let pIdx = 0; pIdx < layout.props.length; pIdx += 1) {
      const prop = layout.props[pIdx]!;
      if (prop.x + 120 < bounds.minX || prop.x - 120 > bounds.maxX) continue;
      ctx.fillStyle = theme.propInks[pIdx % 2]!;
      for (let i = 0; i < prop.lines.length; i += 1) {
        ctx.fillText(prop.lines[i]!, prop.x, prop.y + i * 15);
      }
    }
    const chest = layout.chest;
    if (chest.x + 120 >= bounds.minX && chest.x - 120 <= bounds.maxX) {
      ctx.fillStyle = theme.chestInk;
      for (let i = 0; i < chest.lines.length; i += 1) {
        ctx.fillText(chest.lines[i]!, chest.x, chest.y + i * 15);
      }
    }
  }

  // 11. Ambient rising bubbles
  ctx.font = '13px "JetBrains Mono", Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = theme.bubbleInk;
  for (const b of layout.bubbles) {
    const bx = b.x + Math.sin(timeSec * 1.8 + b.phase) * b.swayAmp;
    if (bx < bounds.minX || bx > bounds.maxX || b.y < bounds.minY || b.y > bounds.maxY) {
      continue;
    }
    ctx.fillText(b.glyph, bx, b.y);
  }

  // 12. Exterior bezel frame drawn LAST on wide viewports so shifted surface waves never bleed outside [0..WORLD_WIDTH]
  if (bounds.minX < 0) {
    ctx.fillStyle = theme.clearBg;
    ctx.fillRect(bounds.minX - 20, -20, Math.abs(bounds.minX) + 20, WORLD_HEIGHT + 40);
    ctx.fillStyle = theme.glassEdge;
    ctx.fillRect(-4, 0, 4, WORLD_HEIGHT);
  }
  if (bounds.maxX > WORLD_WIDTH) {
    ctx.fillStyle = theme.clearBg;
    ctx.fillRect(WORLD_WIDTH, -20, bounds.maxX - WORLD_WIDTH + 20, WORLD_HEIGHT + 40);
    ctx.fillStyle = theme.glassEdge;
    ctx.fillRect(WORLD_WIDTH, 0, 4, WORLD_HEIGHT);
  }
}
