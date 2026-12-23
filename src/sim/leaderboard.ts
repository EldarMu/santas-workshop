/**
 * Personal run leaderboard stored in browser localStorage.
 * Matches `game/leaderboard.py` schema.
 */
import * as awardsMod from './awards';
import { blake2bHex } from './blake2b';
import * as glossary from './glossary';
import type { NorthPoleSeason } from './season';
import { C, type Simulation } from './simulation';
import type { DifficultyKey, HardwareKey, ModelKey, SiteKey } from './types';

const LOCAL_LB_KEY = 'santas_workshop_leaderboard_v1';
const HW_ORDER: HardwareKey[] = ['A100', 'H100', 'H200', 'B200'];
const MODEL_ORDER: ModelKey[] = ['small', 'medium', 'large'];
const DIFF_ORDER: Record<string, number> = { easy: 0, medium: 1, hard: 2 };

export interface LeaderboardEntry {
  version: number;
  run_id: string;
  player_name: string;
  source: 'local' | 'global';
  recorded_at: string;
  difficulty: DifficultyKey;
  seed: number;
  place: number;
  won: boolean;
  score: number;
  delivered: number;
  sleds: number;
  failed: number;
  season_satisfaction: number;
  first_toy_p95: number | null;
  between_toys_p95: number | null;
  architecture: string;
  presses: number;
  top_hardware: string;
  top_model: string;
  canary_catches: number;
  moe_hops: number;
  awards: string[];
  new_awards?: string[];
  vixen_score: number;
  snowglobe_score: number;
}

export function detectArchitecture(sim: Simulation): string {
  const roles = new Set(Object.values(sim.groups).map((g) => g.role));
  if (Array.from(roles).some((r) => r.startsWith('moe_'))) return 'Kringle-MoE Specialists';
  if (roles.has('prefill')) return 'Prepare -> Make Pool';
  if (Object.values(sim.groups).some((g) => g.members.length > 1)) return 'Linked Press Line';
  return 'Independent Presses';
}

export function buildEntry(season: NorthPoleSeason, playerName?: string): LeaderboardEntry {
  const name = playerName || glossary.getWorkshopName();
  const keys: SiteKey[] = ['player', 'vixen', 'snowglobe'];
  const stats = {
    player: season.stats('player'),
    vixen: season.stats('vixen'),
    snowglobe: season.stats('snowglobe'),
  };
  const ranked = keys.slice().sort((a, b) => stats[b].score - stats[a].score);
  const place = ranked.indexOf('player') + 1;
  const pSt = stats.player;
  const sim = season.factories.player;
  const activeGpus = sim.gpus.filter((g) => g.status !== 'EMPTY');
  let topHwKey: HardwareKey = 'A100';
  for (const g of activeGpus) {
    if (HW_ORDER.indexOf(g.hardware) > HW_ORDER.indexOf(topHwKey)) topHwKey = g.hardware;
  }
  let topModelKey: ModelKey = 'small';
  for (const g of Object.values(sim.groups)) {
    if (MODEL_ORDER.indexOf(g.model) > MODEL_ORDER.indexOf(topModelKey)) topModelKey = g.model;
  }
  const stamp = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const diff = season.difficulty;
  const rawId = `${sim.seed}|${diff}|${stamp}|${pSt.score.toFixed(2)}|${pSt.delivered}`;
  const runId = blake2bHex(rawId, 6);
  return {
    version: 1,
    run_id: runId,
    player_name: String(name || 'Your Workshop').slice(0, 24),
    source: 'local',
    recorded_at: stamp,
    difficulty: diff,
    seed: Math.trunc(sim.seed),
    place,
    won: place === 1,
    score: Math.round(pSt.score * 10) / 10,
    delivered: Math.trunc(pSt.delivered),
    sleds: Math.trunc(pSt.sleds),
    failed: Math.trunc(pSt.failed),
    season_satisfaction: Math.round((pSt.season_satisfaction ?? pSt.satisfaction ?? 0.0) * 10) / 10,
    first_toy_p95: pSt.serve_first_p95 !== null ? Math.round(pSt.serve_first_p95 * 100) / 100 : null,
    between_toys_p95: pSt.gap_p95 !== null ? Math.round(pSt.gap_p95 * 100) / 100 : null,
    architecture: detectArchitecture(sim),
    presses: activeGpus.length,
    top_hardware: C.hardware[topHwKey].name,
    top_model: C.models[topModelKey].name,
    canary_catches: sim.metrics.rollouts_canary_caught ?? 0,
    moe_hops: (sim.metrics.expert_activations ?? [0, 0, 0, 0]).reduce((a, b) => a + b, 0),
    awards: awardsMod.evaluateSeason(season),
    vixen_score: Math.round(stats.vixen.score * 10) / 10,
    snowglobe_score: Math.round(stats.snowglobe.score * 10) / 10,
  };
}

export function loadLocal(): LeaderboardEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LOCAL_LB_KEY);
    if (!raw) return [];
    const data = JSON.parse(raw);
    const arr = Array.isArray(data) ? data : Array.isArray(data?.entries) ? data.entries : [];
    return arr.filter((item: any) => item && typeof item === 'object' && 'score' in item);
  } catch {
    return [];
  }
}

export function saveLocal(entries: LeaderboardEntry[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_LB_KEY, JSON.stringify({ version: 1, entries }));
  } catch {
    // ignore
  }
}

export function recordRun(season: NorthPoleSeason, playerName?: string): LeaderboardEntry {
  const entry = buildEntry(season, playerName);
  const entries = loadLocal().filter((e) => e.run_id !== entry.run_id);
  entries.push(entry);
  entries.sort((a, b) => b.score - a.score || (a.recorded_at < b.recorded_at ? -1 : 1));
  saveLocal(entries.slice(0, 200));
  const [earned, newly] = awardsMod.recordAwards(season, entry);
  return { ...entry, awards: earned, new_awards: newly };
}

export function queryBoard(difficulty = 'all', sortBy: 'score' | 'first_toy' | 'between_toys' = 'score'): LeaderboardEntry[] {
  let rows = loadLocal();
  if (difficulty && difficulty !== 'all') {
    rows = rows.filter((r) => (r.difficulty || 'easy') === difficulty);
  }
  if (sortBy === 'first_toy') {
    rows.sort(
      (a, b) =>
        Number(a.first_toy_p95 === null) - Number(b.first_toy_p95 === null) ||
        (a.first_toy_p95 ?? 1e9) - (b.first_toy_p95 ?? 1e9) ||
        b.score - a.score,
    );
  } else if (sortBy === 'between_toys') {
    rows.sort(
      (a, b) =>
        Number(a.between_toys_p95 === null) - Number(b.between_toys_p95 === null) ||
        (a.between_toys_p95 ?? 1e9) - (b.between_toys_p95 ?? 1e9) ||
        b.score - a.score,
    );
  } else {
    rows.sort((a, b) => b.score - a.score || b.delivered - a.delivered);
  }
  return rows;
}

export function personalBests(entries: LeaderboardEntry[]) {
  if (entries.length === 0) {
    return {
      total: 0,
      wins: 0,
      best_score: null as number | null,
      fastest_first: null as number | null,
      smoothest_gap: null as number | null,
      highest_win_diff: null as string | null,
    };
  }
  const wins = entries.filter((e) => e.won);
  const firsts = entries.filter((e) => e.first_toy_p95 !== null).map((e) => e.first_toy_p95!);
  const gaps = entries.filter((e) => e.between_toys_p95 !== null).map((e) => e.between_toys_p95!);
  let bestDiff: string | null = null;
  for (const w of wins) {
    if (bestDiff === null || (DIFF_ORDER[w.difficulty] ?? -1) > (DIFF_ORDER[bestDiff] ?? -1)) {
      bestDiff = w.difficulty;
    }
  }
  return {
    total: entries.length,
    wins: wins.length,
    best_score: Math.max(...entries.map((e) => e.score)),
    fastest_first: firsts.length > 0 ? Math.min(...firsts) : null,
    smoothest_gap: gaps.length > 0 ? Math.min(...gaps) : null,
    highest_win_diff: bestDiff,
  };
}
