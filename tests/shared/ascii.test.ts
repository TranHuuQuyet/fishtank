import { describe, expect, it } from 'vitest';
import {
  ALLOWED_ASCII_SPECIAL_CHARS,
  CHAR_WIDTH_RATIO,
  EVOLUTION_TIERS,
  FISH_PRESETS,
  LINE_HEIGHT_RATIO,
  computeFishHitbox,
  generateRandomFishGrid,
  getTierForPoints,
  mirrorAsciiLines,
  validateAndNormalizeAsciiGrid,
  validateFishName,
} from '../../src/shared/index.js';

describe('ASCII 5x10 validator & normalizer (AC-2)', () => {
  it('defines exactly 32 distinct printable ASCII special characters including ?', () => {
    const unique = new Set(ALLOWED_ASCII_SPECIAL_CHARS.split(''));
    expect(ALLOWED_ASCII_SPECIAL_CHARS.length).toBe(32);
    expect(unique.size).toBe(32);
    expect(unique.has('?')).toBe(true);
    expect(unique.has(' ')).toBe(false);
  });

  it('accepts a valid 1-line fish and normalizes dimensions', () => {
    const res = validateAndNormalizeAsciiGrid('><(((*>');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.grid).toBe('><(((*>');
    expect(res.value.lines).toEqual(['><(((*>']);
    expect(res.value.widthChars).toBe(7);
    expect(res.value.heightLines).toBe(1);
    expect(res.value.nonSpaceCount).toBe(7);
  });

  it('accepts all 32 special chars across a 5x10 grid and handles CRLF, CR, and auto-trim', () => {
    const raw = [
      '          ',
      '  !@#$%^  ',
      '  &*()_-  ',
      '  +=~<>[  ',
      '          ',
    ].join('\r\n');

    const res = validateAndNormalizeAsciiGrid(raw);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.heightLines).toBe(3);
    expect(res.value.widthChars).toBe(6);
    expect(res.value.lines).toEqual(['!@#$%^', '&*()_-', '+=~<>[']);

    // Check remaining special chars including ?, backtick, backslash, quotes, and lone \r
    const rest = validateAndNormalizeAsciiGrid(']{}|/\\:;.\r,\'"`?');
    expect(rest.ok).toBe(true);
    if (!rest.ok) return;
    expect(rest.value.heightLines).toBe(2);
  });

  it('preserves internal indentation when auto-trimming shared left padding', () => {
    const raw = ['    /\\', '  <(*)>>', '    \\/'].join('\n');
    const res = validateAndNormalizeAsciiGrid(raw);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.lines).toEqual(['  /\\', '<(*)>>', '  \\/']);
    expect(res.value.widthChars).toBe(6);
    expect(res.value.heightLines).toBe(3);
  });

  it('rejects empty, whitespace-only, oversized, or fewer than 3 non-space characters', () => {
    expect(validateAndNormalizeAsciiGrid('').ok).toBe(false);
    expect(validateAndNormalizeAsciiGrid('   \n   ').ok).toBe(false);
    expect(validateAndNormalizeAsciiGrid('.').ok).toBe(false);
    expect(validateAndNormalizeAsciiGrid('..').ok).toBe(false);
    expect(validateAndNormalizeAsciiGrid('> <').ok).toBe(false);
    expect(validateAndNormalizeAsciiGrid('!'.repeat(300)).ok).toBe(false);
  });

  it('rejects grids exceeding 5 lines or 10 columns', () => {
    expect(validateAndNormalizeAsciiGrid('!@#\n!@#\n!@#\n!@#\n!@#\n!@#').ok).toBe(false);
    expect(validateAndNormalizeAsciiGrid('!@#$%^&*()_').ok).toBe(false);
  });

  it('rejects letters, digits, emoji, tabs, Zalgo, zero-width, and RTL override', () => {
    expect(validateAndNormalizeAsciiGrid('><((a*>').ok).toBe(false);
    expect(validateAndNormalizeAsciiGrid('><((0*>').ok).toBe(false);
    expect(validateAndNormalizeAsciiGrid('><🐟*>').ok).toBe(false);
    expect(validateAndNormalizeAsciiGrid('><\t*>').ok).toBe(false);
    expect(validateAndNormalizeAsciiGrid('><!\u0301*>').ok).toBe(false);
    expect(validateAndNormalizeAsciiGrid('><\u200B*>').ok).toBe(false);
    expect(validateAndNormalizeAsciiGrid('><\u202E*>').ok).toBe(false);
  });
});

describe('ASCII mirror & generator (AC-3)', () => {
  it('mirrors all 12 directional entries in MIRROR_MAP and keeps asymmetric chars intact', () => {
    // Forward direction of all 6 pairs
    expect(mirrorAsciiLines(['<([{/\\`?%&$~'])).toEqual(["~$&%?'/\\}])>"]);
    // Reverse direction of all 6 pairs (covers ']', '}', "'", ')', '>', '\\')
    expect(mirrorAsciiLines([">)]}\\/*'"])).toEqual(['`*\\/{[(<']);
    // Explicit round-trip of all 12 characters together (self-mirroring palindrome)
    const allTwelve = `<([{/\\\`'/\\}])>`;
    const flipped = mirrorAsciiLines([allTwelve]);
    expect(flipped).toEqual([allTwelve]);
  });

  it('mirrors multi-line asymmetric grids and strips stray leading/trailing spaces symmetrically', () => {
    expect(mirrorAsciiLines([])).toEqual([]);

    const lines = ['  /\\', '><(((*>', '  \\/'];
    const mirrored = mirrorAsciiLines(lines);
    expect(mirrored).toEqual(['   /\\', '<*)))><', '   \\/']);
    expect(mirrorAsciiLines(mirrored)).toEqual(lines);

    // Trailing spaces and shared leading spaces do not corrupt alignment
    expect(mirrorAsciiLines(['  ><(((*>   '])).toEqual(['<*)))><']);
    expect(mirrorAsciiLines(['  ><(((*>   ', '    /\\   '])).toEqual(['<*)))><', '   /\\']);
  });

  it('ensures every built-in preset is already normalized and passes strict validation', () => {
    expect(FISH_PRESETS.length).toBeGreaterThanOrEqual(5);
    for (const preset of FISH_PRESETS) {
      const result = validateAndNormalizeAsciiGrid(preset.grid);
      expect(result.ok, `Preset "${preset.label}" should be valid`).toBe(true);
      if (result.ok) {
        expect(result.value.grid).toBe(preset.grid);
      }
    }
  });

  it('generates valid random fish grids with default RNG, deterministic RNG, and out-of-range RNG', () => {
    expect(validateAndNormalizeAsciiGrid(generateRandomFishGrid()).ok).toBe(true);
    expect(validateAndNormalizeAsciiGrid(generateRandomFishGrid(() => -1)).ok).toBe(true);
    expect(validateAndNormalizeAsciiGrid(generateRandomFishGrid(() => 1.5)).ok).toBe(true);
    expect(validateAndNormalizeAsciiGrid(generateRandomFishGrid(() => Number.NaN)).ok).toBe(true);

    let seed = 1;
    const rng = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 50; i += 1) {
      const grid = generateRandomFishGrid(rng);
      const result = validateAndNormalizeAsciiGrid(grid);
      expect(result.ok, `Generated grid #${i} invalid: ${grid}`).toBe(true);
    }
  });
});

describe('Fish name validator (AC-4)', () => {
  it('accepts valid Vietnamese/alphanumeric names, normalizes NFC, and collapses spaces', () => {
    const nfd = '  Ca\u0301   Ma\u0323\u0302p  01 ';
    const res = validateFishName(nfd);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value).toBe('Cá Mập 01'.normalize('NFC'));

    // Does not falsely reject innocent Vietnamese or English names
    expect(validateFishName('Awww.').ok).toBe(true);
    expect(validateFishName('1.VipĐỉnh').ok).toBe(true);
    expect(validateFishName('1.TopĐầu').ok).toBe(true);
    expect(validateFishName('a.coĐơn').ok).toBe(true);
    expect(validateFishName('classic').ok).toBe(true);
    expect(validateFishName('cá lớn').ok).toBe(true);
    expect(validateFishName('các bạn').ok).toBe(true);
  });

  it('enforces 1..16 Unicode code points (including astral surrogate pairs) after NFC', () => {
    expect(validateFishName('').ok).toBe(false);
    expect(validateFishName('   ').ok).toBe(false);
    expect(validateFishName('A').ok).toBe(true);
    expect(validateFishName('1234567890123456').ok).toBe(true);
    expect(validateFishName('12345678901234567').ok).toBe(false);
    expect(validateFishName('a'.repeat(200)).ok).toBe(false);
    // 16 astral code points (32 UTF-16 code units) must pass; 17 must fail
    expect(validateFishName('🐟'.repeat(16)).ok).toBe(true);
    expect(validateFishName('🐟'.repeat(17)).ok).toBe(false);
  });

  it('rejects Unicode format/invisible/orphan-mark/Zalgo exploits', () => {
    expect(validateFishName('a\u0301\u0302\u0303fish').ok).toBe(false);
    expect(validateFishName('a\u0301\u0302\u00AD\u0303\u0304').ok).toBe(false);
    expect(validateFishName('\u00AD').ok).toBe(false);
    expect(validateFishName('\u061Cfish').ok).toBe(false);
    expect(validateFishName('\u2800').ok).toBe(false);
    expect(validateFishName('\u3164').ok).toBe(false);
    expect(validateFishName('\u034F').ok).toBe(false);
    expect(validateFishName('\u0301').ok).toBe(false);
    expect(validateFishName('ca \u0301').ok).toBe(false);
    expect(validateFishName('ca\u200Bmap').ok).toBe(false);
    expect(validateFishName('ca\uFEFFmap').ok).toBe(false);
    expect(validateFishName('ca\u202Emap').ok).toBe(false);
    expect(validateFishName('ca\u2066map').ok).toBe(false);
    expect(validateFishName('ca\nmap').ok).toBe(false);
  });

  it('rejects URLs, IDN/fullwidth domains, raw IPs, and profanity bypass attempts', () => {
    expect(validateFishName('https://a.com').ok).toBe(false);
    expect(validateFishName('http://a.co').ok).toBe(false);
    expect(validateFishName('ftp://a.io').ok).toBe(false);
    expect(validateFishName('www.fish.vn').ok).toBe(false);
    expect(validateFishName('free.online').ok).toBe(false);
    expect(validateFishName('cá.com').ok).toBe(false);
    expect(validateFishName('nhà.online').ok).toBe(false);
    expect(validateFishName('ａ．ｃｏｍ').ok).toBe(false);
    expect(validateFishName('1.1.1.1').ok).toBe(false);
    expect(validateFishName('a.\u00ADcom').ok).toBe(false);

    expect(validateFishName('fuck you').ok).toBe(false);
    expect(validateFishName('FUCK').ok).toBe(false);
    expect(validateFishName('fuckyou').ok).toBe(false);
    expect(validateFishName('f\u00ADuck').ok).toBe(false);
    expect(validateFishName('f\u0301uck').ok).toBe(false);
    expect(validateFishName('ｆｕｃｋ').ok).toBe(false);
    expect(validateFishName('địt').ok).toBe(false);
    expect(validateFishName('địtmẹ').ok).toBe(false);
    expect(validateFishName('lồnto').ok).toBe(false);
    expect(validateFishName('cặcto').ok).toBe(false);
    expect(validateFishName('đéo').ok).toBe(false);
  });
});

describe('Evolution tiers & hitbox geometry', () => {
  it('maps points cleanly to all 6 tiers including negative, NaN, and +/-Infinity', () => {
    expect(EVOLUTION_TIERS).toHaveLength(6);
    expect(getTierForPoints(Number.NaN).tier).toBe(1);
    expect(getTierForPoints(Number.NEGATIVE_INFINITY).tier).toBe(1);
    expect(getTierForPoints(-5).tier).toBe(1);
    expect(getTierForPoints(0).tier).toBe(1);
    expect(getTierForPoints(19).tier).toBe(1);
    expect(getTierForPoints(20).tier).toBe(2);
    expect(getTierForPoints(59).tier).toBe(2);
    expect(getTierForPoints(60).tier).toBe(3);
    expect(getTierForPoints(149).tier).toBe(3);
    expect(getTierForPoints(150).tier).toBe(4);
    expect(getTierForPoints(349).tier).toBe(4);
    expect(getTierForPoints(350).tier).toBe(5);
    expect(getTierForPoints(799).tier).toBe(5);
    expect(getTierForPoints(800).tier).toBe(6);
    expect(getTierForPoints(999_999).fontSize).toBe(46);
    expect(getTierForPoints(Number.POSITIVE_INFINITY).tier).toBe(6);
  });

  it('computes hitbox safely for tiny, giant, out-of-range, and NaN dimensions', () => {
    const tinyTier1 = computeFishHitbox(3, 1, 0);
    expect(tinyTier1.width).toBe(28);
    expect(tinyTier1.height).toBe(16);

    const nanSafe = computeFishHitbox(Number.NaN, Number.NaN, 0);
    expect(nanSafe.width).toBe(28);
    expect(nanSafe.height).toBe(16);

    const clampedNegative = computeFishHitbox(-5, -2, 0);
    expect(clampedNegative.width).toBe(28);
    expect(clampedNegative.height).toBe(16);

    const clampedHuge = computeFishHitbox(999, 999, 900);
    expect(clampedHuge.width).toBeCloseTo(10 * 46 * CHAR_WIDTH_RATIO, 5);
    expect(clampedHuge.height).toBeCloseTo(5 * 46 * LINE_HEIGHT_RATIO, 5);
  });
});
