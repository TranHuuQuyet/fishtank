import type { StorageLike } from '../net/apiClient.js';

export type TankThemeId = 'glass' | 'lcd' | 'paper' | 'crt';

export const THEME_STORAGE_KEY = 'asciifishtank:theme';
export const DEFAULT_THEME_ID: TankThemeId = 'glass';
export const TANK_THEME_ORDER: readonly TankThemeId[] = ['glass', 'lcd', 'paper', 'crt'] as const;

export interface TankTheme {
  readonly id: TankThemeId;
  readonly label: string;
  readonly shortLabel: string;
  readonly isDark: boolean;
  readonly metaThemeColor: string;
  readonly clearBg: string;
  readonly waterStops: readonly [string, string, string, string, string];
  readonly sunColor: string;
  readonly sunAlpha: number;
  readonly ridgeInk: string;
  readonly schoolInk: string;
  readonly moteColors: readonly [string, string, string, string];
  readonly glassTint: string;
  readonly glassEdge: string;
  readonly railStroke: string;
  readonly waveInk: string;
  readonly waveHuntInk: string;
  readonly sandBg: string;
  readonly sandInk: string;
  readonly seaweedColors: readonly [string, string, string, string];
  readonly coralColors: readonly [string, string, string, string];
  readonly chestInk: string;
  readonly propInks: readonly [string, string];
  readonly bubbleInk: string;
  readonly tierColors: readonly [string, string, string, string, string, string];
  readonly uiTierColors: readonly [string, string, string, string, string, string];
  readonly nameInk: string;
  readonly nameShieldInk: string;
  readonly nameShadow: string;
  readonly bodyShadow: string;
  readonly shieldStroke: string;
  readonly shieldFill: string;
  readonly myFishRing: string;
  readonly steerInk: string;
  readonly steerLine: string;
  readonly rippleInk: string;
  readonly huntAccent: string;
  readonly rainFill: string;
  readonly rainStroke: string;
  readonly rainGlyphs: readonly [string, string];
  readonly pelletColors: readonly [string, string, string];
  readonly wildColors: readonly [string, string, string];
  readonly emoteHeartInk: string;
  readonly emoteOtherInk: string;
  readonly dashTrailInk: string;
  readonly dieInk: string;
}

export const TANK_THEMES: Readonly<Record<TankThemeId, TankTheme>> = {
  glass: {
    id: 'glass',
    label: 'BỂ KÍNH',
    shortLabel: 'KÍNH',
    isDark: true,
    metaThemeColor: '#135A75',
    clearBg: '#0B3547',
    waterStops: ['#1C7A99', '#166885', '#10506A', '#0B3A4E', '#082A3A'],
    sunColor: '#E0F7FF',
    sunAlpha: 0.085,
    ridgeInk: 'rgba(6, 36, 49, 0.42)',
    schoolInk: 'rgba(186, 230, 253, 0.20)',
    moteColors: ['#E0F2FE', '#BAE6FD', '#A7F3D0', '#FEF9C3'],
    glassTint: 'rgba(224, 247, 255, 0.12)',
    glassEdge: 'rgba(224, 247, 255, 0.55)',
    railStroke: 'rgba(224, 247, 255, 0.16)',
    waveInk: 'rgba(224, 247, 255, 0.72)',
    waveHuntInk: 'rgba(251, 113, 133, 0.85)',
    sandBg: '#B89A72',
    sandInk: 'rgba(92, 70, 44, 0.42)',
    seaweedColors: ['#16803C', '#15803D', '#0D9488', '#22A052'],
    coralColors: ['#E06D53', '#D97706', '#2B9348', '#C8553D'],
    chestInk: '#8C5A2B',
    propInks: ['#57666E', '#47555C'],
    bubbleInk: 'rgba(224, 247, 255, 0.72)',
    tierColors: ['#F1F5F9', '#7DD3FC', '#6EE7B7', '#FDE047', '#FB923C', '#FB7185'],
    uiTierColors: ['#334155', '#075985', '#065F46', '#854D0E', '#9A3412', '#9F1239'],
    nameInk: '#F8FAFC',
    nameShieldInk: '#A5F3FC',
    nameShadow: 'rgba(4, 22, 32, 0.90)',
    bodyShadow: 'rgba(4, 22, 32, 0.82)',
    shieldStroke: 'rgba(165, 243, 252, 0.82)',
    shieldFill: 'rgba(165, 243, 252, 0.12)',
    myFishRing: '#6EE7B7',
    steerInk: '#FEF08A',
    steerLine: 'rgba(254, 240, 138, 0.48)',
    rippleInk: 'rgba(224, 247, 255, 0.72)',
    huntAccent: '#FB7185',
    rainFill: '#34D399',
    rainStroke: '#FDE047',
    rainGlyphs: ['#FEF08A', '#A7F3D0'],
    pelletColors: ['#FDBA74', '#FEF08A', '#E0F2FE'],
    wildColors: ['#CBD5E1', '#99F6E4', '#FDE047'],
    emoteHeartInk: '#FDA4AF',
    emoteOtherInk: '#FEF08A',
    dashTrailInk: '#E0F2FE',
    dieInk: '#94A3B8',
  },
  lcd: {
    id: 'lcd',
    label: 'LCD',
    shortLabel: 'LCD',
    isDark: false,
    metaThemeColor: '#C8D5B4',
    clearBg: '#B8C7A2',
    waterStops: ['#D4DFC1', '#C9D6B4', '#BFCEAA', '#B2C29B', '#9FB088'],
    sunColor: '#F4FAE8',
    sunAlpha: 0.22,
    ridgeInk: 'rgba(38, 54, 31, 0.20)',
    schoolInk: 'rgba(30, 44, 24, 0.26)',
    moteColors: ['#3A4F30', '#4A5F3E', '#2F4326', '#566C48'],
    glassTint: 'rgba(24, 34, 20, 0.10)',
    glassEdge: 'rgba(24, 34, 20, 0.55)',
    railStroke: 'rgba(24, 34, 20, 0.22)',
    waveInk: 'rgba(24, 34, 20, 0.62)',
    waveHuntInk: 'rgba(158, 34, 24, 0.80)',
    sandBg: '#98A981',
    sandInk: 'rgba(24, 34, 20, 0.44)',
    seaweedColors: ['#2E4326', '#24371D', '#374E2E', '#1F3019'],
    coralColors: ['#3F4F32', '#5A3424', '#274636', '#4E4325'],
    chestInk: '#3D2B10',
    propInks: ['#33422E', '#273423'],
    bubbleInk: 'rgba(24, 34, 20, 0.45)',
    tierColors: ['#3B4C33', '#273A21', '#1A2D16', '#101F0E', '#4F2B12', '#8E2417'],
    uiTierColors: ['#3B4C33', '#273A21', '#1A2D16', '#101F0E', '#4F2B12', '#8E2417'],
    nameInk: '#151F12',
    nameShieldInk: '#174E46',
    nameShadow: 'rgba(226, 237, 206, 0.90)',
    bodyShadow: 'rgba(226, 237, 206, 0.55)',
    shieldStroke: 'rgba(23, 78, 70, 0.78)',
    shieldFill: 'rgba(23, 78, 70, 0.09)',
    myFishRing: '#132010',
    steerInk: '#164E30',
    steerLine: 'rgba(22, 78, 48, 0.42)',
    rippleInk: 'rgba(24, 34, 20, 0.52)',
    huntAccent: '#9E2218',
    rainFill: '#24583B',
    rainStroke: '#5A4608',
    rainGlyphs: ['#5A4608', '#1C4D36'],
    pelletColors: ['#6E3712', '#5A4608', '#14494A'],
    wildColors: ['#44563A', '#1E4A3E', '#7A3D08'],
    emoteHeartInk: '#9E2218',
    emoteOtherInk: '#151F12',
    dashTrailInk: '#1D4634',
    dieInk: '#4A5942',
  },
  paper: {
    id: 'paper',
    label: 'GIẤY',
    shortLabel: 'GIẤY',
    isDark: false,
    metaThemeColor: '#F3ECE0',
    clearBg: '#EBE1CE',
    waterStops: ['#F8F3E8', '#F2EBD9', '#ECE3CE', '#E3D8BF', '#D6C7AA'],
    sunColor: '#FFFDF7',
    sunAlpha: 0.32,
    ridgeInk: 'rgba(92, 78, 58, 0.16)',
    schoolInk: 'rgba(38, 66, 98, 0.22)',
    moteColors: ['#6B7A8C', '#4B7A6D', '#8A6F4D', '#54738C'],
    glassTint: 'rgba(28, 25, 23, 0.06)',
    glassEdge: 'rgba(28, 25, 23, 0.36)',
    railStroke: 'rgba(28, 25, 23, 0.16)',
    waveInk: 'rgba(29, 78, 216, 0.55)',
    waveHuntInk: 'rgba(190, 18, 60, 0.72)',
    sandBg: '#CFC0A2',
    sandInk: 'rgba(78, 61, 40, 0.44)',
    seaweedColors: ['#2F6350', '#3B6E58', '#275343', '#43735B'],
    coralColors: ['#B45309', '#9F1239', '#0E7490', '#A16207'],
    chestInk: '#854D0E',
    propInks: ['#57534E', '#44403C'],
    bubbleInk: 'rgba(29, 78, 216, 0.36)',
    tierColors: ['#475569', '#1D4ED8', '#0F766E', '#B45309', '#C2410C', '#BE123C'],
    uiTierColors: ['#334155', '#1D4ED8', '#065F46', '#854D0E', '#9A3412', '#9F1239'],
    nameInk: '#1C1917',
    nameShieldInk: '#1D4ED8',
    nameShadow: 'rgba(250, 246, 238, 0.94)',
    bodyShadow: 'rgba(250, 246, 238, 0.68)',
    shieldStroke: 'rgba(29, 78, 216, 0.68)',
    shieldFill: 'rgba(29, 78, 216, 0.07)',
    myFishRing: '#0F766E',
    steerInk: '#1D4ED8',
    steerLine: 'rgba(29, 78, 216, 0.36)',
    rippleInk: 'rgba(29, 78, 216, 0.45)',
    huntAccent: '#BE123C',
    rainFill: '#0F766E',
    rainStroke: '#B45309',
    rainGlyphs: ['#B45309', '#0F766E'],
    pelletColors: ['#C2410C', '#A16207', '#0369A1'],
    wildColors: ['#64748B', '#0F766E', '#B45309'],
    emoteHeartInk: '#BE123C',
    emoteOtherInk: '#1C1917',
    dashTrailInk: '#1D4ED8',
    dieInk: '#78716C',
  },
  crt: {
    id: 'crt',
    label: 'CRT',
    shortLabel: 'CRT',
    isDark: true,
    metaThemeColor: '#060B08',
    clearBg: '#040806',
    waterStops: ['#07120C', '#08170F', '#06110C', '#040B08', '#08100B'],
    sunColor: '#34D399',
    sunAlpha: 0.042,
    ridgeInk: 'rgba(34, 197, 94, 0.16)',
    schoolInk: 'rgba(74, 222, 128, 0.18)',
    moteColors: ['#4ADE80', '#2DD4BF', '#86EFAC', '#FFB000'],
    glassTint: 'rgba(74, 222, 128, 0.07)',
    glassEdge: 'rgba(74, 222, 128, 0.36)',
    railStroke: 'rgba(74, 222, 128, 0.16)',
    waveInk: 'rgba(74, 222, 128, 0.56)',
    waveHuntInk: 'rgba(255, 59, 92, 0.72)',
    sandBg: '#0A140F',
    sandInk: 'rgba(74, 222, 128, 0.25)',
    seaweedColors: ['#15803D', '#166534', '#0F766E', '#22C55E'],
    coralColors: ['#D97706', '#EA580C', '#14B8A6', '#F59E0B'],
    chestInk: '#FFB000',
    propInks: ['#4A6B57', '#385745'],
    bubbleInk: 'rgba(134, 239, 172, 0.38)',
    tierColors: ['#98B8A6', '#4ADE80', '#2DD4BF', '#FFB000', '#FF7A00', '#FF3B5C'],
    uiTierColors: ['#98B8A6', '#4ADE80', '#2DD4BF', '#FFB000', '#FF7A00', '#FF3B5C'],
    nameInk: '#DCFCE7',
    nameShieldInk: '#5EEAD4',
    nameShadow: 'rgba(2, 6, 4, 0.92)',
    bodyShadow: 'rgba(2, 6, 4, 0.88)',
    shieldStroke: 'rgba(94, 234, 212, 0.74)',
    shieldFill: 'rgba(94, 234, 212, 0.09)',
    myFishRing: '#4ADE80',
    steerInk: '#FFB000',
    steerLine: 'rgba(255, 176, 0, 0.38)',
    rippleInk: 'rgba(74, 222, 128, 0.58)',
    huntAccent: '#FF3B5C',
    rainFill: '#22C55E',
    rainStroke: '#FFB000',
    rainGlyphs: ['#FFB000', '#4ADE80'],
    pelletColors: ['#FB923C', '#FFB000', '#5EEAD4'],
    wildColors: ['#70937F', '#2DD4BF', '#FFB000'],
    emoteHeartInk: '#FF3B5C',
    emoteOtherInk: '#FFB000',
    dashTrailInk: '#4ADE80',
    dieInk: '#6B8E7A',
  },
};

export function isValidThemeId(value: unknown): value is TankThemeId {
  return value === 'glass' || value === 'lcd' || value === 'paper' || value === 'crt';
}

export function getTankTheme(id: TankThemeId): TankTheme {
  return TANK_THEMES[id];
}

export function getTierColorForTheme(theme: TankTheme, tier: 1 | 2 | 3 | 4 | 5 | 6): string {
  return theme.tierColors[tier - 1] ?? theme.tierColors[0];
}

export function getUiTierColorForTheme(theme: TankTheme, tier: 1 | 2 | 3 | 4 | 5 | 6): string {
  return theme.uiTierColors[tier - 1] ?? theme.uiTierColors[0];
}

export function getNextThemeId(current: TankThemeId): TankThemeId {
  const idx = TANK_THEME_ORDER.indexOf(current);
  return TANK_THEME_ORDER[(idx + 1) % TANK_THEME_ORDER.length] ?? DEFAULT_THEME_ID;
}

function getBrowserStorage(): StorageLike | null {
  try {
    const g = globalThis as { localStorage?: StorageLike };
    return g.localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadSavedTheme(storage?: StorageLike | null): TankThemeId {
  const store = storage !== undefined ? storage : getBrowserStorage();
  if (!store) return DEFAULT_THEME_ID;
  try {
    const raw = store.getItem(THEME_STORAGE_KEY);
    return isValidThemeId(raw) ? raw : DEFAULT_THEME_ID;
  } catch {
    return DEFAULT_THEME_ID;
  }
}

export function saveTheme(id: TankThemeId, storage?: StorageLike | null): void {
  const store = storage !== undefined ? storage : getBrowserStorage();
  if (!store) return;
  try {
    store.setItem(THEME_STORAGE_KEY, id);
  } catch {
    // Ignore Safari Private Mode / quota errors cleanly
  }
}

export function applyThemeToDocument(id: TankThemeId): void {
  const doc = (
    globalThis as {
      document?: {
        documentElement?: { setAttribute(name: string, value: string): void };
        querySelector?(selector: string): { setAttribute(name: string, value: string): void } | null;
      };
    }
  ).document;
  if (!doc) return;
  doc.documentElement?.setAttribute('data-theme', id);
  const meta = doc.querySelector?.('meta[name="theme-color"]');
  meta?.setAttribute('content', TANK_THEMES[id].metaThemeColor);
}

/**
 * Renders a crisp monospace ASCII bar such as "[████████░░]" for hunger/energy readouts.
 */
export function formatAsciiBar(percent: number, slots: number = 10): string {
  const safeSlots = Math.max(2, Math.floor(slots));
  const clamped = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
  const filled = Math.round((clamped / 100) * safeSlots);
  return `[${'█'.repeat(filled)}${'░'.repeat(safeSlots - filled)}]`;
}
