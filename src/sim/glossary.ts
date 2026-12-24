/**
 * Optional cozy elf-lore <-> real LLM inference terminology translator & user preferences.
 * Persisted in browser localStorage. Default workshop name: "Your Workshop".
 */
import { C } from './simulation';
import type { HardwareKey, ModelKey } from './types';

const PREFS_KEY = 'santas_workshop_prefs_v1';

export type QualityPreset = 'auto' | 'high' | 'medium' | 'low';
export type FpsCapOption = 0 | 60 | 30;

interface PrefsState {
  loaded: boolean;
  technical: boolean;
  music_volume: number;
  workshop_name: string;
  tilt_shift: boolean;
  quality: QualityPreset;
  fps_cap: FpsCapOption;
}

const state: PrefsState = {
  loaded: false,
  technical: false,
  music_volume: 0.21,
  workshop_name: 'Your Workshop',
  tilt_shift: true,
  quality: 'auto',
  fps_cap: 0,
};

export const HW_TECH: Record<HardwareKey, string> = {
  A100: 'A100 · 24p',
  H100: 'H100 · 24p',
  H200: 'H200 · 40p',
  B200: 'B200 · 56p',
};

export const MODEL_TECH: Record<ModelKey, string> = {
  small: '8B Dense',
  medium: '70B Dense',
  large: '4-Expert MoE',
};

export const RESEARCH_TECH: Record<string, [string, string]> = {
  tray: ['Static Batching (B)', 'Run up to B requests per batch on one GPU; new arrivals wait until the current wave finishes'],
  continuous: ['Continuous Batching', 'Refill the batch on every decode step — admit the next request as soon as one finishes'],
  paging: ['PagedAttention', 'Split each request’s KV cache into non-contiguous HBM pages — removes contiguous-span limits and unlocks Elastic allocation'],
  prefix: ['Radix Prefix Caching', 'Index prompt KV blocks in a Radix tree so requests sharing a prefix skip recomputing those prefill tokens'],
  packing: ['FP8 KV Cache Packing', 'Pack 2 tokens per KV page (2× KV capacity & bandwidth; 2-token aligned prefixes; slight FP8 precision drop)'],
  chunking: ['Chunked Prefill', 'Cap prefill tokens computed per step so long prompts cannot stall decode steps and spike TPOT'],
  compact: ['Weight-Only Quantization', 'Quantize 70B & MoE weights to free HBM for KV cache and speed up memory-bound decode, with a slight quality drop'],
  tensor: ['Tensor Parallelism (TP)', 'Shard weights & KV across 2+ lockstep GPUs via AllReduce so models larger than one GPU fit'],
  least: ['Load-Aware Routing', 'Route each request to the replica with the lowest queued compute time plus fabric travel delay'],
  affinity: ['Prefix-Affinity Routing', 'Prefer replicas holding matching Radix prefix blocks in HBM to maximize prefill cache hits'],
  pd: ['P/D Disaggregation', 'Split GPUs into Prefill and Decode pools and ship KV pages over the network to isolate decode TPOT'],
  experts: ['Expert Parallelism (EP)', 'Distribute the 4 MoE experts across GPUs and route tokens to each expert while overlapping compute'],
  redundant: ['EPLB Hot-Expert Replication', 'Duplicate skewed hot experts onto extra GPUs (pairing hot with cold) to clear expert-queue jams'],
};

export const METRICS_COZY: Record<string, string> = {
  first_toy: 'First Toy Wait',
  between_toys: 'Between Toys',
  satisfied: 'Satisfied Wishes',
  slots: 'Cabinet Slots',
  mould: 'Mould',
  saved: 'Saved Openings',
  replicas: 'Independent Presses',
  tensor: 'Linked Press Line',
  pd: 'Prepare -> Make Pool',
  moe: 'Kringle-MoE Specialists',
  router_round: 'Round Robin',
  router_least: 'Work-Aware',
  router_affinity: 'Opening-Aware',
};

export const METRICS_TECH: Record<string, string> = {
  first_toy: 'TTFT (P95)',
  between_toys: 'TPOT (P95)',
  satisfied: 'Completion Rate',
  slots: 'HBM / KV Pages',
  mould: 'Weights',
  saved: 'Radix Cache',
  replicas: 'Data-Parallel Replicas',
  tensor: 'Tensor Parallel (TP)',
  pd: 'P/D Disaggregation',
  moe: 'Expert Parallel (MoE)',
  router_round: 'Round Robin',
  router_least: 'Load-Aware',
  router_affinity: 'Prefix-Affinity',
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
      state.music_volume = Math.max(0.0, Math.min(0.60, data.music_volume));
    }
    if (typeof data.workshop_name === 'string' && data.workshop_name.trim()) {
      state.workshop_name = data.workshop_name.trim().slice(0, 24);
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
  state.music_volume = Math.max(0.0, Math.min(0.60, volume));
  savePrefs();
  return state.music_volume;
}

export function getWorkshopName(): string {
  ensureLoaded();
  return state.workshop_name;
}

export function setWorkshopName(name: string): string {
  ensureLoaded();
  const clean = (name || '').replace(/\s+/g, ' ').trim().slice(0, 24);
  state.workshop_name = clean || 'Your Workshop';
  savePrefs();
  return state.workshop_name;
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
  if (isTechnical() && code in HW_TECH) return HW_TECH[code];
  return C.hardware[code]?.name ?? code;
}

export function modelName(key: ModelKey): string {
  if (isTechnical() && key in MODEL_TECH) return MODEL_TECH[key];
  return C.models[key]?.name ?? key;
}

export function researchName(key: string): string {
  if (isTechnical() && key in RESEARCH_TECH) return RESEARCH_TECH[key][0];
  return C.research[key]?.name ?? key;
}

export function researchTag(key: string, cozyFallback = ''): string {
  if (isTechnical() && key in RESEARCH_TECH) return RESEARCH_TECH[key][1];
  return cozyFallback || C.research[key]?.desc || '';
}

export function label(key: string): string {
  const table = isTechnical() ? METRICS_TECH : METRICS_COZY;
  return table[key] ?? key;
}

export function archName(cozyArch: string): string {
  if (!isTechnical()) return cozyArch;
  const mapping: Record<string, string> = {
    'Independent Presses': 'Data-Parallel Replicas',
    'Prepare -> Make Pool': 'P/D Disaggregation',
    'Linked Press Line': 'Tensor Parallel (TP)',
    'Kringle-MoE Specialists': 'Expert Parallel (MoE)',
  };
  return mapping[cozyArch] ?? cozyArch;
}

export function translateReason(reason: string | null | undefined): string | null {
  if (!reason) return null;
  if (!isTechnical()) return reason;
  let out = String(reason);
  for (const [key, rinfo] of Object.entries(C.research)) {
    if (rinfo.name && out.includes(rinfo.name)) {
      out = out.split(rinfo.name).join(researchName(key));
    }
  }
  for (const [key, minfo] of Object.entries(C.models)) {
    if (minfo.name && out.includes(minfo.name)) {
      out = out.split(minfo.name).join(modelName(key as ModelKey));
    }
  }
  out = out
    .replaceAll('full sleds', 'completed requests')
    .replaceAll('sleds', 'requests')
    .replaceAll('works disk', 'engine update')
    .replaceAll('master tiles', 'weight pages')
    .replaceAll('master mould', 'model weights')
    .replaceAll('presses', 'GPUs')
    .replaceAll('press', 'GPU');
  return out;
}
