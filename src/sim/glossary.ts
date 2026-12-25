/**
 * Cozy Workshop <-> Real ML Serving terminology translator & user preferences.
 * Persisted in browser localStorage. Backed by src/i18n for all 9 languages.
 */
import {
  LANGUAGES,
  getLanguage,
  getLanguageMeta,
  onLanguageChange,
  setLanguage,
  t,
  tm,
  type LocaleCode,
} from '../i18n';
import type { HardwareKey, ModelKey } from './types';

export { LANGUAGES, getLanguage, getLanguageMeta, onLanguageChange, setLanguage, type LocaleCode };

const PREFS_KEY = 'santas_workshop_prefs_v1';

export type QualityPreset = 'auto' | 'high' | 'medium' | 'low';
export type FpsCapOption = 0 | 60 | 30;

interface PrefsState {
  loaded: boolean;
  technical: boolean;
  music_volume: number;
  workshop_name: string; // empty string => localized default sites.player
  tilt_shift: boolean;
  quality: QualityPreset;
  fps_cap: FpsCapOption;
}

const state: PrefsState = {
  loaded: false,
  technical: false,
  music_volume: 0.21,
  workshop_name: '',
  tilt_shift: true,
  quality: 'auto',
  fps_cap: 0,
};

function ensureLoaded(): void {
  if (state.loaded) return;
  state.loaded = true;
  if (typeof localStorage === 'undefined') return;
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    state.technical = Boolean(data.technical_terms);
    if (typeof data.music_volume === 'number') {
      state.music_volume = Math.max(0.0, Math.min(0.6, data.music_volume));
    }
    if (typeof data.workshop_name === 'string') {
      const trimmed = data.workshop_name.trim().slice(0, 24);
      state.workshop_name = trimmed === 'Your Workshop' ? '' : trimmed;
    }
    if (typeof data.tilt_shift === 'boolean') state.tilt_shift = data.tilt_shift;
    if (data.quality === 'auto' || data.quality === 'high' || data.quality === 'medium' || data.quality === 'low') {
      state.quality = data.quality;
    }
    if (data.fps_cap === 0 || data.fps_cap === 30 || data.fps_cap === 60) {
      state.fps_cap = data.fps_cap;
    }
  } catch {
    state.technical = false;
  }
}

function savePrefs(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({
        technical_terms: state.technical,
        music_volume: Math.round(state.music_volume * 1000) / 1000,
        workshop_name: state.workshop_name,
        tilt_shift: state.tilt_shift,
        quality: state.quality,
        fps_cap: state.fps_cap,
      }),
    );
  } catch {
    // ignore storage quota errors
  }
}

export function isTechnical(): boolean {
  ensureLoaded();
  return state.technical;
}

export function setTechnical(enabled: boolean): boolean {
  ensureLoaded();
  state.technical = Boolean(enabled);
  savePrefs();
  return state.technical;
}

export function toggleTechnical(): boolean {
  return setTechnical(!isTechnical());
}

export function getMusicVolume(): number {
  ensureLoaded();
  return state.music_volume;
}

export function setMusicVolume(volume: number): number {
  ensureLoaded();
  state.music_volume = Math.max(0.0, Math.min(0.6, volume));
  savePrefs();
  return state.music_volume;
}

export function getWorkshopName(): string {
  ensureLoaded();
  return state.workshop_name || t('sites.player');
}

export function setWorkshopName(name: string): string {
  ensureLoaded();
  const clean = (name || '').replace(/\s+/g, ' ').trim().slice(0, 24);
  if (!clean || clean === 'Your Workshop' || clean === t('sites.player')) {
    state.workshop_name = '';
  } else {
    state.workshop_name = clean;
  }
  savePrefs();
  return getWorkshopName();
}

export function getTiltShift(): boolean {
  ensureLoaded();
  return state.tilt_shift;
}

export function setTiltShift(enabled: boolean): boolean {
  ensureLoaded();
  state.tilt_shift = Boolean(enabled);
  savePrefs();
  return state.tilt_shift;
}

export function getQualityPreset(): QualityPreset {
  ensureLoaded();
  return state.quality;
}

export function setQualityPreset(preset: QualityPreset): QualityPreset {
  ensureLoaded();
  state.quality = preset;
  savePrefs();
  return state.quality;
}

export function getFpsCap(): FpsCapOption {
  ensureLoaded();
  return state.fps_cap;
}

export function setFpsCap(cap: FpsCapOption): FpsCapOption {
  ensureLoaded();
  state.fps_cap = cap;
  savePrefs();
  return state.fps_cap;
}

export function hwName(code: HardwareKey): string {
  return tm(isTechnical(), `hw.${code}`, `hwTech.${code}`);
}

export function hwDesc(code: HardwareKey): string {
  return tm(isTechnical(), `hwDesc.${code}`, `hwDescTech.${code}`);
}

export function modelName(key: ModelKey): string {
  return tm(isTechnical(), `models.${key}`, `modelsTech.${key}`);
}

export function researchName(key: string): string {
  return tm(isTechnical(), `tech.${key}_name`, `tech.${key}_techName`);
}

export function researchTag(key: string, _cozyFallback = ''): string {
  return tm(isTechnical(), `tech.${key}_desc`, `tech.${key}_techDesc`);
}

export function symbolName(idx: number): string {
  const keys = ['symbols.star', 'symbols.fir', 'symbols.bell', 'symbols.heart'] as const;
  return t(keys[((idx % 4) + 4) % 4]);
}

export function label(key: string): string {
  const norm = key === 'mould' ? 'blueprint' : key;
  return tm(isTechnical(), `metrics.${norm}`, `metricsTech.${norm}`);
}

const ARCH_KEY_MAP: Record<string, string> = {
  'Independent Presses': 'replicas',
  'Prepare -> Make Pool': 'pd',
  'Prep -> Craft Pool': 'pd',
  'Prep → Craft Pool': 'pd',
  'Linked Press Line': 'tensor',
  'Linked Line': 'tensor',
  'Kringle-MoE Specialists': 'moe',
  replicas: 'replicas',
  pd: 'pd',
  tensor: 'tensor',
  moe: 'moe',
};

export function archName(rawArch: string): string {
  const key = ARCH_KEY_MAP[rawArch];
  if (key) return label(key);
  return rawArch;
}

export function translateReason(reason: string | null | undefined): string | null {
  if (!reason) return null;
  return String(reason);
}
