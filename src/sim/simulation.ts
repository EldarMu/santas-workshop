/**
 * Rendering-independent, deterministic discrete-event inference workshop.
 * Bit-exact TypeScript port of `game/simulation.py`, `game/visitors.py`, and `game/maintenance.py`.
 */
import balanceJson from './balance.json';
import { nextSymbol, randomU } from './blake2b';
import * as L from './layout';
import {
  prefixTokens,
  radixInsert,
  radixLeafPages,
  radixLookupBlocks,
  radixRebuild,
  radixRemove,
  radixRoot,
} from './radix';
import type {
  BalanceConfig,
  ExecutionRecord,
  GiftRecord,
  GpuRecord,
  GroupRecord,
  GroupRole,
  GroupSettings,
  HardwareKey,
  JobAction,
  JobRecord,
  ModelKey,
  OrderRecord,
  PageRecord,
  PrecisionKey,
  ProbeRecord,
  RenderRecords,
  RolloutRecord,
  RolloutStrategy,
  RouterPolicy,
  SimEvent,
  TransferRecord,
} from './types';

export const C: BalanceConfig = balanceJson as unknown as BalanceConfig;
export const CONFIG = C;

export const FINAL = new Set(['COMPLETED', 'FAILED', 'EXITING_SUCCESS', 'EXITING_FAILED']);
export const TERMINAL = new Set(['COMPLETED', 'FAILED']);
const RETENTION_SECONDS = 120;
const SAMPLE_LIMIT = 1000;
const PRESS_ROLLOUT_FEATURES = new Set(['tray', 'continuous', 'paging', 'prefix', 'packing', 'chunking']);

export function active(order: OrderRecord): boolean {
  return !FINAL.has(order.status);
}

export { nextSymbol, randomU };

export const PACKING_QUALITY_SHIFT = 0.035;

// Zipf popularity curve over all 16 two-symbol opening pairs (s = 1.15), matching realistic skewed
// prompt traffic for both Radix prefix caching and MoE hot-expert load without hardcoded templates.
const PREFIX_PAIRS: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [0, 1], [1, 0], [1, 1],
  [0, 2], [2, 0], [1, 2], [2, 1],
  [0, 3], [3, 0], [1, 3], [3, 1],
  [2, 2], [2, 3], [3, 2], [3, 3],
];
const PREFIX_CDF: number[] = (() => {
  const raw = PREFIX_PAIRS.map((_, r) => 1.0 / Math.pow(r + 1, 1.15));
  const sum = raw.reduce((a, b) => a + b, 0);
  let acc = 0;
  const cdf = raw.map((w) => {
    acc += w / sum;
    return acc;
  });
  cdf[cdf.length - 1] = 1.0;
  return cdf;
})();

export function samplePrefixPair(u: number): readonly [number, number] {
  for (let i = 0; i < PREFIX_PAIRS.length; i++) {
    if (u <= PREFIX_CDF[i]) return PREFIX_PAIRS[i];
  }
  return PREFIX_PAIRS[PREFIX_PAIRS.length - 1];
}

export function quality(model: ModelKey, precision: PrecisionKey, u: number, packed = false): number {
  const effU = packed ? Math.max(0, u - PACKING_QUALITY_SHIFT) : u;
  let total = 0;
  const dist = C.models[model].quality[precision];
  for (let index = 0; index < dist.length; index++) {
    total += dist[index];
    if (effU < total) return index;
  }
  return 6;
}

export function rewardUnits(gifts: readonly GiftRecord[]): number {
  const n = gifts.length;
  let total = 0;
  for (const g of gifts) total += C.multipliers[g.quality];
  return Math.floor((2 * (4 + 2 * n) * total + n) / (2 * n));
}

export function p95(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.floor(0.95 * (sorted.length - 1))];
}

export function manhattan(a: readonly [number, number], b: readonly [number, number]): number {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
}

export function populated(values: readonly (string | null)[]): number {
  let count = 0;
  for (const v of values) if (v !== null && v !== undefined) count++;
  return count;
}

export function moeSizes(precision: PrecisionKey): [number, number] {
  return precision === 'compact' ? [8, 7] : [12, 9];
}

export function groupWeightWorkspace(
  model: ModelKey,
  precision: PrecisionKey,
  role: GroupRole,
  T: number,
  experts: readonly number[],
  capacity: number,
): [number, number] {
  if (role === 'moe_main') {
    const [S] = moeSizes(precision);
    return [S, 0];
  }
  if (role === 'moe_dual') {
    const [S, E] = moeSizes(precision);
    return [S + E * experts.length, 2];
  }
  if (role === 'moe_expert') {
    const [, E] = moeSizes(precision);
    const W = E * experts.length;
    return [W, Math.max(0, capacity - W)];
  }
  return [Math.ceil(C.models[model][precision] / T), 0];
}

function round10(x: number): number {
  return Math.round(x * 1e10) / 1e10;
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

// Binary min-heap matching Python heapq ordering on (at, priority, seq)
function eventLess(a: SimEvent, b: SimEvent): boolean {
  if (a[0] !== b[0]) return a[0] < b[0];
  if (a[1] !== b[1]) return a[1] < b[1];
  return a[2] < b[2];
}

function heapPush(heap: SimEvent[], item: SimEvent): void {
  heap.push(item);
  let idx = heap.length - 1;
  while (idx > 0) {
    const parent = (idx - 1) >> 1;
    if (eventLess(heap[idx], heap[parent])) {
      const tmp = heap[idx];
      heap[idx] = heap[parent];
      heap[parent] = tmp;
      idx = parent;
    } else {
      break;
    }
  }
}

function heapPop(heap: SimEvent[]): SimEvent {
  const top = heap[0];
  const last = heap.pop()!;
  if (heap.length > 0) {
    heap[0] = last;
    siftDown(heap, 0);
  }
  return top;
}

function siftDown(heap: SimEvent[], idx: number): void {
  const n = heap.length;
  while (true) {
    const left = (idx << 1) + 1;
    const right = left + 1;
    let smallest = idx;
    if (left < n && eventLess(heap[left], heap[smallest])) smallest = left;
    if (right < n && eventLess(heap[right], heap[smallest])) smallest = right;
    if (smallest !== idx) {
      const tmp = heap[idx];
      heap[idx] = heap[smallest];
      heap[smallest] = tmp;
      idx = smallest;
    } else {
      break;
    }
  }
}

export function heapifyEvents(heap: SimEvent[]): void {
  for (let i = (heap.length >> 1) - 1; i >= 0; i--) {
    siftDown(heap, i);
  }
}

export interface SimulationOptions {
  seed?: number;
  arrivals?: boolean;
  starter?: boolean;
  physical_visits?: boolean;
  record_history?: boolean;
}

export class Simulation {
  static readonly VERSION = 2;

  version = Simulation.VERSION;
  seed: number;
  now = 0.0;
  seq = 0;
  ids: Record<string, number> = {};
  events: SimEvent[] = [];
  orders: Record<string, OrderRecord> = {};
  attempts: Record<string, { id: string; order: string; start: number; deadline: number; status: string }> = {};
  executions: Record<string, ExecutionRecord> = {};
  gifts: Record<string, GiftRecord> = {};
  jobs: Record<string, JobRecord> = {};
  gpus: GpuRecord[] = [];
  groups: Record<string, GroupRecord> = {};
  transfers: Record<string, TransferRecord> = {};
  edge_calendars: Record<string, [number, number][]> = {};
  cash = 0;
  earned = 0;
  completed = 0;
  failed = 0;
  won = false;
  masters: ModelKey[] = ['small'];
  researched: string[] = [];
  latest_build: number | string = 0;
  rollout: RolloutRecord | null = null;
  pending_rollouts: string[] = [];
  rebuilding_rollouts: string[] = [];
  manual_rollout = false;
  rollout_strategy: RolloutStrategy = 'canary';
  probes: Record<string, ProbeRecord> = {};
  research_queue: string[] = [];
  research_job: { feature: string; start: number; end: number } | null = null;
  tokenizers: { id: number; free_at: number }[] = [{ id: 0, free_at: 0.0 }];
  pending: string[] = [];
  outside: string[] = [];
  reception_busy = false;
  router: RouterPolicy = 'round';
  router_ready = 0.0;
  router_cursor = 0;
  outcomes: { success: boolean; q: number }[] = [];
  history: Record<string, any>[] = [];
  log: { at: number; text: string; kind: string }[] = [];
  presentation: Record<string, any>[] = [];
  commands: { at: number; kind: string; data: Record<string, any> }[] = [];
  arrivals: boolean;
  arrival_counter = 0;
  arrival_generation = 0;

  // Visits state
  collection_layout = 2;
  physical_visits = false;
  reception_lane_free = 0.0;
  collection_owners: (string | null)[] = [null, null, null, null, null, null];
  collection_queue: string[] = [];
  waiting_policy = 2;
  waiting_cursor = 0;
  seat_queue: string[] = [];
  waiting_capacity?: number;
  courier_walk_speed?: number;
  courier_exit_path?: L.Vec3Tuple[];
  request_bound?: number;
  frozen_configuration?: boolean;

  // Maintenance state
  maintenance_version = 1;
  record_history = false;
  drive_seconds: Record<string, number> = {};
  archived: Record<string, number> = { orders: 0, attempts: 0, executions: 0, gifts: 0, jobs: 0 };
  private _render_cache: RenderRecords | null = null;

  timing_policy = 1;
  shipping_totals = { toys: 0, quality_units: 0, sleds: 0 };
  shipping_log: { at: number; number: number; toys: number; quality_units: number }[] = [];
  hazard = 0.0;
  hazard_at = 0.0;
  last_rate: number = C.demand.ceilings[0];
  base_rate: number = C.demand.ceilings[0];
  tune_state = { preemptions: 0, alloc_fail: 0, pressure: 0, last_pre: 0, last_af: 0 };
  metrics: {
    produced: number;
    produced_raw: number;
    discarded: number;
    symbols: number;
    cache_hits: number;
    evictions: number;
    allocation_failures: number;
    fragmentation: number;
    preemptions: number;
    recomputed: number;
    retries: number;
    accepted: number;
    arrived: number;
    network_wait: number;
    first: number[];
    serve_first: number[];
    serve_gaps: number[];
    bundle: number[];
    gaps: number[];
    quality: number[];
    expert_activations: number[];
    expert_wait: number[];
    rollouts_canary_caught: number;
    rollouts_rolling_caught: number;
    rollouts_fleet_failed: number;
    rollouts_succeeded: number;
    pd_handoffs: number;
    tp_base_toys: number;
    late_squall_failed: number;
    peak_presses: number;
    used_b200: boolean;
  };
  north_pole?: any;

  constructor(opts: SimulationOptions = {}) {
    const {
      seed = 241226,
      arrivals = true,
      starter = true,
      physical_visits = false,
      record_history = false,
    } = opts;

    this.seed = Math.trunc(seed);
    this.arrivals = arrivals;
    this.initVisits(physical_visits);
    this.initMaintenance(record_history);
    this.metrics = {
      produced: 0,
      produced_raw: 0,
      discarded: 0,
      symbols: 0,
      cache_hits: 0,
      evictions: 0,
      allocation_failures: 0,
      fragmentation: 0,
      preemptions: 0,
      recomputed: 0,
      retries: 0,
      accepted: 0,
      arrived: 0,
      network_wait: 0.0,
      first: [],
      serve_first: [],
      serve_gaps: [],
      bundle: [],
      gaps: [],
      quality: [0, 0, 0, 0, 0, 0, 0],
      expert_activations: [0, 0, 0, 0],
      expert_wait: [0.0, 0.0, 0.0, 0.0],
      rollouts_canary_caught: 0,
      rollouts_rolling_caught: 0,
      rollouts_fleet_failed: 0,
      rollouts_succeeded: 0,
      pd_handoffs: 0,
      tp_base_toys: 0,
      late_squall_failed: 0,
      peak_presses: 1,
      used_b200: false,
    };
    this.addGpu('A100', true);
    if (starter) {
      this.cash = 55 * 10000;
      this.createOrder();
      this.schedule(4.5, 'starter_order');
    }
    if (arrivals) {
      this.newHazard();
      this.scheduleArrival();
    }
    this.schedule(10, 'demand', undefined, 3);
    this.schedule(1, 'monitor', undefined, 3);
    this.say('The first wish is here. The elves take it from here.');
  }

  ident(prefix: string): string {
    this.ids[prefix] = (this.ids[prefix] ?? 0) + 1;
    return `${prefix}${this.ids[prefix]}`;
  }

  rand(channel: string, entity: number | string, counter = 0): number {
    return randomU(this.seed, channel, entity, counter);
  }

  schedule(at: number, kind: string, data?: Record<string, any>, priority = 1): void {
    this.seq += 1;
    heapPush(this.events, [Number(at), priority, this.seq, kind, data ?? {}]);
  }

  advance(seconds: number, maxEvents = 100000): void {
    const exactTarget = this.now + seconds;
    const target = round10(exactTarget);
    const horizon = Math.max(exactTarget, target);
    let count = 0;
    while (this.events.length > 0 && this.events[0][0] <= horizon) {
      const [at, , , kind, data] = heapPop(this.events);
      this.now = at;
      this.handle(kind, data);
      count++;
      if (count > maxEvents) {
        throw new Error('Event limit exceeded; possible wake loop');
      }
    }
    this.now = target;
  }

  say(text: string, kind = 'info'): void {
    this.log.push({ at: this.now, text, kind });
    if (this.log.length > 80) this.log = this.log.slice(-80);
  }

  show(kind: string, data: Record<string, any> = {}): void {
    this.presentation.push({ at: this.now, kind, ...data });
    if (this.presentation.length > 250) this.presentation = this.presentation.slice(-250);
  }

  get bound(): number {
    const gates = C.demand.gates;
    return this.request_bound || (this.completed >= gates[2] ? 3 : this.completed >= gates[1] ? 2 : 1);
  }

  get is_storm(): boolean {
    const d = C.demand;
    const t = ((this.now % d.stormCycle) + d.stormCycle) % d.stormCycle;
    return this.completed >= d.gates[2] && t >= d.stormStart && t < d.stormEnd;
  }

  get rate(): number {
    const d = C.demand;
    const t = ((this.now % d.stormCycle) + d.stormCycle) % d.stormCycle;
    let factor = 1;
    if (this.completed >= d.gates[2]) {
      factor = t >= d.stormStart && t < d.stormEnd ? d.stormFactor : d.calmFactor;
    }
    return Math.max(d.floor, this.base_rate * factor);
  }

  newHazard(): void {
    this.hazard = -Math.log1p(-this.rand('arrival', 0, this.arrival_counter));
    this.arrival_counter += 1;
  }

  scheduleArrival(): void {
    if (!this.arrivals) return;
    this.hazard = Math.max(0, this.hazard - this.last_rate * (this.now - this.hazard_at));
    this.hazard_at = this.now;
    this.last_rate = this.rate;
    this.arrival_generation += 1;
    this.schedule(this.now + this.hazard / this.rate, 'arrival', { generation: this.arrival_generation });
  }

  createOrder(symbols?: number[] | null, accepted = false, qualityU?: number | null): OrderRecord {
    this.invalidateRender();
    const oid = this.ident('o');
    const number = this.ids['o'];
    let syms: number[];
    if (symbols === undefined || symbols === null) {
      let P = 2;
      if (this.rand('recovery', number) > C.demand.floor / this.rate) {
        const u = this.rand('length', number);
        P =
          this.bound === 3
            ? u < 0.2
              ? 2
              : u < 0.5
                ? 3
                : 4
            : this.bound === 2
              ? u < 0.4
                ? 2
                : 3
              : 2;
      }
      syms = [];
      for (let i = 0; i < P; i++) {
        syms.push(Math.floor(this.rand('symbol', number, i) * 4));
      }
      const [p0, p1] = samplePrefixPair(this.rand('prefixZipf', number));
      syms[0] = p0;
      syms[1] = p1;
    } else {
      syms = symbols.slice();
    }
    const n = syms.length - 1;
    const timing = C.timing;
    let attempt = timing.attempt * (0.85 + 0.3 * this.rand('attemptPatience', number));
    let patience = timing.patience * (0.9 + 0.2 * this.rand('overallPatience', number));
    if (this.physical_visits) {
      attempt += timing.physicalAttemptAllowance;
      patience += timing.physicalPatienceAllowance;
    }
    const o: OrderRecord = {
      id: oid,
      number,
      symbols: syms,
      required: n,
      declared_max: Math.max(this.bound, n),
      quality_u: qualityU === undefined || qualityU === null ? this.rand('quality', number) : qualityU,
      created: this.now,
      accepted: null,
      attempt_duration: attempt,
      overall_deadline: this.now + patience,
      attempt: null,
      attempts_started: 0,
      execution: null,
      committed: new Array(n).fill(null),
      delivered: new Array(n).fill(null),
      status: 'OUTSIDE',
      phase: 'RECEPTION_QUEUE',
      tokenized: false,
      token_job: false,
      credited: false,
      first: null,
      last: null,
      retry_reason: null,
    };
    this.orders[oid] = o;
    this.metrics.arrived += 1;
    this.schedule(o.overall_deadline, 'overall', { order: oid }, 0);
    if (accepted) {
      this.accept(o);
    } else if (this.physical_visits) {
      this.planArrival(o);
    } else {
      this.outside.push(oid);
      this.reception();
    }
    return o;
  }

  reception(): void {
    if (this.physical_visits) return;
    if (this.reception_busy) return;
    while (this.outside.length > 0 && !active(this.orders[this.outside[0]])) {
      this.outside.shift();
    }
    if (this.outside.length > 0) {
      const oid = this.outside.shift()!;
      this.reception_busy = true;
      this.show('reception', { order: oid });
      this.schedule(this.now + C.timing.reception, 'received', { order: oid });
    }
  }

  accept(o: OrderRecord): void {
    if (!active(o)) return;
    o.accepted = this.now;
    o.status = 'WAITING';
    this.metrics.accepted += 1;
    this.startAttempt(o);
    if (this.physical_visits) this.planWaiting(o);
  }

  startAttempt(o: OrderRecord): void {
    if (!active(o)) return;
    const aid = this.ident('a');
    const a = { id: aid, order: o.id, start: this.now, deadline: this.now + o.attempt_duration, status: 'ACTIVE' };
    this.attempts[aid] = a;
    o.attempt = aid;
    o.attempts_started += 1;
    this.schedule(a.deadline, 'attempt', { order: o.id, attempt: aid }, 0);
    if (o.tokenized) {
      o.phase = 'ROUTER_QUEUE';
      if (!this.pending.includes(o.id)) this.pending.push(o.id);
      this.dispatch();
    } else if (!o.token_job) {
      o.phase = 'TOKENIZING';
      o.token_job = true;
      let t = this.tokenizers[0];
      for (let i = 1; i < this.tokenizers.length; i++) {
        const cand = this.tokenizers[i];
        if (cand.free_at < t.free_at || (cand.free_at === t.free_at && cand.id < t.id)) t = cand;
      }
      const surface = this.physical_visits ? L.length(L.letterPath(t.id)) / L.BELT_SPEED : 0;
      o.letter_depart = this.now;
      o.letter_arrive = this.now + surface;
      const start = Math.max(this.now + surface, t.free_at);
      const end = start + 0.25 + 0.12 * o.symbols.length;
      t.free_at = end;
      o.tokenizer = t.id;
      o.token_start = start;
      o.token_end = end;
      this.schedule(end, 'token_done', { order: o.id });
    }
  }

  private discardGift(gift: GiftRecord | undefined): void {
    if (!gift || gift.status === 'DISCARDED' || gift.status === 'DELIVERED') return;
    gift.status = 'DISCARDED';
    this.metrics.discarded = (this.metrics.discarded ?? 0) + 1;
    const o = this.orders[gift.order];
    if (o?.pending_gaps) {
      o.pending_gaps = o.pending_gaps.filter((pg) => pg.giftId !== gift.id);
    }
  }

  retry(o: OrderRecord, reason: string): void {
    if (!active(o)) return;
    const old = o.attempt;
    o.attempt = null;
    if (old) this.attempts[old].status = 'CANCELLED';
    this.cancelExecution(o.execution ? this.executions[o.execution] : undefined);
    o.execution = null;
    // Clear intra-attempt TPOT watermark & uncommitted gaps so retry backoff, re-prefill & discarded gifts never contaminate serve_gaps!
    delete o.last_produced;
    delete o.last_produced_attempt;
    o.pending_gaps = [];
    for (let i = 0; i < o.committed.length; i++) {
      const gid = o.committed[i];
      if (gid && gid !== o.delivered[i]) this.discardGift(this.gifts[gid]);
      o.committed[i] = o.delivered[i];
    }
    this.pending = this.pending.filter((oid) => oid !== o.id);
    o.phase = 'RETRY_BACKOFF';
    o.retry_reason = reason;
    this.metrics.retries += 1;
    if (this.physical_visits) o.pickup_gift = null;
    this.schedule(this.now + 0.5, 'retry', { order: o.id });
  }

  fail(o: OrderRecord): void {
    if (!active(o)) return;
    o.status = 'EXITING_FAILED';
    o.resolved = this.now;
    o.phase = 'PARTIAL_DEPARTURE';
    this.cancelExecution(o.execution ? this.executions[o.execution] : undefined);
    if (o.attempt) this.attempts[o.attempt].status = 'CANCELLED';
    delete o.last_produced;
    delete o.last_produced_attempt;
    o.pending_gaps = [];
    for (let i = 0; i < o.committed.length; i++) {
      const gid = o.committed[i];
      if (gid && gid !== o.delivered[i]) this.discardGift(this.gifts[gid]);
    }
    this.failed += 1;
    this.addOutcome(false, 0.3);
    if (this.is_storm && this.now >= 3600) {
      this.metrics.late_squall_failed = (this.metrics.late_squall_failed ?? 0) + 1;
    }
    this.pending = this.pending.filter((oid) => oid !== o.id);
    this.planExit(o, false);
  }

  addOutcome(success: boolean, q: number): void {
    this.outcomes.push({ success, q });
    if (this.outcomes.length > 20) this.outcomes = this.outcomes.slice(-20);
  }

  network(
    a: readonly [number, number],
    b: readonly [number, number],
    payload: number,
    kind: string,
    order: string | null = null,
    ready?: number,
  ): TransferRecord {
    const rdy = ready === undefined ? this.now : ready;
    const edges: string[] = [];
    let [x, y] = a;
    while (x !== b[0]) {
      const nx = x + (b[0] > x ? 1 : -1);
      edges.push(`${x},${y}>${nx},${y}`);
      x = nx;
    }
    while (y !== b[1]) {
      const ny = y + (b[1] > y ? 1 : -1);
      edges.push(`${x},${y}>${x},${ny}`);
      y = ny;
    }
    const serial = payload / C.network.capacity;
    let start = rdy;
    if (edges.length > 0) {
      for (let iter = 0; iter < 10000; iter++) {
        let nextStart = start;
        for (let j = 0; j < edges.length; j++) {
          const edge = edges[j];
          const t = start + j / C.network.speed;
          const cal = this.edge_calendars[edge];
          if (cal) {
            for (const [lo, hi] of cal) {
              if (t < hi - 1e-10 && t + serial > lo + 1e-10) {
                nextStart = Math.max(nextStart, hi - j / C.network.speed);
              }
            }
          }
        }
        if (nextStart <= start + 1e-10) break;
        start = nextStart;
      }
      for (let j = 0; j < edges.length; j++) {
        const edge = edges[j];
        if (!this.edge_calendars[edge]) this.edge_calendars[edge] = [];
        this.edge_calendars[edge].push([start + j / 16, start + j / 16 + serial]);
        this.edge_calendars[edge].sort((u, v) => u[0] - v[0] || u[1] - v[1]);
      }
    }
    const arrival = start + (edges.length > 0 ? edges.length / C.network.speed + serial : 0);
    const tid = this.ident('t');
    const transfer: TransferRecord = {
      id: tid,
      from: [a[0], a[1]],
      to: [b[0], b[1]],
      payload,
      kind,
      order,
      ready: rdy,
      start,
      arrival,
    };
    this.transfers[tid] = transfer;
    this.metrics.network_wait += start - rdy;
    return transfer;
  }

  defaultSettings(features: readonly string[]): GroupSettings {
    return {
      B: features.includes('tray') ? 4 : 1,
      decode_limit: features.includes('tray') ? 4 : 1,
      mode: features.includes('continuous') ? 'CONTINUOUS' : 'STATIC',
      reservation: 'BOUNDED',
      idle_budget: 16,
      mixed_budget: 1,
      automatic: true,
    };
  }

  deployedFeatures(): string[] {
    return this.researched.filter(
      (f) =>
        !this.pending_rollouts.includes(f) &&
        !this.rebuilding_rollouts.includes(f) &&
        (!this.rollout || this.rollout.feature !== f),
    );
  }

  makeGroup(
    members: number[],
    model: ModelKey = 'small',
    precision: PrecisionKey = 'compact',
    role: GroupRole = 'whole',
    features?: string[] | null,
    experts?: number[] | null,
    moeUnit: string | null = null,
  ): GroupRecord {
    const feats = features ? features.slice() : this.deployedFeatures();
    const T = members.length;
    const exps = Array.from(new Set(experts ?? [])).sort((a, b) => a - b);
    let free = 0;
    if (role !== 'moe_expert') {
      free = Infinity;
      for (const i of members) {
        const cap = C.hardware[this.gpus[i].hardware].capacity;
        const [W, WS] = groupWeightWorkspace(model, precision, role, T, exps, cap);
        free = Math.min(free, cap - (W + WS));
      }
      if (!Number.isFinite(free)) free = 0;
    }
    const gid = `g${members[0]}`;
    const pageCount = Math.max(0, free) * T;
    const pages: PageRecord[] = [];
    for (let i = 0; i < pageCount; i++) {
      pages.push({ id: i, kind: 'FREE', owners: [], pins: 0, prefix: null, values: null, last: 0.0, reuse: 0 });
    }
    const g: GroupRecord = {
      id: gid,
      members: members.slice(),
      model,
      precision,
      role,
      experts: exps,
      moe_unit: moeUnit,
      features: feats,
      settings: this.defaultSettings(feats),
      build: this.latest_build,
      arena: this.seq + 1,
      accepting: true,
      executions: [],
      expert_queue: [],
      expert_burst: 0,
      busy: null,
      wake: false,
      wave: false,
      output_free: 0.0,
      available: this.now,
      radix: radixRoot(),
      pages,
      tune_preemptions: 0,
      tune_alloc_fail: 0,
      tune_pressure: 0,
      serve_gaps: [],
    };
    this.groups[gid] = g;
    for (const i of members) this.gpus[i].group = gid;
    if (this.physical_visits && role !== 'moe_expert') {
      g.settings = this.healthySettings(g);
    }
    return g;
  }

  addGpu(hardware: HardwareKey, initial = false, room?: number | null): number {
    const empty = this.gpus.find((g) => g.status === 'EMPTY')?.id ?? null;
    if (this.gpus.length >= 8 && empty === null) {
      throw new Error('All eight rooms are already built.');
    }
    if (!(hardware in C.hardware)) {
      throw new Error('Unknown press frame.');
    }
    if (room !== undefined && room !== null && (!Number.isInteger(room) || room < 0 || room >= 8)) {
      throw new Error('Choose a room from 1 to 8.');
    }
    if (room !== undefined && room !== null && room < this.gpus.length && this.gpus[room].status !== 'EMPTY') {
      throw new Error('This room already has a press.');
    }
    if (!initial) this.spend(C.hardware[hardware].price);
    const i = room !== undefined && room !== null ? room : empty === null ? this.gpus.length : empty;
    while (this.gpus.length < i) {
      const gap = this.gpus.length;
      this.gpus.push({
        id: gap,
        hardware: 'A100',
        group: `g${gap}`,
        status: 'EMPTY',
        install_start: 0.0,
        install_end: 0.0,
        generation: 0,
        fault_left: 1e99,
      });
    }
    const gpu: GpuRecord = {
      id: i,
      hardware,
      group: `g${i}`,
      status: initial ? 'READY' : 'INSTALLING',
      install_start: this.now,
      install_end: this.now + 10,
      generation: 0,
      fault_left: 1e99,
    };
    if (i === this.gpus.length) this.gpus.push(gpu);
    else this.gpus[i] = gpu;
    const g = this.makeGroup([i]);
    const activeCount = this.gpus.filter((gp) => gp.status !== 'EMPTY').length;
    this.metrics.peak_presses = Math.max(this.metrics.peak_presses ?? 1, activeCount);
    if (hardware === 'B200') this.metrics.used_b200 = true;
    if (!initial) {
      if (this.physical_visits) this.install(g);
      else this.schedule(this.now + 10, 'installed', { group: g.id, arena: g.arena });
      this.say(`Engineers are building ${C.hardware[hardware].name} in room ${i + 1}.`);
    }
    return i;
  }

  ready(g: GroupRecord): boolean {
    return g.members.every((i) => this.gpus[i].status === 'READY' || this.gpus[i].status === 'COMPUTING');
  }

  packing(g: GroupRecord): number {
    return g.features.includes('packing') ? 2 : 1;
  }

  key(g: GroupRecord, prefix: readonly number[]): string {
    return `${g.model}|${g.precision}|${this.packing(g)}|1|${prefix.join(',')}`;
  }

  hits(g: GroupRecord, context: readonly number[]): number[] {
    if (!g.features.includes('prefix') || !g.features.includes('paging')) return [];
    const b = this.packing(g);
    const scope = `${g.model}|${g.precision}|${b}|1|`;
    return radixLookupBlocks(g.radix, context, b, g.pages, scope);
  }

  allocate(g: GroupRecord, x: ExecutionRecord, total: number, reuse = true): boolean {
    const b = this.packing(g);
    const need = Math.ceil(total / b);
    if (x.pages.length >= need) return true;
    const hitList = reuse && x.pages.length === 0 ? this.hits(g, x.context) : [];
    const hitSet = new Set(hitList);
    const remaining = need - x.pages.length - hitList.length;
    const eligible = g.pages.filter((p) => p.owners.length === 0 && p.pins === 0 && !hitSet.has(p.id));
    let chosen: number[] = [];
    if (g.features.includes('paging')) {
      const leafIds = radixLeafPages(g.radix);
      eligible.sort((p1, p2) => {
        const f1 = p1.kind !== 'FREE' ? 1 : 0;
        const f2 = p2.kind !== 'FREE' ? 1 : 0;
        if (f1 !== f2) return f1 - f2;
        const l1 = leafIds.has(p1.id) ? 0 : 1;
        const l2 = leafIds.has(p2.id) ? 0 : 1;
        if (l1 !== l2) return l1 - l2;
        if (p1.last !== p2.last) return p1.last - p2.last;
        return p1.id - p2.id;
      });
      chosen = eligible.slice(0, remaining).map((p) => p.id);
    } else {
      const ids = new Set(eligible.map((p) => p.id));
      for (let start = 0; start <= g.pages.length - remaining; start++) {
        let ok = true;
        for (let k = start; k < start + remaining; k++) {
          if (!ids.has(k)) {
            ok = false;
            break;
          }
        }
        if (ok) {
          chosen = [];
          for (let k = start; k < start + remaining; k++) chosen.push(k);
          break;
        }
      }
    }
    if (chosen.length < remaining) {
      this.metrics.allocation_failures += 1;
      g.tune_alloc_fail = (g.tune_alloc_fail ?? 0) + 1;
      if (eligible.length >= remaining) {
        this.metrics.fragmentation += 1;
        this.show('frag_bonk', { group: g.id, need: remaining });
      }
      return false;
    }
    for (const i of hitList) {
      const p = g.pages[i];
      p.owners.push(x.id);
      p.kind = 'LIVE_KV';
      p.last = this.now;
      p.reuse += 1;
      x.pages.push(i);
      x.processed += b;
      this.metrics.cache_hits += b;
    }
    for (const i of chosen) {
      const p = g.pages[i];
      if (p.prefix) {
        radixRemove(g.radix, prefixTokens(p.prefix), i);
        this.metrics.evictions += 1;
      }
      p.owners = [x.id];
      p.pins = 0;
      p.kind = 'RESERVED_KV';
      p.prefix = null;
      p.values = null;
      p.last = this.now;
      p.reuse = 0;
      x.pages.push(i);
    }
    return true;
  }

  release(g: GroupRecord, x: ExecutionRecord): void {
    const pagesToClear = (x.arena ?? g.arena) === g.arena ? x.pages : [];
    for (const i of pagesToClear) {
      const p = g.pages[i];
      p.owners = p.owners.filter((owner) => owner !== x.id);
      if (p.owners.length === 0) {
        p.kind = p.prefix && g.features.includes('prefix') ? 'IDLE_PREFIX' : p.pins > 0 ? 'LIVE_KV' : 'FREE';
        if (p.kind === 'FREE') {
          if (p.prefix) radixRemove(g.radix, prefixTokens(p.prefix), p.id);
          p.values = null;
          p.prefix = null;
        }
      }
    }
    x.pages = [];
    g.executions = g.executions.filter((eid) => eid !== x.id);
    if (g.executions.length === 0) g.wave = false;
  }

  cancelExecution(x: ExecutionRecord | undefined): void {
    if (!x || x.cancelled) return;
    x.cancelled = true;
    x.generation += 1;
    x.phase = 'CANCELLED';
    const g = this.groups[x.group];
    if (g) this.release(g, x);
    if (x.copy_target) this.cancelExecution(this.executions[x.copy_target]);
    if (x.copy_source) this.cancelExecution(this.executions[x.copy_source]);
  }

  settlePage(g: GroupRecord, p: PageRecord): void {
    if (p.owners.length === 0 && p.pins === 0) {
      p.kind = p.prefix && g.features.includes('prefix') ? 'IDLE_PREFIX' : 'FREE';
      if (p.kind === 'FREE') {
        if (p.prefix) radixRemove(g.radix, prefixTokens(p.prefix), p.id);
        p.prefix = null;
        p.values = null;
      }
    }
  }

  unpinCopy(gid: string, arena: number, pages: readonly number[]): void {
    const g = this.groups[gid];
    if (g && g.arena === arena) {
      for (const i of pages) {
        const p = g.pages[i];
        p.pins = Math.max(0, p.pins - 1);
        this.settlePage(g, p);
      }
    }
  }

  finishHandoff(d: Record<string, any>): void {
    if (d.cleaned) return;
    d.cleaned = true;
    this.unpinCopy(d.source, d.source_arena, d.source_pages);
    this.unpinCopy(d.dest, d.dest_arena, d.target_pages);
    const s = this.groups[d.source];
    const g = this.groups[d.dest];
    const x = this.executions[d.execution];
    const target = this.executions[d.target];
    const o = x ? this.orders[x.order] : undefined;
    const valid = Boolean(
      s &&
        g &&
        x &&
        target &&
        s.arena === d.source_arena &&
        g.arena === d.dest_arena &&
        !x.cancelled &&
        !target.cancelled &&
        x.generation === d.source_generation &&
        target.generation === d.target_generation &&
        o &&
        active(o) &&
        o.attempt === x.attempt &&
        o.execution === x.id,
    );
    if (!valid) {
      this.cancelExecution(x);
      this.cancelExecution(target);
      if (o && active(o) && o.attempt && (o.execution === d.execution || o.execution === d.target)) {
        o.execution = null;
        o.phase = 'ROUTER_QUEUE';
        if (!this.pending.includes(o.id)) this.pending.push(o.id);
      }
    } else {
      delete x.copy_target;
      delete target.copy_source;
      target.processed = x.processed;
      target.busy = false;
      target.phase = 'READY_FIRST_STAMP';
      this.commitPages(g, target);
      this.release(s, x);
      x.cancelled = true;
      x.phase = 'TRANSFERRED';
      o!.execution = target.id;
      o!.phase = target.phase;
    }
    this.handoffs();
    this.dispatch();
    for (const group of Object.values(this.groups)) this.wake(group);
  }

  reserveSize(g: GroupRecord, x: ExecutionRecord): number {
    const current = x.context.length;
    if (g.role === 'prefill' || g.settings.reservation === 'ELASTIC') return current;
    return Math.max(current, current + Math.max(0, this.orders[x.order].declared_max - x.committed) - 1);
  }

  score(g: GroupRecord, context: readonly number[]): number {
    let minComp = Infinity;
    for (const i of g.members) minComp = Math.min(minComp, C.hardware[this.gpus[i].hardware].compute);
    const compute = minComp * g.members.length;
    let work = 0;
    for (const e of g.executions) {
      work += Math.max(1, this.executions[e].context.length - this.executions[e].processed);
    }
    const hitBonus =
      this.router === 'affinity'
        ? Math.min(2.0, (C.models[g.model].work * this.hits(g, context).length * this.packing(g)) / compute)
        : 0;
    return Math.max(0, g.available - this.now) + work / compute + manhattan(C.junction, C.ports[g.members[0]]) / 16 - hitBonus;
  }

  decodeHandoffScore(source: GroupRecord, dest: GroupRecord): number {
    let minComp = Infinity;
    for (const i of dest.members) minComp = Math.min(minComp, C.hardware[this.gpus[i].hardware].compute);
    const compute = minComp * dest.members.length;
    let work = 0;
    for (const e of dest.executions) {
      work += Math.max(1, this.executions[e].context.length - this.executions[e].processed);
    }
    const dist = manhattan(C.ports[source.members[0]], C.ports[dest.members[0]]) / C.network.speed;
    return Math.max(0, dest.available - this.now) + work / compute + dist;
  }

  preemptionBlocked(o: OrderRecord, g: GroupRecord): boolean {
    const hold = o.preempted_from;
    if (!hold) return false;
    return (
      hold.group === g.id &&
      hold.arena === g.arena &&
      (hold.blockers.some((eid) => g.executions.includes(eid)) || hold.required_pages > g.pages.length)
    );
  }

  moeUnitReady(g: GroupRecord): boolean {
    const unit = g.moe_unit;
    if (!unit) return false;
    const covered = new Set<number>();
    for (const q of Object.values(this.groups)) {
      if (q.moe_unit === unit && this.ready(q)) {
        for (const e of q.experts ?? []) covered.add(e);
      }
    }
    return covered.size === 4 && covered.has(0) && covered.has(1) && covered.has(2) && covered.has(3);
  }

  expertTargets(mainG: GroupRecord, expertId: number): GroupRecord[] {
    const unit = mainG.moe_unit;
    return Object.values(this.groups).filter(
      (q) => q.moe_unit === unit && this.ready(q) && (q.experts ?? []).includes(expertId),
    );
  }

  expertScore(mainG: GroupRecord, targetG: GroupRecord): number {
    let compute = Infinity;
    for (const i of targetG.members) compute = Math.min(compute, C.hardware[this.gpus[i].hardware].compute);
    let queued = 0;
    for (const item of targetG.expert_queue ?? []) queued += item.count;
    const dist = (2 * manhattan(C.ports[mainG.members[0]], C.ports[targetG.members[0]])) / C.network.speed;
    return Math.max(0, targetG.available - this.now) + queued / Math.max(0.1, compute) + dist;
  }

  dispatch(): void {
    if (this.now < this.router_ready) return;
    this.pending = this.pending.filter(
      (oid) => active(this.orders[oid]) && this.orders[oid].attempt && !this.orders[oid].execution,
    );
    for (const oid of this.pending.slice()) {
      const o = this.orders[oid];
      const context = o.symbols.slice();
      for (const gid of o.committed) {
        if (gid) context.push(this.gifts[gid].symbol);
      }
      const groups = Object.values(this.groups).filter(
        (g) =>
          g.accepting &&
          (g.role === 'whole' || g.role === 'prefill' || g.role === 'moe_main' || g.role === 'moe_dual') &&
          this.ready(g) &&
          ((g.role !== 'moe_main' && g.role !== 'moe_dual') || this.moeUnitReady(g)) &&
          !this.preemptionBlocked(o, g) &&
          g.executions.length < g.settings.B &&
          !(g.settings.mode === 'STATIC' && g.wave),
      );
      if (this.router === 'round') {
        groups.sort((a, b) => ((a.members[0] - this.router_cursor + 8) % 8) - ((b.members[0] - this.router_cursor + 8) % 8));
      } else {
        const scores = new Map<string, number>();
        for (const g of groups) scores.set(g.id, this.score(g, context));
        groups.sort((a, b) => {
          const sa = scores.get(a.id)!;
          const sb = scores.get(b.id)!;
          return sa !== sb ? sa - sb : cmpStr(a.id, b.id);
        });
      }
      for (const g of groups) {
        const eid = this.ident('e');
        const x: ExecutionRecord = {
          id: eid,
          order: oid,
          attempt: o.attempt!,
          generation: 0,
          group: g.id,
          arena: g.arena,
          admitted_at: this.now,
          model: g.model,
          precision: g.precision,
          context: context.slice(),
          processed: 0,
          committed: populated(o.committed),
          pages: [],
          phase: 'INBOUND',
          busy: false,
          cancelled: false,
        };
        if (!this.allocate(g, x, this.reserveSize(g, x))) continue;
        if (o.preempted_from) {
          delete o.preempted_from;
          this.metrics.recomputed += Math.max(0, context.length - x.processed);
        }
        this.executions[eid] = x;
        g.executions.push(eid);
        o.execution = eid;
        o.phase = 'INBOUND';
        const pIdx = this.pending.indexOf(oid);
        if (pIdx !== -1) this.pending.splice(pIdx, 1);
        this.router_cursor = (g.members[0] + 1) % 8;
        const ready = this.now + (this.physical_visits ? L.length(L.dispatchPath()) / L.BELT_SPEED : 0);
        const t = this.network(C.junction, C.ports[g.members[0]], context.length * 0.125, 'letter', oid, ready);
        const feedTime = 0.40 + L.length(L.pressFeedPath(g.members[0], C.ports[g.members[0]])) / L.BELT_SPEED;
        const arrival = t.arrival + (this.physical_visits ? feedTime : 0);
        x.inbound_transfer = t.id;
        x.inbound_lift = t.arrival;
        x.inbound_ready = arrival;
        this.schedule(arrival, 'inbound', { execution: eid, generation: x.generation });
        this.show('dispatch', { order: oid, group: g.id, transfer: t.id });
        break;
      }
    }
  }

  wake(g: GroupRecord): void {
    if (g.busy || g.wake || !this.ready(g)) return;
    const hasExpert = (g.expert_queue?.length ?? 0) > 0;
    const hasCore =
      g.role !== 'moe_expert' &&
      g.executions.some((e) => {
        const ex = this.executions[e];
        return !ex.busy && (ex.phase === 'PREFILL' || ex.phase === 'DECODE' || ex.phase === 'READY_FIRST_STAMP');
      });
    if (!hasExpert && !hasCore) return;
    g.wake = true;
    this.schedule(this.now + 0.1, 'wake', { group: g.id, arena: g.arena }, 2);
  }

  duration(g: GroupRecord, actions: readonly JobAction[], detail = false): number | [number, number] {
    if (actions[0].phase === 'READY_FIRST_STAMP') return detail ? [0.2, 0] : 0.2;
    const k = C.kernel;
    const T = g.members.length;
    const b = this.packing(g);
    let bandwidth = Infinity;
    let minCompute = Infinity;
    for (const i of g.members) {
      bandwidth = Math.min(bandwidth, C.hardware[this.gpus[i].hardware].bandwidth);
      minCompute = Math.min(minCompute, C.hardware[this.gpus[i].hardware].compute);
    }
    const compute = minCompute * T * (T > 1 ? k.tensor : 1);
    let N = 0;
    let att = 0;
    let read = 0;
    for (const a of actions) {
      N += a.n;
      att += a.n * a.c + (a.n * (a.n + 1)) / 2;
      read += a.n + a.c;
    }
    const eff = (n: number) => 0.4 + 0.6 * (1 - Math.exp(-n / 8));
    const service = (w: number, ops: number, ctx: number) =>
      k.overhead +
      Math.max(
        (k.weight * (w / 16)) / bandwidth * k.weightScale + (k.kv * ctx) / (bandwidth * b * T),
        (ops / compute) * k.arithmetic,
      );
    const m = C.models[g.model];
    const W = m[g.precision];
    if (g.model !== 'large') {
      let work = 0;
      for (const a of actions) work += a.n * (a.phase === 'DECODE' ? k.decode : 1);
      const seconds = service(Math.ceil(W / T), (m.work * (work + k.attention * att)) / eff(N), read);
      return detail ? [seconds, 0] : seconds;
    }
    const [S, E] = moeSizes(g.precision);
    const experts = [0, 0, 0, 0];
    const expertWork = [0.0, 0.0, 0.0, 0.0];
    let work = 0.0;
    for (const a of actions) {
      const w = a.phase === 'DECODE' ? k.decode : 1.0;
      work += a.n * w;
      const ctx = this.executions[a.execution].context;
      for (let idx = a.c; idx < a.c + a.n; idx++) {
        const eid = ctx[idx] % 4;
        experts[eid] += 1;
        expertWork[eid] += w;
      }
    }
    const shared = service(S / T, ((m.work * S) / W) * work / eff(N) + k.attention * att, read);
    if (g.role === 'moe_main' || g.role === 'moe_dual') return detail ? [shared, 0] : shared;
    let activeExperts = 0;
    let expOps = 0;
    for (let e = 0; e < 4; e++) {
      if (experts[e] > 0) {
        activeExperts++;
        expOps += ((m.work * E) / W) * expertWork[e] / eff(experts[e]);
      }
    }
    const expert = service((E * activeExperts) / T, expOps, 0);
    return detail ? [shared, expert] : shared + expert;
  }

  preempt(x: ExecutionRecord): void {
    const g = this.groups[x.group];
    const o = this.orders[x.order];
    const blockers = g.executions.filter((eid) => eid !== x.id);
    const required = Math.ceil((x.processed + 1) / this.packing(g));
    this.cancelExecution(x);
    this.metrics.preemptions += 1;
    g.tune_preemptions = (g.tune_preemptions ?? 0) + 1;
    this.show('preempt', { group: g.id, order: o.id, execution: x.id });
    o.execution = null;
    o.phase = 'WAITING_FOR_SPACE';
    o.preempted_from = { group: g.id, arena: g.arena, blockers, required_pages: required };
    if (!this.pending.includes(o.id)) this.pending.push(o.id);
  }

  elasticVictim(g: GroupRecord, protectedSet: Set<string>): ExecutionRecord | null {
    const eligible: ExecutionRecord[] = [];
    for (const eid of g.executions) {
      if (protectedSet.has(eid)) continue;
      const ex = this.executions[eid];
      if (ex.busy || ex.cancelled) continue;
      if (ex.phase !== 'PREFILL' && ex.phase !== 'DECODE' && ex.phase !== 'READY_FIRST_STAMP') continue;
      const hasUnpinnedOwned = ex.pages.some((i) => {
        const p = g.pages[i];
        return p.pins === 0 && p.owners.length === 1 && p.owners[0] === eid;
      });
      if (hasUnpinnedOwned) eligible.push(ex);
    }
    if (eligible.length === 0) return null;
    let best = eligible[0];
    const keyOf = (ex: ExecutionRecord): [number, number] => [
      ex.admitted_at ?? (this.orders[ex.order].accepted ?? 0),
      Number.parseInt(ex.id.slice(1), 10),
    ];
    let bestKey = keyOf(best);
    for (let i = 1; i < eligible.length; i++) {
      const k = keyOf(eligible[i]);
      if (k[0] > bestKey[0] || (k[0] === bestKey[0] && k[1] > bestKey[1])) {
        best = eligible[i];
        bestKey = k;
      }
    }
    return best;
  }

  startExpertBatch(g: GroupRecord): void {
    const ws = this.memory(g.members[0]).FEATURE_WORKSPACE;
    const limit = Math.max(4, Math.min(16, Math.trunc(ws * 4)));
    const picked: any[] = [];
    let total = 0;
    const queue = g.expert_queue;
    while (queue.length > 0 && total < limit) {
      const item = queue[0];
      const pjob = this.jobs[item.parent_job];
      const pg = this.groups[item.parent_group];
      if (!pjob || !pg || pjob.status !== 'WAIT_EXPERTS' || pg.arena !== item.parent_arena) {
        queue.shift();
        continue;
      }
      if (total + item.count <= limit) {
        picked.push(queue.shift()!);
        total += item.count;
      } else {
        const take = limit - total;
        const part = { ...item, count: take, subjob: this.ident('xj') };
        const wTotal = item.work ?? Number(item.count);
        part.work = (wTotal * take) / Math.max(1, item.count);
        item.work = wTotal - part.work;
        pjob.expert_pending![part.subjob] = g.id;
        item.count -= take;
        picked.push(part);
        total += take;
      }
    }
    if (picked.length === 0) {
      g.expert_burst = 0;
      this.wake(g);
      return;
    }
    const k = C.kernel;
    const hw = C.hardware[this.gpus[g.members[0]].hardware];
    const bandwidth = hw.bandwidth;
    const compute = hw.compute;
    const m = C.models.large;
    const W = m[g.precision];
    const [, E] = moeSizes(g.precision);
    const perE = new Map<number, number>();
    const perW = new Map<number, number>();
    for (const item of picked) {
      const eid: number = item.expert_id;
      perE.set(eid, (perE.get(eid) ?? 0) + item.count);
      perW.set(eid, (perW.get(eid) ?? 0.0) + (item.work ?? Number(item.count)));
    }
    const eff = (n: number) => 0.4 + 0.6 * (1 - Math.exp(-n / 8));
    let ops = 0;
    for (const [eid, cnt] of perE.entries()) {
      ops += (((m.work * E) / W) * perW.get(eid)!) / eff(cnt);
    }
    const dur =
      k.overhead +
      Math.max(((k.weight * ((E * perE.size) / 16)) / bandwidth) * k.weightScale, (ops / compute) * k.arithmetic);
    const ejid = this.ident('ej');
    const ejob: JobRecord = {
      id: ejid,
      group: g.id,
      arena: g.arena,
      actions: [],
      subjobs: picked,
      experts: Array.from(perE.keys()).sort((a, b) => a - b),
      phase: 'EXPERT',
      start: this.now,
      shared_end: this.now,
      numeric_end: this.now + dur,
      end: this.now + dur,
      status: 'RUNNING',
    };
    this.jobs[ejid] = ejob;
    g.busy = ejid;
    g.available = ejob.end;
    g.expert_burst = (g.expert_burst ?? 0) + 1;
    for (const i of g.members) this.gpus[i].status = 'COMPUTING';
    this.schedule(ejob.end, 'expert_batch_done', { job: ejid });
  }

  finishExpertBatch(ejob: JobRecord): void {
    const g = this.groups[ejob.group];
    if (!g || g.arena !== ejob.arena || g.busy !== ejob.id) return;
    g.busy = null;
    ejob.status = 'DONE';
    this.creditDrive(ejob);
    for (const i of g.members) this.gpus[i].status = 'READY';
    for (const item of ejob.subjobs ?? []) {
      const pjob = this.jobs[item.parent_job];
      const pg = this.groups[item.parent_group];
      if (!pjob || !pg || pjob.status !== 'WAIT_EXPERTS' || pg.arena !== item.parent_arena) continue;
      this.metrics.expert_wait[item.expert_id] += Math.max(0.0, this.now - item.sent_at);
      let arrive: number;
      if (pg.id === g.id) {
        arrive = this.now;
      } else {
        const tr = this.network(
          C.ports[g.members[0]],
          C.ports[pg.members[0]],
          item.count * C.network.expert,
          'expert',
          item.order ?? null,
          this.now,
        );
        tr.expert_id = item.expert_id;
        tr.direction = 'back';
        arrive = tr.arrival;
      }
      this.schedule(arrive, 'expert_return', {
        subjob: item.subjob,
        parent_job: item.parent_job,
        parent_group: item.parent_group,
        parent_arena: item.parent_arena,
      });
    }
    this.wake(g);
  }

  commitJobActions(g: GroupRecord, job: JobRecord): void {
    for (const a of job.actions) {
      for (const i of a.pages) {
        const p = g.pages[i];
        p.pins = Math.max(0, p.pins - 1);
        if (p.pins === 0 && p.owners.length === 0 && !p.prefix) {
          p.kind = 'FREE';
          p.values = null;
        }
      }
      const x = this.executions[a.execution];
      const o = this.orders[x.order];
      if (x.cancelled || x.generation !== a.generation || !active(o) || o.attempt !== x.attempt) continue;
      x.busy = false;
      x.processed += a.n;
      this.metrics.symbols += a.n;
      this.commitPages(g, x);
      if (a.phase === 'DECODE' || a.phase === 'READY_FIRST_STAMP') {
        this.produce(g, x);
      } else if (x.processed >= x.context.length) {
        x.phase = g.role === 'prefill' ? 'WAIT_DECODE_CAPACITY' : 'READY_FIRST_STAMP';
        o.phase = x.phase;
      } else {
        x.phase = 'PREFILL';
        o.phase = 'PREFILL';
      }
    }
    this.handoffs();
    this.dispatch();
    for (const group of Object.values(this.groups)) this.wake(group);
  }

  cancelWaitJob(pg: GroupRecord | undefined, pjob: JobRecord, reason = 'automatic repair'): void {
    if (pjob.status !== 'WAIT_EXPERTS') return;
    pjob.status = 'CANCELLED';
    pjob.expert_pending = {};
    if (pg && pg.arena === pjob.arena) {
      for (const a of pjob.actions) {
        for (const i of a.pages) {
          const p = pg.pages[i];
          p.pins = Math.max(0, p.pins - 1);
          this.settlePage(pg, p);
        }
      }
    }
    for (const a of pjob.actions) {
      const x = this.executions[a.execution];
      if (x && !x.cancelled) {
        const o = this.orders[x.order];
        if (o && active(o) && o.attempt === x.attempt) this.retry(o, reason);
      }
    }
  }

  cancelDependentsOnExpert(targetGid: string, reason = 'automatic repair'): void {
    for (const pjob of Object.values(this.jobs)) {
      if (pjob.status === 'WAIT_EXPERTS' && pjob.expert_pending && Object.values(pjob.expert_pending).includes(targetGid)) {
        this.cancelWaitJob(this.groups[pjob.group], pjob, reason);
      }
    }
  }

  finishExpertReturn(d: Record<string, any>): void {
    const pjob = this.jobs[d.parent_job];
    const pg = this.groups[d.parent_group];
    if (!pjob || !pg || pg.arena !== d.parent_arena || pjob.status !== 'WAIT_EXPERTS') return;
    if (pjob.expert_pending) delete pjob.expert_pending[d.subjob];
    if (!pjob.expert_pending || Object.keys(pjob.expert_pending).length === 0) {
      pjob.status = 'DONE';
      this.commitJobActions(pg, pjob);
    }
  }

  startBatch(g: GroupRecord): void {
    g.wake = false;
    if (g.busy || !this.ready(g)) return;
    if (g.expert_queue && g.expert_queue.length > 0) {
      g.expert_queue = g.expert_queue.filter(
        (it) =>
          this.jobs[it.parent_job]?.status === 'WAIT_EXPERTS' &&
          this.groups[it.parent_group]?.arena === it.parent_arena,
      );
    }
    const hasExpert = (g.expert_queue?.length ?? 0) > 0;
    const xs =
      g.role === 'moe_expert'
        ? []
        : g.executions
            .map((e) => this.executions[e])
            .filter((ex) => !ex.busy && !ex.cancelled && (ex.phase === 'PREFILL' || ex.phase === 'DECODE' || ex.phase === 'READY_FIRST_STAMP'))
            .sort((a, b) => {
              const aa = this.orders[a.order].accepted ?? 0;
              const ab = this.orders[b.order].accepted ?? 0;
              return aa !== ab ? aa - ab : cmpStr(a.id, b.id);
            });
    if (hasExpert && (g.role === 'moe_expert' || (g.expert_burst ?? 0) < 2 || xs.length === 0)) {
      this.startExpertBatch(g);
      return;
    }
    g.expert_burst = 0;
    if (g.role === 'moe_expert') return;
    const stamps = xs.filter((x) => x.phase === 'READY_FIRST_STAMP');
    let actions: JobAction[] = [];
    const makeAction = (x: ExecutionRecord, n: number): JobAction => ({
      execution: x.id,
      generation: x.generation,
      phase: x.phase,
      n,
      c: x.processed,
      pages: [],
    });
    if (stamps.length > 0) {
      actions = stamps.slice(0, g.settings.decode_limit).map((x) => makeAction(x, 0));
    } else {
      for (const x of xs.filter((ex) => ex.phase === 'DECODE').slice(0, g.settings.decode_limit)) {
        if (x.cancelled) continue;
        let allocated = this.allocate(g, x, x.processed + 1, false);
        while (!allocated && g.settings.reservation === 'ELASTIC') {
          const victim = this.elasticVictim(g, new Set(actions.map((a) => a.execution)));
          if (!victim) break;
          this.preempt(victim);
          if (x.cancelled) break;
          allocated = this.allocate(g, x, x.processed + 1, false);
        }
        if (allocated && !x.cancelled) actions.push(makeAction(x, 1));
      }
      const chunked = g.features.includes('chunking');
      // Without chunked prefill, incoming prompts are NOT gated by mixed_budget: full prompts enter
      // alongside active decodes (bounded by idle_budget), causing real decode TPOT stalls until chunking slices them.
      let budget = chunked && actions.length > 0 ? g.settings.mixed_budget : g.settings.idle_budget;
      for (const x of xs.filter((ex) => ex.phase === 'PREFILL')) {
        if (x.cancelled) continue;
        if (actions.length >= g.settings.B || budget <= 0) break;
        let n = x.context.length - x.processed;
        if (chunked) n = Math.min(n, budget);
        else if (n > budget && actions.length > 0) break;
        actions.push(makeAction(x, n));
        budget -= n;
      }
    }
    if (actions.length === 0) {
      this.dispatch();
      return;
    }
    g.wave = true;
    for (const a of actions) {
      const x = this.executions[a.execution];
      x.busy = true;
      a.pages = x.pages.slice();
      for (const i of a.pages) g.pages[i].pins += 1;
    }
    const jid = this.ident('j');
    const [shared, expert] = this.duration(g, actions, true) as [number, number];
    let end = this.now + shared + expert;
    const numericEnd = end;
    if (g.members.length > 1 && actions[0].phase !== 'READY_FIRST_STAMP') {
      let N = 0;
      for (const a of actions) N += a.n;
      for (let idx = 1; idx < g.members.length; idx++) {
        const i = g.members[idx];
        const out = this.network(C.ports[g.members[0]], C.ports[i], N * 0.125, 'collective', null, numericEnd);
        const back = this.network(C.ports[i], C.ports[g.members[0]], N * 0.125, 'collective', null, out.arrival);
        end = Math.max(end, back.arrival);
      }
    }
    const moeRemote = (g.role === 'moe_main' || g.role === 'moe_dual') && actions[0].phase !== 'READY_FIRST_STAMP';
    const job: JobRecord = {
      id: jid,
      group: g.id,
      arena: g.arena,
      actions,
      phase: actions[0].phase,
      start: this.now,
      shared_end: this.now + shared,
      numeric_end: numericEnd,
      end,
      status: 'RUNNING',
      moe_remote: moeRemote,
    };
    this.jobs[jid] = job;
    g.busy = jid;
    g.available = end;
    for (const i of g.members) this.gpus[i].status = 'COMPUTING';
    this.schedule(end, 'batch_done', { job: jid });
    this.show('batch', { job: jid });
  }

  commitPages(g: GroupRecord, x: ExecutionRecord): void {
    const b = this.packing(g);
    for (let logical = 0; logical < x.pages.length; logical++) {
      const i = x.pages[logical];
      const p = g.pages[i];
      const valid = Math.min(b, x.processed - logical * b);
      if (valid <= 0) continue;
      p.kind = 'LIVE_KV';
      p.last = this.now;
      if (p.owners.length <= 1) p.values = x.context.slice(logical * b, logical * b + valid);
      if (valid === b && g.features.includes('prefix') && g.role !== 'decode' && p.prefix === null) {
        const toks = x.context.slice(0, (logical + 1) * b);
        p.prefix = this.key(g, toks);
        radixInsert(g.radix, toks, i);
      }
    }
  }

  finishBatch(job: JobRecord): void {
    const g = this.groups[job.group];
    if (!g || g.arena !== job.arena || g.busy !== job.id) return;
    g.busy = null;
    this.creditDrive(job);
    for (const i of g.members) this.gpus[i].status = 'READY';
    if (job.moe_remote) {
      const k = C.kernel;
      const counts = [0, 0, 0, 0];
      const workPerE = [0.0, 0.0, 0.0, 0.0];
      const sampleOrder: (string | null)[] = [null, null, null, null];
      let validAny = false;
      for (const a of job.actions) {
        const x = this.executions[a.execution];
        const o = this.orders[x.order];
        if (x.cancelled || x.generation !== a.generation || !active(o) || o.attempt !== x.attempt) continue;
        validAny = true;
        const w = a.phase === 'DECODE' ? k.decode : 1.0;
        for (let idx = a.c; idx < a.c + a.n; idx++) {
          const eid = x.context[idx] % 4;
          counts[eid] += 1;
          workPerE[eid] += w;
          if (sampleOrder[eid] === null) sampleOrder[eid] = o.id;
        }
      }
      const totalCounts = counts[0] + counts[1] + counts[2] + counts[3];
      if (!validAny || totalCounts === 0) {
        job.status = 'DONE';
        this.commitJobActions(g, job);
        return;
      }
      const chosen = new Map<number, GroupRecord>();
      for (let eid = 0; eid < 4; eid++) {
        if (counts[eid] <= 0) continue;
        const targets = this.expertTargets(g, eid);
        if (targets.length === 0) {
          job.status = 'WAIT_EXPERTS';
          this.cancelWaitJob(g, job, 'expert unavailable');
          this.wake(g);
          return;
        }
        let best = targets[0];
        let bestScore = this.expertScore(g, best);
        for (let i = 1; i < targets.length; i++) {
          const sc = this.expertScore(g, targets[i]);
          if (sc < bestScore || (sc === bestScore && cmpStr(targets[i].id, best.id) < 0)) {
            best = targets[i];
            bestScore = sc;
          }
        }
        chosen.set(eid, best);
      }
      job.status = 'WAIT_EXPERTS';
      job.expert_pending = {};
      for (const a of job.actions) {
        const x = this.executions[a.execution];
        const o = this.orders[x.order];
        if (!x.cancelled && active(o) && o.attempt === x.attempt) {
          x.phase = 'WAIT_EXPERTS';
          o.phase = 'WAIT_EXPERTS';
        }
      }
      for (const [eid, tg] of chosen.entries()) {
        const cnt = counts[eid];
        this.metrics.expert_activations[eid] += cnt;
        const sjid = this.ident('xj');
        job.expert_pending[sjid] = tg.id;
        let arrive: number;
        if (tg.id === g.id) {
          arrive = this.now;
        } else {
          const tr = this.network(
            C.ports[g.members[0]],
            C.ports[tg.members[0]],
            cnt * C.network.expert,
            'expert',
            sampleOrder[eid],
            this.now,
          );
          tr.expert_id = eid;
          tr.direction = 'out';
          arrive = tr.arrival;
        }
        this.schedule(arrive, 'expert_arrive', {
          subjob: sjid,
          parent_job: job.id,
          parent_group: g.id,
          parent_arena: g.arena,
          target_group: tg.id,
          target_arena: tg.arena,
          expert_id: eid,
          count: cnt,
          work: workPerE[eid],
          order: sampleOrder[eid],
          sent_at: this.now,
        });
      }
      this.wake(g);
      return;
    }
    job.status = 'DONE';
    this.commitJobActions(g, job);
  }

  produce(g: GroupRecord, x: ExecutionRecord): void {
    const o = this.orders[x.order];
    const index = o.committed.indexOf(null);
    if (index === -1) return;
    const symbol = nextSymbol(x.context);
    const gid = this.ident('gift');
    const gift: GiftRecord = {
      id: gid,
      order: o.id,
      index,
      attempt: x.attempt,
      symbol,
      model: g.model,
      precision: g.precision,
      quality: quality(g.model, g.precision, o.quality_u, g.features.includes('packing')),
      computed: this.now,
      status: 'OUTPUT',
      gpu: g.members[0],
    };
    this.gifts[gid] = gift;
    o.committed[index] = gid;
    x.context.push(symbol);
    x.committed += 1;
    this.metrics.produced_raw = (this.metrics.produced_raw ?? 0) + 1;
    if (g.members.length > 1 && g.precision === 'base') {
      this.metrics.tp_base_toys = (this.metrics.tp_base_toys ?? 0) + 1;
    }
    if (o.first_produced === undefined && o.accepted !== null) {
      o.first_produced = this.now;
      this.metrics.serve_first.push(this.now - o.accepted);
    }
    // Defer committing TPOT gap until deliver() verifies the gift was not discarded!
    if (o.last_produced !== undefined && o.last_produced_attempt === x.attempt) {
      if (!o.pending_gaps) o.pending_gaps = [];
      o.pending_gaps.push({ giftId: gid, gap: this.now - o.last_produced, groupId: g.id });
    }
    o.last_produced = this.now;
    o.last_produced_attempt = x.attempt;
    this.show('decode_stamp', { group: g.id, gpu: g.members[0], quality: gift.quality });
    const ready = Math.max(this.now + (this.physical_visits ? 1.10 : 0), g.output_free);
    g.output_free = ready + 0.1;
    const t = this.network(C.ports[g.members[0]], C.junction, 1, 'gift', o.id, ready);
    let wrapStart = t.arrival;
    if (this.physical_visits) {
      const branch = this.network(C.junction, L.RETURN_PORT, 1, 'gift_return', o.id, t.arrival);
      wrapStart = branch.arrival + 0.40 + L.length(L.wrappingInPath()) / L.BELT_SPEED;
      gift.return_transfer = branch.id;
      gift.rise_start = branch.arrival;
      gift.belt_in_start = branch.arrival + 0.40;
    }
    gift.transfer = t.id;
    gift.wrap_start = wrapStart;
    gift.wrap_end = wrapStart + 0.25;
    gift.delivery_at = wrapStart + 0.25;
    this.schedule(gift.wrap_end, this.physical_visits ? 'wrapped' : 'deliver', { gift: gid });
    this.show('toy', { gift: gid });
    if (populated(o.committed) === o.required) {
      this.release(g, x);
      x.phase = 'DELIVERY_ONLY';
      o.phase = 'DELIVERY_ONLY';
    } else {
      x.phase = 'DECODE';
      o.phase = 'DECODE';
    }
  }

  handoffs(): void {
    for (const source of Object.values(this.groups)) {
      for (const eid of source.executions.slice()) {
        const x = this.executions[eid];
        if (x.cancelled || x.phase !== 'WAIT_DECODE_CAPACITY') continue;
        const destinations = Object.values(this.groups).filter(
          (g) =>
            g.role === 'decode' &&
            g.accepting &&
            this.ready(g) &&
            g.model === source.model &&
            g.precision === source.precision &&
            this.packing(g) === this.packing(source) &&
            g.executions.length < g.settings.B &&
            !(g.settings.mode === 'STATIC' && g.wave),
        );
        const scores = new Map<string, number>();
        for (const g of destinations) scores.set(g.id, this.decodeHandoffScore(source, g));
        destinations.sort((a, b) => {
          const sa = scores.get(a.id)!;
          const sb = scores.get(b.id)!;
          return sa !== sb ? sa - sb : cmpStr(a.id, b.id);
        });
        for (const g of destinations) {
          const target: ExecutionRecord = {
            ...x,
            id: this.ident('e'),
            group: g.id,
            arena: g.arena,
            context: x.context.slice(),
            pages: [],
            processed: 0,
            busy: true,
            phase: 'COPYING_KV',
          };
          if (!this.allocate(g, target, this.reserveSize(g, target), false)) continue;
          this.executions[target.id] = target;
          g.executions.push(target.id);
          x.phase = 'COPYING_KV';
          x.busy = true;
          x.copy_target = target.id;
          target.copy_source = x.id;
          for (const i of x.pages) source.pages[i].pins += 1;
          for (const i of target.pages) g.pages[i].pins += 1;
          let arrival = this.now;
          const Ts = source.members.length;
          const Td = g.members.length;
          const payload = x.processed / this.packing(source);
          for (let sIdx = 0; sIdx < Ts; sIdx++) {
            const src = source.members[sIdx];
            for (let dIdx = 0; dIdx < Td; dIdx++) {
              const dst = g.members[dIdx];
              const overlap = Math.max(0, Math.min((sIdx + 1) / Ts, (dIdx + 1) / Td) - Math.max(sIdx / Ts, dIdx / Td));
              if (overlap > 0) {
                const t = this.network(C.ports[src], C.ports[dst], payload * overlap, 'impressions', x.order);
                arrival = Math.max(arrival, t.arrival);
              }
            }
          }
          this.schedule(arrival, 'handoff', {
            source: source.id,
            dest: g.id,
            source_arena: source.arena,
            dest_arena: g.arena,
            execution: x.id,
            target: target.id,
            source_pages: x.pages.slice(),
            target_pages: target.pages.slice(),
            source_generation: x.generation,
            target_generation: target.generation,
          });
          this.metrics.pd_handoffs = (this.metrics.pd_handoffs ?? 0) + 1;
          break;
        }
      }
    }
  }

  deliver(gift: GiftRecord): void {
    const o = this.orders[gift.order];
    if (
      !active(o) ||
      o.attempt !== gift.attempt ||
      o.committed[gift.index] !== gift.id ||
      gift.status === 'DISCARDED' ||
      this.now >= o.overall_deadline
    ) {
      this.discardGift(gift);
      return;
    }
    if (o.delivered[gift.index]) return;
    gift.status = 'DELIVERED';
    o.delivered[gift.index] = gift.id;
    // Strictly monotonic useful-output counter (never retroactively decremented by later discards!)
    this.metrics.produced = (this.metrics.produced ?? 0) + 1;
    this.metrics.quality[gift.quality] += 1;
    // Commit deferred serve-side TPOT gap now that this output is verified delivered (not discarded)
    if (o.pending_gaps && o.pending_gaps.length > 0) {
      const idx = o.pending_gaps.findIndex((pg) => pg.giftId === gift.id);
      if (idx !== -1) {
        const [entry] = o.pending_gaps.splice(idx, 1);
        this.metrics.serve_gaps.push(entry.gap);
        const grp = this.groups[entry.groupId];
        if (grp) {
          if (!grp.serve_gaps) grp.serve_gaps = [];
          grp.serve_gaps.push(entry.gap);
          if (grp.serve_gaps.length > 40) grp.serve_gaps = grp.serve_gaps.slice(-40);
        }
      }
    }
    if (o.first === null) {
      o.first = this.now;
      this.metrics.first.push(this.now - o.accepted!);
    }
    if (o.last !== null) {
      this.metrics.gaps.push(this.now - o.last);
    }
    o.last = this.now;
    this.show('collect', { gift: gift.id, order: o.id });
    if (populated(o.delivered) === o.required) {
      o.status = 'EXITING_SUCCESS';
      o.phase = 'FULL_SLED';
      o.fulfilled = this.now;
      this.metrics.bundle.push(this.now - o.accepted!);
      this.attempts[o.attempt!].status = 'FULFILLED';
      this.planExit(o, true);
    }
  }

  spend(bucks: number): void {
    if (this.cash < bucks * 10000) {
      throw new Error(`Needs ${bucks} Wish Bucks. Your ledger has ${(this.cash / 10000).toFixed(2)}.`);
    }
    this.cash -= bucks * 10000;
  }

  researchReason(feature: string): string | null {
    const r = C.research[feature];
    if (!r) return 'Unknown works disk.';
    if (
      this.researched.includes(feature) ||
      this.research_queue.includes(feature) ||
      (this.research_job && this.research_job.feature === feature)
    ) {
      return 'Already owned or on the research bench.';
    }
    if (this.completed < (r.gate ?? 0)) {
      return `Finish ${r.gate} full sleds first (${this.completed}/${r.gate}).`;
    }
    if (this.gpus.filter((gpu) => gpu.status !== 'EMPTY').length < (r.gpus ?? 0)) {
      return `Build ${r.gpus} press rooms first.`;
    }
    const missing = r.requires.filter((f) => !this.researched.includes(f)).map((f) => C.research[f].name);
    if (missing.length > 0) return `First research: ${missing.join(', ')}.`;
    if (this.cash < r.price * 10000) return `Needs ${r.price} Wish Bucks.`;
    return null;
  }

  startResearch(): void {
    if (this.research_job || this.rollout || this.research_queue.length === 0) return;
    const feature = this.research_queue.shift()!;
    this.research_job = { feature, start: this.now, end: this.now + 20 };
    this.schedule(this.now + 20, 'research_done', { feature });
    this.say(`Engineers are researching ${C.research[feature].name}.`);
  }

  install(g: GroupRecord, fitScale = 1.0): void {
    if (g.busy) {
      this.jobs[g.busy].status = 'CANCELLED';
      this.jobs[g.busy].cancelled_at = this.now;
      this.creditDrive(this.jobs[g.busy]);
    }
    for (const pjob of Object.values(this.jobs)) {
      if (pjob.group === g.id && pjob.status === 'WAIT_EXPERTS') {
        this.cancelWaitJob(g, pjob, 'reconfiguration');
      }
    }
    if (g.experts && g.experts.length > 0) this.cancelDependentsOnExpert(g.id, 'reconfiguration');
    g.arena += 1;
    g.busy = null;
    g.wake = false;
    g.expert_queue = [];
    g.expert_burst = 0;
    for (const i of g.members) this.gpus[i].status = 'INSTALLING';
    for (const eid of g.executions.slice()) {
      const o = this.orders[this.executions[eid].order];
      if (active(o) && o.attempt) this.retry(o, 'reconfiguration');
    }
    g.executions = [];
    g.wave = false;
    g.radix = radixRoot();
    for (const p of g.pages) {
      p.owners = [];
      p.pins = 0;
      p.kind = 'FREE';
      p.prefix = null;
      p.values = null;
    }
    const fitHeadless = Math.max(2.0, 10.0 * fitScale);
    const fitPhys = Math.max(1.8, 8.0 * fitScale);
    let maxEnd = 0;
    for (const i of g.members) {
      const gpu = this.gpus[i];
      gpu.install_start = this.now;
      gpu.install_end = this.now + fitHeadless;
      gpu.generation += 1;
      if (this.physical_visits) {
        const path = L.engineerPath(i, C.ports[i]);
        const speed = L.engineerWalkSpeed(path, i);
        const arrival = this.now + L.length(path) / speed;
        gpu.engineer_path = path;
        gpu.engineer_arrival = arrival;
        gpu.install_end = arrival + fitPhys;
      }
      maxEnd = Math.max(maxEnd, gpu.install_end);
    }
    for (const i of g.members) this.gpus[i].install_end = maxEnd;
    this.schedule(maxEnd, 'installed', { group: g.id, arena: g.arena });
  }

  validate(
    members: readonly number[],
    model: ModelKey,
    precision: PrecisionKey,
    role: GroupRole = 'whole',
    features?: readonly string[] | null,
    hardwareOverride?: Record<number, HardwareKey> | null,
    experts?: readonly number[] | null,
  ): void {
    const feats = features ?? this.researched;
    const exps = Array.from(new Set(experts ?? [])).sort((a, b) => a - b);
    if (!this.masters.includes(model)) throw new Error('Purchase the master mould first.');
    if (precision !== 'base' && precision !== 'compact') throw new Error('Unknown master preparation.');
    if (precision === 'compact' && model !== 'small' && !feats.includes('compact')) {
      throw new Error('Research compact mould preparation first.');
    }
    if (members.length > 1 && !feats.includes('tensor')) throw new Error('Research linked presses first.');
    if (role === 'moe_main' || role === 'moe_dual' || role === 'moe_expert') {
      if (model !== 'large') throw new Error('Expert serving applies only to Kringle-MoE.');
      if (!feats.includes('experts')) throw new Error('Research Expert serving first.');
      if (members.length !== 1) throw new Error('Expert-serving presses are assigned one room per role.');
    }
    if (
      members.length === 0 ||
      new Set(members).size !== members.length ||
      members.some((i) => i < 0 || i >= this.gpus.length || this.gpus[i].status === 'EMPTY')
    ) {
      throw new Error('Choose distinct owned rooms.');
    }
    const T = members.length;
    const b = feats.includes('packing') ? 2 : 1;
    let cap = Infinity;
    for (const i of members) {
      const hw = hardwareOverride?.[i] ?? this.gpus[i].hardware;
      cap = Math.min(cap, C.hardware[hw].capacity);
    }
    const [W, WS] = groupWeightWorkspace(model, precision, role, T, exps, cap);
    if (role === 'moe_expert') {
      if (exps.length === 0) throw new Error('An expert satellite must carry at least one expert.');
      if (W >= cap || WS < 1) {
        throw new Error(`Will not fit: ${W} expert tiles need room for exchange workspace on ${cap}-slot press.`);
      }
      return;
    }
    const need = Math.ceil((role === 'prefill' ? this.bound + 1 : 2 * this.bound) / b);
    let minFree = Infinity;
    for (const i of members) {
      const hw = hardwareOverride?.[i] ?? this.gpus[i].hardware;
      minFree = Math.min(minFree, C.hardware[hw].capacity - W - WS);
    }
    const free = minFree * T;
    if (free < need) {
      throw new Error(
        `Will not fit: ${W} master tiles + ${WS} workspace per press, ${free} logical positions left, ${need} needed for a legal order.`,
      );
    }
  }

  rolloutUnits(): Array<[string, string[]]> {
    const units: Array<[string, string[]]> = [];
    let seenPd = false;
    const seenMoe = new Set<string>();
    for (const gid of Object.keys(this.groups).sort(cmpStr)) {
      const g = this.groups[gid];
      if (g.role === 'prefill' || g.role === 'decode') {
        if (!seenPd) {
          seenPd = true;
          units.push(['pd', Object.values(this.groups).filter((q) => q.role === 'prefill' || q.role === 'decode').map((q) => q.id)]);
        }
      } else if (g.moe_unit) {
        const u = g.moe_unit;
        if (!seenMoe.has(u)) {
          seenMoe.add(u);
          units.push([u, Object.values(this.groups).filter((q) => q.moe_unit === u).map((q) => q.id)]);
        }
      } else {
        units.push([gid, [gid]]);
      }
    }
    return units;
  }

  buildBugProb(feature: string): number {
    if (!this.physical_visits) return C.buildBugProbability;
    if (feature === 'tray' || feature === 'continuous') return 0.0;
    return C.advancedBuildBugProbability ?? 0.14;
  }

  command(kind: string, data: Record<string, any> = {}, record = true): void {
    if (this.frozen_configuration) {
      throw new Error('This reference workshop keeps its installed configuration fixed.');
    }
    this.invalidateRender();
    if (kind === 'buy_gpu') {
      this.addGpu(data.hardware, false, data.room);
    } else if (kind === 'tokenizer') {
      if (this.tokenizers.length >= 3) throw new Error('All three cutter sockets are filled.');
      this.spend(45);
      this.tokenizers.push({ id: this.tokenizers.length, free_at: this.now });
    } else if (kind === 'master') {
      const model: ModelKey = data.model;
      const m = C.models[model];
      if (this.masters.includes(model)) throw new Error('This master mould is already yours.');
      if (this.completed < m.gate) throw new Error(`Finish ${m.gate} full sleds first.`);
      this.spend(m.price);
      this.masters.push(model);
    } else if (kind === 'research') {
      const reason = this.researchReason(data.feature);
      if (reason) throw new Error(reason);
      this.spend(C.research[data.feature].price);
      this.research_queue.push(data.feature);
      this.startResearch();
    } else if (kind === 'rollout_mode') {
      if ('manual' in data) this.manual_rollout = Boolean(data.manual);
      if ('strategy' in data) {
        if (data.strategy !== 'fleet' && data.strategy !== 'rolling' && data.strategy !== 'canary') {
          throw new Error('Unknown rollout strategy.');
        }
        this.rollout_strategy = data.strategy;
      }
    } else if (kind === 'start_rollout') {
      if (this.rollout) throw new Error('Wait for the current rollout to finish.');
      const feature: string | undefined = data.feature ?? this.pending_rollouts[0];
      const isStraggler = Boolean(
        feature &&
          this.researched.includes(feature) &&
          PRESS_ROLLOUT_FEATURES.has(feature) &&
          !this.rebuilding_rollouts.includes(feature) &&
          Object.values(this.groups).some((g) => !g.features.includes(feature)),
      );
      if (!feature || (!this.pending_rollouts.includes(feature) && !isStraggler)) {
        throw new Error('No works disk is awaiting rollout.');
      }
      const strategy: RolloutStrategy = data.strategy ?? this.rollout_strategy;
      if (strategy !== 'fleet' && strategy !== 'rolling' && strategy !== 'canary') {
        throw new Error('Unknown rollout strategy.');
      }
      const units = this.rolloutUnits();
      if (strategy === 'canary' && units.length < 2) {
        throw new Error('Canary requires at least two independent working units so customers stay served.');
      }
      this.beginRollout(feature, strategy, data.canary_unit);
    } else if (kind === 'router') {
      const policy: RouterPolicy = data.policy;
      if (policy !== 'round' && policy !== 'least' && policy !== 'affinity') {
        throw new Error('Unknown dispatch cassette.');
      }
      if (policy !== 'round' && !this.researched.includes(policy)) {
        throw new Error('Research this cassette first.');
      }
      this.router = policy;
      this.router_ready = this.now + 1;
      this.schedule(this.router_ready, 'dispatch');
    } else if (kind === 'accepting') {
      this.groups[data.group].accepting = Boolean(data.value);
      this.dispatch();
    } else if (kind === 'settings') {
      const g = this.groups[data.group];
      let s: GroupSettings = { ...g.settings, ...data.settings };
      if (Object.keys(data.settings).some((k) => k !== 'automatic')) s.automatic = false;
      if (data.settings.automatic) s = this.healthySettings(g);
      for (const key of ['B', 'decode_limit', 'idle_budget', 'mixed_budget'] as const) {
        const val = s[key];
        const minV = key === 'mixed_budget' ? 0 : 1;
        if (typeof val !== 'number' || !Number.isInteger(val) || val < minV || val > 64) {
          throw new Error('Use whole-number settings from 1 to 64; mixed feeding may be zero.');
        }
      }
      if (s.B > 1 && !g.features.includes('tray')) throw new Error('Fit an adjustable tray first.');
      if (s.mode === 'CONTINUOUS' && !g.features.includes('continuous')) {
        throw new Error('Fit replenishing-tray research first.');
      }
      if (s.reservation === 'ELASTIC' && !g.features.includes('paging')) {
        throw new Error('Fit indexed addressing first.');
      }
      if (
        (s.mode !== 'STATIC' && s.mode !== 'CONTINUOUS') ||
        (s.reservation !== 'BOUNDED' && s.reservation !== 'ELASTIC')
      ) {
        throw new Error('Unknown tray or reservation mode.');
      }
      s.decode_limit = Math.min(s.decode_limit, s.B);
      g.settings = s;
      this.dispatch();
      this.wake(g);
    } else if (kind === 'upgrade') {
      const gpu = this.gpus[data.gpu];
      const g = this.groups[gpu.group];
      const hardware: HardwareKey = data.hardware;
      const inActiveRollout = Boolean(this.rollout && this.rollout.active_gids.includes(g.id));
      if (inActiveRollout || !this.ready(g)) throw new Error('Wait for this press to finish installing or repairing.');
      const cost = C.hardware[hardware].price - C.hardware[gpu.hardware].price;
      if (cost <= 0) throw new Error('Choose a higher press tier.');
      this.validate(g.members, g.model, g.precision, g.role, g.features, { [gpu.id]: hardware }, g.experts);
      this.spend(cost);
      this.install(g);
      gpu.hardware = hardware;
      this.recreate(g);
      if (hardware === 'B200') this.metrics.used_b200 = true;
    } else if (kind === 'uninstall') {
      const gpu = this.gpus[data.gpu];
      const g = this.groups[gpu.group];
      const inActiveRollout = Boolean(this.rollout && g && this.rollout.active_gids.includes(g.id));
      if (!g || !this.ready(g) || inActiveRollout) {
        throw new Error('Wait for this press to finish installing or repairing.');
      }
      if (g.role !== 'whole') {
        throw new Error('First use the assignment panel to return the complete pool to independent presses.');
      }
      if (g.members.length > 1) throw new Error('First separate this linked line on the assignment panel.');
      if (!Object.values(this.groups).some((q) => q.id !== g.id && q.accepting && this.ready(q))) {
        throw new Error('Keep one other working line so the workshop can still earn.');
      }
      if (this.rollout) {
        this.rollout.remaining_waves = this.rollout.remaining_waves.map((w) => w.filter((x) => x !== g.id));
      }
      this.install(g);
      delete this.groups[g.id];
      gpu.status = 'EMPTY';
      gpu.generation += 1;
      this.say(`Press ${gpu.id + 1} removed. Its room socket is available. There is no resale payment.`);
    } else if (kind === 'deploy') {
      this.deploy(
        data.members,
        data.model,
        data.precision,
        data.mode ?? 'replicas',
        data.prefill_count ?? null,
        data.extra_experts ?? null,
      );
    } else {
      throw new Error('Unknown workshop command.');
    }
    if (record) {
      this.commands.push({ at: this.now, kind, data: deepClone(data) });
      if (!this.record_history && this.commands.length > 256) {
        this.commands = this.commands.slice(-256);
      }
    }
  }

  recreate(g: GroupRecord): GroupRecord {
    const fresh = this.makeGroup(g.members, g.model, g.precision, g.role, g.features, g.experts, g.moe_unit);
    fresh.settings = g.settings;
    fresh.build = g.build;
    fresh.arena = g.arena + 1;
    fresh.accepting = g.accepting;
    const maxEnd = Math.max(...fresh.members.map((i) => this.gpus[i].install_end));
    this.schedule(maxEnd, 'installed', { group: fresh.id, arena: fresh.arena });
    return fresh;
  }

  deploymentPlan(
    members: readonly number[],
    model: ModelKey,
    precision: PrecisionKey,
    mode = 'replicas',
    prefillCount: number | null = null,
    extraExperts: readonly number[] | null = null,
  ): Array<[number[], GroupRole, number[]]> {
    const ids = Array.from(new Set(members)).sort((a, b) => a - b);
    const extra = extraExperts ? extraExperts.slice() : [];
    if (ids.length === 0 || ids.some((i) => i < 0 || i >= this.gpus.length || this.gpus[i].status === 'EMPTY')) {
      throw new Error('Select owned rooms on the assignment board.');
    }
    if (!['replicas', 'tensor', 'pd', 'moe_sat', 'moe_dual'].includes(mode)) {
      throw new Error('Unknown line arrangement.');
    }
    if (mode === 'tensor' && ids.length < 2) {
      throw new Error('A linked line needs at least two physical presses.');
    }
    const involved = new Set(ids.map((i) => this.gpus[i].group));
    if (
      this.rollout &&
      Array.from(involved).some(
        (gid) =>
          this.rollout!.active_gids.includes(gid) ||
          this.rollout!.remaining_waves.some((w) => w.includes(gid)),
      )
    ) {
      throw new Error('Wait for the works-disk rollout on these rooms.');
    }
    for (const gid of Array.from(involved).sort(cmpStr)) {
      const g = this.groups[gid];
      if (!this.ready(g)) throw new Error('Wait for installation or repair to finish.');
      if (g.members.some((i) => !ids.includes(i))) throw new Error('Select all members of a linked line.');
    }
    const idSet = new Set(ids);
    for (const g of Object.values(this.groups)) {
      if ((g.role === 'prefill' || g.role === 'decode') && !g.members.every((i) => idSet.has(i))) {
        if (Array.from(involved).some((gid) => this.groups[gid].role === 'prefill' || this.groups[gid].role === 'decode')) {
          throw new Error('Select the complete preparation-and-making pool.');
        }
      }
      if (
        g.moe_unit &&
        Array.from(involved).some((gid) => this.groups[gid].moe_unit === g.moe_unit) &&
        !g.members.every((i) => idSet.has(i))
      ) {
        throw new Error('Select all rooms in the existing expert-serving unit.');
      }
    }
    if (mode === 'pd' && (!this.researched.includes('pd') || ids.length < 2)) {
      throw new Error('Research preparation & making, then select at least two presses.');
    }
    if (mode === 'moe_sat' || mode === 'moe_dual') {
      if (model !== 'large') throw new Error('Distributed experts require the Kringle-MoE master mould.');
      if (!this.researched.includes('experts')) throw new Error('Research Expert serving first.');
      if (mode === 'moe_sat' && ids.length < 3) {
        throw new Error('Main + satellite experts need at least 3 presses (1 main + 2 expert rooms).');
      }
      if (mode === 'moe_dual' && ids.length < 4) {
        throw new Error('Dual-role experts need at least 4 presses (one expert per room).');
      }
      if (extra.length > 0 && !this.researched.includes('redundant')) {
        throw new Error('Research Redundant experts before adding extra copies.');
      }
      if (mode === 'moe_dual' && ids.length > 4 && !this.researched.includes('redundant')) {
        throw new Error('More than 4 dual-role presses duplicate experts — research Redundant experts first.');
      }
      const plan: Array<[number[], GroupRole, number[]]> = [];
      if (mode === 'moe_sat') {
        const ranked = ids.slice().sort((a, b) => {
          const ha = C.hardware[this.gpus[a].hardware];
          const hb = C.hardware[this.gpus[b].hardware];
          if (hb.compute !== ha.compute) return hb.compute - ha.compute;
          if (hb.capacity !== ha.capacity) return hb.capacity - ha.capacity;
          return a - b;
        });
        const satN = ids.length <= 4 ? 2 : this.researched.includes('redundant') ? 3 : 2;
        const mains = ranked.slice(0, ids.length - satN).sort((a, b) => a - b);
        const sats = ranked.slice(ids.length - satN).sort((a, b) => a - b);
        let satSets: number[][];
        let overflow: number[];
        if (satN === 2) {
          satSets = [
            [0, 1],
            [2, 3],
          ];
          overflow = extra.slice();
        } else {
          satSets = [
            [0, 1],
            [2, 3],
            extra.length > 0 ? extra.slice(0, 2).sort((a, b) => a - b) : [0, 1],
          ];
          overflow = extra.length > 0 ? extra.slice(2) : [];
        }
        for (const mId of mains) plan.push([[mId], 'moe_main', []]);
        for (let idx = 0; idx < sats.length; idx++) plan.push([[sats[idx]], 'moe_expert', satSets[idx].slice()]);
        for (const eid of overflow) {
          let placed = false;
          const candidates = plan
            .filter((p) => p[1] === 'moe_expert')
            .sort((u, v) => {
              if (u[2].length !== v[2].length) return u[2].length - v[2].length;
              const su = u[2].reduce((acc, x) => acc + x, 0);
              const sv = v[2].reduce((acc, x) => acc + x, 0);
              if (sv !== su) return sv - su;
              return u[0][0] - v[0][0];
            });
          for (const [a, r, ex] of candidates) {
            if (!ex.includes(eid)) {
              try {
                this.validate(a, model, precision, r, undefined, undefined, [...ex, eid]);
                ex.push(eid);
                ex.sort((u, v) => u - v);
                placed = true;
                break;
              } catch {
                // try next candidate
              }
            }
          }
          if (!placed) throw new Error(`No satellite press has room for an extra copy of expert ${eid + 1}.`);
        }
      } else {
        for (let idx = 0; idx < ids.length; idx++) plan.push([[ids[idx]], 'moe_dual', [idx % 4]]);
        for (const eid of extra) {
          let placed = false;
          const candidates = plan.slice().sort((u, v) => {
            if (u[2].length !== v[2].length) return u[2].length - v[2].length;
            const su = u[2].reduce((acc, x) => acc + x, 0);
            const sv = v[2].reduce((acc, x) => acc + x, 0);
            if (sv !== su) return sv - su;
            return u[0][0] - v[0][0];
          });
          for (const [a, r, ex] of candidates) {
            if (!ex.includes(eid)) {
              try {
                this.validate(a, model, precision, r, undefined, undefined, [...ex, eid]);
                ex.push(eid);
                ex.sort((u, v) => u - v);
                placed = true;
                break;
              } catch {
                // try next candidate
              }
            }
          }
          if (!placed) throw new Error(`No dual-role press has room for an extra copy of expert ${eid + 1}.`);
        }
      }
      const covered = new Set<number>();
      const counts = [0, 0, 0, 0];
      for (const [a, r, ex] of plan) {
        this.validate(a, model, precision, r, undefined, undefined, ex);
        for (const e of ex) {
          covered.add(e);
          counts[e] += 1;
        }
      }
      if (covered.size !== 4) throw new Error('All four Kringle experts must be placed in the unit.');
      if (counts.some((c) => c > 1) && !this.researched.includes('redundant')) {
        throw new Error('Research Redundant experts before placing duplicate copies.');
      }
      this._rejectNoopDeploy(involved, model, precision, plan);
      return plan;
    }
    const split = prefillCount === null ? Math.max(1, ids.length - 1) : prefillCount;
    if (mode === 'pd' && (!Number.isInteger(split) || split < 1 || split >= ids.length)) {
      throw new Error('The pool needs at least one press in each phase.');
    }
    const assignments = mode === 'tensor' ? [ids] : ids.map((i) => [i]);
    const roles: GroupRole[] =
      mode === 'pd'
        ? assignments.map((_, j) => (j < split ? 'prefill' : 'decode'))
        : assignments.map(() => 'whole');
    const plan: Array<[number[], GroupRole, number[]]> = [];
    for (let idx = 0; idx < assignments.length; idx++) {
      this.validate(assignments[idx], model, precision, roles[idx]);
      plan.push([assignments[idx], roles[idx], []]);
    }
    this._rejectNoopDeploy(involved, model, precision, plan);
    return plan;
  }

  private _rejectNoopDeploy(
    involved: Set<string>,
    model: ModelKey,
    precision: PrecisionKey,
    plan: Array<[number[], GroupRole, number[]]>,
  ): void {
    const sigStr = (members: number[], m: string, p: string, r: string, ex: number[]) =>
      `${members.slice().sort((a, b) => a - b).join(',')}|${m}|${p}|${r}|${ex.slice().sort((a, b) => a - b).join(',')}`;
    const currentSig = Array.from(involved)
      .map((gid) => {
        const g = this.groups[gid];
        return sigStr(g.members, g.model, g.precision, g.role, g.experts ?? []);
      })
      .sort(cmpStr);
    const targetSig = plan.map(([a, r, ex]) => sigStr(a, model, precision, r, ex)).sort(cmpStr);
    const units = new Set(Array.from(involved).map((gid) => this.groups[gid].moe_unit));
    if (
      currentSig.length === targetSig.length &&
      currentSig.every((v, i) => v === targetSig[i]) &&
      units.size <= 1
    ) {
      throw new Error('Selected rooms already run this exact mould and arrangement.');
    }
  }

  deploy(
    members: readonly number[],
    model: ModelKey,
    precision: PrecisionKey,
    mode = 'replicas',
    prefillCount: number | null = null,
    extraExperts: readonly number[] | null = null,
  ): void {
    const plan = this.deploymentPlan(members, model, precision, mode, prefillCount, extraExperts);
    const ids = plan.flatMap(([a]) => a).sort((a, b) => a - b);
    const involved = new Set(ids.map((i) => this.gpus[i].group));
    for (const i of ids) this.gpus[i].status = 'INSTALLING';
    for (const gid of Array.from(involved).sort(cmpStr)) {
      this.install(this.groups[gid]);
      delete this.groups[gid];
    }
    const unitId = mode === 'moe_sat' || mode === 'moe_dual' ? this.ident('moe') : null;
    for (const [a, r, ex] of plan) {
      const g = this.makeGroup(a, model, precision, r, undefined, ex, unitId);
      this.install(g);
    }
    this.say('Engineers are fitting the complete selected arrangement.');
  }

  applyFeatureToGroup(g: GroupRecord, feature: string, build: string, fitScale = 1.0): void {
    // Only add the feature being rolled out (plus already-unlocked non-press instant features);
    // never silently install other researched features still waiting in pending_rollouts!
    for (const f of this.researched) {
      if (!PRESS_ROLLOUT_FEATURES.has(f) && !g.features.includes(f)) g.features.push(f);
    }
    if (!g.features.includes(feature)) g.features.push(feature);
    g.build = build;
    if (feature === 'tray') {
      g.settings.B = 4;
      g.settings.decode_limit = 4;
    }
    if (feature === 'continuous') g.settings.mode = 'CONTINUOUS';
    if ((g.settings.automatic ?? true) && g.role !== 'moe_expert') g.settings = this.healthySettings(g);
    this.install(g, fitScale);
  }

  beginRollout(feature: string, strategy?: RolloutStrategy | null, canaryUnit?: string | null): void {
    this.pending_rollouts = this.pending_rollouts.filter((f) => f !== feature);
    this.rebuilding_rollouts = this.rebuilding_rollouts.filter((f) => f !== feature);
    const missingGids = Object.keys(this.groups).filter((gid) => !this.groups[gid].features.includes(feature));
    if (missingGids.length === 0) {
      this.say(`${C.research[feature].name} is already active across all presses!`, 'research');
      this.startResearch();
      return;
    }
    const units = this.rolloutUnits()
      .map(([uid, gids]) => [uid, gids.filter((gid) => !this.groups[gid].features.includes(feature))] as [string, string[]])
      .filter(([, gids]) => gids.length > 0);
    let strat: RolloutStrategy = strategy ?? (!this.manual_rollout ? 'fleet' : this.rollout_strategy);
    if (strat === 'canary' && units.length < 2) strat = 'fleet';
    if (strat === 'rolling' && units.length < 2) strat = 'fleet';
    const build = this.ident('build');
    const buggy = this.rand('build', this.ids['build']) < this.buildBugProb(feature);
    const previous: RolloutRecord['previous'] = {};
    for (const [gid, g] of Object.entries(this.groups)) {
      previous[gid] = { features: g.features.slice(), build: g.build, settings: deepClone(g.settings) };
    }
    let targetGids: string[];
    let remaining: string[][];
    if (strat === 'fleet') {
      targetGids = missingGids;
      remaining = [];
    } else {
      const chosen = canaryUnit ? units.find((u) => u[0] === canaryUnit) ?? units[0] : units[0];
      targetGids = chosen[1].slice();
      const rest = units.filter((u) => u[0] !== chosen[0]).map((u) => u[1]);
      if (rest.length >= 4) {
        remaining = [];
        for (let k = 0; k < rest.length; k += 2) {
          remaining.push(rest[k].concat(k + 1 < rest.length ? rest[k + 1] : []));
        }
      } else {
        remaining = rest;
      }
    }
    this.rollout = {
      build,
      feature,
      strategy: strat,
      stage: strat,
      buggy,
      previous,
      active_gids: targetGids,
      remaining_waves: remaining,
      wave_idx: 0,
      done_gids: 0,
      total_gids: missingGids.length,
      start: this.now,
      end: this.now + 10,
      probe_id: null,
    };
    for (const gid of targetGids) {
      this.applyFeatureToGroup(this.groups[gid], feature, build, 1.0);
    }
    let maxEnd = this.now;
    for (const gid of targetGids) {
      for (const i of this.groups[gid].members) maxEnd = Math.max(maxEnd, this.gpus[i].install_end);
    }
    this.rollout.end = maxEnd;
    this.schedule(maxEnd, 'build_startup', { build }, 0);
    const labelMap: Record<RolloutStrategy, string> = {
      fleet: 'fleet-wide',
      rolling: 'rolling wave',
      canary: 'canary unit',
    };
    this.say(`Rolling out ${C.research[feature].name} (${labelMap[strat]}).`, 'research');
  }

  advanceRolloutWave(r: RolloutRecord): void {
    r.done_gids = Math.min(r.total_gids ?? Object.keys(this.groups).length, (r.done_gids ?? 0) + r.active_gids.length);
    while (true) {
      // Before finishing, catch ANY straggler presses built or reconfigured mid-rollout so no machine is left behind!
      if (r.remaining_waves.length === 0) {
        const stragglers = Object.keys(this.groups).filter((gid) => !this.groups[gid].features.includes(r.feature));
        if (stragglers.length === 0) break;
        r.remaining_waves.push(stragglers);
        r.total_gids = Math.max(r.total_gids ?? 0, r.done_gids + stragglers.length);
      }
      const wave = r.remaining_waves[0].filter((gid) => gid in this.groups && !this.groups[gid].features.includes(r.feature));
      if (wave.length === 0) {
        r.remaining_waves.shift();
        continue;
      }
      let busyEnd = 0.0;
      for (const gid of wave) {
        if (!this.ready(this.groups[gid])) {
          for (const i of this.groups[gid].members) busyEnd = Math.max(busyEnd, this.gpus[i].install_end);
        }
      }
      if (busyEnd > this.now) {
        r.active_gids = [];
        r.end = busyEnd + 0.1;
        this.schedule(busyEnd + 0.1, 'rollout_wave', { build: r.build }, 0);
        return;
      }
      r.remaining_waves.shift();
      r.wave_idx = (r.wave_idx ?? 0) + 1;
      r.active_gids = wave;
      r.stage = 'promote';
      const fitScale = r.strategy === 'canary' ? 0.45 : Math.max(0.48, 0.85 - 0.12 * r.wave_idx);
      for (const gid of wave) this.applyFeatureToGroup(this.groups[gid], r.feature, r.build, fitScale);
      let maxEnd = this.now;
      for (const gid of wave) {
        for (const i of this.groups[gid].members) maxEnd = Math.max(maxEnd, this.gpus[i].install_end);
      }
      r.end = maxEnd;
      this.schedule(maxEnd, 'rollout_wave', { build: r.build }, 0);
      return;
    }
    this.latest_build = r.build;
    this.pending_rollouts = this.pending_rollouts.filter((f) => f !== r.feature);
    this.rebuilding_rollouts = this.rebuilding_rollouts.filter((f) => f !== r.feature);
    this.rollout = null;
    this.metrics.rollouts_succeeded = (this.metrics.rollouts_succeeded ?? 0) + 1;
    this.say(`${C.research[r.feature].name} verified and active across all presses!`, 'research');
    this.startResearch();
  }

  handle(kind: string, d: Record<string, any>): void {
    this.invalidateRender();
    if (this.physical_visits && this.handleVisit(kind, d)) return;
    if (kind === 'arrival') {
      if (d.generation !== this.arrival_generation) return;
      this.hazard = 0;
      this.hazard_at = this.now;
      this.createOrder();
      this.newHazard();
      this.scheduleArrival();
    } else if (kind === 'starter_order') {
      this.createOrder();
    } else if (kind === 'received') {
      this.reception_busy = false;
      this.outside = this.outside.filter((oid) => oid !== d.order);
      this.accept(this.orders[d.order]);
      this.reception();
    } else if (kind === 'token_done') {
      const o = this.orders[d.order];
      o.tokenized = true;
      o.token_job = false;
      if (active(o) && o.attempt) {
        if (this.physical_visits) {
          o.strip_depart = this.now;
          o.strip_arrive = this.now + L.length(L.stripPath(o.tokenizer!)) / L.BELT_SPEED;
          o.phase = 'STRIP_TO_DISPATCH';
          this.schedule(o.strip_arrive, 'strip_at_router', { order: o.id });
        } else {
          o.phase = 'ROUTER_QUEUE';
          if (!this.pending.includes(o.id)) this.pending.push(o.id);
          this.dispatch();
        }
      }
    } else if (kind === 'inbound') {
      const x = this.executions[d.execution];
      if (!x.cancelled && x.generation === d.generation) {
        x.phase = 'PREFILL';
        this.orders[x.order].phase = 'PREFILL';
        this.wake(this.groups[x.group]);
      }
    } else if (kind === 'wake') {
      const g = this.groups[d.group];
      if (g && g.arena === d.arena) this.startBatch(g);
    } else if (kind === 'batch_done') {
      this.finishBatch(this.jobs[d.job]);
    } else if (kind === 'expert_arrive') {
      const pjob = this.jobs[d.parent_job];
      const pg = this.groups[d.parent_group];
      const tg = this.groups[d.target_group];
      if (!pjob || !pg || !tg || pjob.status !== 'WAIT_EXPERTS' || pg.arena !== d.parent_arena || tg.arena !== d.target_arena) {
        return;
      }
      if (!tg.expert_queue) tg.expert_queue = [];
      tg.expert_queue.push(d);
      this.wake(tg);
    } else if (kind === 'expert_batch_done') {
      this.finishExpertBatch(this.jobs[d.job]);
    } else if (kind === 'expert_return') {
      this.finishExpertReturn(d);
    } else if (kind === 'deliver') {
      this.deliver(this.gifts[d.gift]);
    } else if (kind === 'attempt') {
      const o = this.orders[d.order];
      if (active(o) && o.attempt === d.attempt) this.retry(o, 'attempt deadline');
    } else if (kind === 'overall') {
      this.fail(this.orders[d.order]);
    } else if (kind === 'retry') {
      const o = this.orders[d.order];
      if (active(o) && !o.attempt) this.startAttempt(o);
    } else if (kind === 'exit') {
      const o = this.orders[d.order];
      const anyDelivered = o.delivered.some(Boolean);
      if (!o.shipment_recorded && anyDelivered) {
        const gifts = o.delivered.filter(Boolean).map((gid) => this.gifts[gid!]);
        const n = gifts.length;
        let units = 0;
        for (const g of gifts) units += C.multipliers[g.quality];
        this.shipping_totals.toys += n;
        this.shipping_totals.quality_units += units;
        this.shipping_totals.sleds += 1;
        this.shipping_log.push({ at: this.now, number: o.number, toys: n, quality_units: units });
        if (this.shipping_log.length > 128) this.shipping_log = this.shipping_log.slice(-128);
        o.shipment_recorded = true;
      }
      if (d.success && !o.credited) {
        const gifts = o.delivered.map((gid) => this.gifts[gid!]);
        const reward = rewardUnits(gifts);
        this.cash += reward;
        this.earned += reward;
        this.completed += 1;
        o.credited = true;
        o.reward = reward;
        o.status = 'COMPLETED';
        o.resolved = this.now;
        let avgQ = 0;
        for (const g of gifts) avgQ += C.multipliers[g.quality] / C.multipliers[3];
        this.addOutcome(true, avgQ / gifts.length);
        if (C.demand.gates.slice(1).includes(this.completed)) {
          this.say(`${this.completed} complete sleds! A new chapter is open.`, 'milestone');
        }
        if (
          this.gpus.length === 8 &&
          this.gpus.every((gpu) => gpu.status !== 'EMPTY') &&
          Object.values(this.groups).every((g) => g.accepting && this.ready(g)) &&
          !this.won
        ) {
          this.won = true;
          this.say('Eight healthy rooms built! Keep pushing to beat Vixen & Snowglobe by Christmas.', 'milestone');
        }
      } else if (!d.success) {
        o.status = 'FAILED';
      }
    } else if (kind === 'handoff') {
      this.finishHandoff(d);
    } else if (kind === 'installed') {
      const g = this.groups[d.group];
      if (!g || g.arena !== d.arena) return;
      for (const i of g.members) {
        const gpu = this.gpus[i];
        gpu.status = 'READY';
        if (g.build !== 0) {
          gpu.fault_left = -Math.log1p(-this.rand('fault', i, gpu.generation)) * C.timing.faultMean;
        }
      }
      this.handoffs();
      this.dispatch();
      this.wake(g);
    } else if (kind === 'research_done') {
      if (!this.research_job || this.research_job.feature !== d.feature) return;
      const feat: string = d.feature;
      this.research_job = null;
      this.researched.push(feat);
      if (!PRESS_ROLLOUT_FEATURES.has(feat)) {
        for (const g of Object.values(this.groups)) {
          if (!g.features.includes(feat)) g.features.push(feat);
        }
        this.say(`${C.research[feat].name} unlocked! Ready to use — zero press downtime.`, 'research');
        this.startResearch();
      } else if (this.manual_rollout && this.rolloutUnits().length >= 2) {
        this.pending_rollouts.push(feat);
        this.say(`${C.research[feat].name} disk ready on test jig — choose Canary, Rolling, or Fleet rollout!`, 'rollout');
        this.startResearch();
      } else {
        this.beginRollout(feat);
      }
    } else if (kind === 'build_startup') {
      const r = this.rollout;
      if (!r || r.build !== d.build) return;
      if (r.strategy === 'canary') {
        const pid = this.ident('probe');
        const canaryGid = r.active_gids[0];
        const soakDur = r.buggy ? 2.2 : 5.0;
        const probe: ProbeRecord = {
          id: pid,
          build: r.build,
          feature: r.feature,
          group: canaryGid,
          gpu: this.groups[canaryGid].members[0],
          start: this.now,
          probe_end: this.now + 1.8,
          soak_end: this.now + soakDur,
          status: 'SOAKING',
        };
        this.probes[pid] = probe;
        r.stage = 'soaking';
        r.probe_id = pid;
        r.end = this.now + soakDur;
        this.say(`Canary probe running on room ${probe.gpu + 1} (${soakDur.toFixed(0)}s soak)…`, 'research');
        this.schedule(this.now + soakDur, 'canary_soak_done', { build: r.build, probe: pid }, 0);
      } else if (r.buggy) {
        if (r.strategy === 'rolling') {
          this.metrics.rollouts_rolling_caught = (this.metrics.rollouts_rolling_caught ?? 0) + 1;
          this.say(
            `Rolling wave caught a faulty ${C.research[r.feature].name} disk! Other presses stayed online. Rebuilding.`,
            'fault',
          );
        } else {
          this.metrics.rollouts_fleet_failed = (this.metrics.rollouts_fleet_failed ?? 0) + 1;
          this.say('The works disk failed startup across all presses! Engineers are restoring the stable version.', 'fault');
        }
        let rbEnd = this.now + 10;
        let hasActive = false;
        for (const gid of r.active_gids) {
          if (gid in this.groups && gid in r.previous) {
            Object.assign(this.groups[gid], deepClone(r.previous[gid]));
            this.install(this.groups[gid]);
            for (const i of this.groups[gid].members) {
              rbEnd = hasActive ? Math.max(rbEnd, this.gpus[i].install_end) : this.gpus[i].install_end;
              hasActive = true;
            }
          }
        }
        r.stage = 'rollback';
        r.end = rbEnd;
        this.schedule(rbEnd, 'rollback_done', { feature: r.feature, strategy: r.strategy });
      } else if (r.strategy === 'rolling') {
        this.latest_build = r.build;
        this.advanceRolloutWave(r);
      } else {
        this.latest_build = r.build;
        // Sweep via advanceRolloutWave so any press built mid-fleet-rollout also receives the verified feature!
        this.advanceRolloutWave(r);
      }
    } else if (kind === 'canary_soak_done') {
      const r = this.rollout;
      if (!r || r.build !== d.build) return;
      const probe = this.probes[d.probe];
      if (r.buggy) {
        if (probe) {
          probe.status = 'FAILED';
          probe.failed_at = this.now;
        }
        this.metrics.rollouts_canary_caught = (this.metrics.rollouts_canary_caught ?? 0) + 1;
        const roomStr = probe ? ` on room ${probe.gpu + 1}` : '';
        this.say(
          `Canary probe caught a faulty ${C.research[r.feature].name} disk${roomStr}! Other presses stayed online. Rebuilding.`,
          'fault',
        );
        let rbEnd = this.now + 10;
        let hasActive = false;
        for (const gid of r.active_gids) {
          if (gid in this.groups && gid in r.previous) {
            Object.assign(this.groups[gid], deepClone(r.previous[gid]));
            this.install(this.groups[gid]);
            for (const i of this.groups[gid].members) {
              rbEnd = hasActive ? Math.max(rbEnd, this.gpus[i].install_end) : this.gpus[i].install_end;
              hasActive = true;
            }
          }
        }
        r.stage = 'rollback';
        r.end = rbEnd;
        this.schedule(rbEnd, 'rollback_done', { feature: r.feature, strategy: r.strategy });
      } else {
        if (probe) probe.status = 'PASSED';
        this.latest_build = r.build;
        this.say(`Canary passed! Promoting ${C.research[r.feature].name} across remaining presses.`, 'research');
        this.advanceRolloutWave(r);
      }
    } else if (kind === 'rollout_wave') {
      const r = this.rollout;
      if (!r || r.build !== d.build) return;
      this.advanceRolloutWave(r);
    } else if (kind === 'rollback_done') {
      this.rollout = null;
      if (d.feature && !this.rebuilding_rollouts.includes(d.feature)) {
        this.rebuilding_rollouts.push(d.feature);
      }
      this.schedule(this.now + 20, 'rebuild', d);
      this.startResearch();
    } else if (kind === 'rebuild') {
      if (this.rollout) {
        this.schedule(this.now + 1, 'rebuild', d);
      } else if (this.manual_rollout && this.rolloutUnits().length >= 2) {
        this.rebuilding_rollouts = this.rebuilding_rollouts.filter((f) => f !== d.feature);
        if (!this.pending_rollouts.includes(d.feature)) this.pending_rollouts.push(d.feature);
        this.say(`Rebuilt ${C.research[d.feature].name} disk is ready to roll out!`, 'rollout');
      } else {
        this.rebuilding_rollouts = this.rebuilding_rollouts.filter((f) => f !== d.feature);
        this.beginRollout(d.feature, d.strategy);
      }
    } else if (kind === 'dispatch') {
      this.dispatch();
    } else if (kind === 'fault') {
      const g = this.groups[d.group];
      if (!g || !this.ready(g)) return;
      for (const i of g.members) this.gpus[i].status = 'REPAIRING';
      if (g.busy) {
        this.jobs[g.busy].status = 'CANCELLED';
        this.jobs[g.busy].cancelled_at = this.now;
        this.creditDrive(this.jobs[g.busy]);
      }
      for (const pjob of Object.values(this.jobs)) {
        if (pjob.group === g.id && pjob.status === 'WAIT_EXPERTS') {
          this.cancelWaitJob(g, pjob, 'automatic repair');
        }
      }
      if (g.experts && g.experts.length > 0) this.cancelDependentsOnExpert(g.id, 'automatic repair');
      g.arena += 1;
      g.busy = null;
      g.wake = false;
      g.expert_queue = [];
      g.expert_burst = 0;
      for (const eid of g.executions.slice()) {
        this.retry(this.orders[this.executions[eid].order], 'automatic repair');
      }
      g.radix = radixRoot();
      for (const p of g.pages) {
        p.owners = [];
        p.pins = 0;
        p.kind = 'FREE';
        p.prefix = null;
        p.values = null;
      }
      let maxEnd = 0;
      for (const i of g.members) {
        const gpu = this.gpus[i];
        gpu.install_start = this.now;
        gpu.install_end = this.now + 4;
        gpu.generation += 1;
        if (this.physical_visits) {
          const path = L.engineerPath(i, C.ports[i]);
          const speed = L.engineerWalkSpeed(path, i);
          const arrival = this.now + L.length(path) / speed;
          gpu.engineer_path = path;
          gpu.engineer_arrival = arrival;
          gpu.install_end = arrival + 2;
        }
        maxEnd = Math.max(maxEnd, gpu.install_end);
      }
      this.schedule(maxEnd, 'installed', { group: g.id, arena: g.arena });
      this.say('An engineer is repairing the stopped clutch.', 'fault');
    } else if (kind === 'demand') {
      if (this.physical_visits) {
        const ts = this.tune_state;
        const dPre = Math.max(0, this.metrics.preemptions - ts.last_pre);
        const dAf = Math.max(0, this.metrics.allocation_failures - ts.last_af);
        ts.last_pre = this.metrics.preemptions;
        ts.last_af = this.metrics.allocation_failures;
        ts.preemptions = dPre;
        ts.alloc_fail = dAf;
        ts.pressure = Math.min(10, Math.max(0, ts.pressure - 1) + dPre * 2 + (dAf >= 3 ? 1 : 0));
        for (const g of Object.values(this.groups)) {
          // Localize KV preemption & allocation-failure pressure per press group so one cramped GPU
          // never throttles spacious healthy GPUs across the workshop!
          const gPre = g.tune_preemptions ?? 0;
          const gAf = g.tune_alloc_fail ?? 0;
          g.tune_preemptions = 0;
          g.tune_alloc_fail = 0;
          g.tune_pressure = Math.min(10, Math.max(0, (g.tune_pressure ?? 0) - 1) + gPre * 2 + (gAf >= 3 ? 1 : 0));
          if ((g.settings.automatic ?? true) && g.role !== 'moe_expert') {
            const prev = g.settings;
            const next = this.healthySettings(g);
            g.settings = next;
            this.recordAutotuneNote(g, prev, next);
          }
        }
      }
      let tier = 0;
      for (let i = 0; i < C.demand.gates.length; i++) {
        if (this.completed >= C.demand.gates[i]) tier = i;
      }
      let score = 1.0;
      if (this.outcomes.length >= 5) {
        const wins = this.outcomes.filter((o) => o.success);
        const success = wins.length / this.outcomes.length;
        const q = wins.length > 0 ? wins.reduce((acc, o) => acc + o.q, 0) / wins.length : 0.3;
        const qScore = Math.max(0.0, Math.min(1.0, (q - 0.80) / 0.70));
        const recentSrc = this.metrics.serve_gaps.length > 0 ? this.metrics.serve_gaps : this.metrics.gaps;
        const recentGaps = recentSrc.slice(-40);
        const smoothScore =
          recentGaps.length >= 5 ? Math.max(0.0, Math.min(1.0, (10.0 - p95(recentGaps)) / 6.5)) : 0.75;
        score = 0.60 * success + 0.25 * qScore + 0.15 * smoothScore;
      }
      const fl = C.demand.floor;
      const target = fl + (C.demand.ceilings[tier] - fl) * Math.pow(score, 1.5);
      this.base_rate = 0.75 * this.base_rate + 0.25 * target;
      this.scheduleArrival();
      this.schedule(this.now + 10, 'demand', undefined, 3);
    } else if (kind === 'monitor') {
      let waitingCount = 0;
      for (const o of Object.values(this.orders)) if (o.status === 'WAITING') waitingCount++;
      let memUsed = 0;
      for (const g of Object.values(this.groups)) {
        for (const p of g.pages) if (p.kind !== 'FREE') memUsed++;
      }
      const wins = this.outcomes.filter((o) => o.success).length;
      this.history.push({
        at: this.now,
        cash: this.cash / 10000,
        completed: this.completed,
        failed: this.failed,
        queue: this.pending.length,
        waiting: waitingCount,
        memory: memUsed,
        rate: this.rate,
        first_p95: this.metrics.first.length > 0 ? p95(this.metrics.first.slice(-100)) : null,
        bundle_p95: this.metrics.bundle.length > 0 ? p95(this.metrics.bundle.slice(-100)) : null,
        satisfaction: this.outcomes.length > 0 ? (100 * wins) / this.outcomes.length : null,
      });
      if (this.history.length > 600) this.history = this.history.slice(-600);
      for (const [tid, t] of Object.entries(this.transfers)) {
        if (t.arrival < this.now - 3) delete this.transfers[tid];
      }
      for (const edge of Object.keys(this.edge_calendars)) {
        this.edge_calendars[edge] = this.edge_calendars[edge].filter((v) => v[1] >= this.now);
      }
      for (const gpu of this.gpus) {
        if ((gpu.status === 'READY' || gpu.status === 'COMPUTING') && this.groups[gpu.group].build !== 0) {
          gpu.fault_left -= 1;
          if (gpu.fault_left <= 0) {
            gpu.fault_left = 1e99;
            this.schedule(this.now, 'fault', { group: gpu.group }, 0);
          }
        }
      }
      this.schedule(this.now + 1, 'monitor', undefined, 3);
      if (Math.trunc(this.now) % 30 === 0) this.compactHistory();
    }
  }

  memory(gpuId: number): Record<'WEIGHT' | 'FEATURE_WORKSPACE' | 'RESERVED_KV' | 'LIVE_KV' | 'IDLE_PREFIX' | 'FREE', number> {
    const gpu = this.gpus[gpuId];
    const capacity = C.hardware[gpu.hardware].capacity;
    if (gpu.status === 'EMPTY') {
      return { WEIGHT: 0, FEATURE_WORKSPACE: 0, RESERVED_KV: 0, LIVE_KV: 0, IDLE_PREFIX: 0, FREE: capacity };
    }
    const g = this.groups[gpu.group];
    const T = g.members.length;
    const [W, WS] = groupWeightWorkspace(g.model, g.precision, g.role, T, g.experts ?? [], capacity);
    const out = {
      WEIGHT: W,
      FEATURE_WORKSPACE: WS,
      RESERVED_KV: 0,
      LIVE_KV: 0,
      IDLE_PREFIX: 0,
      FREE: capacity - W - WS - g.pages.length / T,
    };
    for (const p of g.pages) out[p.kind] += 1 / T;
    return out;
  }

  healthySettings(g: GroupRecord): GroupSettings {
    const features = g.features;
    const settings = this.defaultSettings(features);
    settings.automatic = true;
    const b = this.packing(g);
    const kvPages = g.pages.length;
    const role = g.role;
    const worstPages = Math.max(1, Math.ceil((2 * this.bound) / b));
    const avgPages = Math.max(1, Math.ceil((this.bound + 1) / b));
    const safeBounded = Math.max(1, Math.floor(kvPages / worstPages));
    const pressure = g.tune_pressure ?? 0;
    // Localize TPOT feedback strictly to this GPU group so one slow replica never throttles healthy replicas!
    const recentGaps = (g.serve_gaps ?? []).slice(-30);
    const gap95 = recentGaps.length >= 5 ? p95(recentGaps) : null;
    const queueDepth = this.pending.length;
    const busyDemand = this.is_storm || queueDepth >= 4 || this.rate >= 0.34;
    let minBw = Infinity;
    let minCmp = Infinity;
    for (const i of g.members) {
      minBw = Math.min(minBw, C.hardware[this.gpus[i].hardware].bandwidth);
      minCmp = Math.min(minCmp, C.hardware[this.gpus[i].hardware].compute);
    }
    minCmp *= g.members.length;
    const modelWork = C.models[g.model].work;
    const speedRatio = minBw / Math.max(1.0, modelWork);

    const hasElasticHeadroom = kvPages >= Math.max(4, 2 * worstPages) || kvPages >= 6;
    if (features.includes('paging') && role !== 'prefill' && hasElasticHeadroom && pressure < 4) {
      settings.reservation = 'ELASTIC';
    } else {
      settings.reservation = 'BOUNDED';
    }

    if (features.includes('tray')) {
      let targetB: number;
      if (role === 'prefill') {
        targetB = Math.min(12, Math.max(2, Math.floor(kvPages / avgPages)));
      } else if (settings.reservation === 'ELASTIC') {
        targetB = Math.min(12, Math.max(safeBounded, Math.floor(kvPages / avgPages)));
        if (features.includes('prefix') && kvPages >= 10) targetB = Math.min(12, targetB + 1);
        if (pressure > 0) targetB = Math.max(safeBounded, targetB - Math.min(4, Math.floor((pressure + 1) / 2)));
      } else {
        targetB = Math.min(8, safeBounded);
        if (features.includes('prefix') && kvPages >= worstPages * 2) targetB = Math.min(8, Math.max(targetB, 2));
      }
      if (!busyDemand && queueDepth <= 1 && this.rate < 0.20) {
        targetB = Math.min(targetB, Math.max(safeBounded, 4));
      }
      targetB = Math.max(1, Math.min(targetB, Math.max(1, kvPages)));
      settings.B = targetB;

      let decCap = targetB;
      if (role !== 'prefill') {
        if (speedRatio < 0.85) decCap = Math.min(decCap, 4);
        if (gap95 !== null && gap95 > 6.0 && decCap > 4) {
          decCap = Math.max(gap95 > 7.8 ? 3 : 4, decCap - (gap95 > 7.8 ? 2 : 1));
        }
      }
      settings.decode_limit = Math.max(1, Math.min(targetB, decCap));
    }

    if (features.includes('chunking')) {
      if (gap95 !== null && gap95 > 5.0) {
        settings.mixed_budget = 1;
      } else if ((this.is_storm || queueDepth >= 5) && (gap95 === null || gap95 < 3.8) && minCmp >= 2.0) {
        settings.mixed_budget = 4;
      } else if ((queueDepth >= 2 || this.rate >= 0.35) && (gap95 === null || gap95 < 4.5)) {
        settings.mixed_budget = 2;
      } else {
        settings.mixed_budget = 1;
      }
    }
    return settings;
  }

  private recordAutotuneNote(g: GroupRecord, prev: GroupSettings, next: GroupSettings): void {
    const cozyDiffs: string[] = [];
    const techDiffs: string[] = [];
    const pressure = g.tune_pressure ?? 0;
    // Localize TPOT feedback strictly to this GPU group so one slow replica never throttles healthy replicas!
    const recentGaps = (g.serve_gaps ?? []).slice(-30);
    const gap95 = recentGaps.length >= 5 ? p95(recentGaps) : null;
    const queueDepth = this.pending.length;

    if (prev.reservation !== next.reservation) {
      const whyCozy = next.reservation === 'BOUNDED' ? 'slot pressure on this press' : 'free slots available';
      const whyTech = next.reservation === 'BOUNDED' ? 'local KV pressure' : 'KV headroom clear';
      cozyDiffs.push(
        `${prev.reservation === 'ELASTIC' ? 'Smart Paging' : 'Reserved Slots'}→${next.reservation === 'ELASTIC' ? 'Smart Paging' : 'Reserved Slots'} (${whyCozy})`,
      );
      techDiffs.push(`${prev.reservation}→${next.reservation} (${whyTech})`);
    }
    if (prev.B !== next.B) {
      const whyCozy =
        next.B < prev.B
          ? pressure > 0
            ? 'local slot pressure'
            : 'lighter queue'
          : 'free slots & busy queue';
      const whyTech =
        next.B < prev.B
          ? pressure > 0
            ? 'local KV pressure'
            : 'low queue depth'
          : 'KV headroom & queue';
      cozyDiffs.push(`Tray ${prev.B}→${next.B} (${whyCozy})`);
      techDiffs.push(`B ${prev.B}→${next.B} (${whyTech})`);
    }
    if (prev.decode_limit !== next.decode_limit && next.decode_limit !== next.B) {
      const whyCozy = next.decode_limit < prev.decode_limit ? 'keeping toy pace smooth' : 'steady toy pace';
      const whyTech = next.decode_limit < prev.decode_limit ? 'high TPOT' : 'TPOT headroom';
      cozyDiffs.push(`Making batch ${prev.decode_limit}→${next.decode_limit} (${whyCozy})`);
      techDiffs.push(`decode_cap ${prev.decode_limit}→${next.decode_limit} (${whyTech})`);
    }
    if (prev.mixed_budget !== next.mixed_budget) {
      const whyCozy =
        next.mixed_budget < prev.mixed_budget
          ? gap95 !== null && gap95 > 5.0
            ? 'smoothing toy pace'
            : 'calm queue'
          : this.is_storm || queueDepth >= 5
            ? 'letter rush backlog'
            : 'busy queue';
      const whyTech =
        next.mixed_budget < prev.mixed_budget
          ? gap95 !== null && gap95 > 5.0
            ? 'protecting TPOT'
            : 'low queue'
          : this.is_storm || queueDepth >= 5
            ? 'storm backlog'
            : 'queue depth';
      cozyDiffs.push(`Prep chunk ${prev.mixed_budget}→${next.mixed_budget} (${whyCozy})`);
      techDiffs.push(`chunk ${prev.mixed_budget}→${next.mixed_budget} (${whyTech})`);
    }
    if (cozyDiffs.length > 0) {
      g.tune_note = `Auto-tuned: ${cozyDiffs.join(' · ')}`;
      g.tune_note_tech = `Auto-tuned: ${techDiffs.join(' · ')}`;
      const roomLabel = g.members.length === 1 ? `Room ${g.members[0] + 1}` : `Rooms ${g.members.map((m) => m + 1).join('+')}`;
      this.say(`${roomLabel} ${g.tune_note}`, 'info');
    }
  }

  // =========================================================================
  // PhysicalVisits methods (from game/visitors.py)
  // =========================================================================

  get visitorSpeed(): number {
    return this.courier_walk_speed ?? L.WALK_SPEED;
  }

  waitingPosition(slot: number): L.Vec3Tuple {
    return L.waitPosition(slot, this.waiting_capacity ?? L.WAITING_CAPACITY);
  }

  initVisits(enabled: boolean): void {
    this.collection_layout = 2;
    this.physical_visits = enabled;
    this.reception_lane_free = 0.0;
    this.collection_owners = [null, null, null, null, null, null];
    this.collection_queue = [];
    this.waiting_policy = 2;
    this.waiting_cursor = 0;
    this.seat_queue = [];
  }

  journey(o: OrderRecord, points: L.Vec3Tuple[], start?: number, kind = 'walk'): number {
    const st = start === undefined ? this.now : start;
    const end = st + L.length(points) / this.visitorSpeed;
    if (!o.journeys) o.journeys = [];
    o.journeys.push({ start: st, end, points: points.map((p) => [p[0], p[1], p[2]] as L.Vec3Tuple), kind });
    return end;
  }

  planArrival(o: OrderRecord): void {
    const occupied = new Set<number>();
    for (const q of Object.values(this.orders)) {
      if (q.id !== o.id && (q.status === 'OUTSIDE' || this.seat_queue.includes(q.id))) {
        occupied.add(q.outside_slot ?? -1);
      }
    }
    let slot = 0;
    while (occupied.has(slot)) slot++;
    o.outside_slot = slot;
    const queue = L.outsidePosition(slot);
    const spawn: L.Vec3Tuple = [L.SPAWN_X, -3.1, 0];
    const end = this.journey(o, [spawn, [-31.5, -3.1, 0], [-31.5, queue[1], 0], queue], undefined, 'outside');
    o.outside_ready = end;
    o.waiting_slot = null;
    o.entry_planned = false;
    this.outside.push(o.id);
    this.schedule(end, 'admit_visitors');
  }

  reserveWaiting(o: OrderRecord): number | null {
    const occupied = new Set<number>();
    for (const q of Object.values(this.orders)) {
      if (q.id !== o.id && q.status !== 'COMPLETED' && q.status !== 'FAILED' && q.waiting_slot !== null && q.waiting_slot !== undefined) {
        occupied.add(q.waiting_slot);
      }
    }
    const capacity = this.waiting_capacity ?? L.WAITING_CAPACITY;
    let slot: number | null = null;
    for (let i = 0; i < capacity; i++) {
      const cand = (this.waiting_cursor + i) % capacity;
      if (!occupied.has(cand)) {
        slot = cand;
        break;
      }
    }
    if (slot !== null) {
      o.waiting_slot = slot;
      this.waiting_cursor = (slot + 1) % capacity;
    }
    return slot;
  }

  admitVisitors(): void {
    for (const oid of this.seat_queue.slice()) {
      const o = this.orders[oid];
      if (o.status !== 'WAITING') {
        this.seat_queue = this.seat_queue.filter((x) => x !== oid);
        continue;
      }
      if ((o.outside_ready ?? 0) > this.now) return;
      const slot = this.reserveWaiting(o);
      if (slot === null) return;
      this.seat_queue = this.seat_queue.filter((x) => x !== oid);
      const [pos] = L.actorPose(o, this.now);
      this.interruptWalk(o, pos);
      const end = this.journey(o, [pos, L.ENTRY, [-21.1, -4.5, 0], this.waitingPosition(slot)], undefined, 'waiting');
      this.schedule(end, 'waiting_arrive', { order: oid });
    }
    for (const oid of this.outside.slice()) {
      const o = this.orders[oid];
      if (o.status !== 'OUTSIDE' || o.entry_planned) continue;
      if ((o.outside_ready ?? this.now) > this.now) break;
      const slot = this.reserveWaiting(o);
      if (slot === null) break;
      const path = L.entryPath(o.outside_slot!);
      const travel = L.length(path) / this.visitorSpeed;
      const handoff = Math.max(this.now + travel, this.reception_lane_free);
      this.reception_lane_free = handoff + 0.25;
      this.journey(o, path, handoff - travel, 'enter');
      o.handoff_start = handoff;
      o.handoff_end = handoff + 0.25;
      o.entry_planned = true;
      this.schedule(handoff, 'handoff_start', { order: oid });
      this.schedule(handoff + 0.25, 'received', { order: oid });
    }
  }

  releaseWaiting(o: OrderRecord): void {
    if (o.waiting_slot === null || o.waiting_slot === undefined) return;
    o.waiting_slot = null;
    this.schedule(this.now, 'admit_visitors', undefined, 2);
  }

  planWaiting(o: OrderRecord): void {
    let slot = o.waiting_slot ?? null;
    if (slot === null) slot = this.reserveWaiting(o);
    if (slot === null) {
      o.waiting_slot = null;
      this.seat_queue.push(o.id);
      return;
    }
    this.journey(o, [L.COUNTER, [-20.9, -4.5, 0], this.waitingPosition(slot)], undefined, 'waiting');
  }

  beginCollection(o: OrderRecord): void {
    if (o.status !== 'WAITING' || o.waiting_slot === null || o.waiting_slot === undefined || (o.collection_slot !== null && o.collection_slot !== undefined)) {
      return;
    }
    if (!this.collection_queue.includes(o.id)) this.collection_queue.push(o.id);
    this.wakeCollection();
  }

  wakeCollection(): void {
    for (let slot = 0; slot < this.collection_owners.length; slot++) {
      if (this.collection_owners[slot] !== null) continue;
      const candidate = this.collection_queue.find((oid) => {
        const q = this.orders[oid];
        return (
          q.status === 'WAITING' &&
          q.waiting_slot !== null &&
          q.waiting_slot !== undefined &&
          q.waiting_slot % 6 === slot &&
          (q.collection_slot === null || q.collection_slot === undefined)
        );
      });
      if (!candidate) continue;
      this.collection_queue = this.collection_queue.filter((x) => x !== candidate);
      const o = this.orders[candidate];
      this.collection_owners[slot] = candidate;
      o.collection_slot = slot;
      o.at_collection = false;
      const [pos] = L.actorPose(o, this.now);
      for (const j of o.journeys ?? []) {
        if (j.end > this.now) {
          j.end = this.now;
          j.points[j.points.length - 1] = [pos[0], pos[1], pos[2]];
        }
      }
      const end = this.journey(o, L.collectionWalk(pos, slot), undefined, 'collect');
      this.schedule(end, 'collection_arrive', { order: candidate, slot });
    }
  }

  shelfReady(gift: GiftRecord): void {
    const o = this.orders[gift.order];
    if (o.status !== 'WAITING' || o.attempt !== gift.attempt || gift.status === 'DISCARDED') {
      this.discardGift(gift);
      return;
    }
    gift.status = 'ON_SHELF';
    this.beginCollection(o);
    this.startPickup(o);
  }

  startPickup(o: OrderRecord): void {
    if (!o.at_collection || o.pickup_gift || o.status !== 'WAITING') return;
    const candidates = o.committed
      .filter((gid): gid is string => Boolean(gid) && this.gifts[gid!].status === 'ON_SHELF')
      .map((gid) => this.gifts[gid]);
    if (candidates.length === 0) return;
    let gift = candidates[0];
    for (let i = 1; i < candidates.length; i++) {
      if (candidates[i].index < gift.index) gift = candidates[i];
    }
    gift.pickup_start = this.now;
    gift.pickup_end = this.now + L.PICKUP_SECONDS;
    gift.status = 'COLLECTING';
    o.pickup_gift = gift.id;
    this.schedule(gift.pickup_end, 'collect_gift', { gift: gift.id });
  }

  releaseCollection(o: OrderRecord): void {
    const slot = o.collection_slot;
    if (slot !== null && slot !== undefined && this.collection_owners[slot] === o.id) {
      this.collection_owners[slot] = null;
    }
    o.collection_slot = null;
    o.at_collection = false;
    o.pickup_gift = null;
    this.collection_queue = this.collection_queue.filter((oid) => oid !== o.id);
    this.wakeCollection();
  }

  planExit(o: OrderRecord, success: boolean): void {
    if (!this.physical_visits) {
      this.schedule(this.now + 1, 'exit', { order: o.id, success });
      return;
    }
    const [pos] = L.actorPose(o, this.now);
    let points: L.Vec3Tuple[];
    if (pos[0] < -22.7) {
      points = [pos, [L.SPAWN_X, pos[1], 0]];
      this.releaseWaiting(o);
    } else {
      points = L.departureWalk(pos);
    }
    for (const j of o.journeys ?? []) {
      if (j.end > this.now) {
        j.end = this.now;
        j.points[j.points.length - 1] = [pos[0], pos[1], pos[2]];
      }
    }
    const crossing = pos[0] >= -22.7 ? this.now + L.length(points.slice(0, -1)) / this.visitorSpeed : null;
    if (o.delivered.some(Boolean) && this.courier_exit_path && this.courier_exit_path.length > 0) {
      const road = this.courier_exit_path;
      const prefix = L.dist3(points[points.length - 1], road[0]) > 0.01 ? [road[0]] : [];
      points = points.concat(prefix, road.slice(1));
    }
    const end = this.journey(o, points, undefined, 'exit');
    o.exit_end = end;
    if (crossing !== null) this.schedule(crossing, 'visitor_left_building', { order: o.id });
    this.releaseCollection(o);
    this.schedule(end, 'exit', { order: o.id, success });
  }

  handleVisit(kind: string, d: Record<string, any>): boolean {
    if (kind === 'admit_visitors') {
      this.admitVisitors();
    } else if (kind === 'waiting_arrive') {
      const o = this.orders[d.order];
      if (o.committed.some((gid) => gid && (this.gifts[gid].status === 'ON_SHELF' || this.gifts[gid].status === 'COLLECTION_BELT'))) {
        this.beginCollection(o);
      }
    } else if (kind === 'visitor_left_building') {
      this.releaseWaiting(this.orders[d.order]);
    } else if (kind === 'handoff_start') {
      const o = this.orders[d.order];
      if (o.status === 'OUTSIDE') {
        this.reception_busy = true;
        this.show('reception', { order: o.id });
      }
    } else if (kind === 'strip_at_router') {
      const o = this.orders[d.order];
      if (o.status === 'WAITING' && o.attempt) {
        o.phase = 'ROUTER_QUEUE';
        if (!this.pending.includes(o.id)) this.pending.push(o.id);
        this.dispatch();
      }
    } else if (kind === 'wrapped') {
      const gift = this.gifts[d.gift];
      const o = this.orders[gift.order];
      if (o.status !== 'WAITING' || o.attempt !== gift.attempt || gift.status === 'DISCARDED') {
        this.discardGift(gift);
        return true;
      }
      gift.status = 'COLLECTION_BELT';
      this.beginCollection(o);
      const slot =
        o.collection_slot !== null && o.collection_slot !== undefined
          ? o.collection_slot
          : (o.waiting_slot ?? 0) % 6;
      gift.collection_path = L.wrappingOutPath(slot);
      gift.shelf_at = this.now + L.length(gift.collection_path) / L.BELT_SPEED;
      this.schedule(gift.shelf_at, 'gift_shelf', d);
    } else if (kind === 'gift_shelf') {
      this.shelfReady(this.gifts[d.gift]);
    } else if (kind === 'collection_arrive') {
      const o = this.orders[d.order];
      if (o.status === 'WAITING' && o.collection_slot === d.slot) {
        o.at_collection = true;
        this.releaseWaiting(o);
        this.startPickup(o);
      }
    } else if (kind === 'collect_gift') {
      const gift = this.gifts[d.gift];
      const o = this.orders[gift.order];
      if (o.pickup_gift === gift.id) o.pickup_gift = null;
      this.deliver(gift);
      this.startPickup(o);
    } else {
      return false;
    }
    return true;
  }

  interruptWalk(o: OrderRecord, pos: L.Vec3Tuple): void {
    o.journeys = (o.journeys ?? []).filter((j) => j.start <= this.now);
    for (const j of o.journeys) {
      if (j.end > this.now) {
        j.end = this.now;
        j.points[j.points.length - 1] = [pos[0], pos[1], pos[2]];
      }
    }
  }

  // =========================================================================
  // StateMaintenance methods (from game/maintenance.py)
  // =========================================================================

  initMaintenance(recordHistory = false): void {
    this.maintenance_version = 1;
    this.record_history = recordHistory;
    this.drive_seconds = {};
    this.archived = { orders: 0, attempts: 0, executions: 0, gifts: 0, jobs: 0 };
    this._render_cache = null;
  }

  invalidateRender(): void {
    this._render_cache = null;
  }

  renderRecords(): RenderRecords {
    if (this._render_cache === null) {
      this._render_cache = {
        orders: Object.values(this.orders).filter((o) => !TERMINAL.has(o.status)),
        executions: Object.values(this.executions).filter((x) => !x.cancelled && x.phase === 'INBOUND'),
        gifts: Object.values(this.gifts).filter((g) => g.status !== 'DELIVERED' && g.status !== 'DISCARDED'),
      };
    }
    return this._render_cache;
  }

  creditDrive(job: JobRecord): void {
    if (!job.drive_credited) {
      const elapsed = Math.max(0, Math.min(this.now, job.numeric_end, job.cancelled_at ?? 1e99) - job.start);
      this.drive_seconds[job.group] = (this.drive_seconds[job.group] ?? 0) + elapsed;
      job.drive_credited = true;
    }
  }

  driveTime(g: GroupRecord): number {
    let elapsed = this.drive_seconds[g.id] ?? 0;
    const job = g.busy ? this.jobs[g.busy] : undefined;
    if (job && !job.drive_credited) {
      elapsed += Math.max(0, Math.min(this.now, job.numeric_end, job.cancelled_at ?? 1e99) - job.start);
    }
    return elapsed;
  }

  eventNeeded(event: SimEvent): boolean {
    const [, , , kind, d] = event;
    if (kind === 'batch_done' || kind === 'expert_batch_done') {
      const job = this.jobs[d.job];
      const g = job ? this.groups[job.group] : undefined;
      return Boolean(g && g.busy === job.id && g.arena === job.arena);
    }
    if (kind === 'expert_arrive' || kind === 'expert_return') {
      const pjob = this.jobs[d.parent_job];
      const pg = this.groups[d.parent_group];
      return Boolean(pjob && pg && pjob.status === 'WAIT_EXPERTS' && pg.arena === d.parent_arena);
    }
    if (kind === 'inbound') {
      const x = this.executions[d.execution];
      return Boolean(x && !x.cancelled && x.generation === d.generation);
    }
    if (kind === 'arrival') return d.generation === this.arrival_generation;
    if ('order' in d) {
      const o = this.orders[d.order];
      if (!o || TERMINAL.has(o.status)) return false;
      if (kind === 'attempt' && o.attempt !== d.attempt) return false;
    }
    if ('gift' in d) {
      const gift = this.gifts[d.gift];
      if (!gift || gift.status === 'DELIVERED' || gift.status === 'DISCARDED') return false;
    }
    return true;
  }

  compactHistory(): void {
    if (this.record_history) return;
    const cutoff = this.now - RETENTION_SECONDS;
    this.events = this.events.filter((e) => this.eventNeeded(e));
    heapifyEvents(this.events);
    const orders = new Set<string>();
    for (const [oid, o] of Object.entries(this.orders)) {
      if (!TERMINAL.has(o.status) || Math.max(o.resolved ?? 0, o.exit_end ?? 0) >= cutoff) orders.add(oid);
    }
    const jobs = new Set<string>();
    for (const [jid, j] of Object.entries(this.jobs)) {
      if (j.end >= cutoff || j.status === 'WAIT_EXPERTS') jobs.add(jid);
    }
    for (const g of Object.values(this.groups)) if (g.busy) jobs.add(g.busy);
    const executions = new Set<string>();
    for (const g of Object.values(this.groups)) for (const eid of g.executions) executions.add(eid);
    const gifts = new Set<string>();
    const attempts = new Set<string>();
    for (const [, , , , d] of this.events) {
      if ('order' in d) orders.add(d.order);
      if ('execution' in d) executions.add(d.execution);
      if ('target' in d) executions.add(d.target);
      if ('job' in d) jobs.add(d.job);
      if ('parent_job' in d) jobs.add(d.parent_job);
      if ('gift' in d) gifts.add(d.gift);
      if ('attempt' in d) attempts.add(d.attempt);
    }
    for (const jid of Array.from(jobs)) {
      const job = this.jobs[jid];
      if (job) {
        for (const a of job.actions ?? []) executions.add(a.execution);
      }
    }
    for (const eid of executions) {
      if (eid in this.executions) orders.add(this.executions[eid].order);
    }
    for (const gid of gifts) {
      if (gid in this.gifts) orders.add(this.gifts[gid].order);
    }
    for (const [eid, x] of Object.entries(this.executions)) {
      if (orders.has(x.order)) executions.add(eid);
    }
    for (const [gid, g] of Object.entries(this.gifts)) {
      if (orders.has(g.order)) gifts.add(gid);
    }
    for (const [aid, a] of Object.entries(this.attempts)) {
      if (orders.has(a.order)) attempts.add(aid);
    }

    const prune = (name: 'orders' | 'attempts' | 'executions' | 'gifts' | 'jobs', keep: Set<string>) => {
      const old = this[name] as Record<string, any>;
      const oldKeys = Object.keys(old);
      this.archived[name] += oldKeys.length - keep.size;
      const next: Record<string, any> = {};
      for (const k of oldKeys) if (keep.has(k)) next[k] = old[k];
      (this as any)[name] = next;
    };
    prune('orders', orders);
    prune('attempts', attempts);
    prune('executions', executions);
    prune('gifts', gifts);
    prune('jobs', jobs);

    this.outside = this.outside.filter((oid) => oid in this.orders && this.orders[oid].status === 'OUTSIDE');
    for (const key of ['first', 'bundle', 'gaps', 'serve_first', 'serve_gaps'] as const) {
      if (this.metrics[key].length > SAMPLE_LIMIT) {
        this.metrics[key] = this.metrics[key].slice(-SAMPLE_LIMIT);
      }
    }
    if (this.commands.length > 256) this.commands = this.commands.slice(-256);
    this.invalidateRender();
  }

  save(): string {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(this)) {
      if (!k.startsWith('_') && v !== undefined) out[k] = v;
    }
    return JSON.stringify(out);
  }

  static load(text: string): Simulation {
    const data = JSON.parse(text);
    if (data.version !== Simulation.VERSION) {
      throw new Error('This save uses a different balance/schema version.');
    }
    const obj = Object.create(Simulation.prototype) as Simulation;
    Object.assign(obj, data);
    obj._render_cache = null;
    heapifyEvents(obj.events);
    if (obj.physical_visits === undefined) obj.initVisits(false);
    if (!obj.shipping_totals) {
      obj.shipping_totals = { toys: 0, quality_units: 0, sleds: 0 };
      obj.shipping_log = [];
    }
    if (!obj.pending_rollouts) obj.pending_rollouts = [];
    if (!obj.rebuilding_rollouts) obj.rebuilding_rollouts = [];
    // Clean up any stale pending_rollouts entries that are already installed across every press
    const loadedGroups = Object.values(obj.groups ?? {}) as GroupRecord[];
    if (loadedGroups.length > 0) {
      obj.pending_rollouts = obj.pending_rollouts.filter(
        (f: string) => !loadedGroups.every((g) => g.features.includes(f)),
      );
    }
    if (obj.manual_rollout === undefined) obj.manual_rollout = false;
    if (!obj.rollout_strategy) obj.rollout_strategy = 'canary';
    if (!obj.probes) obj.probes = {};
    if (!obj.tune_state) {
      obj.tune_state = {
        preemptions: 0,
        alloc_fail: 0,
        pressure: 0,
        last_pre: obj.metrics.preemptions ?? 0,
        last_af: obj.metrics.allocation_failures ?? 0,
      };
    }
    obj.metrics.produced_raw ??= obj.metrics.produced ?? obj.ids.gift ?? 0;
    obj.metrics.discarded ??= Object.values(obj.gifts ?? {}).filter((g: any) => g.status === 'DISCARDED').length;
    obj.metrics.produced ??= Object.values(obj.gifts ?? {}).filter((g: any) => g.status === 'DELIVERED').length;
    obj.metrics.rollouts_rolling_caught ??= 0;
    obj.metrics.serve_first ??= [];
    obj.metrics.serve_gaps ??= [];
    obj.metrics.expert_activations ??= [0, 0, 0, 0];
    obj.metrics.expert_wait ??= [0.0, 0.0, 0.0, 0.0];
    obj.metrics.rollouts_canary_caught ??= 0;
    obj.metrics.rollouts_fleet_failed ??= 0;
    obj.metrics.rollouts_succeeded ??= 0;
    obj.metrics.pd_handoffs ??= 0;
    obj.metrics.tp_base_toys ??= 0;
    obj.metrics.late_squall_failed ??= 0;
    obj.metrics.peak_presses ??= Math.max(1, obj.gpus.filter((g) => g.status !== 'EMPTY').length);
    obj.metrics.used_b200 ??= obj.gpus.some((g) => g.hardware === 'B200');
    for (const g of Object.values(obj.groups)) {
      g.experts ??= [];
      if (g.moe_unit === undefined) g.moe_unit = null;
      g.expert_queue ??= [];
      g.expert_burst ??= 0;
      if (!g.radix) g.radix = radixRebuild(g.pages);
    }
    return obj;
  }
}
