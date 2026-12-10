import {
  FLOOR_BOTTOM_Y,
  HUNT_DURATION_MS,
  HUNT_INTERVAL_MS,
  PLANKTON_RAIN_DURATION_MS,
  PLANKTON_RAIN_INTERVAL_MS,
  PLANKTON_RAIN_RADIUS,
  UTC7_OFFSET_MS,
  WATER_TOP_Y,
  WORLD_WIDTH,
  type HuntScheduleState,
  type PlanktonRainState,
} from '../../shared/index.js';

const DAY_MS = 86_400_000;

export interface DevHuntOverride {
  readonly active: boolean;
  readonly endsAt: number | null;
}

export interface DevRainOverride {
  readonly active: boolean;
  readonly endsAt: number | null;
  readonly x: number;
  readonly y: number;
}

export function getUtc7DateString(nowMs: number): string {
  const shifted = new Date(nowMs + UTC7_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Hunting Hour activates for 2 minutes at the start of every 15-minute UTC+7 slot
 * (:00, :15, :30, :45), with full DEV_MODE override support.
 */
export function getHuntScheduleState(
  nowMs: number,
  devOverride?: DevHuntOverride | null,
): HuntScheduleState {
  const localMs = nowMs + UTC7_OFFSET_MS;
  const dayStartLocalMs = Math.floor(localMs / DAY_MS) * DAY_MS;
  const msIntoDay = localMs - dayStartLocalMs;
  const slotIndex = Math.floor(msIntoDay / HUNT_INTERVAL_MS); // 0..95 => :00, :15, :30, :45 UTC+7

  const slotStartUtcMs = dayStartLocalMs + slotIndex * HUNT_INTERVAL_MS - UTC7_OFFSET_MS;
  const slotEndUtcMs = slotStartUtcMs + HUNT_DURATION_MS;
  const nextSlotUtcMs = slotStartUtcMs + HUNT_INTERVAL_MS;

  if (devOverride && (devOverride.endsAt === null || nowMs < devOverride.endsAt)) {
    if (devOverride.active) {
      return {
        isHunting: true,
        nextHuntAt: nextSlotUtcMs,
        huntEndsAt: devOverride.endsAt,
      };
    }
    return {
      isHunting: false,
      nextHuntAt: nextSlotUtcMs,
      huntEndsAt: null,
    };
  }

  if (nowMs >= slotStartUtcMs && nowMs < slotEndUtcMs) {
    return {
      isHunting: true,
      nextHuntAt: nextSlotUtcMs,
      huntEndsAt: slotEndUtcMs,
    };
  }

  return {
    isHunting: false,
    nextHuntAt: nextSlotUtcMs,
    huntEndsAt: null,
  };
}

function deterministicRainPoint(slotNumber: number): { readonly x: number; readonly y: number } {
  const h1 = (Math.imul(slotNumber ^ 0x9e3779b9, 2654435761) >>> 0) / 4294967295;
  const h2 = (Math.imul((slotNumber + 17) ^ 0x85ebca6b, 2246822519) >>> 0) / 4294967295;
  const minX = PLANKTON_RAIN_RADIUS + 180;
  const maxX = WORLD_WIDTH - PLANKTON_RAIN_RADIUS - 180;
  const minY = WATER_TOP_Y + 420;
  const maxY = FLOOR_BOTTOM_Y - 460;
  return {
    x: Math.round(minX + h1 * (maxX - minX)),
    y: Math.round(minY + h2 * (maxY - minY)),
  };
}

/**
 * Plankton Rain activates for 60 seconds every 5 minutes on non-hunt slots
 * (:05, :10, :20, :25, :35, :40, :50, :55 UTC+7 — never colliding with :00/:15/:30/:45 Hunting Hours).
 */
export function getPlanktonRainState(
  nowMs: number,
  devOverride?: DevRainOverride | null,
): PlanktonRainState {
  const localMs = nowMs + UTC7_OFFSET_MS;
  const dayStartLocalMs = Math.floor(localMs / DAY_MS) * DAY_MS;
  const msIntoDay = localMs - dayStartLocalMs;
  const slotInDay = Math.floor(msIntoDay / PLANKTON_RAIN_INTERVAL_MS); // 0..287
  const absSlot = Math.floor(localMs / PLANKTON_RAIN_INTERVAL_MS);

  const slotStartUtcMs = dayStartLocalMs + slotInDay * PLANKTON_RAIN_INTERVAL_MS - UTC7_OFFSET_MS;
  const slotEndUtcMs = slotStartUtcMs + PLANKTON_RAIN_DURATION_MS;
  const nextRainOffsetSlots = (slotInDay + 1) % 3 === 0 ? 2 : 1;
  const nextRainAt = slotStartUtcMs + nextRainOffsetSlots * PLANKTON_RAIN_INTERVAL_MS;
  const naturalPt = deterministicRainPoint(absSlot);

  if (devOverride && (devOverride.endsAt === null || nowMs < devOverride.endsAt)) {
    if (devOverride.active) {
      return {
        active: true,
        x: devOverride.x,
        y: devOverride.y,
        radius: PLANKTON_RAIN_RADIUS,
        endsAt: devOverride.endsAt,
        nextRainAt,
      };
    }
    return {
      active: false,
      x: naturalPt.x,
      y: naturalPt.y,
      radius: PLANKTON_RAIN_RADIUS,
      endsAt: null,
      nextRainAt,
    };
  }

  // Natural rain runs only on non-hunt 5-minute slots (slotInDay % 3 !== 0)
  const isNaturalRainSlot = slotInDay % 3 !== 0;
  if (isNaturalRainSlot && nowMs >= slotStartUtcMs && nowMs < slotEndUtcMs) {
    return {
      active: true,
      x: naturalPt.x,
      y: naturalPt.y,
      radius: PLANKTON_RAIN_RADIUS,
      endsAt: slotEndUtcMs,
      nextRainAt,
    };
  }

  return {
    active: false,
    x: naturalPt.x,
    y: naturalPt.y,
    radius: PLANKTON_RAIN_RADIUS,
    endsAt: null,
    nextRainAt,
  };
}
