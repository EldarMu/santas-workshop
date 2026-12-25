/**
 * Persistent North Pole Playstyle Awards & Trophy Case (localStorage).
 * Ported directly from `game/awards.py`.
 */
import { tm } from '../i18n';
import * as glossary from './glossary';
import type { NorthPoleSeason } from './season';
import type { SiteKey } from './types';

const AWARDS_STORAGE_KEY = 'santas_workshop_awards_v1';

export interface AwardDef {
  id: string;
  icon: string;
  cozy_name: string;
  tech_name: string;
  cozy_hint: string;
  tech_hint: string;
}

export const AWARDS: AwardDef[] = [
  {
    id: 'christmas_champion',
    icon: 'hud_trophy',
    cozy_name: 'Christmas Champion',
    tech_name: 'Throughput Champion',
    cozy_hint: 'Finish 1st place ahead of Vixen’s Mill & Snowglobe Works.',
    tech_hint: 'Beat both vLLM (Vixen) and SGLang (Snowglobe) reference baselines.',
  },
  {
    id: 'north_pole_legend',
    icon: 'hw_B200',
    cozy_name: 'North Pole Legend',
    tech_name: 'Hard-Mode Benchmark Winner',
    cozy_hint: 'Claim 1st place on Hard difficulty.',
    tech_hint: 'Outperform both reference engines on Hard traffic intensity.',
  },
  {
    id: 'steady_drumbeat',
    icon: 'research_chunking',
    cozy_name: 'Steady Drumbeat',
    tech_name: 'Low-Jitter TPOT',
    cozy_hint: 'Keep Between Toys pace <= 4.4s (P95) across a busy season (2,500+ toys).',
    tech_hint: 'Hold decode TPOT P95 <= 4.4s across 2,500+ served tokens.',
  },
  {
    id: 'quick_off_the_mark',
    icon: 'research_prefix',
    cozy_name: 'Quick Off the Mark',
    tech_name: 'Radix TTFT Sprinter',
    cozy_hint: 'Hold First Toy Wait <= 21s (P95) with 250+ reused wish openings.',
    tech_hint: 'Keep serve TTFT P95 <= 21s with 250+ Radix prefix cache hits.',
  },
  {
    id: 'divide_and_conquer',
    icon: 'topo_pd',
    cozy_name: 'Divide & Conquer',
    tech_name: 'P/D Disaggregation Master',
    cozy_hint: 'Finish 1st place using Prepare -> Make lines (150+ handoffs).',
    tech_hint: 'Win using disaggregated Prefill/Decode pools (150+ KV transfers).',
  },
  {
    id: 'master_of_specialists',
    icon: 'topo_moe',
    cozy_name: 'Master of Specialists',
    tech_name: 'Distributed MoE Architect',
    cozy_hint: 'Finish 1st place with Kringle-MoE specialist rooms (500+ specialist hops).',
    tech_hint: 'Win using distributed Expert Parallelism (500+ expert activations).',
  },
  {
    id: 'twin_titans',
    icon: 'topo_tensor',
    cozy_name: 'Twin Titans',
    tech_name: 'Full-Precision TP Line',
    cozy_hint: 'Finish 1st place crafting 200+ toys on Linked Presses with Full Base moulds.',
    tech_hint: 'Win crafting 200+ tokens on Tensor-Parallel GPUs at full base weights.',
  },
  {
    id: 'safe_disc_detective',
    icon: 'rollout_canary',
    cozy_name: 'Safe Disc Detective',
    tech_name: 'Zero-Blast-Radius Canary',
    cozy_hint: 'Catch a faulty works disk with a Canary Probe & suffer zero fleet outages.',
    tech_hint: 'Intercept a faulty build in canary soak with zero fleet-wide rollbacks.',
  },
  {
    id: 'royal_toymaker',
    icon: 'model_large',
    cozy_name: 'Royal Toymaker',
    tech_name: 'High-Quality Generation',
    cozy_hint: 'Deliver >= 40% Very Good & Excellent gifts (1,000+ toys delivered).',
    tech_hint: 'Deliver >= 40% Tier 5–6 high-quality outputs across 1,000+ tokens.',
  },
  {
    id: 'no_elf_left_behind',
    icon: 'hud_calendar',
    cozy_name: 'No Elf Left Behind',
    tech_name: '98% Completion Rate',
    cozy_hint: 'Finish with >= 98% Satisfied Wishes across 500+ completed sleds.',
    tech_hint: 'Maintain >= 98% end-to-end request completion rate across 500+ completed orders.',
  },
  {
    id: 'lean_workshop',
    icon: 'hw_H200',
    cozy_name: 'Lean Workshop',
    tech_name: 'Hardware-Efficient Win',
    cozy_hint: 'Win 1st place using <= 6 presses OR without buying any Aurora 56.',
    tech_hint: 'Beat both baselines using <= 6 GPUs or without B200-tier hardware.',
  },
  {
    id: 'squall_proof',
    icon: 'hud_storm',
    cozy_name: 'Squall Proof',
    tech_name: 'Burst-Traffic Resilient',
    cozy_hint: 'Zero failed sleds during late-season Snow Squalls (500+ sleds).',
    tech_hint: 'Zero deadline failures during final-30-day 2× traffic bursts.',
  },
];

export const AWARD_BY_ID: Record<string, AwardDef> = Object.fromEntries(AWARDS.map((a) => [a.id, a]));

export function awardTitle(awardId: string): string {
  const a = AWARD_BY_ID[awardId];
  if (!a) return awardId;
  return tm(glossary.isTechnical(), `awards.${a.id}_name`, `awards.${a.id}_techName`);
}

export function awardHint(awardId: string): string {
  const a = AWARD_BY_ID[awardId];
  if (!a) return '';
  return tm(glossary.isTechnical(), `awards.${a.id}_hint`, `awards.${a.id}_techHint`);
}

export function evaluateSeason(season: NorthPoleSeason): string[] {
  const keys: SiteKey[] = ['player', 'vixen', 'snowglobe'];
  const stats = {
    player: season.stats('player'),
    vixen: season.stats('vixen'),
    snowglobe: season.stats('snowglobe'),
  };
  const ranked = keys.slice().sort((a, b) => stats[b].score - stats[a].score);
  const won = ranked[0] === 'player';
  const pSt = stats.player;
  const sim = season.factories.player;
  const m = sim.metrics;
  const diff = season.difficulty;

  const delivered = Math.trunc(pSt.delivered);
  const sleds = Math.trunc(pSt.sleds);
  const failed = Math.trunc(pSt.failed);
  const sat = sleds + failed > 0 ? (100.0 * sleds) / Math.max(1, sleds + failed) : 0.0;
  const gap95 = pSt.gap_p95;
  const first95 = pSt.serve_first_p95;
  const qHist = m.quality ?? [0, 0, 0, 0, 0, 0, 0];
  const qTotal = qHist.reduce((a, b) => a + b, 0);
  const masterworkPct = qTotal > 0 ? (qHist[5] + qHist[6]) / Math.max(1, qTotal) : 0.0;
  const moeHops = (m.expert_activations ?? [0, 0, 0, 0]).reduce((a, b) => a + b, 0);
  const pdHandoffs = m.pd_handoffs ?? 0;
  const tpBaseToys = m.tp_base_toys ?? 0;
  const canaryCaught = m.rollouts_canary_caught ?? 0;
  const fleetFailed = m.rollouts_fleet_failed ?? 0;
  const cacheHits = m.cache_hits ?? 0;
  const peakPresses = m.peak_presses ?? sim.gpus.filter((g) => g.status !== 'EMPTY').length;
  const usedB200 = m.used_b200 ?? sim.gpus.some((g) => g.hardware === 'B200');
  const lateSquallFailed = m.late_squall_failed ?? 0;

  const earned: string[] = [];
  if (won) earned.push('christmas_champion');
  if (won && diff === 'hard') earned.push('north_pole_legend');
  if (delivered >= 2500 && gap95 !== null && gap95 <= 4.4) earned.push('steady_drumbeat');
  if (first95 !== null && first95 <= 21.0 && cacheHits >= 250) earned.push('quick_off_the_mark');
  if (won && pdHandoffs >= 150) earned.push('divide_and_conquer');
  if (won && moeHops >= 500) earned.push('master_of_specialists');
  if (won && tpBaseToys >= 200) earned.push('twin_titans');
  if (canaryCaught >= 1 && fleetFailed === 0) earned.push('safe_disc_detective');
  if (delivered >= 1000 && masterworkPct >= 0.40) earned.push('royal_toymaker');
  if (sleds >= 500 && sat >= 98.0) earned.push('no_elf_left_behind');
  if (won && (peakPresses <= 6 || !usedB200)) earned.push('lean_workshop');
  if (sleds >= 500 && lateSquallFailed === 0) earned.push('squall_proof');
  return earned;
}

export interface TrophyRecord {
  unlocked_at: string;
  run_id: string;
  difficulty: string;
  score: number;
  architecture: string;
  count: number;
}

export function loadTrophyCase(): Record<string, TrophyRecord> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(AWARDS_STORAGE_KEY);
    if (!raw) return {};
    const data = JSON.parse(raw);
    return data && typeof data.unlocked === 'object' ? data.unlocked : {};
  } catch {
    return {};
  }
}

export function saveTrophyCase(unlocked: Record<string, TrophyRecord>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(AWARDS_STORAGE_KEY, JSON.stringify({ version: 1, unlocked }));
  } catch {
    // ignore
  }
}

export function recordAwards(season: NorthPoleSeason, runEntry: Record<string, any>): [string[], string[]] {
  const earned = evaluateSeason(season);
  const unlocked = loadTrophyCase();
  const newly: string[] = [];
  const stamp = runEntry.recorded_at ?? new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  for (const aid of earned) {
    if (!(aid in unlocked)) {
      newly.push(aid);
      unlocked[aid] = {
        unlocked_at: stamp,
        run_id: runEntry.run_id ?? '',
        difficulty: runEntry.difficulty ?? 'easy',
        score: runEntry.score ?? 0,
        architecture: runEntry.architecture ?? 'Independent Presses',
        count: 1,
      };
    } else {
      const rec = unlocked[aid];
      rec.count = (rec.count ?? 1) + 1;
      if (Number(runEntry.score ?? 0) > Number(rec.score ?? 0)) {
        rec.score = runEntry.score ?? 0;
        rec.run_id = runEntry.run_id ?? rec.run_id;
        rec.difficulty = runEntry.difficulty ?? rec.difficulty;
        rec.architecture = runEntry.architecture ?? rec.architecture;
      }
    }
  }
  if (earned.length > 0) saveTrophyCase(unlocked);
  return [earned, newly];
}
