import {
  ALLOWED_ASCII_SPECIAL_CHARS,
  CHAR_WIDTH_RATIO,
  EVOLUTION_TIERS,
  LINE_HEIGHT_RATIO,
  MAX_ASCII_COLS,
  MAX_ASCII_ROWS,
  MIN_ASCII_NON_SPACE,
} from './constants.js';
import type {
  EvolutionTier,
  FishHitbox,
  FishPreset,
  NormalizedAsciiGrid,
  ValidationResult,
} from './types.js';

const MAX_RAW_GRID_LENGTH = 256;
const ALLOWED_SPECIAL_SET: ReadonlySet<string> = new Set(ALLOWED_ASCII_SPECIAL_CHARS.split(''));

export const MIRROR_MAP: Readonly<Record<string, string>> = {
  '<': '>',
  '>': '<',
  '(': ')',
  ')': '(',
  '[': ']',
  ']': '[',
  '{': '}',
  '}': '{',
  '/': '\\',
  '\\': '/',
  '`': "'",
  "'": '`',
};

export const FISH_PRESETS: readonly [FishPreset, ...FishPreset[]] = [
  { label: 'Cá Cổ Điển', grid: '><(((*>' },
  { label: 'Cá Nhỏ Xinh', grid: '>=<(*>' },
  { label: 'Cá Nóc Tròn', grid: '  _-_\n>(***)>\n  -_-' },
  { label: 'Sứa Biển', grid: ' .---.\n( *.* )\n /| |\\' },
  { label: 'Cá Mập Mini', grid: '   /\\\n>==(((*>\n   \\/' },
  { label: 'Cá Voi Mini', grid: '  .----.\n>(  __ *)\n `------`' },
  { label: 'Cá Kiếm', grid: '  /\\\n><(((*====' },
  { label: 'Cá Đèn Lồng', grid: '     ~*\n /---\\\n<(((* )>\n \\---/' },
];

const RANDOM_TAILS = ['>', '}>', ']|', '>=', '/<', '>>'] as const;
const RANDOM_BODIES = ['(((', '===', '~~~', '[[[', '{{{', '<==', '((~'] as const;
const RANDOM_EYES = ['*', '@', '^', '+', ':', '=', '$', '?'] as const;
const RANDOM_MOUTHS = ['>', ')', ']', '}', '>>', '=>'] as const;
const RANDOM_FINS_TOP = ['', '  /\\', '  _-_', '  ~^~'] as const;
const RANDOM_FINS_BOT = ['', '  \\/', '  -_-', '  ~~~'] as const;

export function validateAndNormalizeAsciiGrid(raw: string): ValidationResult<NormalizedAsciiGrid> {
  if (typeof raw !== 'string' || raw.length === 0) {
    return { ok: false, error: 'Hình cá không được để trống.' };
  }
  if (raw.length > MAX_RAW_GRID_LENGTH) {
    return { ok: false, error: 'Dữ liệu hình cá quá dài.' };
  }

  const normalizedLineEndings = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = normalizedLineEndings.split('\n');

  if (rawLines.length > MAX_ASCII_ROWS) {
    return {
      ok: false,
      error: `Hình cá tối đa ${MAX_ASCII_ROWS} dòng (hiện có ${rawLines.length} dòng).`,
    };
  }

  let minRow = rawLines.length;
  let maxRow = -1;
  let minCol = MAX_ASCII_COLS;
  let maxCol = -1;
  let nonSpaceCount = 0;

  for (let row = 0; row < rawLines.length; row += 1) {
    const line = rawLines[row] ?? '';
    const chars = Array.from(line);
    if (chars.length > MAX_ASCII_COLS) {
      return {
        ok: false,
        error: `Mỗi dòng tối đa ${MAX_ASCII_COLS} ký tự (dòng ${row + 1} có ${chars.length} ký tự).`,
      };
    }

    for (let col = 0; col < chars.length; col += 1) {
      const ch = chars[col] ?? '';
      if (ch === ' ') {
        continue;
      }
      if (!ALLOWED_SPECIAL_SET.has(ch)) {
        return {
          ok: false,
          error: `Ký tự không hợp lệ tại dòng ${row + 1}, cột ${col + 1}. Chỉ được dùng 32 ký tự đặc biệt ASCII và dấu cách.`,
        };
      }
      nonSpaceCount += 1;
      if (row < minRow) minRow = row;
      if (row > maxRow) maxRow = row;
      if (col < minCol) minCol = col;
      if (col > maxCol) maxCol = col;
    }
  }

  if (nonSpaceCount < MIN_ASCII_NON_SPACE) {
    return {
      ok: false,
      error: `Hình cá phải có ít nhất ${MIN_ASCII_NON_SPACE} ký tự đặc biệt (không tính khoảng trắng).`,
    };
  }

  const trimmedLines: string[] = [];
  for (let row = minRow; row <= maxRow; row += 1) {
    const line = rawLines[row] ?? '';
    const sliced = line.slice(minCol, maxCol + 1).trimEnd();
    trimmedLines.push(sliced);
  }

  const widthChars = maxCol - minCol + 1;
  const heightLines = maxRow - minRow + 1;

  return {
    ok: true,
    value: {
      grid: trimmedLines.join('\n'),
      lines: trimmedLines,
      widthChars,
      heightLines,
      nonSpaceCount,
    },
  };
}

export function mirrorAsciiLines(lines: readonly string[]): string[] {
  if (lines.length === 0) {
    return [];
  }

  // Strip stray trailing spaces and shared leading indentation so mirror(mirror(lines)) is symmetric.
  const rightTrimmed = lines.map((line) => line.trimEnd());
  let minLeading = Number.POSITIVE_INFINITY;
  for (const line of rightTrimmed) {
    if (line.length === 0) continue;
    let lead = 0;
    while (lead < line.length && line[lead] === ' ') {
      lead += 1;
    }
    if (lead < minLeading) minLeading = lead;
  }
  const shift = Number.isFinite(minLeading) ? minLeading : 0;
  const aligned = shift > 0 ? rightTrimmed.map((line) => line.slice(shift)) : rightTrimmed;

  const maxWidth = aligned.reduce((max, line) => Math.max(max, line.length), 0);
  return aligned.map((line) => {
    const padded = line.padEnd(maxWidth, ' ');
    let reversed = '';
    for (let i = padded.length - 1; i >= 0; i -= 1) {
      const ch = padded[i] ?? ' ';
      reversed += MIRROR_MAP[ch] ?? ch;
    }
    return reversed.trimEnd();
  });
}

export function getTierForPoints(points: number): EvolutionTier {
  if (points === Number.POSITIVE_INFINITY) {
    return EVOLUTION_TIERS[5];
  }
  const safePoints = Number.isFinite(points) ? Math.max(0, points) : 0;
  let current: EvolutionTier = EVOLUTION_TIERS[0];
  for (const tier of EVOLUTION_TIERS) {
    if (safePoints >= tier.minPoints) {
      current = tier;
    } else {
      break;
    }
  }
  return current;
}

export function computeFishHitbox(
  widthChars: number,
  heightLines: number,
  points: number,
): FishHitbox {
  const tier = getTierForPoints(points);
  const finiteCols = Number.isFinite(widthChars) ? widthChars : 1;
  const finiteRows = Number.isFinite(heightLines) ? heightLines : 1;
  const safeCols = Math.max(1, Math.min(MAX_ASCII_COLS, finiteCols));
  const safeRows = Math.max(1, Math.min(MAX_ASCII_ROWS, finiteRows));
  return {
    width: Math.max(safeCols * tier.fontSize * CHAR_WIDTH_RATIO, tier.minHitboxW),
    height: Math.max(safeRows * tier.fontSize * LINE_HEIGHT_RATIO, tier.minHitboxH),
  };
}

function pickRandom<T>(items: readonly [T, ...T[]], rng: () => number): T {
  const raw = rng();
  const clamped = Number.isFinite(raw) ? Math.max(0, Math.min(0.999999999, raw)) : 0;
  const idx = Math.floor(clamped * items.length);
  return items[idx] ?? items[0];
}

export function generateRandomFishGrid(rng: () => number = Math.random): string {
  // 40% chance to return a curated preset, 60% procedural composition
  if (rng() < 0.4) {
    const preset = pickRandom(FISH_PRESETS, rng);
    const normalized = validateAndNormalizeAsciiGrid(preset.grid);
    return normalized.ok ? normalized.value.grid : FISH_PRESETS[0].grid;
  }

  const tail = pickRandom(RANDOM_TAILS, rng);
  const body = pickRandom(RANDOM_BODIES, rng);
  const eye = pickRandom(RANDOM_EYES, rng);
  const mouth = pickRandom(RANDOM_MOUTHS, rng);
  const middle = `${tail}${body}${eye}${mouth}`;

  const topFin = pickRandom(RANDOM_FINS_TOP, rng);
  const botFin = pickRandom(RANDOM_FINS_BOT, rng);

  const lines: string[] = [];
  if (topFin.length > 0) lines.push(topFin);
  lines.push(middle);
  if (botFin.length > 0) lines.push(botFin);

  const normalized = validateAndNormalizeAsciiGrid(lines.join('\n'));
  return normalized.ok ? normalized.value.grid : FISH_PRESETS[0].grid;
}
