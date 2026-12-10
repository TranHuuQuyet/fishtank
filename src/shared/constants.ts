import type { EvolutionTier } from './types.js';

export const SERVER_DEFAULT_ID = 'server-1';
export const MAX_FISH_PER_SERVER = 1000;

export const WORLD_WIDTH = 4000;
export const WORLD_HEIGHT = 2400;
export const WATER_TOP_Y = 80;
export const FLOOR_BOTTOM_Y = 2240;
export const SIDE_MARGIN = 40;

export const BASE_SWIM_SPEED = 85;
export const STEER_SPEED_MULTIPLIER = 1.35;
export const HUNT_SPEED_MULTIPLIER = 1.25;
export const NORMAL_STEER_MIN_MS = 6000;
export const NORMAL_STEER_MAX_MS = 10_000;
export const HUNT_STEER_MIN_MS = 1500;
export const HUNT_STEER_MAX_MS = 2500;
export const STEER_EPSILON_V = 2;

export const CHAR_WIDTH_RATIO = 0.6;
export const LINE_HEIGHT_RATIO = 1.15;
export const SPATIAL_GRID_CELL_SIZE = 300;

export const FEED_COOLDOWN_MS = 30_000;
export const DAILY_FEED_POINTS_CAP = 300;
export const STARVATION_MS = 12 * 3_600_000;

export const STEER_MIN_INTERVAL_MS = 350;
export const STEER_HOLD_MS = 6000;
export const STEER_ARRIVAL_RADIUS = 28;
export const DASH_COOLDOWN_MS = 4500;
export const DASH_DURATION_MS = 750;
export const DASH_SPEED_MULTIPLIER = 2.4;
export const EMOTE_COOLDOWN_MS = 4000;
export const ALLOWED_EMOTES = ['♥', '!', '?', 'zzz'] as const;
export const MAX_WORLD_PELLETS = 65;
export const PELLET_POINTS = [1, 2, 5] as const;
export const MAX_WILD_PREY = 48;
export const WILD_PREY_POINTS = [1, 3, 8] as const;
export const WILD_PREY_MIN_PLAYER_POINTS = [0, 5, 20] as const;

export const HUNT_INTERVAL_MS = 15 * 60_000;
export const HUNT_DURATION_MS = 2 * 60_000;
export const UTC7_OFFSET_MS = 7 * 3_600_000;

export const PLANKTON_RAIN_INTERVAL_MS = 5 * 60_000;
export const PLANKTON_RAIN_DURATION_MS = 60_000;
export const PLANKTON_RAIN_RADIUS = 520;
export const PLANKTON_RAIN_FEED_COOLDOWN_MS = 10_000;
export const PLANKTON_RAIN_FEED_BONUS = 2;

export const SHIELD_MAX_AGE_MS = 2 * 3_600_000;
export const SHIELD_BREAK_POINTS = 20;

export const BITE_DAMAGE_POINTS = 2;
export const BITE_IFRAMES_MS = 2000;
export const BITE_KNOCKBACK_SPEED = 120;
export const MIN_PREY_POINTS_FOR_BONUS = 5;
export const EAT_BONUS_RATIO = 0.25;
export const EAT_BONUS_MAX = 50;

export const MAX_ASCII_ROWS = 5;
export const MAX_ASCII_COLS = 10;
export const MIN_ASCII_NON_SPACE = 3;

export const MIN_NAME_LENGTH = 1;
export const MAX_NAME_LENGTH = 16;

// Exactly 32 printable ASCII special characters (all ASCII punctuation in 0x21..0x7E)
export const ALLOWED_ASCII_SPECIAL_CHARS = `!@#$%^&*()_-+=~<>[]{}|/\\:;.,'"\`?` as const;

export const EVOLUTION_TIERS: readonly [
  EvolutionTier,
  EvolutionTier,
  EvolutionTier,
  EvolutionTier,
  EvolutionTier,
  EvolutionTier,
] = [
  {
    tier: 1,
    label: 'Cá Bột',
    minPoints: 0,
    fontSize: 12,
    color: '#CBD5E1',
    speedMultiplier: 1.0,
    minHitboxW: 28,
    minHitboxH: 16,
  },
  {
    tier: 2,
    label: 'Cá Con',
    minPoints: 5,
    fontSize: 16,
    color: '#38BDF8',
    speedMultiplier: 0.95,
    minHitboxW: 36,
    minHitboxH: 20,
  },
  {
    tier: 3,
    label: 'Cá Trưởng Thành',
    minPoints: 20,
    fontSize: 22,
    color: '#34D399',
    speedMultiplier: 0.9,
    minHitboxW: 48,
    minHitboxH: 26,
  },
  {
    tier: 4,
    label: 'Cá Săn Mồi',
    minPoints: 60,
    fontSize: 28,
    color: '#FBBF24',
    speedMultiplier: 0.85,
    minHitboxW: 60,
    minHitboxH: 34,
  },
  {
    tier: 5,
    label: 'Cá Vua',
    minPoints: 180,
    fontSize: 36,
    color: '#FB923C',
    speedMultiplier: 0.8,
    minHitboxW: 76,
    minHitboxH: 42,
  },
  {
    tier: 6,
    label: 'Thủy Quái',
    minPoints: 500,
    fontSize: 46,
    color: '#F43F5E',
    speedMultiplier: 0.75,
    minHitboxW: 96,
    minHitboxH: 52,
  },
] as const;

export const MOTION_BATCH_OPCODE = 0x01;
export const MOTION_BATCH_HEADER_BYTES = 7;
export const MOTION_RECORD_BYTES = 12;
export const POS_QUANT_SCALE = 10;
export const VEL_QUANT_SCALE = 10;
export const MAX_X_QUANT = WORLD_WIDTH * POS_QUANT_SCALE;
export const MAX_Y_QUANT = WORLD_HEIGHT * POS_QUANT_SCALE;
export const MAX_VEL_QUANT = 32767;
