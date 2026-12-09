import { HUNT_DURATION_MS, UTC7_OFFSET_MS, type HuntScheduleState } from '../../shared/index.js';

const DAY_MS = 86_400_000;
const TWO_HOURS_MS = 2 * 3_600_000;

export interface DevHuntOverride {
  readonly active: boolean;
  readonly endsAt: number | null;
}

export function getUtc7DateString(nowMs: number): string {
  const shifted = new Date(nowMs + UTC7_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getHuntScheduleState(
  nowMs: number,
  devOverride?: DevHuntOverride | null,
): HuntScheduleState {
  const localMs = nowMs + UTC7_OFFSET_MS;
  const dayStartLocalMs = Math.floor(localMs / DAY_MS) * DAY_MS;
  const msIntoDay = localMs - dayStartLocalMs;
  const slotIndex = Math.floor(msIntoDay / TWO_HOURS_MS); // 0..11 => 00:00, 02:00, ..., 22:00 UTC+7

  const slotStartUtcMs = dayStartLocalMs + slotIndex * TWO_HOURS_MS - UTC7_OFFSET_MS;
  const slotEndUtcMs = slotStartUtcMs + HUNT_DURATION_MS;
  const nextSlotUtcMs = slotStartUtcMs + TWO_HOURS_MS;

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
