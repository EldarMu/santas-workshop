/**
 * Three real factories, matched rival orders and a persistent Christmas season.
 * Ported directly from `game/season.py`.
 */
import { t } from '../i18n';
import * as L from './layout';
import { C, Simulation, heapifyEvents, p95, randomU } from './simulation';
import type { DifficultyKey, SiteKey } from './types';

export const DAY_SECONDS = 60;
export const SEASON_DAYS = 90;

export function difficultyName(d: DifficultyKey): string {
  return t(`difficulties.${d}Name`);
}

export function difficultyDesc(d: DifficultyKey): string {
  return t(`difficulties.${d}Desc`);
}

export function siteName(key: SiteKey): string {
  return t(`sites.${key}`);
}

export function siteHead(key: SiteKey): string {
  const map: Record<SiteKey, string> = {
    player: 'sites.headHolly',
    vixen: 'sites.headVixen',
    snowglobe: 'sites.headFlurry',
  };
  return t(map[key]);
}

export const DIFFICULTIES: Record<DifficultyKey, { readonly name: string; rival_rate: number; readonly desc: string }> = {
  easy: {
    get name() {
      return difficultyName('easy');
    },
    rival_rate: 0.35,
    get desc() {
      return difficultyDesc('easy');
    },
  },
  medium: {
    get name() {
      return difficultyName('medium');
    },
    rival_rate: 0.40,
    get desc() {
      return difficultyDesc('medium');
    },
  },
  hard: {
    get name() {
      return difficultyName('hard');
    },
    rival_rate: 0.43,
    get desc() {
      return difficultyDesc('hard');
    },
  },
};

export const SITES: Record<SiteKey, { readonly name: string; engine: string; offset: L.Vec3Tuple; color: string; readonly head: string }> = {
  player: {
    get name() {
      return siteName('player');
    },
    engine: 'Your design',
    offset: [0, 0, 0],
    color: 'red',
    get head() {
      return siteHead('player');
    },
  },
  vixen: {
    get name() {
      return siteName('vixen');
    },
    engine: 'vLLM inspired',
    offset: [-42, 36, 0],
    color: 'copper',
    get head() {
      return siteHead('vixen');
    },
  },
  snowglobe: {
    get name() {
      return siteName('snowglobe');
    },
    engine: 'SGLang inspired',
    offset: [42, 36, 0],
    color: 'blue',
    get head() {
      return siteHead('snowglobe');
    },
  },
};

export const FEATURES = [
  'tray',
  'continuous',
  'paging',
  'prefix',
  'packing',
  'chunking',
  'compact',
  'tensor',
  'least',
  'affinity',
  'pd',
];

export const SANTA: L.Vec3Tuple = [0, -42, 0];

function round10(x: number): number {
  return Math.round(x * 1e10) / 1e10;
}

export function courierRoute(key: SiteKey): L.Vec3Tuple[] {
  const [ox, oy] = SITES[key].offset;
  const start: L.Vec3Tuple = [L.SPAWN_X + ox, -14.15 + oy, 0];
  let world: L.Vec3Tuple[];
  if (key === 'vixen') {
    world = [start, [start[0], -47, 0], [-4, -47, 0], [-4, -42, 0]];
  } else if (key === 'snowglobe') {
    world = [start, [start[0], 12.5, 0], [42.0, 12.5, 0], [42.0, -47, 0], [4, -47, 0], [4, -42, 0]];
  } else {
    world = [start, [-49, -14.15, 0], [-49, -47, 0], [0, -47, 0], [0, -42, 0]];
  }
  return world.map(([x, y, z]) => [x - ox, y - oy, z]);
}

export function referenceFactory(key: 'vixen' | 'snowglobe', seed: number, physical = true): Simulation {
  const s = new Simulation({ seed, arrivals: false, starter: false, physical_visits: physical });
  s.groups = {};
  s.gpus = [];
  s.masters = ['small', 'medium'];
  s.researched = FEATURES.slice();
  s.request_bound = 3;
  s.tokenizers = [
    { id: 0, free_at: 0.0 },
    { id: 1, free_at: 0.0 },
    { id: 2, free_at: 0.0 },
  ];
  s.waiting_capacity = 48;
  s.courier_walk_speed = 4.7;
  for (let i = 0; i < 8; i++) s.addGpu('H200', true);
  for (let i = 0; i < 8; i++) {
    const role = key === 'vixen' ? 'whole' : i < 5 ? 'prefill' : 'decode';
    const g = s.makeGroup([i], 'medium', 'compact', role);
    if (key === 'vixen') {
      Object.assign(g.settings, {
        automatic: false,
        B: 16,
        decode_limit: 8,
        mode: 'CONTINUOUS',
        reservation: 'ELASTIC',
        idle_budget: 8,
        mixed_budget: 2,
      });
    } else {
      Object.assign(g.settings, {
        automatic: false,
        B: 8,
        decode_limit: 8,
        mode: 'CONTINUOUS',
        reservation: 'BOUNDED',
        idle_budget: 16,
        mixed_budget: 2,
      });
    }
  }
  s.router = key === 'vixen' ? 'least' : 'affinity';
  s.frozen_configuration = true;
  if (physical) s.courier_exit_path = courierRoute(key);
  return s;
}

export interface SiteCounters {
  made: number;
  delivered: number;
  quality: number;
  sleds: number;
  failed: number;
}

export interface SiteStats extends SiteCounters {
  score: number;
  first_p95: number | null;
  serve_first_p95: number | null;
  gap_p95: number | null;
  pickup_gap_p95: number | null;
  bundle_p95: number | null;
  satisfaction: number | null;
  season_satisfaction: number;
  throughput: number;
  queue: number;
  in_transit: number;
}

export interface SeasonHistoryPoint {
  at: number;
  factories: Record<SiteKey, SiteStats>;
}

export class NorthPoleSeason {
  player: Simulation;
  rivals: { vixen: Simulation; snowglobe: Simulation };
  elapsed: number;
  day_seconds: number;
  next_arrival: number;
  arrival_count: number;
  next_sample: number;
  history: SeasonHistoryPoint[];
  baselines: Record<SiteKey, SiteCounters>;
  difficulty: DifficultyKey;
  rival_rate: number;
  overtime_elapsed: number;
  final_stats: Record<SiteKey, SiteStats> | null;
  clock_origins: Record<SiteKey, number>;

  constructor(
    player: Simulation,
    state: any = null,
    daySeconds = DAY_SECONDS,
    rivalRate: number | null = null,
    difficulty: DifficultyKey = 'easy',
  ) {
    this.player = player;
    if (state) {
      this.elapsed = state.elapsed;
      this.day_seconds = state.day_seconds;
      this.next_arrival = state.next_arrival;
      this.arrival_count = state.arrival_count;
      this.next_sample = state.next_sample;
      this.history = JSON.parse(JSON.stringify(state.history));
      this.baselines = JSON.parse(JSON.stringify(state.baselines));
      this.rivals = {
        vixen: Simulation.load(JSON.stringify(state.rivals.vixen)),
        snowglobe: Simulation.load(JSON.stringify(state.rivals.snowglobe)),
      };
      this.difficulty = state.difficulty in DIFFICULTIES ? state.difficulty : 'easy';
      this.rival_rate = state.rival_rate ?? DIFFICULTIES[this.difficulty].rival_rate;
      this.overtime_elapsed = state.overtime_elapsed ?? 0.0;
      this.final_stats = state.final_stats ? JSON.parse(JSON.stringify(state.final_stats)) : null;
    } else {
      this.elapsed = 0.0;
      this.day_seconds = daySeconds;
      this.arrival_count = 0;
      this.next_sample = 10.0;
      this.history = [];
      this.difficulty = difficulty in DIFFICULTIES ? difficulty : 'easy';
      this.rival_rate = rivalRate === null ? DIFFICULTIES[this.difficulty].rival_rate : rivalRate;
      this.overtime_elapsed = 0.0;
      this.final_stats = null;
      this.rivals = {
        vixen: referenceFactory('vixen', player.seed),
        snowglobe: referenceFactory('snowglobe', player.seed),
      };
      this.next_arrival = this.nextWorkload(0, 0);
      this.baselines = {
        player: this.counters(this.player),
        vixen: this.counters(this.rivals.vixen),
        snowglobe: this.counters(this.rivals.snowglobe),
      };
    }

    this.player.courier_exit_path = courierRoute('player');
    this.clock_origins = state?.clock_origins
      ? { ...state.clock_origins }
      : {
          player: state ? round10(this.player.now - this.elapsed) : this.player.now,
          vixen: state ? round10(this.rivals.vixen.now - this.elapsed) : this.rivals.vixen.now,
          snowglobe: state ? round10(this.rivals.snowglobe.now - this.elapsed) : this.rivals.snowglobe.now,
        };
    this.player.waiting_capacity = 48;
    this.player.courier_walk_speed = 4.7;

    if (!state) {
      for (const o of Object.values(player.orders)) {
        if (o.status === 'WAITING' && o.waiting_slot !== null && o.waiting_slot !== undefined && (o.collection_slot === null || o.collection_slot === undefined)) {
          const [pos] = L.actorPose(o, player.now);
          player.interruptWalk(o, pos);
          player.journey(o, [pos, [pos[0], -4.5, 0], player.waitingPosition(o.waiting_slot)], undefined, 'waiting');
        }
      }
      if (this.player.physical_visits) {
        const departing = Object.values(player.orders).filter(
          (o) => (o.status === 'EXITING_SUCCESS' || o.status === 'EXITING_FAILED') && o.delivered.some(Boolean),
        );
        const ids = new Set(departing.map((o) => o.id));
        player.events = player.events.filter(
          (e) => !((e[3] === 'exit' || e[3] === 'visitor_left_building') && ids.has(e[4].order)),
        );
        heapifyEvents(player.events);
        for (const o of departing) player.planExit(o, o.status === 'EXITING_SUCCESS');
      }
    }
    if (this.history.length === 0) this.sample();
  }

  get factories(): Record<SiteKey, Simulation> {
    return { player: this.player, vixen: this.rivals.vixen, snowglobe: this.rivals.snowglobe };
  }

  get duration(): number {
    return SEASON_DAYS * this.day_seconds;
  }

  get remaining(): number {
    return Math.max(0, this.duration - this.elapsed);
  }

  get days_left(): number {
    return Math.max(0, Math.ceil(this.remaining / this.day_seconds));
  }

  get finished(): boolean {
    return this.elapsed >= this.duration;
  }

  counters(s: Simulation): SiteCounters {
    return {
      made: s.metrics.produced ?? 0,
      delivered: s.shipping_totals.toys,
      quality: s.shipping_totals.quality_units,
      sleds: s.completed,
      failed: s.failed,
    };
  }

  stats(key: SiteKey): SiteStats {
    const s = this.factories[key];
    const base = this.baselines[key];
    const cur = this.counters(s);
    const counts: SiteCounters = {
      made: cur.made - base.made,
      delivered: cur.delivered - base.delivered,
      quality: cur.quality - base.quality,
      sleds: cur.sleds - base.sleds,
      failed: cur.failed - base.failed,
    };
    const nowAt = round10(this.elapsed + this.overtime_elapsed);
    let past: SeasonHistoryPoint | null = null;
    for (let i = this.history.length - 1; i >= 0; i--) {
      if (this.history[i].at <= nowAt - 30) {
        past = this.history[i];
        break;
      }
    }
    const madeBefore = past ? past.factories[key].made : 0;
    const at = past ? past.at : 0;
    const wins = s.outcomes.filter((o) => o.success).length;
    const sgaps = s.metrics.serve_gaps.length > 0 ? s.metrics.serve_gaps : s.metrics.gaps;
    const recOrders = s.renderRecords().orders;
    let queue = 0;
    let inTransit = 0;
    for (const o of recOrders) {
      if (
        o.status === 'OUTSIDE' ||
        (o.status === 'WAITING' &&
          (o.phase === 'RECEPTION_QUEUE' ||
            o.phase === 'TOKENIZING' ||
            o.phase === 'STRIP_TO_DISPATCH' ||
            o.phase === 'ROUTER_QUEUE' ||
            o.phase === 'RETRY_BACKOFF'))
      ) {
        queue++;
      }
      if (o.status.startsWith('EXITING')) {
        for (const g of o.delivered) if (g) inTransit++;
      }
    }
    return {
      ...counts,
      score: counts.quality / 10000,
      first_p95: s.metrics.first.length > 0 ? p95(s.metrics.first.slice(-100)) : null,
      serve_first_p95: s.metrics.serve_first.length > 0 ? p95(s.metrics.serve_first.slice(-100)) : null,
      gap_p95: sgaps.length > 0 ? p95(sgaps.slice(-100)) : null,
      pickup_gap_p95: s.metrics.gaps.length > 0 ? p95(s.metrics.gaps.slice(-100)) : null,
      bundle_p95: s.metrics.bundle.length > 0 ? p95(s.metrics.bundle.slice(-100)) : null,
      satisfaction: s.outcomes.length > 0 ? (100 * wins) / s.outcomes.length : null,
      season_satisfaction:
        counts.sleds + counts.failed > 0 ? (100 * counts.sleds) / Math.max(1, counts.sleds + counts.failed) : 100.0,
      throughput: Math.max(0, counts.made - madeBefore) / Math.max(1, nowAt - at),
      queue,
      in_transit: inTransit,
    };
  }

  sample(): void {
    this.history.push({
      at: this.elapsed,
      factories: {
        player: this.stats('player'),
        vixen: this.stats('vixen'),
        snowglobe: this.stats('snowglobe'),
      },
    });
    if (this.history.length > 600) this.history = this.history.slice(-600);
  }

  nextWorkload(at: number, index: number): number {
    const rate = this.rival_rate;
    let hazard = -Math.log1p(-randomU(this.player.seed, 'northPoleArrival', index));
    let t = at;
    while (true) {
      const phase = ((t % 120) + 120) % 120;
      const factor = phase >= 60 && phase < 90 ? 2 : 0.8;
      const boundary = t + (phase < 60 ? 60 - phase : phase < 90 ? 90 - phase : 120 - phase);
      const available = (boundary - t) * rate * factor;
      if (hazard <= available) return t + hazard / (rate * factor);
      hazard -= available;
      t = boundary;
    }
  }

  dispatchRivalOrder(atTime = this.elapsed): void {
    const i = this.arrival_count;
    const u = randomU(this.player.seed, 'northPoleLength', i);
    const n = u < 0.2 ? 2 : u < 0.5 ? 3 : 4;
    const symbols: number[] = [];
    for (let j = 0; j < n; j++) symbols.push(Math.floor(randomU(this.player.seed, 'northPoleSymbol', i, j) * 4));
    if (randomU(this.player.seed, 'northPolePrefix', i) < 0.5) {
      const tpl = [
        [0, 0],
        [0, 1],
        [1, 0],
      ][Math.floor(randomU(this.player.seed, 'northPoleTemplate', i) * 3)];
      symbols[0] = tpl[0];
      symbols[1] = tpl[1];
    }
    this.rivals.vixen.createOrder(symbols);
    this.rivals.snowglobe.createOrder(symbols);
    this.arrival_count += 1;
    this.next_arrival = this.nextWorkload(atTime, this.arrival_count);
  }

  officialStats(key: SiteKey): SiteStats {
    if (this.final_stats && key in this.final_stats) {
      return JSON.parse(JSON.stringify(this.final_stats[key]));
    }
    return this.stats(key);
  }

  captureFinalStats(): Record<SiteKey, SiteStats> {
    if (this.final_stats === null && this.finished) {
      this.final_stats = {
        player: this.stats('player'),
        vixen: this.stats('vixen'),
        snowglobe: this.stats('snowglobe'),
      };
    }
    return this.final_stats!;
  }

  advance(seconds: number): boolean {
    const target = Math.min(this.duration, round10(this.elapsed + Math.max(0, seconds)));
    while (this.elapsed < target) {
      const stop = Math.min(target, this.next_arrival, this.next_sample);
      for (const key of ['player', 'vixen', 'snowglobe'] as const) {
        const s = this.factories[key];
        s.advance(Math.max(0, round10(this.clock_origins[key] + stop) - s.now));
      }
      this.elapsed = stop;
      if (this.next_arrival <= stop) this.dispatchRivalOrder(this.elapsed);
      if (this.next_sample <= stop) {
        this.sample();
        this.next_sample += 10;
      }
    }
    if (this.finished && this.final_stats === null) this.captureFinalStats();
    return this.finished;
  }

  advanceOvertime(seconds: number): boolean {
    if (!this.finished) return this.advance(seconds);
    if (this.final_stats === null) this.captureFinalStats();
    const dt = Math.max(0.0, Number(seconds));
    if (dt <= 0.0) return true;
    const target = round10(this.duration + this.overtime_elapsed + dt);
    let cur = round10(this.duration + this.overtime_elapsed);
    while (cur < target) {
      const stop = Math.min(target, this.next_arrival, this.next_sample);
      for (const key of ['player', 'vixen', 'snowglobe'] as const) {
        const s = this.factories[key];
        s.advance(Math.max(0, round10(this.clock_origins[key] + stop) - s.now));
      }
      cur = stop;
      this.overtime_elapsed = round10(cur - this.duration);
      if (this.next_arrival <= stop) this.dispatchRivalOrder(cur);
      if (this.next_sample <= stop) {
        this.history.push({
          at: cur,
          factories: {
            player: this.stats('player'),
            vixen: this.stats('vixen'),
            snowglobe: this.stats('snowglobe'),
          },
        });
        if (this.history.length > 600) this.history = this.history.slice(-600);
        this.next_sample += 10;
      }
    }
    return true;
  }

  pack(): Record<string, any> {
    const data: Record<string, any> = {
      version: 1,
      difficulty: this.difficulty,
      elapsed: this.elapsed,
      day_seconds: this.day_seconds,
      clock_origins: { ...this.clock_origins },
      rival_rate: this.rival_rate,
      next_arrival: this.next_arrival,
      arrival_count: this.arrival_count,
      next_sample: this.next_sample,
      history: JSON.parse(JSON.stringify(this.history)),
      baselines: JSON.parse(JSON.stringify(this.baselines)),
      rivals: {
        vixen: JSON.parse(this.rivals.vixen.save()),
        snowglobe: JSON.parse(this.rivals.snowglobe.save()),
      },
    };
    if (this.overtime_elapsed) data.overtime_elapsed = this.overtime_elapsed;
    if (this.final_stats !== null) data.final_stats = JSON.parse(JSON.stringify(this.final_stats));
    return data;
  }
}
