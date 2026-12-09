import { MAX_NAME_LENGTH, MIN_NAME_LENGTH } from './constants.js';
import type { ValidationResult } from './types.js';

const MAX_RAW_NAME_LENGTH = 128;

// Control chars, all Unicode Format chars (\p{Cf}: covers \u00AD, \u061C, \u200B-\u200F, \u202A-\u202E, \u2060-\u2069, \uFEFF, Tags),
// plus invisible filler/blank & line-separator characters.
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F-\u009F]/;
const FORMAT_CHAR_RE = /\p{Cf}/u;
const INVISIBLE_FILLER_RE = /[\u034F\u115F\u1160\u180E\u2028\u2029\u2800\u3164\uFFA0]/;

// Legitimate Vietnamese letters decompose to at most 2 combining marks in NFD (vowel diacritic + tone).
const ZALGO_RE = /\p{M}{3,}/u;
const ORPHAN_COMBINING_RE = /(?:^|\s)\p{M}/u;

const URL_OR_DOMAIN_RE =
  /(?:(?:https?|ftp|tg):\/\/|(?<![\p{L}\p{N}])www\.|[\p{L}\p{N}-]+\.(?:com|net|org|vn|io|online|xyz|site|info|me|gg|ly|co|tv|app|dev|shop|vip|club|top)(?![\p{L}\p{N}])|(?<![\p{N}.])(?:\d{1,3}\.){3}\d{1,3}(?![\p{N}.]))/iu;

// Unambiguous profanity roots blocked as substrings (catches fuckyou, địtmẹ, lồnto, etc. without harming Vietnamese/English words)
const SUBSTRING_PROFANITY_EN = ['fuck', 'shit', 'bitch', 'cunt', 'nigger', 'faggot'] as const;
const SUBSTRING_PROFANITY_VN = ['địt', 'lồn', 'cặc', 'buồi'] as const;

// Short/ambiguous words matched only on Unicode word boundaries
const BOUNDARY_PROFANITY = ['dick', 'porn', 'đụ', 'đéo'] as const;

function escapeRegex(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const SUBSTRING_EN_RE = new RegExp(SUBSTRING_PROFANITY_EN.map(escapeRegex).join('|'), 'u');
const SUBSTRING_VN_RE = new RegExp(SUBSTRING_PROFANITY_VN.map(escapeRegex).join('|'), 'u');
const BOUNDARY_PROFANITY_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${BOUNDARY_PROFANITY.map(escapeRegex).join('|')})(?![\\p{L}\\p{N}])`,
  'u',
);

function containsProfanity(nfkcLower: string): boolean {
  if (SUBSTRING_VN_RE.test(nfkcLower) || BOUNDARY_PROFANITY_RE.test(nfkcLower)) {
    return true;
  }
  // Strip combining diacritics when checking ASCII English roots (catches 'f\u0301uck')
  const strippedLatin = nfkcLower.normalize('NFD').replace(/\p{M}/gu, '');
  return SUBSTRING_EN_RE.test(strippedLatin) || BOUNDARY_PROFANITY_RE.test(strippedLatin);
}

export function validateFishName(raw: string): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Tên cá không hợp lệ.' };
  }
  if (raw.length > MAX_RAW_NAME_LENGTH) {
    return { ok: false, error: 'Tên cá quá dài.' };
  }

  if (CONTROL_CHAR_RE.test(raw)) {
    return { ok: false, error: 'Tên cá không được chứa ký tự điều khiển hoặc xuống dòng.' };
  }
  if (FORMAT_CHAR_RE.test(raw) || INVISIBLE_FILLER_RE.test(raw)) {
    return { ok: false, error: 'Tên cá không được chứa ký tự tàng hình hoặc đảo chiều văn bản.' };
  }

  const collapsed = raw.normalize('NFC').trim().replace(/\s+/g, ' ');
  const codePointLength = Array.from(collapsed).length;

  if (codePointLength < MIN_NAME_LENGTH || codePointLength > MAX_NAME_LENGTH) {
    return {
      ok: false,
      error: `Tên cá phải dài từ ${MIN_NAME_LENGTH} đến ${MAX_NAME_LENGTH} ký tự.`,
    };
  }

  const nfd = collapsed.normalize('NFD');
  if (ORPHAN_COMBINING_RE.test(nfd) || ZALGO_RE.test(nfd)) {
    return { ok: false, error: 'Tên cá không được chứa ký tự Zalgo hoặc dấu ghép bất thường.' };
  }

  const nfkcCollapsed = collapsed.normalize('NFKC');
  if (URL_OR_DOMAIN_RE.test(nfkcCollapsed)) {
    return { ok: false, error: 'Tên cá không được chứa liên kết, tên miền hoặc địa chỉ IP.' };
  }

  if (containsProfanity(nfkcCollapsed.toLowerCase())) {
    return { ok: false, error: 'Tên cá chứa từ ngữ không phù hợp.' };
  }

  return { ok: true, value: collapsed };
}
