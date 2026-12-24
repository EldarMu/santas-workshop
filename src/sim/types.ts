import type { Journey, Vec3Tuple } from './layout';
import type { RadixNode } from './radix';

export type HardwareKey = 'A100' | 'H100' | 'H200' | 'B200';
export type ModelKey = 'small' | 'medium' | 'large';
export type PrecisionKey = 'base' | 'compact';
export type GroupRole = 'whole' | 'prefill' | 'decode' | 'moe_main' | 'moe_dual' | 'moe_expert';
export type RouterPolicy = 'round' | 'least' | 'affinity';
export type RolloutStrategy = 'fleet' | 'rolling' | 'canary';
export type DifficultyKey = 'easy' | 'medium' | 'hard';
export type SiteKey = 'player' | 'vixen' | 'snowglobe';

export interface HardwareSpec {
  name: string;
  capacity: number;
  compute: number;
  bandwidth: number;
  price: number;
}

export interface ModelSpec {
  name: string;
  base: number;
  compact: number;
  work: number;
  price: number;
  gate: number;
  quality: Record<PrecisionKey, number[]>;
}

export interface ResearchSpec {
  name: string;
  price: number;
  gate?: number;
  gpus?: number;
  requires: string[];
  desc: string;
}

export interface BalanceConfig {
  version: number;
  hardware: Record<HardwareKey, HardwareSpec>;
  models: Record<ModelKey, ModelSpec>;
  qualityNames: string[];
  multipliers: number[];
  research: Record<string, ResearchSpec>;
  ports: [number, number][];
  junction: [number, number];
  maxGpus: number;
  tokenizerPrice: number;
  tokenizerMax: number;
  timing: Record<string, number>;
  network: Record<string, number>;
  kernel: Record<string, number>;
  demand: {
    gates: number[];
    ceilings: number[];
    floor: number;
    update: number;
    stormCycle: number;
    stormStart: number;
    stormEnd: number;
    stormFactor: number;
    calmFactor: number;
  };
  buildBugProbability: number;
  advancedBuildBugProbability: number;
}

export type SimEvent = [number, number, number, string, Record<string, any>];

export interface GroupSettings {
  B: number;
  decode_limit: number;
  mode: 'STATIC' | 'CONTINUOUS';
  reservation: 'BOUNDED' | 'ELASTIC';
  idle_budget: number;
  mixed_budget: number;
  automatic: boolean;
}

export interface PageRecord {
  id: number;
  kind: 'FREE' | 'RESERVED_KV' | 'LIVE_KV' | 'IDLE_PREFIX';
  owners: string[];
  pins: number;
  prefix: string | null;
  values: number[] | null;
  last: number;
  reuse: number;
}

export interface GpuRecord {
  id: number;
  hardware: HardwareKey;
  group: string;
  status: 'READY' | 'COMPUTING' | 'INSTALLING' | 'REPAIRING' | 'EMPTY';
  install_start: number;
  install_end: number;
  generation: number;
  fault_left: number;
  engineer_path?: Vec3Tuple[];
  engineer_arrival?: number;
}

export interface GroupRecord {
  id: string;
  members: number[];
  model: ModelKey;
  precision: PrecisionKey;
  role: GroupRole;
  experts: number[];
  moe_unit: string | null;
  features: string[];
  settings: GroupSettings;
  build: number | string;
  arena: number;
  accepting: boolean;
  executions: string[];
  expert_queue: any[];
  expert_burst: number;
  busy: string | null;
  wake: boolean;
  wave: boolean;
  output_free: number;
  available: number;
  radix: RadixNode;
  pages: PageRecord[];
  tune_preemptions?: number;
  tune_alloc_fail?: number;
  tune_pressure?: number;
  serve_gaps?: number[];
  tune_note?: string;
  tune_note_tech?: string;
}

export interface OrderRecord {
  id: string;
  number: number;
  symbols: number[];
  required: number;
  declared_max: number;
  quality_u: number;
  created: number;
  accepted: number | null;
  attempt_duration: number;
  overall_deadline: number;
  attempt: string | null;
  attempts_started: number;
  execution: string | null;
  committed: (string | null)[];
  delivered: (string | null)[];
  status: string;
  phase: string;
  tokenized: boolean;
  token_job: boolean;
  credited: boolean;
  first: number | null;
  last: number | null;
  retry_reason: string | null;
  first_produced?: number;
  last_produced?: number;
  last_produced_attempt?: string | null;
  pending_gaps?: Array<{ giftId: string; gap: number; groupId: string }>;
  tokenizer?: number;
  token_start?: number;
  token_end?: number;
  letter_depart?: number;
  letter_arrive?: number;
  strip_depart?: number;
  strip_arrive?: number;
  outside_slot?: number;
  outside_ready?: number;
  waiting_slot?: number | null;
  entry_planned?: boolean;
  handoff_start?: number;
  handoff_end?: number;
  collection_slot?: number | null;
  at_collection?: boolean;
  pickup_gift?: string | null;
  exit_end?: number;
  journeys?: Journey[];
  actor_position?: Vec3Tuple;
  resolved?: number;
  fulfilled?: number;
  reward?: number;
  shipment_recorded?: boolean;
  preempted_from?: {
    group: string;
    arena: number;
    blockers: string[];
    required_pages: number;
  };
}

export interface ExecutionRecord {
  id: string;
  order: string;
  attempt: string;
  generation: number;
  group: string;
  arena: number;
  admitted_at: number;
  model: ModelKey;
  precision: PrecisionKey;
  context: number[];
  processed: number;
  committed: number;
  pages: number[];
  phase: string;
  busy: boolean;
  cancelled: boolean;
  inbound_transfer?: string;
  inbound_lift?: number;
  inbound_ready?: number;
  copy_target?: string;
  copy_source?: string;
}

export interface GiftRecord {
  id: string;
  order: string;
  index: number;
  attempt: string;
  symbol: number;
  model: ModelKey;
  precision: PrecisionKey;
  quality: number;
  computed: number;
  status: string;
  gpu: number;
  transfer?: string;
  return_transfer?: string;
  rise_start?: number;
  belt_in_start?: number;
  wrap_start?: number;
  wrap_end?: number;
  delivery_at?: number;
  collection_path?: Vec3Tuple[];
  shelf_at?: number;
  pickup_start?: number;
  pickup_end?: number;
}

export interface JobAction {
  execution: string;
  generation: number;
  phase: string;
  n: number;
  c: number;
  pages: number[];
}

export interface JobRecord {
  id: string;
  group: string;
  arena: number;
  actions: JobAction[];
  subjobs?: any[];
  experts?: number[];
  phase: string;
  start: number;
  shared_end: number;
  numeric_end: number;
  end: number;
  status: string;
  moe_remote?: boolean;
  expert_pending?: Record<string, string>;
  cancelled_at?: number;
  drive_credited?: boolean;
}

export interface TransferRecord {
  id: string;
  from: [number, number];
  to: [number, number];
  payload: number;
  kind: string;
  order: string | null;
  ready: number;
  start: number;
  arrival: number;
  expert_id?: number;
  direction?: string;
}

export interface RolloutRecord {
  build: string;
  feature: string;
  strategy: RolloutStrategy;
  stage: string;
  buggy: boolean;
  previous: Record<string, { features: string[]; build: number | string; settings: GroupSettings }>;
  active_gids: string[];
  remaining_waves: string[][];
  wave_idx: number;
  done_gids: number;
  total_gids: number;
  start: number;
  end: number;
  probe_id: string | null;
}

export interface ProbeRecord {
  id: string;
  build: string;
  feature: string;
  group: string;
  gpu: number;
  start: number;
  probe_end: number;
  soak_end: number;
  status: 'SOAKING' | 'PASSED' | 'FAILED';
  failed_at?: number;
}

export interface RenderRecords {
  orders: OrderRecord[];
  executions: ExecutionRecord[];
  gifts: GiftRecord[];
}
