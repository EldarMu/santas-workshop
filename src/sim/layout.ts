/**
 * Shared physical endpoints: timing, navigation and rendering use these paths.
 * Ported directly from `game/layout.py`.
 */

export type Vec3Tuple = [number, number, number];

export const ENTRY: Vec3Tuple = [-22.65, -3.1, 0];
export const EXIT: Vec3Tuple = [-22.65, -14.15, 0];
export const COUNTER: Vec3Tuple = [-18.30, -4.04, 0];
export const WRAPPER: Vec3Tuple = [-7.5, -12.6, 0];
export const RETURN_PORT: [number, number] = [-1, 12]; // Logical Y is opposite world Y.
export const RISE: Vec3Tuple = [-1.15, -12.6, 0];
export const WALK_SPEED = 2.35;
export const BELT_SPEED = 4.2;
export const PICKUP_SECONDS = 0.65;
export const WAITING_CAPACITY = 18;
export const SPAWN_X = -43.5;

export function dist3(a: readonly number[], b: readonly number[]): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

export function length(points: readonly (readonly number[])[]): number {
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    total += dist3(points[i], points[i + 1]);
  }
  return total;
}

export function cornerCurve(a: Vec3Tuple, b: Vec3Tuple, c: Vec3Tuple, radius = 0.28, steps = 7): Vec3Tuple[] {
  const before = dist3(a, b);
  const after = dist3(b, c);
  const r = Math.min(radius, before * 0.40, after * 0.40);
  const bDen = Math.max(0.00001, before);
  const aDen = Math.max(0.00001, after);
  const entry: Vec3Tuple = [
    b[0] + ((a[0] - b[0]) * r) / bDen,
    b[1] + ((a[1] - b[1]) * r) / bDen,
    b[2] + ((a[2] - b[2]) * r) / bDen,
  ];
  const leave: Vec3Tuple = [
    b[0] + ((c[0] - b[0]) * r) / aDen,
    b[1] + ((c[1] - b[1]) * r) / aDen,
    b[2] + ((c[2] - b[2]) * r) / aDen,
  ];
  const out: Vec3Tuple[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    out.push([
      mt * mt * entry[0] + 2 * mt * t * b[0] + t * t * leave[0],
      mt * mt * entry[1] + 2 * mt * t * b[1] + t * t * leave[1],
      mt * mt * entry[2] + 2 * mt * t * b[2] + t * t * leave[2],
    ]);
  }
  return out;
}

export function roundedPath(points: Vec3Tuple[]): Vec3Tuple[] {
  const result: Vec3Tuple[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1];
    const b = points[i];
    const c = points[i + 1];
    const vx = b[0] - a[0], vy = b[1] - a[1], vz = b[2] - a[2];
    const wx = c[0] - b[0], wy = c[1] - b[1], wz = c[2] - b[2];
    const cosine = (vx * wx + vy * wy + vz * wz) / Math.max(0.000001, dist3(a, b) * dist3(b, c));
    if (cosine > 0.995) {
      result.push(b);
    } else {
      result.push(...cornerCurve(a, b, c));
    }
  }
  result.push(points[points.length - 1]);
  return result;
}

export function sample(points: readonly Vec3Tuple[], progress: number): [Vec3Tuple, Vec3Tuple] {
  if (points.length === 1) {
    return [[points[0][0], points[0][1], points[0][2]], [0, -1, 0]];
  }
  let remaining = Math.max(0, Math.min(1, progress)) * length(points);
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const d = dist3(a, b);
    if (remaining <= d || i === points.length - 2) {
      const p = Math.min(1, remaining / Math.max(0.00001, d));
      const den = Math.max(d, 0.00001);
      return [
        [a[0] + (b[0] - a[0]) * p, a[1] + (b[1] - a[1]) * p, a[2] + (b[2] - a[2]) * p],
        [(b[0] - a[0]) / den, (b[1] - a[1]) / den, (b[2] - a[2]) / den],
      ];
    }
    remaining -= d;
  }
  const last = points[points.length - 1];
  return [[last[0], last[1], last[2]], [0, -1, 0]];
}

export function waitPosition(slot: number, capacity = WAITING_CAPACITY): Vec3Tuple {
  if (slot < 0 || slot >= capacity) {
    throw new Error('No indoor waiting position is available.');
  }
  if (capacity > 36) {
    return [-21.2 + (slot % 8) * 0.82, -5.3 - Math.floor(slot / 8) * 1.30, 0];
  }
  if (capacity > 18) {
    return [-21.1 + (slot % 6) * 1.14, -5.3 - Math.floor(slot / 6) * 1.30, 0];
  }
  return [-20.7 + (slot % 3) * 1.95, -5.3 - Math.floor(slot / 3) * 1.30, 0];
}

export function collectionPosition(slot: number): Vec3Tuple {
  return [-15.45 - slot, -14.24, 0];
}

export function collectionWalk(pos: Vec3Tuple, slot: number): Vec3Tuple[] {
  const target = collectionPosition(slot);
  const x = pos[0] + target[0] > -35.0 ? -13 : -21.9;
  return [
    pos,
    [pos[0], -11.64, 0],
    [x, -11.64, 0],
    [x, -14.57, 0],
    [target[0], -14.57, 0],
    target,
  ];
}

export function departureWalk(pos: Vec3Tuple): Vec3Tuple[] {
  let path: Vec3Tuple[];
  if (pos[1] < -14.0) {
    path = [pos];
  } else if (pos[0] > -14.28 && pos[1] < -11) {
    path = [pos, [-13, pos[1], 0], [-13, -14.57, 0]];
  } else {
    path = [pos, [-21.9, pos[1], 0]];
  }
  return [...path, [-21.9, -14.62, 0], EXIT, [SPAWN_X, -14.15, 0]];
}

export function outsidePosition(slot: number): Vec3Tuple {
  return [-24.15 - Math.floor(slot / 11) * 1.25, -3.1 - (slot % 11) * 0.88, 0];
}

export function entryPath(slot: number): Vec3Tuple[] {
  const p = outsidePosition(slot);
  return [p, [-23.35, p[1], 0], [-23.35, -3.1, 0], ENTRY, [-21.6, -4.04, 0], COUNTER];
}

const letterCache = new Map<string, Vec3Tuple[]>();
export function letterPath(cutter: number, rounded = true): Vec3Tuple[] {
  const key = `${cutter}|${rounded}`;
  const hit = letterCache.get(key);
  if (hit) return hit;
  const cx = -9.9 + cutter * 3.0;
  const points: Vec3Tuple[] = [
    [-16.8, -3.5, 0.72],
    [-13.2, -3.5, 0.70],
    [-13.2, 0.35, 0.68],
    [cx - 1.25, 0.35, 0.68],
    [cx - 1.25, -0.95, 0.64],
    [cx - 0.90, -0.95, 0.64],
  ];
  const res = rounded ? roundedPath(points) : points;
  letterCache.set(key, res);
  return res;
}

const stripCache = new Map<string, Vec3Tuple[]>();
export function stripPath(cutter: number, rounded = true): Vec3Tuple[] {
  const key = `${cutter}|${rounded}`;
  const hit = stripCache.get(key);
  if (hit) return hit;
  const cx = -9.9 + cutter * 3.0;
  const points: Vec3Tuple[] = [
    [cx + 0.90, -0.95, 0.64],
    [cx + 1.25, -0.95, 0.64],
    [cx + 1.25, -2.25, 0.64],
    [-12.5, -2.25, 0.64],
    [-12.5, -4.55, 0.74],
    [-10.85, -4.55, 0.74],
  ];
  const res = rounded ? roundedPath(points) : points;
  stripCache.set(key, res);
  return res;
}

let dispatchRounded: Vec3Tuple[] | null = null;
const dispatchRaw: Vec3Tuple[] = [
  [-9.15, -4.55, 0.74],
  [-3.2, -4.55, 0.74],
  [-3.2, -4.0, 0.74],
  [-2.0, -4.0, 0.74],
];
export function dispatchPath(rounded = true): Vec3Tuple[] {
  if (!rounded) return dispatchRaw;
  if (!dispatchRounded) dispatchRounded = roundedPath(dispatchRaw);
  return dispatchRounded;
}

const wrapInPts: Vec3Tuple[] = [
  [RISE[0], RISE[1], 0.77],
  [-2.8, -12.6, 0.77],
  [-5.45, -12.6, 0.73],
  [-7.5, -12.6, 0.73],
];
export function wrappingInPath(_rounded = true): Vec3Tuple[] {
  return wrapInPts;
}

const wrapOutCache = new Map<string, Vec3Tuple[]>();
export function wrappingOutPath(slot: number, rounded = true): Vec3Tuple[] {
  const key = `${slot}|${rounded}`;
  const hit = wrapOutCache.get(key);
  if (hit) return hit;
  const x = collectionPosition(slot)[0];
  const points: Vec3Tuple[] = [
    [-7.5, -12.6, 0.73],
    [-10.12, -12.6, 0.73],
    [-11.96, -12.6, 2.12],
    [-14.12, -12.6, 2.12],
  ];
  // Smooth cosine S-curve downramp from west bridge crest (-14.12, -12.6, 2.12) to collection belt (-15.25, -13.6, 0.67)
  const rampSteps = 12;
  for (let k = 1; k <= rampSteps; k++) {
    const u = k / rampSteps;
    const s = 0.5 - 0.5 * Math.cos(Math.PI * u);
    points.push([-14.12 - 1.13 * u, -12.6 - 1.0 * s, 2.12 - 1.45 * s]);
  }
  points.push([x, -13.6, 0.67], [x, -13.94, 0.67]);
  const res = rounded ? roundedPath(points) : points;
  wrapOutCache.set(key, res);
  return res;
}

export function pressFeedPath(index: number, port?: readonly [number, number] | null, rounded = true): Vec3Tuple[] {
  const [x, y] = port ?? [index < 4 ? 0 : 12, (index % 4) * 4];
  const bx = x + 5;
  const by = -y - 1;
  const points: Vec3Tuple[] = [
    [bx - 3.4, by + 1.1, 0.75],
    [bx - 3.4, by + 0.25, 0.75],
    [bx - 3.4, by - 0.58, 0.75],
    [bx - 3.05, by - 0.58, 0.75],
  ];
  return rounded ? roundedPath(points) : points;
}

interface WalkGeom {
  clean: Vec3Tuple[];
  stops: number[];
  dirs: Vec3Tuple[];
}

function walkGeometry(points: readonly (readonly number[])[]): WalkGeom {
  const clean: Vec3Tuple[] = [[points[0][0], points[0][1], points[0][2]]];
  const stops: number[] = [0];
  const dirs: Vec3Tuple[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = clean[clean.length - 1];
    const b = points[i];
    const d = dist3(a, b);
    if (d < 1e-7) continue;
    stops.push(stops[stops.length - 1] + d);
    clean.push([b[0], b[1], b[2]]);
    dirs.push([(b[0] - a[0]) / d, (b[1] - a[1]) / d, (b[2] - a[2]) / d]);
  }
  return { clean, stops, dirs };
}

function bisectLeft(arr: readonly number[], x: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function walkSample(points: readonly (readonly number[])[], p: number): [Vec3Tuple, Vec3Tuple] {
  const { clean: pts, stops, dirs } = walkGeometry(points);
  if (dirs.length === 0) return [pts[0], [0, -1, 0]];
  if (p <= 0) return [pts[0], dirs[0]];
  if (p >= 1) return [pts[pts.length - 1], dirs[dirs.length - 1]];
  const d = p * stops[stops.length - 1];
  const j = bisectLeft(stops, d);
  const i = stops[j] - d < d - stops[j - 1] ? j : j - 1;
  if (i > 0 && i < dirs.length) {
    const radius = Math.min(0.52, (stops[i + 1] - stops[i]) * 0.48, (stops[i] - stops[i - 1]) * 0.48);
    if (Math.abs(d - stops[i]) < radius) {
      const u = 0.5 + (0.5 * (d - stops[i])) / radius;
      const a = dirs[i - 1];
      const b = dirs[i];
      const mu = 1 - u;
      const pos: Vec3Tuple = [
        pts[i][0] + radius * (b[0] * u * u - a[0] * mu * mu),
        pts[i][1] + radius * (b[1] * u * u - a[1] * mu * mu),
        pts[i][2] + radius * (b[2] * u * u - a[2] * mu * mu),
      ];
      return [pos, [a[0] * mu + b[0] * u, a[1] * mu + b[1] * u, a[2] * mu + b[2] * u]];
    }
  }
  const [x, y, z] = pts[j - 1];
  const v = dirs[j - 1];
  const rem = d - stops[j - 1];
  return [[x + rem * v[0], y + rem * v[1], z + rem * v[2]], v];
}

export interface Journey {
  start: number;
  end: number;
  points: Vec3Tuple[];
  kind: string;
}

export function actorPose(
  order: { journeys?: Journey[]; actor_position?: Vec3Tuple },
  now: number,
): [Vec3Tuple, Vec3Tuple, boolean] {
  const journeys = order.journeys ?? [];
  if (journeys.length === 0) {
    const fallback = order.actor_position ?? COUNTER;
    return [[fallback[0], fallback[1], fallback[2]], [0, -1, 0], false];
  }
  let selected = journeys[0];
  for (const j of journeys) {
    if (j.start <= now) selected = j;
    else break;
  }
  const p = (now - selected.start) / Math.max(0.00001, selected.end - selected.start);
  const [pos, dir] = walkSample(selected.points, p);
  return [pos, dir, selected.start <= now && now < selected.end];
}

export function engineerPath(gpuId: number, port: readonly [number, number]): Vec3Tuple[] {
  const [x, y] = port;
  const west = x === 0;
  const row = ((gpuId % 4) + 4) % 4;
  // Non-crossing corridor lanes:
  // - East press rooms (5–8) take the south E-W lane & turn early into the east N-S lane (x ≈ 11.31–11.45).
  // - West press rooms (1–4) take the north E-W lane & sweep past to the west-center N-S lane (x ≈ 10.81–10.95),
  //   staying >0.54 m clear of the x=10.14 MoE/PD brass railway stanchions while never crossing East traffic.
  const xDoor = 21.05 + (west ? -0.18 : 0.18) + (row - 1.5) * 0.06;
  const yStart = 4.20 + (3 - row) * 0.42 + (west ? 0.0 : 0.21);
  const yHall = west
    ? 2.74 + (3 - row) * 0.16
    : 1.84 + (3 - row) * 0.16;
  const xCorridor = (west ? 10.88 : 11.38) + (row % 2 === 0 ? -0.07 : 0.07);
  const doorY = row === 3 ? -14.75 : -y - 2.15;
  return [
    [xDoor, yStart, 0],
    [xDoor, yHall, 0],
    [xCorridor, yHall, 0],
    [xCorridor, doorY, 0],
    [west ? x + 9.7 : x + 0.3, doorY, 0],
    [x + 2.9, -y - 2.5, 0],
  ];
}

export function engineerWalkSpeed(path: readonly (readonly number[])[], gpuId: number): number {
  const pathLen = length(path);
  const far = Math.max(0, Math.min(1, (pathLen - 19) / 19));
  const west = gpuId < 4;
  const pace = 0.85 + 0.44 * far + (west ? 0.03 : -0.03);
  return WALK_SPEED * pace;
}
